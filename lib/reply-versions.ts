// lib/reply-versions.ts — 重新生成留舊版本：同一輪的回覆有好幾版，她停在哪一版，聊天紀錄裡就只有哪一版。
// 切換只是把聊天紀錄裡那幾則換掉，不打 API，也不會把紅包、行程這類動作再做一次。
// 有做過實際動作、已經整理進記憶的，換了會跟外面對不起來，那一輪就不給切。

import { claimAcrossTabs } from "./generation-runs";
import { isTechnicalNotice, noticeKind } from "./chat-line-notes";
import { deleteChatMessagesByIds, deleteChatMessagesFrom, findChatSessionById, loadChatMessages, restoreChatMessages, swapChatMessages, type ChatMessage } from "./chat-storage";
import { isBeingSummarized, lateMessageIds, noteLateMessage } from "./late-messages";
import { noteChangedMessage } from "./changed-messages";
import { getLastSummarizedTimestamp } from "./memory-storage";
import { feelingsAt, putFeelingsAt } from "./feeling-aftermath";
import { loadFutureLetters, saveFutureLetters, type FutureLetter } from "./future-letters";
import { parseAIResponse } from "./rich-message-parser";
import { loadWeixinBots } from "./weixin-storage";
import { kvKeysWithPrefix } from "./kv-db";
import { noteReplaced } from "./replaced-replies";
import { compareTime } from "./time-order";
import { REPLY_VERSIONS_PREFIX, ownsMessage, readReplyVersions, replyActionTimes, writeReplyVersions, type ReplyVersion, type ReplyVersions, type VersionLock } from "./reply-versions-store";

/** 一輪最多留幾版；再多就丟最舊的 */
export const MAX_REPLY_VERSIONS = 5;

