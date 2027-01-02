// 離線推送·兜底預約（客戶端側）：
// 追問排期時把「組裝好的完整請求快照」預約到服務端；本地正常觸發就撤銷，
// App 被殺則由服務端 cron 到點接管生成並推送。組裝用的就是前臺同一條
// buildChatPromptMessages → buildProviderRequest 鏈路，零新邏輯。

import { silenceBefore } from "./follow-up-marks";
import { autoApiCloudPending, isAutoApiPaused, setAutoApiCloudPending } from "./auto-api-pause";
import { RESTED_TOPICS_CHANGED_EVENT } from "./rested-topics";
import { HIDDEN_ENTRIES_CHANGED_EVENT } from "./worldbook-groups";
import { bgSetInterval } from "./bg-timer";
import { buildChatPromptMessages } from "./chat-engine";
import { buildProviderRequest, stripPromptCacheControl, toLlmRequestMessages, type LlmRequestPayload } from "./llm-provider-adapter";
import { loadChatMessages, loadChatSessions, loadFollowUpSchedule, type ChatMessage, type ChatSession } from "./chat-storage";
import { hasAccountPushSubscription, isWithinPushQuietHours, loadPushQuietHours, peekAccountPushSubscribed } from "./push-client";
import { isPersonalPushCloudActive, pushJobsFetch } from "./personal-push-cloud";
import { cloudDeviceId, flushCloudUndo, inCloudOrder, noteCloudJob, revokeCloudJobs, revokeStaleJobs, sweepCloudJobs } from "./cloud-jobs";
import { cloudGenerationLimits } from "./push-cloud-cap";
import {
    buildOfflineShortcutContinuation,
    maybeAppendShortcutCapability,
    maybeAppendWeixinChannel,
    type OfflineShortcutContinuation,
} from "./offline-shortcut-capability";
import {
    getMenstrualPeriodCareEvent,
    hasMenstrualPeriodCareTriggered,
    loadMenstrualConfig,
    loadMenstrualRecords,
    periodCareIds,
} from "./menstrual-storage";
import { wakeIntentText } from "./plan-wakes";
import { loadTimedWakeSchedules, type TimedWakeSchedule } from "./timed-wake-storage";
import { buildSaidWakePrompt } from "./said-wake-prompt";
import { buildRandomVisitPrompt } from "./random-visits-prompt";
import { markVisitArmed } from "./random-visits-store";
import {
    IDLE_RECONNECT_MAX_CONSECUTIVE,
    loadIdleReconnectRules,
    type IdleReconnectRule,
} from "./idle-reconnect-storage";
import { loadCharacters } from "./character-storage";
import { isCharCallOn } from "./char-calls";
import { nextAwakeAt } from "./proactive-timing";
import { buildIdleChainMeta } from "./push-idle-chain";
import type { RegexConfig } from "./settings-types";
import type { LLMMessage } from "./llm-prompt-assembler";

// ── 離線來電：讓 AI 自己決定"這條主動訊息要不要改成打電話" ──────────
// 只在主動類離線任務（冷場重連/定時喚醒）的生成快照裡注入一句能力說明；
// AI 使用小手機既有的「[我向使用者名稱發起了語音通話]」格式時，
// 由 push-generate 以來電形式投遞；服務端仍相容舊的【撥打電話】標記。
// 頻控在客戶端：同一角色約 20 小時內只授權一次，防止模型學會了天天打。
// 安靜時段無需在此處理——這兩類任務落在安靜時段根本不會預約（見上方門控）。

const CALL_INVITE_WINDOW_MS = 20 * 60 * 60 * 1000;
const CALL_INVITE_STORE_KEY = "ai_phone_call_invite_armed_v1";

const CALL_INVITE_INSTRUCTION = "（可選能力：如果你此刻更想直接給對方打語音電話——著急、有情緒、"
    + "或者事情幾句話說不清——就在回覆的第一行使用你已有的小手機通話格式：[我向當前聊天物件發起了語音通話]，"
    + "其中聊天物件按當前使用者填寫；從第二行開始寫你接通後要說的話。"
    + "不適合打電話就正常發訊息。無論選哪種，都不要提及本條說明。）";

