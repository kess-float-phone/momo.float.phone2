// 離線推送·回端合併：App 開啟/回前臺時拉取服務端生成的原始輸出，
// 用客戶端同一條解析管線（輸出正則 → parseAndSaveResponse）落進聊天記錄。

import { waitForWrites } from "./durable-table";
import { settleSessionMemory } from "./chat-memory-settle";
import { parseAndSaveResponse, scheduleFollowUp } from "./follow-up-service";
import { applyOutputRegex } from "./llm-prompt-assembler";
import type { RegexConfig } from "./settings-types";
import { stripHallucinatedTimestamps } from "./llm-provider-adapter";
import { MacroEngine } from "./macro-engine";
import { getActiveAppTags } from "./content-tag-utils";
import { loadChatMessages, loadChatSessions, reindexSessionMessageOrdersByTime, type ChatMessage } from "./chat-storage";
import { hasAccountPushSubscription } from "./push-client";
import { isPersonalPushCloudActive, loadPersonalPushCloudState, personalPushFetch, readPersonalPushTable } from "./personal-push-cloud";
import { loadTimedWakeSchedules, removeTimedWakeSchedule } from "./timed-wake-storage";
import { noteProactive, proactiveKind } from "./proactive-log";
import { noteTimedWakeDelivered } from "./timed-wake-failed";
import { markSaidWakeDone } from "./said-wake-store";
import { appendBridgeFeed } from "./reality-bridge/storage";
import { loadScreenChatSettings, saveScreenChatAck } from "./reality-bridge/storage";

type OutboxEntry = {
    id: string;
    session_id: string | null;
    trigger_key: string | null;
    raw_text: string;
    meta: {
        sessionId?: string;
        followUpIndex?: number;
        /** 追問排期時她最後一則訊息的編號：用來分辨是哪一輪的第幾次追問 */
        roundUserMessageId?: string;
        prevCount?: number;
        regexes?: RegexConfig[];
        characterName?: string;
        userName?: string;
        appId?: string;
        appTags?: string[];
        followUpCount?: number;
        armAt?: string;
        /** 雲端觸發快捷動作失敗的摘要；成功時不帶這個欄位 */
        shortcutDeliveryError?: string;
        /** 是誰的、哪一台掛的；2027-01-01 以前掛的沒有 */
        characterId?: string;
        device?: string;
        periodCare?: { characterId?: string; cycleKey?: string };
        idleReconnect?: { ruleId?: string; firedAt?: number };
    } | null;
    created_at: string;
};

/** 這次打開以來已經放進聊天的雲端訊息 */
const mergedIds = new Set<string>();
let consuming = false;
let lastConsumeAt = 0;
let consumerInstalled = false;
let consumeRequestTimer: number | null = null;
const OUTBOX_BATCH_SIZE = 20;
const MAX_OUTBOX_BATCHES_PER_PASS = 10;
const OUTBOX_FOREGROUND_CHECK_INTERVAL_MS = 5 * 60 * 1000;

function getTimedWakeIdFromTriggerKey(triggerKey: string | null): string | null {
    if (!triggerKey?.startsWith("timedwake:")) return null;
    const id = triggerKey.slice("timedwake:".length);
    return id.trim() || null;
}

/** 雲端寫這則回覆時看得到的訊息：之後才傳的紅包、轉帳不能被它收走。時間看不懂就照原本的全部 */
export function seenByCloud(messages: ChatMessage[], at: string): ChatMessage[] {
    const until = Date.parse(at);
    return Number.isFinite(until) ? messages.filter(m => !(Date.parse(m.createdAt) > until)) : messages;
}

/** 雲端代發的固定時間、冷場重連、稍後聯絡：照掛單時的種類認，標成他先開口的那一次。追發看 followUpIndex；認不出來的不標 */
export function cloudProactiveId(entry: { id: string; trigger_key: string | null; meta?: unknown }): string | undefined {
    return /^(?:idle|timedwake):/.test(entry.trigger_key ?? "") || (entry.meta as { idleReconnect?: { ruleId?: string } } | null)?.idleReconnect?.ruleId
        ? `outbox_${entry.id}` : undefined;
}

