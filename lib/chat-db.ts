// lib/chat-db.ts
// IndexedDB persistence layer for chat data using Dexie.js.
// Provides async persistence behind the synchronous in-memory cache in chat-storage.ts.

import Dexie from "dexie";
import { DurableTable } from "./durable-table";
import type { ChatMessage, ChatSession, ChatContact } from "./chat-storage";

// ── Database Schema ──────────────────────────────

class ChatDatabase extends Dexie {
    messages!: Dexie.Table<ChatMessage, string>;
    sessions!: Dexie.Table<ChatSession, string>;
    contacts!: Dexie.Table<ChatContact, string>;

    constructor() {
        super("AiPhoneChatDB");
        this.version(1).stores({
            messages: "id, sessionId, createdAt",
            sessions: "id, contactId",
            contacts: "id, characterId",
        });
    }
}

export const chatDb = new ChatDatabase();

// 寫不進去的留著重試（空間滿、連線被系統關掉），不再只印一行 console
const messageWrites = new DurableTable<ChatMessage>(chatDb, chatDb.messages, item => item.id);
/** 這則訊息還沒存進手機（多半是空間滿了） */
export const isMessageUnsaved = (id: string): boolean => messageWrites.isPending(id);
export const unsavedMessageCount = (): number => messageWrites.pendingCount;
const sessionWrites = new DurableTable<ChatSession>(chatDb, chatDb.sessions, item => item.id);
const contactWrites = new DurableTable<ChatContact>(chatDb, chatDb.contacts, item => item.id);

// ── Initialization + Migration from localStorage ──

const LS_MESSAGES_KEY = "ai_phone_chat_messages_v1";
const LS_SESSIONS_KEY = "ai_phone_chat_sessions_v1";
const LS_CONTACTS_KEY = "ai_phone_chat_contacts_v1";
const LS_MIGRATED_FLAG = "ai_phone_idb_migrated_v1";

/**
 * Initialize IndexedDB and migrate data from localStorage if needed.
 * Returns the loaded data for the in-memory caches.
 */
