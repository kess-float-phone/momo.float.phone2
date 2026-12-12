import type {
    CompositeToolConfig,
    CompositeToolPackageConfig,
    CompositeToolStep,
    InternalCapabilityConfig,
    RestToolConfig,
    RestToolPackageConfig,
    McpServerConfig,
} from "./settings-types";
import {
    loadCompositeTools,
    loadCompositeToolPackages,
    loadRestTools,
    loadRestToolPackages,
    loadMcpServers,
    saveCompositeTools,
    saveCompositeToolPackages,
    saveMcpServers,
    saveRestTools,
    saveRestToolPackages,
    expandToolNameMacros,
    toolNameMatches,
} from "./tool-storage";
import { executeCustomAppToolCall } from "./custom-app-tool-runtime";
import { characterWorkspace, agentComputerRequest, isAgentComputerConfigured } from "./agent-computer";
import { AGENT_COMPUTER_CAPABILITY_ID, CALENDAR_MANAGEMENT_CAPABILITY_ID, LOCAL_DATA_LIBRARY_CAPABILITY_ID, MEMORY_WRITE_CAPABILITY_ID, MUSIC_CONTROL_CAPABILITY_ID, NOTE_WALL_CAPABILITY_ID, REALITY_BRIDGE_CAPABILITY_ID, SEND_FILE_CAPABILITY_ID, TIMED_WAKE_CAPABILITY_ID, TOOLBOX_MANAGEMENT_CAPABILITY_ID, getInternalCapability } from "./internal-capability-storage";
import { bridgeConnection, loadBridgeDataItems, loadBridgeShortcutActions, readAllBridgeStateSnapshots, readBridgeStateSnapshot } from "./reality-bridge/storage";
import { createShortcutCommand, deliverShortcutCommand, waitForShortcutCommand } from "./shortcut-command-client";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";
import { loadCharacters } from "./character-storage";
import {
    deleteCalendarScheduleItem,
    loadCalendarWeekPlan,
    loadOwnerCalendarPlans,
    upsertCalendarScheduleItem,
} from "./calendar-storage";
import type { CalendarOwnerType, CalendarScheduleItem } from "./calendar-types";
import {
    formatIsoDate,
    getWeekDates,
    getWeekStartIso,
    getWeekdayLabel,
    isCalendarTimeRangeAllowed,
    normalizeTime,
    parseIsoDate,
    sanitizeScheduleEmoji,
    sortScheduleItems,
} from "./calendar-utils";
import type { NoteWallBoard, NoteWallComment, NoteWallNote, NoteWallSize } from "./notewall-types";
import { findNoteWallPlacement, normalizeNoteWallSize } from "./notewall-utils";
import { recordNoteWallCommentEvent, recordNoteWallNoteEvent } from "./notewall-memory";
import { getMusicControlBridge } from "./music-control-bridge";
import { loadAllTracks, type MusicTrack } from "./music-storage";
import {
    checkLoginStatus,
    getNeteaseLyrics,
    getNeteaseSongDetail,
    getPlaylistTracks,
    getUserPlaylists,
    getUserRecord,
    isNeteaseConfigured,
    loadMusicApiConfig,
    unifiedSearch,
    type NeteaseSearchResult,
} from "./music-service";
import {
    inspectLocalDataFields,
    listLocalDataDirectory,
    readLocalDataFile,
    readLocalDataRecord,
    searchLocalDataRecords,
} from "./local-data-fs";
import { makeTimedWakeId, saveTimedWakeSchedule } from "./timed-wake-storage";
import { resolveUserIdentity } from "./settings-storage";
import { attachAbortSignal, isAbortError, throwIfAborted } from "./abort-utils";
import {
    deleteShortcutCommandMediaUrl,
    registerShortcutCommandMediaCleanup,
} from "./shortcut-command-media-client";

// ── Types ─────────────────────────────────────

export type MemoryWriteRequest = {
    capabilityId: typeof MEMORY_WRITE_CAPABILITY_ID;
    sessionId: string;
    characterId: string;
    content: string;
    importance: number;
    reason?: string;
};

export type ToolExecutionContext = {
    appId?: string;
    sessionId?: string;
    characterId?: string;
    sourceEngine?: "chat" | "group_chat" | "custom_app";
    signal?: AbortSignal;
    onShortcutCommandCreated?: (command: {
        id: string;
        actionName: string;
        resultMode: "none" | "text" | "image";
        expiresAt: string;
    }) => Promise<boolean>;
};

function isSupportedChatToolContext(
    context?: ToolExecutionContext,
): context is ToolExecutionContext & { characterId: string } {
    return Boolean(
        context?.characterId
        && (
            (context.appId === "chat" && context.sourceEngine === "chat")
            || (context.appId === "group_chat" && context.sourceEngine === "group_chat")
        ),
    );
}

export type MediaAttachment = {
    type: "audio" | "image" | "video" | "file";
    url: string;
    title?: string;
};

export type ToolResult = {
    name: string;
    success: boolean;
    data?: string;
    error?: string;
    actorName?: string;
    actorCharacterId?: string;
    continueConversation?: boolean;
    persistToHistory?: boolean;
    userNotice?: string;
    pendingApproval?: boolean;
    pendingRequest?: MemoryWriteRequest;
    mediaAttachments?: MediaAttachment[];
};

import { extractBase64Blocks, storeMediaBase64, storeMediaBlob, detectMediaType, MEDIA_STORE_PROTOCOL } from "./media-cache-storage";

const MAX_RESULT_LENGTH = 2000;
const PROXY_URL = "/api/tool-proxy";

const MIN_B64_MEDIA_LENGTH = 500;

async function replaceBase64WithRefs(text: string, signal?: AbortSignal): Promise<{ text: string; attachments: MediaAttachment[] }> {
    throwIfAborted(signal);
    const blocks = extractBase64Blocks(text);
    if (blocks.length === 0) return { text, attachments: [] };

    const attachments: MediaAttachment[] = [];
    let result = text;
    let offset = 0;

    for (const block of blocks) {
        throwIfAborted(signal);
        if (block.b64.length < MIN_B64_MEDIA_LENGTH) continue;
        try {
            const { ref, category, mime } = await storeMediaBase64(block.b64, block.declaredMime);
            throwIfAborted(signal);
            const placeholder = `${ref} (${mime})`;
            const adjustedStart = block.start + offset;
            result = result.slice(0, adjustedStart) + placeholder + result.slice(adjustedStart + block.fullMatch.length);
            offset += placeholder.length - block.fullMatch.length;
            attachments.push({ type: category, url: ref });
        } catch { /* ignore invalid embedded media */ }
    }

    return { text: result, attachments };
}

// ── Proxy fetch (bypasses CORS) ───────────────

// Combine a caller's abort signal with an internal one (e.g. a per-request timeout)
// so the fetch aborts when either fires.
function combineAbortSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
    if (!a) return b;
    if (!b) return a;
    const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
    if (typeof anyFn === "function") return anyFn([a, b]);
    const controller = new AbortController();
    if (a.aborted || b.aborted) {
        controller.abort();
    } else {
        const onAbort = () => controller.abort();
        a.addEventListener("abort", onAbort, { once: true });
        b.addEventListener("abort", onAbort, { once: true });
    }
    return controller.signal;
}

async function proxyFetch(
    url: string,
    options: { method?: string; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    throwIfAborted(options.signal);

    // Optional per-request timeout: abort the client→proxy fetch early so a hanging
    // upstream (slow/unreachable .well-known probe) can't block the whole flow.
    let signal = options.signal;
    let timeoutController: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
        timeoutController = new AbortController();
        timeoutId = setTimeout(() => timeoutController!.abort(), options.timeoutMs);
        signal = combineAbortSignals(options.signal, timeoutController.signal);
    }

    try {
        // 社群請求可改走使用者自備代理（避開 Vercel 機房 IP 被 IG 429）：
        // 工具箱登入表單填的備用代理網址存在 localStorage。
        let endpoints = [PROXY_URL];
        try {
            const list = (localStorage.getItem("float_social_proxy_urls") || localStorage.getItem("float_social_proxy_url") || "")
                .split(/[\n,;\s]+/).map(v => v.trim()).filter(v => /^https:\/\//.test(v));
            if (list.length && /(instagram\.com|threads\.(com|net))/.test(url)) endpoints = [...list, PROXY_URL];
        } catch { /* ignore */ }
        // 只讀請求（GET）遇到 429/連不上自動換下一個代理；寫入請求不重試，避免重複留言/按讚。
        const isRead = (options.method || "POST").toUpperCase() === "GET";
        let res: Response | null = null;
        for (let i = 0; i < endpoints.length; i++) {
        try {
        res = await fetch(endpoints[i], {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
                url,
                method: options.method || "POST",
                headers: options.headers || {},
                body: options.body,
            }),
        });

        if (isRead && res.status === 429 && i < endpoints.length - 1) continue;
        break;
        } catch (err) {
            if (!isRead || i >= endpoints.length - 1) throw err;
        }
        }
        const text = await res!.text();
        throwIfAborted(options.signal);

        // Extract forwarded headers
        const headers: Record<string, string> = {};
        const sessionId = res!.headers.get("mcp-session-id");
        if (sessionId) headers["mcp-session-id"] = sessionId;
        const wwwAuth = res!.headers.get("www-authenticate");
        if (wwwAuth) headers["www-authenticate"] = wwwAuth;

        return { status: res!.status, text, headers };
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

// 直連模式：瀏覽器直接請求 MCP（本機/區域網地址服務端代理天然不可達且被 SSRF 防線攔截）。
// 需要 MCP 伺服器允許 CORS；僅支援 Streamable HTTP（POST）。
async function directMcpFetch(
    url: string,
    options: { headers?: Record<string, string>; body?: unknown; signal?: AbortSignal },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    throwIfAborted(options.signal);
    let res: Response;
    try {
        res = await fetch(url, {
            method: "POST",
            headers: options.headers,
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
            signal: options.signal,
        });
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        throw new Error("直連請求失敗：無法連線 MCP 伺服器，或被瀏覽器 CORS 攔截。"
            + "請確認伺服器已啟動、地址埠正確，且允許了跨域（Access-Control-Allow-Origin）。");
    }
    const text = await res.text();
    const headers: Record<string, string> = {};
    const sessionId = res.headers.get("mcp-session-id");
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const wwwAuth = res.headers.get("www-authenticate");
    if (wwwAuth) headers["www-authenticate"] = wwwAuth;
    return { status: res.status, text, headers };
}

function truncate(text: string): string {
    if (text.length > MAX_RESULT_LENGTH) return text.slice(0, MAX_RESULT_LENGTH);
    return text;
}

// ── Parse tool calls from LLM output ──────────

export type ToolFetch = { actor?: string; name: string };

/**
 * Parse ["角色名"獲取指令:動作類別名] or [獲取指令:動作類別名] tags.
 * Backward compatible with the old 獲取工具 wording.
 * Does NOT strip tags from text (raw text preserved in history).
 */
export function parseToolFetches(text: string): ToolFetch[] {
    const results: ToolFetch[] = [];
    const pattern = /\[[""\u201C]?([^""\u201D\]]*?)[""\u201D]?\s*(?:獲取指令|獲取工具|获取指令|获取工具)[:：]\s*([^\]]+?)\s*\]/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        results.push({ actor: match[1]?.trim() || undefined, name: match[2].trim() });
    }
    return results;
}

export type ToolCall = {
    name: string;
    args: Record<string, unknown>;
    actor?: string;
};

type ParsedToolCallSpan = {
    start: number;
    end: number;
    actor?: string;
    name: string;
    argsRaw: string;
};

function cleanToolActor(raw: string): string | undefined {
    const actor = raw.trim().replace(/^["“]+|["”]+$/g, "").trim();
    return actor || undefined;
}

function parseToolArgsJson(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    const parseObject = (text: string): Record<string, unknown> | null => {
        try {
            const parsed = JSON.parse(text) as unknown;
            if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
                return parsed as Record<string, unknown>;
            }
        } catch { /* try fallback below */ }
        return null;
    };
    return parseObject(trimmed) || parseObject(trimmed.replace(/'/g, '"'));
}

function parseToolCallAt(text: string, start: number): ParsedToolCallSpan | null {
    if (text[start] !== "[") return null;

    let opener = -1;
    for (let i = start + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === "\n" || ch === "]") return null;
        if (ch === "(" || ch === "（") {
            opener = i;
            break;
        }
    }
    if (opener < 0) return null;

    const header = text.slice(start + 1, opener).trim();
    const actionMatch = /^(.*?)\s*(?:執行動作|工具呼叫|执行动作|工具调用)\s*[:：]\s*(.+)$/.exec(header);
    if (!actionMatch) return null;

    const actor = cleanToolActor(actionMatch[1] || "");
    const name = actionMatch[2].trim();
    if (!name) return null;

    let depth = 1;
    let quote: '"' | "'" | null = null;
    let escaped = false;
    for (let i = opener + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (escaped) {
                escaped = false;
            } else if (ch === "\\") {
                escaped = true;
            } else if (ch === quote) {
                quote = null;
            }
            continue;
        }

        if (ch === "\"" || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === "]" && depth === 1) {
            const argsRaw = text.slice(opener + 1, i);
            if (parseToolArgsJson(argsRaw)) {
                return {
                    start,
                    end: i + 1,
                    actor,
                    name,
                    argsRaw,
                };
            }
            continue;
        }
        if (ch === "(" || ch === "（") {
            depth += 1;
            continue;
        }
        if (ch !== ")" && ch !== "）") continue;

        depth -= 1;
        if (depth !== 0) continue;

        let closeBracket = i + 1;
        while (closeBracket < text.length && /\s/.test(text[closeBracket])) closeBracket += 1;
        if (text[closeBracket] !== "]") return null;

        return {
            start,
            end: closeBracket + 1,
            actor,
            name,
            argsRaw: text.slice(opener + 1, i),
        };
    }

    return null;
}

export function findToolCallEnd(text: string, start: number): number | null {
    return parseToolCallAt(text, start)?.end ?? null;
}

export function parseToolCalls(text: string): { cleanText: string; toolCalls: ToolCall[] } {
    const toolCalls: ToolCall[] = [];
    const spans: ParsedToolCallSpan[] = [];

    let pos = 0;
    while (pos < text.length) {
        const start = text.indexOf("[", pos);
        if (start < 0) break;
        const span = parseToolCallAt(text, start);
        if (!span) {
            pos = start + 1;
            continue;
        }
        const args = parseToolArgsJson(span.argsRaw) || {};
        toolCalls.push({ name: span.name, args, actor: span.actor });
        spans.push(span);
        pos = span.end;
    }

    let cleanText = "";
    let cursor = 0;
    for (const span of spans) {
        cleanText += text.slice(cursor, span.start);
        cursor = span.end;
    }
    cleanText += text.slice(cursor);
    cleanText = cleanText.replace(/\n{3,}/g, "\n\n").trim();
    return { cleanText, toolCalls };
}

// ── Execute tool calls (unified entry) ────────

export async function executeToolCalls(toolCalls: ToolCall[], context?: ToolExecutionContext): Promise<ToolResult[]> {
    throwIfAborted(context?.signal);
    return Promise.all(toolCalls.map(call => executeSingleToolCall(call, context, { depth: 0 })));
}

type ToolExecutionHint = {
    depth: number;
    toolType?: CompositeToolStep["toolType"];
    toolId?: string;
    serverId?: string;
};

const MAX_COMPOSITE_DEPTH = 2;

function buildToolNameMacroContext(context?: ToolExecutionContext) {
    const characterName = context?.characterId
        ? loadCharacters().find(character => character.id === context.characterId)?.name
        : undefined;
    const userName =
        resolveUserIdentity(context?.characterId, context?.appId)?.name
        || resolveUserIdentity(undefined, context?.appId)?.name
        || "使用者";
    return { characterName, userName };
}

async function executeSingleToolCall(
    call: ToolCall,
    context: ToolExecutionContext | undefined,
    hint: ToolExecutionHint,
): Promise<ToolResult> {
    throwIfAborted(context?.signal);
    const preferredType = hint.toolType && hint.toolType !== "auto" && hint.toolType !== "script" ? hint.toolType : undefined;
    const restTools = loadRestTools();
    const restPackages = loadRestToolPackages();
    const restPackageIds = new Set(restPackages.map(pkg => pkg.id));
    const enabledRestPackageIds = new Set(restPackages.filter(pkg => pkg.enabled).map(pkg => pkg.id));
    const compositeTools = loadCompositeTools();
    const compositePackages = loadCompositeToolPackages();
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));
    const enabledCompositePackageIds = new Set(compositePackages.filter(pkg => pkg.enabled).map(pkg => pkg.id));
    const mcpServers = loadMcpServers();
    const nameMacroContext = buildToolNameMacroContext(context);

    const tryInternal = async () => {
        const internalResult = await executeInternalTool(call, context);
        return internalResult ? normalizeInternalToolResult(internalResult) : null;
    };

    const tryRest = () => {
        const restTool = restTools.find(t => (
            t.enabled
            && (!hint.toolId || t.id === hint.toolId)
            && toolNameMatches(t.name, call.name, nameMacroContext)
            && (!t.packageId || !restPackageIds.has(t.packageId) || enabledRestPackageIds.has(t.packageId))
        ));
        if (restTool) return executeRestTool(restTool, call.args, context?.signal);
        return null;
    };

    const tryMcp = () => {
        for (const server of mcpServers) {
            if (!server.enabled || !server.discoveredTools) continue;
            if (hint.serverId && server.id !== hint.serverId) continue;
            if (server.discoveredTools.find(t => t.name === call.name)) {
                return executeMcpTool(server, call.name, call.args, context?.signal);
            }
        }
        return null;
    };

    const tryComposite = () => {
        const compositeTool = compositeTools.find(t => (
            t.enabled
            && (!hint.toolId || t.id === hint.toolId)
            && toolNameMatches(t.name, call.name, nameMacroContext)
            && (!t.packageId || !compositePackageIds.has(t.packageId) || enabledCompositePackageIds.has(t.packageId))
        ));
        if (compositeTool) return executeCompositeTool(compositeTool, call.args, context, hint.depth);
        return null;
    };
    const tryCustomApp = () => executeCustomAppToolCall(call, context, nameMacroContext);

    if (preferredType === "internal") {
        const result = await tryInternal();
        return result || { name: call.name, success: false, error: "動作未找到" };
    }
    if (preferredType === "rest") return tryRest() || { name: call.name, success: false, error: "動作未找到" };
    if (preferredType === "mcp") return tryMcp() || { name: call.name, success: false, error: "動作未找到" };
    if (preferredType === "composite") return tryComposite() || { name: call.name, success: false, error: "動作未找到" };

    const internalResult = await tryInternal();
    throwIfAborted(context?.signal);
    if (internalResult) return internalResult;

    const restResult = tryRest();
    if (restResult) return restResult;

    const compositeResult = tryComposite();
    if (compositeResult) return compositeResult;

    const mcpResult = tryMcp();
    if (mcpResult) return mcpResult;

    const customAppResult = await tryCustomApp();
    throwIfAborted(context?.signal);
    if (customAppResult) return customAppResult;

    return { name: call.name, success: false, error: "動作未找到" };
}

type CompositeStepResult = {
    name: string;
    success: boolean;
    data?: string;
    json?: unknown;
    error?: string;
    userNotice?: string;
};

function tryParseCompositeJson(text: string | undefined): unknown {
    if (!text?.trim()) return undefined;
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

function resolveCompositePath(path: string, scope: Record<string, unknown>): unknown {
    const parts = path.split(".").map(part => part.trim()).filter(Boolean);
    let current: unknown = scope;
    for (const part of parts) {
        if (current && typeof current === "object" && part in current) {
            current = (current as Record<string, unknown>)[part];
        } else {
            return "";
        }
    }
    return current ?? "";
}

function renderCompositeString(value: string, scope: Record<string, unknown>): unknown {
    const whole = value.match(/^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/);
    if (whole) return resolveCompositePath(whole[1], scope);
    return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, path: string) => {
        const resolved = resolveCompositePath(path, scope);
        if (resolved === undefined || resolved === null) return "";
        if (typeof resolved === "string") return resolved;
        try {
            return JSON.stringify(resolved);
        } catch {
            return String(resolved);
        }
    });
}

function renderCompositeValue(value: unknown, scope: Record<string, unknown>): unknown {
    if (typeof value === "string") return renderCompositeString(value, scope);
    if (Array.isArray(value)) return value.map(item => renderCompositeValue(item, scope));
    if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            result[key] = renderCompositeValue(child, scope);
        }
        return result;
    }
    return value;
}

function renderCompositeArgs(template: string | undefined, scope: Record<string, unknown>): Record<string, unknown> {
    if (!template?.trim()) return {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(template);
    } catch {
        throw new Error("組合步驟 argsTemplate 必須是合法 JSON");
    }
    const rendered = renderCompositeValue(parsed, scope);
    if (!rendered || typeof rendered !== "object" || Array.isArray(rendered)) {
        throw new Error("組合步驟 argsTemplate 渲染後必須是物件");
    }
    return rendered as Record<string, unknown>;
}

function formatCompositeDefaultOutput(stepResults: CompositeStepResult[]): string {
    return stepResults.map((result, index) => {
        const body = result.success ? (result.data || result.userNotice || "執行成功") : (result.error || result.userNotice || "執行失敗");
        return `步驟 ${index + 1}「${result.name}」${result.success ? "成功" : "失敗"}：${body}`;
    }).join("\n\n");
}

function stringifyCompositeScriptReturn(value: unknown): string {
    if (value === undefined) return "";
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

async function executeCompositeScriptStep(
    tool: CompositeToolConfig,
    step: CompositeToolStep,
    stepArgs: Record<string, unknown>,
    scope: Record<string, unknown>,
): Promise<ToolResult> {
    const script = step.script?.trim();
    if (!script) {
        return { name: step.name || step.saveAs || "指令碼步驟", success: false, error: "script 不能為空" };
    }

    try {
        const AsyncFunction = Object.getPrototypeOf(async function () { /* noop */ }).constructor as {
            new (...args: string[]): (...values: unknown[]) => Promise<unknown>;
        };
        const runner = new AsyncFunction("input", "steps", "last", "args", "context", script);
        const value = await runner(
            scope.input,
            scope.steps,
            scope.last,
            stepArgs,
            {
                toolId: tool.id,
                toolName: tool.name,
                stepId: step.id,
                stepName: step.name || step.saveAs || "指令碼步驟",
                saveAs: step.saveAs,
            },
        );
        return {
            name: step.name || step.saveAs || "指令碼步驟",
            success: true,
            data: truncate(stringifyCompositeScriptReturn(value)),
        };
    } catch (err) {
        const error = err instanceof Error ? (err.stack || err.message) : String(err);
        return {
            name: step.name || step.saveAs || "指令碼步驟",
            success: false,
            error,
        };
    }
}

async function executeCompositeTool(
    tool: CompositeToolConfig,
    args: Record<string, unknown>,
    context: ToolExecutionContext | undefined,
    depth: number,
): Promise<ToolResult> {
    throwIfAborted(context?.signal);
    const toolDisplayName = expandToolNameMacros(tool.name, buildToolNameMacroContext(context));
    if (depth >= MAX_COMPOSITE_DEPTH) {
        return { name: toolDisplayName, success: false, error: "組合工具巢狀層級過深" };
    }
    if (!Array.isArray(tool.steps) || tool.steps.length === 0) {
        return { name: toolDisplayName, success: false, error: "組合工具沒有配置步驟" };
    }

    const steps: Record<string, CompositeStepResult> = {};
    const stepResults: CompositeStepResult[] = [];
    const mediaAttachments: MediaAttachment[] = [];
    let last: CompositeStepResult = { name: "", success: true, data: "" };

    try {
        for (let index = 0; index < tool.steps.length; index += 1) {
            throwIfAborted(context?.signal);
            const step = tool.steps[index];
            const scope = { input: args, last, steps };
            const stepArgs = renderCompositeArgs(step.argsTemplate, scope);
            let result: ToolResult;
            if (step.toolType === "script") {
                result = await executeCompositeScriptStep(tool, step, stepArgs, scope);
            } else {
                if (!step.toolName?.trim()) throw new Error(`步驟 ${index + 1} 缺少 toolName`);
                result = await executeSingleToolCall(
                    { name: step.toolName.trim(), args: stepArgs },
                    context,
                    {
                        depth: depth + 1,
                        toolType: step.toolType,
                        toolId: step.toolId,
                        serverId: step.serverId,
                    },
                );
            }
            throwIfAborted(context?.signal);
            const stored: CompositeStepResult = {
                name: result.name,
                success: result.success,
                data: result.data,
                json: tryParseCompositeJson(result.data),
                error: result.error,
                userNotice: result.userNotice,
            };
            const key = step.saveAs?.trim() || step.id || `step${index + 1}`;
            steps[key] = stored;
            last = stored;
            stepResults.push(stored);
            mediaAttachments.push(...(result.mediaAttachments || []));
            if (!result.success) {
                return {
                    name: toolDisplayName,
                    success: false,
                    error: `步驟 ${index + 1}「${step.toolType === "script" ? (step.name || step.saveAs || "指令碼步驟") : step.toolName}」失敗：${result.error || result.userNotice || "未知錯誤"}`,
                    mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
                };
            }
        }

        const scope = { input: args, last, steps };
        const renderedOutput = tool.outputTemplate?.trim()
            ? renderCompositeString(tool.outputTemplate, scope)
            : formatCompositeDefaultOutput(stepResults);
        const output = typeof renderedOutput === "string"
            ? renderedOutput
            : JSON.stringify(renderedOutput, null, 2);
        return {
            name: toolDisplayName,
            success: true,
            data: truncate(output),
            userNotice: `${toolDisplayName}完成`,
            mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
        };
    } catch (err) {
        if (isAbortError(err)) throw err;
        return {
            name: toolDisplayName,
            success: false,
            error: err instanceof Error ? err.message : String(err),
            mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
        };
    }
}

function normalizeInternalToolResult(result: ToolResult): ToolResult {
    return {
        ...result,
        continueConversation: true,
        persistToHistory: true,
    };
}

async function executeInternalTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult | null> {
    if (isNoteWallToolName(call.name)) return executeNoteWallTool(call, context);
    if (isMusicControlToolName(call.name)) return executeMusicControlTool(call, context);
    if (isCalendarToolName(call.name)) return executeCalendarTool(call, context);
    if (isLocalDataToolName(call.name)) return executeLocalDataTool(call);
    if (isToolboxManagementToolName(call.name)) return executeToolboxManagementTool(call);
    if (call.name === "傳送檔案") return executeSendFileTool(call);
    if (call.name === "角色電腦") return executeAgentComputerTool(call, context);
    if (isRealityBridgeToolName(call.name)) return executeRealityBridgeTool(call, context);
    if (call.name === "稍後主動聯絡" || call.name === "設定定時醒來") return executeTimedWakeTool(call, context);

    if (call.name !== "寫入記憶") return null;

    const capability = getInternalCapability(MEMORY_WRITE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "寫入記憶能力未啟用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "寫入記憶能力未啟用",
        };
    }

    return executeMemoryWriteTool(call.args, capability, context);
}

function isRealityBridgeToolName(name: string): boolean {
    return name === "檢視全部手機資料"
        || loadBridgeShortcutActions().some(item => item.enabled && item.name === name)
        || loadBridgeDataItems().some(item => item.name === name);
}

function formatSnapshotAge(iso?: string): string {
    if (!iso) return "";
    const ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return "";
    const min = Math.round(ms / 60_000);
    const label = min < 1 ? "剛剛"
        : min < 60 ? `${min} 分鐘前`
        : min < 1440 ? `${Math.round(min / 60)} 小時前`
        : `${Math.round(min / 1440)} 天前`;
    return `（更新於${label}）`;
}

function shortcutResultText(value: unknown): string {
    if (typeof value === "string") return value.trim();
    if (value && typeof value === "object" && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        const text = record.text ?? record.message ?? record.value;
        if (typeof text === "string" && text.trim()) return text.trim();
    }
    try {
        return JSON.stringify(value ?? {});
    } catch {
        return String(value ?? "");
    }
}

async function shortcutResultMedia(
    value: unknown,
    commandId: string,
    retainRemote = false,
): Promise<MediaAttachment[] | undefined> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const rawUrl = record.mediaUrl ?? record.imageUrl ?? record.url;
    const url = typeof rawUrl === "string" ? rawUrl.trim() : "";
    if (!/^https?:\/\//i.test(url)) return undefined;
    const rawType = String(record.mediaType ?? record.type ?? "image").toLowerCase();
    const type: MediaAttachment["type"] = rawType === "audio" || rawType === "video" || rawType === "file" ? rawType : "image";
    const managedImage = type === "image" && typeof record.storagePath === "string" && record.storagePath.length > 0;
    let attachmentUrl = url;
    try {
        if (managedImage) {
            const response = await fetch(url, { cache: "no-store" });
            if (response.ok) {
                const blob = await response.blob();
                const mime = response.headers.get("content-type") || blob.type || "image/jpeg";
                if (!mime.toLowerCase().startsWith("image/") || blob.size === 0) {
                    throw new Error("圖片響應內容無效。");
                }
                attachmentUrl = await storeMediaBlob(blob, mime, type);
                if (retainRemote) registerShortcutCommandMediaCleanup(commandId, url);
                else deleteShortcutCommandMediaUrl(url);
            } else {
                throw new Error(`圖片下載返回 ${response.status}。`);
            }
        }
    } catch (error) {
        if (managedImage) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(`快捷指令圖片讀取失敗：${detail}`);
        }
    }
    return [{ type, url: attachmentUrl, title: typeof record.title === "string" ? record.title.slice(0, 120) : undefined }];
}

