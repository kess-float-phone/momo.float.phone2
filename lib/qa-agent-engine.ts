import {
    buildProviderRequest,
    nativeToolProtocolForConfig,
    parseProviderResponse,
    parseProviderStreamDelta,
    stripHallucinatedTimestamps,
    type LlmRequestMessage,
    type LlmRequestPayload,
    type LlmToolCall,
} from "./llm-provider-adapter";
import { sendLLMToolStreamRequest, type LLMToolRequestResult } from "./chat-engine";
import { fetchLlmPayload } from "./llm-http";
import { pushApiLog } from "./api-log-store";
import type { LLMContentPart } from "./llm-prompt-assembler";
import { loadApiConfigs, loadBindingConfig } from "./settings-storage";
import type { ApiConfig } from "./settings-types";
import { buildQaSystemPrompt } from "./qa-knowledge";
import { createSseJsonParser } from "./sse-json";
import { getQaMaxOutputTokens, getQaMaxRounds } from "./qa-prefs";
import { parseToolCalls } from "./tool-executor";
import {
    buildQaNativeNameMap,
    buildQaToolsPrompt,
    getQaNativeToolDefinitions,
    runQaToolCall,
    type QaCreatedContent,
    type QaProposedCommit,
} from "./qa-agent-tools";
import { NO_API_MESSAGE } from "./provider-error-text";
import { isStreamingUnsupportedError } from "./provider-error-text";

// ── 答疑引擎（P0：知識問答，無工具）──────────────────
// 流式 + 失敗降級非流式的雙路徑，模式與小卷（mascot-engine）一致。

export type QaEngineMessage = {
    role: "user" | "assistant";
    content: string;
};

export type QaStreamCallbacks = {
    onDelta?: (text: string) => void | Promise<void>;
    onReasoningDelta?: (text: string) => void | Promise<void>;
    onStreamFallback?: (reason: string) => void | Promise<void>;
};

export function resolveQaApiConfig(): ApiConfig | null {
    const binding = loadBindingConfig();
    const apiConfigs = loadApiConfigs();
    // 優先順序：配置繫結「工坊 API」→ 全域性預設 → 列表第一個
    const qaId = binding.qaApiConfigId;
    if (qaId) {
        const found = apiConfigs.find((c) => c.id === qaId);
        if (found) return found;
    }
    const globalId = binding.globalDefaults.apiConfigId;
    if (globalId) {
        const found = apiConfigs.find((c) => c.id === globalId);
        if (found) return found;
    }
    return apiConfigs[0] ?? null;
}

function requireQaApiConfig(): ApiConfig {
    const config = resolveQaApiConfig();
    if (!config) {
        throw new Error(NO_API_MESSAGE);
    }
    return config;
}

export function formatQaErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
}

function parseSseEvents(buffer: string): { events: string[]; rest: string } {
    const normalized = buffer.replace(/\r\n/g, "\n");
    const parts = normalized.split("\n\n");
    return {
        events: parts.slice(0, -1),
        rest: parts[parts.length - 1] || "",
    };
}

// 流式空閒看門狗：超過該時長沒有收到任何位元組就中斷流式、轉非流式重試。
// 常見誘因是中轉站/代理開了響應緩衝——流式表現為"停住幾分鐘後一口氣全出"。
// 可用 localStorage 鍵 ai_phone_qa_stream_idle_ms 覆蓋（調參/測試用）。
function qaStreamIdleMs(): number {
    try {
        const raw = Number(localStorage.getItem("ai_phone_qa_stream_idle_ms"));
        if (Number.isFinite(raw) && raw >= 1_000 && raw <= 600_000) return Math.floor(raw);
    } catch {
        // ignore
    }
    return 90_000;
}

async function streamQaProviderRequest(
    request: LlmRequestPayload,
    options?: { signal?: AbortSignal },
    callbacks?: QaStreamCallbacks,
): Promise<{ content: string; reasoning: string }> {
    const llmAbort = new AbortController();
    const llmTimeout = setTimeout(() => llmAbort.abort(), 500_000);
    const abortHandler = () => llmAbort.abort();
    if (options?.signal) {
        if (options.signal.aborted) llmAbort.abort();
        else options.signal.addEventListener("abort", abortHandler);
    }
    const idleMs = qaStreamIdleMs();
    let lastByteAt = Date.now();
    let idleAborted = false;
    const idleTimer = setInterval(() => {
        if (Date.now() - lastByteAt > idleMs) {
            idleAborted = true;
            llmAbort.abort();
        }
    }, 2_000);

    let content = "";
    let reasoning = "";

    try {
        const response = await fetchLlmPayload(request, { signal: llmAbort.signal });
        if (!response.ok) throw new Error(`API Stream ${response.status}: ${await response.text()}`);
        if (!response.body) throw new Error("流式響應沒有 body。");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        // 容錯解析：中轉把長 JSON 行切開時做碎片重組，不再靜默丟增量（見 sse-json.ts）
        const sseParser = createSseJsonParser();
        const handleParsed = async (parsed: unknown) => {
            const delta = parseProviderStreamDelta(request.providerKind, parsed);
            if (delta.reasoning) {
                reasoning += delta.reasoning;
                await callbacks?.onReasoningDelta?.(delta.reasoning);
            }
            if (delta.content) {
                content += delta.content;
                const visibleDelta = stripHallucinatedTimestamps(delta.content);
                if (visibleDelta) await callbacks?.onDelta?.(visibleDelta);
            }
        };
        const handleEvent = async (eventText: string) => {
            for (const parsed of sseParser.pushEvent(eventText)) {
                await handleParsed(parsed);
            }
        };

        while (true) {
            const { done, value } = await reader.read();
            lastByteAt = Date.now();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const parsed = parseSseEvents(buffer);
            buffer = parsed.rest;
            for (const eventText of parsed.events) {
                await handleEvent(eventText);
            }
        }
        buffer += decoder.decode();
        if (buffer.trim()) await handleEvent(buffer);
        for (const parsed of sseParser.flush()) {
            await handleParsed(parsed);
        }

        return { content: stripHallucinatedTimestamps(content), reasoning };
    } catch (error) {
        if (idleAborted && !options?.signal?.aborted) {
            throw new Error(`流式響應停滯超過 ${Math.round(idleMs / 1000)} 秒（常見於中轉站開了響應緩衝），已中斷並改用非流式重取`);
        }
        throw error;
    } finally {
        clearInterval(idleTimer);
        clearTimeout(llmTimeout);
        if (options?.signal) options.signal.removeEventListener("abort", abortHandler);
    }
}