function readCallInviteArmedMap(): Record<string, number> {
    try {
        const raw = localStorage.getItem(CALL_INVITE_STORE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? parsed as Record<string, number> : {};
    } catch {
        return {};
    }
}

/** 嘗試為該角色的生成快照追加"可以打電話"的能力說明；頻控視窗內返回 false 不追加。 */
function maybeAppendCallInvite(llmMessages: LLMMessage[], characterId: string): boolean {
    if (!isCharCallOn(characterId)) return false; // 設定 › 主動功能「主動打電話」
    try {
        const map = readCallInviteArmedMap();
        const last = map[characterId] ?? 0;
        if (Date.now() - last < CALL_INVITE_WINDOW_MS) return false;
        llmMessages.push({ role: "system", content: CALL_INVITE_INSTRUCTION });
        return true;
    } catch {
        return false;
    }
}

/** 真的預約成功了才記「邀過了」：沒掛上的那次不算，重試時還能再帶 */
function noteCallInvited(characterId: string): void {
    try {
        const map = readCallInviteArmedMap();
        map[characterId] = Date.now();
        // 順手清理超窗舊記錄，防止無限增長
        for (const key of Object.keys(map)) {
            if (Date.now() - map[key] > CALL_INVITE_WINDOW_MS * 2) delete map[key];
        }
        localStorage.setItem(CALL_INVITE_STORE_KEY, JSON.stringify(map));
    } catch { /* 記不下來頂多多邀一次 */ }
}

/** 追問兜底寬限：本地觸發開始後有心跳續約，寬限只需覆蓋「客戶端整個死了」的場景。 */
export const FOLLOWUP_BAILOUT_GRACE_MS = 15_000;

/** 傳送兜底租約：心跳每 30s 一跳把接管時刻推到 now+90s，為後臺定時器降頻留足抖動空間。 */
export const REPLY_BAILOUT_LEASE_MS = 90_000;

const HEARTBEAT_INTERVAL_MS = 30_000;

export type BailoutArmResult =
    | { ok: true }
    | { ok: false; reason: string };

const PAUSED_RESULT: BailoutArmResult = { ok: false, reason: "「主動功能」現在全部暫停，恢復後會自己掛上" };

/** 會自己發生的那幾種單；她送出訊息後的回覆保險（reply:）不在裡面 */
const AUTO_JOB_PREFIXES = ["followup:", "idle:", "timedwake:", "periodcare:"];
const CANCEL_RETRY_MS = 60_000;
let cancelRetry: ReturnType<typeof setTimeout> | undefined;
/** 雲端每一種都回說撤了才算撤掉；沒撤成就記著，一分鐘後和連線恢復時再撤 */
async function cancelAutoBailouts(): Promise<void> {
    clearTimeout(cancelRetry);
    if (peekAccountPushSubscribed() !== false) setAutoApiCloudPending(true);
    const done = await Promise.all(AUTO_JOB_PREFIXES.map(prefix => cancelBailoutPrefix(prefix)));
    if (!isAutoApiPaused()) return;
    const left = done.includes(false);
    setAutoApiCloudPending(left);
    clearTimeout(cancelRetry);
    if (left) cancelRetry = setTimeout(retryPendingCancel, CANCEL_RETRY_MS);
}
/** 還暫停著、又還沒撤成，才再撤一次；都撤好了就不送 */
function retryPendingCancel(): void {
    if (autoApiCloudPending()) void refreshScheduledBailouts();
}
if (typeof window !== "undefined") window.addEventListener("online", retryPendingCancel);

function bailoutEnabled(): boolean {
    // 離線任務只寫使用者自己的個人雲；單機自部署與賬號站點使用同一鏈路。
    return typeof window !== "undefined" && isPersonalPushCloudActive();
}

function resolveTimedWakeElapsedMinutes(schedule: TimedWakeSchedule, history: ChatMessage[]): number {
    if (schedule.source === "user" || schedule.source === "random") {
        const lastUser = [...history].reverse().find(message => message.role === "user");
        const lastUserAt = lastUser ? Date.parse(lastUser.createdAt) : schedule.createdAt;
        return Math.max(1, Math.round((schedule.fireAt - lastUserAt) / 60000));
    }
    return Math.max(1, Math.round((schedule.fireAt - schedule.createdAt) / 60000));
}

/** 本地生成期間給兜底預約續命；返回停止函式。 */
export function startBailoutHeartbeat(triggerKey: string): () => void {
    if (!bailoutEnabled()) return () => undefined;
    const beat = () => {
        void pushJobsFetch({
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ triggerKey }),
        }).catch(() => undefined);
    };
    return bgSetInterval(beat, HEARTBEAT_INTERVAL_MS);
}

export type ReplyBailoutHandle = { settle: () => void };

/**
 * 傳送兜底：本地開始生成回覆的同時，把同一份請求快照（無工具的非流式孿生）
 * 預約到服務端，租約 90s、心跳續命。本地完成（成功或失敗）即撤銷；
 * App 被殺則心跳停跳，約 90s+掃描間隔後服務端接管生成並推送。
 */
export async function armReplyBailout(params: {
    sessionId: string;
    characterName: string;
    userName?: string;
    regexes: RegexConfig[];
    request: Pick<LlmRequestPayload, "url" | "headers" | "body" | "providerKind">;
    /** 雲回覆必須排在這條本地輸入之後；跨裝置排序不能只依賴兩邊時鐘。 */
    replyAfter?: { localMessageId: string; createdAt: string };
    signal?: AbortSignal;
}): Promise<ReplyBailoutHandle | null> {
    if (!bailoutEnabled()) return null;
    if (!(await hasAccountPushSubscription())) return null;
    if (params.signal?.aborted) return null;

    const triggerKey = `reply:${params.sessionId}`;
    const armAt = new Date().toISOString();
    const response = await pushJobsFetch({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            triggerKey,
            kind: "reply_bailout",
            executeAt: new Date(Date.now() + REPLY_BAILOUT_LEASE_MS).toISOString(),
            payload: {
                request: {
                    url: params.request.url,
                    headers: params.request.headers,
                    body: stripPromptCacheControl(params.request.body),
                    providerKind: params.request.providerKind,
                },
                // 雲端代發每天最多呼叫模型幾次（設定 → 離線推送）
                limits: cloudGenerationLimits(),
                notify: { title: params.characterName, url: "/" },
                merge: {
                    sessionId: params.sessionId,
                    prevCount: 0,
                    regexes: params.regexes,
                    characterName: params.characterName,
                    userName: params.userName ?? "使用者",
                    appId: "chat",
                    appTags: ["chat", "text"],
                    armAt,
                    ...(params.replyAfter?.localMessageId
                        ? {
                            replyAfterLocalMessageId: params.replyAfter.localMessageId,
                            replyAfterCreatedAt: params.replyAfter.createdAt,
                        }
                        : {}),
                },
            },
        }),
    }).catch(() => null);
    if (!response || !response.ok) {
        // 413 = 快照超過服務端 900KB 上限（提示詞太大/貼圖太多）。以前這裡
        // 完全靜默，使用者只會發現"App 被殺後沒收到回覆"卻查不到原因。
        if (response) console.warn("[PushBailout] 回覆兜底預約失敗：HTTP", response.status);
        return null;
    }
    if (params.signal?.aborted) {
        await deleteBailoutJob(triggerKey);
        return null;
    }

    const stopHeartbeat = startBailoutHeartbeat(triggerKey);
    let settled = false;
    let detachAbort: (() => void) | null = null;
    const settle = () => {
        if (settled) return;
        settled = true;
        stopHeartbeat();
        detachAbort?.();
        void deleteBailoutJob(triggerKey);
    };
    if (params.signal) {
        const onAbort = () => settle();
        params.signal.addEventListener("abort", onAbort, { once: true });
        detachAbort = () => params.signal?.removeEventListener("abort", onAbort);
    }
    return {
        settle,
    };
}

