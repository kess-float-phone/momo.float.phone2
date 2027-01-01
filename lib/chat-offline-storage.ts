import { compareTime } from "./time-order";
import { dropStoryDraft } from "./story-tail";
import { ROUND_SUMMARY_MAX, clipAtSentence, privateSummaries, privateSummaryLine, withoutPrivateSummaries } from "./round-summary";
import { loadChatMessages, loadChatSessions, type ChatSession } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { presenceIn, wasEverIn } from "./group-membership";
import { formatChatTimestamp } from "./llm-prompt-assembler";
import { resolveUserIdentity } from "./settings-storage";
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";

const CHAT_OFFLINE_TURNS_PREFIX = "ai_phone_chat_offline_turns:";
registerDynamicPrefix(CHAT_OFFLINE_TURNS_PREFIX);

export type ChatOfflineTurn = {
    id: string;
    sessionId: string;
    userContent: string;
    assistantContent: string;
    summary: string;
    summaryTag: string;
    rawText?: string;
    reasoningText?: string; // 模型思維鏈（reasoning/CoT）內容
    thinkingText?: string; // 預設格式 <thinking> 標籤解析出的思維鏈（展示優先於 reasoningText）
    thinkingTag?: string; // 實際用於提取思維鏈的標籤名（preset.thinking_tag 或預設 thinking）
    unfinished?: boolean; // 斷線或寫到長度上限，正文只有前面那段
    createdAt: string;
};

export type ChatOfflineProjectionEntry = {
    id: string;
    sessionId: string;
    groupSessionId?: string;
    timestamp: string;
    content: string;
    /** 群聊：content 裡有只有部分人知道的事時，另外分開的兩份（大家都知道的、他自己知道的） */
    sharedContent?: string;
    ownFacts?: string[];
};

export type ParsedOfflineResponse = {
    rawText: string;
    content: string;
    summary: string;
    summaryTag: string;
    thinking?: string; // 預設格式 <thinking> 標籤內容（與模型 API 原生 reasoning 無關）
    thinkingTag?: string; // 實際用於提取思維鏈的標籤名
};

function storageKey(sessionId: string): string {
    return `${CHAT_OFFLINE_TURNS_PREFIX}${sessionId}`;
}

