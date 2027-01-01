/**
 * Background follow-up service.
 * Runs independently of any React component — fires follow-ups
 * even when the user is not inside the chat room.
 * Messages are saved to storage; UI is notified via CustomEvent.
 */

import { withVoiceTone } from "./voice-tone";
import { isAutoApiPaused } from "./auto-api-pause";
import { failureDetail, pushReplyFailure } from "./reply-failure";
import { pushApiLog } from "./api-log-store";
import { UNSURE_REASON, clearTimedWakeSending, loadTimedWakeSending, markTimedWakeSending, mayStillArrive, pushTimedWakeNotice, removeTimedWakeNotice, timedProactiveId, timedWakeArrived, type TimedWakeSending } from "./timed-wake-failed";
import { aftertalkPromptFor, isAftertalkWanted, markAftertalkUsed, planAftertalk, unmarkAftertalkUsed, type AftertalkPlan } from "./group-aftertalk";
import { settleSessionMemory } from "./chat-memory-settle";
import { dropCrossWorldMoneyParts } from "./real-world/money";
import {
    getActiveChatSessionId,
    loadChatSessions,
    loadChatMessages,
    pushChatMessage,
    loadAllFollowUpSchedules,
    saveFollowUpSchedule,
    clearFollowUpSchedule,
    updateMessageMediaData,
    createResponseBatchId,
    isChatSessionGone,
    getLatestCharacterStateValues,
    CHAT_MESSAGE_PUSHED_EVENT,
    CHAT_MESSAGES_DELETED_EVENT,
    CHAT_RESPONSE_BATCH_REPLACED_EVENT,
} from "./chat-storage";
import type { ChatMessage, StateValue } from "./chat-storage";
import { claimRedPacket, declineRedPacket, findSeenMoney, settleTransfer } from "./chat-money";
import { generateChatCompletion, flattenCompletionResult, PARTIAL_REPLY_NOTICE } from "./chat-engine";
import { GENERATION_OTHER_TAB_MESSAGE, GenerationBusyError, claimAcrossTabs, isGenerationRunning } from "./generation-runs";
import { beginGenerationJournal, keepReceivedReply, type GenerationJournal } from "./generation-journal";
import { isAbortError } from "./abort-utils";
import { beginReveal } from "./reveal-queue";
import { armFollowUpBailout, armIdleReconnectBailout, cancelBailoutKey, cancelBailoutPrefix, cancelFollowUpBailout, rearmAfterTalk, startBailoutHeartbeat } from "./push-bailout-client";
import { isWithinPushQuietHours } from "./push-client";
import {
    IDLE_RECONNECT_MAX_CONSECUTIVE,
    loadIdleReconnectRules,
    markIdleReconnectFired,
    resetIdleReconnectForSession,
    suppressIdleReconnectUntil,
    type IdleReconnectRule,
} from "./idle-reconnect-storage";
import { loadFollowUpConfig } from "./settings-storage";
import { parseAIResponse } from "./rich-message-parser";
import type { ParsedMessagePart } from "./rich-message-parser";
import { getStatusRegionConfig, isCustomStatusRegionActive } from "./chat-status-region";
import { isKnownStickerLabel } from "./sticker-data";
import { loadCharacters } from "./character-storage";
import { saveCharacterRemarkForUser } from "./character-remark";
import { silenceBefore } from "./follow-up-marks";
import { isCharacterGone } from "./gone";
import { getPresence } from "./char-presence";
import { characterRestingAt } from "./proactive-timing";
import { bypassReplyHoldOnce, clearReplyHold, holdReplyIfNeeded, listReplyHolds } from "./reply-hold";
import { recordCharMoneyAction } from "./char-wallet";
import { bgSetInterval } from "./bg-timer";
import { noteLocalProactive } from "./proactive-log";
import { isBackgroundRetryBlocked, recordBackgroundFailure, recordBackgroundSuccess } from "./background-retry";
import { dispatchChatMessageNotice, noticeText } from "./chat-notification-events";
import { settleShoppingPaymentRequest } from "./shopping-payment-request";
import {
    createPendingChatGeneratedImageData,
    generateAndApplyChatGeneratedImage,
    isPendingChatGeneratedImageMessage,
} from "./generated-image-retry";
import {
    loadTimedWakeSchedules,
    removeTimedWakeSchedule,
    type TimedWakeSchedule,
} from "./timed-wake-storage";
import { syncPlanWakes, wakeIntentText } from "./plan-wakes";
import { dropSaidWakes, markSaidWakeCame, noteSaidWake, saidWakeReady, syncSaidWakes } from "./said-wake";
import { buildSaidWakePrompt } from "./said-wake-prompt";
import { markRandomVisitCame, randomVisitReady, syncRandomVisits } from "./random-visits";
import { buildRandomVisitPrompt } from "./random-visits-prompt";
import { isRandomVisitOn } from "./random-visits-store";
import { limitParts, rawWithoutExtraPhotos, type ReplyLimit } from "./reply-limit";
import { rawWithoutCall } from "./call-marker";
import { holdCallOpening, mayRing } from "./char-calls";
import { CALENDAR_UPDATED_EVENT } from "./calendar-storage";
import {
    getMenstrualPeriodCareEvent,
    hasMenstrualPeriodCareTriggered,
    loadMenstrualConfig,
    loadMenstrualRecords,
    saveMenstrualPeriodCareTrigger,
    type MenstrualPeriodCareEvent,
} from "./menstrual-storage";
import { explainRequestFailure } from "./usage-log";

// ── Constants ──────────────────────────────────────────────
const MAX_FOLLOW_UPS = 10;
const POLL_INTERVAL_MS = 3000; // check every 3 s
const PERIOD_CARE_POLL_INTERVAL_MS = 60_000;
const SCHEDULED_OUTBOX_GRACE_MS = 8000;

function resolveFollowUpSenderName(sessionId: string): string {
    const sess = loadChatSessions().find(s => s.id === sessionId);
    if (!sess) return "角色";
    if (sess.isGroup) return sess.groupName?.trim() || "群聊";
    const alias = sess.alias?.trim();
    if (alias) return alias;
    return loadCharacters().find(character => character.id === sess.contactId)?.name?.trim() || "角色";
}

function resolveTimedWakeElapsedMinutes(sched: TimedWakeSchedule, history: ChatMessage[], atMs: number): number {
    if (sched.source === "user" || sched.source === "random") {
        const lastUser = [...history].reverse().find(message => message.role === "user");
        const lastUserAt = lastUser ? Date.parse(lastUser.createdAt) : sched.createdAt;
        return Math.max(1, Math.round((atMs - lastUserAt) / 60000));
    }
    return Math.max(1, Math.round((atMs - sched.createdAt) / 60000));
}

// ── Module state ───────────────────────────────────────────
let stopInterval: (() => void) | null = null;
let periodCareUpdateHandler: (() => void) | null = null;
const firingSet = new Set<string>(); // sessions currently mid-API-call
const cancelledWhileFiring = new Set<string>(); // cancelled during in-flight API call
const timedWakeFiringSet = new Set<string>();
const periodCareFiringSet = new Set<string>();
let aftertalkFiring = false;
const backgroundReplyFiringSet = new Set<string>();
// 正在後臺生成回覆的會話（追問/定時喚醒/經期關心/統一後臺回覆）。
// 聊天室掛載時查詢它：中途進入也能立刻顯示「正在輸入」，補上事件錯過的縫
const backgroundGeneratingSessions = new Set<string>();
const cancelledBackgroundSessions = new Set<string>();

/** 該會話是否正有後臺回覆在生成（聊天室中途掛載時用來恢復輸入中狀態）。 */
export function isBackgroundReplyGenerating(sessionId: string): boolean {
    // 按了停止的那次不算：收到也會丟掉，不該擋住她重新按生成
    return backgroundGeneratingSessions.has(sessionId) && !cancelledBackgroundSessions.has(sessionId);
}

/** 聊天室自己正在回這個人：背景的追問、定時訊息先等，免得同時送兩次。 */
function isForegroundReplying(sessionId: string): boolean {
    return isGenerationRunning(`chat:${sessionId}`);
}

export function cancelBackgroundGeneration(sessionId: string): void {
    if (!backgroundGeneratingSessions.has(sessionId) && !firingSet.has(sessionId)) return;
    cancelledBackgroundSessions.add(sessionId);
    if (firingSet.has(sessionId)) cancelledWhileFiring.add(sessionId);
    cancelFollowUpBailout(sessionId);
}

function isBackgroundGenerationCancelled(sessionId: string): boolean {
    return cancelledBackgroundSessions.has(sessionId);
}
let lastPeriodCarePollAt = 0;
let scheduledOutboxGraceUntil = 0;
let scheduledOutboxVisibilityHandler: (() => void) | null = null;
let scheduledOutboxFocusHandler: (() => void) | null = null;
let scheduledOutboxPageShowHandler: (() => void) | null = null;

function extendScheduledOutboxGrace(): void {
    scheduledOutboxGraceUntil = Math.max(scheduledOutboxGraceUntil, Date.now() + SCHEDULED_OUTBOX_GRACE_MS);
}

// ── Public API ─────────────────────────────────────────────

let planChangeHandler: (() => void) | null = null;