export async function initChatDb(): Promise<{
    messages: ChatMessage[];
    sessions: ChatSession[];
    contacts: ChatContact[];
}> {
    if (typeof window === "undefined") {
        return { messages: [], sessions: [], contacts: [] };
    }

    const alreadyMigrated = window.localStorage.getItem(LS_MIGRATED_FLAG);

    if (!alreadyMigrated) {
        // ── 防誤清防線 ──────────────────────────────────────────
        // 遷移標記在易失的 localStorage，真實資料在更持久的 IndexedDB。標記可能
        // 單獨消失（清「快取」、隱私工具、配額逐出）。這裡任何一步出錯（包括
        // localStorage 配額滿導致 setItem 拋錯）都絕不允許落入下方「全新安裝」的
        // 遷移分支——那個分支會把空的 localStorage 當成真資料返回並刪掉舊鍵，
        // 水合後的第一次全量儲存（dbReplaceSessions = clear + put）就會把
        // IndexedDB 裡的真實會話/聯絡人整表清掉，也就是「小手機全部變成初始
        // 狀態」的事故。
        let indexedDbHasData = false;
        try {
            const existingCount =
                (await chatDb.messages.count()) +
                (await chatDb.sessions.count()) +
                (await chatDb.contacts.count());
            indexedDbHasData = existingCount > 0;
        } catch (err) {
            // 探測失敗（被佔用/配額/瞬時錯誤）≠ 空庫：改走帶重試的 IndexedDB
            // 直讀；仍失敗就拋錯保持「未水合」狀態——所有寫路徑會自動退化為
            // 只增不改（見 chat-storage.ts），寧可見空也不能用空資料覆蓋真庫。
            console.warn("[ChatDB] Pre-migration IndexedDB check failed; recovering directly:", err);
            const recovered = await loadFromIndexedDbWithRetries();
            if (recovered) {
                markMigrated();
                return recovered;
            }
            throw new Error(`[ChatDB] 無法讀取本地聊天資料庫（${
                err instanceof Error ? err.message : String(err)
            }），已保持未水合狀態以避免覆蓋真實資料`);
        }

        if (indexedDbHasData) {
            const [messages, sessions, contacts] = await Promise.all([
                chatDb.messages.toArray(),
                chatDb.sessions.toArray(),
                chatDb.contacts.toArray(),
            ]);
            // 標記寫失敗（localStorage 配額滿）只是效能問題，絕不能連帶
            // 丟棄已讀出的 IndexedDB 資料。
            markMigrated();
            console.log(`[ChatDB] Migration flag missing but IndexedDB has data; reusing it: ${messages.length} messages, ${sessions.length} sessions, ${contacts.length} contacts`);
            return { messages, sessions, contacts };
        }

        // First run after migration: move localStorage data → IndexedDB
        try {
            const rawMessages = window.localStorage.getItem(LS_MESSAGES_KEY);
            const rawSessions = window.localStorage.getItem(LS_SESSIONS_KEY);
            const rawContacts = window.localStorage.getItem(LS_CONTACTS_KEY);

            const lsMessages: ChatMessage[] = rawMessages ? JSON.parse(rawMessages) : [];
            const lsSessions: ChatSession[] = rawSessions ? JSON.parse(rawSessions) : [];
            const lsContacts: ChatContact[] = rawContacts ? JSON.parse(rawContacts) : [];

            if (lsMessages.length > 0) {
                await chatDb.messages.bulkPut(lsMessages);
            }
            if (lsSessions.length > 0) {
                await chatDb.sessions.bulkPut(lsSessions);
            }
            if (lsContacts.length > 0) {
                await chatDb.contacts.bulkPut(lsContacts);
            }

            // Mark as migrated and remove old localStorage data
            window.localStorage.setItem(LS_MIGRATED_FLAG, "1");
            window.localStorage.removeItem(LS_MESSAGES_KEY);
            window.localStorage.removeItem(LS_SESSIONS_KEY);
            window.localStorage.removeItem(LS_CONTACTS_KEY);

            console.log(`[ChatDB] Migrated from localStorage: ${lsMessages.length} messages, ${lsSessions.length} sessions, ${lsContacts.length} contacts`);

            return { messages: lsMessages, sessions: lsSessions, contacts: lsContacts };
        } catch (err) {
            console.error("[ChatDB] Migration failed, falling back to localStorage:", err);
            // If migration fails, load from localStorage as fallback
            const fallbackMessages: ChatMessage[] = safeParse(window.localStorage.getItem(LS_MESSAGES_KEY));
            const fallbackSessions: ChatSession[] = safeParse(window.localStorage.getItem(LS_SESSIONS_KEY));
            const fallbackContacts: ChatContact[] = safeParse(window.localStorage.getItem(LS_CONTACTS_KEY));
            return { messages: fallbackMessages, sessions: fallbackSessions, contacts: fallbackContacts };
        }
    }

    // Already migrated: load from IndexedDB (with retries)
    const loaded = await loadFromIndexedDbWithRetries();
    if (!loaded) {
        throw new Error("[ChatDB] Failed to load after 3 attempts");
    }
    return loaded;
}

/** 寫遷移標記；失敗（如 localStorage 配額滿）只是效能問題，不應升級成資料事故。 */
function markMigrated(): void {
    try {
        window.localStorage.setItem(LS_MIGRATED_FLAG, "1");
    } catch (err) {
        console.warn("[ChatDB] Failed to persist migration flag:", err);
    }
}

