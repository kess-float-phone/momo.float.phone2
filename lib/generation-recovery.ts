// lib/generation-recovery.ts — 開啟 App 時，把上次生成到一半就被關掉的回覆接回來。
// 只存已經收到的字、只交還她寫的內容；不重新送出（API 按次計費），要不要再要一次由她決定。

import { appendChatOfflineTurn, loadChatOfflineTurns, parseOfflineResponse } from "./chat-offline-storage";
import { PARTIAL_REPLY_NOTICE, keepPartialOffline } from "./chat-engine";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage, type ChatMessage, type ChatSession } from "./chat-storage";
import { parseAIResponse } from "./rich-message-parser";
import { parseAndSaveResponse } from "./follow-up-service";
import { giveBackInput, takeInterruptedGenerations, trimPartialReply, type GenerationJournalEntry } from "./generation-journal";
import { parseGroupChatResponse } from "./group-chat-engine";
import { cancelBailoutKey } from "./push-bailout-client";
import { isPersonalPushCloudActive } from "./personal-push-cloud";
import { recoverBatchText } from "./calendar-batch";
import { saveScheduleText } from "./calendar-engine";

export const INTERRUPTED_PARTIAL_NOTICE = "⚠️ 上次收到一半 App 就被關掉了，下面是已經收到的部分；想要完整的可以長按重試（會再算一次）";
export const INTERRUPTED_EMPTY_NOTICE = "⚠️ 上次的回覆還沒收到，App 就被關掉或重新整理了；想要的話再按一次生成（會再算一次）";

type Segment = { text: string; senderCharacterId?: string; senderName?: string };