function createTurnId(): string {
    return `offline_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeTurn(value: unknown): ChatOfflineTurn | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Partial<ChatOfflineTurn>;
    if (typeof item.id !== "string" || typeof item.sessionId !== "string") return null;
    if (typeof item.userContent !== "string" || typeof item.assistantContent !== "string") return null;
    if (typeof item.createdAt !== "string") return null;
    return {
        id: item.id,
        sessionId: item.sessionId,
        userContent: item.userContent,
        assistantContent: item.assistantContent,
        summary: typeof item.summary === "string" ? item.summary : "",
        summaryTag: typeof item.summaryTag === "string" && item.summaryTag.trim() ? item.summaryTag.trim() : "summary",
        rawText: typeof item.rawText === "string" ? item.rawText : undefined,
        reasoningText: typeof item.reasoningText === "string" ? item.reasoningText : undefined,
        thinkingText: typeof item.thinkingText === "string" ? item.thinkingText : undefined,
        thinkingTag: typeof item.thinkingTag === "string" ? item.thinkingTag : undefined,
        ...(item.unfinished === true ? { unfinished: true } : {}),
        createdAt: item.createdAt,
    };
}

/** 按實際時刻排：匯入的資料可能混用 Z 和 +08:00 兩種寫法。認不出的時間照舊比字面 */
function byTurnTime(a: ChatOfflineTurn, b: ChatOfflineTurn): number {
    return Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.createdAt.localeCompare(b.createdAt);
}

export function loadChatOfflineTurns(sessionId: string): ChatOfflineTurn[] {
    try {
        const raw = kvGet(storageKey(sessionId));
        const parsed = raw ? JSON.parse(raw) as unknown : [];
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map(normalizeTurn)
            .filter((turn): turn is ChatOfflineTurn => Boolean(turn))
            .sort(byTurnTime);
    } catch {
        return [];
    }
}

export function saveChatOfflineTurns(sessionId: string, turns: ChatOfflineTurn[]): void {
    const normalized = turns
        .map(normalizeTurn)
        .filter((turn): turn is ChatOfflineTurn => Boolean(turn))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    kvSet(storageKey(sessionId), JSON.stringify(normalized));
}

export function clearChatOfflineTurns(sessionId: string): void {
    kvRemove(storageKey(sessionId));
}

export function appendChatOfflineTurn(input: {
    sessionId: string;
    userContent: string;
    assistantContent: string;
    summary: string;
    summaryTag: string;
    rawText?: string;
    reasoningText?: string;
    thinkingText?: string;
    thinkingTag?: string;
    unfinished?: boolean;
}): ChatOfflineTurn {
    const turn: ChatOfflineTurn = {
        id: createTurnId(),
        sessionId: input.sessionId,
        userContent: input.userContent,
        assistantContent: input.assistantContent,
        summary: input.summary,
        summaryTag: input.summaryTag.trim() || "summary",
        rawText: input.rawText,
        reasoningText: input.reasoningText,
        thinkingText: input.thinkingText,
        thinkingTag: input.thinkingTag,
        ...(input.unfinished ? { unfinished: true } : {}),
        createdAt: new Date().toISOString(),
    };
    saveChatOfflineTurns(input.sessionId, [...loadChatOfflineTurns(input.sessionId), turn]);
    return turn;
}

export function updateChatOfflineTurn(
    sessionId: string,
    turnId: string,
    patch: Partial<Pick<ChatOfflineTurn, "userContent" | "assistantContent" | "summary" | "summaryTag" | "rawText" | "reasoningText" | "thinkingText" | "thinkingTag" | "unfinished">>,
): ChatOfflineTurn | null {
    let updated: ChatOfflineTurn | null = null;
    const turns = loadChatOfflineTurns(sessionId).map((turn) => {
        if (turn.id !== turnId) return turn;
        updated = {
            ...turn,
            ...patch,
            summaryTag: patch.summaryTag?.trim() || turn.summaryTag || "summary",
        };
        return updated;
    });
    if (updated) saveChatOfflineTurns(sessionId, turns);
    return updated;
}

export function deleteChatOfflineTurn(sessionId: string, turnId: string): ChatOfflineTurn[] {
    const next = loadChatOfflineTurns(sessionId).filter((turn) => turn.id !== turnId);
    saveChatOfflineTurns(sessionId, next);
    return next;
}

export function deleteChatOfflineTurnsFrom(sessionId: string, turnId: string): ChatOfflineTurn[] {
    const turns = loadChatOfflineTurns(sessionId);
    const idx = turns.findIndex((turn) => turn.id === turnId);
    if (idx < 0) return turns;
    const next = turns.slice(0, idx);
    saveChatOfflineTurns(sessionId, next);
    return next;
}

function compactProjectionText(text: string, maxLen: number): string {
    const plain = text
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/[#>*_`-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!plain) return "";
    return maxLen >= ROUND_SUMMARY_MAX ? clipAtSentence(plain, maxLen) : plain.length > maxLen ? `${plain.slice(0, maxLen)}...` : plain;
}

/** 這個群的名單上可能出現的名字；同名的列兩次，分不清是哪一位 */
export function knownGroupNames(session: ChatSession): string[] {
    const chars = loadCharacters();
    const here = [
        ...chars.filter(item => wasEverIn(session, item.id)).map(item => item.name.trim()),
        ...(session.groupExtras ?? []).map(item => item.name?.trim() ?? ""),
        resolveUserIdentity(undefined, "group_chat")?.name?.trim() ?? "",
    ].filter(Boolean);
    return [...here, ...["使用者", "你", ...chars.map(item => item.name.trim())].filter(item => item && !here.includes(item))];
}

/** 線下的一輪放進時間軸時的編號 */
export const offlineEntryId = (turnId: string): string => `chat_offline_projection_${turnId}`;