const saidWakeEvents = () => [CHAT_MESSAGE_PUSHED_EVENT, CHAT_MESSAGES_DELETED_EVENT, CHAT_RESPONSE_BATCH_REPLACED_EVENT, "chat-messages-updated"];
/** 聊天有變：他說了晚點會來就記一筆，她說話、那句被收回或換掉就拿掉（不呼叫模型） */
function followChatForSaidWakes(event: Event): void {
    try {
        const detail = (event as CustomEvent).detail as { sessionId?: string; message?: ChatMessage; messages?: ChatMessage[] } | undefined;
        const sessionId = detail?.sessionId ?? detail?.message?.sessionId ?? detail?.messages?.[0]?.sessionId;
        if (!sessionId) return;
        syncSaidWakes(Date.now(), sessionId);
        noteSaidWake(sessionId);
        syncRandomVisits(Date.now(), sessionId);
        // 說了話、收回、換版本才算聊天有變；看過、圖好了這些不算
        if (detail?.message ? ["user", "assistant"].includes(detail.message.role) : event.type !== "chat-messages-updated") rearmAfterTalk(sessionId, detail?.message?.role === "user");
    } catch (error) {
        console.warn("[SaidWake] skipped:", error);
    }
}

export function startFollowUpService() {
    if (stopInterval) return; // already running
    console.log("[FollowUp] Service started, polling every", POLL_INTERVAL_MS, "ms");
    extendScheduledOutboxGrace();
    stopInterval = bgSetInterval(pollSchedules, POLL_INTERVAL_MS);
    if (typeof window !== "undefined") {
        periodCareUpdateHandler = () => {
            lastPeriodCarePollAt = 0;
            pollMenstrualPeriodCare(Date.now());
        };
        window.addEventListener("menstrual-period-care-updated", periodCareUpdateHandler);
        // 改到別週是先刪再加：等這一下都改完再對，不然會以為取消了
        let planTimer: number | undefined;
        planChangeHandler = () => {
            window.clearTimeout(planTimer);
            planTimer = window.setTimeout(() => { followPlanChanges(); syncSaidWakes(Date.now(), undefined, true); syncRandomVisits(); }, 1500);
        };
        window.addEventListener(CALENDAR_UPDATED_EVENT, planChangeHandler);
        for (const name of saidWakeEvents()) window.addEventListener(name, followChatForSaidWakes);
        scheduledOutboxVisibilityHandler = () => {
            if (!document.hidden) extendScheduledOutboxGrace();
        };
        scheduledOutboxFocusHandler = extendScheduledOutboxGrace;
        scheduledOutboxPageShowHandler = extendScheduledOutboxGrace;
        document.addEventListener("visibilitychange", scheduledOutboxVisibilityHandler);
        window.addEventListener("focus", scheduledOutboxFocusHandler);
        window.addEventListener("pageshow", scheduledOutboxPageShowHandler);
    }
}

export function stopFollowUpService() {
    if (stopInterval) { stopInterval(); stopInterval = null; }
    if (typeof window !== "undefined" && periodCareUpdateHandler) {
        window.removeEventListener("menstrual-period-care-updated", periodCareUpdateHandler);
        periodCareUpdateHandler = null;
    }
    if (typeof window !== "undefined") {
        for (const name of saidWakeEvents()) window.removeEventListener(name, followChatForSaidWakes);
        if (planChangeHandler) {
            window.removeEventListener(CALENDAR_UPDATED_EVENT, planChangeHandler);
            planChangeHandler = null;
        }
        if (scheduledOutboxVisibilityHandler) {
            document.removeEventListener("visibilitychange", scheduledOutboxVisibilityHandler);
            scheduledOutboxVisibilityHandler = null;
        }
        if (scheduledOutboxFocusHandler) {
            window.removeEventListener("focus", scheduledOutboxFocusHandler);
            scheduledOutboxFocusHandler = null;
        }
        if (scheduledOutboxPageShowHandler) {
            window.removeEventListener("pageshow", scheduledOutboxPageShowHandler);
            scheduledOutboxPageShowHandler = null;
        }
    }
}

/** 他現在睡覺或在繁忙行程（日程標繁忙、作息睡眠，與此刻面板、延後回覆同一套判斷）就不追發。 */
function presenceBlocksFollowUp(sessionId: string): boolean {
    try {
        const session = loadChatSessions().find(s => s.id === sessionId);
        if (!session || session.isGroup) return false;
        const p = getPresence(session.contactId);
        return !!p && (p.status === "sleep" || p.status === "dnd" || !!p.replyOnly);
    } catch {
        return false;
    }
}

/** Schedule a follow-up for a session (called by ChatRoom after AI replies).
 *  Purely anxiety-driven: no anxiety field or below threshold → no follow-up. */
export function scheduleFollowUp(sessionId: string, count: number, stateValues?: StateValue[]) {
    const config = loadFollowUpConfig();

    // 他的話還在一則則出現時，她已經回了：不算沒人理，不追
    if (loadChatMessages(sessionId, 20).reverse().find(item => item.role === "user" || item.role === "assistant")?.role === "user") return;

    if (isAutoApiPaused()) {
        clearFollowUpSchedule(sessionId);
        cancelFollowUpBailout(sessionId);
        return;
    }

    if (!stateValues || stateValues.length === 0) {
        console.log(`[FollowUp] No state values, not scheduling.`);
        clearFollowUpSchedule(sessionId);
        cancelFollowUpBailout(sessionId);
        return;
    }

    const anxietyEntry = stateValues.find(sv => sv.name === config.anxietyFieldName);
    if (!anxietyEntry) {
        console.log(`[FollowUp] No "${config.anxietyFieldName}" field found, not scheduling.`);
        clearFollowUpSchedule(sessionId);
        cancelFollowUpBailout(sessionId);
        return;
    }

    if (anxietyEntry.value < config.anxietyThreshold) {
        console.log(`[FollowUp] Anxiety ${anxietyEntry.value} < threshold ${config.anxietyThreshold}, not scheduling.`);
        clearFollowUpSchedule(sessionId);
        cancelFollowUpBailout(sessionId);
        return;
    }

    // 他在睡覺或行程標「繁忙」（沒辦法看手機）：不追發，焦慮也一樣
    if (presenceBlocksFollowUp(sessionId)) {
        console.log(`[FollowUp] Character asleep or busy (dnd), not scheduling.`);
        clearFollowUpSchedule(sessionId);
        cancelFollowUpBailout(sessionId);
        return;
    }

    // Linear interpolation: threshold → maxDelay, 100 → minDelay
    const range = 100 - config.anxietyThreshold;
    const t = range > 0 ? (anxietyEntry.value - config.anxietyThreshold) / range : 1;
    const delaySec = Math.round(config.anxietyMaxDelay + t * (config.anxietyMinDelay - config.anxietyMaxDelay));
    const fireAt = Date.now() + delaySec * 1000;
    console.log(`[FollowUp] Anxiety-driven: value=${anxietyEntry.value}, delay=${delaySec}s, session=${sessionId}, count=${count}`);
    saveFollowUpSchedule({ sessionId, fireAt, count, delaySec });
    // 離線推送兜底：把本輪追問的完整請求快照預約到服務端，App 被殺時由服務端接管
    void armFollowUpBailout(sessionId, count, delaySec, fireAt);
}

export async function requestBackgroundChatReply(sessionId: string): Promise<{ ok: boolean; skipped?: string }> {
    if (backgroundReplyFiringSet.has(sessionId) || isForegroundReplying(sessionId)) return { ok: false, skipped: "already_running" };
    const session = loadChatSessions().find(s => s.id === sessionId);
    if (!session) return { ok: false, skipped: "missing_session" };

    backgroundReplyFiringSet.add(sessionId);
    try {
        const latestMessages = loadChatMessages(session.id);
        backgroundGeneratingSessions.add(session.id);
        window.dispatchEvent(new CustomEvent("followup-started", { detail: { sessionId: session.id } }));
        const rounds = await generateBackgroundCompletionRounds(
            session,
            latestMessages,
            { appTags: session.isGroup ? undefined : ["chat", "text"] },
        );
        if (isBackgroundGenerationCancelled(session.id)) {
            // 開始說過「正在回」，取消也要說結束，輸入中的樣子才會收掉
            window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
            return { ok: false, skipped: "cancelled" };
        }
        const { hasVisible, stateValues } = await saveBackgroundCompletionRounds(
            rounds,
            session.id,
            0,
            undefined,
            latestMessages,
        );
        if (hasVisible) scheduleFollowUp(session.id, 0, stateValues);
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
        return { ok: true };
    } catch (error: any) {
        if (quietIfBusy(error, sessionId)) return { ok: false, skipped: "already_running" };
        console.error("[BackgroundReply] Error:", error);
        pushReplyFailure(sessionId, `⚠️ 後臺回覆失敗：${explainRequestFailure(error)}`, undefined, error);
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId } }));
        return { ok: false };
    } finally {
        backgroundGeneratingSessions.delete(sessionId);
        cancelledBackgroundSessions.delete(sessionId);
        backgroundReplyFiringSet.delete(sessionId);
    }
}

/** Cancel any pending follow-up for a session (called when user sends a message). */
export function cancelFollowUp(sessionId: string) {
    dropSaidWakes(sessionId);
    clearFollowUpSchedule(sessionId);
    cancelFollowUpBailout(sessionId);
    // 使用者發了訊息：冷場重連計數清零，按新週期重掛服務端預約
    resetIdleReconnectForSession(sessionId);
    // 雲端照舊聊天準備的那幾份先撤掉，等她停下來再用最新的重掛
    rearmAfterTalk(sessionId, true);
    // If an API call is already in-flight, mark it for cancellation
    if (firingSet.has(sessionId)) {
        cancelledWhileFiring.add(sessionId);
    }
}

