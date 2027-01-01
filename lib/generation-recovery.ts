// lib/generation-recovery.ts — 開啟 App 時，把上次生成到一半就被關掉的回覆接回來。
// 只存已經收到的字、只交還她寫的內容；不重新送出（API 按次計費），要不要再要一次由她決定。

import { settleSessionMemory } from "./chat-memory-settle";
import { appendChatOfflineTurn, loadChatOfflineTurns, parseOfflineResponse } from "./chat-offline-storage";
import { PARTIAL_REPLY_NOTICE, keepPartialOffline } from "./chat-engine";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage, type ChatMessage, type ChatSession } from "./chat-storage";
import { stripPaceMarks } from "./pace-mark";
import { stripFeelingMark } from "./feeling-mark";
import { readToneMarks } from "./voice-tone";
import { parseAIResponse, type ParsedMessagePart } from "./rich-message-parser";
import { parseAndSaveResponse } from "./follow-up-service";
import { giveBackInput, takeInterruptedGenerations, trimPartialReply, type GenerationJournalEntry } from "./generation-journal";
import { parseGroupChatResponse } from "./group-chat-engine";
import { cancelBailoutKey } from "./push-bailout-client";
import { isPersonalPushCloudActive } from "./personal-push-cloud";
import { onlyExtraWords, withExtras } from "./group-extras";
import { takeLetterFromReply } from "./letter-tag";
import { rawWithoutCall } from "./call-marker";
import { limitParts, rawWithoutExtraPhotos } from "./reply-limit";
import { recoverBatchText } from "./calendar-batch";
import { saveScheduleText } from "./calendar-engine";

export const INTERRUPTED_PARTIAL_NOTICE = "⚠️ 上次收到一半 App 就被關掉了，下面是已經收到的部分；想要完整的可以長按重試（會再算一次）";
export const INTERRUPTED_EMPTY_NOTICE = "⚠️ 上次的回覆還沒收到，App 就被關掉或重新整理了；想要的話再按一次生成（會再算一次）";

type Segment = { text: string; senderCharacterId?: string; senderName?: string };

