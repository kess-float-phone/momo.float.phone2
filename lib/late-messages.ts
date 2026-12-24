// lib/late-messages.ts — 遲到的訊息：微信雲端、現實橋補進來時，時間比「整理到哪裡」還早的那些。
// 它們沒被整理過，但只看時間會被當成整理過：原文不送、總結也讀不到。這裡記下來，照常送原文，下次整理一起讀，讀完拿掉。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { getLastSummarizedTimestamp } from "./memory-storage";

export const LATE_MESSAGES_KEY = "float_late_messages_v1";
registerKvMigration(LATE_MESSAGES_KEY);
const MAX_PER_CHARACTER = 500;

function readAll(): Record<string, string[]> {
    try {
        const parsed: unknown = JSON.parse(kvGet(LATE_MESSAGES_KEY) ?? "{}");
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, string[]> : {};
    } catch {
        return {};
    }
}

export function lateMessageIds(characterId: string): Set<string> {
    const list = readAll()[characterId];
    return new Set(Array.isArray(list) ? list : []);
}

/** 正在整理的角色：這次讀到哪個時間（進度要等模型回來才推，這段時間補進來的也算晚到） */
const summarizingUntil = new Map<string, string>();

export function setSummarizingUntil(characterId: string, until: string | null): void {
    if (until) summarizingUntil.set(characterId, until);
    else summarizingUntil.delete(characterId);
}

/** 這則是不是正在整理的那批讀過的 */
export function isBeingSummarized(characterId: string, createdAt: string): boolean {
    const until = summarizingUntil.get(characterId);
    return Boolean(until && createdAt <= until);
}

/** 匯入一則訊息時呼叫：時間不晚於整理進度（或正在整理的這批）才記。 */
export function noteLateMessage(characterIds: readonly string[], message: { id: string; createdAt: string }): void {
    const behind = characterIds.filter(id => [getLastSummarizedTimestamp(id), summarizingUntil.get(id)]
        .some(mark => Boolean(mark && message.createdAt <= mark)));
    if (behind.length === 0) return;
    const all = readAll();
    for (const id of behind) {
        const list = Array.isArray(all[id]) ? all[id] : [];
        if (!list.includes(message.id)) all[id] = [...list, message.id].slice(-MAX_PER_CHARACTER);
    }
    kvSet(LATE_MESSAGES_KEY, JSON.stringify(all));
}

/** 整理過了：從清單拿掉。 */
export function clearLateMessages(characterId: string, ids: Iterable<string>): void {
    const all = readAll();
    const list = Array.isArray(all[characterId]) ? all[characterId] : [];
    const done = new Set(ids);
    const next = list.filter(id => !done.has(id));
    if (next.length === list.length) return;
    if (next.length) all[characterId] = next;
    else delete all[characterId];
    kvSet(LATE_MESSAGES_KEY, JSON.stringify(all));
}
