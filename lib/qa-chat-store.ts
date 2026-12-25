import { reportStorageFailure } from "./storage-health";
import { callQaAgent, compactQaContext, formatQaErrorMessage, type QaContextEntry } from "./qa-agent-engine";
import { QA_TOOLS, formatQaToolSubtitle, type QaCreatedContent, type QaProposedCommit } from "./qa-agent-tools";
import { loadQaGithubConfig } from "./qa-github";
import { commitQaFiles, revertQaCommit, type QaCommitResult } from "./qa-github-write";

// ── 答疑 App 會話儲存 ─────────────────────────────────
// 模式與 mascot-chat-store 一致：裸 IndexedDB + 模組級單例 + subscribe/snapshot。
// 獨立 DB，多會話。

const QA_DB_NAME = "AiPhoneQaDB";
// A restore into a fresh browser creates the missing store in DB version 2.
// Keep the owner at least that high so reopening the restored DB cannot fail
// with VersionError (opening a lower version than the one on disk).
const QA_DB_VERSION = 2;
const QA_STORE = "qa";
const QA_STATE_KEY = "state";
const MAX_SESSIONS = 30;
const MAX_MESSAGES_PER_SESSION = 200;

export type QaToolStatus = { name: string; running: boolean; success?: boolean; detail?: string; result?: string; subtitle?: string };

export type QaTextAttachment = { name: string; content: string };

export const QA_TEXT_ATTACHMENT_MAX_BYTES = 1024 * 1024;
export const QA_TEXT_ATTACHMENTS_MAX_COUNT = 6;
export const QA_TEXT_ATTACHMENTS_MAX_CHARS = 200_000;

export function validateQaTextAttachments(files?: QaTextAttachment[]): string | null {
    if (!files?.length) return null;
    if (files.length > QA_TEXT_ATTACHMENTS_MAX_COUNT) return `最多新增 ${QA_TEXT_ATTACHMENTS_MAX_COUNT} 個附件。`;
    if (new Set(files.map((file) => file.name)).size !== files.length) return "不能新增同名附件。";
    const chars = files.reduce((sum, file) => sum + file.name.length + file.content.length, 0);
    if (chars > QA_TEXT_ATTACHMENTS_MAX_CHARS) {
        return `附件文本合計不能超過 ${Math.floor(QA_TEXT_ATTACHMENTS_MAX_CHARS / 1000)}K 字元。`;
    }
    return null;
}

/** 訊息內的時序分段：文字與工具行按實際發生順序交錯展示 */
export type QaSegment =
    | { kind: "text"; text: string }
    | { kind: "tool"; tool: QaToolStatus };

export type QaPendingCommit = {
    proposal: QaProposedCommit;
    status: "pending" | "applying" | "applied" | "reverting" | "reverted" | "canceled";
    result?: QaCommitResult;
    error?: string;
};

export type QaMsg = {
    id: string;
    role: "user" | "assistant";
    content: string;
    /** user：隨訊息傳送的圖片（dataURL），點選可檢視 */
    images?: string[];
    /** user：隨訊息傳送的純文本或程式碼附件 */
    files?: QaTextAttachment[];
    reasoning?: string;
    error?: string;
    aborted?: boolean;
    tools?: QaToolStatus[];
    /** 時序分段（文字/工具交錯）；無此欄位的舊訊息回退「工具在頂、文字在下」佈局 */
    segments?: QaSegment[];
    pendingCommit?: QaPendingCommit;
    /** 流過濾器正在緩衝長工具指令：顯示"編寫工具呼叫中"佔位（瞬態，不持久） */
    toolDrafting?: boolean;
    /** 流式中斷降級為非流式時的說明（解釋"停幾分鐘後一口氣全出"） */
    streamNote?: string;
    ts: number;
};

export type QaSession = {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: QaMsg[];
    /** 抽屜裡置頂顯示；隻影響排序，不動 updatedAt */
    isPinned?: boolean;
    /** 模型側完整上下文（含工具呼叫與結果），跨輪保留；觸頂時壓縮為摘要 */
    context?: QaContextEntry[];
    /** 本會話中 agent 建立/更新過的本機內容（APP/遊戲/劇場），供工坊內預覽直接開啟 */
    createdContent?: QaCreatedContent[];
};

export type QaChatSnapshot = {
    sessions: QaSession[];
    activeSessionId: string | null;
    hydrated: boolean;
    isGenerating: boolean;
    /** 當前會話上下文用量（0-1+，達到 1 觸發壓縮） */
    contextUsage: number;
    isCompacting: boolean;
};

// ── 上下文預算與壓縮 ──
// 預算按字元估算（中文 ≈1 字元/角標 token 量級）。可用 localStorage
// 鍵 ai_phone_qa_context_budget_chars 覆蓋（調參/測試用）。
const DEFAULT_CONTEXT_BUDGET_CHARS = 1_000_000;

