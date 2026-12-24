// lib/api-log-store.ts
// 底層模型呼叫日誌儲存（獨立模組，避免 chat-engine ↔ api-helpers 迴圈依賴）。
// 聊天引擎（整段/流式/原生工具）與 simpleLLMCall（記憶總結、朋友圈、日曆等
// 通用 LLM 呼叫）共用這份日誌，統一在「底層呼叫大模型日誌」面板檢視。

import { kvGet, kvSet, kvRemove, registerKvMigration } from "./kv-db";

export type DebugInfo = {
    id: string;
    characterName?: string;
    model?: string;
    messages: { role: string; content: string; marker?: string }[];
    rawResponse: string;
    timestamp: string;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    /** 模型思維鏈（reasoning/CoT）原文，獨立於回覆內容儲存，避免被清洗吞掉 */
    reasoning?: string;
    /** 呼叫來源：chat=聊天引擎、background=simpleLLMCall 後臺功能（具體功能名看 characterName 標籤）、qa=工坊答疑引擎 */
    source?: "chat" | "background" | "qa";
    /** 歸屬通道：qa 進工坊專用環，其餘進底層呼叫日誌環。分流只認這個顯式欄位，不看角色名 */
    channel?: "chat" | "qa";
};

// 底層呼叫日誌環容量。原為 50：聊天請求與 18 處 simpleLLMCall 後臺呼叫（記憶總結、
// NPC 生成、劇情、地圖等）共享一個環，使用者想看自己剛才那次聊天時很容易已被後臺呼叫
// 擠掉，因此擴容；配合單條截斷與體積預算控制總佔用。
const MAX_API_LOGS = 150;
// 工坊環容量：只有答疑引擎寫入，量小，維持原值。
const MAX_QA_API_LOGS = 50;
// 單環序列化字元預算：超預算時從最舊開始丟棄，控制 IndexedDB 常駐體積與序列化開銷。
// 原為 2MB：特調對局一次呼叫帶整段歷史，單條日誌逼近 100K，二十來輪就把預算塞滿，
// 把普通聊天、記憶總結這些小記錄全擠出去，來源過濾裡只剩一個角色。提到 8MB 能裝
// 八十來條這樣的大記錄；存在 IndexedDB 裡，這個量級沒有壓力。
const MAX_API_LOGS_SERIALIZED_CHARS = 8 * 1024 * 1024;
const MAX_QA_LOGS_SERIALIZED_CHARS = 1024 * 1024;
// 單條文本截斷上限：記憶總結類呼叫的完整 prompt 動輒幾十 KB，寫日誌前先截斷，
// 控制每次 push 的 parse/stringify 寫放大與常駐體積。
const MAX_LOG_MESSAGE_CHARS = 4000;
const MAX_LOG_MESSAGES_TOTAL_CHARS = 96_000;
const MAX_LOG_RESPONSE_CHARS = 8000;
const MAX_LOG_METADATA_CHARS = 200;

const API_LOGS_KEY = "ai_phone_api_logs_v1";
// 工坊（QA 助手）專用呼叫記錄：與聊天/記憶等底層呼叫日誌徹底隔離，
// 只在工坊介面右上角「呼叫記錄」裡檢視，絕不混進聊天頁的「底層呼叫大模型日誌」。
const QA_LOGS_KEY = "ai_phone_qa_api_logs_v1";
registerKvMigration(API_LOGS_KEY);
registerKvMigration(QA_LOGS_KEY);

function _loadLogs(key: string): DebugInfo[] {
    try {
        const raw = typeof window !== "undefined" ? kvGet(key) : null;
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed as DebugInfo[] : [];
    } catch { return []; }
}

/** 每個日誌環目前的內容，與裡面每一條序列化後的長度。 */
const _ringSizes = new Map<string, { raw: string; sizes: number[] }>();

/** 取得日誌環的內容與每條長度。內容是自己上次寫的就直接沿用，否則解析一次量出來。 */
function _measureRing(key: string): { raw: string; sizes: number[] } {
    const raw = (typeof window !== "undefined" ? kvGet(key) : null) ?? "";
    const known = _ringSizes.get(key);
    if (known && known.raw === raw) return known;
    const logs = _loadLogs(key);
    const sizes = logs.map(log => JSON.stringify(log).length);
    const length = 2 + sizes.reduce((sum, size) => sum + size, 0) + Math.max(0, sizes.length - 1);
    // 不是 JSON.stringify 的原樣（例如有空白）時重寫成原樣，下面才能照長度切
    return { raw: length === raw.length ? raw : JSON.stringify(logs), sizes };
}

function truncateForLog(text: string, limit: number): string {
    if (text.length <= limit) return text;
    return `${text.slice(0, limit)}\n…[日誌截斷：原文共 ${text.length} 字元]`;
}

