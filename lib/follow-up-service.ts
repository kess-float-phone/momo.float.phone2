/**
 * Background follow-up service.
 * Runs independently of any React component — fires follow-ups
 * even when the user is not inside the chat room.
 * Messages are saved to storage; UI is notified via CustomEvent.
 */

import { dropCrossWorldMoneyParts } from "./real-world/money";
import {
    getActiveChatSessionId,
    loadChatSessions,
    loadChatMessages,
    pushChatMessage,
    loadAllFollowUpSchedules,
    saveFollowUpSchedule,
    clearFollowUpSchedule,
    updateMessageMediaStatus,
    updateMessageMediaData,
    createResponseBatchId,
    getLatestCharacterStateValues,
} from "./chat-storage";
import type { ChatMessage, StateValue } from "./chat-storage";
import { generateChatCompletion, flattenCompletionResult, PARTIAL_REPLY_NOTICE } from "./chat-engine";
import { GENERATION_OTHER_TAB_MESSAGE, GenerationBusyError, claimAcrossTabs, isGenerationRunning } from "./generation-runs";
import { beginGenerationJournal, type GenerationJournal } from "./generation-journal";
import { armFollowUpBailout, armIdleReconnectBailout, cancelBailoutKey, cancelBailoutPrefix, cancelFollowUpBailout, startBailoutHeartbeat } from "./push-bailout-client";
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
import { getPresence } from "./char-presence";
import { characterRestingAt } from "./proactive-timing";
import { bypassReplyHoldOnce, clearReplyHold, holdReplyIfNeeded, listReplyHolds } from "./reply-hold";
import { recordCharMoneyAction } from "./char-wallet";
import { bgSetInterval, bgSetTimeout } from "./bg-timer";
import { isBackgroundRetryBlocked, recordBackgroundFailure, recordBackgroundSuccess } from "./background-retry";
import { dispatchChatMessageNotice } from "./chat-notification-events";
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
const BACKGROUND_MESSAGE_STAGGER_MS = 800;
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
    if (sched.source === "user") {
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
        if (isBackgroundGenerationCancelled(session.id)) return { ok: false, skipped: "cancelled" };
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
        pushChatMessage({
            sessionId,
            role: "system",
            content: `⚠️ 後臺回覆失敗：${explainRequestFailure(error)}`,
        });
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
    clearFollowUpSchedule(sessionId);
    cancelFollowUpBailout(sessionId);
    // 使用者發了訊息：冷場重連計數清零，按新週期重掛服務端預約
    const idleRule = resetIdleReconnectForSession(sessionId);
    if (idleRule) void armIdleReconnectBailout({ ...idleRule, consecutiveCount: 0 });
    // If an API call is already in-flight, mark it for cancellation
    if (firingSet.has(sessionId)) {
        cancelledWhileFiring.add(sessionId);
    }
}

// ── Internals ──────────────────────────────────────────────

function delay(ms: number): Promise<void> {
    // Worker 定時器：iOS 後臺會凍結主執行緒 setTimeout，逐條彈出的間隔若用它，
    // 多氣泡回覆的儲存流程會卡在後臺直到回前臺
    return new Promise<void>(resolve => { bgSetTimeout(resolve, ms); });
}

async function dispatchBackgroundMessagesOneByOne(sessionId: string, messages: ChatMessage[], immediate = false) {
    for (let index = 0; index < messages.length; index += 1) {
        if (index > 0 && !immediate) await delay(BACKGROUND_MESSAGE_STAGGER_MS);
        window.dispatchEvent(new CustomEvent("followup-message-saved", {
            detail: { sessionId, message: messages[index] },
        }));
    }
}