// ── Internals ──────────────────────────────────────────────

const NO_WORDS = "他這次沒有說話";
/** 她沒按、自己發生的沒成：不寫進對話，原因記在「底層呼叫大模型日誌」 */
function logBackgroundFailure(label: string, error: unknown, sessionId: string): void {
    const contactId = loadChatSessions().find(item => item.id === sessionId)?.contactId;
    pushApiLog({
        characterName: loadCharacters().find(item => item.id === contactId)?.name,
        messages: [],
        rawResponse: `【${label}失敗】${explainRequestFailure(error)}\n${failureDetail(error) ?? ""}`,
        source: "background",
    });
}

function announceSavedMessage(sessionId: string, message: ChatMessage): void {
    window.dispatchEvent(new CustomEvent("followup-message-saved", { detail: { sessionId, message } }));
}

type BackgroundCompletionRound = {
    text: string;
    /** 開始生成的時間：第一則要扣掉已經等過的 */
    startedAt?: number;
    responseBatchId?: string;
    rawResponseText?: string;
    reasoningText?: string;
};

async function generateBackgroundCompletionRounds(
    session: Parameters<typeof generateChatCompletion>[0],
    messages: Parameters<typeof generateChatCompletion>[1],
    options: Parameters<typeof generateChatCompletion>[2],
): Promise<BackgroundCompletionRound[]> {
    const releaseTab = await claimAcrossTabs(`chat:${session.id}`);
    if (!releaseTab) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
    const journal = beginGenerationJournal("chat", session.id, undefined, true);
    try {
        return await collectBackgroundCompletionRounds(session, messages, options, journal);
    } finally {
        journal.end();
        releaseTab();
    }
}

async function collectBackgroundCompletionRounds(
    session: Parameters<typeof generateChatCompletion>[0],
    messages: Parameters<typeof generateChatCompletion>[1],
    options: Parameters<typeof generateChatCompletion>[2],
    journal: GenerationJournal,
): Promise<BackgroundCompletionRound[]> {
    const rounds: BackgroundCompletionRound[] = [];
    const startedAt = Date.now();
    // 每輪 LLM 呼叫的思維鏈：onReasoning 先於該輪 onTextPart 觸發，掛到該輪文本上
    let pendingReasoning: string | undefined;
    const result = await generateChatCompletion(session, messages, { ...options, paceMarks: true }, {
        onReasoning: (t) => { pendingReasoning = t; },
        onStreamDelta: (delta) => journal.append(delta),
        onInterrupted: () => { pushChatMessage({ sessionId: session.id, role: "system", content: PARTIAL_REPLY_NOTICE, mediaType: "tool_notice" }); },
        onTextPart: (text, _senderInfo, meta) => {
            if (!text.trim()) return;
            const reasoningText = pendingReasoning;
            pendingReasoning = undefined;
            rounds.push({
                text,
                ...(rounds.length === 0 ? { startedAt } : {}),
                responseBatchId: meta?.responseBatchId,
                rawResponseText: meta?.rawResponseText ?? text,
                reasoningText,
            });
        },
    });
    if (rounds.length === 0) {
        const fallback = flattenCompletionResult(result);
        if (fallback.trim()) rounds.push({ text: fallback, startedAt, rawResponseText: fallback, reasoningText: pendingReasoning });
    }
    return rounds;
}

async function saveBackgroundCompletionRounds(
    rounds: BackgroundCompletionRound[],
    sessionId: string,
    currentCount: number,
    followUpIndex: number | undefined,
    contextMessages: ChatMessage[],
    options?: { senderCharacterId?: string; senderName?: string; silent?: boolean; only?: ReplyLimit; proactiveId?: string },
): Promise<{ hasVisible: boolean; newCount: number; stateValues: StateValue[] }> {
    let hasVisible = false;
    let newCount = currentCount;
    let stateValues: StateValue[] = [];
    // 全部先寫下來再開始出現：等到一半被關掉，後面幾輪也接得回來
    const batches = rounds.map(round => {
        const responseBatchId = round.responseBatchId || createResponseBatchId();
        return { responseBatchId, kept: options?.silent ? undefined : keepReceivedReply(sessionId, round.text, { id: responseBatchId, senderCharacterId: options?.senderCharacterId, senderName: options?.senderName, followUpIndex, ...(options?.proactiveId ? { proactiveId: options.proactiveId } : {}), ...(options?.only ? { only: options.only } : {}) }) };
    });
    for (const [index, round] of rounds.entries()) {
        const result = await parseAndSaveResponse(
            round.text,
            sessionId,
            currentCount,
            followUpIndex,
            contextMessages,
            {
                ...options,
                ...batches[index],
                startedAt: round.startedAt,
                rawResponseText: round.rawResponseText,
                reasoningText: round.reasoningText,
            },
        );
        if (result.hasVisible) {
            hasVisible = true;
            newCount = result.newCount;
        } else if (!hasVisible) {
            newCount = result.newCount;
        }
        if (result.stateValues.length > 0) {
            stateValues = result.stateValues;
        }
    }
    settleSessionMemory(sessionId);
    return { hasVisible, newCount, stateValues };
}

function pollSchedules() {
    try {
        const now = Date.now();
        if (isAutoApiPaused()) {
            // 追問看的是當下的心情：排好的直接作廢，恢復後不補。其他的留著，恢復再照規則走
            for (const sched of loadAllFollowUpSchedules()) if (!firingSet.has(sched.sessionId)) clearFollowUpSchedule(sched.sessionId);
            followPlanChanges(now);
            pollReplyHoldWakes(now); // 這是在回她的訊息，照常
            return;
        }
        const schedules = loadAllFollowUpSchedules();
        for (const sched of schedules) {
            if (sched.fireAt > now) {
                const remainSec = Math.round((sched.fireAt - now) / 1000);
                if (remainSec % 10 === 0) console.log(`[FollowUp] Waiting: session=${sched.sessionId}, ${remainSec}s remaining`);
                continue;
            }
            if (firingSet.has(sched.sessionId) || isForegroundReplying(sched.sessionId)) continue; // already in-flight
            console.log(`[FollowUp] Firing now for session=${sched.sessionId}, count=${sched.count}`);
            fireFollowUp(sched); // intentionally not awaited — fire & forget
        }
        pollTimedWakeSchedules(now);
        pollMenstrualPeriodCare(now);
        pollIdleReconnect(now);
        pollGroupAftertalk(now);
        pollReplyHoldWakes(now);
    } catch (e) {
        console.error("[FollowUp] pollSchedules error:", e);
    }
}

/** 行程改了或取消：綁著的提醒跟著改，雲端那份也撤掉或重掛（不呼叫模型） */
function followPlanChanges(now = Date.now()) {
    const { removed, held, moved } = syncPlanWakes(now);
    for (const wake of [...removed, ...held]) cancelBailoutKey(`timedwake:${wake.id}`);
    if (moved.length) void import("./push-bailout-client").then(mod => { for (const wake of moved) void mod.armTimedWakeBailout(wake); }).catch(() => undefined);
}

let lastRandomVisitSyncAt = 0;
const RANDOM_VISIT_SYNC_MS = 60_000;

function pollTimedWakeSchedules(now: number) {
    followPlanChanges(now); // 送出前再對一次：取消的不花請求
    syncSaidWakes(now);
    // 剛打開時先等雲端送過的拉回來，才知道哪幾次真的沒來
    if (now >= scheduledOutboxGraceUntil && Math.abs(now - lastRandomVisitSyncAt) >= RANDOM_VISIT_SYNC_MS) {
        lastRandomVisitSyncAt = now;
        syncRandomVisits(now);
    }
    if (now >= scheduledOutboxGraceUntil) void settleInterruptedTimedWakes(now);
    const schedules = loadTimedWakeSchedules();
    for (const sched of schedules) {
        if (sched.fireAt > now || sched.cancelled) continue;
        if (timedWakeFiringSet.has(sched.id) || isForegroundReplying(sched.sessionId)) continue;
        if (now < scheduledOutboxGraceUntil) continue;
        // 他說了會來的：正好在傳別的就先等，下一輪看還要不要來；睡著、繁忙、安靜時段改到之後
        if (sched.source === "said" && (firingSet.has(sched.sessionId) || backgroundGeneratingSessions.has(sched.sessionId) || !saidWakeReady(sched, now))) continue;
        if (sched.source === "random" && (firingSet.has(sched.sessionId) || backgroundGeneratingSessions.has(sched.sessionId) || !randomVisitReady(sched, now))) continue;
        console.log(`[TimedWake] Firing now for session=${sched.sessionId}`);
        fireTimedWake(sched);
    }
}