function getContextBudget(): number {
    try {
        const raw = Number(localStorage.getItem("ai_phone_qa_context_budget_chars"));
        if (Number.isFinite(raw) && raw >= 2_000 && raw <= 2_000_000) return Math.floor(raw);
    } catch {
        // ignore
    }
    return DEFAULT_CONTEXT_BUDGET_CHARS;
}

function entryChars(entry: QaContextEntry): number {
    let total = entry.content.length;
    for (const file of entry.files ?? []) total += file.name.length + file.content.length;
    for (const call of entry.toolCalls ?? []) {
        total += call.name.length + JSON.stringify(call.args ?? {}).length;
    }
    return total;
}

/** 舊會話沒有 context 欄位：用可見訊息引匯出初始上下文 */
function sessionContext(session: QaSession): QaContextEntry[] {
    if (session.context?.length) return session.context;
    const entries: QaContextEntry[] = [];
    for (let index = 0; index < session.messages.length; index += 1) {
        const message = session.messages[index];
        if (message.error || (!message.content.trim() && !message.images?.length && !message.files?.length)) continue;
        if (message.role === "user") {
            const turn = session.messages.slice(index + 1).find((candidate) => candidate.role === "assistant")?.id;
            entries.push({
                role: "user",
                content: message.content,
                images: message.images,
                files: message.files,
                turn,
            });
        } else {
            entries.push({ role: "assistant", content: message.content, turn: message.id });
        }
    }
    return entries;
}

function contextUsageOf(session: QaSession | null): number {
    if (!session) return 0;
    const total = sessionContext(session).reduce((sum, entry) => sum + entryChars(entry), 0);
    return total / getContextBudget();
}

let isCompacting = false;

export const QA_DEFAULT_CONTEXT_BUDGET_CHARS = DEFAULT_CONTEXT_BUDGET_CHARS;
export const QA_CONTEXT_BUDGET_MIN = 2_000;
export const QA_CONTEXT_BUDGET_MAX = 2_000_000;

export function getQaContextBudgetChars(): number {
    return getContextBudget();
}

/** 設定上下文預算（null = 恢復預設）；立即重新整理進度條 */
export function setQaContextBudgetChars(chars: number | null): void {
    try {
        if (chars == null) localStorage.removeItem("ai_phone_qa_context_budget_chars");
        else {
            const clamped = Math.min(QA_CONTEXT_BUDGET_MAX, Math.max(QA_CONTEXT_BUDGET_MIN, Math.floor(chars)));
            localStorage.setItem("ai_phone_qa_context_budget_chars", String(clamped));
        }
    } catch {
        // ignore
    }
    emit();
}

/** 當前會話已用的上下文字元數 */
export function getQaActiveContextChars(): number {
    const session = getActiveSession();
    return session ? sessionContext(session).reduce((sum, entry) => sum + entryChars(entry), 0) : 0;
}

/** 是否存在可清理的工具呼叫歷史（tool 條目或帶原生 toolCalls 的條目） */
export function hasQaToolHistory(): boolean {
    const session = getActiveSession();
    if (!session) return false;
    return sessionContext(session).some((entry) => entry.role === "tool" || (entry.toolCalls?.length ?? 0) > 0);
}

/** 清理原生工具歷史（防報錯）：移除 tool 條目、剝離原生呼叫後設資料；普通對話內容保留 */
export function clearQaToolHistory(): { removed: number; cleaned: number } | null {
    const session = getActiveSession();
    if (!session || isGenerating) return null;
    let removed = 0;
    let cleaned = 0;
    const next: QaContextEntry[] = [];
    for (const entry of sessionContext(session)) {
        if (entry.role === "tool") {
            removed += 1;
            continue;
        }
        if (entry.toolCalls?.length) {
            cleaned += 1;
            const { toolCalls: _toolCalls, ...rest } = entry;
            next.push(rest);
        } else {
            next.push(entry);
        }
    }
    updateSession(session.id, (s) => ({ ...s, context: next }));
    return { removed, cleaned };
}

/** 壓縮：整段上下文 → 備忘錄摘要，失敗時保留原上下文下輪再試 */
async function compactSessionContext(sessionId: string): Promise<void> {
    const session = sessions.find((s) => s.id === sessionId);
    if (!session || isCompacting) return;
    const entries = sessionContext(session);
    if (entries.length === 0) return;
    isCompacting = true;
    emit();
    try {
        const summary = await compactQaContext(entries);
        if (!summary) throw new Error("空摘要");
        updateSession(sessionId, (s) => ({
            ...s,
            context: [{
                role: "user",
                content: `[之前對話的壓縮摘要，供你延續上下文；具體內容可用工具重新讀取]\n${summary}`,
            }],
        }));
    } catch {
        // 壓縮失敗不阻塞對話：保留原上下文，下次觸頂再試
    } finally {
        isCompacting = false;
        emit();
    }
}