async function deleteBailoutJob(triggerKey: string): Promise<void> {
    await pushJobsFetch({
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ triggerKey }),
    }).catch(() => undefined);
}

/** 復刻 fireFollowUp 的沉默標記注入，但時間基準取"預約觸發時刻"而非現在。 */
export function buildFollowUpSilenceMessages(
    session: ChatSession,
    latestMessages: ChatMessage[],
    atMs: number,
): ChatMessage[] {
    const lastUserMsg = [...latestMessages].reverse().find(m => m.role === "user");
    const lastUserTime = lastUserMsg ? new Date(lastUserMsg.createdAt).getTime() : atMs;

    const annotated: ChatMessage[] = [];
    let currentRound = 0;
    for (const [index, msg] of latestMessages.entries()) {
        if (msg.role === "assistant" && msg.followUpIndex && msg.followUpIndex > currentRound) {
            currentRound = msg.followUpIndex;
            const silenceSec = silenceBefore(latestMessages, index);
            annotated.push({
                id: `_marker_${currentRound}_${atMs}`,
                sessionId: session.id,
                role: "user",
                content: `[對方沒有回覆你的訊息，距上次回覆已過約${silenceSec}秒]`,
                status: "sent",
                createdAt: msg.createdAt,
            });
        }
        annotated.push(msg);
    }

    const finalSilenceSec = Math.round((atMs - lastUserTime) / 1000);
    return [
        ...annotated,
        {
            id: `_silence_${atMs}`,
            sessionId: session.id,
            role: "system",
            content: `[對方沒有回覆你的訊息，距上次回覆已過約${finalSilenceSec}秒]`,
            status: "sent",
            createdAt: new Date(atMs).toISOString(),
        },
    ];
}

/** 追問排期後掛兜底預約。失敗靜默（網路/未登入都不影響本地追問）。 */
export async function armFollowUpBailout(
    sessionId: string,
    prevCount: number,
    delaySec: number,
    fireAt: number,
): Promise<void> {
    if (!bailoutEnabled() || isAutoApiPaused()) return;
    try {
        if (!(await hasAccountPushSubscription())) return;
        if (isWithinPushQuietHours(fireAt + FOLLOWUP_BAILOUT_GRACE_MS)) return; // 安靜時段不打擾
        const session = loadChatSessions().find(s => s.id === sessionId);
        if (!session || session.isGroup) return; // 第一期只覆蓋單聊追問
        const latestMessages = loadChatMessages(sessionId);
        const count = prevCount + 1;
        const messagesWithHint = buildFollowUpSilenceMessages(session, latestMessages, fireAt);

        const { llmMessages, character, config, preset, regexes, userIdentity } = await buildChatPromptMessages(
            session,
            messagesWithHint,
            // 「現在」用預定觸發時刻：雲端到點才生成，時間、作息都要對得上那時
            { noLiveLocation: true, appTags: ["chat", "text", "followup"], followUpCount: count, followUpDelay: delaySec, now: fireAt },
        );
        // 無原生工具重放：服務端執行不了本地工具迴圈，兜底生成按純補全組裝。
        // 但標記式快捷動作雲端是支援的（push-generate 解析【快捷動作：名稱】），
        // 所以照常注入動作目錄，別讓角色在離線追問裡以為自己什麼都做不了。
        maybeAppendShortcutCapability(llmMessages, { continuationAvailable: true });
        const request = buildProviderRequest(config, preset, toLlmRequestMessages(llmMessages));
        const shortcutContinuation = buildOfflineShortcutContinuation(llmMessages, messages => {
            const req = buildProviderRequest(config, preset, toLlmRequestMessages(messages));
            return { url: req.url, headers: req.headers, body: stripPromptCacheControl(req.body), providerKind: req.providerKind };
        }, config.enableImageRecognition === true);

        // 組裝耗時不短——上傳前複核排期還在且沒被改過（使用者可能已回覆觸發了取消）
        const latestSchedule = loadFollowUpSchedule(sessionId);
        if (!latestSchedule || latestSchedule.count !== prevCount || Math.abs(latestSchedule.fireAt - fireAt) > 1000 || isAutoApiPaused()) return;

        await postBailoutJob({
            triggerKey: `followup:${sessionId}:${count}`,
            kind: "followup",
            executeAtMs: fireAt + FOLLOWUP_BAILOUT_GRACE_MS,
            characterId: session.contactId,
            request,
            notifyTitle: character.name,
            shortcutContinuation,
            stillFresh: () => loadFollowUpSchedule(sessionId)?.fireAt === fireAt,
            merge: {
                sessionId,
                followUpIndex: count,
                // 收件時用它分辨是哪一輪的第幾次追問
                roundUserMessageId: [...latestMessages].reverse().find(m => m.role === "user")?.id,
                prevCount,
                regexes,
                characterName: character.name,
                userName: userIdentity?.name ?? "使用者",
                appId: "chat",
                appTags: ["chat", "text", "followup"],
                followUpCount: count,
            },
        });
    } catch (err) {
        console.warn("[PushBailout] arm failed:", err);
    }
}