/** 雲端替他來過了：要在存進聊天之前記，他這次又說晚點再來時才不會接著排 */
function noteSaidWakeCame(triggerKey: string | null): void {
    const id = getTimedWakeIdFromTriggerKey(triggerKey), wake = id ? loadTimedWakeSchedules().find(item => item.id === id) : undefined;
    if (wake?.said) markSaidWakeDone({ messageId: wake.said.messageId, sessionId: wake.sessionId, at: Date.now(), came: true });
}

function clearTimedWakeIfHandled(triggerKey: string | null): void {
    const timedWakeId = getTimedWakeIdFromTriggerKey(triggerKey);
    if (!timedWakeId) return;
    removeTimedWakeSchedule(timedWakeId);
    noteTimedWakeDelivered(timedWakeId);
}

/**
 * 這一筆放哪裡。原本的聊天還在就放那裡；聊天重開過，放進他現在的聊天；角色刪掉了就收掉。
 * 看不出是這台掛的（可能是另一台裝置的）、他現在沒有聊天的，先留著。
 */
async function placeFor(entry: OutboxEntry): Promise<{ sessionId: string; moved?: true } | { drop: boolean; note: string; characterId?: string }> {
    const meta = entry.meta ?? {}, sessionId = meta.sessionId || entry.session_id || "";
    if (sessionId && loadChatSessions().some(item => item.id === sessionId)) return { sessionId };
    const [{ loadCharacters }, { isCharacterGone }, { loadIdleReconnectRules }, { cloudDeviceId, currentRoomOf, isOwnLegacy }] = await Promise.all([
        import("./character-storage"), import("./gone"), import("./idle-reconnect-storage"), import("./cloud-jobs"),
    ]);
    const characters = loadCharacters();
    const others = { drop: false, note: "這台沒有這個聊天，可能是另一台裝置的" };
    // 角色還沒讀進來、別台掛的：不動
    if (!characters.length || !(meta.device ? meta.device === cloudDeviceId() : await isOwnLegacy(entry.created_at))) return others;
    const sameName = characters.filter(item => item.name === meta.characterName);
    // 舊單沒有寫是誰：照經期關心、冷場規則認，再不行才照名字，同名的有兩位就不猜
    const characterId = meta.characterId ?? meta.periodCare?.characterId
        ?? loadIdleReconnectRules().find(item => item.id === meta.idleReconnect?.ruleId)?.characterId
        ?? (sameName.length === 1 ? sameName[0].id : undefined);
    if (characterId ? isCharacterGone(characterId) : !sameName.length) return { drop: true, note: "角色已經刪掉，收掉了", characterId };
    const room = characterId ? currentRoomOf(characterId) : undefined;
    return room ? { sessionId: room.id, moved: true } : { drop: false, note: characterId ? "他現在沒有聊天室，開了會放進去" : "有同名的角色，分不出是誰", characterId };
}

/** 這一輪追問：從她最後一次說話到她下一次說話之前。舊資料沒記編號，就用雲端生成時間找 */
function followUpRound(messages: ChatMessage[], userMessageId: string | undefined, generatedAt: string): { key: string; messages: ChatMessage[] } {
    let start = userMessageId ? messages.findIndex(m => m.role === "user" && m.id === userMessageId) : -1;
    if (start < 0) {
        const until = Date.parse(generatedAt);
        messages.forEach((m, index) => { if (m.role === "user" && !(Date.parse(m.createdAt) > until)) start = index; });
    }
    const end = messages.findIndex((m, index) => index > start && m.role === "user");
    return { key: messages[start]?.id ?? "", messages: messages.slice(start + 1, end < 0 ? undefined : end) };
}

/**
 * 閘道器只給最舊的 20 筆。前面卡著找不到對話的（要留著，不能標成已收到）時，
 * 直接向使用者自己的資料庫往後讀一頁。讀不到回 null。
 */