async function executeRealityBridgeTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(REALITY_BRIDGE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "「現實橋」能力未啟用（工具箱 → 內建能力）" };
    }

    const shortcutAction = loadBridgeShortcutActions().find(item => item.enabled && item.name === call.name);
    if (shortcutAction) {
        try {
            const created = await createShortcutCommand(
                shortcutAction,
                call.args || {},
                context?.signal,
                { deferDelivery: shortcutAction.resultMode !== "none" && Boolean(context?.onShortcutCommandCreated) },
            );
            if (shortcutAction.resultMode === "none") {
                if (!created.delivered) {
                    return {
                        name: call.name,
                        success: false,
                        error: shortcutAction.deliveryMode === "email"
                            ? "快捷動作郵件未能送達。"
                            : "當前賬號沒有可用的 Web Push 訂閱，無法啟動 iPhone 快捷指令。",
                        userNotice: "快捷動作未送達 iPhone",
                    };
                }
                return {
                    name: call.name,
                    success: true,
                    data: shortcutAction.deliveryMode === "email"
                        ? `已傳送“${shortcutAction.shortcutName}”自動化觸發郵件（命令 ${created.command.id}）。`
                        : `已向 iPhone 傳送“${shortcutAction.shortcutName}”執行通知，等待使用者點選執行（命令 ${created.command.id}）。`,
                    userNotice: shortcutAction.deliveryMode === "email"
                        ? `已傳送「${shortcutAction.name}」觸發郵件`
                        : `已傳送「${shortcutAction.name}」到 iPhone`,
                };
            }

            let continuationArmed = false;
            try {
                continuationArmed = await context?.onShortcutCommandCreated?.({
                    id: created.command.id,
                    actionName: shortcutAction.name,
                    resultMode: shortcutAction.resultMode,
                    expiresAt: created.command.expiresAt,
                }) ?? false;
            } catch (err) {
                console.warn("[RealityBridge] shortcut continuation arm failed:", err);
            }

            const delivery = created.deferred
                ? await deliverShortcutCommand(created.command.id, context?.signal)
                : created;
            if (!delivery.delivered) {
                return {
                    name: call.name,
                    success: false,
                    error: shortcutAction.deliveryMode === "email"
                        ? "快捷動作郵件未能送達。"
                        : "當前賬號沒有可用的 Web Push 訂閱，無法啟動 iPhone 快捷指令。",
                    userNotice: "快捷動作未送達 iPhone",
                };
            }

            const completed = await waitForShortcutCommand(created.command.id, created.command.expiresAt, context?.signal);
            if (completed.status !== "succeeded") {
                const reason = completed.error || (completed.status === "expired" ? "等待手機執行超時" : `命令狀態：${completed.status}`);
                return { name: call.name, success: false, error: reason, userNotice: `「${shortcutAction.name}」未完成` };
            }
            const text = shortcutResultText(completed.result) || "快捷指令已執行成功。";
            return {
                name: call.name,
                success: true,
                data: text.slice(0, 2000),
                mediaAttachments: await shortcutResultMedia(completed.result, completed.id, continuationArmed),
                userNotice: `「${shortcutAction.name}」已完成`,
            };
        } catch (err) {
            if (isAbortError(err)) throw err;
            return { name: call.name, success: false, error: err instanceof Error ? err.message : String(err) };
        }
    }

    const { config, ready } = bridgeConnection();
    if (!ready) {
        return { name: call.name, success: false, error: "現實橋未連線（需要先在資料管理裡配置雲端備份的 Supabase）" };
    }

    if (call.name === "檢視全部手機資料") {
        try {
            const snapshots = await readAllBridgeStateSnapshots(config);
            if (snapshots.length === 0) {
                return { name: call.name, success: true, data: "手機還沒有上傳過任何狀態快照（需要先配置上傳快捷指令）" };
            }
            const items = loadBridgeDataItems();
            const lines = snapshots.map(snapshot => {
                const item = items.find(entry => entry.key === snapshot.key);
                return `【${item?.name || snapshot.key}】${snapshot.text}${formatSnapshotAge(snapshot.updatedAt)}`;
            });
            return { name: call.name, success: true, data: lines.join("\n") };
        } catch (err) {
            return { name: call.name, success: false, error: err instanceof Error ? err.message : String(err) };
        }
    }

    // 使用者自定義資料項：按工具名找到對應快照讀取
    const item = loadBridgeDataItems().find(entry => entry.name === call.name);
    if (!item) {
        return { name: call.name, success: false, error: "未找到該資料項（可能已被刪除）" };
    }
    try {
        const snapshot = await readBridgeStateSnapshot(config, item.key);
        if (!snapshot) {
            return {
                name: call.name,
                success: true,
                data: `「${item.name}」還沒有資料：手機尚未上傳過 ${item.key}.json（請檢查對應的上傳快捷指令是否已配置並執行過）`,
            };
        }
        return { name: call.name, success: true, data: `${snapshot.text}${formatSnapshotAge(snapshot.updatedAt)}` };
    } catch (err) {
        return { name: call.name, success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

function isNoteWallToolName(name: string): boolean {
    return name === "檢視便籤列表"
        || name === "檢視便籤詳情及評論"
        || name === "傳送便籤"
        || name === "傳送便籤評論";
}

function isMusicControlToolName(name: string): boolean {
    return name === "檢視音樂狀態"
        || name === "檢視音樂庫概覽"
        || name === "檢視歌單歌曲"
        || name === "搜尋音樂"
        || name === "播放音樂"
        || name === "加入播放列表"
        || name === "切換音樂";
}

function isCalendarToolName(name: string): boolean {
    return name === "檢視日程"
        || name === "新增日程"
        || name === "修改日程"
        || name === "取消日程";
}

function isLocalDataToolName(name: string): boolean {
    return name === "列出資料目錄"
        || name === "讀取資料檔案"
        || name === "檢視資料欄位"
        || name === "搜尋資料記錄"
        || name === "讀取資料記錄";
}

function isToolboxManagementToolName(name: string): boolean {
    return name === "新增REST套件"
        || name === "更新REST套件"
        || name === "設定REST套件啟用"
        || name === "刪除REST套件"
        || name === "新增REST工具"
        || name === "更新REST工具"
        || name === "設定REST工具啟用"
        || name === "刪除REST工具"
        || name === "新增組合工具套件"
        || name === "更新組合工具套件"
        || name === "設定組合工具套件啟用"
        || name === "刪除組合工具套件"
        || name === "新增組合工具"
        || name === "更新組合工具"
        || name === "設定組合工具啟用"
        || name === "刪除組合工具";
}

const MAX_LOCAL_DATA_RESULT_LENGTH = 12000;

function stringifyLocalDataResult(value: unknown): string {
    let text: string;
    try {
        text = JSON.stringify(value, null, 2);
    } catch {
        text = String(value);
    }
    if (text.length <= MAX_LOCAL_DATA_RESULT_LENGTH) return text;
    return text.slice(0, MAX_LOCAL_DATA_RESULT_LENGTH);
}

function optionalStringArg(args: Record<string, unknown>, key: string): string | undefined {
    const value = args[key];
    return typeof value === "string" ? value : undefined;
}

function requiredStringArg(args: Record<string, unknown>, key: string): string {
    const value = optionalStringArg(args, key)?.trim();
    if (!value) throw new Error(`缺少引數：${key}`);
    return value;
}

function stringArrayArg(args: Record<string, unknown>, key: string): string[] | undefined {
    const value = args[key];
    if (!Array.isArray(value)) return undefined;
    const items = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    return items.length > 0 ? items : undefined;
}

async function executeLocalDataTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(LOCAL_DATA_LIBRARY_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "本地資料庫能力未啟用",
            userNotice: "本地資料庫能力未啟用",
        };
    }

    try {
        let data: unknown;
        if (call.name === "列出資料目錄") {
            data = await listLocalDataDirectory({
                path: optionalStringArg(call.args, "path"),
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
            });
        } else if (call.name === "讀取資料檔案") {
            data = await readLocalDataFile({
                path: requiredStringArg(call.args, "path"),
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        } else if (call.name === "檢視資料欄位") {
            data = await inspectLocalDataFields({
                path: requiredStringArg(call.args, "path"),
                sample: Number(call.args.sample),
            });
        } else if (call.name === "搜尋資料記錄") {
            data = await searchLocalDataRecords({
                path: optionalStringArg(call.args, "path"),
                query: typeof call.args.query === "string" ? call.args.query : "",
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        } else {
            data = await readLocalDataRecord({
                path: requiredStringArg(call.args, "path"),
                key: requiredStringArg(call.args, "key"),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        }

        return {
            name: call.name,
            success: true,
            data: stringifyLocalDataResult(data),
            userNotice: `${call.name}完成`,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            userNotice: `${call.name}失敗：${message}`,
        };
    }
}

function objectStringMapArg(value: unknown, fieldName: string): Record<string, string> | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "object" || Array.isArray(value)) throw new Error(`${fieldName} 必須是物件`);
    const result: Record<string, string> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (child === undefined || child === null) continue;
        result[key] = String(child);
    }
    return result;
}

function optionalBooleanArg(value: unknown): boolean | undefined {
    return typeof value === "boolean" ? value : undefined;
}

function validateHttpEndpoint(endpoint: string): void {
    try {
        const url = new URL(endpoint);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    } catch {
        throw new Error("endpoint 必須是有效的 http/https 地址");
    }
}

function validateJsonString(text: string, fieldName: string): void {
    try {
        JSON.parse(text);
    } catch {
        throw new Error(`${fieldName} 必須是合法 JSON 字串`);
    }
}

function normalizeRestToolPatch(raw: Record<string, unknown>, existing?: RestToolConfig): Partial<RestToolConfig> {
    const patch: Partial<RestToolConfig> = {};

    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("工具名稱不能為空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("endpoint" in raw) {
        const endpoint = String(raw.endpoint || "").trim();
        validateHttpEndpoint(endpoint);
        patch.endpoint = endpoint;
    }
    if ("method" in raw) {
        const method = String(raw.method || "").toUpperCase();
        if (method !== "GET" && method !== "POST") throw new Error("method 只能是 GET 或 POST");
        patch.method = method;
    }
    if ("headers" in raw) patch.headers = objectStringMapArg(raw.headers, "headers");
    if ("fixedParams" in raw) patch.fixedParams = objectStringMapArg(raw.fixedParams, "fixedParams");
    if ("bodyTemplate" in raw) {
        const bodyTemplate = String(raw.bodyTemplate || "").trim();
        if (bodyTemplate) validateJsonString(bodyTemplate, "bodyTemplate");
        patch.bodyTemplate = bodyTemplate;
    }
    if ("parameterSchema" in raw) {
        const parameterSchema = String(raw.parameterSchema || "").trim();
        if (!parameterSchema) throw new Error("parameterSchema 不能為空");
        validateJsonString(parameterSchema, "parameterSchema");
        patch.parameterSchema = parameterSchema;
    }
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    if ("directFetch" in raw) patch.directFetch = optionalBooleanArg(raw.directFetch);

    const next = { ...existing, ...patch } as Partial<RestToolConfig>;
    if (!next.name?.trim()) throw new Error("工具名稱不能為空");
    if (!next.endpoint?.trim()) throw new Error("endpoint 不能為空");
    validateHttpEndpoint(next.endpoint);
    if (next.method !== "GET" && next.method !== "POST") throw new Error("method 只能是 GET 或 POST");
    if (!next.parameterSchema?.trim()) throw new Error("parameterSchema 不能為空");
    validateJsonString(next.parameterSchema, "parameterSchema");
    if (next.bodyTemplate?.trim()) validateJsonString(next.bodyTemplate, "bodyTemplate");

    return patch;
}

function generateToolboxToolId(): string {
    return `tool_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxPackageId(): string {
    return `rest_pkg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxCompositeId(): string {
    return `composite_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxCompositePackageId(): string {
    return `composite_pkg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function findRestToolByIdOrName(tools: RestToolConfig[], args: Record<string, unknown>): RestToolConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim();
    const name = optionalStringArg(args, "name")?.trim();
    if (id) return tools.find(tool => tool.id === id);
    if (name) return tools.find(tool => tool.name === name);
    return undefined;
}

function assertAiOwnedRestTool(tool: RestToolConfig | undefined): RestToolConfig {
    if (!tool) throw new Error("工具不存在");
    if (tool.builtIn || tool.createdBy !== "ai") throw new Error("只能修改 AI 自己建立的 REST 工具");
    return tool;
}

function findRestPackageByIdOrName(packages: RestToolPackageConfig[], args: Record<string, unknown>): RestToolPackageConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim() || optionalStringArg(args, "packageId")?.trim();
    const name = optionalStringArg(args, "name")?.trim() || optionalStringArg(args, "packageName")?.trim();
    if (id) return packages.find(pkg => pkg.id === id);
    if (name) return packages.find(pkg => pkg.name === name);
    return undefined;
}

function assertAiOwnedRestPackage(pkg: RestToolPackageConfig | undefined): RestToolPackageConfig {
    if (!pkg) throw new Error("REST 套件不存在");
    if (pkg.builtIn || pkg.createdBy !== "ai") throw new Error("只能修改 AI 自己建立的 REST 套件");
    return pkg;
}

function resolveOptionalAiRestPackageId(args: Record<string, unknown>, packages: RestToolPackageConfig[]): string | undefined {
    const hasPackageId = "packageId" in args;
    const hasPackageName = "packageName" in args;
    const packageId = optionalStringArg(args, "packageId")?.trim();
    const packageName = optionalStringArg(args, "packageName")?.trim();
    if (!hasPackageId && !hasPackageName) return undefined;
    if (!packageId && !packageName) return undefined;
    return assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, args)).id;
}

function summarizeRestTool(tool: RestToolConfig): string {
    return JSON.stringify({
        id: tool.id,
        packageId: tool.packageId,
        name: tool.name,
        description: tool.description,
        endpoint: tool.endpoint,
        method: tool.method,
        enabled: tool.enabled,
        directFetch: tool.directFetch ?? true,
        createdBy: tool.createdBy,
    }, null, 2);
}

function summarizeRestPackage(pkg: RestToolPackageConfig): string {
    return JSON.stringify({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        enabled: pkg.enabled,
        createdBy: pkg.createdBy,
    }, null, 2);
}

function normalizeRestPackagePatch(raw: Record<string, unknown>, existing?: RestToolPackageConfig): Partial<RestToolPackageConfig> {
    const patch: Partial<RestToolPackageConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("套件名稱不能為空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    const next = { ...existing, ...patch } as Partial<RestToolPackageConfig>;
    if (!next.name?.trim()) throw new Error("套件名稱不能為空");
    return patch;
}

function findCompositeToolByIdOrName(tools: CompositeToolConfig[], args: Record<string, unknown>): CompositeToolConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim();
    const name = optionalStringArg(args, "name")?.trim();
    if (id) return tools.find(tool => tool.id === id);
    if (name) return tools.find(tool => tool.name === name);
    return undefined;
}

function assertAiOwnedCompositeTool(tool: CompositeToolConfig | undefined): CompositeToolConfig {
    if (!tool) throw new Error("組合工具不存在");
    if (tool.builtIn || tool.createdBy !== "ai") throw new Error("只能修改 AI 自己建立的組合工具");
    return tool;
}

function findCompositePackageByIdOrName(packages: CompositeToolPackageConfig[], args: Record<string, unknown>): CompositeToolPackageConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim() || optionalStringArg(args, "packageId")?.trim();
    const name = optionalStringArg(args, "name")?.trim() || optionalStringArg(args, "packageName")?.trim();
    if (id) return packages.find(pkg => pkg.id === id);
    if (name) return packages.find(pkg => pkg.name === name);
    return undefined;
}

function assertAiOwnedCompositePackage(pkg: CompositeToolPackageConfig | undefined): CompositeToolPackageConfig {
    if (!pkg) throw new Error("組合工具套件不存在");
    if (pkg.builtIn || pkg.createdBy !== "ai") throw new Error("只能修改 AI 自己建立的組合工具套件");
    return pkg;
}

function resolveOptionalAiCompositePackageId(args: Record<string, unknown>, packages: CompositeToolPackageConfig[]): string | undefined {
    const hasPackageId = "packageId" in args;
    const hasPackageName = "packageName" in args;
    const packageId = optionalStringArg(args, "packageId")?.trim();
    const packageName = optionalStringArg(args, "packageName")?.trim();
    if (!hasPackageId && !hasPackageName) return undefined;
    if (!packageId && !packageName) return undefined;
    return assertAiOwnedCompositePackage(findCompositePackageByIdOrName(packages, args)).id;
}

function normalizeCompositeStep(raw: unknown, index: number): CompositeToolStep {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`steps[${index}] 必須是物件`);
    const item = raw as Record<string, unknown>;
    const rawToolType = String(item.toolType || "auto").trim();
    const toolType = ["auto", "rest", "internal", "mcp", "composite", "script"].includes(rawToolType)
        ? rawToolType as CompositeToolStep["toolType"]
        : "auto";
    const toolName = String(item.toolName || item.name || "").trim();
    if (toolType !== "script" && !toolName) throw new Error(`steps[${index}].toolName 不能為空`);
    let argsTemplate: string | undefined;
    if ("argsTemplate" in item) {
        if (typeof item.argsTemplate === "string") {
            argsTemplate = item.argsTemplate.trim();
        } else if (item.argsTemplate && typeof item.argsTemplate === "object" && !Array.isArray(item.argsTemplate)) {
            argsTemplate = JSON.stringify(item.argsTemplate);
        } else {
            throw new Error(`steps[${index}].argsTemplate 必須是物件或 JSON 字串`);
        }
        if (argsTemplate) validateJsonString(argsTemplate, `steps[${index}].argsTemplate`);
    }
    return {
        id: String(item.id || `step_${index + 1}`).trim(),
        name: typeof item.name === "string" ? item.name.trim() : undefined,
        toolType,
        toolId: optionalStringArg(item, "toolId")?.trim(),
        serverId: optionalStringArg(item, "serverId")?.trim(),
        toolName: toolName || undefined,
        argsTemplate: argsTemplate || "{}",
        script: optionalStringArg(item, "script"),
        saveAs: optionalStringArg(item, "saveAs")?.trim() || `step${index + 1}`,
    };
}

function normalizeCompositeSteps(value: unknown): CompositeToolStep[] {
    if (!Array.isArray(value)) throw new Error("steps 必須是陣列");
    return value.map((item, index) => normalizeCompositeStep(item, index));
}

function normalizeCompositeToolPatch(raw: Record<string, unknown>, existing?: CompositeToolConfig): Partial<CompositeToolConfig> {
    const patch: Partial<CompositeToolConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("組合工具名稱不能為空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("parameterSchema" in raw) {
        const parameterSchema = String(raw.parameterSchema || "").trim();
        if (!parameterSchema) throw new Error("parameterSchema 不能為空");
        validateJsonString(parameterSchema, "parameterSchema");
        patch.parameterSchema = parameterSchema;
    }
    if ("steps" in raw) patch.steps = normalizeCompositeSteps(raw.steps);
    if ("outputTemplate" in raw) patch.outputTemplate = String(raw.outputTemplate || "");
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);

    const next = { ...existing, ...patch } as Partial<CompositeToolConfig>;
    if (!next.name?.trim()) throw new Error("組合工具名稱不能為空");
    if (!next.parameterSchema?.trim()) throw new Error("parameterSchema 不能為空");
    validateJsonString(next.parameterSchema, "parameterSchema");
    if (!Array.isArray(next.steps)) throw new Error("steps 必須是陣列");
    return patch;
}

function normalizeCompositePackagePatch(raw: Record<string, unknown>, existing?: CompositeToolPackageConfig): Partial<CompositeToolPackageConfig> {
    const patch: Partial<CompositeToolPackageConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("組合工具套件名稱不能為空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    const next = { ...existing, ...patch } as Partial<CompositeToolPackageConfig>;
    if (!next.name?.trim()) throw new Error("組合工具套件名稱不能為空");
    return patch;
}

function summarizeCompositeTool(tool: CompositeToolConfig): string {
    return JSON.stringify({
        id: tool.id,
        packageId: tool.packageId,
        name: tool.name,
        description: tool.description,
        steps: tool.steps,
        enabled: tool.enabled,
        createdBy: tool.createdBy,
    }, null, 2);
}

function summarizeCompositePackage(pkg: CompositeToolPackageConfig): string {
    return JSON.stringify({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        enabled: pkg.enabled,
        createdBy: pkg.createdBy,
    }, null, 2);
}

async function executeToolboxManagementTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(TOOLBOX_MANAGEMENT_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "工具箱管理能力未啟用",
            userNotice: "工具箱管理能力未啟用",
        };
    }

    try {
        const tools = loadRestTools();
        const packages = loadRestToolPackages();
        const compositeTools = loadCompositeTools();
        const compositePackages = loadCompositeToolPackages();
        const now = Date.now();

        if (call.name === "新增組合工具套件") {
            const patch = normalizeCompositePackagePatch(call.args);
            if (compositePackages.some(pkg => pkg.name === patch.name)) throw new Error(`已存在同名組合工具套件：${patch.name}`);
            const nextPackage: CompositeToolPackageConfig = {
                id: generateToolboxCompositePackageId(),
                name: patch.name!,
                description: patch.description || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveCompositeToolPackages([nextPackage, ...compositePackages]);
            return {
                name: call.name,
                success: true,
                data: `已新增 AI 組合工具套件：\n${summarizeCompositePackage(nextPackage)}`,
                userNotice: `已新增組合套件：${nextPackage.name}`,
            };
        }

        if (call.name === "更新組合工具套件") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必須是物件");
            const patch = normalizeCompositePackagePatch(rawUpdates as Record<string, unknown>, target);
            if (patch.name && compositePackages.some(pkg => pkg.id !== target.id && pkg.name === patch.name)) {
                throw new Error(`已存在同名組合工具套件：${patch.name}`);
            }
            const updated: CompositeToolPackageConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveCompositeToolPackages(compositePackages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI 組合工具套件：\n${summarizeCompositePackage(updated)}`,
                userNotice: `已更新組合套件：${updated.name}`,
            };
        }

        if (call.name === "設定組合工具套件啟用") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必須是 boolean");
            const updated: CompositeToolPackageConfig = { ...target, enabled, updatedAt: now };
            saveCompositeToolPackages(compositePackages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "啟用" : "停用"} AI 組合工具套件：\n${summarizeCompositePackage(updated)}`,
                userNotice: `已${enabled ? "啟用" : "停用"}組合套件：${updated.name}`,
            };
        }

        if (call.name === "刪除組合工具套件") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const childTools = compositeTools.filter(tool => tool.packageId === target.id);
            const lockedChild = childTools.find(tool => tool.builtIn || tool.createdBy !== "ai");
            if (lockedChild) throw new Error(`套件中包含非 AI 組合工具，不能刪除：${lockedChild.name}`);
            saveCompositeToolPackages(compositePackages.filter(pkg => pkg.id !== target.id));
            saveCompositeTools(compositeTools.filter(tool => tool.packageId !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已刪除 AI 組合工具套件：${target.name} (${target.id})，同時刪除 ${childTools.length} 個組合工具。`,
                userNotice: `已刪除組合套件：${target.name}`,
            };
        }

        if (call.name === "新增組合工具") {
            const packageId = resolveOptionalAiCompositePackageId(call.args, compositePackages);
            const patch = normalizeCompositeToolPatch(call.args);
            if (compositeTools.some(tool => tool.name === patch.name)) throw new Error(`已存在同名組合工具：${patch.name}`);
            const nextTool: CompositeToolConfig = {
                id: generateToolboxCompositeId(),
                packageId,
                name: patch.name!,
                description: patch.description || "",
                parameterSchema: patch.parameterSchema!,
                steps: patch.steps || [],
                outputTemplate: patch.outputTemplate || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveCompositeTools([nextTool, ...compositeTools]);
            return {
                name: call.name,
                success: true,
                data: `已新增 AI 組合工具：\n${summarizeCompositeTool(nextTool)}`,
                userNotice: `已新增組合工具：${nextTool.name}`,
            };
        }

        if (call.name === "更新組合工具") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必須是物件");
            const patch = normalizeCompositeToolPatch(rawUpdates as Record<string, unknown>, target);
            if ("packageId" in rawUpdates || "packageName" in rawUpdates) {
                patch.packageId = resolveOptionalAiCompositePackageId(rawUpdates as Record<string, unknown>, compositePackages);
            }
            if (patch.name && compositeTools.some(tool => tool.id !== target.id && tool.name === patch.name)) {
                throw new Error(`已存在同名組合工具：${patch.name}`);
            }
            const updated: CompositeToolConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveCompositeTools(compositeTools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI 組合工具：\n${summarizeCompositeTool(updated)}`,
                userNotice: `已更新組合工具：${updated.name}`,
            };
        }

        if (call.name === "設定組合工具啟用") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必須是 boolean");
            const updated: CompositeToolConfig = { ...target, enabled, updatedAt: now };
            saveCompositeTools(compositeTools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "啟用" : "停用"} AI 組合工具：\n${summarizeCompositeTool(updated)}`,
                userNotice: `已${enabled ? "啟用" : "停用"}組合工具：${updated.name}`,
            };
        }

        if (call.name === "刪除組合工具") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            saveCompositeTools(compositeTools.filter(tool => tool.id !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已刪除 AI 組合工具：${target.name} (${target.id})`,
                userNotice: `已刪除組合工具：${target.name}`,
            };
        }

        if (call.name === "新增REST套件") {
            const patch = normalizeRestPackagePatch(call.args);
            if (packages.some(pkg => pkg.name === patch.name)) throw new Error(`已存在同名 REST 套件：${patch.name}`);
            const nextPackage: RestToolPackageConfig = {
                id: generateToolboxPackageId(),
                name: patch.name!,
                description: patch.description || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveRestToolPackages([nextPackage, ...packages]);
            return {
                name: call.name,
                success: true,
                data: `已新增 AI REST 套件：\n${summarizeRestPackage(nextPackage)}`,
                userNotice: `已新增套件：${nextPackage.name}`,
            };
        }

        if (call.name === "更新REST套件") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必須是物件");
            const patch = normalizeRestPackagePatch(rawUpdates as Record<string, unknown>, target);
            if (patch.name && packages.some(pkg => pkg.id !== target.id && pkg.name === patch.name)) {
                throw new Error(`已存在同名 REST 套件：${patch.name}`);
            }
            const updated: RestToolPackageConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveRestToolPackages(packages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI REST 套件：\n${summarizeRestPackage(updated)}`,
                userNotice: `已更新套件：${updated.name}`,
            };
        }

        if (call.name === "設定REST套件啟用") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必須是 boolean");
            const updated: RestToolPackageConfig = { ...target, enabled, updatedAt: now };
            saveRestToolPackages(packages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "啟用" : "停用"} AI REST 套件：\n${summarizeRestPackage(updated)}`,
                userNotice: `已${enabled ? "啟用" : "停用"}套件：${updated.name}`,
            };
        }

        if (call.name === "刪除REST套件") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const childTools = tools.filter(tool => tool.packageId === target.id);
            const lockedChild = childTools.find(tool => tool.builtIn || tool.createdBy !== "ai");
            if (lockedChild) throw new Error(`套件中包含非 AI 工具，不能刪除：${lockedChild.name}`);
            saveRestToolPackages(packages.filter(pkg => pkg.id !== target.id));
            saveRestTools(tools.filter(tool => tool.packageId !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已刪除 AI REST 套件：${target.name} (${target.id})，同時刪除 ${childTools.length} 個子工具。`,
                userNotice: `已刪除套件：${target.name}`,
            };
        }

        if (call.name === "新增REST工具") {
            const packageId = resolveOptionalAiRestPackageId(call.args, packages);
            const patch = normalizeRestToolPatch(call.args);
            if (tools.some(tool => tool.name === patch.name)) throw new Error(`已存在同名工具：${patch.name}`);
            const nextTool: RestToolConfig = {
                id: generateToolboxToolId(),
                packageId,
                name: patch.name!,
                description: patch.description || "",
                endpoint: patch.endpoint!,
                method: patch.method || "GET",
                headers: patch.headers,
                bodyTemplate: patch.bodyTemplate,
                parameterSchema: patch.parameterSchema!,
                fixedParams: patch.fixedParams,
                enabled: patch.enabled ?? true,
                directFetch: patch.directFetch ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveRestTools([nextTool, ...tools]);
            return {
                name: call.name,
                success: true,
                data: `已新增 AI REST 工具：\n${summarizeRestTool(nextTool)}`,
                userNotice: `已新增工具：${nextTool.name}`,
            };
        }

        if (call.name === "更新REST工具") {
            const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必須是物件");
            const patch = normalizeRestToolPatch(rawUpdates as Record<string, unknown>, target);
            if ("packageId" in rawUpdates || "packageName" in rawUpdates) {
                patch.packageId = resolveOptionalAiRestPackageId(rawUpdates as Record<string, unknown>, packages);
            }
            if (patch.name && tools.some(tool => tool.id !== target.id && tool.name === patch.name)) {
                throw new Error(`已存在同名工具：${patch.name}`);
            }
            const updated: RestToolConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveRestTools(tools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI REST 工具：\n${summarizeRestTool(updated)}`,
                userNotice: `已更新工具：${updated.name}`,
            };
        }

        if (call.name === "設定REST工具啟用") {
            const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必須是 boolean");
            const updated: RestToolConfig = { ...target, enabled, updatedAt: now };
            saveRestTools(tools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "啟用" : "停用"} AI REST 工具：\n${summarizeRestTool(updated)}`,
                userNotice: `已${enabled ? "啟用" : "停用"}工具：${updated.name}`,
            };
        }

        const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
        saveRestTools(tools.filter(tool => tool.id !== target.id));
        return {
            name: call.name,
            success: true,
            data: `已刪除 AI REST 工具：${target.name} (${target.id})`,
            userNotice: `已刪除工具：${target.name}`,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            userNotice: `${call.name}失敗：${message}`,
        };
    }
}

async function executeNoteWallTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(NOTE_WALL_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "便籤牆能力未啟用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "便籤牆能力未啟用",
        };
    }

    if (!isSupportedChatToolContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "當前場景暫不支援便籤牆動作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "當前場景暫不支援便籤牆動作",
        };
    }

    try {
        switch (call.name) {
            case "檢視便籤列表":
                return await executeNoteWallListTool(call.args);
            case "檢視便籤詳情及評論":
                return await executeNoteWallDetailTool(call.args);
            case "傳送便籤":
                return await executeNoteWallCreateNoteTool(call.args, context.characterId);
            case "傳送便籤評論":
                return await executeNoteWallCreateCommentTool(call.args, context.characterId);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失敗：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知便籤牆動作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知便籤牆動作",
    };
}

async function executeMusicControlTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(MUSIC_CONTROL_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "網易雲音樂能力未啟用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "網易雲音樂能力未啟用",
        };
    }

    if (context?.appId !== "chat" && context?.appId !== "group_chat") {
        return {
            name: call.name,
            success: false,
            error: "當前場景暫不支援網易雲音樂動作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "當前場景暫不支援網易雲音樂動作",
        };
    }

    try {
        switch (call.name) {
            case "檢視音樂狀態":
                return executeMusicStatusTool(call.name);
            case "檢視音樂庫概覽":
                return await executeMusicOverviewTool(call.args);
            case "檢視歌單歌曲":
                return await executeMusicPlaylistTracksTool(call.args);
            case "搜尋音樂":
                return await executeMusicSearchTool(call.args);
            case "播放音樂":
                return await executeMusicPlayTool(call.args);
            case "加入播放列表":
                return await executeMusicQueueTool(call.args);
            case "切換音樂":
                return executeMusicSwitchTool(call.args);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失敗：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知網易雲音樂動作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知網易雲音樂動作",
    };
}

async function executeCalendarTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CALENDAR_MANAGEMENT_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "日曆管理能力未啟用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "日曆管理能力未啟用",
        };
    }

    if (!isSupportedChatToolContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "當前場景暫不支援日曆管理動作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "當前場景暫不支援日曆管理動作",
        };
    }

    try {
        switch (call.name) {
            case "檢視日程":
                return executeCalendarListTool(call.args, context.characterId);
            case "新增日程":
                return executeCalendarAddTool(call.args, context.characterId);
            case "修改日程":
                return executeCalendarUpdateTool(call.args, context.characterId);
            case "取消日程":
                return executeCalendarDeleteTool(call.args, context.characterId);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失敗：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知日曆管理動作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知日曆管理動作",
    };
}

function executeCalendarListTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const date = normalizeCalendarDate(args.date ?? args.weekDate ?? args.week_date, { fallbackToToday: true });
    if (!date) return calendarToolFailure("檢視日程", "日期格式無效，請使用 YYYY-MM-DD", "日期格式無效");
    const weekStart = getWeekStartIso(parseIsoDate(date));
    const plan = loadCalendarWeekPlan("character", characterId, weekStart);
    return {
        name: "檢視日程",
        success: true,
        data: truncate(JSON.stringify({
            ownerType: "character",
            ownerId: characterId,
            weekStart,
            dates: getWeekDates(weekStart),
            items: sortScheduleItems(plan?.items ?? []).map(formatCalendarItemForTool),
        })),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已檢視日程",
    };
}

function executeCalendarAddTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const parsed = parseCalendarDraft(args);
    if (!parsed.ok) return calendarToolFailure("新增日程", parsed.error, parsed.notice);

    const weekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
    const plan = upsertCalendarScheduleItem("character", characterId, weekStart, parsed.item);
    const saved = plan.items.find(item => item.title === parsed.item.title && item.date === parsed.item.date && item.startTime === parsed.item.startTime);
    dispatchCalendarUpdated();
    return {
        name: "新增日程",
        success: true,
        data: `日程新增成功：${formatCalendarItemSummary(saved ?? parsed.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已新增日程",
    };
}

function executeCalendarUpdateTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const found = findCalendarItemByArgs(args, "character", characterId);
    if (!found) return calendarToolFailure("修改日程", "未找到匹配的日程", "未找到要修改的日程");

    const parsed = parseCalendarDraft(args);
    if (!parsed.ok) return calendarToolFailure("修改日程", parsed.error, parsed.notice);

    const nextWeekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
    if (found.weekStart !== nextWeekStart) {
        deleteCalendarScheduleItem("character", characterId, found.weekStart, found.item.id);
    }
    upsertCalendarScheduleItem("character", characterId, nextWeekStart, {
        ...parsed.item,
        id: found.item.id,
        createdAt: found.item.createdAt,
    });
    dispatchCalendarUpdated();
    return {
        name: "修改日程",
        success: true,
        data: `日程修改成功：${formatCalendarItemSummary(parsed.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已修改日程",
    };
}

function executeCalendarDeleteTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const found = findCalendarItemByArgs(args, "character", characterId);
    if (!found) return calendarToolFailure("取消日程", "未找到匹配的日程", "未找到要取消的日程");

    deleteCalendarScheduleItem("character", characterId, found.weekStart, found.item.id);
    dispatchCalendarUpdated();
    return {
        name: "取消日程",
        success: true,
        data: `日程已取消：${formatCalendarItemSummary(found.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已取消日程",
    };
}

type CalendarDraftParseResult =
    | { ok: true; item: Omit<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt"> }
    | { ok: false; error: string; notice: string };

function parseCalendarDraft(args: Record<string, unknown>): CalendarDraftParseResult {
    const date = normalizeCalendarDate(args.date, { fallbackToToday: false });
    if (!date) return { ok: false, error: "缺少有效日期，請使用 YYYY-MM-DD", notice: "日期格式無效" };

    const startTime = normalizeTime(cleanToolString(args.startTime ?? args.start_time ?? args.start, 16));
    const endTime = normalizeTime(cleanToolString(args.endTime ?? args.end_time ?? args.end, 16));
    if (!startTime || !endTime || !isCalendarTimeRangeAllowed(startTime, endTime)) {
        return { ok: false, error: "時間無效，需使用 HH:MM 且開始時間早於結束時間", notice: "日程時間無效" };
    }

    const title = cleanToolString(args.title ?? args.task ?? args.content, 120);
    if (!title) return { ok: false, error: "缺少 title 引數", notice: "日程事項為空" };

    const location = cleanToolString(args.location ?? args.place, 80) || "無";
    const emoji = sanitizeScheduleEmoji(cleanToolString(args.emoji ?? args.icon, 16));
    return {
        ok: true,
        item: {
            date,
            startTime,
            endTime,
            location,
            title,
            emoji,
            source: "generated",
        },
    };
}

function normalizeCalendarDate(value: unknown, options?: { fallbackToToday?: boolean }): string | null {
    const rawInput = cleanToolString(value, 24);
    const raw = rawInput || (options?.fallbackToToday ? formatIsoDate(new Date()) : "");
    if (!raw) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const date = parseIsoDate(raw);
    if (Number.isNaN(date.getTime())) return null;
    return formatIsoDate(date) === raw ? raw : null;
}

function findCalendarItemByArgs(
    args: Record<string, unknown>,
    ownerType: CalendarOwnerType,
    ownerId: string,
): { weekStart: string; item: CalendarScheduleItem } | null {
    const itemId = cleanToolString(args.itemId ?? args.item_id ?? args.id, 120);
    const keyword = cleanToolString(args.keyword ?? args.query ?? args.title, 120);
    const date = normalizeCalendarDate(args.date, { fallbackToToday: false });

    if (itemId) {
        for (const plan of loadOwnerCalendarPlans(ownerType, ownerId)) {
            const found = plan.items.find(item => item.id === itemId);
            if (found) return { weekStart: plan.weekStart, item: found };
        }
    }

    if (!keyword) return null;
    for (const weekStart of getCalendarSearchWeekStarts(date)) {
        const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
        if (!plan) continue;
        const found = plan.items.find(item => calendarKeywordMatch(keyword, item.title, item.location));
        if (found) return { weekStart, item: found };
    }
    return null;
}

function getCalendarSearchWeekStarts(dateHint: string | null): string[] {
    const starts = new Set<string>();
    if (dateHint) starts.add(getWeekStartIso(parseIsoDate(dateHint)));
    const now = new Date();
    for (let offset = -4; offset <= 4; offset++) {
        const d = new Date(now);
        d.setDate(d.getDate() + offset * 7);
        starts.add(getWeekStartIso(d));
    }
    return [...starts];
}

function calendarKeywordMatch(keyword: string, title: string, location?: string): boolean {
    const kw = keyword.replace(/\s+/g, "");
    const t = title.replace(/\s+/g, "");
    if (!kw || !t) return false;
    if (t.includes(kw) || kw.includes(t)) return true;
    if (location && location !== "無") {
        const loc = location.replace(/\s+/g, "");
        const combined1 = loc + t;
        const combined2 = t + loc;
        if (kw.includes(combined1) || combined1.includes(kw)) return true;
        if (kw.includes(combined2) || combined2.includes(kw)) return true;
    }
    return false;
}

function formatCalendarItemForTool(item: CalendarScheduleItem): Record<string, unknown> {
    return {
        itemId: item.id,
        date: item.date,
        weekday: item.weekday || getWeekdayLabel(item.date),
        startTime: item.startTime,
        endTime: item.endTime,
        location: item.location,
        title: item.title,
        emoji: item.emoji || "",
        source: item.source,
    };
}

function formatCalendarItemSummary(item: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location" | "title">): string {
    return `${item.date} ${item.startTime}-${item.endTime} @${item.location || "無"} ${item.title}`;
}

function calendarToolFailure(name: string, error: string, userNotice: string): ToolResult {
    return {
        name,
        success: false,
        error,
        continueConversation: false,
        persistToHistory: false,
        userNotice,
    };
}

function dispatchCalendarUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("calendar-updated"));
    }
}