function historyToRequestMessages(history: QaEngineMessage[]): LlmRequestMessage[] {
    return history.map((msg) =>
        msg.role === "user"
            ? { role: "user" as const, content: msg.content }
            : { role: "assistant" as const, content: msg.content },
    );
}

// ── 分段續寫協議（CONTINUE 尾標）──────────────────────
// 大內容分多輪寫時，模型在正文末尾標 <!--CONTINUE--> 表示"沒寫完，讓我繼續"，
// 引擎自動喂系統提示接力，無需使用者回覆「繼續」。<!--DONE--> 不參與判定
// （正常收尾即視為完成），但同樣從可見文本里隱藏，防止弱模型照貓畫虎寫出來。

const QA_SEGMENT_MARKER_RE = /<!--\s*(?:CONTINUE|DONE)\s*-->/gi;
const QA_CONTINUE_TAIL_RE = /<!--\s*CONTINUE\s*-->\s*$/i;

/** 正文（去思考塊後）以 CONTINUE 尾標結束：模型主動請求續寫 */
function hasContinueMarker(content: string): boolean {
    return QA_CONTINUE_TAIL_RE.test(stripThinkBlocks(content));
}

// ── 流式顯示過濾：隱藏 [執行動作:…] 指令與 <think> 塊 ──

type QaVisibleSink = (text: string) => void | Promise<void>;

const QA_DIRECTIVE_START = /\[[^\[\]\n]{0,60}?(?:執行動作|工具呼叫|獲取指令)/;
const QA_THINK_START = /<\s*(?:think|thinking)\b/i;
const QA_THINK_END = /<\/\s*(?:think|thinking)\s*>/i;

function createQaStreamFilter(sink: QaVisibleSink, onHolding?: (holding: boolean) => void | Promise<void>) {
    let buffer = "";
    let holding = false;

    const setHolding = async (next: boolean) => {
        if (holding === next) return;
        holding = next;
        await onHolding?.(next);
    };

    const findStart = (text: string): number => {
        const directive = QA_DIRECTIVE_START.exec(text);
        const think = QA_THINK_START.exec(text);
        const indexes = [directive?.index, think?.index].filter((v): v is number => typeof v === "number");
        return indexes.length ? Math.min(...indexes) : -1;
    };

    // 指令收尾：對引數括號做字串感知的配平掃描。
    // 不能用「第一個 )]」判斷——程式碼裡 arr[fn()] 這類序列會提前騙停；
    // 也不能設長度上限放棄——放棄後指令尾部會當正文洩漏（見 e2e/test-leak-repro）。
    const findDirectiveEnd = (text: string, start: number): number | null => {
        const half = text.indexOf("(", start);
        const full = text.indexOf("（", start);
        let i = half === -1 ? full : full === -1 ? half : Math.min(half, full);
        if (i === -1) return null; // 引數括號還沒流到
        let depth = 0;
        let inString = false;
        for (; i < text.length; i++) {
            const ch = text[i];
            if (inString) {
                if (ch === "\\") i++;
                else if (ch === '"') inString = false;
                continue;
            }
            if (ch === '"') inString = true;
            else if (ch === "(" || ch === "（" || ch === "{" || ch === "[") depth++;
            else if (ch === ")" || ch === "）" || ch === "}" || ch === "]") {
                depth--;
                if (depth <= 0) {
                    const rest = text.slice(i + 1);
                    const closer = /^\s*\]/.exec(rest);
                    if (closer) return i + 1 + closer[0].length;
                    if (!rest.trim()) return null; // 收尾的 ] 還沒流到
                    return i + 1; // 括號配平後沒跟 ]：按指令結束，避免吞掉後文
                }
            }
        }
        return null;
    };

    const findEnd = (text: string, start: number): number | null => {
        if (QA_THINK_START.test(text.slice(start, start + 12))) {
            const match = QA_THINK_END.exec(text.slice(start));
            return match ? start + match.index + match[0].length : null;
        }
        return findDirectiveEnd(text, start);
    };

    // 尾部可能是尚未流完的指令/標籤字首，暫扣不顯示。
    // 角括號閾值取 24：需覆蓋分段續寫標記 <!--CONTINUE--> 的未完字首（最長 16 字元）
    const tailHoldIndex = (text: string): number => {
        const bracket = text.lastIndexOf("[");
        if (bracket !== -1 && !text.slice(bracket).includes("]") && text.length - bracket < 120) return bracket;
        const angle = text.lastIndexOf("<");
        if (angle !== -1 && !text.slice(angle).includes(">") && text.length - angle < 24) return angle;
        return text.length;
    };

    const drain = async (final: boolean) => {
        let out = "";
        let work = buffer;
        for (;;) {
            const start = findStart(work);
            if (start === -1) break;
            const end = findEnd(work, start);
            if (end == null) {
                out += work.slice(0, start);
                buffer = final ? "" : work.slice(start);
                out = out.replace(QA_SEGMENT_MARKER_RE, "");
                if (out) await sink(out);
                // 正在緩衝一段未收尾的指令（如大段安裝呼叫）：告知 UI 顯示"編寫工具呼叫中"，
                // 否則長時間無可見增量會被誤認為卡住
                await setHolding(!final && buffer.length > 60);
                return;
            }
            out += work.slice(0, start);
            work = work.slice(end);
        }
        if (final) {
            out += work;
            buffer = "";
        } else {
            const hold = tailHoldIndex(work);
            out += work.slice(0, hold);
            buffer = work.slice(hold);
        }
        // 分段續寫標記只給引擎看，不展示給使用者（未流完的字首由 tailHoldIndex 暫扣）
        out = out.replace(QA_SEGMENT_MARKER_RE, "");
        if (out) await sink(out);
        await setHolding(false);
    };

    return {
        async push(text: string) {
            buffer += text;
            await drain(false);
        },
        async flush() {
            await drain(true);
        },
    };
}