async function readOutboxPast(offset: number): Promise<OutboxEntry[] | null> {
    return readPersonalPushTable<OutboxEntry>(
        "push_outbox?user_id=eq.owner&consumed_at=is.null"
        + `&select=id,session_id,trigger_key,raw_text,meta,created_at&order=created_at.asc&offset=${offset}&limit=${OUTBOX_BATCH_SIZE}`,
    );
}

type ConsumeOptions = { silent?: boolean; force?: boolean; rearmIdle?: boolean };

let consumeInFlight: Promise<void> | null = null;
/** 拉取途中又來了強制拉取（有新通知）：這趟結束後再拉一次 */
let consumeAgain: ConsumeOptions | null = null;

const LOCK_WAIT_MS = 5_000;

/** 同時開兩個分頁時輪流收，後面那個就看得到前面已經收走的 */
async function consumeExclusively(options?: ConsumeOptions): Promise<void> {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks?.request) return consumeServerOutboxPass(options);
    let mine = false;
    const giveUp = new AbortController();
    const timer = setTimeout(() => giveUp.abort(), LOCK_WAIT_MS);
    try {
        await locks.request("float_push_outbox", { signal: giveUp.signal }, async () => {
            mine = true;
            clearTimeout(timer);
            await consumeServerOutboxPass(options);
        });
    } catch (err) {
        if (mine) throw err;
        // 另一個分頁被系統凍住、一直不放手：照樣收，訊息不能卡著不來
        await consumeServerOutboxPass(options);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * 拉回服務端代為生成的訊息並併進聊天。正在拉的時候再呼叫，會等同一趟拉完（不另開一趟），
 * 呼叫端可以放心 await 到「收件匣已併完」。
 * rearmIdle：併到冷場重連的訊息後，馬上用最新紀錄與新的現在重掛下一發（預設開）。
 */
export function consumeServerOutbox(options?: ConsumeOptions): Promise<void> {
    if (consumeInFlight) {
        if (options?.force === true) consumeAgain = options;
        return consumeInFlight;
    }
    consumeInFlight = (async () => {
        await consumeExclusively(options);
        // 補拉最多三次，不會變成一直輪詢
        for (let extra = 0; extra < 3 && consumeAgain; extra += 1) {
            const next: ConsumeOptions = consumeAgain;
            consumeAgain = null;
            await consumeExclusively(next);
        }
    })().finally(() => { consumeInFlight = null; consumeAgain = null; });
    return consumeInFlight;
}

async function consumeServerOutboxPass(options?: ConsumeOptions): Promise<void> {
    if (typeof window === "undefined") return;
    // 共享回傳箱已緊急停用：沒有個人 Supabase 時直接結束，不請求 status/outbox。
    if (!isPersonalPushCloudActive()) return;
    if (consuming) return;
    if (options?.force !== true && Date.now() - lastConsumeAt < OUTBOX_FOREGROUND_CHECK_INTERVAL_MS) return;
    // 沒有任何裝置訂閱推送時，服務端不可能產生普通離線回傳；避免所有線上使用者空輪詢。
    if (!loadScreenChatSettings().enabled && !(await hasAccountPushSubscription())) return;
    consuming = true;
    lastConsumeAt = Date.now();
    const passStartMs = Date.now();
    // 這趟併到的冷場重連規則：併完後重掛下一發
    const idleFiredRuleIds = new Set<string>();
    try {
        // 共享回傳箱已停用，只讀取使用者自己的 Supabase。
        const sources: Array<"personal" | "shared"> = ["personal"];
        const handledTriggerKeys = new Set<string>();
        for (const source of sources) {
          let offset = 0;
          let canSkip = true;
          for (let batch = 0; batch < MAX_OUTBOX_BATCHES_PER_PASS; batch += 1) {
            let past = offset > 0 ? await readOutboxPast(offset) : null;
            if (offset > 0 && !past) { canSkip = false; offset = 0; }
            if (!past) {
                const response = await (source === "personal"
                    ? personalPushFetch("outbox")
                    : fetch("/api/push/outbox", { credentials: "include" }))
                    .catch(() => null);
                if (!response || !response.ok) break;
                const data = await response.json().catch(() => ({})) as { ok?: boolean; entries?: OutboxEntry[] };
                past = data.ok && Array.isArray(data.entries) ? data.entries : [];
            }
            const entries = past;
            if (entries.length === 0) break;

            const consumedIds: string[] = [];
            let missingSessions = 0;
            let blocked = false;
            for (const entry of entries) {
                // 上次已經放進聊天、只是還沒跟雲端說收到的：不再放一次
                if (mergedIds.has(entry.id)) { consumedIds.push(entry.id); continue; }
                try {
                    // 追問的鍵每一輪都從 1 重新編，不能只看鍵，下面連同輪次一起比
                    const isFollowUp = typeof entry.meta?.followUpIndex === "number";
                    if (!isFollowUp && entry.trigger_key && handledTriggerKeys.has(entry.trigger_key)) {
                        consumedIds.push(entry.id);
                        continue;
                    }
                    const meta = entry.meta || {};

                    if ((meta as { kind?: string }).kind === "bridge") {
                        const bridgeMeta = meta as Record<string, unknown> & {
                            reply?: { sessionId?: string; regexes?: RegexConfig[]; characterName?: string; userName?: string; appId?: string; appTags?: string[] } | null;
                            screenChat?: boolean;
                            screenChatCharacterId?: string;
                            screenChatSequence?: number;
                            screenChatResponseBatchId?: string;
                            screenChatAssistantAt?: string;
                        };
                        const engine = await import("./reality-bridge/engine");
                        const applied = await engine.applyServerBridgeEntry(bridgeMeta as Parameters<typeof engine.applyServerBridgeEntry>[0]);
                        const replyMeta = bridgeMeta.reply || null;
                        const replySessionId = applied.sessionId || replyMeta?.sessionId || "";
                        if (entry.raw_text.trim() && replySessionId) {
                            const responseBatchId = typeof bridgeMeta.screenChatResponseBatchId === "string"
                                ? bridgeMeta.screenChatResponseBatchId
                                // 跟一般回覆一樣記著雲端編號：上次沒回報到就關掉，重開不再多一則
                                : `outbox_${entry.id}`;
                            const existing = loadChatMessages(replySessionId);
                            const alreadyImported = existing.some(message => message.responseBatchId === responseBatchId);
                            if (!alreadyImported) {
                                let text = stripHallucinatedTimestamps(entry.raw_text.trim());
                                const regexes = Array.isArray(replyMeta?.regexes) ? replyMeta.regexes : [];
                                if (regexes.length > 0) {
                                    const macroEngine = new MacroEngine(replyMeta?.characterName ?? "", replyMeta?.userName ?? "使用者");
                                    const activeTags = getActiveAppTags(replyMeta?.appId ?? "chat", { appTags: replyMeta?.appTags });
                                    text = applyOutputRegex(text, regexes, { macroEngine, activeTags });
                                }
                                const { hasVisible, newCount, stateValues } = await parseAndSaveResponse(
                                    text,
                                    replySessionId,
                                    0,
                                    undefined,
                                    seenByCloud(existing, entry.created_at),
                                    {
                                        silent: options?.silent !== false,
                                        responseBatchId,
                                        createdAt: bridgeMeta.screenChatAssistantAt,
                                    },
                                );
                                settleSessionMemory(replySessionId);
                                if (hasVisible && newCount < 10) scheduleFollowUp(replySessionId, newCount, stateValues);
                            }
                            if (bridgeMeta.screenChat === true) reindexSessionMessageOrdersByTime(replySessionId);
                        }
                        if (
                            bridgeMeta.screenChat === true
                            && typeof bridgeMeta.screenChatCharacterId === "string"
                            && Number.isSafeInteger(bridgeMeta.screenChatSequence)
                        ) {
                            saveScreenChatAck(bridgeMeta.screenChatCharacterId, Number(bridgeMeta.screenChatSequence));
                        }
                        consumedIds.push(entry.id);
                        if (entry.trigger_key) handledTriggerKeys.add(entry.trigger_key);
                        continue;
                    }
                    // 雲端觸發快捷動作失敗的診斷行：角色已經說了"我去看一眼"卻什麼
                    // 都沒發生，寫進現實橋動態讓使用者查得到原因。這是一條獨立的
                    // outbox 行（雲端在投遞之後才寫），不是角色訊息——消費掉即可，
                    // 絕不能走下面的建訊息流程，否則聊天裡會憑空多出一條。
                    if ((meta as { kind?: string }).kind === "shortcut_delivery_error") {
                        const detail = typeof meta.shortcutDeliveryError === "string"
                            ? meta.shortcutDeliveryError
                            : entry.raw_text;
                        try {
                            appendBridgeFeed({
                                id: `shortcut_fail_${entry.id}`,
                                type: "快捷動作",
                                payload: detail,
                                rules: [],
                                actions: [],
                                error: detail,
                                receivedAt: new Date().toISOString(),
                            });
                        } catch { /* 動態寫失敗不影響其餘條目消費 */ }
                        consumedIds.push(entry.id);
                        continue;
                    }
                    const place = await placeFor(entry);
                    const log = (result: { sessionId?: string; characterId?: string; placed: boolean; note?: string }) => noteProactive({ id: entry.id, at: entry.created_at, kind: proactiveKind(meta.appTags, entry.trigger_key), ...result });
                    if (!("sessionId" in place)) {
                        log({ characterId: place.characterId, placed: false, note: place.note });
                        if (place.drop) consumedIds.push(entry.id);
                        else missingSessions += 1;
                        continue;
                    }
                    const { sessionId, moved } = place;

                    // 寫進聊天的訊息帶著雲端編號：上次沒跟雲端說到「收到了」就關掉的，重開後認得出來
                    const responseBatchId = `outbox_${entry.id}`;
                    const followUpIndex = typeof meta.followUpIndex === "number" ? meta.followUpIndex : undefined;
                    const existingMessages = loadChatMessages(sessionId);
                    const round = followUpIndex ? followUpRound(existingMessages, meta.roundUserMessageId, entry.created_at) : null;
                    const handledKey = entry.trigger_key && round ? `${entry.trigger_key}|${round.key}` : entry.trigger_key;
                    if (
                        existingMessages.some(m => m.responseBatchId === responseBatchId)
                        || (round && handledKey && handledTriggerKeys.has(handledKey))
                        || round?.messages.some(m => m.role === "assistant" && m.followUpIndex === followUpIndex)
                    ) {
                        if (!existingMessages.some(m => m.responseBatchId === responseBatchId)) log({ sessionId, placed: false, note: "手機這邊已經送過，沒有重複放" });
                        clearTimedWakeIfHandled(entry.trigger_key);
                        consumedIds.push(entry.id);
                        if (handledKey) handledTriggerKeys.add(handledKey);
                        continue;
                    }

                    const periodCare = meta.periodCare;
                    if (periodCare?.characterId && periodCare.cycleKey) {
                        const { saveMenstrualPeriodCareTrigger } = await import("./menstrual-storage");
                        saveMenstrualPeriodCareTrigger({ characterId: periodCare.characterId, sessionId, cycleKey: periodCare.cycleKey });
                    }

                    const idleMeta = meta.idleReconnect;
                    if (idleMeta?.ruleId) {
                        const { markIdleReconnectFired } = await import("./idle-reconnect-storage");
                        markIdleReconnectFired(idleMeta.ruleId, typeof idleMeta.firedAt === "number" ? idleMeta.firedAt : Date.now());
                        idleFiredRuleIds.add(idleMeta.ruleId);
                    }

                    const armAtMs = typeof meta.armAt === "string" ? Date.parse(meta.armAt) : NaN;
                    // 手機自己也送過同一則，才不再放一次。他先開口的那幾種：中間她說過話，後面的是在回她，不是同一則，通知跳過的照樣要看得到
                    const reachedOut = Boolean(cloudProactiveId(entry) || periodCare);
                    const since = existingMessages.filter(m => Date.parse(m.createdAt) > armAtMs && Date.parse(m.createdAt) < passStartMs);
                    const answered = reachedOut ? since.findIndex(m => m.role === "user") : -1;
                    if (!moved && (answered < 0 ? since : since.slice(0, answered)).some(m => m.role === "assistant")) {
                        log({ sessionId, placed: false, note: "手機這邊已經送過，沒有重複放" });
                        clearTimedWakeIfHandled(entry.trigger_key);
                        consumedIds.push(entry.id);
                        if (handledKey) handledTriggerKeys.add(handledKey);
                        continue;
                    }

                    let text = stripHallucinatedTimestamps(entry.raw_text.trim());
                    const regexes = Array.isArray(meta.regexes) ? meta.regexes : [];
                    if (regexes.length > 0) {
                        const macroEngine = new MacroEngine(meta.characterName ?? "", meta.userName ?? "使用者");
                        const activeTags = getActiveAppTags(meta.appId ?? "chat", { appTags: meta.appTags, followUpCount: meta.followUpCount });
                        text = applyOutputRegex(text, regexes, { macroEngine, activeTags });
                    }

                    // 雲端執行過的快捷動作標記：在原始位置落一對 tool_call/tool_notice——
                    // 上下文裡保留標記原文，UI 顯示與小手機內直接呼叫一致
                    const rawMarker = (meta as { shortcutMarker?: { text?: unknown; insertAt?: unknown; name?: unknown } }).shortcutMarker;
                    const shortcutMarker = rawMarker
                        && typeof rawMarker.text === "string" && rawMarker.text
                        && typeof rawMarker.name === "string" && rawMarker.name
                        ? {
                            text: rawMarker.text,
                            insertAt: typeof rawMarker.insertAt === "number" && Number.isFinite(rawMarker.insertAt)
                                ? rawMarker.insertAt
                                : Number.MAX_SAFE_INTEGER,
                            name: rawMarker.name,
                        }
                        : undefined;
                    noteSaidWakeCame(entry.trigger_key);
                    // 隨機找你：只收打字的和最多一張照片，也不接著排追問
                    const random = meta.appTags?.includes("random_visit") === true;
                    // 後面已經有聊天了（重開過的、他來了之後她又說話的）：照他傳的時間排回去，也不再追問
                    const late = moved || ((reachedOut || followUpIndex) && existingMessages.some(m => m.role === "user" && Date.parse(m.createdAt) > Date.parse(entry.created_at)));
                    const { hasVisible, newCount, stateValues } = await parseAndSaveResponse(
                        text,
                        sessionId,
                        meta.prevCount ?? 0,
                        followUpIndex,
                        seenByCloud(existingMessages, typeof meta.armAt === "string" ? meta.armAt : entry.created_at),
                        { silent: options?.silent !== false, responseBatchId, proactiveId: cloudProactiveId(entry), ...(late ? { createdAt: entry.created_at } : {}), ...(random ? { only: "photo" as const } : {}), ...(shortcutMarker ? { shortcutMarker } : {}) },
                    );
                    if (late) reindexSessionMessageOrdersByTime(sessionId);
                    log({ sessionId, placed: hasVisible, note: hasVisible ? moved && "原本的聊天刪掉了，放進現在的" || undefined : "他這次沒有說話" });
                    settleSessionMemory(sessionId);
                    if (hasVisible && newCount < 10 && !random && !late) scheduleFollowUp(sessionId, newCount, stateValues);
                    clearTimedWakeIfHandled(entry.trigger_key);
                    consumedIds.push(entry.id);
                    if (handledKey) handledTriggerKeys.add(handledKey);
                } catch (err) {
                    console.warn("[PushOutbox] merge failed for entry:", entry.id, err);
                    noteProactive({ id: entry.id, at: entry.created_at, kind: proactiveKind(entry.meta?.appTags, entry.trigger_key), sessionId: entry.meta?.sessionId, characterId: entry.meta?.characterId, placed: false, note: "放進聊天時出錯，下次打開再試" });
                    // 螢幕速聊各輪有嚴格因果順序；前一輪未合併時不能越過它消費後一輪。
                    if ((entry.meta as { screenChat?: boolean } | null)?.screenChat === true) { blocked = true; break; }
                }
            }

            // 這頁一筆都沒收、也不是因為找不到對話：再讀也一樣，停
            if (consumedIds.length === 0) {
                if (blocked || !canSkip || missingSessions === 0 || entries.length < OUTBOX_BATCH_SIZE) break;
                offset += entries.length;
                continue;
            }
            for (const id of consumedIds) mergedIds.add(id);
            // 真的寫進手機了才跟雲端說收到。還沒寫進去就先不說，下次再確認；這時關掉，雲端還留著
            if (await waitForWrites(30_000) > 0) break;
            const ackInit: RequestInit = {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ids: consumedIds }),
            };
            const ackResponse = await (source === "personal"
                ? personalPushFetch("outbox", ackInit)
                : fetch("/api/push/outbox", { ...ackInit, credentials: "include" }))
                .catch(() => null);
            if (!ackResponse || !ackResponse.ok) break;
            if (blocked || entries.length < OUTBOX_BATCH_SIZE) break;
            if (canSkip && (missingSessions > 0 || offset > 0)) offset += entries.length - consumedIds.length;
          }
        }
    } finally {
        consuming = false;
    }
    // 冷場連發：這一發已經寫進聊天紀錄，下一發用最新紀錄（含這一則）與新的現在重組再掛，
    // 取代服務端自己續排的那份（掛新單時會清掉同規則的舊鍵）。
    if (options?.rearmIdle !== false && idleFiredRuleIds.size > 0) {
        try {
            const [{ loadIdleReconnectRules }, { armIdleReconnectBailout }] = await Promise.all([
                import("./idle-reconnect-storage"),
                import("./push-bailout-client"),
            ]);
            for (const rule of loadIdleReconnectRules()) {
                if (idleFiredRuleIds.has(rule.id)) await armIdleReconnectBailout(rule);
            }
        } catch (err) {
            console.warn("[PushOutbox] idle re-arm failed:", err);
        }
    }
}