type BackgroundCompletionRound = {
    text: string;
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
    // 每輪 LLM 呼叫的思維鏈：onReasoning 先於該輪 onTextPart 觸發，掛到該輪文本上
    let pendingReasoning: string | undefined;
    const result = await generateChatCompletion(session, messages, options, {
        onReasoning: (t) => { pendingReasoning = t; },
        onStreamDelta: (delta) => journal.append(delta),
        onInterrupted: () => { pushChatMessage({ sessionId: session.id, role: "system", content: PARTIAL_REPLY_NOTICE, mediaType: "tool_notice" }); },
        onTextPart: (text, _senderInfo, meta) => {
            if (!text.trim()) return;
            const reasoningText = pendingReasoning;
            pendingReasoning = undefined;
            rounds.push({
                text,
                responseBatchId: meta?.responseBatchId,
                rawResponseText: meta?.rawResponseText ?? text,
                reasoningText,
            });
        },
    });
    if (rounds.length === 0) {
        const fallback = flattenCompletionResult(result);
        if (fallback.trim()) rounds.push({ text: fallback, rawResponseText: fallback, reasoningText: pendingReasoning });
    }
    return rounds;
}

async function saveBackgroundCompletionRounds(
    rounds: BackgroundCompletionRound[],
    sessionId: string,
    currentCount: number,
    followUpIndex: number | undefined,
    contextMessages: ChatMessage[],
    options?: { senderCharacterId?: string; senderName?: string; silent?: boolean },
): Promise<{ hasVisible: boolean; newCount: number; stateValues: StateValue[] }> {
    let hasVisible = false;
    let newCount = currentCount;
    let stateValues: StateValue[] = [];
    for (const round of rounds) {
        const result = await parseAndSaveResponse(
            round.text,
            sessionId,
            currentCount,
            followUpIndex,
            contextMessages,
            {
                ...options,
                responseBatchId: round.responseBatchId,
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
    return { hasVisible, newCount, stateValues };
}

function pollSchedules() {
    try {
        const schedules = loadAllFollowUpSchedules();
        const now = Date.now();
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
        pollReplyHoldWakes(now);
    } catch (e) {
        console.error("[FollowUp] pollSchedules error:", e);
    }
}

function pollTimedWakeSchedules(now: number) {
    const schedules = loadTimedWakeSchedules();
    for (const sched of schedules) {
        if (sched.fireAt > now) continue;
        if (timedWakeFiringSet.has(sched.id) || isForegroundReplying(sched.sessionId)) continue;
        if (now < scheduledOutboxGraceUntil) continue;
        console.log(`[TimedWake] Firing now for session=${sched.sessionId}`);
        fireTimedWake(sched);
    }
}

function pollMenstrualPeriodCare(now: number) {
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
        for (const msg of latestMessages) {
            // When we encounter a new follow-up round, insert a marker
            if (msg.role === "assistant" && msg.followUpIndex && msg.followUpIndex > currentRound) {
                currentRound = msg.followUpIndex;
                const markerTime = new Date(msg.createdAt).getTime();
                const silenceSec = Math.round((markerTime - lastUserTime) / 1000);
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
            return;
        }

        const { hasVisible, newCount, stateValues } = await saveBackgroundCompletionRounds(rounds, session.id, sched.count, count, latestMessages);
        console.log(`[FollowUp] Result: hasVisible=${hasVisible}, newCount=${newCount}`);

        // 本地已完成這一輪，撤銷服務端對應的兜底預約（只撤本輪的精確鍵，
        // 不用字首刪，避免誤刪 scheduleFollowUp 馬上要掛的下一輪）
        cancelFollowUpBailout(session.id, count);

        if (hasVisible && newCount < MAX_FOLLOW_UPS) {
            scheduleFollowUp(session.id, newCount, stateValues);
        }

        // Notify any mounted UI
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));

    } catch (error: any) {
        if (quietIfBusy(error, sched.sessionId)) return;
        console.error(`[FollowUp] Error:`, error);
        pushChatMessage({
            sessionId: sched.sessionId,
            role: "system",
            content: `⚠️ 追發失敗：${explainRequestFailure(error)}`,
        });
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
        );
        markIdleReconnectFired(rule.id, Date.now());
        recordBackgroundSuccess(idleRetryKey(rule.id, lastUserAt));
        if (hasVisible) scheduleFollowUp(session.id, 0, stateValues);
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));

        // 下一發（連發上限內）重新掛到服務端
        const refreshed = loadIdleReconnectRules().find(item => item.id === rule.id);
        if (refreshed) void armIdleReconnectBailout(refreshed);
    } catch (error: unknown) {
        if (quietIfBusy(error, rule.sessionId)) return;
        console.error("[IdleReconnect] Error:", error);
        const { notify } = recordBackgroundFailure(idleRetryKey(rule.id, lastUserAt));
        if (notify) {
            pushChatMessage({
                sessionId: rule.sessionId,
                role: "system",
                content: `⚠️ 主動聯絡失敗：${explainRequestFailure(error)}（稍後會自動重試，不再重複提示）`,
            });
        }
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: rule.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(rule.sessionId);
        cancelledBackgroundSessions.delete(rule.sessionId);
        idleReconnectFiringSet.delete(rule.id);
    }
}