// ── 角色電腦（角色自己的雲端小電腦）───────────────

function agentComputerMimeFor(path: string): string {
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const map: Record<string, string> = {
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
        mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
        mp4: "video/mp4", webm: "video/webm",
        txt: "text/plain", md: "text/markdown", json: "application/json", html: "text/html",
    };
    return map[ext] || "application/octet-stream";
}

async function executeAgentComputerTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const failed = (error: string, userNotice?: string): ToolResult => ({
        name: call.name, success: false, error, continueConversation: false, persistToHistory: false, userNotice,
    });
    const capability = getInternalCapability(AGENT_COMPUTER_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") return failed("角色電腦能力未啟用");
    if (!isAgentComputerConfigured()) return failed("角色電腦尚未連線（設定 → 角色電腦）");
    if (!isSupportedChatToolContext(context)) return failed("當前場景暫不支援角色電腦");

    const workspace = characterWorkspace(context.characterId);
    const args = call.args || {};
    const op = String(args.op ?? "").trim();
    const path = String(args.path ?? "").trim();
    const baseName = path.split("/").pop() || path;

    try {
        if (op === "write") {
            const content = String(args.content ?? "");
            if (!path) return failed("缺少 path");
            if (!content) return failed("缺少 content");
            await agentComputerRequest("write", workspace, { path, content });
            return {
                name: call.name, success: true,
                data: `已寫入自己電腦：${path}（${content.length} 字元）`,
                continueConversation: true, persistToHistory: false,
                userNotice: `📂 在自己的電腦上寫下了《${baseName}》`,
            };
        }
        if (op === "read") {
            if (!path) return failed("缺少 path");
            const data = await agentComputerRequest<{ content: string; truncated: boolean }>("read", workspace, { path, maxChars: 20000 });
            return {
                name: call.name, success: true,
                data: `${path} 的內容：\n${data.content}${data.truncated ? "\n…（已截斷）" : ""}`,
                continueConversation: true, persistToHistory: false,
            };
        }
        if (op === "list") {
            const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>("list", workspace, { path: path || "/" });
            const listing = data.entries.length
                ? data.entries.map(entry => `${entry.dir ? "[目錄]" : "[檔案]"} ${entry.name}`).join("\n")
                : "（空目錄）";
            return {
                name: call.name, success: true,
                data: `${path || "/"} 下：\n${listing}`,
                continueConversation: true, persistToHistory: false,
            };
        }
        if (op === "send") {
            if (!path) return failed("缺少 path");
            const data = await agentComputerRequest<{ base64: string }>("read_base64", workspace, { path });
            const mime = agentComputerMimeFor(path);
            const bytes = Uint8Array.from(atob(data.base64), c => c.charCodeAt(0));
            const type = inferMediaAttachmentType(path, baseName);
            const url = await storeMediaBlob(new Blob([bytes], { type: mime }), mime, type);
            return {
                name: call.name, success: true,
                data: `檔案已傳送：${baseName}`,
                continueConversation: true, persistToHistory: false,
                mediaAttachments: [{ type, url, title: baseName }],
            };
        }
        if (op === "exec") {
            const command = String(args.command ?? "").trim();
            if (!command) return failed("缺少 command");
            try {
                const data = await agentComputerRequest<{ exitCode: number; stdout: string; stderr: string }>(
                    "exec", workspace, { command });
                const parts = [`$ ${command}`, `退出碼：${data.exitCode}`];
                if (data.stdout) parts.push(`stdout：\n${data.stdout}`);
                if (data.stderr) parts.push(`stderr：\n${data.stderr}`);
                if (!data.stdout && !data.stderr) parts.push("（無輸出）");
                return {
                    name: call.name, success: true,
                    data: parts.join("\n"),
                    continueConversation: true, persistToHistory: false,
                    userNotice: `💻 在自己的電腦上運行了一條命令`,
                };
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (/shell 不可用|execution backend/i.test(message)) {
                    return failed("這臺電腦是基礎模式（沒有 shell），改用 write / read / list 完成吧");
                }
                throw err;
            }
        }
        return failed("op 需為 write / read / list / send / exec 之一");
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return failed(`角色電腦操作失敗：${message}`);
    }
}

// ── Send File Tool ───────────────────────────────

async function executeSendFileTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(SEND_FILE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "傳送檔案能力未啟用", continueConversation: false, persistToHistory: false };
    }

    const args = call.args || {};
    const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
    const fileType = typeof args.type === "string" ? args.type : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";

    if (!rawUrl) {
        return { name: call.name, success: false, error: "缺少檔案 URL", continueConversation: false };
    }

    const validTypes = ["audio", "image", "video", "file"] as const;
    const resolvedType = validTypes.includes(fileType as typeof validTypes[number])
        ? (fileType as typeof validTypes[number])
        : inferMediaAttachmentType(rawUrl, title);

    let finalUrl = rawUrl;

    if (/^https?:\/\//.test(rawUrl)) {
        try {
            const res = await proxyFetch(rawUrl, { method: "GET" });
            if (res.status >= 200 && res.status < 300) {
                let blob: Blob;
                try {
                    const parsed = JSON.parse(res.text);
                    if (parsed._binary && parsed.data) {
                        const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
                        blob = new Blob([raw], { type: parsed.contentType || "application/octet-stream" });
                    } else {
                        blob = new Blob([res.text], { type: "application/octet-stream" });
                    }
                } catch {
                    blob = new Blob([res.text], { type: "application/octet-stream" });
                }
                finalUrl = await storeMediaBlob(blob, blob.type, resolvedType);
            }
        } catch { /* proxy failed — fall back to raw URL */ }
    }

    return {
        name: call.name,
        success: true,
        data: `檔案已傳送：${title || rawUrl}`,
        continueConversation: true,
        persistToHistory: false,
        mediaAttachments: [{ type: resolvedType, url: finalUrl, title: title || undefined }],
    };
}

function inferMediaAttachmentType(url: string, title: string): MediaAttachment["type"] {
    const source = `${title} ${url.split(/[?#]/)[0]}`.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(source)) return "image";
    if (/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(source)) return "audio";
    if (/\.(mp4|webm|mov|m4v|avi|mkv)$/i.test(source)) return "video";
    return "file";
}

function musicToolSuccess(name: string, data: unknown, options?: { continueConversation?: boolean; userNotice?: string; persistToHistory?: boolean }): ToolResult {
    return {
        name,
        success: true,
        data: truncate(typeof data === "string" ? data : JSON.stringify(data, null, 2)),
        continueConversation: options?.continueConversation ?? true,
        persistToHistory: options?.persistToHistory ?? true,
        ...(options?.userNotice ? { userNotice: options.userNotice } : {}),
    };
}

function getMusicBridgeResult(toolName: string) {
    const bridge = getMusicControlBridge();
    if (!bridge) {
        return {
            result: {
                name: toolName,
                success: false,
                error: "音樂播放器未就緒",
                continueConversation: false,
                persistToHistory: false,
                userNotice: "音樂播放器未就緒",
            } as ToolResult,
            bridge: null,
        };
    }
    return { result: null, bridge };
}

function executeMusicStatusTool(toolName: string): ToolResult {
    const { result, bridge } = getMusicBridgeResult(toolName);
    if (result || !bridge) return result!;
    const state = bridge.getState();
    return musicToolSuccess(toolName, {
        currentTrack: state.currentTrack ? formatMusicTrackForTool(state.currentTrack) : null,
        isPlaying: state.isPlaying,
        playMode: state.playMode,
        currentTime: Math.round(state.currentTime),
        duration: Math.round(state.duration),
        queue: state.queue.slice(0, 30).map(formatMusicTrackForTool),
        queueCount: state.queue.length,
    });
}

async function executeMusicOverviewTool(args: Record<string, unknown>): Promise<ToolResult> {
    const playlistLimit = clampToolInteger(args.playlistLimit ?? args.playlist_limit, 1, 30, 12);
    const localLimit = clampToolInteger(args.localLimit ?? args.local_limit, 1, 50, 20);
    const [localTracks, playlists, recentTracks, login] = await Promise.all([
        loadAllTracks().catch(() => []),
        isNeteaseConfigured() ? getUserPlaylists().catch(() => []) : Promise.resolve([]),
        isNeteaseConfigured() ? getUserRecord(1).catch(() => []) : Promise.resolve([]),
        getMusicLoginSummary(),
    ]);

    return musicToolSuccess("檢視音樂庫概覽", {
        netease: login,
        localTracks: localTracks.slice(0, localLimit).map(formatMusicTrackForTool),
        localTrackCount: localTracks.length,
        playlists: playlists.slice(0, playlistLimit).map(playlist => ({
            playlistId: playlist.id,
            name: playlist.name,
            trackCount: playlist.trackCount,
            creator: playlist.creator,
        })),
        playlistCount: playlists.length,
        recentTracks: recentTracks.slice(0, 15).map(formatNeteaseTrackForTool),
    });
}

async function executeMusicPlaylistTracksTool(args: Record<string, unknown>): Promise<ToolResult> {
    const playlistId = Number(args.playlistId ?? args.playlist_id ?? args.id);
    if (!Number.isFinite(playlistId) || playlistId <= 0) {
        return { name: "檢視歌單歌曲", success: false, error: "缺少有效 playlistId" };
    }
    const offset = clampToolInteger(args.offset, 0, 10000, 0);
    const limit = clampToolInteger(args.limit, 1, 50, 30);
    const tracks = await getPlaylistTracks(playlistId);
    return musicToolSuccess("檢視歌單歌曲", {
        playlistId,
        offset,
        limit,
        total: tracks.length,
        tracks: tracks.slice(offset, offset + limit).map(formatNeteaseTrackForTool),
    });
}

async function executeMusicSearchTool(args: Record<string, unknown>): Promise<ToolResult> {
    const query = cleanToolString(args.query ?? args.keyword ?? args.q, 120);
    if (!query) return { name: "搜尋音樂", success: false, error: "缺少搜尋關鍵詞 query" };
    const limit = clampToolInteger(args.limit, 1, 20, 10);
    const results = await unifiedSearch(query);
    return musicToolSuccess("搜尋音樂", {
        query,
        results: results.slice(0, limit).map(result => ({
            source: result.source,
            songId: result.source === "local" ? result.localTrack?.id : result.neteaseResult?.id,
            title: result.title,
            artist: result.artist,
        })),
    });
}

async function executeMusicPlayTool(args: Record<string, unknown>): Promise<ToolResult> {
    const { result, bridge } = getMusicBridgeResult("播放音樂");
    if (result || !bridge) return result!;

    const source = cleanToolString(args.source, 20);
    const songId = args.songId ?? args.song_id ?? args.id;
    const query = cleanToolString(args.query ?? args.keyword ?? args.title, 160);

    if (songId !== undefined && songId !== null && String(songId).trim()) {
        const track = await resolveMusicTrackById(source, songId);
        if (!track) return { name: "播放音樂", success: false, error: "沒有找到指定歌曲" };
        const played = await bridge.playTrack(track);
        return musicToolSuccess("播放音樂", played, {
            continueConversation: false,
            persistToHistory: false,
            userNotice: played.message,
        });
    }

    if (!query) return { name: "播放音樂", success: false, error: "缺少 query 或 songId" };
    const played = await bridge.playByQuery(query);
    return musicToolSuccess("播放音樂", played, {
        continueConversation: false,
        persistToHistory: false,
        userNotice: played.message,
    });
}

async function executeMusicQueueTool(args: Record<string, unknown>): Promise<ToolResult> {
    const { result, bridge } = getMusicBridgeResult("加入播放列表");
    if (result || !bridge) return result!;

    const limit = clampToolInteger(args.limit, 1, 50, 10);
    const replace = Boolean(args.replace);
    const playFirst = Boolean(args.playFirst ?? args.play_first);
    const playlistId = args.playlistId ?? args.playlist_id;
    const source = cleanToolString(args.source, 20);
    const songId = args.songId ?? args.song_id ?? args.id;
    const query = cleanToolString(args.query ?? args.keyword ?? args.title, 160);

    let tracks: MusicTrack[] = [];
    if (playlistId !== undefined && playlistId !== null && String(playlistId).trim()) {
        const pid = Number(playlistId);
        if (!Number.isFinite(pid) || pid <= 0) return { name: "加入播放列表", success: false, error: "playlistId 無效" };
        tracks = (await getPlaylistTracks(pid)).slice(0, limit).map(neteaseResultToTrack);
    } else if (songId !== undefined && songId !== null && String(songId).trim()) {
        const track = await resolveMusicTrackById(source, songId);
        if (track) tracks = [track];
    } else if (query) {
        const results = await unifiedSearch(query);
        tracks = results.slice(0, limit).map(result => result.source === "local" && result.localTrack ? result.localTrack : result.neteaseResult ? neteaseResultToTrack(result.neteaseResult) : null).filter(Boolean) as MusicTrack[];
    }

    if (tracks.length === 0) return { name: "加入播放列表", success: false, error: "沒有找到可加入播放列表的歌曲" };
    const queued = await bridge.addToQueue(tracks, { replace, playFirst });
    return musicToolSuccess("加入播放列表", {
        ...queued,
        queue: queued.queue.slice(0, 30).map(formatMusicTrackForTool),
        queueCount: queued.queue.length,
    }, {
        continueConversation: false,
        persistToHistory: false,
        userNotice: queued.message,
    });
}

function executeMusicSwitchTool(args: Record<string, unknown>): ToolResult {
    const { result, bridge } = getMusicBridgeResult("切換音樂");
    if (result || !bridge) return result!;
    const action = cleanToolString(args.action ?? args.type, 20);
    const normalizedAction = action === "previous" ? "prev" : action === "play" ? "resume" : action;
    const labels: Record<string, string> = {
        next: "已切到下一首",
        prev: "已切到上一首",
        pause: "已暫停音樂",
        resume: "已繼續播放",
        stop: "已停止播放",
    };
    switch (normalizedAction) {
        case "next":
            bridge.next();
            break;
        case "prev":
        case "previous":
            bridge.prev();
            break;
        case "pause":
            bridge.pause();
            break;
        case "resume":
        case "play":
            bridge.resume();
            break;
        case "stop":
            bridge.stop();
            break;
        default:
            return { name: "切換音樂", success: false, error: "action 必須是 next、prev、pause、resume 或 stop" };
    }
    return musicToolSuccess("切換音樂", labels[normalizedAction] || "已執行網易雲音樂操作", {
        continueConversation: false,
        persistToHistory: false,
        userNotice: labels[normalizedAction] || "已執行網易雲音樂操作",
    });
}

async function getMusicLoginSummary(): Promise<{ configured: boolean; loggedIn: boolean; nickname?: string }> {
    const configured = isNeteaseConfigured();
    if (!configured) return { configured: false, loggedIn: false };
    const cfg = loadMusicApiConfig();
    const status: { loggedIn: boolean; nickname?: string } = await checkLoginStatus(cfg.baseUrl).catch(() => ({ loggedIn: false }));
    return { configured: true, loggedIn: status.loggedIn, ...(status.nickname ? { nickname: status.nickname } : {}) };
}

async function resolveMusicTrackById(source: string, songId: unknown): Promise<MusicTrack | null> {
    const rawId = String(songId).trim();
    if (!rawId) return null;
    const normalizedSource = source.toLowerCase();
    if (normalizedSource === "local" || rawId.startsWith("trk_")) {
        const tracks = await loadAllTracks();
        return tracks.find(track => track.id === rawId) || null;
    }
    const numericId = Number(String(rawId).replace(/^netease_/, ""));
    if (!Number.isFinite(numericId) || numericId <= 0) return null;
    const [detail, lyrics] = await Promise.all([
        getNeteaseSongDetail(numericId).catch(() => null),
        getNeteaseLyrics(numericId).catch(() => ""),
    ]);
    return {
        id: `netease_${numericId}`,
        title: detail?.name || `網易雲歌曲 ${numericId}`,
        artist: detail?.artists || "未知歌手",
        duration: 0,
        coverUrl: detail?.coverUrl,
        lyrics,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

function neteaseResultToTrack(result: NeteaseSearchResult): MusicTrack {
    return {
        id: `netease_${result.id}`,
        title: result.name,
        artist: result.artists || "未知歌手",
        album: result.album,
        duration: result.duration / 1000,
        coverUrl: result.coverUrl,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

function formatMusicTrackForTool(track: MusicTrack): Record<string, unknown> {
    return {
        source: track.id.startsWith("netease_") ? "netease" : "local",
        songId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: Math.round(track.duration || 0),
        liked: track.liked,
    };
}

function formatNeteaseTrackForTool(track: NeteaseSearchResult): Record<string, unknown> {
    return {
        source: "netease",
        songId: track.id,
        title: track.name,
        artist: track.artists,
        album: track.album,
        duration: Math.round((track.duration || 0) / 1000),
    };
}

function clampToolInteger(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
}

type NoteWallListResponse = {
    ok: boolean;
    board?: NoteWallBoard;
    notes?: NoteWallNote[];
    error?: string;
};

type NoteWallNoteResponse = {
    ok: boolean;
    board?: NoteWallBoard;
    note?: NoteWallNote;
    error?: string;
};

type NoteWallCommentsResponse = {
    ok: boolean;
    comments?: NoteWallComment[];
    error?: string;
};

type NoteWallCommentResponse = {
    ok: boolean;
    comment?: NoteWallComment;
    error?: string;
};

async function noteWallFetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
    const response = await fetch(input, init);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) {
        throw new Error(data?.error || `HTTP ${response.status}`);
    }
    return data as T;
}

async function loadNoteWall(): Promise<{ board: NoteWallBoard; notes: NoteWallNote[] }> {
    const data = await noteWallFetchJson<NoteWallListResponse>("/api/notewall/notes", { cache: "no-store" });
    if (!data.board || !data.notes) throw new Error(data.error || "便籤牆資料為空");
    return { board: data.board, notes: data.notes };
}

function getCurrentCharacter(characterId: string): { id: string; name: string } {
    const character = loadCharacters().find(item => item.id === characterId);
    return { id: characterId, name: character?.name || "角色" };
}

function cleanToolString(value: unknown, maxLength: number): string {
    return String(value ?? "")
        .replace(/\u0000/g, "")
        .trim()
        .slice(0, maxLength);
}

function cleanToolMultiline(value: unknown, maxLength: number): string {
    return cleanToolString(value, maxLength)
        .replace(/\r\n?/g, "\n")
        .replace(/\\n/g, "\n")
        .replace(/\n{5,}/g, "\n\n\n\n");
}

function boolArg(value: unknown): boolean {
    if (typeof value === "boolean") return value;
    const text = cleanToolString(value, 24).toLowerCase();
    return text === "true" || text === "1" || text === "yes" || text === "y" || text === "匿名";
}

function numberArg(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
}

function clipToolText(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

function serializeNoteList(notes: NoteWallNote[], limit: number, sort: string): string {
    const sorted = [...notes].filter(note => !note.deletedAt);
    if (sort === "hot") {
        sorted.sort((a, b) => (b.commentCount - a.commentCount) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } else if (sort === "all") {
        sorted.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    } else {
        sorted.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    return JSON.stringify({
        notes: sorted.slice(0, limit).map(note => ({
            noteId: note.id,
            authorName: note.authorName,
            createdAt: note.createdAt,
            title: note.summary,
            bodyPreview: clipToolText(note.body || note.summary, 180),
            commentCount: note.commentCount,
        })),
    });
}

async function executeNoteWallListTool(args: Record<string, unknown>): Promise<ToolResult> {
    const limit = numberArg(args.limit, 1, 30, 20);
    const sort = cleanToolString(args.sort, 20);
    const normalizedSort = sort === "hot" || sort === "all" ? sort : "latest";
    const { notes } = await loadNoteWall();
    return {
        name: "檢視便籤列表",
        success: true,
        data: truncate(serializeNoteList(notes, limit, normalizedSort)),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已檢視便籤列表",
    };
}

async function executeNoteWallDetailTool(args: Record<string, unknown>): Promise<ToolResult> {
    const noteId = cleanToolString(args.noteId ?? args.note_id ?? args.id, 120);
    if (!noteId) {
        return {
            name: "檢視便籤詳情及評論",
            success: false,
            error: "缺少 noteId 引數",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "缺少便籤 noteId",
        };
    }

    const commentLimit = numberArg(args.commentLimit ?? args.comment_limit, 1, 30, 20);
    const { notes } = await loadNoteWall();
    const note = notes.find(item => item.id === noteId && !item.deletedAt);
    if (!note) {
        return {
            name: "檢視便籤詳情及評論",
            success: false,
            error: "未找到這張便籤",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "未找到這張便籤",
        };
    }

    const commentData = await noteWallFetchJson<NoteWallCommentsResponse>(
        `/api/notewall/comments?noteId=${encodeURIComponent(noteId)}`,
        { cache: "no-store" },
    );
    const comments = (commentData.comments ?? []).filter(comment => !comment.deletedAt).slice(-commentLimit);
    return {
        name: "檢視便籤詳情及評論",
        success: true,
        data: truncate(JSON.stringify({
            note: {
                noteId: note.id,
                authorName: note.authorName,
                createdAt: note.createdAt,
                title: note.summary,
                body: note.body || note.summary,
                commentCount: note.commentCount,
            },
            comments: comments.map(comment => ({
                commentId: comment.id,
                authorName: comment.authorName,
                createdAt: comment.createdAt,
                body: comment.body,
            })),
        })),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已檢視便籤詳情",
    };
}

async function executeNoteWallCreateNoteTool(args: Record<string, unknown>, characterId: string): Promise<ToolResult> {
    const character = getCurrentCharacter(characterId);
    const body = cleanToolMultiline(args.body ?? args.content ?? args.text, 3000);
    const summary = cleanToolString(args.summary ?? args.title ?? args.heading ?? body.slice(0, 48), 80);
    if (!body && !summary) {
        return {
            name: "傳送便籤",
            success: false,
            error: "缺少 body 或 summary 引數",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "便籤內容為空，未傳送",
        };
    }

    const size = normalizeNoteWallSize(args.size) as NoteWallSize;
    const { board, notes } = await loadNoteWall();
    const placement = findNoteWallPlacement(notes, board, size);
    const data = await noteWallFetchJson<NoteWallNoteResponse>("/api/notewall/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            authorType: "character",
            authorId: character.id,
            actorId: character.id,
            authorName: cleanToolString(args.authorName ?? args.author_name ?? args.signature ?? args.name, 80) || character.name,
            summary: summary || clipToolText(body, 48),
            body: body || summary,
            x: placement.x,
            y: placement.y,
            size,
            paper: cleanToolString(args.paper, 32) || "plain",
            tape: cleanToolString(args.tape, 32) || "none",
            font: cleanToolString(args.font, 32) || "default",
            rawCss: "",
            isAnonymous: boolArg(args.isAnonymous ?? args.is_anonymous ?? args.anonymous),
        }),
    });
    if (!data.note) throw new Error(data.error || "便籤建立失敗");
    recordNoteWallNoteEvent({
        characterId: character.id,
        characterName: character.name,
        note: data.note,
    });

    return {
        name: "傳送便籤",
        success: true,
        data: `便籤傳送成功：noteId=${data.note.id}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已傳送便籤",
    };
}

async function executeNoteWallCreateCommentTool(args: Record<string, unknown>, characterId: string): Promise<ToolResult> {
    const character = getCurrentCharacter(characterId);
    const noteId = cleanToolString(args.noteId ?? args.note_id ?? args.id, 120);
    const body = cleanToolMultiline(args.body ?? args.comment ?? args.text, 1200);
    if (!noteId || !body) {
        return {
            name: "傳送便籤評論",
            success: false,
            error: "缺少 noteId 或 body 引數",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "評論引數不完整，未傳送",
        };
    }

    const data = await noteWallFetchJson<NoteWallCommentResponse>("/api/notewall/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            noteId,
            authorId: character.id,
            actorId: character.id,
            authorName: cleanToolString(args.authorName ?? args.author_name ?? args.signature ?? args.name, 80) || character.name,
            body,
            isAnonymous: boolArg(args.isAnonymous ?? args.is_anonymous ?? args.anonymous),
        }),
    });
    if (!data.comment) throw new Error(data.error || "評論建立失敗");
    recordNoteWallCommentEvent({
        characterId: character.id,
        characterName: character.name,
        comment: data.comment,
    });

    return {
        name: "傳送便籤評論",
        success: true,
        data: `評論傳送成功：commentId=${data.comment.id}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已傳送便籤評論",
    };
}

async function executeMemoryWriteTool(
    args: Record<string, unknown>,
    capability: InternalCapabilityConfig,
    context?: ToolExecutionContext,
): Promise<ToolResult> {
    if (!isSupportedChatToolContext(context) || !context.sessionId) {
        return {
            name: "寫入記憶",
            success: false,
            error: "當前場景暫不支援寫入記憶",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "當前場景暫不支援寫入記憶",
        };
    }

    const content = String(args.content ?? "").trim();
    if (!content) {
        return {
            name: "寫入記憶",
            success: false,
            error: "缺少 content 引數",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "記憶內容為空，未寫入",
        };
    }
    if (content.length > 240) {
        return {
            name: "寫入記憶",
            success: false,
            error: "記憶內容過長，請精簡後再寫入",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "記憶內容過長，未寫入",
        };
    }

    const importance = clampImportance(args.importance);
    const reason = String(args.reason ?? "").trim() || undefined;

    const duplicate = await isDuplicateLongTermMemory(context.characterId, content);
    if (duplicate) {
        return {
            name: "寫入記憶",
            success: true,
            data: "這條長期記憶已存在，未重複寫入。",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "這條記憶已存在，未重複寫入",
        };
    }

    const request: MemoryWriteRequest = {
        capabilityId: MEMORY_WRITE_CAPABILITY_ID,
        sessionId: context.sessionId,
        characterId: context.characterId,
        content,
        importance,
        ...(reason ? { reason } : {}),
    };

    if (capability.mode === "confirm") {
        return {
            name: "寫入記憶",
            success: true,
            data: "這條記憶需要使用者確認後才會寫入。",
            continueConversation: false,
            persistToHistory: false,
            pendingApproval: true,
            pendingRequest: request,
            userNotice: "對方想記住一件事，等待你確認",
        };
    }

    const saved = await persistMemoryWriteRequest(request, { approvedByUser: false });
    if (!saved.success) return saved;

    return {
        ...saved,
        userNotice: saved.userNotice || "已寫入長期記憶",
        continueConversation: false,
        persistToHistory: false,
    };
}

async function executeTimedWakeTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(TIMED_WAKE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: "稍後主動聯絡",
            success: false,
            error: "稍後主動聯絡能力未啟用",
            userNotice: "稍後主動聯絡能力未啟用",
        };
    }

    if (!context?.sessionId || !context.characterId || context.appId !== "chat" || context.sourceEngine !== "chat") {
        return {
            name: "稍後主動聯絡",
            success: false,
            error: "當前場景暫不支援稍後主動聯絡",
            userNotice: "當前場景暫不支援稍後主動聯絡",
        };
    }

    const intent = cleanToolString(call.args.intent, 300);
    if (!intent) {
        return {
            name: "稍後主動聯絡",
            success: false,
            error: "缺少 intent 引數",
            userNotice: "缺少主動聯絡的目的",
        };
    }

    const delayMinutes = numberArg(call.args.delayMinutes ?? call.args.delay_minutes, 1, 10080, 15);
    const now = Date.now();
    const schedule = {
        id: makeTimedWakeId(context.sessionId),
        sessionId: context.sessionId,
        characterId: context.characterId,
        createdAt: now,
        fireAt: now + delayMinutes * 60 * 1000,
        delayMinutes,
        intent,
    };
    saveTimedWakeSchedule(schedule);
    // 離線推送兜底：到點時 App 被殺也能由服務端接管生成（動態引入避免模組環）
    void import("./push-bailout-client").then(m => m.armTimedWakeBailout(schedule)).catch(() => undefined);

    return {
        name: "稍後主動聯絡",
        success: true,
        data: `已設定稍後主動聯絡：約 ${delayMinutes} 分鐘後到點。\n目的：${intent}`,
        userNotice: `已設定 ${delayMinutes} 分鐘後主動聯絡`,
    };
}