/** 只在聊天裡做一次的動作（收紅包、來電…）：前面存的時候已經做過，不補 */
const ACTION_TYPES = new Set(["voice_call", "video_call", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request", "group_admin_notice", "poke"]);

/** 把一段回覆存成訊息；存到一半才中斷的，只補還沒存進去的那幾條。 */
async function saveSegment(sessionId: string, segment: Segment, createdAt: number, alreadySaved: ChatMessage[]): Promise<void> {
    const saved = alreadySaved.filter(item => item.senderCharacterId === segment.senderCharacterId || !segment.senderCharacterId);
    const iso = (offset: number) => new Date(createdAt + offset).toISOString();
    if (saved.length === 0) {
        await parseAndSaveResponse(segment.text, sessionId, 0, undefined, [], {
            silent: true,
            createdAt: iso(0),
            senderCharacterId: segment.senderCharacterId,
            senderName: segment.senderName,
        });
        return;
    }
    const rest = [...saved];
    const batch = saved[0].responseBatchId;
    parseAIResponse(segment.text, [], { splitLines: true }).parts.forEach((part, index) => {
        const done = rest.findIndex(item => item.content.trim() === part.content.trim());
        if (done >= 0) { rest.splice(done, 1); return; }
        if (ACTION_TYPES.has(part.mediaType ?? "") || (!part.content.trim() && !part.mediaType)) return;
        pushChatMessage({
            sessionId,
            role: "assistant",
            content: part.content,
            mediaType: part.mediaType,
            mediaData: part.mediaData,
            createdAt: iso(index + 1),
            responseBatchId: batch,
            rawResponseText: segment.text,
            senderCharacterId: segment.senderCharacterId,
            senderName: segment.senderName,
        });
    });
}

async function recoverChat(entry: GenerationJournalEntry, session: ChatSession): Promise<void> {
    const complete = entry.receivedAt !== undefined;
    const text = complete ? entry.text : trimPartialReply(entry.text);
    const baseAt = entry.receivedAt ?? entry.startedAt + 1_000;
    const notice = (content: string) => pushChatMessage({ sessionId: session.id, role: "system", content, mediaType: "tool_notice", createdAt: new Date(baseAt - 1).toISOString() });
    const needNotice = (!complete || entry.partial === true)
        && !loadChatMessages(session.id).some(item => item.content === PARTIAL_REPLY_NOTICE && Date.parse(item.createdAt) >= entry.startedAt);
    const saved = complete
        ? loadChatMessages(session.id).filter(item => item.role === "assistant" && Date.parse(item.createdAt) >= baseAt - 5)
        : [];
    if (!text.trim()) {
        // 他主動傳的沒收到就算了；開了離線推送時雲端會接手補上，也不用說
        if (!entry.background && !isPersonalPushCloudActive()) notice(INTERRUPTED_EMPTY_NOTICE);
        return;
    }
    // 已經有前半段了：雲端那份保險撤掉，免得又送一次
    cancelBailoutKey(`reply:${session.id}`);
    if (!session.isGroup) {
        if (needNotice) notice(INTERRUPTED_PARTIAL_NOTICE);
        await saveSegment(session.id, { text }, baseAt, saved);
        return;
    }
    const nameToId = new Map(loadCharacters().filter(c => session.participantIds?.includes(c.id)).map(c => [c.name, c.id]));
    const parts = parseGroupChatResponse(text, nameToId).filter(part => part.responseText.trim());
    if (parts.length === 0) {
        notice(INTERRUPTED_EMPTY_NOTICE);
        return;
    }
    if (needNotice) notice(INTERRUPTED_PARTIAL_NOTICE);
    for (const [index, part] of parts.entries()) {
        await saveSegment(session.id, { text: part.responseText, senderCharacterId: part.characterId, senderName: part.characterName }, baseAt + index * 100, saved);
    }
}

function recoverOffline(entry: GenerationJournalEntry): void {
    // 關掉前其實已經存好了
    if (loadChatOfflineTurns(entry.ownerId).some(turn => Date.parse(turn.createdAt) >= entry.startedAt && turn.userContent === (entry.input ?? ""))) {
        if (entry.partial) giveBackInput(`offline-note:${entry.ownerId}`, "1");
        return;
    }
    let content = "";
    let rawText = "";
    try {
        rawText = keepPartialOffline(entry.text);
        content = parseOfflineResponse(rawText, "summary").content.trim();
    } catch { /* 一個字都沒收到 */ }
    if (!content) {
        if (entry.input) giveBackInput(entry.key, entry.input);
        return;
    }
    appendChatOfflineTurn({ sessionId: entry.ownerId, userContent: entry.input ?? "", assistantContent: content, summary: "", summaryTag: "summary", rawText });
    giveBackInput(`offline-note:${entry.ownerId}`, "1");
}

/** 日程寫到一半：寫完的那幾天照存；剩下的由她決定要不要再排 */
function recoverCalendar(entry: GenerationJournalEntry): void {
    if (!entry.text.trim() || !entry.input) return;
    const plan = JSON.parse(entry.input) as { weekStart: string; dates?: string[]; members?: Parameters<typeof recoverBatchText>[0] };
    // 最後一行可能只寫到一半
    const text = entry.text.slice(0, entry.text.lastIndexOf("\n") + 1);
    if (plan.members) recoverBatchText(plan.members, plan.weekStart, text);
    else if (plan.dates) saveScheduleText(entry.ownerId, plan.weekStart, plan.dates, text, true);
}

export async function recoverInterruptedGenerations(): Promise<number> {
    const entries = await takeInterruptedGenerations();
    for (const entry of entries) {
        try {
            if (entry.kind === "dream") {
                if (entry.input) giveBackInput(entry.key, entry.input);
                continue;
            }
            if (entry.kind === "calendar") {
                recoverCalendar(entry);
                continue;
            }
            if (entry.kind === "story") {
                giveBackInput(`story-note:${entry.ownerId}`, "1");
                continue;
            }
            const session = loadChatSessions().find(item => item.id === entry.ownerId);
            if (!session) continue;
            if (entry.kind === "offline") recoverOffline(entry);
            else await recoverChat(entry, session);
        } catch (error) {
            console.warn("[GenerationRecovery] 接不回來:", entry.key, error);
        }
    }
    return entries.length;
}