function pollMenstrualPeriodCare(now: number) {
    if (isAutoApiPaused()) return;
    if (now - lastPeriodCarePollAt < PERIOD_CARE_POLL_INTERVAL_MS) return;
    lastPeriodCarePollAt = now;

    const config = loadMenstrualConfig();
    if (!config.periodCareEnabled || config.periodCareCharacterIds.length === 0) return;

    const records = loadMenstrualRecords();
    const event = getMenstrualPeriodCareEvent(records, config);
    if (!event) return;

    const selectedIds = new Set(config.periodCareCharacterIds);
    const sessions = loadChatSessions()
        .filter(session => !session.isGroup && selectedIds.has(session.contactId))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const latestSessionByCharacter = new Map<string, (typeof sessions)[number]>();
    for (const session of sessions) {
        if (!latestSessionByCharacter.has(session.contactId)) {
            latestSessionByCharacter.set(session.contactId, session);
        }
    }

    for (const characterId of selectedIds) {
        if (hasMenstrualPeriodCareTriggered(characterId, event.cycleKey)) continue;
        const session = latestSessionByCharacter.get(characterId);
        if (!session) continue;
        // 跟冷場重連一樣：安靜時段、他在睡覺或繁忙行程時先不發，之後的輪詢自然補上（雲端兜底也是等他醒著才送）
        if (isWithinPushQuietHours(now) || characterRestingAt(characterId, now)) continue;
        const firingKey = `${characterId}:${event.cycleKey}`;
        if (periodCareFiringSet.has(firingKey) || isForegroundReplying(session.id)) continue;
        // 失敗過就照退避節奏再試，不每分鐘重打
        if (isBackgroundRetryBlocked(`periodcare:${firingKey}`, now)) continue;
        console.log(`[PeriodCare] Firing now for session=${session.id}, cycle=${event.cycleKey}`);
        fireMenstrualPeriodCare({
            sessionId: session.id,
            characterId,
            event,
        });
    }
}

async function fireFollowUp(sched: { sessionId: string; count: number; delaySec?: number }) {
    if (sched.count >= MAX_FOLLOW_UPS) {
        clearFollowUpSchedule(sched.sessionId);
        return;
    }

    firingSet.add(sched.sessionId);
    clearFollowUpSchedule(sched.sessionId); // clear before firing

    try {
        const sessions = loadChatSessions();
        const session = sessions.find(s => s.id === sched.sessionId);
        if (!session) return;
        // 排定後他睡著或進了繁忙行程：這次不追發
        if (presenceBlocksFollowUp(session.id)) {
            cancelFollowUpBailout(session.id);
            return;
        }

        const latestMessages = loadChatMessages(session.id);

        const count = sched.count + 1;

        // Find the last user message timestamp to calculate silence duration
        const lastUserMsg = [...latestMessages].reverse().find(m => m.role === "user");
        const lastUserTime = lastUserMsg ? new Date(lastUserMsg.createdAt).getTime() : Date.now();

        // Build message list with follow-up round markers so AI knows its history
        const annotatedMessages: ChatMessage[] = [];
        let currentRound = 0;
        for (const [index, msg] of latestMessages.entries()) {
            // 對方回過話就重新算第幾次追問
            if (msg.role === "user") currentRound = 0;
            // When we encounter a new follow-up round, insert a marker
            if (msg.role === "assistant" && msg.followUpIndex && msg.followUpIndex > currentRound) {
                currentRound = msg.followUpIndex;
                const silenceSec = silenceBefore(latestMessages, index);
                annotatedMessages.push({
                    id: `_marker_${currentRound}_${Date.now()}`,
                    sessionId: session.id,
                    role: "user",
                    content: `[對方沒有回覆你的訊息，距上次回覆已過約${silenceSec}秒]`,
                    status: "sent",
                    createdAt: msg.createdAt,
                });
            }
            annotatedMessages.push(msg);
        }

        const nowMs = Date.now();
        const finalSilenceSec = Math.round((nowMs - lastUserTime) / 1000);
        const messagesWithHint: ChatMessage[] = [
            ...annotatedMessages,
            {
                id: `_silence_${nowMs}`,
                sessionId: session.id,
                role: "system",
                content: `[對方沒有回覆你的訊息，距上次回覆已過約${finalSilenceSec}秒]`,
                status: "sent",
                createdAt: new Date().toISOString(),
            },
        ];

        // Notify UI that follow-up generation is starting (typing indicator)
        console.log("[FollowUp] Dispatching followup-started for session:", session.id);
        backgroundGeneratingSessions.add(session.id);
        window.dispatchEvent(new CustomEvent("followup-started", { detail: { sessionId: session.id } }));

        // 本地生成期間給本輪兜底預約續命：慢生成不會被服務端誤判為"客戶端已死"
        const stopBailoutHeartbeat = startBailoutHeartbeat(`followup:${session.id}:${count}`);
        let rounds: BackgroundCompletionRound[];
        try {
            rounds = await generateBackgroundCompletionRounds(
                session,
                messagesWithHint,
                { followUpCount: count, followUpDelay: sched.delaySec ?? 60, appTags: ["chat", "text", "followup"] },
            );
        } finally {
            stopBailoutHeartbeat();
        }

        // User sent a message while we were waiting for the API — discard result
        if (cancelledWhileFiring.has(sched.sessionId) || isBackgroundGenerationCancelled(sched.sessionId)) {
            console.log(`[FollowUp] Cancelled during API call, discarding result for session=${sched.sessionId}`);
            cancelledWhileFiring.delete(sched.sessionId);
            window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: sched.sessionId } }));
            return;
        }

        // 本地已收到這一輪，撤銷服務端對應的兜底預約（只撤本輪的精確鍵，
        // 不用字首刪，避免誤刪 scheduleFollowUp 馬上要掛的下一輪）。
        // 要在一則則出現之前撤：慢慢出現的時候心跳已經停了，雲端會以為 App 關了又送一次
        cancelFollowUpBailout(session.id, count);

        const { hasVisible, newCount, stateValues } = await saveBackgroundCompletionRounds(rounds, session.id, sched.count, count, latestMessages);
        console.log(`[FollowUp] Result: hasVisible=${hasVisible}, newCount=${newCount}`);
        noteLocalProactive("followup", session.id, hasVisible, hasVisible ? undefined : NO_WORDS);

        if (hasVisible && newCount < MAX_FOLLOW_UPS) {
            scheduleFollowUp(session.id, newCount, stateValues);
        }

        // Notify any mounted UI
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));

    } catch (error: any) {
        if (quietIfBusy(error, sched.sessionId)) return;
        console.error(`[FollowUp] Error:`, error);
        logBackgroundFailure("追發", error, sched.sessionId);
        noteLocalProactive("followup", sched.sessionId, false, explainRequestFailure(error));
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: sched.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(sched.sessionId);
        cancelledBackgroundSessions.delete(sched.sessionId);
        firingSet.delete(sched.sessionId);
        cancelledWhileFiring.delete(sched.sessionId);
    }
}

// ── 延後回覆到點：他睡醒或忙完，回她在他睡著／忙碌時傳的訊息 ──
// 聊天室開著時由聊天室的提示條處理；這裡補「沒開著那個聊天室」的情況，以前要等她點進去他才「醒來」。

let lastReplyHoldWakePollAt = 0;
const REPLY_HOLD_WAKE_POLL_INTERVAL_MS = 30_000;

/** 匯出給測試用：輪詢一次已到點的延後回覆。 */
export function pollReplyHoldWakes(now: number, force = false): string[] {
    if (!force && now - lastReplyHoldWakePollAt < REPLY_HOLD_WAKE_POLL_INTERVAL_MS) return [];
    lastReplyHoldWakePollAt = now;
    const fired: string[] = [];
    for (const { sessionId, hold } of listReplyHolds()) {
        if (now < hold.untilMs) continue;
        if (getActiveChatSessionId() === sessionId) continue; // 聊天室開著：交給提示條
        if (backgroundReplyFiringSet.has(sessionId) || backgroundGeneratingSessions.has(sessionId) || isForegroundReplying(sessionId)) continue;
        const session = loadChatSessions().find(s => s.id === sessionId);
        if (!session || session.isGroup) {
            clearReplyHold(sessionId);
            continue;
        }
        const messages = loadChatMessages(sessionId);
        const last = [...messages].reverse().find(m => m.role !== "system" && m.role !== "tool");
        if (!last || last.role !== "user") {
            clearReplyHold(sessionId);
            continue;
        }
        // 記下「剛睡醒／剛忙完」的狀態並清掉標記（和聊天室提示條同一條路），再走後臺回覆
        bypassReplyHoldOnce(sessionId, "woke");
        holdReplyIfNeeded(sessionId, session.contactId, messages, new Date(now));
        console.log(`[ReplyHoldWake] ${hold.kind} ended, replying in background for session=${sessionId}`);
        fired.push(sessionId);
        void requestBackgroundChatReply(sessionId);
    }
    return fired;
}

// ── 冷場重連：使用者長時間沒訊息 → 角色主動發一次（連發上限內可重複） ──

const idleReconnectFiringSet = new Set<string>();
let lastIdleReconnectPollAt = 0;
const IDLE_RECONNECT_POLL_INTERVAL_MS = 60_000;