function stripThinkBlocks(text: string): string {
    return text.replace(/<\s*(?:think|thinking)\b[\s\S]*?<\/\s*(?:think|thinking)\s*>/gi, "").trim();
}

/** 單次補全：流式優先，流式失敗（非使用者中斷）自動降級為非流式重試。 */
async function requestQaCompletion(
    apiConfig: ApiConfig,
    messages: LlmRequestMessage[],
    options?: { signal?: AbortSignal; callbacks?: QaStreamCallbacks },
): Promise<{ content: string; reasoning: string }> {
    // 輸出護欄：配置了「單次最大輸出 token」時每次請求帶 max_tokens，
    // 寫超被服務端安全截斷（agent 迴圈裡會自動續接），而不是拖垮整輪
    const maxTokens = getQaMaxOutputTokens() ?? undefined;
    // 工坊呼叫記錄：與角色聊天/記憶等底層日誌隔離，只進工坊右上角「呼叫記錄」
    const logQaCall = (entry: { model: string; messages: { role: string; content: string | LLMContentPart[]; marker?: string }[]; rawResponse: string; reasoning?: string }) => {
        pushApiLog({
            characterName: "工坊",
            source: "qa",
            channel: "qa",
            model: entry.model,
            messages: entry.messages.map(m => ({
                role: m.role,
                content: typeof m.content === "string" ? m.content : "[vision: 含圖片的多模態訊息]",
            })),
            rawResponse: entry.rawResponse,
            reasoning: entry.reasoning?.trim() || undefined,
        });
    };
    try {
        const streamRequest = buildProviderRequest(apiConfig, null, messages, { stream: true, maxTokens });
        const result = await streamQaProviderRequest(streamRequest, { signal: options?.signal }, options?.callbacks);
        if (!result.content.trim()) throw new Error("LLM 返回了空內容");
        logQaCall({ model: apiConfig.defaultModel, messages: streamRequest.messagesForLog, rawResponse: result.content, reasoning: result.reasoning });
        return result;
    } catch (streamError) {
        if (options?.signal?.aborted) throw streamError;
        await options?.callbacks?.onStreamFallback?.(formatQaErrorMessage(streamError));
        const request = buildProviderRequest(apiConfig, null, messages, { maxTokens });
        const response = await fetchLlmPayload(request, { signal: options?.signal });
        if (!response.ok) throw new Error(`API ${response.status}: ${await response.text()}`);
        const parsed = parseProviderResponse(request.providerKind, await response.json());
        const content = stripHallucinatedTimestamps(parsed.content || "").trim();
        if (!content) throw new Error("LLM 返回了空內容");
        const visible = stripThinkBlocks(content);
        if (visible) await options?.callbacks?.onDelta?.(visible);
        logQaCall({ model: apiConfig.defaultModel, messages: request.messagesForLog, rawResponse: content, reasoning: parsed.reasoning });
        return { content, reasoning: parsed.reasoning || "" };
    }
}

/** 單輪問答（無工具），保留給簡單場景。 */
export async function callQaChat(
    history: QaEngineMessage[],
    options?: { signal?: AbortSignal; callbacks?: QaStreamCallbacks },
): Promise<{ content: string; reasoning: string }> {
    const apiConfig = requireQaApiConfig();
    const latestUser = [...history].reverse().find((m) => m.role === "user");
    const messages: LlmRequestMessage[] = [
        { role: "system", content: buildQaSystemPrompt(latestUser?.content ?? "") },
        ...historyToRequestMessages(history),
    ];
    return requestQaCompletion(apiConfig, messages, options);
}