type PersistedState = { sessions: QaSession[]; activeSessionId: string | null };

const listeners = new Set<() => void>();
let sessions: QaSession[] = [];
let activeSessionId: string | null = null;
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
/** 開機時舊對話沒讀出來：之後存檔要把資料庫裡的一起留著，不能用空的蓋掉 */
let loadFailed = false;
let isGenerating = false;
let abortController: AbortController | null = null;
let snapshot: QaChatSnapshot = { sessions, activeSessionId, hydrated, isGenerating, contextUsage: 0, isCompacting: false };

function makeId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function openQaDb(): IDBOpenDBRequest {
    const request = indexedDB.open(QA_DB_NAME, QA_DB_VERSION);
    request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(QA_STORE)) {
            request.result.createObjectStore(QA_STORE);
        }
    };
    return request;
}

function emit() {
    snapshot = {
        sessions,
        activeSessionId,
        hydrated,
        isGenerating,
        contextUsage: contextUsageOf(sessions.find((s) => s.id === activeSessionId) ?? null),
        isCompacting,
    };
    for (const listener of listeners) listener();
}

function persistState() {
    if (typeof indexedDB === "undefined") return;
    try {
        const request = openQaDb();
        request.onsuccess = () => {
            try {
                const db = request.result;
                const tx = db.transaction(QA_STORE, "readwrite");
                const store = tx.objectStore(QA_STORE);
                if (loadFailed) {
                    const existing = store.get(QA_STATE_KEY);
                    existing.onsuccess = () => {
                        const kept = (existing.result as PersistedState | undefined)?.sessions ?? [];
                        const known = new Set(sessions.map((s) => s.id));
                        sessions = [...sessions, ...kept.filter((s) => s?.id && !known.has(s.id))];
                        loadFailed = false;
                        store.put({ sessions, activeSessionId } satisfies PersistedState, QA_STATE_KEY);
                    };
                } else {
                    store.put({ sessions, activeSessionId } satisfies PersistedState, QA_STATE_KEY);
                }
                tx.oncomplete = () => db.close();
                tx.onabort = () => { reportStorageFailure(tx.error, "工坊對話"); db.close(); };
            } catch (err) {
                // 記憶體態仍可用。
                reportStorageFailure(err, "工坊對話");
            }
        };
    } catch {
        // ignore
    }
}

function publish(options?: { persist?: boolean }) {
    if (options?.persist !== false) persistState();
    emit();
}