function pollIdleReconnect(now: number) {
    if (now - lastIdleReconnectPollAt < IDLE_RECONNECT_POLL_INTERVAL_MS) return;
    lastIdleReconnectPollAt = now;

    for (const rule of loadIdleReconnectRules()) {
        if (idleReconnectFiringSet.has(rule.id)) continue;
        if (firingSet.has(rule.sessionId) || isForegroundReplying(rule.sessionId)) continue;
        // 追問鏈正在管這個會話時不疊加打擾
        if (loadAllFollowUpSchedules().some(sched => sched.sessionId === rule.sessionId)) continue;

        const messages = loadChatMessages(rule.sessionId);
        const lastUser = [...messages].reverse().find(m => m.role === "user");
        if (!lastUser) continue;
        const lastUserAt = new Date(lastUser.createdAt).getTime();

        const effectiveConsecutive = rule.lastFiredAt && rule.lastFiredAt > lastUserAt ? rule.consecutiveCount : 0;
        if (effectiveConsecutive >= IDLE_RECONNECT_MAX_CONSECUTIVE) continue;

        const intervalMs = Math.max(1, rule.intervalMinutes) * 60_000;
        const nextDueAt = Math.max(
            lastUserAt + intervalMs,
            rule.lastFiredAt ? rule.lastFiredAt + intervalMs : 0,
            rule.suppressedUntil ?? 0,
        );
        if (now < nextDueAt) continue;
        if (now < scheduledOutboxGraceUntil) continue;
        if (isWithinPushQuietHours(now)) continue; // 安靜時段本地也不打擾，出時段後自然觸發
        // 他在睡覺或繁忙行程（沒辦法看手機）：不主動找人，醒來或忙完後的輪詢自然觸發（追問同一套判斷）
        if (characterRestingAt(rule.characterId, now)) continue;
        // 失敗過就照退避節奏再試（使用者回了話就是新的一輪，重新計）
        if (isBackgroundRetryBlocked(idleRetryKey(rule.id, lastUserAt), now)) continue;

        console.log(`[IdleReconnect] Firing for session=${rule.sessionId}, idle=${Math.round((now - lastUserAt) / 60000)}min`);
        void fireIdleReconnect(rule, lastUserAt);
    }
}

function idleRetryKey(ruleId: string, lastUserAt: number): string {
    return `idle:${ruleId}:${lastUserAt}`;
}

async function fireIdleReconnect(rule: IdleReconnectRule, lastUserAt: number) {
    idleReconnectFiringSet.add(rule.id);
    try {
        const session = loadChatSessions().find(s => s.id === rule.sessionId);
        if (!session || session.isGroup || session.contactId !== rule.characterId) return;

        // 本地接手當前這次生成，先撤銷服務端同規則排隊任務；生成成功後才記連發次數。
        void cancelBailoutPrefix(`idle:${rule.id}:`);

        const latestMessages = loadChatMessages(session.id);
        const elapsedMinutes = Math.max(1, Math.round((Date.now() - lastUserAt) / 60000));

        backgroundGeneratingSessions.add(session.id);
        window.dispatchEvent(new CustomEvent("followup-started", { detail: { sessionId: session.id } }));

        const rounds = await generateBackgroundCompletionRounds(
            session,
            latestMessages,
            {
                appTags: ["chat", "text", "idle_wake"],
                timedWakeElapsedMinutes: elapsedMinutes,
            },
        );

        if (isBackgroundGenerationCancelled(session.id)) {
            const intervalMs = Math.max(1, rule.intervalMinutes) * 60_000;
            const suppressed = suppressIdleReconnectUntil(rule.id, Date.now() + intervalMs);
            if (suppressed) void armIdleReconnectBailout(suppressed);
            window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
            return;
        }

        const { hasVisible, stateValues } = await saveBackgroundCompletionRounds(
            rounds,
            session.id,
            0,
            undefined,
            latestMessages,
            { proactiveId: createResponseBatchId() },
        );
        markIdleReconnectFired(rule.id, Date.now());
        noteLocalProactive("idle_wake", session.id, hasVisible, hasVisible ? undefined : NO_WORDS);
        recordBackgroundSuccess(idleRetryKey(rule.id, lastUserAt));
        if (hasVisible) scheduleFollowUp(session.id, 0, stateValues);
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));

        // 下一發（連發上限內）重新掛到服務端
        const refreshed = loadIdleReconnectRules().find(item => item.id === rule.id);
        if (refreshed) void armIdleReconnectBailout(refreshed);
    } catch (error: unknown) {
        if (quietIfBusy(error, rule.sessionId)) return;
        console.error("[IdleReconnect] Error:", error);
        recordBackgroundFailure(idleRetryKey(rule.id, lastUserAt));
        logBackgroundFailure("主動聯絡", error, rule.sessionId);
        noteLocalProactive("idle_wake", rule.sessionId, false, explainRequestFailure(error));
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: rule.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(rule.sessionId);
        cancelledBackgroundSessions.delete(rule.sessionId);
        idleReconnectFiringSet.delete(rule.id);
    }
}

const settlingTimedWakes = new Set<string>();
/** 上次送到一半就關掉的：先把雲端接手送完的收回來，看他有沒有傳來；沒有就放那一行，不自動再送 */
async function settleInterruptedTimedWakes(now: number) {
    for (const item of loadTimedWakeSending()) {
        const { wake } = item;
        if (timedWakeFiringSet.has(wake.id) || settlingTimedWakes.has(wake.id) || isForegroundReplying(wake.sessionId) || mayStillArrive(item, now)) continue;
        settlingTimedWakes.add(wake.id);
        try {
            if (await checkTimedWakeArrived({ ...item, unsure: true })) continue;
            clearTimedWakeSending(wake.id);
            if (!loadChatSessions().some(session => session.id === wake.sessionId)) continue;
            pushTimedWakeNotice({ ...item, unsure: true }, UNSURE_REASON);
            window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: wake.sessionId } }));
        } finally { settlingTimedWakes.delete(wake.id); }
    }
}
/** 其實送到了：那一行拿掉，不用再送 */
async function checkTimedWakeArrived({ wake, startedAt, unsure }: TimedWakeSending): Promise<boolean> {
    await import("./push-outbox-client").then(mod => mod.consumeServerOutbox({ force: true })).catch(() => undefined);
    if (!timedWakeArrived(loadChatMessages(wake.sessionId), wake.id, unsure ? startedAt : undefined)) return false;
    clearTimedWakeSending(wake.id);
    removeTimedWakeNotice(wake.sessionId, wake.id);
    window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: wake.sessionId } }));
    return true;
}

export type ResendResult = "sent" | "arrived" | "waiting" | "busy" | "failed" | "gone";
/** 那一行的「重新傳送」：用原本排的那一筆。先查上次有沒有送到；正在送的、連按的都不會變兩次 */
export async function resendTimedWake(sessionId: string, messageId: string): Promise<ResendResult> {
    const sending = loadChatMessages(sessionId).find(item => item.id === messageId)?.timedWake;
    if (!sending) return "gone";
    const { wake } = sending;
    if (timedWakeFiringSet.has(wake.id) || settlingTimedWakes.has(wake.id) || isForegroundReplying(sessionId) || isBackgroundReplyGenerating(sessionId)) return "busy";
    timedWakeFiringSet.add(wake.id);
    try {
        if (await checkTimedWakeArrived(sending)) return "arrived";
        const last = loadTimedWakeSending().find(item => item.wake.id === wake.id);
        if (last && (mayStillArrive(last) || await checkTimedWakeArrived({ ...last, unsure: true }))) return mayStillArrive(last) ? "waiting" : "arrived";
        // 查的時候她開始聊了：先讓他回她
        if (isForegroundReplying(sessionId) || isBackgroundReplyGenerating(sessionId)) return "busy";
        await fireTimedWake(wake);
    } finally { timedWakeFiringSet.delete(wake.id); }
    return loadChatMessages(sessionId).some(item => item.timedWake?.wake.id === wake.id) ? "failed" : "sent";
}