async function fireTimedWake(sched: TimedWakeSchedule) {
    timedWakeFiringSet.add(sched.id);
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
        const wakeTag = sched.source === "user" ? "user_timed_wake" : "timed_wake";
        const rounds = await generateBackgroundCompletionRounds(
            session,
            latestMessages,
            {
                appTags: ["chat", "text", wakeTag],
                timedWakeElapsedMinutes: elapsedMinutes,
                timedWakeIntent: sched.intent,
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
        console.log(`[TimedWake] Result: hasVisible=${hasVisible}`);

        if (hasVisible) {
            scheduleFollowUp(session.id, 0, stateValues);
        }

        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
    } catch (error: any) {
        if (quietIfBusy(error, sched.sessionId)) return;
        console.error("[TimedWake] Error:", error);
        const failureLabel = sched.source === "user" ? "定時主動訊息" : "稍後主動聯絡";
        pushChatMessage({
            sessionId: sched.sessionId,
            role: "system",
            content: `⚠️ ${failureLabel}失敗：${explainRequestFailure(error)}`,
        });
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: sched.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(sched.sessionId);
        cancelledBackgroundSessions.delete(sched.sessionId);
        timedWakeFiringSet.delete(sched.id);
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

        if (hasVisible) {
            scheduleFollowUp(session.id, 0, stateValues);
        }

        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: session.id } }));
    } catch (error: any) {
        if (quietIfBusy(error, input.sessionId)) return;
        console.error("[PeriodCare] Error:", error);
        // 同一件事只提示一次，之後照退避節奏安靜重試
        const { notify } = recordBackgroundFailure(`periodcare:${firingKey}`);
        if (notify) {
            pushChatMessage({
                sessionId: input.sessionId,
                role: "system",
                content: `⚠️ 經期關心失敗：${explainRequestFailure(error)}（稍後會自動重試，不再重複提示）`,
            });
        }
        window.dispatchEvent(new CustomEvent("followup-fired", { detail: { sessionId: input.sessionId } }));
    } finally {
        backgroundGeneratingSessions.delete(input.sessionId);
        cancelledBackgroundSessions.delete(input.sessionId);
        periodCareFiringSet.delete(firingKey);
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
    const targetMsg = [...contextMessages].reverse().find(
        m => m.role === "user" && m.mediaType === targetMediaType && m.mediaData?.status === "pending"
    );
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
        settleShoppingPaymentRequest({
            orderId: targetMsg.mediaData?.shoppingOrderId,
            requestId: targetMsg.mediaData?.paymentRequestId,
            accepted: true,
            payerCharacterName: charName,
        });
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
        sysText = `${charName}退回了${userName}的轉賬`;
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
        updateMessageMediaStatus(targetMsg.id, newStatus as "opened" | "received" | "declined");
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
        responseBatchId?: string;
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
    const rawResponseText = options?.rawResponseText ?? rawText;
    const reasoningText = options?.reasoningText;
    void contextMessages;
    const sessions = loadChatSessions();
    const sess = sessions.find(s => s.id === sessionId);
    const previousState = sess && !sess.isGroup ? getLatestCharacterStateValues(sess.contactId) : [];

    const parsedFollowUp = parseAIResponse(rawText, previousState, { splitLines: true });
    const { stateValues, freshStateValues, statusPanel, innerMonologue } = parsedFollowUp;
    const parts = dropCrossWorldMoneyParts(parsedFollowUp.parts, sess && !sess.isGroup ? sess.contactId : undefined);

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

    const filteredParts: ParsedMessagePart[] = [];
    for (const p of parts) {
        if (p.mediaType === "voice_call") { triggerCall = "voice"; continue; }
        if (p.mediaType === "video_call") { triggerCall = "video"; continue; }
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
        if (statusPanel || innerMonologue || reasoningText) {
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

    const savedMessages: ChatMessage[] = [];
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
        savedMessages.push(pushChatMessage({
            sessionId,
            role: "assistant",
            content: shortcutMarker.text,
            createdAt: nextCreatedAt(),
            mediaType: "tool_call",
            responseBatchId,
            senderCharacterId: options?.senderCharacterId,
            senderName: options?.senderName,
        }));
        savedMessages.push(pushChatMessage({
            sessionId,
            role: "system",
            content: `發出快捷動作「${shortcutMarker.name}」`,
            createdAt: nextCreatedAt(),
            mediaType: "tool_notice",
        }));
    };
    for (let i = 0; i < filteredParts.length; i++) {
        if (i === markerPartIdx) saveShortcutMarkerPair();
        const generatedPart = buildGeneratedFollowUpImageMessage(filteredParts[i]);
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
        });
        if (isPendingChatGeneratedImageMessage(saved)) {
            imageReplacementTasks.push(
                generateAndApplyChatGeneratedImage(saved, sess?.contactId)
                    .catch(error => {
                        console.warn("[FollowUp] Image generation failed:", error);
                        return null;
                    }),
            );
        }
        savedMessages.push(saved);
    }
    if (markerPartIdx >= filteredParts.length) saveShortcutMarkerPair();

    await dispatchBackgroundMessagesOneByOne(sessionId, savedMessages, options?.silent === true);
    if (imageReplacementTasks.length > 0) {
        await Promise.allSettled(imageReplacementTasks);
    }

    // 與聊天室前臺切後臺時同節奏的雙通道提醒：橫幅 + 系統彈窗成對、
    // 按 800ms 逐條發（與氣泡逐條彈出同拍；Worker 定時器保證後臺鎖屏也按節奏到達）
    // 靜默模式（回端合併）不再重複提醒——系統推送已經彈過了
    if (filteredParts.length > 0 && options?.silent !== true) {
        const isGroup = sess?.isGroup === true;
        const avatar = isGroup
            ? (options?.senderCharacterId
                ? loadCharacters().find(c => c.id === options.senderCharacterId)?.avatar || null
                : null)
            : (sess ? loadCharacters().find(c => c.id === sess.contactId)?.avatar || null : null);
        const bodyPrefix = isGroup && options?.senderName ? `${options.senderName}: ` : "";
        const partBody = (part: ParsedMessagePart) => bodyPrefix + ((part.content || "").trim()
            || (part.mediaType === "image" && part.mediaData?.label ? `發了一張照片: ${part.mediaData.label}` : "發來一條訊息"));
        const { sendBrowserNotification } = await import("./browser-notification");
        filteredParts.forEach((part, index) => {
            bgSetTimeout(() => {
                dispatchChatMessageNotice({
                    sessionId,
                    senderName: charName,
                    body: partBody(part).slice(0, 80),
                    avatar,
                    ...(isGroup ? { isGroup: true } : {}),
                });
                sendBrowserNotification(charName, { body: partBody(part).slice(0, 60), icon: avatar || undefined });
            }, index * BACKGROUND_MESSAGE_STAGGER_MS);
        });
    }

    // Emit call trigger event for chat-room to pick up
    if (triggerCall && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ai-call-trigger", { detail: { sessionId, type: triggerCall } }));
    }

    return { hasVisible: true, newCount: currentCount + 1, stateValues };
}