/** 安裝自動消費鉤子：啟動後拉一次，之後每次回前臺再拉。 */
export function installServerOutboxConsumer(): void {
    if (typeof window === "undefined" || consumerInstalled) return;
    consumerInstalled = true;

    // 啟動時保留 5 分鐘節流；回前臺和 SW 明確告知新訊息時強制補拉。
    // iOS 會在後臺凍結頁面，如果回前臺仍被節流，螢幕速聊訊息只能等到下次重啟才會合併。
    const requestConsume = (force = false) => {
        if (consumeRequestTimer !== null) window.clearTimeout(consumeRequestTimer);
        consumeRequestTimer = window.setTimeout(() => {
            consumeRequestTimer = null;
            void consumeServerOutbox({ force });
        }, 150);
    };

    requestConsume(false);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) requestConsume(true);
    });
    navigator.serviceWorker?.addEventListener("message", (event) => {
        if (event.data?.type === "push_outbox_ready") {
            requestConsume(true);
            return;
        }
        if (event.data?.type === "run_shortcut" && typeof event.data.url === "string") {
            const url: string = event.data.url;
            // 站點線的 /shortcut-run 票據地址、個人線的同源轉發路由，
            // 或個人雲網關自己的 run 入口
            const personal = loadPersonalPushCloudState();
            const allowed = url.startsWith(`${window.location.origin}/shortcut-run`)
                || url.startsWith(`${window.location.origin}/personal-shortcut-run?`)
                || (personal !== null && url.startsWith(`${personal.url}/functions/v1/ai-phone-push?action=run&`));
            if (allowed) window.location.href = url;
        }
    });
}