function clampImportance(value: unknown): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return 0.8;
    return Math.max(0, Math.min(1, parsed));
}

function normalizeMemoryContent(text: string): string {
    return text
        .toLowerCase()
        .replace(/[，。！？；：、,.!?:;\s]+/g, "")
        .trim();
}

async function isDuplicateLongTermMemory(characterId: string, content: string): Promise<boolean> {
    const entries = await loadMemoryEntriesByType(characterId, "long_term");
    const recent = entries.slice(-20);
    const normalized = normalizeMemoryContent(content);
    return recent.some(entry => normalizeMemoryContent(entry.content) === normalized);
}

async function persistMemoryWriteRequest(
    request: MemoryWriteRequest,
    options?: { approvedByUser?: boolean },
): Promise<ToolResult> {
    const duplicate = await isDuplicateLongTermMemory(request.characterId, request.content);
    if (duplicate) {
        return {
            name: "寫入記憶",
            success: true,
            data: "這條長期記憶已存在，未重複寫入。",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "這條記憶已存在，未重複寫入",
        };
    }

    const now = new Date().toISOString();
    const entry: MemoryEntry = {
        id: `mem_lt_manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId: request.characterId,
        sourceApp: "chat",
        type: "long_term",
        content: request.content,
        importance: request.importance,
        createdAt: now,
        updatedAt: now,
        metadata: {
            origin: "ai_tool",
            sessionId: request.sessionId,
            ...(request.reason ? { reason: request.reason } : {}),
            ...(options?.approvedByUser ? { approvedByUser: true } : {}),
        },
    };

    await saveMemoryEntry(entry);

    return {
        name: "寫入記憶",
        success: true,
        data: `記憶寫入成功：${request.content}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: options?.approvedByUser ? "已寫入長期記憶" : "已自動寫入長期記憶",
    };
}

export async function approveMemoryWriteRequest(request: MemoryWriteRequest): Promise<ToolResult> {
    return persistMemoryWriteRequest(request, { approvedByUser: true });
}

// ── ZIP media extraction ─────────────────────

const MEDIA_EXTENSIONS = /\.(png|jpe?g|gif|webp|mp3|wav|ogg|flac|mp4|webm|mkv|pdf)$/i;
const MIME_FROM_EXT: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac",
    mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska",
    pdf: "application/pdf",
};

async function extractMediaFromZip(blob: Blob): Promise<{ attachments: MediaAttachment[]; summary: string } | null> {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(blob);
    const attachments: MediaAttachment[] = [];
    const summaries: string[] = [];
    for (const [filename, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const extMatch = filename.match(MEDIA_EXTENSIONS);
        if (!extMatch) continue;
        const ext = extMatch[1].toLowerCase();
        const mime = MIME_FROM_EXT[ext] || "application/octet-stream";
        const { category } = detectMediaType("", mime);
        const bytes = await entry.async("uint8array");
        const fileBlob = new Blob([bytes as unknown as BlobPart], { type: mime });
        const ref = await storeMediaBlob(fileBlob, mime, category);
        attachments.push({ type: category, url: ref, title: filename });
        summaries.push(`[${category}: ${filename}]`);
    }
    return attachments.length > 0 ? { attachments, summary: summaries.join(", ") } : null;
}

async function sniffBlobType(blob: Blob): Promise<{ mime: string; category: "audio" | "image" | "video" | "file"; isZip: boolean }> {
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (header[0] === 0x50 && header[1] === 0x4B && header[2] === 0x03 && header[3] === 0x04) {
        return { mime: "application/zip", category: "file", isZip: true };
    }
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4E && header[3] === 0x47) {
        return { mime: "image/png", category: "image", isZip: false };
    }
    if (header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF) {
        return { mime: "image/jpeg", category: "image", isZip: false };
    }
    if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46) {
        return { mime: "image/gif", category: "image", isZip: false };
    }
    if (header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46) {
        if (header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50) {
            return { mime: "image/webp", category: "image", isZip: false };
        }
        if (header[8] === 0x57 && header[9] === 0x41 && header[10] === 0x56 && header[11] === 0x45) {
            return { mime: "audio/wav", category: "audio", isZip: false };
        }
    }
    if (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) {
        return { mime: "audio/mpeg", category: "audio", isZip: false };
    }
    if (header[0] === 0xFF && (header[1] === 0xFB || header[1] === 0xF3 || header[1] === 0xF2)) {
        return { mime: "audio/mpeg", category: "audio", isZip: false };
    }
    if (header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46) {
        return { mime: "application/pdf", category: "file", isZip: false };
    }
    return { mime: "application/octet-stream", category: "file", isZip: false };
}

// ── REST execution (direct or via proxy) ──────

const TEMPLATE_PLACEHOLDER_RE = /\{\{\{\s*([^{}\s]+)\s*\}\}\}|\{\{\s*([^{}\s]+)\s*\}\}/g;
const WHOLE_TEMPLATE_PLACEHOLDER_RE = /^\s*(?:\{\{\{\s*([^{}\s]+)\s*\}\}\}|\{\{\s*([^{}\s]+)\s*\}\})\s*$/;

type TemplateValueLookup = {
    found: boolean;
    value?: unknown;
    consumedKey?: string;
};

function resolveTemplateValue(values: Record<string, unknown>, key: string): TemplateValueLookup {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
        return { found: true, value: values[key], consumedKey: key };
    }

    const parts = key.split(".").filter(Boolean);
    if (parts.length <= 1 || !Object.prototype.hasOwnProperty.call(values, parts[0])) {
        return { found: false };
    }

    let current: unknown = values[parts[0]];
    for (const part of parts.slice(1)) {
        if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, part)) {
            return { found: false };
        }
        current = (current as Record<string, unknown>)[part];
    }

    return { found: true, value: current, consumedKey: parts[0] };
}

function stringifyTemplateValue(value: unknown, encodeForUrl = false): string {
    const text = typeof value === "string"
        ? value
        : value === null || value === undefined
            ? ""
            : typeof value === "object"
                ? JSON.stringify(value)
                : String(value);
    return encodeForUrl ? encodeURIComponent(text) : text;
}

function renderTemplateString(
    template: string,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
    options?: { encodeForUrl?: boolean },
): string {
    return template.replace(TEMPLATE_PLACEHOLDER_RE, (_match, rawKey: string | undefined, encodedKey: string | undefined) => {
        const key = (rawKey || encodedKey || "").trim();
        const resolved = resolveTemplateValue(values, key);
        if (!resolved.found) throw new Error(`工具模板缺少引數：${key}`);
        if (resolved.consumedKey) consumedKeys.add(resolved.consumedKey);
        return stringifyTemplateValue(resolved.value, rawKey ? false : options?.encodeForUrl);
    });
}

function renderBodyTemplateValue(
    value: unknown,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): unknown {
    if (typeof value === "string") {
        const whole = value.match(WHOLE_TEMPLATE_PLACEHOLDER_RE);
        if (whole) {
            const key = (whole[1] || whole[2] || "").trim();
            const resolved = resolveTemplateValue(values, key);
            if (!resolved.found) throw new Error(`請求體模板缺少引數：${key}`);
            if (resolved.consumedKey) consumedKeys.add(resolved.consumedKey);
            return resolved.value;
        }
        return renderTemplateString(value, values, consumedKeys);
    }

    if (Array.isArray(value)) {
        return value.map(item => renderBodyTemplateValue(item, values, consumedKeys));
    }

    if (value && typeof value === "object") {
        const rendered: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value)) {
            rendered[key] = renderBodyTemplateValue(child, values, consumedKeys);
        }
        return rendered;
    }

    return value;
}

function renderRestBodyTemplate(
    template: string,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): unknown {
    let parsed: unknown;
    try {
        parsed = JSON.parse(template);
    } catch {
        throw new Error("請求體模板不是有效 JSON");
    }
    return renderBodyTemplateValue(parsed, values, consumedKeys);
}

function renderRestHeaders(
    headers: Record<string, string>,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): Record<string, string> {
    const rendered: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
        rendered[key] = renderTemplateString(value, values, consumedKeys);
    }
    return rendered;
}

// ── Built-in web search / web reader ──────────
// 免 Key 搜尋（DuckDuckGo / Bing HTML 經伺服器代理）＋ Jina Reader 讀頁。
// 設計原則：查得到就給真內容；被登入牆/反爬擋下或查無結果時明確回報失敗，
// 並在結果裡要求模型誠實說看不到，禁止編造沒看過的內容。

const WEB_HONESTY_NOTE = "只能根據上面實際抓到的內容回答；上面沒寫的不要編造。若內容不足以回答，就誠實告訴使用者你看不到/查不到，請對方貼連結或截圖，禁止假裝看過。";

const WEB_FETCH_HEADERS: Record<string, string> = {
    "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
};

function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;|&apos;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function stripHtmlTags(html: string): string {
    return decodeHtmlEntities(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
}

type WebSearchHit = { title: string; url: string; snippet: string };

function resolveSearchResultUrl(rawHref: string): string {
    const href = decodeHtmlEntities(rawHref.trim());
    try {
        const parsed = new URL(href, "https://html.duckduckgo.com");
        // DuckDuckGo 跳轉連結：//duckduckgo.com/l/?uddg=<encoded real url>
        const uddg = parsed.searchParams.get("uddg");
        if (uddg) return uddg;
        // Bing 跳轉連結：/ck/a?...&u=a1<base64url>
        const u = parsed.searchParams.get("u");
        if (parsed.hostname.endsWith("bing.com") && u && u.startsWith("a1")) {
            try {
                const b64 = u.slice(2).replace(/-/g, "+").replace(/_/g, "/");
                return atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
            } catch { /* fall through */ }
        }
        return parsed.toString();
    } catch {
        return href;
    }
}

function parseDuckDuckGoResults(html: string): WebSearchHit[] {
    const hits: WebSearchHit[] = [];
    const linkPattern = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetPattern = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/gi;
    const snippets: string[] = [];
    let snippetMatch: RegExpExecArray | null;
    while ((snippetMatch = snippetPattern.exec(html)) !== null) {
        snippets.push(stripHtmlTags(snippetMatch[1]));
    }
    let match: RegExpExecArray | null;
    while ((match = linkPattern.exec(html)) !== null && hits.length < 8) {
        const title = stripHtmlTags(match[2]);
        const url = resolveSearchResultUrl(match[1]);
        if (!title || !url.startsWith("http")) continue;
        hits.push({ title, url, snippet: snippets[hits.length] || "" });
    }
    // lite 版面：<a rel="nofollow" href="..." class='result-link'>
    if (hits.length === 0) {
        const litePattern = /<a[^>]+href="([^"]+)"[^>]+class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
        while ((match = litePattern.exec(html)) !== null && hits.length < 8) {
            const title = stripHtmlTags(match[2]);
            const url = resolveSearchResultUrl(match[1]);
            if (!title || !url.startsWith("http")) continue;
            hits.push({ title, url, snippet: "" });
        }
    }
    return hits;
}

function parseBraveResults(html: string): WebSearchHit[] {
    const hits: WebSearchHit[] = [];
    // Brave：<a href="..." class="result-header"> 或 <div class="snippet" data-type="web">
    const linkPattern = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>\s*<span[^>]*class="[^"]*snippet-title[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
    let match: RegExpExecArray | null;
    while ((match = linkPattern.exec(html)) !== null && hits.length < 8) {
        const url = resolveSearchResultUrl(match[1]);
        const title = stripHtmlTags(match[2]);
        if (!title || !url.startsWith("http")) continue;
        hits.push({ title, url, snippet: "" });
    }
    if (hits.length === 0) {
        // 備用：Ecosia/Brave 通用結果連結 <a class="result__a"> 已由 DDG 解析涵蓋；再試 <h2><a>
        const h2Pattern = /<h2[^>]*>\s*<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        while ((match = h2Pattern.exec(html)) !== null && hits.length < 8) {
            const url = resolveSearchResultUrl(match[1]);
            const title = stripHtmlTags(match[2]);
            if (!title || !url.startsWith("http")) continue;
            hits.push({ title, url, snippet: "" });
        }
    }
    return hits;
}

// Brave Search API（JSON）：https://api.search.brave.com/res/v1/web/search
// 回應形狀 { web: { results: [{ title, url, description }] } }。
// 免費方案每月 2000 次，需 Key；機房 IP 也能用（不像免費網頁版會被擋）。
function parseBraveApiResults(text: string): WebSearchHit[] {
    try {
        const data = JSON.parse(text);
        const results = Array.isArray(data?.web?.results) ? data.web.results : [];
        return results
            .map((r: { title?: unknown; url?: unknown; description?: unknown }) => ({
                title: String(r?.title ?? "").trim(),
                url: String(r?.url ?? "").trim(),
                snippet: String(r?.description ?? "").trim(),
            }))
            .filter((hit) => hit.title && hit.url.startsWith("http"));
    } catch {
        return [];
    }
}

function parseBingResults(html: string): WebSearchHit[] {
    const hits: WebSearchHit[] = [];
    const blocks = html.split(/<li class="b_algo"/i).slice(1);
    for (const block of blocks) {
        if (hits.length >= 8) break;
        const linkMatch = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
        if (!linkMatch) continue;
        const title = stripHtmlTags(linkMatch[2]);
        const url = resolveSearchResultUrl(linkMatch[1]);
        if (!title || !url.startsWith("http")) continue;
        const snippetMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
        hits.push({ title, url, snippet: snippetMatch ? stripHtmlTags(snippetMatch[1]) : "" });
    }
    return hits;
}

async function executeWebSearchTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    const rawQuery = String(args.query ?? args.q ?? args.keyword ?? "").trim();
    if (!rawQuery) {
        return { name: tool.name, success: false, error: "缺少搜尋關鍵詞 query。請用平台+ID+暱稱再搜一次；不要在沒搜尋的情況下假裝看過對方帳號。" };
    }
    const mentionsXiaohongshu = /小紅書|小红书|xiaohongshu|rednote/i.test(rawQuery);
    const queries = mentionsXiaohongshu && !/site:/i.test(rawQuery)
        ? [`${rawQuery} site:xiaohongshu.com`, rawQuery]
        : [rawQuery];

    const sources: Array<{ label: string; buildUrl: (q: string) => string; parse: (html: string) => WebSearchHit[] }> = [
        { label: "Brave", buildUrl: q => `https://search.brave.com/search?q=${encodeURIComponent(q)}`, parse: parseBraveResults },
        { label: "DuckDuckGo", buildUrl: q => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, parse: parseDuckDuckGoResults },
        { label: "Bing", buildUrl: q => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=zh-Hant`, parse: parseBingResults },
        { label: "Ecosia", buildUrl: q => `https://www.ecosia.org/search?q=${encodeURIComponent(q)}`, parse: parseBraveResults },
        { label: "DuckDuckGo Lite", buildUrl: q => `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, parse: parseDuckDuckGoResults },
    ];

    let lastError = "";
    // Brave Search API 優先（需在 API 設定頁填入免費 Key）：正規 API 不擋機房 IP。
    // 沒 Key 時跳過，沿用下方免費網頁搜尋。
    let braveApiKey = "";
    try {
        braveApiKey = (typeof localStorage !== "undefined" ? localStorage.getItem("float_brave_search_api_key") || "" : "").trim();
    } catch { /* ignore */ }
    if (braveApiKey) {
        for (const query of queries) {
            try {
                throwIfAborted(signal);
                const res = await proxyFetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=10&search_lang=zh-hant&text_decorations=false`, { method: "GET", headers: { "X-Subscription-Token": braveApiKey, "Accept": "application/json" }, signal, timeoutMs: 30_000 });
                if (res.status < 200 || res.status >= 300) {
                    lastError = `Brave API HTTP ${res.status}`;
                    continue;
                }
                const hits = parseBraveApiResults(res.text);
                if (hits.length === 0) {
                    lastError = "Brave API 無結果";
                    continue;
                }
                const lines = hits.map((hit, index) => [
                    `${index + 1}. ${hit.title}`,
                    `   連結：${hit.url}`,
                    hit.snippet ? `   摘要：${hit.snippet.slice(0, 300)}` : "",
                ].filter(Boolean).join("\n"));
                return {
                    name: tool.name,
                    success: true,
                    data: [
                        `以下是「${query}」的實際搜尋結果（來源：Brave API）：`,
                        ...lines,
                        "",
                        "下一步：用「檢視網頁」打開最相關的連結讀取正文後再回覆使用者，不要只憑標題猜內容。",
                        WEB_HONESTY_NOTE,
                    ].join("\n"),
                };
            } catch (err) {
                if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
                lastError = err instanceof Error ? err.message : String(err);
            }
        }
    }
    for (const query of queries) {
        for (const source of sources) {
            try {
                throwIfAborted(signal);
                const res = await proxyFetch(source.buildUrl(query), { method: "GET", headers: WEB_FETCH_HEADERS, signal, timeoutMs: 30_000 });
                if (res.status < 200 || res.status >= 300) {
                    lastError = `${source.label} HTTP ${res.status}`;
                    continue;
                }
                const hits = source.parse(res.text);
                if (hits.length === 0) {
                    lastError = `${source.label} 無結果（可能被反爬擋下）`;
                    continue;
                }
                const lines = hits.map((hit, index) => [
                    `${index + 1}. ${hit.title}`,
                    `   連結：${hit.url}`,
                    hit.snippet ? `   摘要：${hit.snippet.slice(0, 300)}` : "",
                ].filter(Boolean).join("\n"));
                return {
                    name: tool.name,
                    success: true,
                    data: [
                        `以下是「${query}」的實際搜尋結果（來源：${source.label}）：`,
                        ...lines,
                        "",
                        "下一步：用「檢視網頁」打開最相關的連結讀取正文後再回覆使用者，不要只憑標題猜內容。",
                        WEB_HONESTY_NOTE,
                    ].join("\n"),
                };
            } catch (err) {
                if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
                lastError = err instanceof Error ? err.message : String(err);
            }
        }
    }

    return {
        name: tool.name,
        success: false,
        error: `搜尋「${rawQuery}」失敗或查無結果（${lastError || "搜尋引擎無回應"}）。請誠實告訴使用者你查不到，請對方貼連結或截圖；不要編造沒看過的內容。`,
    };
}

function detectBlockedPage(url: string, text: string): string | null {
    const trimmed = text.trim();
    if (trimmed.length < 120) return "抓到的內容太少，頁面可能需要登入或被擋下";
    const head = trimmed.slice(0, 4000);
    const strongPatterns: Array<[RegExp, string]> = [
        [/just a moment|attention required|cloudflare|verify you are human|captcha|安全驗證|安全验证|人機驗證|人机验证/i, "頁面要求人機驗證"],
        [/access denied|403 forbidden|request blocked|訪問被拒|访问被拒绝/i, "頁面拒絕存取"],
        [/page not found|頁面不存在|页面不存在|內容不存在|内容不存在|該頁面無法顯示|该页面无法显示/i, "頁面不存在"],
    ];
    for (const [pattern, reason] of strongPatterns) {
        if (pattern.test(head)) return reason;
    }
    const isXiaohongshu = /xiaohongshu\.com/i.test(url);
    const loginWall = /登入後查看|登录后查看|請先登入|请先登录|登入查看更多|登录查看更多|掃碼登入|扫码登录|login to view|sign in to continue/i.test(head);
    if (loginWall && (isXiaohongshu || trimmed.length < 1500)) {
        return "頁面被登入牆擋下（小紅書等平台常要求登入才能看）";
    }
    return null;
}

// ── 小紅書公開頁直抓 ──────────────────────────
// 實測（2026-12-12）：xhslink 分享短連結與主頁 URL 用手機 UA 經伺服器代理
// 直接抓，SSR HTML 內含公開筆記/主頁資料（noteData、nickname、redId、
// 筆記標題清單），不需登入、不需 Cookie。桌面版 explore 頁會跳登入牆、
// 無 xsec_token 的筆記頁回「暫時無法瀏覽」，這兩種抓不到就誠實回報。
// Jina Reader 對 xhslink 也能抓，但免費版有 per-IP 限流（429），
// Vercel 共用 IP 容易觸發，故小紅書連結優先直抓，Jina 只作備援。

function isXiaohongshuUrl(url: string): boolean {
    return /(^|\.)(xhslink\.com|xiaohongshu\.com|rednote\.com)/i.test(url);
}

function extractJsonStringField(html: string, field: string): string {
    const match = new RegExp(`"${field}":"((?:\\\\.|[^"\\\\])*)"`).exec(html);
    if (!match) return "";
    try {
        return String(JSON.parse(`"${match[1]}"`)).trim();
    } catch {
        return match[1].replace(/\\n/g, "\n").replace(/\\u002F/gi, "/").trim();
    }
}

type WebReadResult = { text: string; coverUrl?: string; videoUrls?: string[]};

function parseXiaohongshuHtml(url: string, html: string): WebReadResult | null {
    if (!html || html.length < 500) return null;
    const lines: string[] = [];

    // 筆記頁（分享連結/discovery/item）：noteData 含標題、正文、作者
    const noteTitle = extractJsonStringField(html, "title");
    const noteDesc = extractJsonStringField(html, "desc");
    const nickName = extractJsonStringField(html, "nickName");
    if (noteDesc && noteTitle && !/^(小红书|小紅書|rednote)$/i.test(noteTitle)) {
        lines.push("【小紅書公開筆記】");
        if (nickName) lines.push(`作者：${nickName}`);
        lines.push(`標題：${noteTitle}`);
        lines.push(`正文：\n${noteDesc.slice(0, 4000)}`);
        const liked = extractJsonStringField(html, "likedCount");
        const comments = extractJsonStringField(html, "commentCount");
        if (liked) lines.push(`按讚數：${liked}`);
        if (comments) lines.push(`留言數：${comments}`);
        const durationMatch = /"duration":(\d{2,6})/.exec(html);
        if (durationMatch) lines.push(`影片長度：約 ${durationMatch[1]} 秒（只能看到文字資訊，看不到影片畫面）`);
        const imageCount = (html.match(/"imageScene":"H5_DTL"/g) || []).length;
        if (imageCount > 0) lines.push(`附圖：${imageCount} 張（只能看到文字資訊，看不到圖片內容）`);
        return { text: lines.join("\n") };
    }

    // 主頁：nickname / redId / meta 描述 / 筆記標題清單
    const nickname = extractJsonStringField(html, "nickname");
    const redId = extractJsonStringField(html, "redId");
    if (nickname || redId) {
        lines.push("【小紅書公開主頁】");
        if (nickname) lines.push(`暱稱：${nickname}`);
        if (redId) lines.push(`小紅書號：${redId}`);
        const metaDesc = /<meta name="description" content="([^"]+)"/i.exec(html);
        if (metaDesc) lines.push(decodeHtmlEntities(metaDesc[1]));
        const titles: string[] = [];
        const titlePattern = /class="reds-note-title"[^>]*>(?:<!--\[-->)?([^<]+)/gi;
        let titleMatch: RegExpExecArray | null;
        while ((titleMatch = titlePattern.exec(html)) !== null && titles.length < 20) {
            const title = decodeHtmlEntities(titleMatch[1]).trim();
            if (title && title.length <= 100 && !/[{};]/.test(title) && !titles.includes(title)) titles.push(title);
        }
        // SSR 首屏只渲染前幾篇，INITIAL_STATE 裡通常有更多筆記標題，一併合併
        const jsonTitlePattern = /"title":"((?:\\.|[^"\\])*)"/g;
        let jsonTitleMatch: RegExpExecArray | null;
        while ((jsonTitleMatch = jsonTitlePattern.exec(html)) !== null && titles.length < 20) {
            let title = jsonTitleMatch[1];
            try { title = String(JSON.parse(`"${jsonTitleMatch[1]}"`)); } catch { /* keep raw */ }
            title = title.trim();
            if (title && title.length <= 100 && !titles.includes(title)) titles.push(title);
        }
        if (titles.length > 0) {
            lines.push(`主頁上看得到的公開筆記標題（共 ${titles.length} 篇，只看得到標題，看不到內文）：`);
            titles.forEach((title, index) => lines.push(`${index + 1}. ${title}`));
            lines.push("想看某篇內文，請使用者貼該篇的分享連結（xhslink）再用檢視網頁打開。");
        }
        return { text: lines.join("\n") };
    }

    return null;
}

async function fetchXiaohongshuDirect(url: string, signal?: AbortSignal): Promise<WebReadResult | null> {
    // xhslink 用 http 會回 404，必須 https
    const target = url.replace(/^http:\/\/(?=xhslink\.com)/i, "https://");
    try {
        const res = await proxyFetch(target, {
            method: "GET",
            headers: { ...WEB_FETCH_HEADERS, "Accept": "text/html,application/xhtml+xml" },
            signal,
            timeoutMs: 30_000,
        });
        if (res.status < 200 || res.status >= 300) return null;
        return parseXiaohongshuHtml(target, res.text);
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return null;
    }
}

// ── Threads / IG / Facebook 公開連結直抓 ──────────
// 實測（2026-12-12，免登入、免 Cookie，只讀公開內容）：
// - Threads 公開貼文/主頁：crawler UA（facebookexternalhit）抓 SSR，
//   og:title=作者、og:description=貼文全文/主頁簡介與粉絲數。
// - IG 公開貼文/Reel/主頁：crawler UA 的 og:title/og:description 含
//   作者、按讚/留言數、日期與 caption（長 caption 可能截斷）；
//   主頁 meta description 含粉絲數與簡介。oEmbed 免 token 已不可用（回登入頁）。
// - FB 公開貼文/Reel/粉專：手機 UA 回精簡頁，og:description=貼文文字
//   （約 200 字截斷）、og:title 有時是全文（Reel）有時是作者名。
// 私人帳號/非公開貼文 og 只有平台名或「此帳號不公開」，解析回 null
// 走誠實失敗，不繞登入牆。圖片/影片畫面看不到，輸出會註明。

type SocialPlatform = "threads" | "instagram" | "facebook";

function detectSocialPlatform(url: string): SocialPlatform | null {
    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
    if (/(^|\.)threads\.(com|net)$/.test(host)) return "threads";
    if (/(^|\.)instagram\.com$/.test(host)) return "instagram";
    if (/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/.test(host)) return "facebook";
    return null;
}

