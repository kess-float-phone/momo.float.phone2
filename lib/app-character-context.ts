// lib/app-character-context.ts
// 不走預設組裝、手動組提示詞的小 App（時光信、脆）共用的角色背景：
// 她的資料、世界書（這個 App 的綁定，常駐＋關鍵字）、核心與想起的記憶、最近的私聊。
// 以前這些 App 各自只帶一部分：時光信沒有記憶與世界書、脆在沒另綁身分時把她叫成「使用者」，
// 寫出來的東西和私聊裡發生過的事對不上。只讀本機資料；記憶檢索失敗不擋生成。

import type { UserIdentity } from "@/components/settings/user-identity";
import { quoteHead, speakerRole, userSpeaker, withActorName, withDeliveryNote } from "./chat-line-notes";
import { isReadingDiscussMessage, loadChatMessages, loadChatSessions } from "./chat-storage";
import { directMessageBody, getReadingBookTitle, isPromptHiddenChatMessage } from "./short-term-assembler";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { memoriesFor } from "./memory-access";
import type { RecallMemories } from "./prompt-preview-recall";
import { loadMemoryConfig } from "./memory-storage";
import { isShortTermSourceAllowed } from "./memory-types";
import { loadBindingConfig, loadWorldBooks, resolveAppBinding, resolveUserIdentity } from "./settings-storage";
import { worldBookMatcher } from "./llm-prompt-assembler";
import { clipTail, clipText } from "./clip-text";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import { chainForPlace } from "./worldbook-chain";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { dropRepeatedEntries, entryInScenes } from "./worldbook-scenes";

/** 她的資料（名字、性別、年齡、職業、簡介、其他設定），一行一項；沒有身分回空陣列。 */
export function formatUserIdentityLines(identity: UserIdentity | null | undefined, userName: string): string[] {
    if (!identity) return [];
    return [
        `名字：${userName}`,
        identity.gender ? `性別：${identity.gender}` : "",
        identity.age ? `年齡：${identity.age}` : "",
        identity.occupation ? `職業：${identity.occupation}` : "",
        identity.bio ? `簡介：${identity.bio}` : "",
        identity.customSettings?.trim() ? `其他：${identity.customSettings.trim()}` : "",
    ].filter(Boolean);
}

/** 「哪些內容會記住」的私聊、一起看書開關：關掉時，別的 App 都不自己去讀（正在聊的那個聊天室不受影響） */
const sourceShared = (source: "chat" | "reading"): boolean => isShortTermSourceAllowed(loadMemoryConfig().shortTermAllowedSources, source);
export const privateChatShared = (): boolean => sourceShared("chat");

const TAIL = 40;
/** 太長的一則留開頭和結尾：只留開頭的話，後面接的「才怪」「我是說笑的」不見，意思就反過來 */
const shorten = (text: string, max: number): string => text.length <= max ? text
    : max <= TAIL * 2 ? clipText(text, max) : `${clipText(text, max - TAIL - 2)}……${clipTail(text, TAIL)}`;

/**
 * 最近的私聊給別的 App 讀的樣子（時光信、脆、夢境、攻略本共用一份，不各寫各的）：
 * 語音帶文字稿、共讀標書名、通話寫清楚誰打給誰、被拒收的標明沒送到；撤回的、工具呼叫不帶。
 * before：先照時間篩，再取最近幾則，補寫以前的信才讀得到當時的聊天。
 */
export function recentPrivateChat(characterId: string, names: { char: string; user: string }, limit: number, maxChars = 200, before?: string | number): Array<{ role: "user" | "assistant"; text: string }> {
    const shared = { chat: privateChatShared(), reading: sourceShared("reading") };
    if (!shared.chat && !shared.reading) return [];
    try {
        const until = before === undefined ? Infinity : typeof before === "number" ? before : Date.parse(before);
        const user = userSpeaker(names.user, resolveUserIdentity(characterId, "chat")?.name, "私聊");
        const nameOf = (role: string | undefined) => role === "user" ? user : role === "assistant" ? names.char : "";
        const out: Array<{ role: "user" | "assistant"; text: string }> = [];
        // 只讀：還沒聊過就是沒有，不幫他開一個空的聊天室
        const session = loadChatSessions().find(item => item.contactId === characterId);
        const messages = session ? loadChatMessages(session.id) : [];
        for (let i = messages.length - 1; i >= 0 && out.length < limit; i -= 1) {
            const msg = messages[i], role = speakerRole(msg);
            if (!shared[isReadingDiscussMessage(msg) ? "reading" : "chat"]) continue;
            if ((role !== "user" && role !== "assistant") || msg.isRetracted || isPromptHiddenChatMessage(msg)) continue;
            if (msg.mediaType === "tool_call" || msg.mediaType === "tool_result" || Date.parse(msg.createdAt) > until) continue;
            const body = withActorName(directMessageBody(msg), nameOf(role)).replace(/\s+/g, " ").trim();
            if (!body) continue;
            const place = isReadingDiscussMessage(msg) ? `（一起讀《${getReadingBookTitle(msg)}》時）` : "";
            out.push({ role, text: withDeliveryNote(msg, `${nameOf(role)}${place}：${quoteHead(msg, nameOf)}${shorten(body, maxChars)}`).replace(/\n/g, "") });
        }
        return out.reverse();
    } catch {
        return [];
    }
}