/** 從 IndexedDB 讀取全部資料，失敗重試最多 3 次；全部失敗返回 null（由呼叫方決定是否拋錯）。 */
async function loadFromIndexedDbWithRetries(): Promise<{
    messages: ChatMessage[];
    sessions: ChatSession[];
    contacts: ChatContact[];
} | null> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const [messages, sessions, contacts] = await Promise.all([
                chatDb.messages.toArray(),
                chatDb.sessions.toArray(),
                chatDb.contacts.toArray(),
            ]);
            console.log(`[ChatDB] Loaded from IndexedDB: ${messages.length} messages, ${sessions.length} sessions, ${contacts.length} contacts`);
            return { messages, sessions, contacts };
        } catch (err) {
            lastErr = err;
            console.warn(`[ChatDB] Load attempt ${attempt + 1}/3 failed:`, err);
            if (attempt < 2) {
                await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
                try { if (!chatDb.isOpen()) await chatDb.open(); } catch {}
            }
        }
    }
    console.error("[ChatDB] All load attempts failed:", lastErr);
    return null;
}

function safeParse<T>(raw: string | null): T[] {
    try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}

// ── Async persistence helpers (fire-and-forget) ──

export function dbPutMessage(msg: ChatMessage): void {
    messageWrites.put(msg).catch(err => console.warn("[ChatDB] put message failed:", err));
}

/** 等寫完；失敗會丟錯，但同樣留著重試。 */
export function dbWriteMessage(msg: ChatMessage): Promise<void> {
    return messageWrites.put(msg);
}

export function dbPutMessages(msgs: ChatMessage[]): void {
    messageWrites.putMany(msgs).catch(err => console.warn("[ChatDB] bulkPut messages failed:", err));
}

// 可等待、錯誤上拋、分塊提交的批次寫入。匯入聊天記錄這類大批次落庫必須
// 感知真實結果（配額滿/寫入失敗要能反饋給使用者），且分塊避免巨型單事務
// 卡死主執行緒；每塊之間自然讓出事件迴圈，頁面保持可響應。
const DB_BULK_PUT_CHUNK = 2000;
export async function dbBulkPutMessages(msgs: ChatMessage[]): Promise<void> {
    if (msgs.length === 0) return;
    for (let start = 0; start < msgs.length; start += DB_BULK_PUT_CHUNK) {
        await messageWrites.putMany(msgs.slice(start, start + DB_BULK_PUT_CHUNK));
    }
}

export function dbDeleteMessage(id: string): void {
    messageWrites.deleteMany([id]).catch(err => console.warn("[ChatDB] delete message failed:", err));
}

/** ids 是記憶體裡這個會話的訊息：連還欠著沒寫進去的一起取消，補寫時才不會又冒出來。 */
export function dbDeleteMessagesBySession(sessionId: string, ids: string[]): void {
    messageWrites.deleteMany(ids).catch(err => console.warn("[ChatDB] delete session messages failed:", err));
    chatDb.messages.where("sessionId").equals(sessionId).delete()
        .catch(err => console.warn("[ChatDB] delete session messages failed:", err));
}

export function dbDeleteMessagesByIds(ids: string[]): void {
    messageWrites.deleteMany(ids).catch(err => console.warn("[ChatDB] bulkDelete messages failed:", err));
}

export function dbPutSession(session: ChatSession): void {
    sessionWrites.put(session).catch(err => console.warn("[ChatDB] put session failed:", err));
}

export function dbPutSessions(sessions: ChatSession[]): void {
    sessionWrites.putMany(sessions).catch(err => console.warn("[ChatDB] bulkPut sessions failed:", err));
}

export function dbReplaceSessions(sessions: ChatSession[]): void {
    sessionWrites.replaceAll(sessions).catch(err => console.warn("[ChatDB] replace sessions failed:", err));
}

export function dbDeleteSession(id: string): void {
    sessionWrites.deleteMany([id]).catch(err => console.warn("[ChatDB] delete session failed:", err));
}

export function dbPutContacts(contacts: ChatContact[]): void {
    contactWrites.putMany(contacts).catch(err => console.warn("[ChatDB] bulkPut contacts failed:", err));
}

export function dbClearContacts(): void {
    contactWrites.replaceAll([]).catch(err => console.warn("[ChatDB] clear contacts failed:", err));
}

export function dbReplaceContacts(contacts: ChatContact[]): void {
    contactWrites.replaceAll(contacts).catch(err => console.warn("[ChatDB] replaceContacts failed:", err));
}