// ── Agent 迴圈（P1：診斷工具）─────────────────────────

export type QaAgentCallbacks = {
    /** 過濾後的可見文本增量（工具指令與思考塊已隱藏） */
    onDelta?: (text: string) => void | Promise<void>;
    onReasoningDelta?: (text: string) => void | Promise<void>;
    onStreamFallback?: (reason: string) => void | Promise<void>;
    onToolStart?: (name: string, args?: Record<string, unknown>) => void | Promise<void>;
    onToolDone?: (name: string, success: boolean, result?: string) => void | Promise<void>;
    /** 確認模式下寫工具生成提案時回撥（由 store 存到訊息上供 UI 確認）。 */
    onStageCommit?: (proposal: QaProposedCommit) => void;
    /** 全自動模式下由 store 立即執行提交，保證同輪後續工具看到已落地的提交。 */
    commitNow?: (proposal: QaProposedCommit) => Promise<{ ok: boolean; htmlUrl?: string; error?: string; branch?: string; redirectedFromDefault?: boolean }>;
    /** 內容工具安裝/更新本機內容後回撥（store 記到會話上，供工坊內預覽）。 */
    onContentCreated?: (item: QaCreatedContent) => void;
    /** 流過濾器正在緩衝一段長指令（無可見增量）：UI 據此顯示"編寫工具呼叫中" */
    onToolDrafting?: (drafting: boolean) => void | Promise<void>;
    /** 引擎自動續接（截斷/CONTINUE 尾標）：UI 據此顯示一行提示，使用者不再莫名其妙 */
    onAutoContinue?: (reason: "truncated" | "marked") => void | Promise<void>;
};

// 單輪工具呼叫上限：預設 20，可在工坊配置裡調節（qa-prefs）

// 輪數用盡/輸出截斷時給使用者的可見提示——否則未執行的指令被流過濾器隱藏，
// 表現為"話說到一半突然斷了"。截斷本身會自動續接，提示只在輪數預算也用完時出現。
const QA_ROUNDS_EXHAUSTED_NOTICE = "\n\n（這輪的工具呼叫次數用完了，還有操作沒執行——回覆「繼續」我會接著完成。）";
const QA_TRUNCATED_NOTICE = "\n\n（回覆被輸出長度上限截斷，且本輪的自動續寫次數也用完了——回覆「繼續」我會接著寫；經常出現的話，建議在工坊配置裡調大「單輪工具呼叫上限」。）";

// 截斷/CONTINUE 尾標後的自動接力提示（作為使用者不可見的系統訊息喂回給模型）
const QA_AUTO_CONTINUE_TRUNCATED =
    "你上一條輸出到達單次輸出上限被截斷，殘缺的工具呼叫已被安全丟棄（之前已完整生成的呼叫照常執行了）。請從中斷處繼續，不要重寫已完成的部分：先根據最近一次成功的工具結果確認寫到了哪（需要核實內容時用「讀取」——應用暫存檔案 type=app 帶 path、倉庫暫存 type=repo 帶 path、草稿欄位 type=game/theater 帶 name，page 翻到最後一頁看結尾），然後用「寫入」append=true 接著追加。注意：中間段在語句邊界斷開即可，絕不要提前寫 </script>、</body>、</html> 等收尾標籤——收尾只屬於最後一段，各段拼接後必須恰好是一份完整檔案。";
const QA_AUTO_CONTINUE_MARKED =
    "收到你的 CONTINUE 標記，請從上次停下的地方繼續寫；全部完成後正常收尾（不要再輸出 CONTINUE）。";
const QA_CONTINUE_FALLBACK_PROMPT = "請基於以上結果繼續回答使用者的問題。";

// ── 輸出預算提示：告訴模型 max_tokens 護欄與分段寫入節奏 ──
function buildQaOutputBudgetPrompt(): string {
    const lines: string[] = ["===== 輸出預算與分段寫入 ====="];
    const budget = getQaMaxOutputTokens();
    if (budget) {
        lines.push(
            `本會話你單次回覆的輸出上限被設定為 ${budget.toLocaleString()} token（約 ${Math.round(budget * 0.75).toLocaleString()}–${budget.toLocaleString()} 個漢字），寫超會被服務端安全截斷，截斷後系統會自動讓你續寫，不會報廢已完成的部分。`,
        );
    } else {
        lines.push("模型單次回覆有輸出長度上限（max_tokens），一次寫太長會被截斷。");
    }
    lines.push("寫入策略按優先順序：");
    lines.push("① 改已有內容一律「編輯」（find/replace）——只輸出改動片段，絕不整體重寫大檔案；");
    lines.push("② 新寫內容正常一次寫完即可，多數檔案都在預算內，不必刻意分段；APP 的圖片/字型/CSS 等資源拆成包內獨立檔案（「寫入」type=app 按 path 多檔案暫存），別 base64 塞進 index.html；");
    lines.push("③ 只有單個檔案/欄位可能超出輸出預算時（大遊戲 gameHtml、超長劇場開場等），才用「寫入」append=true 分段：首輪寫開頭、後續輪接著寫，全部寫完後「釋出」；");
    lines.push("④ 預算判斷不準也沒關係：寫超被截斷的殘缺呼叫會被安全丟棄並自動讓你續寫，已完成的部分不會丟。");
    lines.push(
        "分段的本質是把同一份檔案切成幾刀、原樣拼回：每段在語句/子元素的邊界斷開即可，中間段絕不要寫 </script>、</body>、</html> 這類收尾標籤，也不要為了段落\"完整\"強行閉合還沒寫完的函式或標籤——收尾只出現在最後一段，各段按順序拼接後必須恰好是一份結構完整的檔案（此前有 APP 因第一段提前寫了 </html>，後面幾萬字全被瀏覽器當純文本、按鈕全部失靈）。",
    );
    lines.push(
        "內容沒寫完、這條回覆又不打算呼叫工具時，在正文末尾單獨一行寫 <!--CONTINUE-->，系統會自動讓你繼續；全部完成後正常收尾即可，不要輸出 <!--CONTINUE-->。",
    );
    return lines.join("\n");
}