/** 她最後說到哪裡：組快照的這段時間她又說了話，就不掛舊的那份（排好的重掛會用新的） */
function herLastLine(sessionId: string): string {
    const last = [...loadChatMessages(sessionId)].reverse().find(message => message.role === "user");
    return last ? last.id ?? last.createdAt : "";
}
function sameTalk(sessionId: string): () => boolean {
    const before = herLastLine(sessionId);
    return () => herLastLine(sessionId) === before;
}
const MOVED_REASON = "剛剛又聊了，等一下用新的重新準備";

/** 通用預約上傳：組裝快照 → POST 服務端任務。返回是否成功。 */
async function postBailoutJob(input: {
    triggerKey: string;
    kind: "followup" | "reply_bailout" | "timed_task";
    executeAtMs: number;
    characterId: string;
    request: Pick<LlmRequestPayload, "url" | "headers" | "body" | "providerKind">;
    notifyTitle: string;
    merge: Record<string, unknown> & { sessionId: string };
    /** 輪到要送的時候再看一次：這份還是不是最新的 */
    stillFresh: () => boolean;
    weixinBotId?: string;
    shortcutContinuation?: OfflineShortcutContinuation | null;
}): Promise<boolean> {
    if (isAutoApiPaused() && input.kind !== "reply_bailout") return false;
    let outdated = false;
    const response = await inCloudOrder(input.triggerKey, async () => {
      // 之前要撤、還沒撤成的先撤掉，不然晚點會連這一筆一起撤
      if (!input.stillFresh()) { outdated = true; return null; }
      if (!await flushCloudUndo(input.triggerKey)) return null;
      noteCloudJob(input.triggerKey, { characterId: input.characterId, sessionId: input.merge.sessionId, due: input.executeAtMs });
      return pushJobsFetch({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            triggerKey: input.triggerKey,
            kind: input.kind,
            executeAt: new Date(input.executeAtMs).toISOString(),
            payload: {
                request: {
                    url: input.request.url,
                    headers: input.request.headers,
                    body: stripPromptCacheControl(input.request.body),
                    providerKind: input.request.providerKind,
                },
                // 雲端代發每天最多呼叫模型幾次（設定 → 離線推送）
                limits: cloudGenerationLimits(),
                notify: { title: input.notifyTitle, url: "/" },
                ...(input.weixinBotId ? { weixin: { botId: input.weixinBotId } } : {}),
                ...(input.shortcutContinuation ? { shortcutContinuation: input.shortcutContinuation } : {}),
                // 收回來時原本的聊天可能已經刪掉：靠這兩個認得是誰的、哪一台掛的
                merge: { ...input.merge, characterId: input.characterId, device: cloudDeviceId() },
            },
        }),
      });
    }).catch(() => null);
    if (!response?.ok && !outdated) rearmOnline = true;
    if (isAutoApiPaused() && input.kind !== "reply_bailout") {
        cancelBailoutKey(input.triggerKey);
        return false;
    }
    return Boolean(response && response.ok);
}

/** 撤銷任意兜底預約（精確鍵）。 */
export function cancelBailoutKey(triggerKey: string): void {
    // 會自己發生的：沒撤成就記著再撤
    if (AUTO_JOB_PREFIXES.some(prefix => triggerKey.startsWith(prefix))) { void revokeCloudJobs([triggerKey]); return; }
    if (!bailoutEnabled()) return;
    if (peekAccountPushSubscribed() === false) return;
    void pushJobsFetch({
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ triggerKey }),
    }).catch(() => undefined);
}

/** 撤銷一批兜底預約（字首）。excludeKey 可保留一個剛掛上的新鍵（先掛後清模式）。
 *  返回 Promise 以便呼叫方在重掛前先等撤銷落地；雲端沒確認撤掉時是 false。 */
export async function cancelBailoutPrefix(triggerPrefix: string, excludeKey?: string): Promise<boolean> {
    // 指定是哪一條的才記著再撤；整類一起撤的（全部暫停）有自己的重試
    if (!excludeKey && /^[a-z]+:[^:]+:/.test(triggerPrefix)) return revokeCloudJobs([`${triggerPrefix}*`]);
    if (!bailoutEnabled()) return true;
    if (peekAccountPushSubscribed() === false) return true;
    const response = await pushJobsFetch({
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(excludeKey ? { triggerPrefix, excludeKey } : { triggerPrefix }),
    }).catch(() => undefined);
    return response?.ok === true;
}