/** 只在聊天裡做一次的動作（收紅包、來電…）：前面存的時候已經做過，不補 */
const ACTION_TYPES = new Set(["voice_call", "video_call", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request", "group_admin_notice"]);

/** 聊天室存的時候換過字的（拍一拍、點歌）：換成一樣的再比，也照那樣補 */
function asShown(part: ParsedMessagePart, speaker: string, background: boolean): ParsedMessagePart {
    if (part.mediaType === "poke") {
        const pokeSender = (part.mediaData?.pokeSender === "我" ? speaker : part.mediaData?.pokeSender) || speaker;
        const pokeTarget = part.mediaData?.pokeTarget || "你";
        return { content: `${pokeSender} 拍了拍 ${pokeTarget}`, mediaType: "poke", mediaData: { pokeSender, pokeTarget } };
    }
    const song = part.mediaType === "music" && !background ? part.mediaData?.musicTitle || part.mediaData?.label : undefined;
    return song ? { content: `[音樂:${song}]` } : part;
}

/** 把一段回覆存成訊息；存到一半才中斷的，只補還沒存進去的那幾條。 */
async function saveSegment(sessionId: string, segment: Segment, createdAt: number, alreadySaved: ChatMessage[], batch?: GenerationJournalEntry["batch"]): Promise<void> {
    const saved = alreadySaved.filter(item => item.senderCharacterId === segment.senderCharacterId || !segment.senderCharacterId);
    const iso = (offset: number) => new Date(createdAt + offset).toISOString();
    if (saved.length === 0) {
        await parseAndSaveResponse(segment.text, sessionId, 0, batch?.followUpIndex, [], {
            silent: true,
            createdAt: iso(0),
            responseBatchId: batch?.id,
            senderCharacterId: segment.senderCharacterId,
            senderName: segment.senderName,
            only: batch?.only,
            ...(batch?.proactiveId ? { proactiveId: batch.proactiveId } : {}),
        });
        return;
    }
    const rest = [...saved];
    const batchId = saved[0].responseBatchId;
    const session = loadChatSessions().find(item => item.id === sessionId);
    const speaker = segment.senderName || loadCharacters().find(item => item.id === session?.contactId)?.name || "對方";
    // 一則則出現隔了好幾秒：補的要接在前面那則後面，不能照收到的時間插到中間
    let after = createdAt;
    limitParts(parseAIResponse(segment.text, [], { splitLines: true }).parts, batch?.only).map(part => asShown(part, speaker, Boolean(batch))).forEach(part => {
        const done = rest.findIndex(item => item.content.trim() === part.content.trim() || (part.mediaType === "poke" && item.mediaType === "poke"));
        // 存好的一則只抵一個位置：同一個人後面又說了一樣的，照樣補
        if (done >= 0) { const [used] = rest.splice(done, 1); after = Math.max(after, Date.parse(used.createdAt) || 0); alreadySaved.splice(alreadySaved.indexOf(used), 1); return; }
        if (ACTION_TYPES.has(part.mediaType ?? "") || (!part.content.trim() && !part.mediaType)) return;
        pushChatMessage({
            sessionId,
            role: "assistant",
            content: part.content,
            mediaType: part.mediaType,
            mediaData: part.mediaData,
            createdAt: new Date(after += 1).toISOString(),
            responseBatchId: batchId,
            rawResponseText: rawWithoutExtraPhotos(rawWithoutCall(segment.text, true), batch?.only),
            senderCharacterId: segment.senderCharacterId,
            senderName: segment.senderName,
            ...(batch?.followUpIndex ? { followUpIndex: batch.followUpIndex } : {}),
            ...(batch?.proactiveId ? { proactiveId: batch.proactiveId } : {}),
        });
    });
}

async function recoverChat(entry: GenerationJournalEntry, session: ChatSession): Promise<void> {
    const complete = entry.receivedAt !== undefined;
    // 夾著的信沒收完就不算，也不能露在泡泡或可以改的原文裡
    const text = takeLetterFromReply(readToneMarks(stripFeelingMark(stripPaceMarks(complete ? entry.text : trimPartialReply(entry.text), true), !session.isGroup), { asked: true, shown: true }).text, { asked: !session.isGroup }).cleaned;
    const baseAt = entry.receivedAt ?? entry.startedAt + 1_000;
    const notice = (content: string) => pushChatMessage({ sessionId: session.id, role: "system", content, mediaType: "tool_notice", createdAt: new Date(baseAt - 1).toISOString() });
    const needNotice = (!complete || entry.partial === true)
        && !loadChatMessages(session.id).some(item => item.content === PARTIAL_REPLY_NOTICE && Date.parse(item.createdAt) >= entry.startedAt);
    const existing = complete ? loadChatMessages(session.id) : [];
    // 她又說了話之後的是下一輪：那裡剛好有一樣的句子，不能當成這輪已經存過
    const nextTurn = existing.find(item => item.role === "user" && Date.parse(item.createdAt) > baseAt);
    const until = nextTurn ? Date.parse(nextTurn.createdAt) : Infinity;
    const saved = existing.filter(item => item.role === "assistant"
        && (entry.batch ? item.responseBatchId === entry.batch.id : Date.parse(item.createdAt) >= baseAt - 5 && Date.parse(item.createdAt) < until));
    if (!text.trim()) {
        // 他主動傳的沒收到就算了；開了離線推送時雲端會接手補上，也不用說
        if (!entry.background && !isPersonalPushCloudActive()) notice(INTERRUPTED_EMPTY_NOTICE);
        return;
    }
    // 已經有前半段了：雲端那份保險撤掉，免得又送一次
    cancelBailoutKey(`reply:${session.id}`);
    if (entry.batch) {
        await saveSegment(session.id, { text, senderCharacterId: entry.batch.senderCharacterId, senderName: entry.batch.senderName }, baseAt, saved, entry.batch);
        return;
    }
    if (!session.isGroup) {
        if (needNotice) notice(INTERRUPTED_PARTIAL_NOTICE);
        await saveSegment(session.id, { text }, baseAt, saved);
        return;
    }
    const nameToId = new Map(loadCharacters().filter(c => session.participantIds?.includes(c.id)).map(c => [c.name, c.id]));
    const parts = onlyExtraWords(parseGroupChatResponse(text, withExtras(nameToId, session))).filter(part => part.responseText.trim());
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
    appendChatOfflineTurn({ sessionId: entry.ownerId, userContent: entry.input ?? "", assistantContent: content, summary: "", summaryTag: "summary", rawText, unfinished: true });
    giveBackInput(`offline-note:${entry.ownerId}`, "1");
}

/** 日程寫到一半：寫完的那幾天照存；剩下的由她決定要不要再排 */
function recoverCalendar(entry: GenerationJournalEntry): void {
    if (!entry.text.trim() || !entry.input) return;
    const plan = JSON.parse(entry.input) as { weekStart: string; dates?: string[]; since?: Parameters<typeof saveScheduleText>[6]; members?: Parameters<typeof recoverBatchText>[0] };
    // 最後一行可能只寫到一半；欄位跟上面寫完的一樣齊、最後一欄也有字的才留
    const cut = entry.text.lastIndexOf("\n") + 1, tail = entry.text.slice(cut).trim();
    const fields = (line: string) => line.split("|").length;
    const full = Math.max(0, ...entry.text.slice(0, cut).split("\n").filter(line => /\d{4}-\d{2}-\d{2}\s*\|/.test(line)).map(fields));
    const whole = full >= 6 && /^\W*(?:\d+[.)、]\s*)?\d{4}-\d{2}-\d{2}\s*\|/.test(tail) && fields(tail) >= full && tail.split("|").at(-1)!.trim() !== "";
    const text = whole ? entry.text : entry.text.slice(0, cut);
    if (plan.members) recoverBatchText(plan.members, plan.weekStart, text);
    else if (plan.dates) saveScheduleText(entry.ownerId, plan.weekStart, plan.dates, text, true, undefined, plan.since);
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
            if (entry.kind === "offline") {
                const before = loadChatOfflineTurns(entry.ownerId).length;
                recoverOffline(entry);
                if (loadChatOfflineTurns(entry.ownerId).length > before) settleSessionMemory(session.id, 2);
            } else {
                await recoverChat(entry, session);
                settleSessionMemory(session.id);
            }
        } catch (error) {
            console.warn("[GenerationRecovery] 接不回來:", entry.key, error);
        }
    }
    return entries.length;
}