/** 正文末尾殘留未閉合的 [執行動作: 指令：輸出被 max_tokens 截斷的典型特徵 */
function hasTruncatedDirective(content: string): boolean {
    const text = stripThinkBlocks(content);
    let start = -1;
    let from = 0;
    for (;;) {
        const match = QA_DIRECTIVE_START.exec(text.slice(from));
        if (!match) break;
        start = from + match.index;
        from = start + 1;
    }
    if (start === -1) return false;
    return !/[)）]\s*\]/.test(text.slice(start));
}

// ── 持久化上下文 ──────────────────────────────────
// 與 Claude Code / Codex 一致：工具呼叫與結果作為普通訊息跨輪保留，
// 由 store 持久化並在接近預算時壓縮。協議無關的儲存形態，兩種協議互相可回放。

export type QaContextEntry = {
    role: "user" | "assistant" | "tool";
    content: string;
    /** user：隨訊息附帶的圖片（dataURL）；識圖未開啟時適配層會自動降級為佔位文本 */
    images?: string[];
    /** user：隨訊息附帶的純文本或程式碼附件 */
    files?: { name: string; content: string }[];
    /** assistant：原生協議的工具呼叫（文本協議輪次不填，指令已在 content 裡） */
    toolCalls?: LlmToolCall[];
    /** tool：來源呼叫 id（原生輪次才有）與工具名 */
    toolCallId?: string;
    name?: string;
    /** 歸屬的 UI 輪次 id（store 填寫，用於重試時裁剪對應條目） */
    turn?: string;
};

/** user 條目內容：先拼接文本附件；帶圖片時再轉多模態 parts。 */
function userEntryContent(entry: QaContextEntry): string | LLMContentPart[] {
    const fileBlocks = (entry.files ?? []).map((file) => `\n\n[附件：${file.name}]\n${file.content}`).join("");
    const textContent = `${entry.content}${fileBlocks}`;
    if (!entry.images?.length) return textContent;
    return [
        { type: "text", text: textContent },
        ...entry.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
    ];
}

/** 文本協議回放：tool 條目轉系統結果塊；原生 assistant 條目補寫指令文本 */
function contextToTextMessages(entries: QaContextEntry[]): LlmRequestMessage[] {
    const nativeToZh = new Map<string, string>();
    for (const [nat, zh] of buildQaNativeNameMap()) nativeToZh.set(nat, zh);
    const out: LlmRequestMessage[] = [];
    for (const entry of entries) {
        if (entry.role === "user") {
            out.push({ role: "user", content: userEntryContent(entry) });
        } else if (entry.role === "assistant") {
            let content = entry.content;
            if (entry.toolCalls?.length) {
                const directives = entry.toolCalls
                    .map((call) => `[執行動作:${nativeToZh.get(call.name) ?? call.name}(${JSON.stringify(call.args ?? {})})]`)
                    .join("\n");
                content = content ? `${content}\n${directives}` : directives;
            }
            out.push({ role: "assistant", content });
        } else {
            out.push({
                role: "user",
                content: `[系統工具結果，使用者不可見]\n【${entry.name ?? "工具"}】\n${entry.content}\n\n請基於以上結果繼續回答使用者的問題。`,
            });
        }
    }
    return out;
}

/** 原生協議回放：帶 callId 的 tool 條目走 tool 訊息；文本輪次的結果退化為 user 塊 */
function contextToNativeMessages(entries: QaContextEntry[]): LlmRequestMessage[] {
    const out: LlmRequestMessage[] = [];
    for (const entry of entries) {
        if (entry.role === "user") {
            out.push({ role: "user", content: userEntryContent(entry) });
        } else if (entry.role === "assistant") {
            out.push({ role: "assistant", content: entry.content, toolCalls: entry.toolCalls?.length ? entry.toolCalls : undefined });
        } else if (entry.toolCallId) {
            out.push({ role: "tool", content: entry.content, name: entry.name ?? "", toolCallId: entry.toolCallId });
        } else {
            out.push({
                role: "user",
                content: `[系統工具結果，使用者不可見]\n【${entry.name ?? "工具"}】\n${entry.content}\n\n請基於以上結果繼續回答使用者的問題。`,
            });
        }
    }
    return out;
}