async function fireTimedWake(sched: TimedWakeSchedule) {
    const said = sched.source === "said", random = sched.source === "random", hers = sched.source === "user";
    const sending = { wake: sched, startedAt: Date.now() };
    timedWakeFiringSet.add(sched.id);
    // 排程拿掉之前先記著：這中間被關掉也查得到
    if (hers) markTimedWakeSending(sched, sending.startedAt);
    let busy = false;
    if (random) markRandomVisitCame(sched);
    if (said) { markSaidWakeCame(sched); clearFollowUpSchedule(sched.sessionId); cancelFollowUpBailout(sched.sessionId); }
    removeTimedWakeSchedule(sched.id);
    // 本地接手觸發：撤銷服務端兜底預約（生成中被殺由傳送保險單接管）
    cancelBailoutKey(`timedwake:${sched.id}`);

    try {
        const sessions = loadChatSessions();
        const session = sessions.find(s => s.id === sched.sessionId);
        if (!session || session.contactId !== sched.characterId) return;

        const latestMessages = loadChatMessages(session.id);
        const elapsedMinutes = resolveTimedWakeElapsedMinutes(sched, latestMessages, Date.now());

        console.log("[TimedWake] Dispatching followup-started for session:", session.id);
        backgroundGeneratingSessions.add(session.id);
        window.dispatchEvent(new CustomEvent("followup-started", { detail: { sessionId: session.id } }));

        // 使用者建立的定時只提供沉默時長語境；角色工具約的保留"你當時想著"視角。
        const wakeTag = said ? "said_wake" : random ? "random_visit" : sched.source === "user" ? "user_timed_wake" : "timed_wake";
        const lastHers = () => loadChatMessages(session.id).filter(item => item.role === "user").pop()?.id;
        const before = lastHers();
        const rounds = await generateBackgroundCompletionRounds(
            session,
            latestMessages,
            {
                appTags: ["chat", "text", wakeTag],
                timedWakeElapsedMinutes: elapsedMinutes,
                ...(said ? { saidWake: buildSaidWakePrompt(sched, Date.now()) } : random ? { saidWake: buildRandomVisitPrompt(sched), toolsAllowed: false } : { timedWakeIntent: wakeIntentText(sched) }),
            },
        );

        // 說了會來的、隨機來的：等的時候她先傳了，就讓他回她，這則不傳；隨機的剛被關掉也不傳
        if (isBackgroundGenerationCancelled(session.id) || ((said || random) && lastHers() !== before) || (random && !isRandomVisitOn(sched.characterId))) {
            noteLocalProactive(wakeTag, session.id, false, lastHers() !== before ? "你先說話了，這則就不傳" : "取消了，沒有傳");
            window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
            return;
        }

        const { hasVisible, stateValues } = await saveBackgroundCompletionRounds(
            rounds,
            session.id,
            0,
            undefined,
            latestMessages,
            { proactiveId: hers ? timedProactiveId(sched.id) : createResponseBatchId(), ...(random ? { only: "photo" as const } : {}) },
        );
        if (hers) {
            if (rounds.length) removeTimedWakeNotice(session.id, sched.id);
            else pushTimedWakeNotice(sending, "他這次沒有說話");
        }
        console.log(`[TimedWake] Result: hasVisible=${hasVisible}`);
        noteLocalProactive(wakeTag, session.id, hasVisible, hasVisible ? undefined : NO_WORDS);

        // 隨機來的說好聊天只用 1 次：不接著排追問
        if (hasVisible && !random) {
            scheduleFollowUp(session.id, 0, stateValues);
        }

        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
    } catch (error: any) {
        // 另一個分頁正在送：不知道是不是同一則，留著等一下再查
        if (quietIfBusy(error, sched.sessionId)) { busy = true; return; }
        console.error("[TimedWake] Error:", error);
        if (hers) pushTimedWakeNotice(sending, explainRequestFailure(error), error);
        const failureLabel = said ? "晚點來找你" : random ? "隨機找你" : sched.source === "user" ? "定時主動訊息" : "稍後主動聯絡";
        logBackgroundFailure(failureLabel, error, sched.sessionId);
        noteLocalProactive(said ? "said_wake" : random ? "random_visit" : hers ? "user_timed_wake" : "timed_wake", sched.sessionId, false, explainRequestFailure(error));
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: sched.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(sched.sessionId);
        cancelledBackgroundSessions.delete(sched.sessionId);
        timedWakeFiringSet.delete(sched.id);
        if (hers && !busy) clearTimedWakeSending(sched.id);
    }
}

async function fireMenstrualPeriodCare(input: {
    sessionId: string;
    characterId: string;
    event: MenstrualPeriodCareEvent;
}) {
    const firingKey = `${input.characterId}:${input.event.cycleKey}`;
    periodCareFiringSet.add(firingKey);

    try {
        const sessions = loadChatSessions();
        const session = sessions.find(s => s.id === input.sessionId);
        if (!session || session.isGroup || session.contactId !== input.characterId) return;
        if (hasMenstrualPeriodCareTriggered(input.characterId, input.event.cycleKey)) return;

        const latestMessages = loadChatMessages(session.id);

        console.log("[PeriodCare] Dispatching followup-started for session:", session.id);
        backgroundGeneratingSessions.add(session.id);
        window.dispatchEvent(new CustomEvent("followup-started", { detail: { sessionId: session.id } }));

        const rounds = await generateBackgroundCompletionRounds(
            session,
            latestMessages,
            {
                appTags: ["chat", "text", "period_care"],
                periodCareContext: input.event.context,
            },
        );

        if (isBackgroundGenerationCancelled(session.id)) {
            window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
            return;
        }

        const { hasVisible, stateValues } = await saveBackgroundCompletionRounds(
            rounds,
            session.id,
            0,
            undefined,
            latestMessages,
        );
        saveMenstrualPeriodCareTrigger({
            characterId: input.characterId,
            sessionId: session.id,
            cycleKey: input.event.cycleKey,
        });
        cancelBailoutKey(`periodcare:${input.characterId}:${input.event.cycleKey}`);
        recordBackgroundSuccess(`periodcare:${firingKey}`);
        console.log(`[PeriodCare] Result: hasVisible=${hasVisible}`);
        noteLocalProactive("period_care", session.id, hasVisible, hasVisible ? undefined : NO_WORDS);

        if (hasVisible) {
            scheduleFollowUp(session.id, 0, stateValues);
        }

        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
    } catch (error: any) {
        if (quietIfBusy(error, input.sessionId)) return;
        console.error("[PeriodCare] Error:", error);
        // 照退避節奏安靜重試
        recordBackgroundFailure(`periodcare:${firingKey}`);
        logBackgroundFailure("經期關心", error, input.sessionId);
        noteLocalProactive("period_care", input.sessionId, false, explainRequestFailure(error));
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: input.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(input.sessionId);
        cancelledBackgroundSessions.delete(input.sessionId);
        periodCareFiringSet.delete(firingKey);
    }
}

// ── 群聊告一段落，群裡某個角色私下來找（規則見 group-aftertalk） ──

let lastAftertalkPollAt = 0;
const AFTERTALK_POLL_INTERVAL_MS = 60_000;

function pollGroupAftertalk(now: number) {
    if (aftertalkFiring || now < scheduledOutboxGraceUntil || now - lastAftertalkPollAt < AFTERTALK_POLL_INTERVAL_MS) return;
    lastAftertalkPollAt = now;
    void runGroupAftertalk(now);
}

/** 看一次該不該傳，該傳就傳。一次最多一個人、只送一次；失敗不重送。回真的有沒有存下他的話 */
export async function runGroupAftertalk(now = Date.now()): Promise<boolean> {
    if (aftertalkFiring || !planAftertalk(now)) return false;
    aftertalkFiring = true;
    let releaseTab: (() => void) | null = null;
    try {
        releaseTab = await claimAcrossTabs("group-aftertalk");
        // 拿到鎖再看一次：另一個分頁可能剛傳完
        const plan = releaseTab && planAftertalk(now);
        return plan ? await fireGroupAftertalk(plan, now) : false;
    } catch (error) {
        console.error("[GroupAftertalk] Error:", error);
        return false;
    } finally {
        releaseTab?.();
        aftertalkFiring = false;
    }
}

async function fireGroupAftertalk(plan: AftertalkPlan, now: number): Promise<boolean> {
    const { sessionId, characterId } = plan;
    const session = loadChatSessions().find(s => s.id === sessionId);
    const groupAftertalk = await aftertalkPromptFor(plan, now);
    if (!session || !groupAftertalk || backgroundGeneratingSessions.has(sessionId) || firingSet.has(sessionId)) return false;
    const use = { groupId: plan.groupId, characterId, at: now };
    const lastUserId = () => loadChatMessages(sessionId).filter(msg => msg.role === "user").pop()?.id;
    const before = lastUserId();
    markAftertalkUsed(use);
    backgroundGeneratingSessions.add(sessionId);
    window.dispatchEvent(new CustomEvent("followup-started", { detail: { sessionId } }));
    try {
        const latestMessages = loadChatMessages(sessionId);
        // 不給工具：用了工具會多送好幾次
        const rounds = await generateBackgroundCompletionRounds(session, latestMessages, { appTags: ["chat", "text", "group_aftertalk"], groupAftertalk, toolsAllowed: false });
        // 等的時候她先來私聊、按了停止、關掉開關、改成圍觀、角色刪了：這則就不傳了
        if (isBackgroundGenerationCancelled(sessionId) || lastUserId() !== before || isCharacterGone(characterId) || !isAftertalkWanted(plan)) return false;
        const { hasVisible } = await saveBackgroundCompletionRounds(rounds, sessionId, 0, undefined, latestMessages, { only: "words" });
        // 不接著排追問：說好一次只用 1 次
        return hasVisible;
    } catch (error) {
        if (error instanceof GenerationBusyError) unmarkAftertalkUsed(use);
        else {
            console.error("[GroupAftertalk] Error:", error);
            if (!isCharacterGone(characterId)) logBackgroundFailure("群聊後私下找你", error, sessionId);
        }
        return false;
    } finally {
        backgroundGeneratingSessions.delete(sessionId);
        cancelledBackgroundSessions.delete(sessionId);
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId } }));
    }
}

/** 別的分頁正在回這個人：這邊沒有送出，不算失敗，只收掉「正在輸入」。 */
function quietIfBusy(error: unknown, sessionId: string): boolean {
    if (!(error instanceof GenerationBusyError)) return false;
    window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId } }));
    return true;
}

// ── AI media action handler for follow-up context ──
// （現實橋的後臺生成也複用它：收紅包/收轉賬/收代付在後臺同樣真執行）

