// lib/changed-messages.ts — 整理過之後才收回或改過的訊息：記下來，下次整理時一起送，讓記憶跟著改（見 memory-revise）。
// 還沒整理到的不用記：整理時本來就讀最新的、收回的本來就不讀。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { getLastSummarizedTimestamp } from "./memory-storage";
import { lateMessageIds, isBeingSummarized } from "./late-messages";

export const CHANGED_MESSAGES_KEY = "float_changed_messages_v1";
registerKvMigration(CHANGED_MESSAGES_KEY);
const MAX_PER_CHARACTER = 60;

export type ChangedMessage = {
    id: string;
    sessionId: string;
    createdAt: string;
    /** 整理時讀到的內容（改好幾次只記第一次改之前的） */
    before: string;
    /** 改成什麼；收回是 null */
    after: string | null;
    /** 送過幾次還沒處理完 */
    tries?: number;
};

function readAll(): Record<string, ChangedMessage[]> {
    try {
        const data: unknown = JSON.parse(kvGet(CHANGED_MESSAGES_KEY) ?? "{}");
        return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, ChangedMessage[]> : {};
    } catch {
        return {};
    }
}

export function changedMessages(characterId: string): ChangedMessage[] {
    const list = readAll()[characterId];
    return Array.isArray(list) ? list : [];
}

/** 收回或改了一則訊息時呼叫；只記已經整理過（或正在整理的那批）的。 */
export function noteChangedMessage(characterIds: readonly string[], message: { id: string; sessionId: string; createdAt: string }, before: string, after: string | null): void {
    const old = before.trim();
    if (!old || (after !== null && after.trim() === old)) return;
    const done = characterIds.filter(id => {
        const mark = getLastSummarizedTimestamp(id);
        return (Boolean(mark && message.createdAt <= mark) && !lateMessageIds(id).has(message.id)) || isBeingSummarized(id, message.createdAt);
    });
    if (done.length === 0) return;
    const all = readAll();
    for (const id of done) {
        const list = Array.isArray(all[id]) ? all[id] : [];
        const known = list.find(item => item.id === message.id);
        const next: ChangedMessage = { id: message.id, sessionId: message.sessionId, createdAt: message.createdAt, before: known?.before ?? old, after: after === null ? null : after.trim() };
        // 改回原本的樣子：不用動記憶
        const rest = list.filter(item => item.id !== message.id);
        all[id] = (next.after === next.before ? rest : [...rest, next]).slice(-MAX_PER_CHARACTER);
    }
    kvSet(CHANGED_MESSAGES_KEY, JSON.stringify(all));
}

/** 處理完的拿掉；retry 的次數加一（內容又被改過的照留，下次再處理）。 */
export function settleChangedMessages(characterId: string, done: readonly ChangedMessage[], retry: readonly ChangedMessage[] = []): void {
    const all = readAll();
    const same = (list: readonly ChangedMessage[], item: ChangedMessage) => list.some(other => other.id === item.id && other.after === item.after);
    const next = changedMessages(characterId)
        .filter(item => !same(done, item))
        .map(item => same(retry, item) ? { ...item, tries: (item.tries ?? 0) + 1 } : item);
    if (next.length) all[characterId] = next; else delete all[characterId];
    kvSet(CHANGED_MESSAGES_KEY, JSON.stringify(all));
}