/** 把整段上下文壓縮成延續工作的備忘錄（供 store 在預算觸頂時呼叫） */
export async function compactQaContext(entries: QaContextEntry[], options?: { signal?: AbortSignal }): Promise<string> {
    const apiConfig = requireQaApiConfig();
    const lines = entries.map((entry) => {
        const head = entry.role === "user" ? "使用者" : entry.role === "assistant" ? "助手" : `工具結果(${entry.name ?? "工具"})`;
        const body = entry.content.length > 4000 ? `${entry.content.slice(0, 4000)}…（截斷）` : entry.content;
        const files = entry.files?.length
            ? `\n${entry.files.map((file) => {
                const content = file.content.length > 4000 ? `${file.content.slice(0, 4000)}…（截斷）` : file.content;
                return `[附件：${file.name}]\n${content}`;
            }).join("\n")}`
            : "";
        const calls = entry.toolCalls?.length
            ? `\n[呼叫工具] ${entry.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.args ?? {}).slice(0, 400)})`).join("；")}`
            : "";
        return `【${head}】${body}${files}${calls}`;
    });
    let transcript = lines.join("\n\n");
    if (transcript.length > 150_000) transcript = transcript.slice(-150_000);
    const result = await requestQaCompletion(apiConfig, [
        {
            role: "system",
            content: "你是對話上下文壓縮器。把下面這段人機協作對話（含工具呼叫與結果）壓縮成延續工作所需的中文備忘錄，保留：使用者的目標與偏好、已完成的操作與關鍵結論、涉及的檔案/內容名稱與關鍵參數、未完成事項與下一步計劃。直接輸出備忘錄正文，不要評論。",
        },
        { role: "user", content: transcript },
    ], { signal: options?.signal });
    return stripThinkBlocks(result.content).trim();
}

type QaAgentOptions = {
    signal?: AbortSignal;
    callbacks?: QaAgentCallbacks;
    autoCommit?: boolean;
    /** 持久化上下文：提供時作為模型側完整歷史（替代 history），本輪新增條目經 onContext 回報 */
    context?: QaContextEntry[];
    onContext?: (entry: QaContextEntry) => void;
};

function buildQaToolContext(options?: QaAgentOptions) {
    return {
        signal: options?.signal,
        autoCommit: options?.autoCommit,
        onStageCommit: options?.callbacks?.onStageCommit,
        commitNow: options?.callbacks?.commitNow,
        onContentCreated: options?.callbacks?.onContentCreated,
    };
}

/**
 * 工坊 agent 主迴圈。與小卷同模式：API 配置開啟「啟用原生工具」時走
 * function calling（工具經請求體 tools 宣告），否則走文本協議
 * [執行動作:工具名({…})]。兩條路徑都迴圈回填工具結果，直到無呼叫或輪數用盡。
 */
export async function callQaAgent(history: QaEngineMessage[], options?: QaAgentOptions): Promise<void> {
    const apiConfig = requireQaApiConfig();
    const useNative = !!nativeToolProtocolForConfig(apiConfig);
    if (useNative) return callQaAgentNative(apiConfig, history, options);
    return callQaAgentText(apiConfig, history, options);
}

// ── 文本協議路徑 ──

async function callQaAgentText(apiConfig: ApiConfig, history: QaEngineMessage[], options?: QaAgentOptions): Promise<void> {
    const callbacks = options?.callbacks;
    const latestUser = options?.context
        ? [...options.context].reverse().find((m) => m.role === "user")
        : [...history].reverse().find((m) => m.role === "user");
    const systemPrompt = `${buildQaSystemPrompt(latestUser?.content ?? "")}\n\n${buildQaToolsPrompt()}\n\n${buildQaOutputBudgetPrompt()}`;
    const working: LlmRequestMessage[] = options?.context
        ? contextToTextMessages(options.context)
        : historyToRequestMessages(history);

    const maxRounds = getQaMaxRounds();
    let emittedAny = false;
    for (let round = 0; round < maxRounds; round++) {
        let pendingBreak = emittedAny;
        const filter = createQaStreamFilter(async (text) => {
            if (pendingBreak && text.trim()) {
                pendingBreak = false;
                await callbacks?.onDelta?.("\n\n");
            }
            if (text.trim()) emittedAny = true;
            await callbacks?.onDelta?.(text);
        }, (holding) => callbacks?.onToolDrafting?.(holding));

        const messages: LlmRequestMessage[] = [{ role: "system", content: systemPrompt }, ...working];
        const result = await requestQaCompletion(apiConfig, messages, {
            signal: options?.signal,
            callbacks: {
                onDelta: (delta) => filter.push(delta),
                onReasoningDelta: callbacks?.onReasoningDelta,
                onStreamFallback: callbacks?.onStreamFallback,
            },
        });
        await filter.flush();

        const { toolCalls } = parseToolCalls(stripThinkBlocks(result.content));
        // 截斷（殘缺指令）與 CONTINUE 尾標都不再終止本輪：已完整的呼叫照常執行，
        // 然後喂系統提示自動接力，直到模型正常收尾或輪數用盡
        const truncated = hasTruncatedDirective(result.content);
        const wantsContinue = hasContinueMarker(result.content);
        if (!truncated && !wantsContinue && toolCalls.length === 0) {
            options?.onContext?.({ role: "assistant", content: result.content });
            return;
        }
        if (round === maxRounds - 1) {
            const notice = truncated ? QA_TRUNCATED_NOTICE : QA_ROUNDS_EXHAUSTED_NOTICE;
            await callbacks?.onDelta?.(notice);
            options?.onContext?.({ role: "assistant", content: stripThinkBlocks(result.content) + notice });
            return;
        }

        working.push({ role: "assistant", content: result.content });
        options?.onContext?.({ role: "assistant", content: result.content });
        const resultBlocks: string[] = [];
        for (const call of toolCalls) {
            if (options?.signal?.aborted) throw new DOMException("aborted", "AbortError");
            await callbacks?.onToolStart?.(call.name, call.args);
            const toolResult = await runQaToolCall(call, buildQaToolContext(options));
            await callbacks?.onToolDone?.(call.name, toolResult.success, toolResult.resultForModel);
            const block = `${toolResult.success ? "" : "（失敗）"}${toolResult.resultForModel}`;
            options?.onContext?.({ role: "tool", name: toolResult.name, content: block });
            resultBlocks.push(`【${toolResult.name}】${toolResult.success ? "" : "（失敗）"}\n${toolResult.resultForModel}`);
        }
        if (truncated || wantsContinue) await callbacks?.onAutoContinue?.(truncated ? "truncated" : "marked");
        const followUp = truncated ? QA_AUTO_CONTINUE_TRUNCATED : wantsContinue ? QA_AUTO_CONTINUE_MARKED : QA_CONTINUE_FALLBACK_PROMPT;
        working.push({
            role: "user",
            content: resultBlocks.length
                ? `[系統工具結果，使用者不可見]\n${resultBlocks.join("\n\n")}\n\n${followUp}`
                : `[系統提示，使用者不可見]\n${followUp}`,
        });
    }
}

// ── 原生工具協議路徑 ──

async function callQaAgentNative(apiConfig: ApiConfig, history: QaEngineMessage[], options?: QaAgentOptions): Promise<void> {
    const callbacks = options?.callbacks;
    const latestUser = options?.context
        ? [...options.context].reverse().find((m) => m.role === "user")
        : [...history].reverse().find((m) => m.role === "user");
    // 原生協議下工具經請求體宣告，系統提示詞只保留身份與行為規則
    const systemPrompt = [
        buildQaSystemPrompt(latestUser?.content ?? ""),
        "你有原生工具可以呼叫（見請求中的 tools 定義）。排查問題先分診再選工具，不要憑空猜測、也不要把工具挨個跑一遍：某個 APP/遊戲/劇場自身行為不對是它的程式碼問題，「讀取」原始碼定位；環境問題（API 連不上/儲存滿/頁面崩潰/裝置相容）才用「環境體檢」；產品用法問題查「答疑文件」。收到工具結果後用人話向用戶解釋結論和建議。",
        buildQaOutputBudgetPrompt(),
    ].join("\n\n");
    const working: LlmRequestMessage[] = options?.context
        ? contextToNativeMessages(options.context)
        : historyToRequestMessages(history);
    const nameMap = buildQaNativeNameMap();

    const maxRounds = getQaMaxRounds();
    let emittedAny = false;
    for (let round = 0; round < maxRounds; round++) {
        const tools = getQaNativeToolDefinitions();
        let pendingBreak = emittedAny;
        // 仍套用文本過濾器：弱模型可能在正文裡混寫文本協議指令，隱藏之
        const filter = createQaStreamFilter(async (text) => {
            if (pendingBreak && text.trim()) {
                pendingBreak = false;
                await callbacks?.onDelta?.("\n\n");
            }
            if (text.trim()) emittedAny = true;
            await callbacks?.onDelta?.(text);
        }, (holding) => callbacks?.onToolDrafting?.(holding));

        const messages: LlmRequestMessage[] = [{ role: "system", content: systemPrompt }, ...working];
        let result: LLMToolRequestResult;
        try {
            result = await sendLLMToolStreamRequest(
                apiConfig,
                null,
                messages,
                tools,
                [],
                { characterName: "工坊", userName: "使用者" },
                { appId: "qa", signal: options?.signal, maxTokens: getQaMaxOutputTokens() ?? undefined },
                {
                    async onDelta(delta) {
                        await filter.push(delta);
                    },
                    async onReasoningDelta(delta) {
                        await callbacks?.onReasoningDelta?.(delta);
                    },
                },
            );
        } catch (streamError) {
            // 只有對方不收串流才改用一般請求；其他錯誤再送一次會多扣一次
            if (options?.signal?.aborted || !isStreamingUnsupportedError(streamError)) throw streamError;
            await callbacks?.onStreamFallback?.(formatQaErrorMessage(streamError));
            const fallbackRequest = buildProviderRequest(apiConfig, null, messages, { tools, maxTokens: getQaMaxOutputTokens() ?? undefined });
            const response = await fetchLlmPayload(fallbackRequest, { signal: options?.signal });
            if (!response.ok) throw new Error(`API ${response.status}: ${await response.text()}`);
            const parsed = parseProviderResponse(fallbackRequest.providerKind, await response.json());
            if (parsed.content) await filter.push(parsed.content);
            result = {
                content: parsed.content || "",
                reasoning: parsed.reasoning,
                openRouterReasoningDetails: parsed.openRouterReasoningDetails,
                toolCalls: parsed.toolCalls || [],
                rawResponse: "",
                providerKind: fallbackRequest.providerKind,
            };
            // 流式失敗轉非流式成功的這一跳也要進工坊「呼叫記錄」：主路徑（sendLLMToolStreamRequest）
            // 由聊天引擎按 appId 分流落日誌，這條 fallback 是本檔案自己發的請求，不補就漏一條，
            // 而恰恰是剛出過流式故障、最需要排障記錄的場景。
            pushApiLog({
                characterName: "工坊",
                source: "qa",
                channel: "qa",
                model: apiConfig.defaultModel,
                messages: fallbackRequest.messagesForLog.map(m => ({
                    role: m.role,
                    content: typeof m.content === "string" ? m.content : "[vision: 含圖片的多模態訊息]",
                })),
                rawResponse: JSON.stringify({ content: result.content, reasoning: result.reasoning, toolCalls: result.toolCalls }),
                reasoning: parsed.reasoning?.trim() || undefined,
                usage: parsed.usage,
            });
        }
        await filter.flush();

        // 原生呼叫為主；同時兜底解析正文裡的文本協議指令（弱模型混寫時也能執行）
        const nativeCalls = result.toolCalls || [];
        const textParsed = parseToolCalls(stripThinkBlocks(result.content || ""));
        // 截斷（原生引數殘缺已在下層丟棄 / 文本指令未閉合）與 CONTINUE 尾標都不再終止
        // 本輪：已完整的呼叫照常執行，然後喂系統提示自動接力
        const truncated = Boolean(result.truncatedToolCalls?.length) || hasTruncatedDirective(result.content || "");
        const wantsContinue = hasContinueMarker(result.content || "");
        if (nativeCalls.length === 0 && textParsed.toolCalls.length === 0 && !truncated && !wantsContinue) {
            options?.onContext?.({ role: "assistant", content: result.content || "" });
            return;
        }
        if (round === maxRounds - 1) {
            const notice = truncated ? QA_TRUNCATED_NOTICE : QA_ROUNDS_EXHAUSTED_NOTICE;
            await callbacks?.onDelta?.(notice);
            options?.onContext?.({ role: "assistant", content: stripThinkBlocks(result.content || "") + notice });
            return;
        }

        working.push({
            role: "assistant",
            content: result.content || "",
            toolCalls: nativeCalls.length > 0 ? nativeCalls : undefined,
            reasoning: result.reasoning,
            openRouterReasoningDetails: result.openRouterReasoningDetails,
        });
        options?.onContext?.({
            role: "assistant",
            content: result.content || "",
            toolCalls: nativeCalls.length > 0 ? nativeCalls : undefined,
        });

        // 原生呼叫：結果以 tool 訊息回傳（帶 toolCallId）
        for (const nc of nativeCalls) {
            if (options?.signal?.aborted) throw new DOMException("aborted", "AbortError");
            const displayName = nameMap.get(nc.name) || nc.name;
            await callbacks?.onToolStart?.(displayName, nc.args);
            const toolResult = await runQaToolCall({ name: displayName, args: nc.args }, buildQaToolContext(options));
            await callbacks?.onToolDone?.(displayName, toolResult.success, toolResult.resultForModel);
            const content = toolResult.success ? toolResult.resultForModel : `（失敗）${toolResult.resultForModel}`;
            working.push({ role: "tool", content, name: nc.name, toolCallId: nc.id });
            options?.onContext?.({ role: "tool", content, name: nc.name, toolCallId: nc.id });
        }

        // 文本協議兜底呼叫：結果以 user 訊息塊回傳；截斷/CONTINUE 時把接力提示併入同一條
        if (truncated || wantsContinue) await callbacks?.onAutoContinue?.(truncated ? "truncated" : "marked");
        const followUp = truncated ? QA_AUTO_CONTINUE_TRUNCATED : wantsContinue ? QA_AUTO_CONTINUE_MARKED : QA_CONTINUE_FALLBACK_PROMPT;
        if (textParsed.toolCalls.length > 0) {
            const resultBlocks: string[] = [];
            for (const call of textParsed.toolCalls) {
                if (options?.signal?.aborted) throw new DOMException("aborted", "AbortError");
                await callbacks?.onToolStart?.(call.name, call.args);
                const toolResult = await runQaToolCall(call, buildQaToolContext(options));
                await callbacks?.onToolDone?.(call.name, toolResult.success, toolResult.resultForModel);
                const block = `${toolResult.success ? "" : "（失敗）"}${toolResult.resultForModel}`;
                options?.onContext?.({ role: "tool", name: toolResult.name, content: block });
                resultBlocks.push(`【${toolResult.name}】${toolResult.success ? "" : "（失敗）"}\n${toolResult.resultForModel}`);
            }
            working.push({
                role: "user",
                content: `[系統工具結果，使用者不可見]\n${resultBlocks.join("\n\n")}\n\n${followUp}`,
            });
        } else if (truncated || wantsContinue) {
            // 沒有任何可執行呼叫（純截斷或純 CONTINUE 尾標）：單獨喂接力提示
            working.push({ role: "user", content: `[系統提示，使用者不可見]\n${followUp}` });
        }
    }
}