export function subscribeQaChat(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getQaChatSnapshot(): QaChatSnapshot {
    return snapshot;
}

/** 重新命名對話：只改標題，不碰 updatedAt——改個名字不該把會話頂到時間序最前 */
export function renameQaSession(id: string, title: string): void {
    const trimmed = title.trim().slice(0, 80);
    if (!trimmed) return;
    updateSession(id, (s) => ({ ...s, title: trimmed }));
}

/** 置頂開關：排序在抽屜渲染層做（置頂在前，其餘按時間），儲存順序保持時間序 */
export function toggleQaSessionPin(id: string): void {
    updateSession(id, (s) => ({ ...s, isPinned: !s.isPinned }));
}

export async function hydrateQaChat(): Promise<void> {
    if (hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = new Promise<void>((resolve) => {
        if (typeof indexedDB === "undefined") {
            hydrated = true;
            emit();
            resolve();
            return;
        }
        try {
            const request = openQaDb();
            request.onsuccess = () => {
                try {
                    const db = request.result;
                    const tx = db.transaction(QA_STORE, "readonly");
                    const get = tx.objectStore(QA_STORE).get(QA_STATE_KEY);
                    get.onsuccess = () => {
                        const state = get.result as PersistedState | undefined;
                        if (state && Array.isArray(state.sessions)) {
                            sessions = state.sessions.slice(0, MAX_SESSIONS);
                            activeSessionId =
                                state.activeSessionId && sessions.some((s) => s.id === state.activeSessionId)
                                    ? state.activeSessionId
                                    : (sessions[0]?.id ?? null);
                        }
                        hydrated = true;
                        emit();
                        db.close();
                        resolve();
                    };
                    get.onerror = () => {
                        loadFailed = true;
                        hydrated = true;
                        emit();
                        db.close();
                        resolve();
                    };
                } catch {
                    loadFailed = true;
                    hydrated = true;
                    emit();
                    resolve();
                }
            };
            request.onerror = () => {
                loadFailed = true;
                hydrated = true;
                emit();
                resolve();
            };
        } catch {
            hydrated = true;
            emit();
            resolve();
        }
    });
    return hydratePromise;
}

function getActiveSession(): QaSession | null {
    return sessions.find((s) => s.id === activeSessionId) ?? null;
}

export function createQaSession(): string {
    const session: QaSession = {
        id: makeId(),
        title: "新對話",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
    };
    sessions = [session, ...sessions].slice(0, MAX_SESSIONS);
    activeSessionId = session.id;
    publish();
    return session.id;
}

export function switchQaSession(sessionId: string) {
    if (!sessions.some((s) => s.id === sessionId)) return;
    activeSessionId = sessionId;
    publish();
}

export function deleteQaSession(sessionId: string) {
    sessions = sessions.filter((s) => s.id !== sessionId);
    if (activeSessionId === sessionId) {
        activeSessionId = sessions[0]?.id ?? null;
    }
    publish();
}

export type QaMessageEditResult = { ok: true } | { ok: false; reason: string };

function userMessageTurnId(session: QaSession, messageIndex: number): string | undefined {
    return session.messages.slice(messageIndex + 1).find((message) => message.role === "assistant")?.id;
}

function resendTurnIds(session: QaSession, messageIndex: number): Set<string> {
    return new Set(
        session.messages
            .slice(messageIndex + 1)
            .filter((message) => message.role === "assistant")
            .map((message) => message.id),
    );
}

/** 返回無法安全重新生成的原因；null 表示這是一段無工具副作用的使用者對話。 */
export function getQaEditAndResendBlockReason(sessionId: string, msgId: string): string | null {
    if (isGenerating || isCompacting) return "小坊正在執行或整理上下文，請等待當前任務完成。";
    const session = sessions.find((candidate) => candidate.id === sessionId);
    if (!session) return "會話已不存在。";
    const messageIndex = session.messages.findIndex((message) => message.id === msgId);
    if (messageIndex < 0) return "訊息已不存在。";
    const message = session.messages[messageIndex];
    if (message.role !== "user") return "只有使用者訊息可以修改後重新發送。";
    if (!userMessageTurnId(session, messageIndex)) return "這條訊息缺少完整的回覆輪次，無法安全重新發送。";

    const turnIds = resendTurnIds(session, messageIndex);
    const visibleSideEffects = session.messages.slice(messageIndex + 1).some((candidate) =>
        candidate.role === "assistant" && (Boolean(candidate.tools?.length) || Boolean(candidate.pendingCommit)),
    );
    const contextSideEffects = sessionContext(session).some((entry) =>
        Boolean(entry.turn && turnIds.has(entry.turn) && (entry.role === "tool" || entry.toolCalls?.length)),
    );
    if (visibleSideEffects || contextSideEffects) {
        return "後續回覆已經呼叫工具或產生實際操作，不能安全回滾；你仍可以儲存文字修改。";
    }
    return null;
}

/** 修改已傳送訊息，並同步模型側上下文。 */
export function updateQaMessageContent(
    sessionId: string,
    msgId: string,
    content: string,
    images?: string[],
    files?: QaTextAttachment[],
): QaMessageEditResult {
    if (isGenerating || isCompacting) return { ok: false, reason: "小坊正在執行或整理上下文，請稍後再修改。" };
    if (!content.trim() && !images?.length && !files?.length) return { ok: false, reason: "訊息內容不能為空。" };
    const filesError = validateQaTextAttachments(files);
    if (filesError) return { ok: false, reason: filesError };

    const session = sessions.find((candidate) => candidate.id === sessionId);
    if (!session) return { ok: false, reason: "會話已不存在。" };
    const messageIndex = session.messages.findIndex((message) => message.id === msgId);
    if (messageIndex < 0) return { ok: false, reason: "訊息已不存在。" };
    const message = session.messages[messageIndex];
    let nextContext = session.context;

    if (nextContext?.length) {
        if (message.role === "user") {
            const turn = userMessageTurnId(session, messageIndex);
            if (!turn || !nextContext.some((entry) => entry.role === "user" && entry.turn === turn)) {
                return { ok: false, reason: "這條舊訊息缺少上下文索引，無法安全修改。" };
            }
            nextContext = nextContext.map((entry) =>
                entry.role === "user" && entry.turn === turn
                    ? { ...entry, content, images: images?.length ? images : undefined, files: files?.length ? files : undefined }
                    : entry,
            );
        } else {
            const assistantIndexes = nextContext
                .map((entry, index) => (entry.role === "assistant" && entry.turn === message.id ? index : -1))
                .filter((index) => index >= 0);
            const lastAssistantIndex = assistantIndexes.at(-1);
            if (lastAssistantIndex == null) return { ok: false, reason: "這條舊訊息缺少上下文索引，無法安全修改。" };
            nextContext = nextContext.map((entry, index) =>
                entry.role === "assistant" && entry.turn === message.id
                    ? { ...entry, content: index === lastAssistantIndex ? content : "" }
                    : entry,
            );
        }
    }

    updateSession(sessionId, (current) => ({
        ...current,
        updatedAt: Date.now(),
        context: nextContext,
        messages: current.messages.map((candidate) =>
            candidate.id === msgId
                ? { ...candidate, content, images: images?.length ? images : undefined, files: files?.length ? files : undefined, segments: undefined }
                : candidate,
        ),
    }));
    return { ok: true };
}

/** 修改使用者訊息並重新生成。只允許截斷沒有工具副作用的純對話。 */
export function editAndResendQaMessage(
    sessionId: string,
    msgId: string,
    content: string,
    images?: string[],
    files?: QaTextAttachment[],
): QaMessageEditResult {
    if (!content.trim() && !images?.length && !files?.length) return { ok: false, reason: "訊息內容不能為空。" };
    const filesError = validateQaTextAttachments(files);
    if (filesError) return { ok: false, reason: filesError };
    const blocked = getQaEditAndResendBlockReason(sessionId, msgId);
    if (blocked) return { ok: false, reason: blocked };

    const session = sessions.find((candidate) => candidate.id === sessionId);
    if (!session || activeSessionId !== sessionId) return { ok: false, reason: "當前會話已經切換，請重新操作。" };
    const messageIndex = session.messages.findIndex((message) => message.id === msgId);
    if (messageIndex < 0) return { ok: false, reason: "訊息已不存在。" };
    const removedTurns = resendTurnIds(session, messageIndex);
    const prefixContext = session.context?.filter((entry) => !entry.turn || !removedTurns.has(entry.turn));

    updateSession(sessionId, (current) => ({
        ...current,
        messages: current.messages.slice(0, messageIndex),
        context: prefixContext,
        updatedAt: Date.now(),
    }));
    void sendQaMessage(content, images, files);
    return { ok: true };
}

function updateSession(sessionId: string, updater: (session: QaSession) => QaSession, options?: { persist?: boolean }) {
    sessions = sessions
        .map((s) => (s.id === sessionId ? updater(s) : s))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    publish(options);
}

export function stopQaGeneration() {
    abortController?.abort();
}

function autoTitle(text: string): string {
    const compact = text.replace(/\s+/g, " ").trim();
    return compact.length > 18 ? `${compact.slice(0, 18)}…` : compact || "新對話";
}

export async function sendQaMessage(
    text: string,
    images?: string[],
    files?: QaTextAttachment[],
    options?: { /** true=不顯示使用者氣泡，只把指令寫入上下文（重試續接等內部續發用） */ silentUser?: boolean },
): Promise<void> {
    const trimmed = text.trim();
    if ((!trimmed && !images?.length && !files?.length) || isGenerating || isCompacting || validateQaTextAttachments(files)) return;

    let session = getActiveSession();
    if (!session) {
        createQaSession();
        session = getActiveSession();
        if (!session) return;
    }
    const sessionId = session.id;

    const nextEntry: QaContextEntry = {
        role: "user",
        content: trimmed || "（使用者發來圖片或附件）",
        images: images?.length ? images : undefined,
        files: files?.length ? files : undefined,
    };
    // 當前內容加上新訊息將觸頂時，先壓縮再開新輪。
    const nextUsage = contextUsageOf(session) + entryChars(nextEntry) / getContextBudget();
    if (nextUsage >= 1) {
        await compactSessionContext(sessionId);
    }

    const userMsg: QaMsg = {
        id: makeId(),
        role: "user",
        content: trimmed,
        images: images?.length ? images : undefined,
        files: files?.length ? files : undefined,
        ts: Date.now(),
    };
    const assistantMsg: QaMsg = { id: makeId(), role: "assistant", content: "", ts: Date.now() };

    updateSession(sessionId, (s) => ({
        ...s,
        title: s.messages.length === 0 ? autoTitle(trimmed || "（圖片/附件）") : s.title,
        updatedAt: Date.now(),
        messages: [...s.messages, ...(options?.silentUser ? [] : [userMsg]), assistantMsg].slice(-MAX_MESSAGES_PER_SESSION),
        context: [...sessionContext(s), { ...nextEntry, turn: assistantMsg.id }],
    }));

    isGenerating = true;
    const controller = new AbortController();
    abortController = controller;
    emit();

    let streamedContent = "";
    let streamedReasoning = "";
    let toolStatuses: QaToolStatus[] = [];
    let segments: QaSegment[] = [];
    let stagedCommit: QaPendingCommit | undefined;
    let lastPaintAt = 0;
    let lastPaintLength = 0;

    const paintAssistant = (patch: Partial<QaMsg>, options?: { persist?: boolean; force?: boolean }) => {
        const now = Date.now();
        if (!options?.force && streamedContent.length - lastPaintLength < 64 && now - lastPaintAt < 150) return;
        lastPaintAt = now;
        lastPaintLength = streamedContent.length;
        updateSession(
            sessionId,
            (s) => ({
                ...s,
                updatedAt: Date.now(),
                messages: s.messages.map((m) => (m.id === assistantMsg.id ? { ...m, ...patch } : m)),
            }),
            { persist: options?.persist !== false },
        );
    };

    const toolLabel = (name: string): string => QA_TOOLS.find((t) => t.name === name)?.name ?? name;

    // 工具行的引數/結果只存 UI 需要的頭部：完整內容只屬於模型上下文，
    // 90k 級的讀取結果整條進渲染與持久層會把低端機拖垮
    const clipForUi = (text: string | undefined): string | undefined => {
        if (text == null) return undefined;
        return text.length > 4000 ? `${text.slice(0, 4000)}\n…（已截斷，完整內容共 ${text.length.toLocaleString()} 字元）` : text;
    };

    try {
        const history = (getActiveSession()?.messages ?? [])
            .filter((m) => m.id !== assistantMsg.id && !m.error)
            .map((m) => ({ role: m.role, content: m.content }));
        const contextForTurn = sessionContext(sessions.find((s) => s.id === sessionId) ?? session);

        const autoCommit = loadQaGithubConfig()?.writeMode === "auto";
        await callQaAgent(history, {
            signal: controller.signal,
            autoCommit,
            context: contextForTurn,
            onContext: (entry) => {
                updateSession(
                    sessionId,
                    (s) => ({ ...s, context: [...sessionContext(s), { ...entry, turn: assistantMsg.id }] }),
                    { persist: false },
                );
            },
            callbacks: {
                onDelta: (delta) => {
                    streamedContent += delta;
                    const last = segments[segments.length - 1];
                    if (last?.kind === "text") {
                        segments = [...segments.slice(0, -1), { kind: "text", text: last.text + delta }];
                    } else {
                        segments = [...segments, { kind: "text", text: delta }];
                    }
                    paintAssistant({ content: streamedContent, reasoning: streamedReasoning, segments }, { persist: false });
                },
                onReasoningDelta: (delta) => {
                    streamedReasoning += delta;
                    paintAssistant({ reasoning: streamedReasoning }, { persist: false });
                },
                onToolStart: (name, args) => {
                    const detail = args && Object.keys(args).length > 0 ? clipForUi(JSON.stringify(args, null, 2)) : undefined;
                    const subtitle = formatQaToolSubtitle(name, args) || undefined;
                    const status: QaToolStatus = { name: toolLabel(name), running: true, detail, subtitle };
                    toolStatuses = [...toolStatuses, status];
                    segments = [...segments, { kind: "tool", tool: status }];
                    paintAssistant({ tools: toolStatuses, segments }, { force: true, persist: false });
                },
                // 引擎靜默續接時給使用者一行可見說明——否則模型突然談"被截斷"顯得沒頭沒腦
                onAutoContinue: (reason) => {
                    const status: QaToolStatus = {
                        name: "自動續寫",
                        running: false,
                        success: true,
                        subtitle: reason === "truncated" ? "輸出到達單次上限被截斷，已自動接力" : "分段未完，自動繼續",
                    };
                    toolStatuses = [...toolStatuses, status];
                    segments = [...segments, { kind: "tool", tool: status }];
                    paintAssistant({ tools: toolStatuses, segments }, { force: true, persist: false });
                },
                onToolDone: (name, success, result) => {
                    let patched = false;
                    const done: QaToolStatus[] = [];
                    toolStatuses = toolStatuses.map((t) =>
                        !patched && t.running && t.name === toolLabel(name)
                            ? ((patched = true), done[0] = { ...t, running: false, success, result: clipForUi(result) }, done[0])
                            : t,
                    );
                    if (done[0]) {
                        let segPatched = false;
                        segments = segments.map((seg) =>
                            !segPatched && seg.kind === "tool" && seg.tool.running && seg.tool.name === toolLabel(name)
                                ? ((segPatched = true), { kind: "tool" as const, tool: done[0] })
                                : seg,
                        );
                    }
                    paintAssistant({ tools: toolStatuses, segments }, { force: true, persist: false });
                },
                onStageCommit: (proposal) => {
                    stagedCommit = { proposal, status: "pending" };
                    paintAssistant({ pendingCommit: stagedCommit }, { force: true, persist: false });
                },
                // 全自動模式：工具內當場提交，保證同一輪裡「建立PR」等後續工具看到已落地的提交
                commitNow: async (proposal) => {
                    const config = loadQaGithubConfig();
                    if (!config) {
                        stagedCommit = { proposal, status: "canceled", error: "倉庫配置已丟失。" };
                        paintAssistant({ pendingCommit: stagedCommit }, { force: true, persist: false });
                        return { ok: false, error: "倉庫配置已丟失。" };
                    }
                    stagedCommit = { proposal, status: "applying" };
                    paintAssistant({ pendingCommit: stagedCommit }, { force: true, persist: false });
                    try {
                        const result = await commitQaFiles(config, proposal, controller.signal);
                        stagedCommit = { proposal, status: "applied", result };
                        paintAssistant({ pendingCommit: stagedCommit }, { force: true, persist: false });
                        return { ok: true, htmlUrl: result.htmlUrl, branch: result.branch, redirectedFromDefault: result.redirectedFromDefault };
                    } catch (error) {
                        const message = formatQaErrorMessage(error);
                        stagedCommit = { proposal, status: "pending", error: message };
                        paintAssistant({ pendingCommit: stagedCommit }, { force: true, persist: false });
                        return { ok: false, error: message };
                    }
                },
                onToolDrafting: (drafting) => {
                    paintAssistant({ toolDrafting: drafting || undefined }, { force: true, persist: false });
                },
                onStreamFallback: (reason) => {
                    paintAssistant(
                        { streamNote: `流式傳輸中斷，已切換為整段獲取——需等完整生成後一次性顯示，請稍候。原因：${reason}` },
                        { force: true, persist: false },
                    );
                },
                onContentCreated: (item) => {
                    updateSession(
                        sessionId,
                        (s) => {
                            const rest = (s.createdContent ?? []).filter(
                                (c) => !(c.type === item.type && c.refId === item.refId),
                            );
                            return { ...s, createdContent: [...rest, item] };
                        },
                        { persist: true },
                    );
                },
            },
        });
        paintAssistant(
            {
                content: streamedContent,
                reasoning: streamedReasoning || undefined,
                tools: toolStatuses.length ? toolStatuses : undefined,
                segments: segments.length ? segments : undefined,
                pendingCommit: stagedCommit,
                toolDrafting: undefined,
            },
            { force: true },
        );
        // 全自動模式下提交已在工具內完成（commitNow）；這裡只兜底處理提交失敗留下的待辦提案
        if (autoCommit && stagedCommit?.status === "pending" && !stagedCommit.error) {
            await applyQaCommit(assistantMsg.id);
        }
        // 本輪結束後觸頂：立即壓縮（進度條回到低位）
        if (contextUsageOf(sessions.find((s) => s.id === sessionId) ?? null) >= 1) {
            await compactSessionContext(sessionId);
        }
    } catch (error) {
        const finalTools = toolStatuses.length ? toolStatuses.map((t) => (t.running ? { ...t, running: false } : t)) : undefined;
        const finalSegments = segments.length
            ? segments.map((seg) => (seg.kind === "tool" && seg.tool.running ? { kind: "tool" as const, tool: { ...seg.tool, running: false } } : seg))
            : undefined;
        if (controller.signal.aborted) {
            // 中斷續接：已執行的工具呼叫/結果已在上下文裡；這裡補齊懸空的原生呼叫結果、
            // 記錄已流出的可見文本，下一輪「繼續」能接上，原生協議也不會因缺 tool 結果報錯
            updateSession(sessionId, (s) => {
                const entries = sessionContext(s);
                const turnEntries = entries.filter((entry) => entry.turn === assistantMsg.id);
                const answered = new Set(turnEntries.filter((entry) => entry.role === "tool" && entry.toolCallId).map((entry) => entry.toolCallId));
                const patches: QaContextEntry[] = [];
                for (const entry of turnEntries) {
                    if (entry.role !== "assistant") continue;
                    for (const call of entry.toolCalls ?? []) {
                        if (call.id && !answered.has(call.id)) {
                            patches.push({ role: "tool", toolCallId: call.id, name: call.name, content: "（使用者中斷，本次呼叫未完成）", turn: assistantMsg.id });
                        }
                    }
                }
                if (streamedContent.trim() || patches.length > 0) {
                    patches.push({
                        role: "assistant",
                        content: `${streamedContent.trim()}\n（本輪被使用者中斷，回覆「繼續」可接著做）`.trim(),
                        turn: assistantMsg.id,
                    });
                }
                return patches.length > 0 ? { ...s, context: [...entries, ...patches] } : s;
            });
            paintAssistant(
                { content: streamedContent, reasoning: streamedReasoning || undefined, tools: finalTools, segments: finalSegments, aborted: true, toolDrafting: undefined },
                { force: true },
            );
        } else {
            // 報錯續接：與中斷同構——已執行的工具結果保留在上下文，補齊懸空原生呼叫，
            // 記錄已流出的文本；「重試」據此從中斷處繼續，而不是整輪作廢重來
            const reason = formatQaErrorMessage(error);
            updateSession(sessionId, (s) => {
                const entries = sessionContext(s);
                const turnEntries = entries.filter((entry) => entry.turn === assistantMsg.id);
                const answered = new Set(turnEntries.filter((entry) => entry.role === "tool" && entry.toolCallId).map((entry) => entry.toolCallId));
                const patches: QaContextEntry[] = [];
                for (const entry of turnEntries) {
                    if (entry.role !== "assistant") continue;
                    for (const call of entry.toolCalls ?? []) {
                        if (call.id && !answered.has(call.id)) {
                            patches.push({ role: "tool", toolCallId: call.id, name: call.name, content: "（本次呼叫因報錯未完成）", turn: assistantMsg.id });
                        }
                    }
                }
                if (streamedContent.trim() || patches.length > 0) {
                    patches.push({
                        role: "assistant",
                        content: `${streamedContent.trim()}\n（本輪執行到一半因報錯中斷：${reason.slice(0, 200)}）`.trim(),
                        turn: assistantMsg.id,
                    });
                }
                return patches.length > 0 ? { ...s, context: [...entries, ...patches] } : s;
            });
            paintAssistant(
                { content: streamedContent, reasoning: streamedReasoning || undefined, tools: finalTools, segments: finalSegments, error: reason, toolDrafting: undefined },
                { force: true },
            );
        }
    } finally {
        isGenerating = false;
        if (abortController === controller) abortController = null;
        emit();
    }
}

/** 重試 = 續接：保留本輪已產出的文字與工具結果（已在上下文裡），從中斷處繼續，
 *  而不是把半途成果整輪作廢重來。失敗訊息本身保留（去掉報錯態），下方接續新回覆。 */
export async function retryQaMessage(assistantMsgId: string): Promise<void> {
    const session = getActiveSession();
    if (!session || isGenerating) return;
    const failed = session.messages.find((m) => m.id === assistantMsgId);
    if (!failed) return;
    const hadProgress = Boolean(failed.content.trim() || failed.tools?.length);
    // 失敗訊息轉為普通曆史：撤下報錯條與重試按鈕；若毫無產出則直接移除避免留空殼
    updateSession(session.id, (s) => ({
        ...s,
        messages: hadProgress
            ? s.messages.map((m) => (m.id === assistantMsgId ? { ...m, error: undefined } : m))
            : s.messages.filter((m) => m.id !== assistantMsgId),
    }));
    await sendQaMessage(
        "上一輪執行中途失敗。請從中斷的地方繼續完成剩餘部分，已經完成的操作和說過的內容不要重複。",
        undefined,
        undefined,
        { silentUser: true },
    );
}

// ── 提交提案的確認 / 套用 / 撤銷 ────────────────────

function patchPendingCommit(sessionId: string, msgId: string, patch: Partial<QaPendingCommit>) {
    updateSession(sessionId, (s) => ({
        ...s,
        messages: s.messages.map((m) =>
            m.id === msgId && m.pendingCommit ? { ...m, pendingCommit: { ...m.pendingCommit, ...patch } } : m,
        ),
    }));
}

function findMsgWithPending(msgId: string): { sessionId: string; pending: QaPendingCommit } | null {
    for (const session of sessions) {
        const msg = session.messages.find((m) => m.id === msgId);
        if (msg?.pendingCommit) return { sessionId: session.id, pending: msg.pendingCommit };
    }
    return null;
}

/** 使用者按「套用」：真正提交提案到 GitHub。 */
export async function applyQaCommit(msgId: string): Promise<void> {
    const found = findMsgWithPending(msgId);
    if (!found || found.pending.status !== "pending") return;
    const config = loadQaGithubConfig();
    if (!config) {
        patchPendingCommit(found.sessionId, msgId, { status: "canceled", error: "倉庫配置已丟失。" });
        return;
    }
    patchPendingCommit(found.sessionId, msgId, { status: "applying" });
    try {
        const result = await commitQaFiles(config, found.pending.proposal);
        patchPendingCommit(found.sessionId, msgId, { status: "applied", result });
    } catch (error) {
        patchPendingCommit(found.sessionId, msgId, { status: "pending", error: formatQaErrorMessage(error) });
    }
}

/** 使用者點「取消」：丟棄提案，不提交。 */
export function cancelQaCommit(msgId: string): void {
    const found = findMsgWithPending(msgId);
    if (!found || found.pending.status !== "pending") return;
    patchPendingCommit(found.sessionId, msgId, { status: "canceled" });
}

/** 使用者點「撤銷」：回退已套用的提交。 */
export async function revertQaAppliedCommit(msgId: string): Promise<void> {
    const found = findMsgWithPending(msgId);
    if (!found || found.pending.status !== "applied" || !found.pending.result) return;
    const config = loadQaGithubConfig();
    if (!config) return;
    patchPendingCommit(found.sessionId, msgId, { status: "reverting" });
    try {
        await revertQaCommit(config, found.pending.result);
        patchPendingCommit(found.sessionId, msgId, { status: "reverted" });
    } catch (error) {
        patchPendingCommit(found.sessionId, msgId, { status: "applied", error: formatQaErrorMessage(error) });
    }
}