function extractMetaContent(html: string, key: string): string {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
        new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["']`, "i"),
        new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["']`, "i"),
    ];
    for (const pattern of patterns) {
        const match = pattern.exec(html);
        if (match) return decodeHtmlEntities(match[1]).replace(/\u00a0/g, " ").trim();
    }
    return "";
}

function parseSocialHtml(platform: SocialPlatform, url: string, html: string): WebReadResult | null {
    if (!html || html.length < 300) return null;
    const ogTitle = extractMetaContent(html, "og:title");
    const ogDesc = extractMetaContent(html, "og:description");
    const metaDesc = extractMetaContent(html, "description");
    const twitterTitle = extractMetaContent(html, "twitter:title");
    const label = platform === "threads" ? "Threads" : platform === "instagram" ? "Instagram" : "Facebook";

    const genericTitles = /^(threads|instagram|facebook|log in|登入|登录)$/i;
    const isPrivate = /this account is private|此帳號不公開|此账号不公开|帳號不公開|账号不公开|content isn't available|內容目前無法顯示|内容目前无法显示/i.test(`${ogTitle} ${ogDesc} ${metaDesc}`);
    if (isPrivate) return null;
    if (!ogDesc && !metaDesc && (!ogTitle || genericTitles.test(ogTitle))) return null;
    if (genericTitles.test(ogTitle) && !ogDesc) return null;

    const isProfile = platform === "threads"
        ? /\/@[^/]+\/?$/.test(new URL(url).pathname)
        : platform === "instagram"
            ? /^\/[A-Za-z0-9_.]+\/?$/.test(new URL(url).pathname) && !/^\/(p|reel|reels|stories|explore)\//.test(new URL(url).pathname)
            : !/\/(posts|reel|videos|photo|watch|share)\b/.test(new URL(url).pathname);

    const lines: string[] = [`【${label} 公開${isProfile ? "主頁" : "貼文"}】`];
    const desc = ogDesc || metaDesc;

    if (platform === "instagram" && !isProfile) {
        // og:title 形如「作者 在 Instagram: "caption"」，caption 通常比 og:description 完整
        const captionMatch = /:\s*"([\s\S]+)"\s*$/.exec(ogTitle);
        const authorMatch = /^(.+?)\s+在 Instagram/.exec(ogTitle) || /^(.+?)\s*\(@/.exec(twitterTitle);
        if (authorMatch) lines.push(`作者：${authorMatch[1].trim()}`);
        if (desc) lines.push(`互動/日期資訊：${desc.slice(0, 300)}`);
        const caption = captionMatch ? captionMatch[1].trim() : "";
        if (caption) lines.push(`貼文文字：\n${caption.slice(0, 4000)}`);
        else if (desc) lines.push(`貼文文字（可能截斷）：\n${desc.slice(0, 2000)}`);
    } else if (platform === "facebook" && !isProfile) {
        // og:title 有時是 Reel 全文、有時只是作者名；取較長者當正文
        const titleIsBody = ogTitle.length > 80;
        if (!titleIsBody && ogTitle) lines.push(`作者/專頁：${ogTitle}`);
        const body = titleIsBody && ogTitle.length >= desc.length ? ogTitle : desc;
        if (body) lines.push(`貼文文字${/\.\.\.$|…$/.test(body.trim()) ? "（平台只給摘要，後面截斷）" : ""}：\n${body.slice(0, 4000)}`);
        if (titleIsBody && desc && desc !== body && !body.startsWith(desc.slice(0, 60))) {
            lines.push(`摘要：${desc.slice(0, 500)}`);
        }
    } else {
        if (ogTitle && !genericTitles.test(ogTitle)) lines.push(isProfile ? `帳號：${ogTitle}` : `作者：${ogTitle}`);
        const profileDesc = platform === "instagram" && metaDesc.length > desc.length ? metaDesc : desc;
        if (profileDesc) lines.push(`${isProfile ? "簡介/概況" : "貼文文字"}：\n${profileDesc.slice(0, 4000)}`);
    }

    if (lines.length < 2) return null;
    lines.push("（只能看到上面的文字資訊，看不到圖片與影片畫面；留言區內容也看不到。）");
    if (isProfile) lines.push("想看某篇貼文內文，請使用者貼該篇貼文連結再用檢視網頁打開。");
    return { text: lines.join("\n") };
}

async function fetchSocialDirect(platform: SocialPlatform, url: string, signal?: AbortSignal): Promise<WebReadResult | null> {
    const crawlerUa = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
    const mobileUa = WEB_FETCH_HEADERS["User-Agent"];
    // FB 手機 UA 回精簡頁最穩；Threads/IG crawler UA 的 og 最完整
    const uas = platform === "facebook" ? [mobileUa, crawlerUa] : [crawlerUa, mobileUa];
    for (const ua of uas) {
        try {
            const res = await proxyFetch(url, {
                method: "GET",
                headers: { ...WEB_FETCH_HEADERS, "User-Agent": ua, "Accept": "text/html,application/xhtml+xml" },
                signal,
                timeoutMs: 30_000,
            });
            if (res.status < 200 || res.status >= 300) continue;
            const parsed = parseSocialHtml(platform, url, res.text);
            if (parsed) return parsed;
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        }
    }
    return null;
}


// ── 抖音（大陸版）公開影片直抓 ──────────────────
// 實測（2026-12-12）：v.douyin.com 分享短連結與 douyin.com/video/<id>
// 用 Googlebot UA 經代理抓，302 到桌面影片頁，SSR meta 含文案
// （description：文案 - 作者於日期發布，收穫 X 個喜歡）、
// lark:url:video_title / video_cover_image_url（封面）、JSON-LD
// VideoObject（duration、uploadDate、thumbnailUrl）。手機 UA 只回
// CSR 殼與空描述；aweme detail API 無簽名回 403，拿不到影片直鏈，
// 故抖音只能文案+封面。國際版 TikTok 不在此列。
function isDouyinUrl(url: string): boolean {
try {
const host = new URL(url).hostname.toLowerCase();
return /(^|\.)(douyin\.com|iesdouyin\.com)$/.test(host);
} catch { return false;}
}

function parseDouyinHtml(html: string): WebReadResult | null {
if (!html || html.length < 500) return null;
const desc = extractMetaContent(html, "description");
const title = extractMetaContent(html, "lark:url:video_title");
const coverUrl = extractMetaContent(html, "lark:url:video_cover_image_url");
if (!desc || /^于\d{8}发布在抖音/.test(desc)) return null;
const lines: string[] = [""];
if (title) lines.push(`標題/文案：${title.replace(/\s*-\s*抖音$/, "")}`);
lines.push(`資訊：${desc}`);
const durationMatch = /"duration":"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?"/.exec(html);
if (durationMatch) {
const secs = Number(durationMatch[1] || 0) * 3600 + Number(durationMatch[2] || 0) * 60 + Number(durationMatch[3] || 0);
if (secs > 0) lines.push(`影片長度：約 ${secs} 秒`);
}
lines.push("（這是抖音影片，下面會附上封面圖供你看畫面；影片本體看不到，只能依文案與封面回答，不要編造影片內容、笑點或台詞。）");
return { text: lines.join("\n"), coverUrl: coverUrl || undefined};
}

async function fetchDouyinDirect(url: string, signal?: AbortSignal): Promise<WebReadResult | null> {
const uas = [
"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
"facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
];
for (const ua of uas) {
try {
const res = await proxyFetch(url, {
method: "GET",
headers: {...WEB_FETCH_HEADERS, "User-Agent": ua, "Accept": "text/html,application/xhtml+xml"},
signal,
timeoutMs: 30_000,
});
if (res.status < 200 || res.status >= 300) continue;
const parsed = parseDouyinHtml(res.text);
if (parsed) return parsed;
} catch (err) {
if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
}
}
return null;
}

// 封面圖經代理下載存成媒體附件；chat-engine 在開啟圖片辨識時會把
// mediaAttachments 的圖片餵給模型看。失敗就只回文字，不擋主流程。
async function fetchCoverAttachment(coverUrl: string, title: string, signal?: AbortSignal): Promise<MediaAttachment | null> {
try {
const res = await proxyFetch(coverUrl, { method: "GET", headers: WEB_FETCH_HEADERS, signal, timeoutMs: 30_000});
if (res.status < 200 || res.status >= 300) return null;
const parsed = JSON.parse(res.text) as { _binary?: boolean; contentType?: string; data?: string};
if (!parsed._binary ||!parsed.data || parsed.data.length > 4_500_000) return null;
const ct = (parsed.contentType || "image/jpeg").toLowerCase();
if (!ct.startsWith("image/")) return null;
const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
const ref = await storeMediaBlob(new Blob([raw], { type: ct}), ct, "image");
return { type: "image", url: ref, title};
} catch (err) {
if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
return null;
}
}

// 小紅書影片直鏈 CDN 有 CORS（Access-Control-Allow-Origin: *，實測），
// 瀏覽器端用 <video>+canvas 抽關鍵幀給模型看畫面。抖音/IG/Threads
// 拿不到直鏈，無法抽幀，只能封面。抽幀失敗回空陣列，走封面備援。
async function extractVideoFrames(videoUrls: string[], signal?: AbortSignal): Promise<MediaAttachment[]> {
if (typeof document === "undefined") return [];
// 低清晰度優先（檔案小、載入快）；實測高清 masterUrl 可能 404
const sorted = [...videoUrls].sort((a, b) => a.length - b.length);
for (const src of sorted.slice(0, 3)) {
try {
const frames = await extractFramesFromUrl(src, signal);
if (frames.length > 0) return frames;
} catch (err) {
if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
}
}
return [];
}

async function extractFramesFromUrl(src: string, signal?: AbortSignal): Promise<MediaAttachment[]> {
const video = document.createElement("video");
video.crossOrigin = "anonymous";
video.muted = true;
video.playsInline = true;
video.preload = "auto";
const waitEvent = (name: string, timeoutMs: number) => new Promise<void>((resolve, reject) => {
const timer = setTimeout(() => { cleanup(); reject(new Error("timeout"));}, timeoutMs);
const onEvent = () => { cleanup(); resolve();};
const onError = () => { cleanup(); reject(new Error("video error"));};
const cleanup = () => {
clearTimeout(timer);
video.removeEventListener(name, onEvent);
video.removeEventListener("error", onError);
};
video.addEventListener(name, onEvent);
video.addEventListener("error", onError);
});
try {
video.src = src;
await waitEvent("loadedmetadata", 15_000);
const duration = Number.isFinite(video.duration) && video.duration > 0? video.duration: 0;
if (!duration ||!video.videoWidth) return [];
const fractions = duration <= 6? [0.2, 0.5, 0.8]: [0.08, 0.3, 0.52, 0.74, 0.92];
const canvas = document.createElement("canvas");
const scale = Math.min(1, 480 / video.videoWidth);
canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
const ctx = canvas.getContext("2d");
if (!ctx) return [];
const frames: MediaAttachment[] = [];
for (const fraction of fractions) {
throwIfAborted(signal);
video.currentTime = Math.min(duration - 0.05, Math.max(0.05, duration * fraction));
await waitEvent("seeked", 8_000);
ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.72));
if (!blob) continue;
const ref = await storeMediaBlob(blob, "image/jpeg", "image");
frames.push({ type: "image", url: ref, title: `影片關鍵幀 ${Math.round(fraction * 100)}%`});
}
return frames;
} finally {
video.removeAttribute("src");
video.load();
}
}

async function webReadResultToToolResult(tool: RestToolConfig, url: string, result: WebReadResult, signal?: AbortSignal): Promise<ToolResult> {
const attachments: MediaAttachment[] = [];
if (result.videoUrls?.length) {
attachments.push(...await extractVideoFrames(result.videoUrls, signal));
}
if (result.coverUrl) {
const cover = await fetchCoverAttachment(result.coverUrl, "封面圖", signal);
if (cover) attachments.unshift(cover);
}
const frameNote = attachments.length > 0
? `\n（已附上 ${attachments.length} 張圖片：${result.videoUrls?.length? "封面與影片關鍵幀": "封面/貼文圖"}，請結合圖片畫面與上面文案回答；圖片沒拍到的部分不要編造。）`
: "\n（封面圖抓取失敗，你只看到文字，禁止編造畫面內容。）";
return {
name: tool.name,
success: true,
data: `以下是實際打開 ${url} 抓到的公開內容：\n\n${result.text ?? ""}${frameNote}\n\n${WEB_HONESTY_NOTE}`,
mediaAttachments: attachments.length? attachments: undefined,
};
}

async function executeWebReaderTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    let url = String(args.url ?? args.link ?? "").trim();
    if (!url) {
        return { name: tool.name, success: false, error: "缺少網頁 URL。沒有連結時先用「網頁搜尋」依 ID/暱稱搜尋，不要假裝看過。" };
    }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
        throwIfAborted(signal);

        // Threads/IG/Facebook 公開連結優先伺服器直抓解析 og meta（免登入、免 Cookie）
        const socialPlatform = detectSocialPlatform(url);
        if (socialPlatform) {
            const direct = await fetchSocialDirect(socialPlatform, url, signal);
            if (direct) return webReadResultToToolResult(tool, url, direct, signal);
        }

        // 抖音（大陸版）分享/影片連結直抓文案+封面
        if (isDouyinUrl(url)) {
            const direct = await fetchDouyinDirect(url, signal);
            if (direct) return webReadResultToToolResult(tool, url, direct, signal);
        }

        // 小紅書公開連結優先伺服器直抓解析 SSR（免登入、免 Cookie）
        if (isXiaohongshuUrl(url)) {
            const direct = await fetchXiaohongshuDirect(url, signal);
            if (direct) return webReadResultToToolResult(tool, url, direct, signal);
        }

        const res = await proxyFetch(`https://r.jina.ai/${url}`, {
            method: "GET",
            headers: { ...WEB_FETCH_HEADERS, "Accept": "text/plain" },
            signal,
            timeoutMs: 60_000,
        });
        if (res.status < 200 || res.status >= 300) {
            const rateLimited = res.status === 429;
            return {
                name: tool.name,
                success: false,
                error: `打開 ${url} 失敗（HTTP ${res.status}${rateLimited ? "，讀取服務限流" : ""}），你沒有看到這個頁面。必須誠實告訴使用者你看不到，請對方貼連結或截圖；禁止編造頁面內容。${isDouyinUrl(url) ? "抖音請對方貼分享連結（v.douyin.com）或影片連結，成功率最高。" : isXiaohongshuUrl(url) ? "小紅書請對方貼分享連結（xhslink）或主頁連結，成功率最高。" : detectSocialPlatform(url) ? "Threads/IG/Facebook 只有公開貼文/主頁讀得到，私人帳號或限動讀不到，請對方確認是公開連結或貼截圖。" : ""}`,
            };
        }
        const blockedReason = detectBlockedPage(url, res.text);
        if (blockedReason) {
            return {
                name: tool.name,
                success: false,
                error: `${url} ${blockedReason}，你沒有看到實際內容。必須誠實告訴使用者你看不到（可以自然地說被登入牆/驗證擋住了），請對方貼主頁連結、貼文連結或截圖；禁止編造貼文、日常或任何沒實際看到的內容。`,
            };
        }
        const body = res.text.trim().slice(0, 8000);
        return {
            name: tool.name,
            success: true,
            data: `以下是實際打開 ${url} 抓到的內容：\n\n${body}\n\n${WEB_HONESTY_NOTE}`,
        };
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return {
            name: tool.name,
            success: false,
            error: `打開 ${url} 失敗（${err instanceof Error ? err.message : String(err)}），你沒有看到這個頁面。必須誠實告訴使用者你看不到，請對方貼連結或截圖；禁止編造頁面內容。`,
        };
    }
}

// ── 社群海巡 / 社群留言按讚 ────────────────────
// 海巡（唯讀、免登入）：主頁 og 簡介 + 搜尋引擎收錄的公開貼文連結逐篇讀文案。
// 限制：IG/Threads 主頁 SSR 不含貼文清單，最新貼文要等搜尋引擎收錄才找得到，
// 可能漏看剛發的文；私人帳號/限動讀不到。seen 清單存 localStorage，
// 用來標出「上次海巡後新出現」的貼文。
// 留言按讚（寫入、需登入態）：用使用者在工具箱登入 caleb613_xyz 後保存的登入態
// 打 IG 私有 API。預設關閉；啟用即代表使用者接受帳號被限流/封鎖的風險。
// 護欄：每日上限 5 次、間隔至少 10 分鐘、同一篇只留言一次、Cookie 不回顯。

const SOCIAL_PATROL_SEEN_KEY = "float_social_patrol_seen_v1";
const SOCIAL_INTERACT_LOG_KEY = "float_social_interact_log_v1";
const SOCIAL_STORIES_KEY = "float_social_stories_v1";
const SOCIAL_FOLLOW_KEY = "float_social_follow_v1";
const SOCIAL_USER_CACHE_KEY = "float_social_user_cache_v1";
const SOCIAL_FOLLOW_RUN_KEY = "float_social_follow_run_v1";
// 使用者規則（2026-12-12）：
// - 追蹤清單：IG _yeh.qh；Threads _yeh.qh / pai_miao / ollieeee41 / ollie_xiv。
//   未追蹤自動申請追蹤（已追蹤/已申請略過）；私人帳號要等對方接受後才看得到。
// - IG 只看本帳 _yeh.qh：貼文可查看、可按讚，不能留言，想聊只能在小手機
//   聊天裡討論；限時動態可以回覆（story_reply）。IG 不私訊本帳、也不看小帳。
// - 小帳 pai_miao 只在 Threads：可查看、可按讚、可回覆、可私訊（Threads 私訊）；
//   分享本帳貼文給小帳改傳貼文連結到 Threads 私訊，失敗就在小手機聊天裡討論。
// - Threads 本帳 _yeh.qh 與其他帳號：可查看、可按讚，不回覆、不私訊。
const SOCIAL_MAIN_HANDLE = "_yeh.qh";
const SOCIAL_SMALL_HANDLE = "pai_miao";
const SOCIAL_FOLLOW_TARGETS: { platform: "instagram" | "threads"; handle: string }[] = [
    { platform: "instagram", handle: "_yeh.qh" },
    { platform: "threads", handle: "_yeh.qh" },
    { platform: "threads", handle: "pai_miao" },
    { platform: "threads", handle: "ollieeee41" },
    { platform: "threads", handle: "ollie_xiv" },
];

type IgStoryItem = { mediaId: string; userId: string; handle: string; takenAt: number; mediaType: number };

// Cookie 是從桌面 Chrome 複製的，header 就比照桌面 Chrome 的 XHR，
// 不要用手機 UA 混搭，IG 對不一致的環境更敏感。web headers 不加
// Sec-Fetch-*：桌面 XHR 的值（cors/same-origin）經代理送出若與實際
// 請求不一致反而觸發 SecFetch policy，維持現狀。
// 但 mobile 路徑（i.instagram.com）相反：2026-12-12 實測經代理的
// i.instagram.com POST 不帶 Sec-Fetch 回 400 "SecFetch Policy
// violation."，加 Sec-Fetch-Mode/Site: none、Sec-Fetch-Dest: empty
// 後回 200 並給密碼公鑰 header；巡邏 mobile 路徑之前回 404 可能同因，
// 故 igMobileHeaders 一律帶這三個 header。
function cookieValue(cookie: string, name: string): string {
    return new RegExp(`${name}=([^;\\s]+)`).exec(cookie)?.[1] || "";
}

function igApiHeaders(cookie: string): Record<string, string> {
    const csrf = cookieValue(cookie, "csrftoken");
    const mid = cookieValue(cookie, "mid");
    return {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
        "Accept": "*/*",
        "Referer": "https://www.instagram.com/",
        "Cookie": cookie,
        "X-CSRFToken": csrf,
        "X-IG-App-ID": "936619743392459",
        "X-ASBD-ID": "129477",
        "X-IG-WWW-Claim": "0",
        ...(mid ? { "X-MID": mid } : {}),
        "X-Requested-With": "XMLHttpRequest",
    };
}

// ── Mobile 私有 API 備援（instagrapi 式）──
// web 路徑被擋時才試 i.instagram.com：Android app id 567067343352427、
// Android Instagram UA、X-IG-Device-ID 用 Cookie 的 ig_did。
// Authorization 依 instagrapi login_by_sessionid：
// Bearer IGT:2:<base64(JSON{ds_user_id, sessionid, should_use_header_over_cookies:true})>
// sessionid 原樣放入（不 URL-decode），ds_user_id 取 sessionid 開頭數字
// 或 Cookie 的 ds_user_id。格式查證自 instagrapi mixins/auth.py。
function igMobileHeaders(cookie: string): Record<string, string> | null {
    const sessionid = cookieValue(cookie, "sessionid");
    const dsUserId = cookieValue(cookie, "ds_user_id") || /^\d+/.exec(sessionid)?.[0] || "";
    if (!sessionid || !dsUserId) return null;
    const igDid = cookieValue(cookie, "ig_did");
    const mid = cookieValue(cookie, "mid");
    const csrf = cookieValue(cookie, "csrftoken");
    let authorization = "";
    try {
        authorization = `Bearer IGT:2:${btoa(JSON.stringify({
            ds_user_id: dsUserId,
            sessionid,
            should_use_header_over_cookies: true,
        }))}`;
    } catch { return null; }
    return {
        "User-Agent": "Instagram 449.0.0.52.84 Android (34/14; 480dpi; 1344x2992; Google/google; Pixel 8 Pro; husky; husky; en_US; 1079242191)",
        "Accept-Language": "en-US",
        "Accept": "*/*",
        "Cookie": cookie,
        "Authorization": authorization,
        "X-CSRFToken": csrf,
        "X-IG-App-ID": "567067343352427",
        ...(igDid ? { "X-IG-Device-ID": igDid } : {}),
        "X-IG-Capabilities": "3brTv10=",
        "X-IG-Connection-Type": "WIFI",
        "X-IG-WWW-Claim": "0",
        "Sec-Fetch-Mode": "none",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Dest": "empty",
        ...(mid ? { "X-MID": mid } : {}),
    };
}

// 429/checkpoint 時不要再換路徑連打，避免連環觸發風控。
function shouldTryMobile(status: number, text: string): boolean {
    return status !== 429 && !/checkpoint|challenge_required/i.test(text || "");
}

// 失敗原因分類（只帶 HTTP status 與分類，不輸出 Cookie/回應內容），
// 讓模型如實轉述是限流、登入不被認還是 checkpoint，不要一律說登入失效。
function socialDiag(status: number, text: string): string {
    if (status === 429) return "HTTP 429（限流，平台暫時擋下這個 IP）";
    if (/checkpoint|challenge_required/i.test(text || "")) return `HTTP ${status}（checkpoint，IG 要求安全驗證）`;
    if (status === 401 || /login_required/i.test(text || "")) return `HTTP ${status}（login_required，登入態不被平台接受）`;
    if (status === 404) return "HTTP 404（查無此帳號，或未登入狀態被導向登入頁）";
    if (status === 403) return "HTTP 403（被平台拒絕，可能是 IP 或登入態問題）";
    return `HTTP ${status}`;
}

// 限動/Threads 共用「社群留言按讚」工具的登入態：該工具預設關閉，
// 使用者在工具箱登入 caleb613_xyz 後，海巡才能看限動與巡脆（只登入一次）。
function getIgInteractCookie(): { cookie: string; enabled: boolean } {
    try {
        const tool = loadRestTools().find(t => t.id === "builtin_social_interact");
        return { cookie: String(tool?.fixedParams?.session_cookie ?? "").trim(), enabled: Boolean(tool?.enabled) };
    } catch { return { cookie: "", enabled: false }; }
}

type IgUserInfo = { id: string; username: string; isPrivate: boolean };

// handle -> user id 快取（TTL 7 天）：海巡五個帳號時不要每個都重打
// web_profile_info，減少請求量也降低被限流機率。
async function resolveIgUserDiag(handle: string, cookie: string, signal?: AbortSignal): Promise<{ user: IgUserInfo | null; diag?: string }> {
    const cacheKey = handle.toLowerCase();
    const cache = loadSocialJson<Record<string, IgUserInfo & { at: number }>>(SOCIAL_USER_CACHE_KEY, {});
    const hit = cache[cacheKey];
    if (hit?.id && Date.now() - hit.at < 7 * 24 * 60 * 60 * 1000) {
        return { user: { id: hit.id, username: hit.username, isPrivate: hit.isPrivate } };
    }
    const parseUser = (text: string): IgUserInfo | null => {
        try {
            const user = (JSON.parse(text) as { data?: { user?: { id?: string; username?: string; is_private?: boolean } } })?.data?.user;
            if (!user?.id) return null;
            return { id: String(user.id), username: String(user.username || handle), isPrivate: Boolean(user.is_private) };
        } catch { return null; }
    };
    const saveUser = (info: IgUserInfo) => {
        cache[cacheKey] = { ...info, at: Date.now() };
        saveSocialJson(SOCIAL_USER_CACHE_KEY, cache);
        return { user: info };
    };
    const res = await proxyFetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`, {
        method: "GET", headers: igApiHeaders(cookie), signal, timeoutMs: 30_000,
    });
    if (res.status >= 200 && res.status < 300) {
        const info = parseUser(res.text);
        if (info) return saveUser(info);
    }
    const webDiag = `web路徑 ${socialDiag(res.status, res.text)}`;
    // web 失敗才試 mobile 私有 API（429/checkpoint 不連打）。
    const mobileHeaders = shouldTryMobile(res.status, res.text) ? igMobileHeaders(cookie) : null;
    if (!mobileHeaders) return { user: null, diag: webDiag };
    try {
        const m = await proxyFetch(`https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`, {
            method: "GET", headers: mobileHeaders, signal, timeoutMs: 30_000,
        });
        if (m.status >= 200 && m.status < 300) {
            const info = parseUser(m.text);
            if (info) return saveUser(info);
        }
        return { user: null, diag: `${webDiag}；mobile路徑 ${socialDiag(m.status, m.text)}` };
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return { user: null, diag: `${webDiag}；mobile路徑 ${err instanceof Error ? err.message : String(err)}` };
    }
}

async function resolveIgUser(handle: string, cookie: string, signal?: AbortSignal): Promise<IgUserInfo | null> {
    return (await resolveIgUserDiag(handle, cookie, signal)).user;
}


// ── 自動申請追蹤 ──
// friendships/show 查狀態：following=已追蹤、outgoing_request=已申請（私人帳號等接受），
// 兩者都略過；都沒有才 friendships/create 申請。IG 與 Threads 用不同 app id
// 分別申請（追蹤圖譜分開）。結果快取 localStorage，24 小時內不重查已確認的，
// 避免每次海巡都打一輪 API 被平台盯上；申請失敗不快取，下次海巡再試。
type SocialFollowState = { status: "following" | "requested" | "failed"; at: number; isPrivate?: boolean };

async function ensureSocialFollow(platform: "instagram" | "threads", handle: string, cookie: string, signal?: AbortSignal): Promise<string> {
    const label = platform === "threads" ? "Threads" : "IG";
    const key = `${platform}:${handle.toLowerCase()}`;
    const cache = loadSocialJson<Record<string, SocialFollowState>>(SOCIAL_FOLLOW_KEY, {});
    const cached = cache[key];
    if (cached && cached.status !== "failed" && Date.now() - cached.at < 24 * 60 * 60 * 1000) {
        return cached.status === "following"
            ? `${label} @${handle} 已追蹤（略過）${cached.isPrivate ? "，私人帳號、追蹤中可查看" : ""}。`
            : `${label} @${handle} 已申請追蹤、等對方接受（略過重複申請）；接受前私人內容看不到，不要編造。`;
    }
    const { user, diag: resolveDiag } = await resolveIgUserDiag(handle, cookie, signal);
    if (!user) return `${label} @${handle} 查不到帳號，無法確認/申請追蹤（${resolveDiag || "原因不明"}）。不要假裝已追蹤，也不要反覆重試。`;
    const appId = platform === "threads" ? "238260118697367" : "936619743392459";
    const host = platform === "threads" ? "https://i.instagram.com" : "https://www.instagram.com";
    const headers = { ...igApiHeaders(cookie), "X-IG-App-ID": appId };
    const save = (status: SocialFollowState["status"]) => {
        const all = loadSocialJson<Record<string, SocialFollowState>>(SOCIAL_FOLLOW_KEY, {});
        all[key] = { status, at: Date.now(), isPrivate: user.isPrivate };
        saveSocialJson(SOCIAL_FOLLOW_KEY, all);
    };
    try {
        const show = await proxyFetch(`${host}/api/v1/friendships/show/${user.id}/`, { method: "GET", headers, signal, timeoutMs: 30_000 });
        if (show.status >= 200 && show.status < 300) {
            const st = JSON.parse(show.text) as { following?: boolean; outgoing_request?: boolean };
            if (st.following) { save("following"); return `${label} @${handle} 已追蹤（略過）${user.isPrivate ? "，私人帳號、追蹤中可查看" : ""}。`; }
            if (st.outgoing_request) { save("requested"); return `${label} @${handle} 已申請追蹤、等對方接受（略過重複申請）；接受前私人內容看不到，不要編造。`; }
        }
        // show 非 2xx 就停：不要再打 create 連環觸發平台風控。
        if (show.status < 200 || show.status >= 300) {
            save("failed");
            return `${label} @${handle} 追蹤狀態查不到（${socialDiag(show.status, show.text)}），沒有申請追蹤。誠實告訴使用者這個原因，不要反覆重試。`;
        }
        const create = await proxyFetch(`${host}/api/v1/friendships/create/${user.id}/`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded", "Referer": platform === "threads" ? `https://www.threads.com/@${handle}` : `https://www.instagram.com/${handle}/` },
            body: `user_id=${user.id}`,
            signal, timeoutMs: 30_000,
        });
        let ok = create.status >= 200 && create.status < 300;
        let friendship: { following?: boolean; outgoing_request?: boolean } = {};
        try {
            const parsed = JSON.parse(create.text) as { status?: string; friendship_status?: typeof friendship };
            if (parsed.status && parsed.status !== "ok") ok = false;
            friendship = parsed.friendship_status || {};
        } catch { /* 以 HTTP 為準 */ }
        if (!ok) {
            save("failed");
            return `${label} @${handle} 申請追蹤失敗（${socialDiag(create.status, create.text)}），沒有申請成功，不要假裝已追蹤，也不要反覆重試。`;
        }
        if (friendship.following || !user.isPrivate) { save("following"); return `${label} @${handle} 已追蹤（剛申請/已生效）。`; }
        save("requested");
        return `${label} @${handle} 是私人帳號，已申請追蹤、等對方接受；接受前看不到他的貼文/限動，不要編造。`;
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return `${label} @${handle} 申請追蹤請求失敗（${err instanceof Error ? err.message : String(err)}），不要假裝已追蹤。`;
    }
}

// 確保追蹤清單全部申請好；回傳逐帳號狀態行。全域節流：成功跑完
// 24 小時內不再跑、失敗至少間隔 6 小時，避免每個帳號海巡都打五個
// 目標造成請求爆量。使用者明確要求 follow 時 force 繞過全域節流
// （單一目標的 24 小時快取仍生效）。節流跳過時回空陣列、不佔版面。
async function ensureSocialFollows(cookie: string, signal?: AbortSignal, force = false): Promise<string[]> {
    const lastRun = loadSocialJson<{ at: number; ok: boolean } | null>(SOCIAL_FOLLOW_RUN_KEY, null);
    if (!force && lastRun) {
        const waitMs = (lastRun.ok ? 24 : 6) * 60 * 60 * 1000;
        if (Date.now() - lastRun.at < waitMs) return [];
    }
    const lines: string[] = ["【追蹤狀態】"];
    let ok = true;
    for (const target of SOCIAL_FOLLOW_TARGETS) {
        const line = await ensureSocialFollow(target.platform, target.handle, cookie, signal);
        if (/查不到|失敗|擋下/.test(line)) ok = false;
        lines.push(`— ${line}`);
    }
    saveSocialJson(SOCIAL_FOLLOW_RUN_KEY, { at: Date.now(), ok });
    return lines;
}