/** 把本地安靜時段設定編成服務端可用的視窗（分鐘制 + 時區偏移），未啟用返回 null。 */
function buildQuietWindowMeta(): { startMin: number; endMin: number; tzOffsetMin: number } | null {
    const match = loadPushQuietHours().match(/^([01]?\d|2[0-3]):([0-5]\d)\s*[-~—]\s*([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!match) return null;
    return {
        startMin: Number(match[1]) * 60 + Number(match[2]),
        endMin: Number(match[3]) * 60 + Number(match[4]),
        tzOffsetMin: -new Date().getTimezoneOffset(),
    };
}

/** 落在推送安靜時段內的時刻順延到時段結束（與服務端續排同一規則）；不在時段內原樣返回。 */
export function rollPastPushQuietHours(atMs: number): number {
    if (!isWithinPushQuietHours(atMs)) return atMs;
    const match = loadPushQuietHours().match(/^(\d{1,2}):(\d{2})\s*[-~—]\s*(\d{1,2}):(\d{2})$/);
    if (!match) return atMs;
    const end = new Date(atMs);
    end.setHours(Number(match[3]), Number(match[4]), 0, 0);
    if (end.getTime() <= atMs) end.setDate(end.getDate() + 1);
    return end.getTime();
}

const GONE_REASON = "這一筆剛剛刪掉或換過了，沒有預約";

/** 冷場重連兜底：按「使用者最後一條訊息 + 間隔」預約服務端觸發。
 *  連發上限內的下一發：App 開著時，客戶端拉回這一發後立刻用最新紀錄重掛；
 *  App 沒開時由服務端續排（新版服務端會接上這一發說的話與新的現在）。 */
export async function armIdleReconnectBailout(rule: IdleReconnectRule): Promise<BailoutArmResult> {
    if (isAutoApiPaused()) return PAUSED_RESULT;
    if (!bailoutEnabled()) return { ok: false, reason: "這個環境還沒有部署推送服務" };
    try {
        if (!(await hasAccountPushSubscription())) return { ok: false, reason: "目前帳號沒有可用的離線推送訂閱" };
        const session = loadChatSessions().find(s => s.id === rule.sessionId);
        if (!session || session.isGroup || session.contactId !== rule.characterId) return { ok: false, reason: "找不到對應的單聊對話" };
        const history = loadChatMessages(session.id), fresh = sameTalk(session.id);
        const lastUser = [...history].reverse().find(m => m.role === "user");
        if (!lastUser) return { ok: false, reason: "這個對話還沒有你的訊息，無法計算沉默時間" };
        const lastUserAt = new Date(lastUser.createdAt).getTime();

        const effectiveConsecutive = rule.lastFiredAt && rule.lastFiredAt > lastUserAt ? rule.consecutiveCount : 0;
        if (effectiveConsecutive >= IDLE_RECONNECT_MAX_CONSECUTIVE) {
            // 不再掛新單，把該規則的存量排隊任務清乾淨
            await cancelBailoutPrefix(`idle:${rule.id}:`);
            return { ok: false, reason: "已達到連續主動聯絡上限" };
        }

        const intervalMs = Math.max(1, rule.intervalMinutes) * 60_000;
        const nextDueAt = Math.max(
            lastUserAt + intervalMs,
            rule.lastFiredAt ? rule.lastFiredAt + intervalMs : 0,
            rule.suppressedUntil ?? 0,
        );
        // 落在安靜時段就順延到時段結束（與服務端續排一致）。以前是直接不掛並清掉存量，
        // 拉回 outbox 後重掛時會把服務端已順延好的下一發也撤掉，安靜時段一過就不再聯絡。
        // 他在睡覺或繁忙行程時也往後挪到他醒著（和本地冷場重連同一套判斷），挪完再避開一次安靜時段
        const fireAt = rollPastPushQuietHours(nextAwakeAt(rule.characterId, rollPastPushQuietHours(Math.max(nextDueAt, Date.now() + 30_000))));

        const elapsedMinutes = Math.max(1, Math.round((fireAt - lastUserAt) / 60000));
        const { llmMessages, character, config, preset, regexes, userIdentity, privateTail } = await buildChatPromptMessages(
            session,
            history,
            { noLiveLocation: true, appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: elapsedMinutes, now: fireAt },
        );
        const invited = maybeAppendCallInvite(llmMessages, rule.characterId);
        maybeAppendShortcutCapability(llmMessages, { continuationAvailable: true });
        const weixinBotId = maybeAppendWeixinChannel(llmMessages, rule.characterId);
        const request = buildProviderRequest(config, preset, toLlmRequestMessages(llmMessages));
        const shortcutContinuation = buildOfflineShortcutContinuation(llmMessages, messages => {
            const req = buildProviderRequest(config, preset, toLlmRequestMessages(messages));
            return { url: req.url, headers: req.headers, body: stripPromptCacheControl(req.body), providerKind: req.providerKind };
        }, config.enableImageRecognition === true);
        // 先掛後清：POST 本身按同鍵先刪後插（冪等覆蓋），掛穩後再清理同字首的其他舊鍵
        //（舊連發序號、服務端續排的 "+" 字尾鍵）。之前是先清後掛，切後臺/殺程序
        // 發生在清理和重掛之間會把預約整個刪空——服務端從此無單可執行。
        const remaining = IDLE_RECONNECT_MAX_CONSECUTIVE - effectiveConsecutive - 1;
        const triggerKey = `idle:${rule.id}:${effectiveConsecutive}`;
        // 續排的下一發照他的作息和時區：先把之後每一格是不是在睡覺／繁忙、以及那時的「此刻」算好帶上去
        const idleChain = remaining > 0
            ? await buildIdleChainMeta({
                characterId: rule.characterId,
                fireAt,
                intervalMs,
                remaining,
                quietWin: buildQuietWindowMeta(),
                ctx: privateTail,
                hasNowSection: llmMessages.some(message => typeof message.content === "string" && message.content.includes("### 此刻\n")),
            })
            : null;
        const ruleStays = () => loadIdleReconnectRules().some(item => item.id === rule.id);
        if (!ruleStays()) return { ok: false, reason: GONE_REASON };
        if (!fresh()) return { ok: false, reason: MOVED_REASON };
        const posted = await postBailoutJob({
            triggerKey,
            kind: "timed_task",
            characterId: rule.characterId,
            stillFresh: () => fresh() && ruleStays(),
            executeAtMs: fireAt + 15_000,
            request,
            notifyTitle: character.name,
            weixinBotId,
            shortcutContinuation,
            merge: {
                sessionId: session.id,
                prevCount: 0,
                regexes,
                characterName: character.name,
                userName: userIdentity?.name ?? "使用者",
                appId: "chat",
                appTags: ["chat", "text", "idle_wake"],
                armAt: new Date(fireAt).toISOString(),
                idleReconnect: { ruleId: rule.id, firedAt: fireAt },
                // 連發：App 沒開時由服務端續排下一發，新版服務端（認得 idleChain）會把這一發說的話
                // 和新的現在接進下一發的請求，不會重複同一句；舊版服務端不認得 idleChain，只送這一發。
                // 不再送舊的 idleRepeat：舊版會原樣重放同一份快照，「現在」停在第一發、內容會重複。
                // App 開著（或下次打開）拉回這一發時，客戶端會用最新紀錄重掛下一發，取代服務端續排的那份。
                // nowSlots 只有新版服務端認得：下一發延到他醒著的時候，「此刻」換成那時的作息狀態、時區與關心規則；
                // 舊版服務端只看 quietWin（已併進他的睡覺時間）。
                ...(idleChain ? { idleChain } : {}),
            },
        });
        if (!ruleStays()) { void cancelBailoutPrefix(`idle:${rule.id}:`); return { ok: false, reason: GONE_REASON }; }
        if (!posted) return { ok: false, reason: "伺服器預約介面沒有確認成功" };
        if (invited) noteCallInvited(rule.characterId);
        // 清理不阻塞結果：新單已掛穩；舊鍵偶爾清不掉，下次任一重掛時機會再清
        void cancelBailoutPrefix(`idle:${rule.id}:`, triggerKey);
        // 只保留這次自己掛的鍵，同字首其他鍵（舊序號、服務端續排的 "+" 鍵）一律撤銷。
        // 新版服務端在寫 outbox 前就排好續排任務，上面那次清理已撤得到；舊版服務端是
        // 推送完才插入，延遲再掃一次兜住它。新鏈首發至少在 30 秒後才生成續排任務，10 秒時點不會誤傷。
        window.setTimeout(() => void cancelBailoutPrefix(`idle:${rule.id}:`, triggerKey), 10_000);
        return { ok: true };
    } catch (err) {
        console.warn("[PushBailout] idle reconnect arm failed:", err);
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
}

/** 定時喚醒（稍後主動聯絡）兜底：建立/重新整理時把到點生成預約到服務端。
 *  "已過X分鐘"的語境按預定觸發時刻精確烤入。 */
export async function armTimedWakeBailout(schedule: TimedWakeSchedule): Promise<BailoutArmResult> {
    if (isAutoApiPaused()) return PAUSED_RESULT;
    if (!bailoutEnabled()) return { ok: false, reason: "這個環境還沒有部署推送服務" };
    if (schedule.cancelled) return { ok: false, reason: "這件事已經取消" };
    try {
        if (!(await hasAccountPushSubscription())) return { ok: false, reason: "目前帳號沒有可用的離線推送訂閱" };
        // 雲端晚 15 秒才送，兩個時間都不能落在安靜時段。原本掛過的（後來才改安靜時段）也撤掉
        if (isWithinPushQuietHours(schedule.fireAt) || isWithinPushQuietHours(schedule.fireAt + 15_000)) {
            cancelBailoutKey(`timedwake:${schedule.id}`);
            return { ok: false, reason: "觸發時間落在推送安靜時段內" };
        }
        const session = loadChatSessions().find(s => s.id === schedule.sessionId);
        if (!session || session.isGroup || session.contactId !== schedule.characterId) return { ok: false, reason: "找不到對應的單聊對話" };
        const history = loadChatMessages(session.id), fresh = sameTalk(session.id);
        const elapsedMinutes = resolveTimedWakeElapsedMinutes(schedule, history);

        const said = schedule.source === "said", random = schedule.source === "random";
        const wakeTag = said ? "said_wake" : random ? "random_visit" : schedule.source === "user" ? "user_timed_wake" : "timed_wake";
        const { llmMessages, character, config, preset, regexes, userIdentity } = await buildChatPromptMessages(
            session,
            history,
            { noLiveLocation: true, appTags: ["chat", "text", wakeTag], timedWakeElapsedMinutes: elapsedMinutes, ...(said ? { saidWake: buildSaidWakePrompt(schedule, schedule.fireAt) } : random ? { saidWake: buildRandomVisitPrompt(schedule) } : { timedWakeIntent: wakeIntentText(schedule) }), now: schedule.fireAt },
        );
        // 隨機找你只傳文字和照片：不帶打電話；快捷動作會讓雲端再生成一次，也不帶
        const invited = !random && maybeAppendCallInvite(llmMessages, schedule.characterId);
        if (!random) maybeAppendShortcutCapability(llmMessages, { continuationAvailable: true });
        const weixinBotId = maybeAppendWeixinChannel(llmMessages, schedule.characterId);
        const request = buildProviderRequest(config, preset, toLlmRequestMessages(llmMessages));
        const shortcutContinuation = random ? null : buildOfflineShortcutContinuation(llmMessages, messages => {
            const req = buildProviderRequest(config, preset, toLlmRequestMessages(messages));
            return { url: req.url, headers: req.headers, body: stripPromptCacheControl(req.body), providerKind: req.providerKind };
        }, config.enableImageRecognition === true);
        // 組內容要一段時間：這中間刪掉、改掉或換成新的，就不掛了
        const stillThere = () => loadTimedWakeSchedules().some(item => item.id === schedule.id && item.fireAt === schedule.fireAt);
        if (!stillThere()) return { ok: false, reason: GONE_REASON };
        if (!fresh()) return { ok: false, reason: MOVED_REASON };
        const posted = await postBailoutJob({
            triggerKey: `timedwake:${schedule.id}`,
            kind: "timed_task",
            characterId: schedule.characterId,
            stillFresh: () => fresh() && stillThere(),
            executeAtMs: schedule.fireAt + 15_000,
            request,
            notifyTitle: character.name,
            weixinBotId,
            shortcutContinuation,
            merge: {
                sessionId: session.id,
                prevCount: 0,
                regexes,
                characterName: character.name,
                userName: userIdentity?.name ?? "使用者",
                appId: "chat",
                appTags: ["chat", "text", wakeTag],
                armAt: new Date(schedule.fireAt).toISOString(),
            },
        });
        // 送出去的路上才刪掉的（改時間的會自己重掛，同一個編號不能撤）
        if (!loadTimedWakeSchedules().some(item => item.id === schedule.id)) {
            cancelBailoutKey(`timedwake:${schedule.id}`);
            return { ok: false, reason: GONE_REASON };
        }
        if (posted && invited) noteCallInvited(schedule.characterId);
        if (posted && random) markVisitArmed(schedule.characterId, schedule.id, schedule.fireAt);
        return posted ? { ok: true } : { ok: false, reason: "伺服器預約介面沒有確認成功" };
    } catch (err) {
        console.warn("[PushBailout] timed wake arm failed:", err);
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
}

/** 經期關懷兜底：預測未來 7 天內的關懷日，為選中的角色各掛一單（每週期冪等）。 */
export async function armPeriodCareBailouts(onlyCharacterId?: string): Promise<void> {
    if (!bailoutEnabled() || isAutoApiPaused()) return;
    try {
        const config = loadMenstrualConfig();
        if (!config.periodCareEnabled || config.periodCareCharacterIds.length === 0) return;
        if (!(await hasAccountPushSubscription())) return;

        const records = loadMenstrualRecords();
        const now = new Date();
        for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
            const target = new Date(now.getTime() + dayOffset * 86_400_000);
            const targetDate = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(target.getDate()).padStart(2, "0")}`;
            const event = getMenstrualPeriodCareEvent(records, config, targetDate);
            if (!event) continue;

            // 當天 09:30 觸發；已過則 10 分鐘後
            const fireAt = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 9, 30).getTime();
            const baseExecuteAtMs = Math.max(fireAt, Date.now() + 10 * 60_000);
            // 這一天落在安靜時段就跳過這天（以前 return 會連後面幾天都不掛）
            if (isWithinPushQuietHours(baseExecuteAtMs)) continue;

            const sessions = loadChatSessions()
                .filter(session => !session.isGroup && config.periodCareCharacterIds.includes(session.contactId))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            const seen = new Set<string>();
            for (const session of sessions) {
                if (onlyCharacterId && session.contactId !== onlyCharacterId) continue;
                if (seen.has(session.contactId)) continue;
                seen.add(session.contactId);
                if (hasMenstrualPeriodCareTriggered(session.contactId, event.cycleKey)) continue;
                // 他那時還在睡或在繁忙行程：等他醒著再送（和本地經期關心同一套判斷）
                const executeAtMs = rollPastPushQuietHours(nextAwakeAt(session.contactId, baseExecuteAtMs));
                const characterName = loadCharacters().find(c => c.id === session.contactId)?.name ?? "小手機";
                const history = loadChatMessages(session.id), fresh = sameTalk(session.id);
                const { llmMessages, config: apiConfig, preset, regexes, userIdentity } = await buildChatPromptMessages(
                    session,
                    history,
                    { noLiveLocation: true, appTags: ["chat", "text", "period_care"], periodCareContext: event.context, now: executeAtMs },
                );
                maybeAppendShortcutCapability(llmMessages, { continuationAvailable: true });
                const request = buildProviderRequest(apiConfig, preset, toLlmRequestMessages(llmMessages));
                const shortcutContinuation = buildOfflineShortcutContinuation(llmMessages, messages => {
                    const req = buildProviderRequest(apiConfig, preset, toLlmRequestMessages(messages));
                    return { url: req.url, headers: req.headers, body: stripPromptCacheControl(req.body), providerKind: req.providerKind };
                }, apiConfig.enableImageRecognition === true);
                await postBailoutJob({
                    triggerKey: `periodcare:${session.contactId}:${event.cycleKey}`,
                    kind: "timed_task",
                    characterId: session.contactId,
                    stillFresh: () => fresh() && periodCareIds(loadMenstrualConfig()).includes(session.contactId),
                    executeAtMs,
                    request,
                    notifyTitle: characterName,
                    shortcutContinuation,
                    merge: {
                        sessionId: session.id,
                        prevCount: 0,
                        regexes,
                        characterName,
                        userName: userIdentity?.name ?? "使用者",
                        appId: "chat",
                        appTags: ["chat", "text", "period_care"],
                        armAt: new Date(executeAtMs).toISOString(),
                        periodCare: { characterId: session.contactId, cycleKey: event.cycleKey },
                    },
                });
            }
            return; // 只掛最近的一個關懷日
        }
    } catch (err) {
        console.warn("[PushBailout] period care arm failed:", err);
    }
}

let refreshingScheduled = false;
/** 重新準備到一半又有人要求（例如剛改了開關）：做完再跑一次 */
let refreshAgain = false;
const OUTBOX_PULL_TIMEBOX_MS = 1_500;

/** 重新整理所有"已知觸發時刻"的兜底快照（切後臺/啟動時呼叫，保證上下文最新）。 */
export async function refreshScheduledBailouts(): Promise<void> {
    if (!bailoutEnabled()) { setAutoApiCloudPending(false); return; }
    // 全部暫停：撤掉已經掛好的。沒撤成會自己再試，每次切到背景、重新打開也會再撤一次
    if (isAutoApiPaused()) { await cancelAutoBailouts(); return; }
    if (refreshingScheduled) { refreshAgain = true; return; }
    refreshingScheduled = true;
    rearmOnline = false;
    // 這一趟全部都會重新準備
    for (const timer of movedTimers.values()) clearTimeout(timer);
    movedTimers.clear();
    try {
        // 先把服務端已經送出、還沒拉回的訊息併進來：不然冷場規則的 lastFiredAt 還是舊的，
        // 會把已經送過的第 0 發再掛一次，變成重複發。切後臺時頁面隨時可能被凍結，
        // 最多等 1.5 秒：拉不完就照舊重掛（拉取本身繼續在背景跑完）
        try {
            const { consumeServerOutbox } = await import("./push-outbox-client");
            const pull = consumeServerOutbox({ force: true, rearmIdle: false }).then(() => true, () => true);
            const done = await Promise.race([
                pull,
                new Promise<false>(resolve => window.setTimeout(() => resolve(false), OUTBOX_PULL_TIMEBOX_MS)),
            ]);
            // 超時的話，拉完再用最新的 lastFiredAt 把冷場單重掛一次，蓋掉下面按舊紀錄掛的那份
            if (!done) void pull.then(async () => {
                for (const rule of loadIdleReconnectRules()) await armIdleReconnectBailout(rule);
            });
        } catch { /* 拉不到就照舊掛 */ }
        for (const schedule of loadTimedWakeSchedules()) {
            await armTimedWakeBailout(schedule);
        }
        for (const rule of loadIdleReconnectRules()) {
            await armIdleReconnectBailout(rule);
        }
        await armPeriodCareBailouts();
    } finally {
        refreshingScheduled = false;
        if (refreshAgain) { refreshAgain = false; void refreshScheduledBailouts(); }
    }
}

/** 沒掛成的（沒網路、雲端回錯）：連上再掛 */
let rearmOnline = false;
/** 她停下來這麼久才重新準備：連傳好幾則只做一次 */
const AFTER_HER_MS = 3_000;
/** 他的話一則則出現，等他說完 */
const AFTER_HIM_MS = 10_000;
const movedTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 聊天往前走了：這個聊天還沒觸發的定時、隨機找你、冷場、經期關心，雲端那份用最新的聊天重新準備（不呼叫模型）。
 * 她說話時先把舊的撤掉再等，這樣就算接著關掉 App，雲端也不會拿舊的那份去送。
 */
export function rearmAfterTalk(sessionId: string, hers: boolean): void {
    if (!bailoutEnabled() || isAutoApiPaused() || peekAccountPushSubscribed() === false) return;
    if (hers) void revokeStaleJobs(sessionId);
    // 分開計時：他一則則回的時候，不能把她那次一直往後推
    const slot = `${hers ? "her" : "him"}:${sessionId}`;
    clearTimeout(movedTimers.get(slot));
    movedTimers.set(slot, setTimeout(() => { movedTimers.delete(slot); void rearmSession(sessionId); }, hers ? AFTER_HER_MS : AFTER_HIM_MS));
}
async function rearmSession(sessionId: string): Promise<void> {
    const session = loadChatSessions().find(item => item.id === sessionId);
    if (!session || session.isGroup) return;
    for (const schedule of loadTimedWakeSchedules()) if (schedule.sessionId === sessionId && schedule.fireAt > Date.now()) await armTimedWakeBailout(schedule);
    for (const rule of loadIdleReconnectRules()) if (rule.sessionId === sessionId) await armIdleReconnectBailout(rule);
    if (loadMenstrualConfig().periodCareCharacterIds.includes(session.contactId)) await armPeriodCareBailouts(session.contactId);
}

const SWEEP_EVERY_MS = 10 * 60_000;
let lastSweepAt = 0;
/** 打開、切回 Float 時跟雲端對一次 */
function sweepOnOpen(): void {
    if (Date.now() - lastSweepAt < SWEEP_EVERY_MS) return;
    lastSweepAt = Date.now();
    void sweepCloudJobs();
}

/** 安裝重新整理鉤子：切後臺時 + 啟動後一次。 */
export function installScheduledBailoutRefresher(): void {
    if (typeof window === "undefined") return;
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) void refreshScheduledBailouts(); else sweepOnOpen();
    });
    window.setTimeout(sweepOnOpen, 2_000);
    window.addEventListener("online", () => { void flushCloudUndo().then(() => { if (rearmOnline) void refreshScheduledBailouts(); }); });
    window.setTimeout(() => { void refreshScheduledBailouts(); }, 20_000);
    // 她喊停或又自己提起：雲端那份是照之前的聊天準備的，重新準備一次（不呼叫模型）
    window.addEventListener(RESTED_TOPICS_CHANGED_EVENT, () => { void refreshScheduledBailouts(); });
    // 世界書有條目改成（或不再是）「他還不知道」：雲端先備好的那幾份重做；追問那份不能重做，直接撤掉，App 開著時照常追問
    window.addEventListener(HIDDEN_ENTRIES_CHANGED_EVENT, () => {
        if (!bailoutEnabled()) return;
        void cancelBailoutPrefix("followup:");
        void refreshScheduledBailouts();
    });
}

/** 撤銷追問兜底預約：帶 count 只撤該輪的精確鍵，不帶則撤該會話全部。 */
export function cancelFollowUpBailout(sessionId: string, count?: number): void {
    if (!bailoutEnabled()) return;
    void revokeCloudJobs([typeof count === "number" ? `followup:${sessionId}:${count}` : `followup:${sessionId}:*`]);
}
