// lib/contact-card.ts
// 「推薦聯絡人」名片的解析輔助：名字 → 推薦人同世界角色的即時解析、
// 好友狀態、生成檔案所需的聊天語境摘錄。
// 名片訊息只存名字（contactCardName），渲染時即時解析——這樣未建檔的
// 名片在使用者現場生成檔案後，所有同名舊名片自動變為可新增狀態。

import { loadCharacters } from "./character-storage";
import { loadChatContacts, loadChatMessages, type ChatMessage } from "./chat-storage";
import { loadCharacterWorldGroups } from "./character-world-storage";
import type { Character } from "./character-types";

export function normalizeContactName(name: string): string {
    return name.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export type ResolvedContactCard = {
    /** 同世界按名匹配到的角色；null = 未建檔 */
    character: Character | null;
    /** 已是使用者好友（在聯絡人列表裡） */
    isContact: boolean;
};

/** 按推薦人所在世界解析名片名字（別的世界允許同名，不跨界匹配）。 */
export function resolveContactCard(recommenderCharacterId: string, contactName: string): ResolvedContactCard {
    const normalized = normalizeContactName(contactName);
    if (!normalized) return { character: null, isContact: false };

    const characters = loadCharacters();
    const group = loadCharacterWorldGroups().find(g => g.memberIds.includes(recommenderCharacterId));
    const memberIds = new Set(group?.memberIds ?? []);
    const character = characters.find(c =>
        memberIds.has(c.id) && normalizeContactName(c.name || "") === normalized
    ) ?? null;

    if (!character) return { character: null, isContact: false };
    const isContact = loadChatContacts().some(contact => contact.characterId === character.id);
    return { character, isContact };
}

function messageHistoryLine(msg: ChatMessage, recommenderName: string): string | null {
    if (msg.role !== "user" && msg.role !== "assistant") return null;
    const speaker = msg.role === "user" ? "使用者" : recommenderName;
    const text = (msg.content || msg.mediaData?.label || "").trim();
    if (!text) return null;
    return `${speaker}：${text.slice(0, 200)}`;
}

/** 擷取名片訊息前後的對話摘錄，作為生成該角色人設的語境素材。 */
export function buildChatContextExcerpt(
    sessionId: string,
    cardMessageId: string,
    recommenderName: string,
    maxMessages = 12,
    maxChars = 1400,
): string {
    const messages = loadChatMessages(sessionId);
    if (messages.length === 0) return "";
    const cardIndex = messages.findIndex(m => m.id === cardMessageId);
    // 名片訊息之前的對話（含名片後緊跟的一兩條，推薦語常拆在名片前後）
    const end = cardIndex === -1 ? messages.length : Math.min(messages.length, cardIndex + 3);
    const start = Math.max(0, end - maxMessages);
    const lines: string[] = [];
    for (let i = start; i < end; i++) {
        const line = messageHistoryLine(messages[i], recommenderName);
        if (line) lines.push(line);
    }
    let excerpt = lines.join("\n");
    if (excerpt.length > maxChars) excerpt = excerpt.slice(excerpt.length - maxChars);
    return excerpt;
}
