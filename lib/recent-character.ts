import { loadChatSessions } from "@/lib/chat-storage";

/**
 * 最近有聊天活動的私聊角色 id。只讀聊天會話清單裡的 updatedAt，不掃訊息。
 * 傳入 validIds 時，只在這些角色裡挑；找不到回傳 ""。
 */
export function getMostRecentCharacterId(validIds?: readonly string[]): string {
    let bestId = "";
    let bestTime = -Infinity;
    for (const session of loadChatSessions()) {
        if (session.isGroup || !session.contactId) continue;
        if (validIds && !validIds.includes(session.contactId)) continue;
        const time = Date.parse(session.updatedAt || "");
        const value = Number.isFinite(time) ? time : 0;
        if (value > bestTime) {
            bestTime = value;
            bestId = session.contactId;
        }
    }
    return bestId;
}

/** 預設選角：最近聊天的角色，沒有就退回清單第一個。 */
export function pickDefaultCharacterId(characters: readonly { id: string }[]): string {
    if (characters.length === 0) return "";
    return getMostRecentCharacterId(characters.map(c => c.id)) || characters[0].id;
}
