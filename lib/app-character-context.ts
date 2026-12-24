// lib/app-character-context.ts
// 不走預設組裝、手動組提示詞的小 App（時光信、脆）共用的角色背景：
// 她的資料、世界書（這個 App 的綁定，常駐＋關鍵字）、核心與想起的記憶、最近的私聊。
// 以前這些 App 各自只帶一部分：時光信沒有記憶與世界書、脆在沒另綁身分時把她叫成「使用者」，
// 寫出來的東西和私聊裡發生過的事對不上。只讀本機資料；記憶檢索失敗不擋生成。

import type { UserIdentity } from "@/components/settings/user-identity";
import { createOrGetSession, getChatMessagePreview, loadChatMessages } from "./chat-storage";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { loadBindingConfig, loadWorldBooks, resolveAppBinding } from "./settings-storage";
import { isWorldBookEntryActivated } from "./llm-prompt-assembler";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import { chainWorldBookEntries } from "./worldbook-chain";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { entryInScenes } from "./worldbook-scenes";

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

/** 最近的私聊，一則一行「名字：內容」（撤回的不算）；沒有回空字串。 */
export function recentPrivateChatLines(characterId: string, names: { char: string; user: string }, limit: number, maxChars = 200): string {
    try {
        const session = createOrGetSession(characterId);
        return loadChatMessages(session.id, limit * 2)
            .filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted)
            .slice(-limit)
            .map(m => `${m.role === "user" ? names.user : names.char}：${(getChatMessagePreview(m) || m.content || "").slice(0, maxChars)}`)
            .filter(line => line.trim().length > 0)
            .join("\n");
    } catch {
        return "";
    }
}

/**
 * 這個 App 綁定的世界書（沒另綁就照角色預設、再沒有就全域）：停用的不讀、只在「其他 App」場合用的才算；
 * 常駐條目一律帶，關鍵字條目比對 scanText。巨集（名字、{{random}} 等）跟聊天用同一套展開。
 * chain：觸發的條目展開後再比對一輪其他條目（夢境用）。
 */
export function buildAppWorldSetting(characterId: string, appId: string, scanText: string, names: { char: string; user: string }, options: { chain?: boolean } = {}): string {
    try {
        const ids = resolveAppBinding(loadBindingConfig(), characterId, appId).worldBookIds ?? [];
        if (ids.length === 0) return "";
        const all = loadWorldBooks();
        const books = filterActiveWorldBooks(ids.map(id => all.find(b => b.id === id)).filter((b): b is NonNullable<typeof b> => Boolean(b)));
        const engine = new MacroEngine(names.char, names.user);
        const candidates = books.flatMap(book => (book.entries || []).filter(entry =>
            !entry.disable && entryInScenes(entry, ["other_apps"]) && entry.content?.trim()));
        const firstRound = candidates.filter(entry => isWorldBookEntryActivated(entry, scanText));
        const entries = options.chain ? chainWorldBookEntries(firstRound, candidates, engine, isWorldBookEntryActivated) : firstRound;
        return entries
            .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50))
            .map(entry => postProcessTrim(engine.expand(entry.content.replace(/\{\{(char|user)\}\}/gi, m => m.toLowerCase()))).trim())
            .filter(Boolean)
            .join("\n\n");
    } catch {
        return "";
    }
}

/** 核心記憶與照 query 想起的記憶（記憶引擎原本的檢索，不改排序與條數）。 */
export async function loadAppMemories(characterId: string, query: string): Promise<{ core: string; recalled: string }> {
    try {
        const config = loadMemoryConfig();
        const [core, recalled] = await Promise.all([
            retrieveCoreMemoriesForPrompt(characterId, config),
            retrieveMemoriesForPrompt(characterId, query, config),
        ]);
        return { core: formatCoreMemories(core), recalled: formatLongTermMemories(recalled) };
    } catch {
        return { core: "", recalled: "" };
    }
}

/** 時光信、脆共用的一條：可以帶入記憶，但不要編和記憶、聊天矛盾的共同經歷。 */
export const APP_NO_INVENTED_HISTORY_RULE = "提到你們之間的事時，只用上面的記憶和聊天裡真的發生過的；不要編造沒發生過、和記憶矛盾的共同經歷。";