/** 同上，一則一行；沒有回空字串 */
export const recentPrivateChatLines = (...args: Parameters<typeof recentPrivateChat>): string => recentPrivateChat(...args).map(line => line.text).join("\n");

/**
 * 這個 App 綁定的世界書（沒另綁就照角色預設、再沒有就全域）：停用的不讀、只在「其他 App」場合用的才算；
 * 常駐條目照勾選的觸發機率（跟聊天一樣），關鍵字條目比對 scanText。巨集（名字、{{random}} 等）跟聊天用同一套展開。
 * chain：觸發的條目展開後再比對一輪其他條目（夢境用）。
 */
export function buildAppWorldSetting(characterId: string, appId: string, scanText: string, names: { char: string; user: string }, options: { chain?: boolean; /** 條目自己設了「看最近幾則」時，給它那幾則的字 */ recent?: (depth: number) => string } = {}): string {
    try {
        const ids = resolveAppBinding(loadBindingConfig(), characterId, appId).worldBookIds ?? [];
        if (ids.length === 0) return "";
        const all = loadWorldBooks();
        const books = filterActiveWorldBooks(ids.map(id => all.find(b => b.id === id)).filter((b): b is NonNullable<typeof b> => Boolean(b)));
        const engine = new MacroEngine(names.char, names.user);
        const candidates = books.flatMap(book => (book.entries || []).filter(entry =>
            !entry.disable && entryInScenes(entry, ["other_apps"]) && entry.content?.trim()));
        const matches = worldBookMatcher();
        const firstRound = candidates.filter(entry => matches(entry, scanText, options.recent));
        const entries = dropRepeatedEntries(chainForPlace(!!options.chain, firstRound, candidates, engine, matches), entry => entry);
        return entries
            .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50))
            .map(entry => postProcessTrim(engine.expand(entry.content.replace(/\{\{(char|user)\}\}/gi, m => m.toLowerCase()))).trim())
            .filter(Boolean)
            .join("\n\n");
    } catch {
        return "";
    }
}

/** 這個 App 真的會讀的世界書（綁定、沒停用） */
export function appWorldBooks(characterId: string, appId: string): Array<{ id: string }> {
    try {
        const ids = resolveAppBinding(loadBindingConfig(), characterId, appId).worldBookIds ?? [];
        return filterActiveWorldBooks(loadWorldBooks().filter(book => ids.includes(book.id)));
    } catch {
        return [];
    }
}

/** 核心記憶與照 query 想起的記憶（記憶引擎原本的檢索，不改排序與條數）。 */
/** asOf：當成是那個時刻，之後才發生、才記下的都不帶 */
export async function loadAppMemories(characterId: string, query: string, asOf?: number, /** 提示詞檢視用不花錢的那份 */ recall: RecallMemories = memoriesFor(false).recall): Promise<{ core: string; recalled: string }> {
    const config = loadMemoryConfig();
    // 一邊讀不到不影響另一邊
    const [core, recalled] = await Promise.all([
        Promise.resolve().then(() => memoriesFor(false).core(characterId, config, asOf)).then(found => formatCoreMemories(found, asOf)).catch(() => ""),
        Promise.resolve().then(() => recall(characterId, query, config, asOf === undefined ? undefined : { asOf })).then(found => formatLongTermMemories(found, asOf === undefined ? {} : { now: asOf })).catch(() => ""),
    ]);
    return { core, recalled };
}

/** 時光信、脆共用的一條：可以帶入記憶，但不要編和記憶、聊天矛盾的共同經歷。 */
export const APP_NO_INVENTED_HISTORY_RULE = "提到你們之間的事時，只用上面的記憶和聊天裡真的發生過的；不要編造沒發生過、和記憶矛盾的共同經歷。";