/** 換掉也不影響別處的內容。沒列到的一律當成有動作，不給切 */
const PLAIN_MEDIA = new Set<string>(["quote", "sticker", "image", "audio", "location", "poke", "dice", "contact_card", "music_share", "music_notify", "music_not_found", "xiaohongshu_note_share"]);
const MONEY_MEDIA = new Set<string>(["red_packet", "transfer", "payment_request"]);
const ACTION_PARTS = new Set<string>(["voice_call", "video_call", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request", "group_admin_notice", "meeting_invite", "gift", "app_card"]);

/** 他給的錢還沒人動過：換掉再換回來都是同一筆，不會重複入帳 */
const untouchedMoney = ({ mediaData }: ChatMessage): boolean => (mediaData?.status ?? "pending") === "pending"
    && !mediaData?.claimedBy?.length && !mediaData?.declinedBy?.length && !mediaData?.walletDepositTransactionId;

function didSomething(message: ChatMessage): boolean {
    if (message.role === "tool" || message.nativeToolCalls?.length || message.nativeToolResult || message.toolExecutionId) return true;
    const type = message.mediaType;
    if (type === "tool_notice") return !message.content.startsWith("⚠️"); // 斷線、失敗的提示不算
    if (message.role === "system") return Boolean(message.rawResponseText) || Boolean(type && !PLAIN_MEDIA.has(type));
    if (type && MONEY_MEDIA.has(type)) return !untouchedMoney(message);
    if (type === "media_file") return message.mediaData?.imageGenerationStatus !== "generated"; // 他傳的照片生好了
    return Boolean(type && !PLAIN_MEDIA.has(type));
}

/** 原文裡有沒有不會存成訊息的動作：來電、收錢、改備註、換頭像 */
function rawDidSomething(raw: string): boolean {
    if (/[\[【]\s*(?:接受|拒絕)頭像推薦/.test(raw)) return true;
    try {
        const parsed = parseAIResponse(raw, [], { splitLines: true });
        return Boolean(parsed.characterRemarkForUser) || parsed.parts.some(part => ACTION_PARTS.has(part.mediaType ?? ""));
    } catch { return true; }
}

const memoryOwners = (sessionId: string): string[] => {
    const session = findChatSessionById(sessionId);
    return !session ? [] : session.isGroup ? session.participantIds ?? [] : [session.contactId];
};
/** 記憶已經讀過這則（或正在讀） */
const inMemory = (owners: readonly string[], message: ChatMessage): boolean => owners.some(id => {
    const mark = getLastSummarizedTimestamp(id);
    return (Boolean(mark && compareTime(message.createdAt, mark) <= 0) && !lateMessageIds(id).has(message.id)) || isBeingSummarized(id, message.createdAt);
});

function lockOf(sessionId: string, messages: readonly ChatMessage[], before: readonly ChatMessage[], from: string, until = "\uffff"): VersionLock | undefined {
    const session = findChatSessionById(sessionId);
    const during = (at: string) => at >= from && at < until;
    if (messages.some(didSomething) || replyActionTimes(sessionId).some(during)) return "action";
    if ([...new Set(messages.map(item => item.rawResponseText ?? ""))].some(raw => raw && rawDidSomething(raw))) return "action";
    if (session && !session.isGroup) {
        if (loadFutureLetters().some(letter => letter.own && letter.characterId === session.contactId && during(letter.writtenAt))) return "action";
        // 她這一輪傳的圖，他已經答應或拒絕拿來當頭像
        const lastReply = before.map(item => item.role).lastIndexOf("assistant");
        if (before.slice(lastReply + 1).some(item => item.mediaData?.avatarRecommendationStatus && item.mediaData.avatarRecommendationStatus !== "pending")) return "action";
        if (loadWeixinBots().some(bot => bot.enabled && bot.characterId === session.contactId)) return "cloud";
    }
    if (messages.some(item => item.cloudSync)) return "cloud";
    const owners = memoryOwners(sessionId);
    return messages.some(item => inMemory(owners, item)) ? "memory" : undefined;
}

/** 餘波記在「回的是哪一則」上：這一輪前面最後一則對話，和這一輪自己的 */
const feelingKeys = (before: readonly ChatMessage[], messages: readonly ChatMessage[]): Set<string> => {
    const asked = [...before].reverse().find(item => item.role === "user" || item.role === "assistant");
    return new Set([...(asked ? [asked.id] : []), ...messages.map(item => item.id)]);
};
const privateCharacter = (sessionId: string): string => {
    const session = findChatSessionById(sessionId);
    return session && !session.isGroup ? session.contactId : "";
};

/** 她說話、下指令、封鎖，或信送到了：不是這次回覆帶來的，算往下走了 */
const movesOn = (message: ChatMessage): boolean => message.role === "user" || message.mediaType === "system_instruction"
    || Boolean(message.mediaData?.letterEvent || message.mediaData?.blacklistEvent);
/** 往下走的位置；還沒有就是到最後 */
const endOfRound = (all: readonly ChatMessage[], start: number): number => {
    const at = all.findIndex((item, index) => index >= start && movesOn(item));
    return at < 0 ? all.length : at;
};

function capture(sessionId: string, all: readonly ChatMessage[], start: number, from: string): ReplyVersion {
    const end = endOfRound(all, start);
    const messages = all.slice(start, end), before = all.slice(0, start);
    const character = privateCharacter(sessionId);
    const feelings = character ? feelingsAt(character, feelingKeys(before, messages)) : [];
    const lock = lockOf(sessionId, messages, before, from, all[end]?.createdAt);
    return { messages, from, ...(lock ? { lock } : {}), ...(feelings.length ? { feelings } : {}) };
}

/** 重新生成之前：先把現在這版整份寫下來，再從聊天紀錄拿掉。回傳要送出去的那段聊天和拿掉的。 */
export function beginRegenerate(sessionId: string, messageId: string, /** 那次回覆夾著、先收走的信 */ letters: FutureLetter[] = []): { history: ChatMessage[]; removed: ChatMessage[] } | null {
    const all = loadChatMessages(sessionId);
    const index = all.findIndex(item => item.id === messageId);
    if (index < 0 || all[index].role !== "assistant") return null;
    const saved = readReplyVersions(sessionId);
    const known = saved && !saved.pending && ownsMessage(saved.versions[saved.current], all[index]) ? saved : null;
    let start = index;
    if (known) start = all.findIndex(item => ownsMessage(known.versions[known.current], item));
    else {
        const { responseBatchId, responseRoundId } = all[index];
        while (start > 0 && ((responseBatchId && all[start - 1].responseBatchId === responseBatchId) || (responseRoundId && all[start - 1].responseRoundId === responseRoundId))) start -= 1;
    }
    const now = capture(sessionId, all, start, known?.versions[known.current].from ?? all[start - 1]?.createdAt ?? "");
    const versions = known ? known.versions.map((item, i) => i === known.current ? now : item) : [now];
    const group: ReplyVersions = { anchorId: all[start - 1]?.id ?? "", current: known?.current ?? 0, versions, pending: { at: new Date().toISOString(), removed: all.slice(index), ...(letters.length ? { letters } : {}) } };
    writeReplyVersions(sessionId, group);
    const removed = deleteChatMessagesFrom(messageId);
    return { history: all.slice(0, index), removed };
}

const saysSomething = (message: ChatMessage): boolean => message.role === "assistant" && !message.nativeToolCalls?.length
    && message.mediaType !== "tool_call" && message.mediaType !== "tool_notice" && message.mediaType !== "tool_result"
    && Boolean(message.content?.trim() || message.mediaType || message.innerMonologue || message.statusPanel);

/** 重新生成結束：有新的回覆就多一版，沒有就把原本那版放回去。 */
export function finishRegenerate(sessionId: string): "new" | "restored" | "gone" {
    const ended = settlePending(sessionId);
    if (ended !== "gone") tellRooms(sessionId);
    return ended;
}
/** 開著的聊天室、清單、雲端快照照存著的重讀 */
function tellRooms(sessionId: string): void {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
}
function settlePending(sessionId: string): "new" | "restored" | "gone" {
    const group = readReplyVersions(sessionId);
    if (!group?.pending) return "gone"; // 中途清空了聊天紀錄
    const { at, removed } = group.pending;
    const { pending: _pending, ...settled } = group;
    const all = loadChatMessages(sessionId);
    const previous = group.versions[group.current];
    const old = new Set([...previous.messages, ...removed].map(item => item.id));
    const anchor = all.findIndex(item => item.id === group.anchorId);
    const start = anchor >= 0 || !group.anchorId ? anchor + 1 : all.findIndex(item => old.has(item.id) || item.createdAt >= at);
    if (start >= 0 && all.slice(start, endOfRound(all, start)).some(item => saysSomething(item) && !old.has(item.id))) {
        // 原本那版上面那行「收到一半／動作沒做完」跟著收掉：說的不是新的這版
        const notices: string[] = [];
        for (let i = start - 1; i >= 0 && all[i].role === "system"; i -= 1) {
            if (isTechnicalNotice(all[i]) && noticeKind(all[i].content) !== "fail") notices.push(all[i].id);
        }
        if (notices.length) deleteChatMessagesByIds(sessionId, notices);
        // 沒選中的不能留在記憶裡：原本那版已經整理過的，照「收回」處理，下次整理時拿掉
        const owners = memoryOwners(sessionId);
        const kept = new Set(all.map(item => item.id));
        for (const item of previous.messages) if (!kept.has(item.id)) noteChangedMessage(owners, item, item.content?.trim() || item.mediaData?.label || "", null);
        // 等的時候她把同一次回覆前面留著的那幾則刪了：其他版本裡也有，一起刪，跟平常刪掉一樣
        if (previous.messages.some(item => saysSomething(item) && !kept.has(item.id) && !removed.some(gone => gone.id === item.id))) {
            writeReplyVersions(sessionId, null);
            noteReplaced(sessionId, capture(sessionId, all, start, at).messages, [previous.messages.filter(item => removed.some(gone => gone.id === item.id))]);
            return "new";
        }
        const now = capture(sessionId, all, start, at);
        const versions = [...group.versions, now].slice(-MAX_REPLY_VERSIONS);
        noteReplaced(sessionId, now.messages, group.versions.map(item => item.messages));
        writeReplyVersions(sessionId, { ...settled, versions, current: versions.length - 1 });
        return "new";
    }
    restoreChatMessages(removed);
    // 同一次回覆裡沒被拿掉的那幾則，原文也照原本的；等的時候她改過字的照她改的
    const prefix = previous.messages.filter(item => all.some(live => live.id === item.id && live.content === item.content));
    if (prefix.length) swapChatMessages(sessionId, [], prefix);
    const character = privateCharacter(sessionId);
    if (character) putFeelingsAt(character, feelingKeys(start > 0 ? all.slice(0, start) : [], previous.messages), previous.feelings ?? []);
    writeReplyVersions(sessionId, settled.versions.length > 1 ? settled : null);
    return "restored";
}

export type ReplyVersionView = { index: number; count: number; lock?: VersionLock };

/** 現在能不能看到切換：只有最後一輪、有兩版以上、而且後面還沒接著聊。 */
function openGroup(sessionId: string): { group: ReplyVersions; all: ChatMessage[]; start: number; lock?: VersionLock } | null {
    const group = readReplyVersions(sessionId);
    if (!group || group.pending || group.versions.length < 2) return null;
    const all = loadChatMessages(sessionId);
    const current = group.versions[group.current];
    const start = all.findIndex(item => ownsMessage(current, item));
    // 後面有她說的、他另外傳的：已經往下走了，固定下來。斷線之類的提示不算
    if (start < 0 || all.slice(start).some(item => movesOn(item) || (item.role !== "system" && !ownsMessage(current, item)))) return null;
    const lock = lockOf(sessionId, all.slice(start), all.slice(0, start), current.from) ?? group.versions.find((item, i) => i !== group.current && item.lock)?.lock;
    return { group, all, start, lock };
}

export function replyVersionView(sessionId: string): ReplyVersionView | null {
    const open = openGroup(sessionId);
    return open && { index: open.group.current, count: open.group.versions.length, ...(open.lock ? { lock: open.lock } : {}) };
}

/** 長按這一則時能不能換版本：這則要在最後那一輪裡 */
export function replyVersionFor(sessionId: string, messageId: string): ReplyVersionView | null {
    const saved = readReplyVersions(sessionId);
    const message = saved && loadChatMessages(sessionId).find(item => item.id === messageId);
    return message && ownsMessage(saved.versions[saved.current], message) ? replyVersionView(sessionId) : null;
}

/** 換成第幾版。不打 API、不重做動作；不能切就什麼都不動。 */
export function switchReplyVersion(sessionId: string, to: number): boolean {
    const open = openGroup(sessionId);
    const target = open?.group.versions[to];
    if (!open || !target || open.lock || to === open.group.current) return false;
    const { group, all, start } = open;
    const before = all.slice(0, start);
    const leaving = capture(sessionId, all, start, group.versions[group.current].from);
    // 先把兩版都寫好再換，中途關掉也不會少
    writeReplyVersions(sessionId, { ...group, current: to, versions: group.versions.map((item, i) => i === group.current ? leaving : item) });
    const back = target.messages.map(item => item.mediaData?.imageGenerationStatus === "pending" && !item.mediaUrl
        ? { ...item, mediaData: { ...item.mediaData, imageGenerationStatus: "failed" as const } } : item);
    swapChatMessages(sessionId, leaving.messages.map(item => item.id), back);
    noteReplaced(sessionId, back, group.versions.flatMap((item, i) => i === to ? [] : [(i === group.current ? leaving : item).messages]));
    // 它的時間比較早，整理進度可能已經過了那個時間：記下來，下次整理才不會漏
    const owners = memoryOwners(sessionId);
    for (const item of back) noteLateMessage(owners, item);
    const character = privateCharacter(sessionId);
    if (character) putFeelingsAt(character, new Set([...feelingKeys(before, leaving.messages), ...target.messages.map(item => item.id)]), target.feelings ?? []);
    tellRooms(sessionId);
    return true;
}

/** 開 App 時：上次重新生成到一半就被關掉的，收到的算新的一版，沒收到就把原本那版放回去。 */
export async function settleInterruptedRegenerations(): Promise<void> {
    for (const key of kvKeysWithPrefix(REPLY_VERSIONS_PREFIX)) {
        const sessionId = key.slice(REPLY_VERSIONS_PREFIX.length);
        if (!readReplyVersions(sessionId)?.pending) continue;
        const release = await claimAcrossTabs(`chat:${sessionId}`);
        if (!release) continue; // 別的分頁還在生成
        try {
            const letters = readReplyVersions(sessionId)?.pending?.letters ?? [];
            if (finishRegenerate(sessionId) !== "restored") continue;
            // 原本那版放回來了，夾著的信也放回來
            const now = loadFutureLetters(), lost = letters.filter(letter => !now.some(item => item.id === letter.id));
            if (lost.length) saveFutureLetters([...now, ...lost]);
        } finally { release(); }
    }
}