export function loadChatOfflineProjectionEntries(
    characterId: string,
    options?: { afterTimestamp?: string; excludeSessionId?: string },
): ChatOfflineProjectionEntry[] {
    const sessions = loadChatSessions().filter((session) => {
        if (session.id === options?.excludeSessionId) return false;
        if (session.isGroup) return wasEverIn(session, characterId);
        return session.contactId === characterId;
    });

    const name = loadCharacters().find(item => item.id === characterId)?.name.trim() ?? "";
    const entries: ChatOfflineProjectionEntry[] = [];
    for (const session of sessions) {
        const present = session.isGroup ? presenceIn(session, loadChatMessages(session.id), characterId, name) : null;
        let known: string[] | undefined;
        for (const turn of loadChatOfflineTurns(session.id)) {
            if (present && !present(turn.createdAt)) continue;
            if (options?.afterTimestamp && compareTime(turn.createdAt, options.afterTimestamp) <= 0) continue;
            const summaryText = compactProjectionText(turn.summary, ROUND_SUMMARY_MAX);
            if (!summaryText) continue;
            const ts = formatChatTimestamp(turn.createdAt);
            // 只有部分人知道的事：只給名單上的人
            const mine = session.isGroup && turn.rawText?.includes("_private")
                ? privateSummaries(turn.rawText, turn.summaryTag || "summary", known ??= knownGroupNames(session)).filter(item => name && item.to.includes(name))
                    .map(item => privateSummaryLine(item, compactProjectionText(item.text, ROUND_SUMMARY_MAX))) : [];
            entries.push({
                id: offlineEntryId(turn.id),
                sessionId: session.id,
                ...(session.isGroup ? { groupSessionId: session.id } : {}),
                timestamp: turn.createdAt,
                content: [`[事件 ${ts}] ${summaryText}`, ...mine].join("\n"),
                ...(mine.length ? { sharedContent: `[事件 ${ts}] ${summaryText}`, ownFacts: mine } : {}),
            });
        }
    }

    return entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function escapeTagName(tag: string): string {
    return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractXmlField(rawText: string, tags: string[]): string {
    const candidates = tags
        .map((tag) => tag.trim())
        .filter(Boolean)
        .filter((tag, index, list) => list.indexOf(tag) === index);
    for (const tag of candidates) {
        const escaped = escapeTagName(tag);
        const match = rawText.match(new RegExp(`<${escaped}>([\\s\\S]*?)</${escaped}>`, "i"));
        const content = match?.[1]?.trim();
        if (content) return content;
    }
    return "";
}

function stripXmlField(rawText: string, tag: string): string {
    if (!tag.trim()) return rawText;
    const escaped = escapeTagName(tag.trim());
    return rawText.replace(new RegExp(`<${escaped}>[\\s\\S]*?</${escaped}>`, "gi"), "").trim();
}

/** 從原始輸出中提取指定標籤包裹的思維鏈（僅當預設開啟標籤解析時呼叫）。
 *  預設標籤 thinking 時相容 thought / think（DeepSeek R1 系模型輸出 <think>）。 */
export function extractThinkingTag(rawText: string, tag?: string): string {
    const effective = (tag || "thinking").trim() || "thinking";
    const tags = effective === "thinking" ? ["thinking", "thought", "think"] : [effective];
    return extractXmlField(rawText.trim(), tags).trim();
}

export function parseOfflineResponse(rawText: string, summaryTag: string): ParsedOfflineResponse {
    const trimmed = rawText.trim();
    const effectiveSummaryTag = summaryTag.trim() || "summary";
    const summary = extractXmlField(trimmed, [effectiveSummaryTag, "summary"]);
    const body = dropStoryDraft(trimmed);
    let content = extractXmlField(body, ["content"]);
    if (!content) {
        // 無 <content> 標籤時回退到剝掉摘要標籤後的全文
        // 只剩標籤、裡面一個字都沒有的，不算有正文
        content = stripXmlField(stripXmlField(body, effectiveSummaryTag), "summary").replace(/<\/?content>/gi, "").trim();
    }
    return {
        rawText: trimmed,
        content: withoutPrivateSummaries(content),
        summary: withoutPrivateSummaries(summary),
        summaryTag: effectiveSummaryTag,
    };
}

// ── 聊天列表用：最後一條線下記錄 ─────────────────────────────
// 聊天列表在每次渲染時都會逐會話讀取，這裡按原始 JSON 串快取解析結果，
// 避免把整段線下記錄反覆 parse。
const lastTurnCache = new Map<string, { raw: string; turn: ChatOfflineTurn | null }>();

export function getLastChatOfflineTurn(sessionId: string): ChatOfflineTurn | null {
    let raw = "";
    try {
        raw = kvGet(storageKey(sessionId)) || "";
    } catch {
        return null;
    }
    const cached = lastTurnCache.get(sessionId);
    if (cached && cached.raw === raw) return cached.turn;
    const turns = raw ? loadChatOfflineTurns(sessionId) : [];
    const turn = turns.length ? turns[turns.length - 1] : null;
    lastTurnCache.set(sessionId, { raw, turn });
    return turn;
}

// 線下記錄沒有普通訊息那樣的 preview 欄位，這裡從摘要/正文裡壓一條出來，
// 並帶上「線下」標記，方便在列表裡跟線上訊息區分。
export function getChatOfflineTurnPreview(turn: ChatOfflineTurn | null): string {
    if (!turn) return "";
    const source = turn.summary.trim() || turn.assistantContent.trim() || turn.userContent.trim();
    const text = compactProjectionText(source, 60);
    return text ? `[線下] ${text}` : "";
}