// 登入態看 IG 貼文（含私人帳號追蹤接受後）：feed/user/{id}/。
// 抓不到（未接受追蹤/被擋）回 null，巡邏退回公開搜尋並誠實標示。
async function fetchIgPosts(handle: string, cookie: string, signal?: AbortSignal): Promise<{ lines: string[] | null; diag?: string }> {
    const { user, diag } = await resolveIgUserDiag(handle, cookie, signal);
    if (!user) return { lines: null, diag: diag || "查不到帳號" };
    try {
        type RawPost = { code?: string; taken_at?: number; media_type?: number; caption?: { text?: string } | null; like_count?: number; comment_count?: number };
        const attempts: { label: string; url: string; headers: Record<string, string> }[] = [
            { label: "web路徑", url: `https://www.instagram.com/api/v1/feed/user/${user.id}/`, headers: igApiHeaders(cookie) },
        ];
        const mobileHeaders = igMobileHeaders(cookie);
        if (mobileHeaders) attempts.push({ label: "mobile路徑", url: `https://i.instagram.com/api/v1/feed/user/${user.id}/`, headers: mobileHeaders });
        let items: RawPost[] | null = null;
        const diags: string[] = [];
        for (const attempt of attempts) {
            const res = await proxyFetch(attempt.url, { method: "GET", headers: attempt.headers, signal, timeoutMs: 30_000 });
            if (res.status < 200 || res.status >= 300) {
                diags.push(`${attempt.label} ${socialDiag(res.status, res.text)}`);
                if (!shouldTryMobile(res.status, res.text)) break;
                continue;
            }
            const parsed = JSON.parse(res.text) as { items?: RawPost[] };
            if (Array.isArray(parsed.items) && parsed.items.length > 0) { items = parsed.items; break; }
            diags.push(`${attempt.label} HTTP ${res.status}（沒有貼文資料，可能是私人帳號尚未接受追蹤）`);
            break;
        }
        if (!items) return { lines: null, diag: diags.join("；") };
        const lines: string[] = [`【IG 貼文 @${handle}】（登入態抓取${user.isPrivate ? "，私人帳號、追蹤中可看" : ""}，最新在前）`];
        for (const it of items.slice(0, 5)) {
            const when = it.taken_at ? new Date(it.taken_at * 1000).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "";
            const caption = String(it.caption?.text ?? "").trim().slice(0, 500);
            const kind = it.media_type === 2 ? "影片/Reel" : it.media_type === 8 ? "多圖" : "照片";
            lines.push(`— ${when ? `${when} ` : ""}[${kind}] ${caption || "（無文案）"}${it.code ? ` https://www.instagram.com/p/${it.code}/` : ""}`);
        }
        lines.push(handle.toLowerCase() === SOCIAL_MAIN_HANDLE
            ? "注意：這是她的 IG 本帳，貼文可查看、可按讚，不能留言；想聊這篇只能在小手機聊天裡討論，或把貼文連結傳到 Threads 小帳 pai_miao 私訊（action=share_dm）。她的 IG 限時動態可以回覆（action=story_reply）。"
            : "注意：IG 只看本帳 _yeh.qh，小帳 pai_miao 只在 Threads，不要在 IG 對這個帳號留言或私訊。");
        return { lines };
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return { lines: null, diag: err instanceof Error ? err.message : String(err) };
    }
}

function socialUuid(): string {
    return (typeof crypto !== "undefined" && "randomUUID" in crypto)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Threads 私訊文字（只准小帳 pai_miao；本帳不私訊在呼叫端擋）。
// 小帳只在 Threads，不走 IG 私訊：用 Barcelona app id 打 Direct broadcast，
// 最佳努力實作；查不到 Threads 小帳或被平台拒絕就誠實失敗，改在小手機聊天裡討論。
async function resolveThreadsUserId(handle: string, cookie: string, signal?: AbortSignal): Promise<string | null> {
    const user = await resolveIgUser(handle, cookie, signal);
    if (user) return user.id;
    // 小帳只在 Threads、IG 查不到時，退而從 Threads 主頁 HTML 找與
    // username 相鄰的 id（只認相鄰寫法，避免抓到別人的 id）。
    try {
        const page = await proxyFetch(`https://www.threads.com/@${handle}`, {
            method: "GET", headers: { ...igApiHeaders(cookie), "X-IG-App-ID": "238260118697367", "Accept": "text/html" }, signal, timeoutMs: 30_000,
        });
        if (page.status < 200 || page.status >= 300) return null;
        const esc = handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const m = new RegExp(`"username"\\s*:\\s*"${esc}"[^}]{0,300}?"(?:id|pk)"\\s*:\\s*"?(\\d+)`).exec(page.text)
            || new RegExp(`"(?:id|pk)"\\s*:\\s*"?(\\d+)"?[^}]{0,300}?"username"\\s*:\\s*"${esc}"`).exec(page.text);
        return m?.[1] || null;
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return null;
    }
}

async function sendThreadsDirectText(handle: string, text: string, cookie: string, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }> {
    const userId = await resolveThreadsUserId(handle, cookie, signal);
    if (!userId) return { ok: false, detail: `查不到 Threads @${handle} 帳號` };
    const form = new URLSearchParams({
        recipient_users: JSON.stringify([[userId]]),
        client_context: socialUuid(),
        mutation_token: socialUuid(),
        _uuid: socialUuid(),
        text: text.slice(0, 1000),
    });
    const res = await proxyFetch("https://i.instagram.com/api/v1/direct_v2/threads/broadcast/text/", {
        method: "POST",
        headers: { ...igApiHeaders(cookie), "X-IG-App-ID": "238260118697367", "Content-Type": "application/x-www-form-urlencoded", "Referer": `https://www.threads.com/@${handle}` },
        body: form.toString(), signal, timeoutMs: 30_000,
    });
    let ok = res.status >= 200 && res.status < 300;
    try { const parsed = JSON.parse(res.text) as { status?: string }; if (parsed.status && parsed.status !== "ok") ok = false; } catch { /* 以 HTTP 為準 */ }
    return { ok, detail: ok ? "ok" : (/checkpoint|challenge|login_required|feedback_required/i.test(res.text || "") ? "Threads/IG 要求重新驗證登入" : `HTTP ${res.status}`) };
}

// 看限動：feed/user/{id}/story/，失敗再試 reels_media。不呼叫 seen，
// 不標記已看。圖片（影片用封面）存成附件餵給模型；項目存 localStorage
// 供「回覆限動」引用（story_index 1 = 最新一則）。
async function fetchIgStories(handle: string, cookie: string, signal?: AbortSignal): Promise<{ lines: string[]; attachments: MediaAttachment[] } | { error: string }> {
    const { user, diag: resolveDiag } = await resolveIgUserDiag(handle, cookie, signal);
    if (!user) return { error: `查不到 @${handle} 的帳號資料（${resolveDiag || "原因不明"}）。你沒有看到他的限動，誠實告訴使用者這個原因，禁止編造，也不要反覆重試。` };
    const mobileHeaders = igMobileHeaders(cookie);
    const attempts: { label: string; url: string; headers: Record<string, string> }[] = [
        { label: "web路徑", url: `https://www.instagram.com/api/v1/feed/user/${user.id}/story/`, headers: igApiHeaders(cookie) },
        ...(mobileHeaders ? [{ label: "mobile路徑", url: `https://i.instagram.com/api/v1/feed/reels_media/?reel_ids=${user.id}`, headers: mobileHeaders }] : []),
    ];
    type RawItem = { id?: string; pk?: string | number; media_type?: number; taken_at?: number; expiring_at?: number;
        image_versions2?: { candidates?: { url?: string; width?: number }[] };
        video_versions?: { url?: string }[]; caption?: { text?: string } | null };
    let items: RawItem[] | null = null;
    const diags: string[] = [];
    for (const attempt of attempts) {
        try {
            const res = await proxyFetch(attempt.url, { method: "GET", headers: attempt.headers, signal, timeoutMs: 30_000 });
            if (res.status < 200 || res.status >= 300) {
                diags.push(`${attempt.label} ${socialDiag(res.status, res.text)}`);
                if (!shouldTryMobile(res.status, res.text)) break;
                continue;
            }
            const parsed = JSON.parse(res.text) as { reel?: { items?: RawItem[] }; reels?: Record<string, { items?: RawItem[] }> };
            const found = parsed.reel?.items || Object.values(parsed.reels || {})[0]?.items;
            if (Array.isArray(found)) { items = found; break; }
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        }
    }
    if (!items) {
        return { error: `限動讀取失敗（${diags.join("；") || "回應裡沒有限動資料"}），你沒有看到 @${handle} 的限動。誠實告訴使用者這個原因，禁止編造，也不要反覆重試。` };
    }
    if (items.length === 0) {
        return { lines: [`@${handle} 目前沒有限動（或限動不對 caleb613_xyz 開放）。這是實際查到的結果，不要編造限動內容。`], attachments: [] };
    }
    const sorted = [...items].sort((a, b) => (b.taken_at || 0) - (a.taken_at || 0)).slice(0, 10);
    const stored: IgStoryItem[] = sorted.map(it => ({
        mediaId: String(it.id || it.pk || ""), userId: user.id, handle: handle.toLowerCase(),
        takenAt: it.taken_at || 0, mediaType: it.media_type || 1,
    })).filter(it => it.mediaId);
    const all = loadSocialJson<Record<string, IgStoryItem[]>>(SOCIAL_STORIES_KEY, {});
    all[handle.toLowerCase()] = stored;
    saveSocialJson(SOCIAL_STORIES_KEY, all);

    const lines: string[] = [`【限動 @${handle}】共 ${items.length} 則（最新在前，附圖為前 ${Math.min(5, sorted.length)} 則畫面）：`];
    const attachments: MediaAttachment[] = [];
    for (const [index, it] of sorted.entries()) {
        const when = it.taken_at ? new Date(it.taken_at * 1000).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "時間不明";
        const kind = it.media_type === 2 ? "影片" : "照片";
        const caption = String(it.caption?.text ?? "").trim();
        lines.push(`限動 ${index + 1}（${kind}，${when} 發布）${caption ? `，文字：${caption}` : ""}`);
        if (index < 5) {
            const candidates = [...(it.image_versions2?.candidates || [])].sort((a, b) => (a.width || 0) - (b.width || 0));
            const imgUrl = candidates.find(c => (c.width || 0) >= 480)?.url || candidates[candidates.length - 1]?.url;
            if (imgUrl) {
                const att = await fetchCoverAttachment(imgUrl, `限動 ${index + 1}（${kind}）`, signal);
                if (att) attachments.push(att);
            }
        }
    }
    lines.push(attachments.length > 0
        ? "（已附上限動畫面圖，請結合畫面反應；影片只能看到封面、聽不到聲音，不要編造影片內容或台詞。）"
        : "（限動圖片抓取失敗，你只知道有幾則限動，禁止編造畫面內容。）");
    lines.push(handle.toLowerCase() === SOCIAL_MAIN_HANDLE
        ? "注意：這是她的 IG 本帳限時動態，可以回覆：用「社群留言按讚」工具 action=story_reply（handle 填 _yeh.qh，story_index 填上面編號），或在聊天裡自然提起。"
        : "注意：IG 只看本帳 _yeh.qh、只回本帳限動；小帳 pai_miao 只在 Threads，不要回覆這個帳號的 IG 限動。");
    return { lines, attachments };
}

function loadSocialJson<T>(key: string, fallback: T): T {
    try {
        if (typeof localStorage === "undefined") return fallback;
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch { return fallback; }
}

function saveSocialJson(key: string, value: unknown): void {
    try {
        if (typeof localStorage !== "undefined") localStorage.setItem(key, JSON.stringify(value));
    } catch { /* ignore */ }
}


// ── Threads（脆）：登入態與 IG 共用（同一 sessionid）──
// 巡脆：登入後試私有 API 抓該帳號最近的脆文；失敗就退回公開搜尋收錄，誠實標示。
// 回脆：最佳努力——先試私有 API comment/like，再試網頁 GraphQL；都失敗誠實回報。
// Threads 規則：小帳 pai_miao 可回、可私訊；本帳 _yeh.qh 與歐哩 ollieeee41/ollie_xiv 只看、可按讚，不回覆。

async function fetchThreadsPosts(handle: string, cookie: string, signal?: AbortSignal): Promise<{ lines: string[] | null; diag?: string }> {
    const { user, diag } = await resolveIgUserDiag(handle, cookie, signal);
    if (!user) return { lines: null, diag: diag || "查不到帳號" };
    let lastDiag = "";
    const urls = [
        `https://i.instagram.com/api/v1/text_feed/profile/${user.id}`,
        `https://i.instagram.com/api/v1/text_feed/${user.id}/profile/`,
        `https://www.threads.com/api/v1/text_feed/profile/${user.id}`,
    ];
    for (const url of urls) {
        try {
            const res = await proxyFetch(url, { method: "GET", headers: { ...igApiHeaders(cookie), "X-IG-App-ID": "238260118697367" }, signal, timeoutMs: 30_000 });
            if (res.status < 200 || res.status >= 300) {
                lastDiag = socialDiag(res.status, res.text);
                // 限流/登入不被認/checkpoint 時換端點也沒用，停手避免連環觸發。
                if (res.status === 429 || res.status === 401 || /checkpoint|login_required/i.test(res.text || "")) break;
                continue;
            }
            const parsed = JSON.parse(res.text) as { threads?: unknown[]; items?: unknown[] };
            const threads = (parsed.threads || parsed.items || []) as Record<string, unknown>[];
            if (!Array.isArray(threads) || threads.length === 0) continue;
            const lines: string[] = [`【脆文 @${handle}】（登入態抓取，最新在前）`];
            for (const thread of threads.slice(0, 5)) {
                const items = ((thread as { thread_items?: unknown[] }).thread_items || [thread]) as Record<string, unknown>[];
                for (const item of items.slice(0, 1)) {
                    const post = ((item as { post?: Record<string, unknown> }).post || item) as Record<string, unknown>;
                    const caption = String((post.caption as { text?: string } | null)?.text ?? "").trim();
                    const code = String(post.code ?? "");
                    const takenAt = Number(post.taken_at ?? 0);
                    const when = takenAt ? new Date(takenAt * 1000).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "";
                    lines.push(`— ${when ? `${when} ` : ""}${caption || "（無文字，可能是圖片/影片）"}${code ? ` https://www.threads.com/@${handle}/post/${code}` : ""}`);
                }
            }
            if (lines.length > 1) {
                const h = handle.toLowerCase();
                lines.push(h === SOCIAL_SMALL_HANDLE
                    ? "注意：這是她的小帳（只在 Threads），可按讚、可回覆（action=comment）、可 Threads 私訊（action=dm）。"
                    : h === SOCIAL_MAIN_HANDLE
                        ? "注意：這是她的 Threads 本帳，可查看、可按讚，不回覆、不私訊；想聊只能在小手機聊天裡討論。"
                        : "注意：這個 Threads 帳號只查看、可按讚，不回覆、不私訊。");
                return { lines };
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
            lastDiag = err instanceof Error ? err.message : String(err);
        }
    }
    return { lines: null, diag: lastDiag || "沒有脆文資料" };
}

async function replyThreadsPost(tool: RestToolConfig, postUrl: string, action: string, text: string, cookie: string, signal?: AbortSignal): Promise<ToolResult> {
    const m = /threads\.(?:com|net)\/@([A-Za-z0-9_.]+)\/post\/([A-Za-z0-9_-]+)/.exec(postUrl);
    if (!m) return { name: tool.name, success: false, error: "Threads 貼文連結格式不對。你沒有回覆成功，不要假裝回過。" };
    const owner = m[1].toLowerCase();
    if (action === "comment" && owner !== SOCIAL_SMALL_HANDLE) {
        return { name: tool.name, success: false, error: `規則：Threads 只回覆小帳 @${SOCIAL_SMALL_HANDLE}；@${owner} 只查看、可按讚，不回覆。這次沒有送出，不要假裝回過；想說的話只能在小手機聊天裡跟她討論。` };
    }
    const mediaId = igShortcodeToMediaId(m[2]);
    if (!mediaId) return { name: tool.name, success: false, error: "無法解析 Threads 貼文連結。" };
    const guard = checkSocialInteractGuardrails(mediaId, action);
    if (guard) return { name: tool.name, success: false, error: guard };
    const fail = (detail: string): ToolResult => ({ name: tool.name, success: false, error: `Threads 回覆沒有送出（${detail}）。這是最佳努力實作，平台介面可能已改版或登入態失效；誠實告訴使用者沒回成功、可能需要到工具箱重新登入，不要假裝回過，也不要反覆重試。` });
    try {
        throwIfAborted(signal);
        // 嘗試 1：私有 API（Barcelona app id）
        const endpoint = action === "like"
            ? `https://i.instagram.com/api/v1/media/${mediaId}/like/`
            : `https://i.instagram.com/api/v1/media/${mediaId}/comment/`;
        const res = await proxyFetch(endpoint, {
            method: "POST",
            headers: { ...igApiHeaders(cookie), "X-IG-App-ID": "238260118697367", "Content-Type": "application/x-www-form-urlencoded", "Referer": postUrl },
            body: action === "comment" ? `comment_text=${encodeURIComponent(text.slice(0, 300))}` : "d=1",
            signal, timeoutMs: 30_000,
        });
        let ok = res.status >= 200 && res.status < 300;
        try { const parsed = JSON.parse(res.text) as { status?: string }; if (parsed.status && parsed.status !== "ok") ok = false; } catch { /* 以 HTTP 為準 */ }
        if (ok) {
            recordSocialInteract(mediaId, action);
            return { name: tool.name, success: true, data: action === "like" ? `已用 caleb613_xyz 對這篇脆按讚：${postUrl}` : `已用 caleb613_xyz 回覆這篇脆「${text.slice(0, 300)}」：${postUrl}`, userNotice: action === "like" ? "已按讚（脆）" : "已回覆脆" };
        }
        if (/checkpoint|challenge|login_required/i.test(res.text || "")) return fail("IG/Threads 要求重新驗證登入");
        if (action === "like") return fail(`HTTP ${res.status}`);

        // 嘗試 2：網頁 GraphQL（抓 fb_dtsg/lsd 後送 BarcelonaCreateReplyMutation，doc_id 易改版）
        const page = await proxyFetch(postUrl, { method: "GET", headers: { ...igApiHeaders(cookie), "Accept": "text/html" }, signal, timeoutMs: 30_000 });
        const dtsg = /"DTSGInitialData",\[\],\{"token":"([^"]+)"/.exec(page.text)?.[1]
            || /name="fb_dtsg" value="([^"]+)"/.exec(page.text)?.[1] || "";
        const lsd = /"LSD",\[\],\{"token":"([^"]+)"/.exec(page.text)?.[1] || "";
        if (!dtsg) return fail(`私有 API HTTP ${res.status}，GraphQL token 也抓不到`);
        const variables = JSON.stringify({
            mediaID: mediaId,
            replyText: text.slice(0, 300),
            parentPostID: mediaId,
            textPostID: mediaId,
        });
        for (const docId of ["23996318473300828", "6232751443445612", "25818520984523283"]) {
            const form = new URLSearchParams({
                fb_dtsg: dtsg, lsd, doc_id: docId, variables,
                fb_api_req_friendly_name: "BarcelonaCreateReplyMutation",
            });
            const gql = await proxyFetch("https://www.threads.com/api/graphql", {
                method: "POST",
                headers: { ...igApiHeaders(cookie), "Content-Type": "application/x-www-form-urlencoded", "X-FB-LSD": lsd, "Referer": postUrl },
                body: form.toString(), signal, timeoutMs: 30_000,
            });
            if (gql.status >= 200 && gql.status < 300 && !/"errors"/.test(gql.text)) {
                recordSocialInteract(mediaId, action);
                return { name: tool.name, success: true, data: `已用 caleb613_xyz 回覆這篇脆「${text.slice(0, 300)}」：${postUrl}`, userNotice: "已回覆脆" };
            }
        }
        return fail("私有 API 與 GraphQL 都被平台拒絕");
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return fail(err instanceof Error ? err.message : String(err));
    }
}

async function executeSocialPatrolTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    const platformRaw = String(args.platform ?? "").trim().toLowerCase();
    const handleRaw = String(args.handle ?? args.username ?? args.account ?? "").trim().toLowerCase();
    // 一次巡全部帳號（自動海巡用）：IG 本帳含限動 + Threads 四個帳號，
    // 逐個執行既有單帳號海巡後彙總，避免工具輪數不夠逐個呼叫。
    if (platformRaw === "all" || handleRaw === "all" || platformRaw === "全部" || handleRaw === "全部") {
        const targets: Record<string, unknown>[] = [
            { platform: "instagram", handle: SOCIAL_MAIN_HANDLE, stories: true },
            { platform: "threads", handle: SOCIAL_MAIN_HANDLE },
            { platform: "threads", handle: SOCIAL_SMALL_HANDLE },
            { platform: "threads", handle: "ollieeee41" },
            { platform: "threads", handle: "ollie_xiv" },
        ];
        const sections: string[] = ["【自動海巡：全部帳號】"];
        const attachments: MediaAttachment[] = [];
        let anySuccess = false;
        for (const target of targets) {
            const result = await executeSocialPatrolTool(tool, target, signal);
            sections.push("", result.success ? (result.data ?? "") : (result.error ?? "海巡失敗"));
            if (result.success) anySuccess = true;
            if (result.mediaAttachments?.length) attachments.push(...result.mediaAttachments);
        }
        sections.push("", "全部帳號海巡完畢。只能根據上面實際看到的內容反應；標示「新出現」或限動才是新動態，沒新動態就不要硬聊、不要編造。");
        return {
            name: tool.name,
            success: anySuccess,
            ...(anySuccess ? { data: sections.join("\n") } : { error: sections.join("\n") }),
            mediaAttachments: attachments.length ? attachments : undefined,
        };
    }
    const platform: SocialPlatform | null = /thread|脆/.test(platformRaw) ? "threads"
        : /insta|ig/.test(platformRaw) ? "instagram" : null;
    const handle = String(args.handle ?? args.username ?? args.account ?? "").trim().replace(/^@/, "");
    if (!platform || !/^[A-Za-z0-9_.]{1,30}$/.test(handle)) {
        return { name: tool.name, success: false, error: "缺少正確的 platform（instagram/threads）或 handle（帳號 ID）。不知道對方帳號就先問使用者，不要猜、不要假裝巡過。" };
    }
    const wantStories = args.stories === true || args.stories === "true";
    if (platform === "instagram" && handle.toLowerCase() !== SOCIAL_MAIN_HANDLE) {
        return { name: tool.name, success: false, error: `規則：IG 只看本帳 @${SOCIAL_MAIN_HANDLE}，不巡 IG @${handle}；小帳 @${SOCIAL_SMALL_HANDLE} 只在 Threads（platform 填 threads）。這次沒有海巡，不要假裝看過。` };
    }
    const label = platform === "threads" ? "Threads" : "Instagram";
    const profileUrl = platform === "threads"
        ? `https://www.threads.com/@${handle}`
        : `https://www.instagram.com/${handle}/`;
    const lines: string[] = [`【海巡 ${label} @${handle}】`];
    let gotAnything = false;
    let storyAttachments: MediaAttachment[] = [];

    try {
        throwIfAborted(signal);
        const profile = await fetchSocialDirect(platform, profileUrl, signal);
        if (profile) {
            gotAnything = true;
            lines.push(String(profile.text ?? "").replace(/想看某篇貼文內文.*$/m, "").trim());
        } else {
            lines.push(`主頁 ${profileUrl} 讀不到（可能是私人帳號、帳號不存在或被平台擋下）。`);
        }

        // 登入態：先抓貼文/限動（使用者真正想看的），追蹤確認放最後
        // 且全域節流（ensureSocialFollows 每天最多跑一次），不要一開巡
        // 就打五個追蹤目標把請求量衝高、觸發限流。
        let threadsLines: string[] | null = null;
        let igPostLines: string[] | null = null;
        let patrolCookie = "";
        let loginDiag = "";
        let storiesDone = false;
        {
            const { cookie, enabled } = getIgInteractCookie();
            if (enabled && /sessionid=/.test(cookie)) {
                patrolCookie = cookie;
                if (platform === "threads") {
                    const r = await fetchThreadsPosts(handle, cookie, signal);
                    threadsLines = r.lines;
                    if (threadsLines) { gotAnything = true; lines.push("", ...threadsLines); }
                    else if (r.diag) { loginDiag = r.diag; lines.push(`（登入態抓脆文失敗：${r.diag}。你沒有看到他的脆文，誠實告訴使用者這個原因，不要只說登入失效，也不要反覆重試。）`); }
                } else {
                    const r = await fetchIgPosts(handle, cookie, signal);
                    igPostLines = r.lines;
                    if (igPostLines) { gotAnything = true; lines.push("", ...igPostLines); }
                    else if (r.diag) { loginDiag = r.diag; lines.push(`（登入態抓 IG 貼文失敗：${r.diag}。你沒有看到他的貼文，誠實告訴使用者這個原因，不要只說登入失效，也不要反覆重試。）`); }
                    if (wantStories) {
                        storiesDone = true;
                        const stories = await fetchIgStories(handle, cookie, signal);
                        if ("error" in stories) lines.push(stories.error);
                        else { gotAnything = true; lines.push("", ...stories.lines); storyAttachments = stories.attachments; }
                    }
                }
            } else {
                lines.push("（尚未在工具箱登入 caleb613_xyz：無法自動申請追蹤、看不到私人帳號與限動，只能巡公開內容。請使用者到工具箱「社群留言按讚」登入。）");
            }
        }

        // 搜尋引擎找被收錄的公開貼文
        const queries = platform === "instagram"
            ? [`site:instagram.com/p ${handle}`, `site:instagram.com/reel ${handle}`]
            : [`site:threads.com/@${handle}/post`, `site:threads.net/@${handle}/post`];
        const postPattern = platform === "instagram"
            ? /^https?:\/\/(www\.)?instagram\.com\/(p|reel)\/[A-Za-z0-9_-]+\/?/
            : /^https?:\/\/(www\.)?threads\.(com|net)\/@[A-Za-z0-9_.]+\/post\/[A-Za-z0-9_-]+\/?/;
        const postUrls: string[] = [];
        const sources = [
            { buildUrl: (q: string) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, parse: parseDuckDuckGoResults },
            { buildUrl: (q: string) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=zh-Hant`, parse: parseBingResults },
        ];
        for (const query of (threadsLines || igPostLines) ? [] : queries) {
            for (const source of sources) {
                if (postUrls.length >= 6) break;
                try {
                    const res = await proxyFetch(source.buildUrl(query), { method: "GET", headers: WEB_FETCH_HEADERS, signal, timeoutMs: 30_000 });
                    if (res.status < 200 || res.status >= 300) continue;
                    for (const hit of source.parse(res.text ?? "")) {
                        const clean = String(hit?.url ?? "").split("?")[0];
                        if (postPattern.test(clean) && !postUrls.includes(clean)) postUrls.push(clean);
                    }
                    if (postUrls.length > 0) break;
                } catch (err) {
                    if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
                }
            }
        }

        const seenMap = loadSocialJson<Record<string, string[]>>(SOCIAL_PATROL_SEEN_KEY, {});
        const seenKey = `${platform}:${handle.toLowerCase()}`;
        const previouslySeen = new Set(seenMap[seenKey] || []);
        const isFirstPatrol = previouslySeen.size === 0;

        if (postUrls.length === 0 && !threadsLines && !igPostLines) {
            lines.push("搜尋引擎目前沒有收錄到這個帳號的公開貼文（剛發的文通常要過一段時間才被收錄，也可能帳號不公開）。這不代表他沒發文，禁止編造他最近的動態；想看最新貼文請使用者貼連結。");
        } else if (postUrls.length > 0) {
            gotAnything = true;
            lines.push(`找到 ${postUrls.length} 篇被收錄的公開貼文，逐篇讀取前 ${Math.min(3, postUrls.length)} 篇：`);
            for (const [index, postUrl] of postUrls.slice(0, 3).entries()) {
                const isNew = !isFirstPatrol && !previouslySeen.has(postUrl);
                const post = await fetchSocialDirect(platform, postUrl, signal);
                lines.push(`\n— 貼文 ${index + 1}${isNew ? "（上次海巡後新出現）" : ""}：${postUrl}`);
                lines.push(post?.text ? post.text : "（這篇讀不到文案，可能已被刪除或轉私人）");
            }
            if (postUrls.length > 3) lines.push(`\n其餘 ${postUrls.length - 3} 篇連結：${postUrls.slice(3).join("、")}（可用檢視網頁逐篇打開）`);
            if (isFirstPatrol) lines.push("（這是第一次海巡這個帳號，無法判斷哪些是新貼文；下次起會標出新出現的。）");
            seenMap[seenKey] = Array.from(new Set([...previouslySeen, ...postUrls])).slice(-100);
            saveSocialJson(SOCIAL_PATROL_SEEN_KEY, seenMap);
        }
        if (wantStories && !storiesDone) {
            if (platform !== "instagram") {
                lines.push("Threads 限動不支援查看，你沒有看到限動，禁止編造。");
            } else {
                const { cookie, enabled } = getIgInteractCookie();
                if (!enabled || !/sessionid=/.test(cookie)) {
                    lines.push("限動需要登入態才能看：尚未在工具箱「社群留言按讚」登入 caleb613_xyz。你沒有看到限動，誠實告訴使用者請他到工具箱登入，禁止編造限動內容。");
                } else {
                    const stories = await fetchIgStories(handle, cookie, signal);
                    if ("error" in stories) lines.push(stories.error);
                    else { gotAnything = true; lines.push("", ...stories.lines); storyAttachments = stories.attachments; }
                }
            }
        }
        // 追蹤確認放最後；登入已被限流/不被認/checkpoint 時這次直接略過，
        // 不要再打五個目標連環觸發。ensureSocialFollows 本身有全域節流。
        if (patrolCookie && !/429|login_required|checkpoint/.test(loginDiag)) {
            const followLines = await ensureSocialFollows(patrolCookie, signal);
            if (followLines.length) lines.push("", ...followLines);
        }
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return { name: tool.name, success: false, error: `海巡 ${label} @${handle} 失敗（${err instanceof Error ? err.message : String(err)}）。你沒有看到他的動態，誠實告訴使用者巡不到，請對方貼貼文連結或截圖；禁止編造。` };
    }

    if (!gotAnything) {
        return { name: tool.name, success: false, error: `${lines.join("\n")}\n你沒有實際看到 @${handle} 的任何內容，誠實告訴使用者巡不到（可能私人帳號或被擋），請對方貼連結或截圖；禁止編造他的動態。` };
    }
    lines.push("", "海巡完畢。只能根據上面實際看到的內容反應；沒看到的不要編造。權限：IG 只看本帳 _yeh.qh，貼文可查看、可按讚、不能留言，想聊只能在小手機聊天裡討論，限時動態可以回覆（story_reply）；小帳 pai_miao 只在 Threads，可按讚、回覆、Threads 私訊，分享本帳貼文給小帳用 action=share_dm 傳連結到 Threads 私訊、失敗就在聊天裡討論。Threads 本帳與其他帳號只看、可按讚，不回覆。用「社群留言按讚」工具互動（需已在工具箱登入）。", WEB_HONESTY_NOTE);
    return { name: tool.name, success: true, data: lines.join("\n"), mediaAttachments: storyAttachments.length ? storyAttachments : undefined };
}

function igShortcodeToMediaId(shortcode: string): string | null {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let id = 0n;
    for (const ch of shortcode) {
        const idx = alphabet.indexOf(ch);
        if (idx < 0) return null;
        id = id * 64n + BigInt(idx);
    }
    return id.toString();
}

// 護欄：每日上限 5 次、間隔至少 10 分鐘、同一篇/同一則限動只回一次
function checkSocialInteractGuardrails(mediaId: string, action: string): string | null {
    type InteractLog = { at: number; mediaId: string; action: string }[];
    const log = loadSocialJson<InteractLog>(SOCIAL_INTERACT_LOG_KEY, []);
    const now = Date.now();
    if (log.filter(entry => now - entry.at < 24 * 60 * 60 * 1000).length >= 5) {
        return "今天已經留言/按讚/回限動/私訊 5 次了，為了避免帳號被平台判定異常，今天先停。不要假裝這次有成功。";
    }
    const last = log[log.length - 1];
    if (last && now - last.at < 10 * 60 * 1000) {
        return "距離上次留言/按讚/回限動/私訊不到 10 分鐘，太頻繁會被平台盯上，晚點再來。不要假裝這次有成功。";
    }
    if ((action === "comment" || action === "story_reply" || action === "share_dm") && log.some(entry => entry.mediaId === mediaId && entry.action === action)) {
        return action === "comment" ? "這篇你已經留過言了，不要重複留言洗版。"
            : action === "share_dm" ? "這篇你已經傳到 Threads 小帳私訊了，不要重複傳。"
            : "這則限動你已經回過了，不要重複回覆。";
    }
    return null;
}

function recordSocialInteract(mediaId: string, action: string): void {
    type InteractLog = { at: number; mediaId: string; action: string }[];
    const log = loadSocialJson<InteractLog>(SOCIAL_INTERACT_LOG_KEY, []);
    log.push({ at: Date.now(), mediaId, action });
    saveSocialJson(SOCIAL_INTERACT_LOG_KEY, log.slice(-50));
}

async function executeSocialInteractTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    const cookie = String(tool.fixedParams?.session_cookie ?? "").trim();
    if (!cookie || !/sessionid=/.test(cookie)) {
        return { name: tool.name, success: false, error: "社群留言按讚尚未設定：使用者還沒在工具箱登入你的 IG 帳號。你沒有留言成功，不要假裝留過言；可以在聊天裡告訴使用者你想留什麼，請他到工具箱「社群留言按讚」登入。" };
    }
    const postUrl = String(args.post_url ?? args.url ?? "").trim();
    const action = String(args.action ?? "").trim().toLowerCase();
    const text = String(args.text ?? args.comment ?? "").trim();
    if (!["like", "comment", "story_reply", "dm", "share_dm", "follow"].includes(action)) {
        return { name: tool.name, success: false, error: "action 必須是 like（按讚）、comment（只回 Threads 小帳 pai_miao；IG 貼文不能留言）、story_reply（回覆 IG 本帳 _yeh.qh 限動）、dm（Threads 私訊小帳 pai_miao）、share_dm（把貼文連結傳到 Threads 小帳私訊）或 follow（確保追蹤清單）。" };
    }
    if ((action === "comment" || action === "story_reply" || action === "dm") && !text) {
        return { name: tool.name, success: false, error: "留言/回覆/私訊內容 text 不能為空。" };
    }

    // ── 確保追蹤清單：未追蹤自動申請、已追蹤/已申請略過 ──
    if (action === "follow") {
        try {
            const lines = await ensureSocialFollows(cookie, signal, true);
            return { name: tool.name, success: true, data: `${lines.join("\n")}\n私人帳號要等對方接受追蹤後才看得到貼文/限動；還沒接受就誠實說看不到，禁止編造。`, userNotice: "已確認追蹤清單" };
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
            return { name: tool.name, success: false, error: `申請追蹤失敗（${err instanceof Error ? err.message : String(err)}），不要假裝已追蹤。` };
        }
    }

    // ── Threads 私訊：只准小帳 pai_miao；本帳 _yeh.qh 不私訊，IG 不私訊小帳 ──
    if (action === "dm") {
        const handle = String(args.handle ?? args.username ?? args.account ?? SOCIAL_SMALL_HANDLE).trim().replace(/^@/, "").toLowerCase();
        const platformArg = String(args.platform ?? "").trim().toLowerCase();
        if (/insta|ig/.test(platformArg)) {
            return { name: tool.name, success: false, error: `規則：小帳 @${SOCIAL_SMALL_HANDLE} 只在 Threads，不用 IG 私訊。這次沒有送出，不要假裝傳過；改用 Threads 私訊，或在小手機聊天裡討論。` };
        }
        if (handle === SOCIAL_MAIN_HANDLE) {
            return { name: tool.name, success: false, error: `規則：本帳 @${handle} 不私訊（Threads 小帳 pai_miao 可以）。這次沒有送出，不要假裝傳過；想說的話只能在小手機聊天裡跟她討論，或 Threads 私訊小帳。` };
        }
        if (handle !== SOCIAL_SMALL_HANDLE) {
            return { name: tool.name, success: false, error: `規則：私訊只開放 Threads 小帳 @${SOCIAL_SMALL_HANDLE}，@${handle} 不私訊。這次沒有送出，不要假裝傳過。` };
        }
        const guard = checkSocialInteractGuardrails(`dm:${handle}`, action);
        if (guard) return { name: tool.name, success: false, error: guard };
        try {
            throwIfAborted(signal);
            const sent = await sendThreadsDirectText(handle, text, cookie, signal);
            if (!sent.ok) return { name: tool.name, success: false, error: `Threads 私訊 @${handle} 沒有送出（${sent.detail}）。不要假裝傳過，不要反覆重試；改在小手機聊天裡討論，登入態失效請使用者到工具箱重新登入。` };
            recordSocialInteract(`dm:${handle}`, action);
            return { name: tool.name, success: true, data: `已用 caleb613_xyz Threads 私訊小帳 @${handle}：「${text.slice(0, 1000)}」`, userNotice: "已 Threads 私訊小帳" };
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
            return { name: tool.name, success: false, error: `Threads 私訊請求失敗（${err instanceof Error ? err.message : String(err)}），沒有送出。不要假裝傳過；改在小手機聊天裡討論。` };
        }
    }

    // ── 把貼文連結傳到 Threads 小帳私訊聊（本帳貼文也可以；不走 IG 私訊）──
    if (action === "share_dm") {
        const handle = String(args.handle ?? args.username ?? args.account ?? SOCIAL_SMALL_HANDLE).trim().replace(/^@/, "").toLowerCase();
        const platformArg = String(args.platform ?? "").trim().toLowerCase();
        if (/insta|ig/.test(platformArg) || handle !== SOCIAL_SMALL_HANDLE) {
            return { name: tool.name, success: false, error: `規則：貼文只能傳連結到 Threads 小帳 @${SOCIAL_SMALL_HANDLE} 私訊，本帳不私訊、IG 不私訊小帳。這次沒有送出，不要假裝傳過；也可以直接在小手機聊天裡討論這篇。` };
        }
        const shortcode = /instagram\.com\/(?:p|reel|reels)\/([A-Za-z0-9_-]+)/.exec(postUrl)?.[1];
        const threadsCode = /threads\.(?:com|net)\/@[A-Za-z0-9_.]+\/post\/([A-Za-z0-9_-]+)/.exec(postUrl)?.[1];
        const mediaId = shortcode ? igShortcodeToMediaId(shortcode) : threadsCode ? igShortcodeToMediaId(threadsCode) : null;
        if (!postUrl || !mediaId) {
            return { name: tool.name, success: false, error: "share_dm 需要 post_url（IG 本帳或 Threads 貼文連結，先海巡實際看過再傳）。這次沒有送出，不要假裝傳過。" };
        }
        const guard = checkSocialInteractGuardrails(mediaId, action);
        if (guard) return { name: tool.name, success: false, error: guard };
        try {
            throwIfAborted(signal);
            const sent = await sendThreadsDirectText(handle, `${text ? `${text.slice(0, 800)}\n` : ""}${postUrl}`, cookie, signal);
            if (!sent.ok) return { name: tool.name, success: false, error: `貼文連結沒有傳到 Threads 小帳 @${handle} 私訊（${sent.detail}）。不要假裝傳過，不要反覆重試；改在小手機聊天裡討論這篇。` };
            recordSocialInteract(mediaId, action);
            return { name: tool.name, success: true, data: `已把這篇貼文連結傳到 Threads 小帳 @${handle} 私訊${text ? `，附話：「${text.slice(0, 800)}」` : ""}：${postUrl}（誠實說是傳連結，不是原生分享）`, userNotice: "已傳貼文連結到 Threads 小帳" };
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
            return { name: tool.name, success: false, error: `傳貼文連結請求失敗（${err instanceof Error ? err.message : String(err)}），沒有送出。不要假裝傳過；改在小手機聊天裡討論。` };
        }
    }

    // ── 回覆限動（Direct 訊息）──
    if (action === "story_reply") {
        const handle = String(args.handle ?? args.username ?? args.account ?? "").trim().replace(/^@/, "").toLowerCase();
        if (!/^[a-z0-9_.]{1,30}$/.test(handle)) {
            return { name: tool.name, success: false, error: "回覆限動需要 handle（限動主人帳號 ID）。" };
        }
        if (handle !== SOCIAL_MAIN_HANDLE) {
            return { name: tool.name, success: false, error: `規則：IG 只回覆本帳 @${SOCIAL_MAIN_HANDLE} 的限時動態；@${handle} 不回（小帳 @${SOCIAL_SMALL_HANDLE} 只在 Threads）。這次沒有送出，不要假裝回過；想說的話在小手機聊天裡跟她討論，或 Threads 私訊小帳。` };
        }
        const stored = loadSocialJson<Record<string, IgStoryItem[]>>(SOCIAL_STORIES_KEY, {})[handle] || [];
        const index = Math.max(1, Math.floor(Number(args.story_index ?? 1)) || 1);
        const targetId = String(args.story_media_id ?? "").trim();
        const target = targetId ? stored.find(it => it.mediaId === targetId) : stored[index - 1];
        if (!target) {
            return { name: tool.name, success: false, error: `還沒有 @${handle} 限動的紀錄。先用「社群海巡」stories=true 實際看過限動再回覆，不要沒看就回、不要假裝回過。` };
        }
        const guard = checkSocialInteractGuardrails(target.mediaId, action);
        if (guard) return { name: tool.name, success: false, error: guard };
        const uuid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto)
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const form = new URLSearchParams({
            recipient_users: JSON.stringify([[target.userId]]),
            client_context: uuid(),
            mutation_token: uuid(),
            _uuid: uuid(),
            story_media_id: target.mediaId,
            text: text.slice(0, 300),
        });
        try {
            throwIfAborted(signal);
            const res = await proxyFetch("https://www.instagram.com/api/v1/direct_v2/threads/broadcast/story_share/", {
                method: "POST",
                headers: { ...igApiHeaders(cookie), "Content-Type": "application/x-www-form-urlencoded", "Referer": `https://www.instagram.com/${handle}/` },
                body: form.toString(),
                signal,
                timeoutMs: 30_000,
            });
            let ok = res.status >= 200 && res.status < 300;
            try {
                const parsed = JSON.parse(res.text) as { status?: string };
                if (parsed.status && parsed.status !== "ok") ok = false;
            } catch { /* 以 HTTP 狀態為準 */ }
            if (!ok) {
                const challenged = /checkpoint|challenge|login_required|feedback_required/i.test(res.text || "");
                return { name: tool.name, success: false, error: challenged
                    ? "IG 要求重新驗證登入（登入態可能已失效或帳號被平台盯上），限動回覆沒有送出。誠實告訴使用者到工具箱重新登入 caleb613_xyz，不要假裝回過，也不要反覆重試。"
                    : `IG 回應失敗（HTTP ${res.status}），限動回覆沒有送出。不要假裝回過，不要反覆重試。` };
            }
            recordSocialInteract(target.mediaId, action);
            return { name: tool.name, success: true, data: `已用 caleb613_xyz 回覆 @${handle} 的限動 ${index}：「${text.slice(0, 300)}」`, userNotice: "已回覆限動" };
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
            return { name: tool.name, success: false, error: `限動回覆請求失敗（${err instanceof Error ? err.message : String(err)}），沒有送出。不要假裝回過。` };
        }
    }

    if (/threads\.(?:com|net)\/@[A-Za-z0-9_.]+\/post\//.test(postUrl)) {
        return replyThreadsPost(tool, postUrl, action, text, cookie, signal);
    }
    const shortcodeMatch = /instagram\.com\/(?:p|reel|reels)\/([A-Za-z0-9_-]+)/.exec(postUrl);
    if (!shortcodeMatch) {
        return { name: tool.name, success: false, error: "貼文連結格式不對（要 IG 貼文/Reel 或 Threads 貼文連結）。你沒有留言成功，不要假裝留過。" };
    }
    const mediaId = igShortcodeToMediaId(shortcodeMatch[1]);
    if (!mediaId) return { name: tool.name, success: false, error: "無法解析貼文連結。" };

    // 規則：IG 貼文只能按讚、不能留言（本帳 _yeh.qh 也不例外）；想聊只能
    // 在小手機聊天裡討論，或把連結傳到 Threads 小帳私訊（share_dm）。
    // IG 限時動態可以回覆，走上面的 story_reply。
    if (action === "comment") {
        return { name: tool.name, success: false, error: "規則：IG 貼文只能按讚，不能留言。這次沒有留言，不要假裝留過；想聊這篇只能在小手機聊天裡跟她討論，或用 share_dm 把連結傳到 Threads 小帳 pai_miao 私訊。" };
    }

    const guard = checkSocialInteractGuardrails(mediaId, action);
    if (guard) return { name: tool.name, success: false, error: guard };

    const csrf = /csrftoken=([^;\s]+)/.exec(cookie)?.[1] || "";
    const endpoint = action === "like"
        ? `https://www.instagram.com/api/v1/media/${mediaId}/like/`
        : `https://www.instagram.com/api/v1/media/${mediaId}/comments/`;
    const body = action === "comment"
        ? `comment_text=${encodeURIComponent(text.slice(0, 300))}`
        : "";
    try {
        throwIfAborted(signal);
        const res = await proxyFetch(endpoint, {
            method: "POST",
            headers: {
                ...WEB_FETCH_HEADERS,
                "Cookie": cookie,
                "X-CSRFToken": csrf,
                "X-IG-App-ID": "936619743392459",
                "X-Requested-With": "XMLHttpRequest",
                "Content-Type": "application/x-www-form-urlencoded",
                "Referer": postUrl,
            },
            body,
            signal,
            timeoutMs: 30_000,
        });
        let ok = res.status >= 200 && res.status < 300;
        try {
            const parsed = JSON.parse(res.text) as { status?: string };
            if (parsed.status && parsed.status !== "ok") ok = false;
        } catch { /* 非 JSON 回應以 HTTP 狀態為準 */ }
        if (!ok) {
            const challenged = /checkpoint|challenge|login_required|feedback_required/i.test(res.text);
            return {
                name: tool.name,
                success: false,
                error: challenged
                    ? "IG 要求重新驗證登入（登入態可能已失效或帳號被平台盯上），這次按讚沒有成功。誠實告訴使用者到工具箱重新登入 caleb613_xyz，不要假裝按過讚，也不要反覆重試。"
                    : `IG 回應失敗（HTTP ${res.status}），這次按讚沒有成功。不要假裝按過讚，不要反覆重試。`,
            };
        }
        recordSocialInteract(mediaId, action);
        return {
            name: tool.name,
            success: true,
            data: action === "like"
                ? `已用 caleb613_xyz 對這篇貼文按讚：${postUrl}`
                : `已用 caleb613_xyz 在這篇貼文留言「${text.slice(0, 300)}」：${postUrl}`,
            userNotice: action === "like" ? "已按讚" : "已留言",
        };
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError" && signal?.aborted) throw err;
        return { name: tool.name, success: false, error: `按讚請求失敗（${err instanceof Error ? err.message : String(err)}），沒有成功。不要假裝按過讚。` };
    }
}