export function handleFollowUpMediaAction(
    actionType: string,
    sessionId: string,
    contextMessages: ChatMessage[],
) {
    const targetMediaType = actionType.includes("payment_request")
        ? "payment_request"
        : actionType.includes("red_packet") ? "red_packet" : "transfer";
    // 送出時的內容決定是哪一則；狀態看現在存著的（等回覆的時候收回了就不動，不換成別筆）
    const targetMsg = findSeenMoney(contextMessages, sessionId, targetMediaType);
    if (!targetMsg) return;

    const charName = resolveFollowUpSenderName(sessionId);
    const userName = "你";
    const responseBatchId = createResponseBatchId();

    let newStatus: "opened" | "received" | "declined" | "paid";
    let sysText: string;
    let rawResponseText: string;
    if (actionType === "accept_red_packet") {
        newStatus = "opened";
        sysText = `${charName}領取了${userName}的紅包`;
        rawResponseText = `[${charName}領取了${userName}的紅包]`;
    } else if (actionType === "decline_red_packet") {
        newStatus = "declined";
        sysText = `${charName}退回了${userName}的紅包`;
        rawResponseText = `[${charName}退回了${userName}的紅包]`;
    } else if (actionType === "accept_transfer") {
        newStatus = "received";
        sysText = `${charName}已收款`;
        rawResponseText = `[${charName}領取了${userName}的轉賬]`;
    } else if (actionType === "accept_payment_request") {
        newStatus = "paid";
        sysText = `${charName}接受了${userName}的代付請求`;
        rawResponseText = `[${charName}接受了${userName}的代付]`;
        const paidOrder = settleShoppingPaymentRequest({
            orderId: targetMsg.mediaData?.shoppingOrderId,
            requestId: targetMsg.mediaData?.paymentRequestId,
            accepted: true,
            payerCharacterName: charName,
        });
        // 訂單已經清掉或早就處理過：沒有東西可以付，他的錢和卡片都不動
        if (!paidOrder && (targetMsg.mediaData?.shoppingOrderId || targetMsg.mediaData?.paymentRequestId)) return;
    } else if (actionType === "decline_payment_request") {
        newStatus = "declined";
        sysText = `${charName}拒絕了${userName}的代付請求`;
        rawResponseText = `[${charName}拒絕了${userName}的代付]`;
        settleShoppingPaymentRequest({
            orderId: targetMsg.mediaData?.shoppingOrderId,
            requestId: targetMsg.mediaData?.paymentRequestId,
            accepted: false,
            payerCharacterName: charName,
        });
    } else {
        newStatus = "declined";
        sysText = `${charName}退回了${userName}的轉帳`;
        rawResponseText = `[${charName}退回了${userName}的轉賬]`;
    }

    if (targetMediaType === "payment_request") {
        updateMessageMediaData(targetMsg.id, {
            ...targetMsg.mediaData,
            status: newStatus,
            paymentResolvedAt: new Date().toISOString(),
            paymentPayerName: charName,
        });
    } else {
        // 退回的要把錢還回去，跟在聊天室裡一樣；沒動到的（已經處理過、退不回去）就不寫他收了或退了
        const change = targetMediaType === "transfer" ? settleTransfer(targetMsg, newStatus === "received")
            : newStatus === "opened" ? claimRedPacket(targetMsg, charName) : declineRedPacket(targetMsg, charName);
        if (!change) return;
    }
    const walletSession = loadChatSessions().find(s => s.id === sessionId);
    if (walletSession && !walletSession.isGroup) recordCharMoneyAction(walletSession.contactId, actionType, targetMsg.mediaData);
    pushChatMessage({
        sessionId,
        role: "system",
        content: sysText,
        responseBatchId,
        rawResponseText,
    });
}

// ── Response parser (uses shared parseAIResponse) ──

function buildGeneratedFollowUpImageMessage(
    part: ParsedMessagePart,
): Pick<ChatMessage, "content" | "mediaType" | "mediaUrl" | "mediaData"> {
    const base = {
        content: part.content,
        mediaType: part.mediaType,
        mediaData: part.mediaData,
    };
    if (part.mediaType !== "image") return base;

    const description = part.mediaData?.label?.trim();
    if (!description) return base;

    return {
        ...base,
        mediaData: createPendingChatGeneratedImageData(part.mediaData, description),
    };
}

function canCarryFollowUpPanel(part: ParsedMessagePart): boolean {
    return part.mediaType !== "poke" && part.mediaType !== "group_admin_notice";
}