function truncateMessagesForLog(messages: DebugInfo["messages"]): DebugInfo["messages"] {
    const truncated = messages.map(message => ({
        ...message,
        content: truncateForLog(message.content, MAX_LOG_MESSAGE_CHARS),
    }));
    const totalChars = truncated.reduce((sum, message) => sum + message.content.length, 0);
    if (totalChars <= MAX_LOG_MESSAGES_TOTAL_CHARS || truncated.length <= 1) return truncated;

    // 首條通常是系統提示，保留它和儘可能多的最新上下文；中間歷史用一條說明代替。
    const first = truncated[0];
    const tail: DebugInfo["messages"] = [];
    let usedChars = first.content.length;
    for (let index = truncated.length - 1; index >= 1; index -= 1) {
        const message = truncated[index];
        if (usedChars + message.content.length > MAX_LOG_MESSAGES_TOTAL_CHARS) break;
        tail.push(message);
        usedChars += message.content.length;
    }
    tail.reverse();
    const omittedCount = truncated.length - 1 - tail.length;
    return [
        first,
        ...(omittedCount > 0 ? [{
            role: "system",
            content: `…[日誌截斷：省略 ${omittedCount} 條中間訊息]`,
            marker: "log-truncated",
        }] : []),
        ...tail,
    ];
}

function truncateEntryForLog(entry: Omit<DebugInfo, "id" | "timestamp">): Omit<DebugInfo, "id" | "timestamp"> {
    return {
        ...entry,
        characterName: entry.characterName !== undefined
            ? truncateForLog(entry.characterName, MAX_LOG_METADATA_CHARS)
            : undefined,
        model: entry.model !== undefined ? truncateForLog(entry.model, MAX_LOG_METADATA_CHARS) : undefined,
        messages: truncateMessagesForLog(entry.messages),
        rawResponse: truncateForLog(entry.rawResponse, MAX_LOG_RESPONSE_CHARS),
        reasoning: entry.reasoning !== undefined ? truncateForLog(entry.reasoning, MAX_LOG_RESPONSE_CHARS) : undefined,
    };
}

/**
 * 把新的一條接到日誌環尾端，從最舊的開始丟到不超過條數與字元預算。
 * 直接切接原本的 JSON 字串：環滿時有好幾 MB，每次呼叫都整份解析再序列化會讓畫面停住。
 * 結果與「解析、加一條、裁掉、整份序列化」逐字相同。
 */
function appendToRing(ring: { raw: string; sizes: number[] }, entryText: string, maxCount: number, maxSerializedChars: number): { raw: string; sizes: number[] } {
    const sizes = [...ring.sizes, entryText.length];
    let first = sizes.length;
    let serializedChars = 2; // []
    while (first > 0 && sizes.length - first < maxCount) {
        const next = serializedChars + (first < sizes.length ? 1 : 0) + sizes[first - 1];
        if (next > maxSerializedChars) break;
        serializedChars = next;
        first -= 1;
    }
    if (first === sizes.length) return { raw: "[]", sizes: [] };
    let start = 1;
    for (let index = 0; index < first; index += 1) start += sizes[index] + 1;
    const kept = first < ring.sizes.length ? `${ring.raw.slice(start, -1)},` : "";
    return { raw: `[${kept}${entryText}]`, sizes: sizes.slice(first) };
}

export function getApiLogs(): DebugInfo[] { return _loadLogs(API_LOGS_KEY); }
export function clearApiLogs(): void { try { kvRemove(API_LOGS_KEY); } catch { } }

/** 工坊專用呼叫記錄（僅工坊 UI 讀取，與底層日誌完全隔離）。 */
export function getQaApiLogs(): DebugInfo[] { return _loadLogs(QA_LOGS_KEY); }
export function clearQaApiLogs(): void { try { kvRemove(QA_LOGS_KEY); } catch { } }

/** 追加一條呼叫日誌（id/timestamp 自動生成、超限文本截斷），超出數量/體積上限時裁掉最舊的記錄。 */
export function pushApiLog(entry: Omit<DebugInfo, "id" | "timestamp">): void {
    // 工坊（QA 助手）的呼叫單獨歸檔，不進聊天頁的底層呼叫日誌。
    // 分流只認顯式 channel 欄位：角色名恰好叫「工坊」的聊天不會被誤扔進工坊記錄。
    const isQa = entry.channel === "qa";
    const key = isQa ? QA_LOGS_KEY : API_LOGS_KEY;
    const maxCount = isQa ? MAX_QA_API_LOGS : MAX_API_LOGS;
    const maxSerializedChars = isQa ? MAX_QA_LOGS_SERIALIZED_CHARS : MAX_API_LOGS_SERIALIZED_CHARS;
    try {
        const entryText = JSON.stringify({
            ...truncateEntryForLog(entry),
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            timestamp: new Date().toISOString(),
        });
        const next = appendToRing(_measureRing(key), entryText, maxCount, maxSerializedChars);
        _ringSizes.set(key, next);
        kvSet(key, next.raw);
    } catch { /* 日誌寫入失敗不影響主流程 */ }
}