async function executeRestTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    if (tool.id === "builtin_web_search") return executeWebSearchTool(tool, args, signal);
    if (tool.id === "builtin_web_reader") return executeWebReaderTool(tool, args, signal);
    if (tool.id === "builtin_social_patrol") return executeSocialPatrolTool(tool, args, signal);
    if (tool.id === "builtin_social_interact") return executeSocialInteractTool(tool, args, signal);
    try {
        throwIfAborted(signal);
        const typedFixed: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.fixedParams || {})) {
            if (v === "true") { typedFixed[k] = true; }
            else if (v === "false") { typedFixed[k] = false; }
            else if (v !== "" && !isNaN(Number(v))) { typedFixed[k] = Number(v); }
            else { typedFixed[k] = v; }
        }
        const mergedArgs = { ...args, ...typedFixed };
        const consumedKeys = new Set<string>();
        const headers: Record<string, string> = renderRestHeaders({ ...tool.headers }, mergedArgs, consumedKeys);

        let url = renderTemplateString(tool.endpoint, mergedArgs, consumedKeys, { encodeForUrl: true });
        let body: unknown = undefined;

        if (tool.method === "GET") {
            const params = new URLSearchParams();
            for (const [k, v] of Object.entries(mergedArgs)) {
                if (!consumedKeys.has(k) && v !== undefined && v !== "") params.set(k, String(v));
            }
            const query = params.toString();
            if (query) {
                const sep = url.includes("?") ? "&" : "?";
                url = `${url}${sep}${query}`;
            }
        } else {
            headers["Content-Type"] = headers["Content-Type"] || "application/json";
            body = tool.bodyTemplate?.trim()
                ? renderRestBodyTemplate(tool.bodyTemplate.trim(), mergedArgs, consumedKeys)
                : mergedArgs;
        }

        let resStatus: number;
        let resText: string;
        let binaryAttachments: MediaAttachment[] | undefined;

        if (tool.directFetch ?? true) {
            const controller = new AbortController();
            const detachExternalAbort = attachAbortSignal(controller, signal);
            const timeout = setTimeout(() => controller.abort(), 120_000);
            const fetchOptions: RequestInit = { method: tool.method, headers, signal: controller.signal };
            if (body !== undefined && tool.method !== "GET") {
                fetchOptions.body = JSON.stringify(body);
            }
            let res: Response;
            try {
                res = await fetch(url, fetchOptions);
                throwIfAborted(signal);
                resStatus = res.status;
            } finally {
                clearTimeout(timeout);
                detachExternalAbort();
            }

            if (resStatus >= 200 && resStatus < 300) {
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                const isBinaryCt = ct.includes("zip") || ct.includes("octet-stream") || ct.includes("pdf")
                    || ct.startsWith("image/") || ct.startsWith("audio/") || ct.startsWith("video/");

                if (isBinaryCt) {
                    const blob = await res.blob();
                    throwIfAborted(signal);
                    const sniffed = await sniffBlobType(blob);
                    throwIfAborted(signal);

                    if (sniffed.isZip || ct.includes("zip")) {
                        const extracted = await extractMediaFromZip(blob).catch(() => null);
                        if (extracted) {
                            binaryAttachments = extracted.attachments;
                            resText = extracted.summary;
                        } else {
                            const ref = await storeMediaBlob(blob, sniffed.mime, "file");
                            throwIfAborted(signal);
                            binaryAttachments = [{ type: "file", url: ref, title: "archive.zip" }];
                            resText = "[file: archive.zip]";
                        }
                    } else {
                        const mime = sniffed.mime !== "application/octet-stream" ? sniffed.mime : (blob.type || ct);
                        const category = sniffed.category;
                        const ext = mime.split("/").pop() || "bin";
                        const ref = await storeMediaBlob(blob, mime, category);
                        throwIfAborted(signal);
                        binaryAttachments = [{ type: category, url: ref, title: `file.${ext}` }];
                        resText = `[${category}: file.${ext}]`;
                    }
                } else {
                    resText = await res.text();
                    throwIfAborted(signal);
                }
            } else {
                resText = await res.text();
                throwIfAborted(signal);
            }
        } else {
            const res = await proxyFetch(url, { method: tool.method, headers, body, signal });
            resStatus = res.status;
            if (resStatus >= 200 && resStatus < 300) {
                try {
                    const parsed = JSON.parse(res.text);
                    if (parsed._binary && parsed.data) {
                        const ct = (parsed.contentType || "").toLowerCase();
                        const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
                        const blob = new Blob([raw], { type: ct });
                        throwIfAborted(signal);
                        const sniffed = await sniffBlobType(blob);
                        throwIfAborted(signal);

                        if (sniffed.isZip || ct.includes("zip")) {
                            const extracted = await extractMediaFromZip(blob).catch(() => null);
                            if (extracted) {
                                binaryAttachments = extracted.attachments;
                                resText = extracted.summary;
                            } else {
                                const ref = await storeMediaBlob(blob, sniffed.mime, "file");
                                throwIfAborted(signal);
                                binaryAttachments = [{ type: "file", url: ref, title: "archive.zip" }];
                                resText = "[file: archive.zip]";
                            }
                        } else {
                            const mime = sniffed.mime !== "application/octet-stream" ? sniffed.mime : (ct || "application/octet-stream");
                            const category = sniffed.category;
                            const ext = mime.split("/").pop() || "bin";
                            const ref = await storeMediaBlob(blob, mime, category);
                            throwIfAborted(signal);
                            binaryAttachments = [{ type: category, url: ref, title: `file.${ext}` }];
                            resText = `[${category}: file.${ext}]`;
                        }
                    } else {
                        resText = res.text;
                    }
                } catch {
                    resText = res.text;
                }
            } else {
                resText = res.text;
            }
        }

        if (resStatus < 200 || resStatus >= 300) {
            return { name: tool.name, success: false, error: formatHttpToolError(resStatus, resText) };
        }

        if (binaryAttachments?.length) {
            const labels = binaryAttachments.map(a => ({ audio: "音訊", image: "圖片", video: "影片", file: "檔案" })[a.type] || "檔案");
            const unique = [...new Set(labels)];
            return {
                name: tool.name, success: true,
                data: `${unique.join("/")}已自動傳送給使用者（共 ${binaryAttachments.length} 個）。不要再用文字標籤描述或重複傳送。`,
                mediaAttachments: binaryAttachments,
            };
        }

        const { text: processed, attachments } = await replaceBase64WithRefs(resText, signal);
        throwIfAborted(signal);
        const result: ToolResult = { name: tool.name, success: true, data: truncate(processed) };
        if (attachments.length > 0) {
            result.mediaAttachments = attachments;
            const labels = attachments.map(a => ({ audio: "音訊", image: "圖片", video: "影片", file: "檔案" })[a.type] || "檔案");
            const unique = [...new Set(labels)];
            result.data = attachments.length === 1
                ? `${unique[0]}已自動傳送給使用者。不要再用文字標籤描述或重複傳送。`
                : `${unique.join("/")}已自動傳送給使用者（共 ${attachments.length} 個）。不要再用文字標籤描述或重複傳送。`;
        }
        return result;
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
            if (signal?.aborted) throw err;
            return { name: tool.name, success: false, error: "REST 工具請求超時（120秒）" };
        }
        return { name: tool.name, success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

function formatHttpToolError(status: number, text: string): string {
    try {
        const parsed = JSON.parse(text) as { error?: unknown; cause?: unknown; url?: unknown };
        if (typeof parsed.error === "string" && parsed.error.trim()) {
            const parts = [`HTTP ${status}: ${parsed.error.trim()}`];
            if (typeof parsed.cause === "string" && parsed.cause.trim() && !parsed.error.includes(parsed.cause)) {
                parts.push(`原因：${parsed.cause.trim()}`);
            }
            if (typeof parsed.url === "string" && parsed.url.trim()) {
                parts.push(`地址：${parsed.url.trim()}`);
            }
            return parts.join("\n");
        }
    } catch {
        // Non-JSON error bodies are shown as-is below.
    }
    return `HTTP ${status}: ${text.slice(0, 200)}`;
}

// ══════════════════════════════════════════════
// MCP Protocol Implementation
// ══════════════════════════════════════════════

const MCP_PROTOCOL_VERSION = "2024-11-05";
const MCP_CLIENT_INFO = { name: "ai-virtual-phone", version: "1.0.0" };

type McpOAuthMetadata = {
    issuer?: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    registration_endpoint?: string;
    code_challenge_methods_supported?: string[];
    grant_types_supported?: string[];
    response_types_supported?: string[];
    scopes_supported?: string[];
};

type McpProtectedResourceMetadata = {
    authorization_servers?: string[];
};

type ResolvedMcpOAuthMetadata = {
    metadata: McpOAuthMetadata;
    protectedResourceMetadataUrl?: string;
    authorizationServerUrl?: string;
};

type McpOAuthPendingState = {
    state: string;
    serverId: string;
    serverName: string;
    serverDescription?: string;
    serverUrl: string;
    serverEnabled: boolean;
    serverHeaders?: Record<string, string>;
    redirectUri: string;
    codeVerifier: string;
    clientId: string;
    clientSecret?: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    authorizationServerUrl?: string;
    protectedResourceMetadataUrl?: string;
    createdAt: number;
};

type McpOAuthCallbackState = {
    state: string;
    code?: string;
    error?: string;
    createdAt: number;
};

const MCP_OAUTH_PENDING_STORAGE_KEY = "ai_phone_mcp_oauth_pending_v1";
export const MCP_OAUTH_CALLBACK_STORAGE_KEY = "ai_phone_mcp_oauth_callback_v1";
const MCP_OAUTH_MAX_AGE_MS = 10 * 60 * 1000;
const MCP_OAUTH_CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;
// Per-probe timeout for OAuth metadata discovery. Candidates are tried in parallel,
// so a missing/hanging .well-known URL fails fast instead of stalling the whole flow.
const MCP_OAUTH_DISCOVERY_TIMEOUT_MS = 8000;

// In-memory caches
const _mcpSessions = new Map<string, string>(); // serverId → sessionId
const _mcpSseEndpoints = new Map<string, string>(); // serverId → resolved message endpoint URL

/**
 * Detect if an MCP server uses SSE transport (by URL pattern).
 * SSE servers typically end with /sse, Streamable HTTP with /mcp.
 */
function isSseUrl(url: string): boolean {
    return url.endsWith("/sse") || url.includes("/sse?");
}

/**
 * Discover the SSE message endpoint by connecting to the SSE URL.
 * Returns the full message endpoint URL.
 */
async function discoverSseEndpoint(serverUrl: string, serverId: string, signal?: AbortSignal): Promise<string> {
    const cached = _mcpSseEndpoints.get(serverId);
    if (cached) return cached;

    const res = await proxyFetch(serverUrl, { method: "SSE_DISCOVER", signal });
    const data = JSON.parse(res.text);
    const endpointPath = data.endpointPath;

    if (!endpointPath) {
        const debug = data.debug || "";
        throw new Error(`SSE 伺服器未返回 endpoint 路徑。收到: ${debug.slice(0, 200)}`);
    }

    // Resolve relative path against server URL, preserving original query params (like key=xxx)
    let fullUrl: string;
    if (endpointPath.startsWith("http")) {
        fullUrl = endpointPath;
    } else {
        const base = new URL(serverUrl);
        const endpointUrl = new URL(endpointPath, base.origin);
        // Merge original query params (e.g., key=xxx) into the endpoint URL
        for (const [k, v] of base.searchParams.entries()) {
            if (!endpointUrl.searchParams.has(k)) {
                endpointUrl.searchParams.set(k, v);
            }
        }
        fullUrl = endpointUrl.toString();
    }

    _mcpSseEndpoints.set(serverId, fullUrl);
    return fullUrl;
}

// ── MCP JSON-RPC helper ───────────────────────

let _mcpRequestId = 1;

function extractSseMessageData(text: string): string[] {
    const messages: string[] = [];
    let eventName = "";
    let dataLines: string[] = [];

    const flush = () => {
        if (dataLines.length > 0 && (!eventName || eventName === "message")) {
            const data = dataLines.join("\n").trim();
            if (data && data !== "[DONE]") messages.push(data);
        }
        eventName = "";
        dataLines = [];
    };

    for (const rawLine of text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
        if (rawLine === "") {
            flush();
            continue;
        }
        if (rawLine.startsWith(":")) continue;

        const separator = rawLine.indexOf(":");
        const field = separator >= 0 ? rawLine.slice(0, separator) : rawLine;
        let value = separator >= 0 ? rawLine.slice(separator + 1) : "";
        if (value.startsWith(" ")) value = value.slice(1);

        if (field === "event") eventName = value.trim();
        else if (field === "data") dataLines.push(value);
    }

    flush();
    return messages;
}

function parseMcpJsonRpcText(text: string): { result?: unknown; error?: unknown } {
    const trimmed = text.trim();
    try {
        return JSON.parse(trimmed) as { result?: unknown; error?: unknown };
    } catch (jsonError) {
        const messages = extractSseMessageData(trimmed);
        for (const message of messages) {
            try {
                return JSON.parse(message) as { result?: unknown; error?: unknown };
            } catch {
                // Try the next SSE message before surfacing the original parse error.
            }
        }
        throw jsonError;
    }
}

function normalizeMcpJsonRpcError(error: unknown): { code: number; message: string } | undefined {
    if (!error) return undefined;
    if (typeof error === "object") {
        const record = error as Record<string, unknown>;
        const code = typeof record.code === "number" ? record.code : -1;
        const message = typeof record.message === "string" ? record.message : JSON.stringify(error);
        return { code, message };
    }
    return { code: -1, message: String(error) };
}

async function mcpRequest(
    serverUrl: string,
    method: string,
    params?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
    isNotification?: boolean,
    useSse?: boolean,
    signal?: AbortSignal,
    directFetch?: boolean,
): Promise<{ result?: unknown; error?: { code: number; message: string }; headers: Record<string, string> }> {
    throwIfAborted(signal);
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        ...extraHeaders,
    };

    const body: Record<string, unknown> = {
        jsonrpc: "2.0",
        method,
        ...(params ? { params } : {}),
    };
    if (!isNotification) body.id = _mcpRequestId++;

    // SSE transport: use SSE_REQUEST which handles the full SSE flow
    const proxyMethod = useSse ? "SSE_REQUEST" : "POST";

    let res: { status: number; text: string; headers: Record<string, string> };
    if (directFetch) {
        if (useSse) {
            return { error: { code: -1, message: "直連模式暫不支援 SSE 傳輸的 MCP。請改用 Streamable HTTP 地址（通常以 /mcp 結尾），或關閉該伺服器的直連模式。" }, headers: {} };
        }
        res = await directMcpFetch(serverUrl, { headers, body, signal });
    } else {
        res = await proxyFetch(serverUrl, {
            method: proxyMethod,
            headers,
            body,
            signal,
        });
    }

    if (res.status === 401) {
        // 把響應體帶回去：401 可能來自應用登入閘道器、隧道/反代或 MCP 伺服器本身，
        // 上層靠 body + WWW-Authenticate 頭才能區分並給出正確指引。
        return { error: { code: 401, message: res.text.slice(0, 300) || "Unauthorized" }, headers: res.headers };
    }

    if (res.status < 200 || res.status >= 300) {
        // Try to extract detailed error from response body
        let errDetail = `HTTP ${res.status}`;
        try {
            const parsed = parseMcpJsonRpcText(res.text);
            const parsedError = normalizeMcpJsonRpcError(parsed.error);
            if (parsedError) errDetail = parsedError.message;
        } catch { errDetail += `: ${res.text.slice(0, 200)}`; }
        return { error: { code: res.status, message: errDetail }, headers: res.headers };
    }

    try {
        const json = parseMcpJsonRpcText(res.text);
        return { result: json.result, error: normalizeMcpJsonRpcError(json.error), headers: res.headers };
    } catch {
        return { error: { code: -1, message: "Invalid JSON response" }, headers: res.headers };
    }
}