// 後臺儲存 AI 回覆的統一實現：分條、狀態列/獨白、拍一拍、來電、收紅包類動作、
// 生圖佔位、橫幅+系統彈窗、逐條彈出。追問/定時喚醒/經期關心/自定義APP/現實橋/
// 朋友圈動作標籤都走這裡；聊天室前臺有自己的原生實現。
// options.senderCharacterId/senderName：群聊訊息的發言角色（單聊不傳）。
// options.silent：靜默落賬（離線推送回端合併用）——立即寫入全部訊息、立即派發事件，
// 不彈橫幅/系統通知（推送在裝置上已經彈過一遍了）。
export async function parseAndSaveResponse(
    rawText: string,
    sessionId: string,
    currentCount: number,
    followUpIndex: number | undefined,
    contextMessages: ChatMessage[],
    options?: {
        senderCharacterId?: string;
        senderName?: string;
        silent?: boolean;
        /** 他先開口的那一次（見 ChatMessage.proactiveId） */
        proactiveId?: string;
        /** 只留哪幾種：沒給就全部都留（見 reply-limit） */
        only?: ReplyLimit;
        responseBatchId?: string;
        /** 這輪的底稿已經寫好（一次好幾輪時先一起寫）；沒給就自己寫 */
        kept?: { saved: boolean; end: () => void };
        /** 開始生成的時間：第一則要扣掉已經等過的 */
        startedAt?: number;
        /** 離線回端時沿用雲端生成時間，避免多輪補賬被“當前時間”打亂因果順序。 */
        createdAt?: string;
        rawResponseText?: string;
        reasoningText?: string;
        /** 這輪回覆實際觸發過的快捷動作標記：按 insertAt 在原始位置落一對
         *  tool_call（標記原文，組裝器原樣進上下文、氣泡隱藏）+ tool_notice
         *  （可見灰條），與小手機內直接呼叫快捷動作的顯示一致 */
        shortcutMarker?: { text: string; insertAt: number; name: string };
    },
): Promise<{ hasVisible: boolean; newCount: number; stateValues: StateValue[] }> {
    const responseBatchId = options?.responseBatchId || createResponseBatchId();
    let rawResponseText = options?.rawResponseText ?? rawText;
    const reasoningText = options?.reasoningText;
    // 等回覆的時候聊天室被刪了：整則不要了（不存、不跳來電、不去生圖），底稿也收掉，下次打開不會又補回來
    if (isChatSessionGone(sessionId)) {
        options?.kept?.end();
        return { hasVisible: false, newCount: MAX_FOLLOW_UPS, stateValues: [] };
    }
    const sessions = loadChatSessions();
    const sess = sessions.find(s => s.id === sessionId);
    const previousState = sess && !sess.isGroup ? getLatestCharacterStateValues(sess.contactId) : [];

    const parsedFollowUp = parseAIResponse(rawText, previousState, { splitLines: true });
    const { stateValues, freshStateValues, statusPanel, innerMonologue } = parsedFollowUp;
    if (sess && !sess.isGroup) saveCharacterRemarkForUser(sessionId, parsedFollowUp.characterRemarkForUser);
    const parts = limitParts(dropCrossWorldMoneyParts(parsedFollowUp.parts, sess && !sess.isGroup ? sess.contactId : undefined), options?.only);

    // 自定義狀態列渲染戳：追發/螢幕速聊/離線回傳落庫的訊息此前從不蓋
    // statusRegionMode，custom 模式下 [狀態列] 原文被當 markdown 渲染成一坨
    // "掉格式"（只有正常聊天路徑蓋了戳）。與 chat-room 一致：按當前會話配置蓋。
    const statusRegionMode = statusPanel && isCustomStatusRegionActive(getStatusRegionConfig(sessionId))
        ? ("custom" as const)
        : undefined;

    // Detect call triggers and AI media actions, filter them out (not stored as messages)
    let triggerCall: "voice" | "video" | undefined;
    const charName = resolveFollowUpSenderName(sessionId);

    // 快捷動作配對訊息：tool_call 存標記原文（組裝器不跳過，歷史上下文與模型當初
    // 的輸出一致），tool_notice 是使用者可見的灰條。按 insertAt 用游標掃描把配對
    // 插回標記原來所在的分條位置，不挪到末尾；找不到對應位置時兜底放在最後。
    const shortcutMarker = options?.shortcutMarker;
    const findShortcutMarkerPartIdx = (parts: ParsedMessagePart[]): number => {
        if (!shortcutMarker) return -1;
        let cursor = 0;
        for (let i = 0; i < parts.length; i++) {
            const probe = (parts[i].content || "").trim();
            const at = probe ? rawText.indexOf(probe, cursor) : -1;
            if (at >= 0) {
                if (at >= shortcutMarker.insertAt) return i;
                cursor = at + probe.length;
            }
        }
        return parts.length;
    };

    // 開關關著、她也沒叫他打：不響，那行也不留下來
    const callerId = options?.senderCharacterId ?? sess?.contactId ?? "";
    const rings = Boolean(sess) && parts.some(p => p.mediaType === "voice_call" || p.mediaType === "video_call")
        && mayRing(sess!, callerId, loadCharacters().filter(c => sess!.isGroup ? sess!.participantIds?.includes(c.id) : c.id === callerId), loadChatMessages(sessionId, 60), Boolean(followUpIndex || options?.proactiveId));
    rawResponseText = rawWithoutExtraPhotos(rawWithoutCall(rawResponseText, rings), options?.only);
    if (rings) holdCallOpening(sessionId, parsedFollowUp.callOpening ?? "");

    const filteredParts: ParsedMessagePart[] = [];
    for (const p of parts) {
        if (p.mediaType === "voice_call" || p.mediaType === "video_call") { if (rings) triggerCall = p.mediaType === "voice_call" ? "voice" : "video"; continue; }
        // 「丟棄角色輸出的無效表情包」開關（主動訊息路徑）
        if (p.mediaType === "sticker" && sess?.discardInvalidStickers === true) {
            const senderIds = sess.isGroup ? (sess.participantIds ?? []) : [sess.contactId];
            if (!isKnownStickerLabel(p.mediaData?.label || "", senderIds)) continue;
        }
        if (p.mediaType === "accept_red_packet" || p.mediaType === "decline_red_packet"
            || p.mediaType === "accept_transfer" || p.mediaType === "decline_transfer"
            || p.mediaType === "accept_payment_request" || p.mediaType === "decline_payment_request") {
            handleFollowUpMediaAction(p.mediaType, sessionId, contextMessages);
            continue;
        }
        if (p.mediaType === "poke") {
            const pokeSender = (p.mediaData?.pokeSender === "我" ? charName : p.mediaData?.pokeSender) || charName;
            const pokeTarget = p.mediaData?.pokeTarget || "你";
            filteredParts.push({
                content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                mediaType: "poke",
                mediaData: { pokeSender, pokeTarget },
            });
            continue;
        }
        filteredParts.push(p);
    }

    // Save call trigger as system message (persists even when user is not in chat room)
    if (triggerCall) {
        const callLabel = triggerCall === "voice" ? "語音通話" : "視訊通話";
        pushChatMessage({
            sessionId,
            role: "system",
            content: `[我發起了${callLabel}]`,
            createdAt: options?.createdAt,
            responseBatchId: createResponseBatchId(),
            rawResponseText: `[我發起了${callLabel}]`,
        });
    }

    if (filteredParts.length === 0) {
        // 只給了狀態值的也要留一筆，下次才接得上（畫面上不會多一則）
        if (statusPanel || innerMonologue || reasoningText || freshStateValues.length > 0) {
            pushChatMessage({
                sessionId,
                role: "assistant",
                content: "",
                createdAt: options?.createdAt,
                responseBatchId,
                rawResponseText,
                statusPanel,
                statusRegionMode,
                innerMonologue,
                reasoningText,
                stateValues: stateValues.length > 0 ? stateValues : undefined,
                freshStateValues,
                ...(followUpIndex ? { followUpIndex } : {}),
                ...(options?.proactiveId ? { proactiveId: options.proactiveId } : {}),
            });
        }
        if (shortcutMarker) {
            const baseMs = options?.createdAt ? Date.parse(options.createdAt) : NaN;
            pushChatMessage({
                sessionId,
                role: "assistant",
                content: shortcutMarker.text,
                createdAt: Number.isFinite(baseMs) ? new Date(baseMs + 1).toISOString() : undefined,
                mediaType: "tool_call",
                responseBatchId,
                senderCharacterId: options?.senderCharacterId,
                senderName: options?.senderName,
            });
            pushChatMessage({
                sessionId,
                role: "system",
                content: `發出快捷動作「${shortcutMarker.name}」`,
                createdAt: Number.isFinite(baseMs) ? new Date(baseMs + 2).toISOString() : undefined,
                mediaType: "tool_notice",
            });
        }
        // Emit call trigger event for chat-room to pick up
        if (triggerCall && typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("ai-call-trigger", { detail: { sessionId, type: triggerCall } }));
        }
        return { hasVisible: false, newCount: MAX_FOLLOW_UPS, stateValues };
    }

    // 一則則出現：還沒出現的不存，清單、搜尋、未讀和通知才不會先洩漏；整段的字先寫在底稿裡
    const silent = options?.silent === true;
    const kept = silent ? undefined : options?.kept ?? keepReceivedReply(sessionId, rawText, { id: responseBatchId, senderCharacterId: options?.senderCharacterId, senderName: options?.senderName, followUpIndex, ...(options?.proactiveId ? { proactiveId: options.proactiveId } : {}), ...(options?.only ? { only: options.only } : {}) });
    const imageReplacementTasks: Promise<unknown>[] = [];
    let metaIdx = filteredParts.findIndex(canCarryFollowUpPanel);
    if (metaIdx === -1 && (statusPanel || innerMonologue || reasoningText || stateValues.length > 0)) {
        filteredParts.push({ content: "" });
        metaIdx = filteredParts.length - 1;
    }
    const markerPartIdx = findShortcutMarkerPartIdx(filteredParts);
    // 時間戳按落庫順序遞增（配對訊息插在中間時也保持因果順序）
    let timeSeq = 0;
    const nextCreatedAt = (): string | undefined => {
        const sourceCreatedAt = options?.createdAt ? Date.parse(options.createdAt) : NaN;
        const seq = timeSeq++;
        return Number.isFinite(sourceCreatedAt) ? new Date(sourceCreatedAt + seq).toISOString() : undefined;
    };
    const saveShortcutMarkerPair = () => {
        if (!shortcutMarker) return;
        announceSavedMessage(sessionId, pushChatMessage({
            sessionId,
            role: "assistant",
            content: shortcutMarker.text,
            createdAt: nextCreatedAt(),
            mediaType: "tool_call",
            responseBatchId,
            senderCharacterId: options?.senderCharacterId,
            senderName: options?.senderName,
        }));
        announceSavedMessage(sessionId, pushChatMessage({
            sessionId,
            role: "system",
            content: `發出快捷動作「${shortcutMarker.name}」`,
            createdAt: nextCreatedAt(),
            mediaType: "tool_notice",
        }));
    };
    const isGroup = sess?.isGroup === true;
    const avatarOwner = isGroup ? options?.senderCharacterId : sess?.contactId;
    const avatar = avatarOwner ? loadCharacters().find(c => c.id === avatarOwner)?.avatar || null : null;
    const bodyPrefix = isGroup && options?.senderName ? `${options.senderName}: ` : "";
    const partBody = (part: ParsedMessagePart) => bodyPrefix + (noticeText(part.content || "")
        || (part.mediaType === "image" && part.mediaData?.label ? `發了一張照片: ${part.mediaData.label}` : "發來一條訊息"));
    const { sendBrowserNotification } = silent ? { sendBrowserNotification: null } : await import("./browser-notification");
    const reveal = silent ? undefined : beginReveal(sessionId, { startedAt: options?.startedAt, instant: kept?.saved === false });
    reveal?.batch(responseBatchId);
    try {
    for (let i = 0; i < filteredParts.length; i++) {
        await reveal?.wait(filteredParts[i], isGroup ? options?.senderName : undefined);
        if (i === markerPartIdx) saveShortcutMarkerPair();
        const generatedPart = buildGeneratedFollowUpImageMessage({ ...filteredParts[i], mediaData: withVoiceTone(sessionId, filteredParts[i].mediaType, filteredParts[i].mediaData) });
        const createdAt = nextCreatedAt();
        const saved = pushChatMessage({
            sessionId,
            role: "assistant",
            content: generatedPart.content,
            createdAt,
            mediaType: generatedPart.mediaType,
            mediaUrl: generatedPart.mediaUrl,
            mediaData: generatedPart.mediaData,
            responseBatchId,
            rawResponseText,
            statusPanel: i === metaIdx && statusPanel ? statusPanel : undefined,
            statusRegionMode: i === metaIdx && statusPanel ? statusRegionMode : undefined,
            innerMonologue: i === metaIdx && innerMonologue ? innerMonologue : undefined,
            reasoningText: i === metaIdx ? reasoningText : undefined,
            stateValues: i === metaIdx && stateValues.length > 0 ? stateValues : undefined,
            freshStateValues: i === metaIdx ? freshStateValues : undefined,
            senderCharacterId: options?.senderCharacterId,
            senderName: options?.senderName,
            ...(followUpIndex ? { followUpIndex } : {}),
            ...(options?.proactiveId ? { proactiveId: options.proactiveId } : {}),
        });
        if (isPendingChatGeneratedImageMessage(saved)) {
            imageReplacementTasks.push(
                // 群聊要用傳照片的那位，不是群組編號（參考圖、外觀和專屬規則才對得上）
                generateAndApplyChatGeneratedImage(saved, options?.senderCharacterId || sess?.contactId)
                    .catch(error => {
                        console.warn("[FollowUp] Image generation failed:", error);
                        return null;
                    }),
            );
        }
        announceSavedMessage(sessionId, saved);
        // 橫幅和系統通知跟著這一則一起出現；靜默模式（回端合併）不提醒，系統推送已經彈過了
        if (!silent && (filteredParts[i].content || filteredParts[i].mediaType)) {
            dispatchChatMessageNotice({
                sessionId,
                senderName: charName,
                body: partBody(filteredParts[i]).slice(0, 80),
                avatar,
                ...(isGroup ? { isGroup: true } : {}),
            });
            sendBrowserNotification?.(charName, { body: partBody(filteredParts[i]).slice(0, 60), icon: avatar || undefined });
        }
    }
    if (markerPartIdx >= filteredParts.length) saveShortcutMarkerPair();
    } catch (error) {
        if (!isAbortError(error)) throw error; // 等的時候聊天室被刪、紀錄被清：剩下的不要了
    } finally {
        reveal?.end();
        kept?.end();
    }
    if (imageReplacementTasks.length > 0) {
        await Promise.allSettled(imageReplacementTasks);
    }

    // Emit call trigger event for chat-room to pick up
    if (triggerCall && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ai-call-trigger", { detail: { sessionId, type: triggerCall } }));
    }

    return { hasVisible: true, newCount: currentCount + 1, stateValues };
}