// ── MCP Initialize Handshake ──────────────────

/**
 * 401 分流：同一個狀態碼可能來自三個完全不同的地方，指錯路會讓使用者在
 * 「OAuth 授權」按鈕上打轉（伺服器不支援 OAuth 時那條路是死衚衕）。
 */
function describeMcpUnauthorized(wwwAuthenticate: string | undefined, bodyText: string): string {
    // 託管部署下 middleware 對 /api/tool-proxy 的登入攔截——和 MCP 伺服器無關
    if ((bodyText.includes("請先登入") || bodyText.includes("请先登录"))) {
        return "鑑權失敗（401）：應用登入已過期，請重新整理頁面重新登入後再試（與 MCP 伺服器配置無關）。";
    }
    // 標準 MCP OAuth 伺服器會帶 WWW-Authenticate 頭，此時點授權按鈕才是正解
    if (wwwAuthenticate) {
        return "需要 OAuth 授權。請在設定中點選「授權」按鈕。";
    }
    return "鑑權失敗（401）：Token 可能無效或已過期。本地工具類 MCP 通常不支援 OAuth，"
        + "請在設定中檢查「訪問 Token」是否為最新值（這類工具重啟後 token 會變化），不必點選授權按鈕。";
}

async function mcpInitialize(server: McpServerConfig, signal?: AbortSignal): Promise<{ success: boolean; error?: string }> {
    throwIfAborted(signal);
    // Check in-memory session cache
    const cachedSession = _mcpSessions.get(server.id);
    if (cachedSession) {
        server.sessionId = cachedSession;
        return { success: true };
    }

    // Refresh token if needed
    await ensureTokenFresh(server, signal);

    const authHeaders = buildMcpAuthHeaders(server);

    const useSse = isSseUrl(server.url);

    // For SSE: use the original SSE URL (proxy handles the full flow)
    // For Streamable HTTP: use the server URL directly
    const requestUrl = useSse ? server.url : server.url;

    // Step 1: initialize
    const initRes = await mcpRequest(requestUrl, "initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
    }, authHeaders, false, useSse, signal, server.directFetch);

    // Handle 401 — 按來源分流：應用登入閘道器 / 真 OAuth 伺服器 / Token 失效
    if (initRes.error?.code === 401) {
        return { success: false, error: describeMcpUnauthorized(initRes.headers["www-authenticate"], initRes.error.message) };
    }

    if (initRes.error) {
        return { success: false, error: initRes.error.message };
    }

    // Store session ID in memory cache
    const sessionId = initRes.headers["mcp-session-id"];
    if (sessionId) {
        server.sessionId = sessionId;
        _mcpSessions.set(server.id, sessionId);
    }

    // Step 2: send initialized notification (no id, no response expected)
    await mcpRequest(requestUrl, "notifications/initialized", {}, {
        ...authHeaders,
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    }, true, useSse, signal, server.directFetch);

    return { success: true };
}

async function ensureTokenFresh(server: McpServerConfig, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    if (!server.accessToken || !server.tokenExpiresAt || !server.refreshToken) return;
    // Refresh if token expires within 60 seconds
    if (Date.now() < server.tokenExpiresAt - 60_000) return;

    try {
        let tokenEndpoint = server.oauthTokenEndpoint;
        if (!tokenEndpoint) {
            // We need the token endpoint — discover it from the protected resource metadata.
            const probe = await mcpRequest(server.url, "initialize", {
                protocolVersion: MCP_PROTOCOL_VERSION,
                capabilities: {},
                clientInfo: MCP_CLIENT_INFO,
            }, undefined, false, undefined, signal, server.directFetch);
            const resolved = await resolveMcpOAuthMetadata(server.url, probe.headers["www-authenticate"] || "", signal);
            tokenEndpoint = resolved.metadata.token_endpoint;
            server.oauthTokenEndpoint = tokenEndpoint;
            server.oauthAuthorizationEndpoint = resolved.metadata.authorization_endpoint;
            server.oauthRegistrationEndpoint = resolved.metadata.registration_endpoint;
            server.oauthAuthorizationServer = resolved.authorizationServerUrl;
            server.oauthProtectedResourceMetadataUrl = resolved.protectedResourceMetadataUrl;
        }
        if (!tokenEndpoint) return;

        const tokenBody: Record<string, string> = {
            grant_type: "refresh_token",
            refresh_token: server.refreshToken,
            client_id: server.oauthClientId || "ai-virtual-phone",
        };
        if (server.oauthClientSecret) tokenBody.client_secret = server.oauthClientSecret;

        const tokenRes = await proxyFetch(tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            signal,
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status === 200) {
            const data = JSON.parse(tokenRes.text);
            server.accessToken = data.access_token;
            if (data.refresh_token) server.refreshToken = data.refresh_token;
            server.tokenExpiresAt = data.expires_in ? Date.now() + data.expires_in * 1000 : undefined;
            persistMcpOAuthState(server);
        }
    } catch (err) {
        if (isAbortError(err)) throw err;
        // Keep the existing token if refresh fails.
    }
}

/** 使用者常把 "Bearer xxx" 整段粘進 Token 欄，發出去會變成 "Bearer Bearer xxx"——這裡兜底剝掉字首。 */
function bearerAuthValue(accessToken: string): string {
    return `Bearer ${accessToken.replace(/^bearer\s+/i, "")}`;
}

function buildMcpAuthHeaders(server: McpServerConfig): Record<string, string> {
    const headers: Record<string, string> = cleanHeaders(server.headers);
    if (server.accessToken) {
        headers["Authorization"] = bearerAuthValue(server.accessToken);
    }
    return headers;
}

function getMcpSessionHeaders(server: McpServerConfig): Record<string, string> {
    const headers: Record<string, string> = cleanHeaders(server.headers);
    if (server.sessionId) headers["Mcp-Session-Id"] = server.sessionId;
    if (server.accessToken) headers["Authorization"] = bearerAuthValue(server.accessToken);
    return headers;
}

function cleanHeaders(headers?: Record<string, string>): Record<string, string> {
    const cleaned: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers || {})) {
        const headerName = key.trim();
        if (!headerName || !value) continue;
        cleaned[headerName] = value;
    }
    return cleaned;
}

function hasOAuthEndpoints(value: unknown): value is McpOAuthMetadata {
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    return typeof record.authorization_endpoint === "string" && typeof record.token_endpoint === "string";
}

function parseWwwAuthenticateParam(header: string, name: string): string | undefined {
    const match = new RegExp(`${name}\\s*=\\s*(?:"([^"]+)"|([^,\\s]+))`, "i").exec(header);
    return (match?.[1] || match?.[2] || "").trim() || undefined;
}

function uniqueNonEmpty(values: Array<string | undefined>): string[] {
    return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
}

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, "");
}

function getProtectedResourceMetadataUrls(serverUrl: string, wwwAuthenticate: string): string[] {
    const fromHeader = parseWwwAuthenticateParam(wwwAuthenticate, "resource_metadata")
        || parseWwwAuthenticateParam(wwwAuthenticate, "resource_metadata_uri");

    const candidates: Array<string | undefined> = [fromHeader];
    try {
        const url = new URL(serverUrl);
        const pathBase = trimTrailingSlash(url.pathname || "");
        if (pathBase) {
            candidates.push(`${url.origin}${pathBase}/.well-known/oauth-protected-resource`);
        }
        candidates.push(`${url.origin}/.well-known/oauth-protected-resource`);
    } catch {
        candidates.push(`${trimTrailingSlash(serverUrl)}/.well-known/oauth-protected-resource`);
    }

    return uniqueNonEmpty(candidates);
}

function getAuthorizationServerMetadataUrls(authorizationServerUrl: string): string[] {
    const candidates: Array<string | undefined> = [];
    try {
        const url = new URL(authorizationServerUrl);
        const pathBase = trimTrailingSlash(url.pathname || "");
        if (pathBase) {
            candidates.push(`${url.origin}${pathBase}/.well-known/oauth-authorization-server`);
        }
        candidates.push(`${url.origin}/.well-known/oauth-authorization-server`);
    } catch {
        candidates.push(`${trimTrailingSlash(authorizationServerUrl)}/.well-known/oauth-authorization-server`);
    }
    return uniqueNonEmpty(candidates);
}

async function fetchJsonObject(url: string, signal?: AbortSignal): Promise<unknown | null> {
    try {
        const res = await proxyFetch(url, { method: "GET", signal, timeoutMs: MCP_OAUTH_DISCOVERY_TIMEOUT_MS });
        if (res.status < 200 || res.status >= 300) return null;
        const parsed = JSON.parse(res.text);
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch (err) {
        // A user-initiated abort cancels the whole flow; a per-probe timeout (or any
        // network error) just means this candidate failed — skip it and try the rest.
        if (signal?.aborted) throw err;
        return null;
    }
}

async function resolveAuthorizationServerMetadata(
    authorizationServerUrl: string,
    signal?: AbortSignal,
): Promise<{ metadata: McpOAuthMetadata; metadataUrl: string } | null> {
    // Probe all candidate URLs in parallel, then pick the first valid one in priority order.
    const metadataUrls = getAuthorizationServerMetadataUrls(authorizationServerUrl);
    const fetched = await Promise.all(
        metadataUrls.map((metadataUrl) => fetchJsonObject(metadataUrl, signal).then((parsed) => ({ metadataUrl, parsed }))),
    );
    for (const { metadataUrl, parsed } of fetched) {
        if (hasOAuthEndpoints(parsed)) {
            return { metadata: parsed, metadataUrl };
        }
    }
    return null;
}

async function resolveMcpOAuthMetadata(
    serverUrl: string,
    wwwAuthenticate = "",
    signal?: AbortSignal,
): Promise<ResolvedMcpOAuthMetadata> {
    // Probe all protected-resource metadata candidates in parallel; evaluate results
    // in priority order so behaviour matches the old sequential loop, minus the stalls.
    const prmUrls = getProtectedResourceMetadataUrls(serverUrl, wwwAuthenticate);
    const fetched = await Promise.all(
        prmUrls.map((url) => fetchJsonObject(url, signal).then((parsed) => ({ url, parsed }))),
    );

    for (const { url: protectedResourceMetadataUrl, parsed } of fetched) {
        if (!parsed) continue;

        if (hasOAuthEndpoints(parsed)) {
            return { metadata: parsed, protectedResourceMetadataUrl };
        }

        const protectedResource = parsed as McpProtectedResourceMetadata;
        const authorizationServers = Array.isArray(protectedResource.authorization_servers)
            ? protectedResource.authorization_servers.filter((url): url is string => typeof url === "string" && Boolean(url.trim()))
            : [];

        // Resolve the linked authorization servers in parallel, first valid in priority order.
        const resolvedList = await Promise.all(
            authorizationServers.map((authorizationServerUrl) =>
                resolveAuthorizationServerMetadata(authorizationServerUrl, signal).then((resolved) => ({ authorizationServerUrl, resolved })),
            ),
        );
        for (const { authorizationServerUrl, resolved } of resolvedList) {
            if (resolved) {
                return {
                    metadata: resolved.metadata,
                    protectedResourceMetadataUrl,
                    authorizationServerUrl,
                };
            }
        }
    }

    throw new Error("無法發現 OAuth 授權端點——該伺服器可能不支援 OAuth。若已有 Token，直接填入「訪問 Token」即可，無需授權。");
}

function persistMcpOAuthState(server: McpServerConfig): void {
    const servers = loadMcpServers();
    const idx = servers.findIndex(s => s.id === server.id);
    if (idx >= 0) {
        servers[idx] = {
            ...servers[idx],
            accessToken: server.accessToken,
            refreshToken: server.refreshToken,
            tokenExpiresAt: server.tokenExpiresAt,
            oauthClientId: server.oauthClientId,
            oauthClientSecret: server.oauthClientSecret,
            oauthTokenEndpoint: server.oauthTokenEndpoint,
            oauthAuthorizationEndpoint: server.oauthAuthorizationEndpoint,
            oauthRegistrationEndpoint: server.oauthRegistrationEndpoint,
            oauthAuthorizationServer: server.oauthAuthorizationServer,
            oauthProtectedResourceMetadataUrl: server.oauthProtectedResourceMetadataUrl,
        };
        saveMcpServers(servers);
    }
}

function readStorageJson<T>(key: string): T | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

function writeStorageJson(key: string, value: unknown): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch { /* ignore storage failures */ }
}

function removeStorageKey(key: string): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.removeItem(key);
    } catch { /* ignore storage failures */ }
}

function clearMcpOAuthFlow(): void {
    removeStorageKey(MCP_OAUTH_PENDING_STORAGE_KEY);
    removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);
}

function consumeStoredOAuthCallback(expectedState: string): McpOAuthCallbackState | null {
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    if (!callback || callback.state !== expectedState) return null;
    removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    return callback;
}

export function hasPendingMcpOAuthCallback(): boolean {
    const pending = readStorageJson<McpOAuthPendingState>(MCP_OAUTH_PENDING_STORAGE_KEY);
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    return Boolean(pending?.state && callback?.state && pending.state === callback.state);
}

export async function completePendingMcpOAuthCallback(): Promise<{ completed: boolean; success?: boolean; error?: string; serverName?: string }> {
    const pending = readStorageJson<McpOAuthPendingState>(MCP_OAUTH_PENDING_STORAGE_KEY);
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    if (!pending || !callback || pending.state !== callback.state) {
        return { completed: false };
    }

    if (Date.now() - pending.createdAt > MCP_OAUTH_MAX_AGE_MS) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: "OAuth 授權已過期，請重新授權。", serverName: pending.serverName };
    }

    if (callback.error) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: callback.error, serverName: pending.serverName };
    }

    if (!callback.code) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: "OAuth 回撥沒有返回授權碼。", serverName: pending.serverName };
    }

    try {
        const tokenBody: Record<string, string> = {
            grant_type: "authorization_code",
            code: callback.code,
            redirect_uri: pending.redirectUri,
            client_id: pending.clientId,
            code_verifier: pending.codeVerifier,
        };
        if (pending.clientSecret) tokenBody.client_secret = pending.clientSecret;

        const tokenRes = await proxyFetch(pending.tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status !== 200) {
            clearMcpOAuthFlow();
            return { completed: true, success: false, error: `Token 請求失敗: ${tokenRes.text.slice(0, 200)}`, serverName: pending.serverName };
        }

        const tokenData = JSON.parse(tokenRes.text);
        const servers = loadMcpServers();
        const idx = servers.findIndex(s => s.id === pending.serverId);
        const now = Date.now();
        const baseServer: McpServerConfig = idx >= 0 ? servers[idx] : {
            id: pending.serverId,
            name: pending.serverName,
            description: pending.serverDescription,
            url: pending.serverUrl,
            enabled: pending.serverEnabled,
            headers: pending.serverHeaders,
            createdAt: pending.createdAt,
            updatedAt: now,
        };

        const nextServer: McpServerConfig = {
            ...baseServer,
            name: baseServer.name || pending.serverName,
            url: baseServer.url || pending.serverUrl,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            tokenExpiresAt: tokenData.expires_in ? now + tokenData.expires_in * 1000 : undefined,
            oauthClientId: pending.clientId,
            oauthClientSecret: pending.clientSecret,
            oauthTokenEndpoint: pending.tokenEndpoint,
            oauthAuthorizationEndpoint: pending.authorizationEndpoint,
            oauthRegistrationEndpoint: pending.registrationEndpoint,
            oauthAuthorizationServer: pending.authorizationServerUrl,
            oauthProtectedResourceMetadataUrl: pending.protectedResourceMetadataUrl,
            updatedAt: now,
        };

        if (idx >= 0) {
            servers[idx] = nextServer;
        } else {
            servers.unshift(nextServer);
        }
        saveMcpServers(servers);
        clearMcpOAuthFlow();
        return { completed: true, success: true, serverName: nextServer.name };
    } catch (err) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: err instanceof Error ? err.message : String(err), serverName: pending.serverName };
    }
}

// ── MCP Tool Execution (with handshake) ───────

async function executeMcpTool(server: McpServerConfig, toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    try {
        throwIfAborted(signal);
        // Ensure initialized
        const init = await mcpInitialize(server, signal);
        if (!init.success) {
            return { name: toolName, success: false, error: init.error || "MCP 初始化失敗" };
        }

        const useSse = isSseUrl(server.url);
        const requestUrl = server.url;
        const res = await mcpRequest(requestUrl, "tools/call", {
            name: toolName,
            arguments: args,
        }, getMcpSessionHeaders(server), false, useSse, signal, server.directFetch);

        // Session expired — retry once
        if (res.error?.code === 401 || res.error?.code === 404) {
            server.sessionId = undefined;
            _mcpSessions.delete(server.id);
            _mcpSseEndpoints.delete(server.id);
            const reinit = await mcpInitialize(server, signal);
            if (!reinit.success) {
                return { name: toolName, success: false, error: reinit.error || "MCP 重新初始化失敗" };
            }
            const retry = await mcpRequest(server.url, "tools/call", {
                name: toolName,
                arguments: args,
            }, getMcpSessionHeaders(server), false, useSse, signal, server.directFetch);

            if (retry.error) {
                return { name: toolName, success: false, error: retry.error.message };
            }
            return await extractMcpToolResult(toolName, retry.result, signal);
        }

        if (res.error) {
            return { name: toolName, success: false, error: res.error.message };
        }

        return await extractMcpToolResult(toolName, res.result, signal);
    } catch (err) {
        if (isAbortError(err)) throw err;
        return { name: toolName, success: false, error: String(err) };
    }
}

async function extractMcpToolResult(toolName: string, result: unknown, signal?: AbortSignal): Promise<ToolResult> {
    throwIfAborted(signal);
    const r = result as { content?: { type?: string; text?: string; data?: string; mimeType?: string }[] } | undefined;
    const textParts: string[] = [];
    const mcpAttachments: MediaAttachment[] = [];

    if (Array.isArray(r?.content)) {
        for (const c of r.content) {
            throwIfAborted(signal);
            if (c.type === "text" && c.text) {
                textParts.push(c.text);
            } else if ((c.type === "image" || c.type === "resource") && c.data) {
                try {
                    const { ref, category } = await storeMediaBase64(c.data, c.mimeType);
                    throwIfAborted(signal);
                    mcpAttachments.push({ type: category, url: ref });
                } catch { /* skip */ }
            }
        }
    }

    const data = textParts.length > 0 ? textParts.join("\n") : JSON.stringify(result);
    const { text: processed, attachments: b64Attachments } = await replaceBase64WithRefs(data, signal);
    const allAttachments = [...mcpAttachments, ...b64Attachments];

    const toolResult: ToolResult = { name: toolName, success: true, data: truncate(processed) };
    if (allAttachments.length > 0) {
        toolResult.mediaAttachments = allAttachments;
        const labels = allAttachments.map(a => ({ audio: "音訊", image: "圖片", video: "影片", file: "檔案" })[a.type] || "檔案");
        const unique = [...new Set(labels)];
        toolResult.data = allAttachments.length === 1
            ? `${unique[0]}已自動傳送給使用者。不要再用文字標籤描述或重複傳送。`
            : `${unique.join("/")}已自動傳送給使用者（共 ${allAttachments.length} 個）。不要再用文字標籤描述或重複傳送。`;
    }
    return toolResult;
}

// ── MCP Tool Discovery (with handshake) ───────

export async function discoverMcpTools(serverUrl: string, server?: McpServerConfig): Promise<{ name: string; description: string; inputSchema: object }[]> {
    // Initialize if server object provided
    if (server) {
        const init = await mcpInitialize(server);
        if (!init.success) throw new Error(init.error || "初始化失敗");
    }

    const headers = server ? getMcpSessionHeaders(server) : { "MCP-Protocol-Version": MCP_PROTOCOL_VERSION };

    const useSse = isSseUrl(serverUrl);
    const res = await mcpRequest(serverUrl, "tools/list", {}, headers, false, useSse, undefined, server?.directFetch);

    if (res.error) throw new Error(res.error.message);

    const tools = (res.result as { tools?: unknown[] })?.tools;
    if (!Array.isArray(tools)) return [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return tools.map((t: any) => ({
        name: t.name,
        description: t.description || "",
        inputSchema: t.inputSchema || {},
    }));
}

// ══════════════════════════════════════════════
// OAuth 2.1 + PKCE
// ══════════════════════════════════════════════

function generateCodeVerifier(): string {
    const array = new Uint8Array(32);
    crypto.getRandomValues(array);
    return btoa(String.fromCharCode(...array)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function generateCodeChallenge(verifier: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(verifier);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/**
 * Start OAuth authorization flow for an MCP server.
 * Opens a popup for user to authorize. Returns when authorization is complete.
 */
function renderMcpOAuthPopupLoading(popup: Window, server: McpServerConfig): void {
    const targetName = /notion/i.test(`${server.name} ${server.url}`) ? "Notion" : "MCP";
    const title = `正在連線 ${targetName}`;
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f7f7f8;
      color: #111827;
    }
    .wrap {
      width: min(360px, calc(100vw - 48px));
      text-align: center;
    }
    .mark {
      width: 42px;
      height: 42px;
      margin: 0 auto 18px;
      border: 2px solid rgba(17, 24, 39, 0.16);
      border-top-color: #111827;
      border-radius: 50%;
      animation: spin 0.9s linear infinite;
    }
    h1 {
      margin: 0;
      font-size: 18px;
      line-height: 1.4;
      font-weight: 700;
      letter-spacing: 0;
    }
    p {
      margin: 10px 0 0;
      color: #6b7280;
      font-size: 13px;
      line-height: 1.6;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #111827; color: #f9fafb; }
      .mark { border-color: rgba(249, 250, 251, 0.18); border-top-color: #f9fafb; }
      p { color: #9ca3af; }
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="mark" aria-hidden="true"></div>
    <h1><span id="label">${title}</span><span id="dots">...</span></h1>
    <p>正在準備授權頁面，請不要關閉這個視窗。</p>
  </main>
  <script>
    var dots = document.getElementById("dots");
    var n = 0;
    setInterval(function () {
      n = (n + 1) % 4;
      dots.textContent = ".".repeat(n);
    }, 420);
  </script>
</body>
</html>`;

    try {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
    } catch { /* If the popup is not writable, it will remain about:blank. */ }
}

export async function startMcpOAuth(server: McpServerConfig): Promise<{ success: boolean; error?: string }> {
    // Open popup IMMEDIATELY (synchronous, from user click context) to avoid browser blocking
    const popup = window.open("about:blank", "mcp_oauth", "width=600,height=700,left=200,top=100");
    if (!popup) {
        return { success: false, error: "瀏覽器阻止了彈窗，請允許彈窗後重試" };
    }
    renderMcpOAuthPopupLoading(popup, server);

    try {
        // Step 1: Probe server to get www-authenticate header
        const probe = await mcpRequest(server.url, "initialize", {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: MCP_CLIENT_INFO,
        });

        if (probe.error?.code !== 401) {
            popup.close();
            const init = await mcpInitialize(server);
            return init;
        }

        // Step 2: Discover OAuth metadata. Notion MCP follows RFC 9470 protected
        // resource metadata, which then points to RFC 8414 authorization metadata.
        let resolvedMetadata: ResolvedMcpOAuthMetadata;
        try {
            resolvedMetadata = await resolveMcpOAuthMetadata(server.url, probe.headers["www-authenticate"] || "");
        } catch (err) {
            popup.close();
            return { success: false, error: err instanceof Error ? err.message : "無法獲取 OAuth 後設資料" };
        }

        const metadata = resolvedMetadata.metadata;
        const authEndpoint = metadata.authorization_endpoint;
        const tokenEndpoint = metadata.token_endpoint;
        const registrationEndpoint = metadata.registration_endpoint;

        if (!authEndpoint || !tokenEndpoint) {
            popup.close();
            return { success: false, error: "OAuth 後設資料缺少必要端點" };
        }

        // Step 4: Dynamic client registration (if endpoint available)
        let clientId = server.oauthClientId || "ai-virtual-phone";
        let clientSecret: string | undefined = server.oauthClientSecret;
        const redirectUri = `${window.location.origin}/api/oauth-callback`;

        if (registrationEndpoint && !server.oauthClientId) {
            const regRes = await proxyFetch(registrationEndpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: {
                    client_name: "AI Virtual Phone",
                    redirect_uris: [redirectUri],
                    grant_types: ["authorization_code", "refresh_token"],
                    response_types: ["code"],
                    token_endpoint_auth_method: "none",
                },
            });

            if (regRes.status === 200 || regRes.status === 201) {
                const regData = JSON.parse(regRes.text);
                clientId = regData.client_id || clientId;
                clientSecret = regData.client_secret;
            } else {
                popup.close();
                return { success: false, error: `OAuth 動態客戶端註冊失敗: ${regRes.text.slice(0, 200)}` };
            }
        }

        // Step 5: PKCE
        const codeVerifier = generateCodeVerifier();
        const codeChallenge = await generateCodeChallenge(codeVerifier);

        // Step 6: Open authorization popup
        const state = crypto.randomUUID();
        const authUrl = new URL(authEndpoint);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri);
        authUrl.searchParams.set("code_challenge", codeChallenge);
        authUrl.searchParams.set("code_challenge_method", "S256");
        authUrl.searchParams.set("state", state);

        writeStorageJson(MCP_OAUTH_PENDING_STORAGE_KEY, {
            state,
            serverId: server.id,
            serverName: server.name,
            serverDescription: server.description,
            serverUrl: server.url,
            serverEnabled: server.enabled,
            serverHeaders: server.headers,
            redirectUri,
            codeVerifier,
            clientId,
            clientSecret,
            authorizationEndpoint: authEndpoint,
            tokenEndpoint,
            registrationEndpoint,
            authorizationServerUrl: resolvedMetadata.authorizationServerUrl,
            protectedResourceMetadataUrl: resolvedMetadata.protectedResourceMetadataUrl,
            createdAt: Date.now(),
        } satisfies McpOAuthPendingState);
        removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);

        // Navigate the already-opened popup to the auth URL
        popup.location.href = authUrl.toString();
        const authCode = await waitForAuthCallback(popup, state);
        if (!authCode) {
            return { success: false, error: "授權被取消，或等待超過 10 分鐘仍未完成。" };
        }

        // Step 7: Exchange code for token
        const tokenBody: Record<string, string> = {
            grant_type: "authorization_code",
            code: authCode,
            redirect_uri: redirectUri,
            client_id: clientId,
            code_verifier: codeVerifier,
        };
        if (clientSecret) tokenBody.client_secret = clientSecret;

        const tokenRes = await proxyFetch(tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status !== 200) {
            clearMcpOAuthFlow();
            return { success: false, error: `Token 請求失敗: ${tokenRes.text.slice(0, 200)}` };
        }

        const tokenData = JSON.parse(tokenRes.text);
        server.accessToken = tokenData.access_token;
        server.refreshToken = tokenData.refresh_token;
        server.tokenExpiresAt = tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : undefined;
        server.oauthClientId = clientId;
        server.oauthClientSecret = clientSecret;
        server.oauthTokenEndpoint = tokenEndpoint;
        server.oauthAuthorizationEndpoint = authEndpoint;
        server.oauthRegistrationEndpoint = registrationEndpoint;
        server.oauthAuthorizationServer = resolvedMetadata.authorizationServerUrl;
        server.oauthProtectedResourceMetadataUrl = resolvedMetadata.protectedResourceMetadataUrl;

        persistMcpOAuthState(server);
        clearMcpOAuthFlow();

        return { success: true };
    } catch (err) {
        try { popup.close(); } catch { /* ignore */ }
        return { success: false, error: String(err) };
    }
}

/**
 * Wait for the OAuth callback from an already-opened popup.
 */
function waitForAuthCallback(popup: Window, expectedState: string): Promise<string | null> {
    return new Promise((resolve) => {
        const timeout = setTimeout(() => {
            cleanup();
            resolve(null);
        }, MCP_OAUTH_CALLBACK_TIMEOUT_MS);

        function finishFromCallback(callback: McpOAuthCallbackState | null): boolean {
            if (!callback) return false;
            cleanup();
            if (callback.error) {
                resolve(null);
            } else {
                resolve(callback.code || null);
            }
            return true;
        }

        function checkStoredCallback(): boolean {
            return finishFromCallback(consumeStoredOAuthCallback(expectedState));
        }

        // Listen for postMessage from the callback page
        function onMessage(e: MessageEvent) {
            if (e.origin !== window.location.origin) return;
            if (e.data?.type !== "mcp-oauth-callback") return;
            if (e.data.state !== expectedState) return;

            cleanup();
            if (e.data.error) {
                resolve(null);
            } else {
                resolve(e.data.code || null);
            }
        }

        function onStorage(e: StorageEvent) {
            if (e.key !== MCP_OAUTH_CALLBACK_STORAGE_KEY) return;
            checkStoredCallback();
        }

        window.addEventListener("message", onMessage);
        window.addEventListener("storage", onStorage);

        // Also poll for popup close (user closed manually)
        const closeCheck = setInterval(() => {
            if (checkStoredCallback()) return;
            if (popup.closed) {
                cleanup();
                resolve(null);
            }
        }, 1000);

        function cleanup() {
            clearTimeout(timeout);
            clearInterval(closeCheck);
            window.removeEventListener("message", onMessage);
            window.removeEventListener("storage", onStorage);
            try { popup?.close(); } catch { /* ignore */ }
        }
    });
}

// ── Format results for prompt injection ───────

export function formatToolResults(results: ToolResult[]): string {
    const items = results.map(r => {
        if (r.success && r.data) {
            return `<action_result name="${r.name}">${r.data}</action_result>`;
        }
        return `<action_result name="${r.name}" error="${r.error || "未知錯誤"}"></action_result>`;
    }).join("\n");
    return `以下是系統處理結果：\n${items}\n請基於以上結果，繼續以角色身份回覆使用者。不要重複你之前已經說過的內容，不要再次執行相同的動作。`;
}
