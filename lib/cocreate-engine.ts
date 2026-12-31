import { lengthLimitRule } from "./length-limits";
import { buildRewriteNote, rejectedReply } from "./rewrite-note";
import { toneAfter } from "./tone-rule";
import { loadCharacters } from "./character-storage";
import { usedPhrasesNote } from "./story-continuity";
import { nextPaint } from "./next-paint";
import { previewMessagesForApi, sendLLMRequest, sendLLMStreamRequest, sendLLMToolRequest, sendLLMToolStreamRequest, ChatEngineError } from "./chat-engine";
import type { ChatMessage } from "./chat-storage";
import { assemblePromptPayload } from "./llm-prompt-assembler";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { loadMemoryConfig } from "./memory-storage";
import { prepareShortTermContext } from "./short-term-assembler";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveAuxiliaryApiConfig,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { characterWeekStart } from "./char-routine";
import {
  executeCoCreateToolCalls,
  finalizeCoCreateToolArtifacts,
  formatCoCreateToolsForPrompt,
  getCoCreateNativeToolDefinitions,
  coCreateNativeToolCallToTextCall,
  CUT_ACTION_NOTE,
  findCoCreateActionEnd,
  parseCoCreateToolFlow,
  pruneCoCreateToolArtifacts,
  NATIVE_TOOL_TO_COCREATE_NAME,
  type CoCreateToolCall,
  type CoCreateToolResult,
} from "./cocreate-tools";
import { unwrapModelFence } from "./model-wrap";
import { coCreateSummaryCovers, shownCoCreateMessages, staleCoCreateEvents } from "./cocreate-chapters";
import { loadCoCreateProjectionEntries } from "./cocreate-memory";
import { nativeToolProtocolForConfig, toLlmRequestMessages, type LlmRequestMessage, type LlmToolCall } from "./llm-provider-adapter";
import {
  COCREATE_APP_ID,
  type CoCreateChapter,
  type CoCreateGenerationResult,
  type CoCreateMessage,
  type CoCreateMode,
  type CoCreateSession,
} from "./cocreate-types";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";
import { isStreamingUnsupportedError } from "./provider-error-text";

const MAX_COCREATE_TOOL_ROUNDS = 3;
// 只防異常的超長輸出：以前 2400／1600 會把他回覆的結尾切掉，存檔和下一輪送出去的都是切過的
const WRITE_OUTPUT_LIMIT = 30000;
const DISCUSS_OUTPUT_LIMIT = 30000;
const STREAM_ACTION_SAFE_TAIL = 24;
const WRITER_NOTEBOOK_NOTE = "你有一個由你自行維護的作品筆記本。它會在每輪共創時重新注入給你，用於保持故事大綱、伏筆、人物連續性、核心設定和後續計劃穩定。它是你的創作臺賬。當出現會影響後續創作的重要資訊時，你可以主動維護它。";

type CoCreateRuntime = {
  character: NonNullable<ReturnType<typeof loadCharacters>[number]>;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
  userName: string;
};

type CoCreateGenerationCallbacks = {
  onAssistantStep?: (content: string) => void | Promise<void>;
  onAssistantDelta?: (content: string) => void | Promise<void>;
  onReasoningDelta?: (content: string) => void | Promise<void>;
  onToolCallStart?: (info: { id: string; name: string }) => void | Promise<void>;
  onToolCallResult?: (entry: { id: string; name: string; notice: string; content: string }) => void | Promise<void>;
  onToolStart?: (toolNames: string[]) => void | Promise<void>;
  onToolResult?: (notices: string[], resultContent: string) => void | Promise<void>;
  onWorkingSessionUpdate?: (session: CoCreateSession) => void | Promise<void>;
  onNativeToolAssistantTurn?: (turn: {
    content: string;
    rawContent: string;
    reasoning?: string;
    openRouterReasoningDetails?: unknown[];
    toolCalls: LlmToolCall[];
  }) => void | Promise<void>;
  onNativeToolResult?: (entry: {
    toolCallId: string;
    name: string;
    content: string;
  }) => void | Promise<void>;
  onStreamFallback?: (reason: string) => void | Promise<void>;
};

function cleanText(value: unknown, maxLength: number): string {
  const text = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatToolDebug(round: number, session: CoCreateSession, toolCalls: CoCreateToolCall[]): string {
  const activeId = session.activeChapterId || "none";
  const chapters = session.chapters.map((chapter) => (
    `${chapter.num || "no-num"}:${chapter.archivedAt ? "archived" : "draft"}:${chapter.id === activeId ? "active" : chapter.id}`
  )).join(" | ") || "none";
  const calls = toolCalls.map((call) => {
    const args = JSON.stringify(call.args);
    return `${call.name} args=${args && args.length > 1200 ? `${args.slice(0, 1200)}...` : args}`;
  }).join("\n");
  return [
    `round=${round}`,
    `activeChapterId=${activeId}`,
    `chapters=${chapters}`,
    calls,
  ].join("\n");
}

const NOTHING_CHANGED_REPLY = "這次的修改沒有做成，作品沒有變動。";

/** 一次生成裡的動作：討論只能看；前幾輪追加過的不再寫一次；記著有沒有任何一個做成 */
function createActionRunner(toolTurn: number, disabledToolNames: string[], autoAccept: boolean, mode: CoCreateMode) {
  const appended = new Set<string>();
  let thisRound: string[] = [];
  let attempted = false, succeeded = false;
  return {
    run(session: CoCreateSession, calls: CoCreateToolCall[], basis: CoCreateChapter[]) {
      const execution = executeCoCreateToolCalls(session, calls, toolTurn, disabledToolNames, { autoAccept, basis, readOnly: mode === "discuss", alreadyAppended: appended });
      execution.results.forEach((result, i) => {
        attempted = true;
        if (!result.success) return;
        succeeded = true;
        if (result.name === "追加") thisRound.push(JSON.stringify(calls[i].args));
      });
      return execution;
    },
    endRound() {
      for (const key of thisRound) appended.add(key);
      thisRound = [];
    },
    /** 動作全部沒做成時，不能說已經寫好或處理好了 */
    fallback: (usual: string) => (attempted && !succeeded ? NOTHING_CHANGED_REPLY : usual),
  };
}

function findStreamActionStart(text: string, fromIndex: number): number {
  const pattern = /\[[^\[\]]{0,120}?(?:執行動作|工具呼叫)/g;
  pattern.lastIndex = fromIndex;
  const match = pattern.exec(text);
  return match ? match.index : -1;
}

function getStreamActionEnd(text: string, startIndex: number): number | null {
  const complete = findCoCreateActionEnd(text, startIndex);
  if (complete !== null) return complete;
  // 指令開頭是對的但還沒寫完：正文裡的「]」不能當結尾
  if (/^\[[^\[\]]{0,40}?(?:執行動作|工具呼叫)\s*[:：]/.test(text.slice(startIndex))) return null;
  const closeBracket = text.indexOf("]", startIndex);
  if (closeBracket < 0) return null;
  const header = text.slice(startIndex, closeBracket + 1);
  const actionIndex = Math.max(header.indexOf("執行動作"), header.indexOf("工具呼叫"));
  const payloadPart = actionIndex >= 0 ? header.slice(actionIndex) : header;
  if (/[({（]/.test(payloadPart)) return closeBracket + 1;
  const closeBlock = text.indexOf("[/執行動作]", closeBracket + 1);
  return closeBlock >= 0 ? closeBlock + "[/執行動作]".length : null;
}

function peekStreamActionName(text: string, startIndex: number): string | null {
  const slice = text.slice(startIndex);
  const m = /(?:執行動作|工具呼叫)\s*[:：]\s*([A-Za-z一-龥_][A-Za-z0-9一-龥_]*)\s*[\(\{（]/.exec(slice);
  return m ? m[1] : null;
}

function resolveRuntime(characterId: string): CoCreateRuntime {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) throw new ChatEngineError("請先選擇一個共創搭檔角色。");

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, characterId, COCREATE_APP_ID);
  if (!slot.apiConfigId) {
    throw new ChatEngineError(NO_API_MESSAGE);
  }
  const apiConfig = loadApiConfigs().find((item) => item.id === slot.apiConfigId);
  if (!apiConfig) throw new ChatEngineError(BOUND_API_GONE_MESSAGE);

  const presets = loadPresets();
  const preset = slot.presetId
    ? presets.find((item) => item.id === slot.presetId) || presets.find((item) => item.builtIn) || null
    : presets.find((item) => item.builtIn) || null;

  const allRegexes = loadRegexes();
  const regexes = (slot.regexIds || [])
    .map((id) => allRegexes.find((item) => item.id === id))
    .filter(Boolean) as RegexConfig[];

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (slot.worldBookIds || [])
    .map((id) => allWorldBooks.find((item) => item.id === id))
    .filter(Boolean) as WorldBookConfig[];

  const userIdentity = resolveUserIdentity(characterId, COCREATE_APP_ID);
  return {
    character,
    apiConfig,
    preset,
    regexes,
    worldBooks,
    userName: userIdentity?.name?.trim() || "使用者",
  };
}

function formatCastForPrompt(session: CoCreateSession): string {
  if (session.cast.length === 0) return "暫無已登記的小說角色。";
  const intro = "> 未揭示暗線不會出現在本上下文中。";
  const blocks = session.cast.map((member, index) => {
    const lines = [
      `### ${index + 1}. ${member.name} / ${member.nameEn}`,
      `- 身份：${member.role}`,
      `- 公開設定：${member.desc}`,
      member.major ? `- 位置/背景：${member.major}` : "",
      member.label ? `- 標籤：${member.label}` : "",
      member.secret && !member.secretHidden ? `- 已揭示暗線：${member.secret}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  });
  return [intro, "", ...blocks].join("\n\n").replace(/\n{3,}/g, "\n\n");
}

/** 他的近況只帶最新幾筆：太多會把前面寫好的稿子擠出去 */
const COCREATE_OTHER_EVENTS = 10;

/** 還在寫的章節，字在稿紙（對話）上，章節裡還是空的 */
function isDraftOnPaper(session: CoCreateSession, chapter: CoCreateChapter): boolean {
  return !chapter.content?.trim() && session.messages.some((message) => (
    !message.promptHidden && message.mode === "write" && (message.role === "user" || message.role === "assistant")
    && (message.chapterId || session.activeChapterId) === chapter.id && Boolean(message.content.trim())
  ));
}

function formatChaptersForPrompt(session: CoCreateSession): string {
  if (session.chapters.length === 0) return "暫無章節目錄。";
  return session.chapters.map((chapter) => {
    const active = chapter.id === session.activeChapterId ? " · ⭐ 當前章節" : "";
    const state = chapter.archivedAt ? "archived" : "draft";
    const head = `- **第 ${chapter.num} 章** ${chapter.title} / ${chapter.titleEn} — \`${state}\` · ${isDraftOnPaper(session, chapter) ? "正文還在稿紙上" : `${chapter.words} 字`}${active}`;
    const summary = chapter.summary ? `\n  - 摘要：${chapter.summary}` : "";
    return `${head}${summary}`;
  }).join("\n");
}

function formatArchivedChaptersForPrompt(session: CoCreateSession): string {
  const archived = session.chapters.filter((chapter) => Boolean(chapter.archivedAt));
  if (archived.length === 0) return "暫無已結束章節。";
  const recentFullCount = Math.max(0, Math.min(10, Number(session.settings?.recentFullTextChapters ?? 2)));
  const fullTextChapters = (recentFullCount > 0 ? archived.slice(-recentFullCount) : []).filter((chapter) => chapter.content?.trim());
  if (fullTextChapters.length === 0) return "已結束章節的標題與摘要見上方章節目錄。";
  const intro = `> 按時間順序，最近 ${fullTextChapters.length} 章全文；更早的章節請用「檢視」動作讀取。`;
  const blocks = fullTextChapters.map((chapter) => [
    `### 第 ${chapter.num} 章 · ${chapter.title} / ${chapter.titleEn}`,
    "",
    chapter.content!.trim(),
  ].join("\n"));
  return [intro, "", ...blocks].join("\n\n");
}

function formatWriterNotebookBody(session: CoCreateSession): string {
  return session.writerNotebook?.trim() || "暫無筆記。";
}

function modeName(mode: CoCreateMode | "archive"): string {
  if (mode === "write") return "正文創作";
  if (mode === "discuss") return "創作討論";
  return "結束章節";
}

function buildProjectContext(session: CoCreateSession, _mode: CoCreateMode | "archive", replaced: readonly CoCreateMessage[] = []): string {
  const sections: string[] = [
    `# 共創專案：《${session.title}》`,
    ...(session.subtitle?.trim() ? [`- 副題：${session.subtitle.trim()}`] : []),
    "",
    "## 小說角色檔案",
    formatCastForPrompt(session),
    "",
    "## 章節目錄",
    formatChaptersForPrompt(session),
    "",
    "## 作家筆記",
    `> ${WRITER_NOTEBOOK_NOTE}`,
    "",
    formatWriterNotebookBody(session),
    "",
    "## 已存檔章節正文",
    formatArchivedChaptersForPrompt(session),
  ];
  if (session.relationshipDossier?.trim()) {
    sections.push("", "## 人物關係檔案", session.relationshipDossier.trim());
  }
  // 摘要裡有這次要換掉的段落：這一次不帶，存著的不動
  if (session.rollingSummary?.trim() && !coCreateSummaryCovers(session, replaced)) {
    sections.push("", "## 歷史共創摘要", session.rollingSummary.trim());
  }
  return sections.join("\n");
}

function formatCurrentChapterForPrompt(session: CoCreateSession, mode: CoCreateMode): string {
  const chapter = getActiveChapter(session);
  if (!chapter) {
    // 「追加」只能寫進已有的章節：沒說先建章，正文就只會留在聊天裡
    const hint = mode !== "write" ? "" : session.chapters.length > 0
      ? "要寫正文時，先用「切換」動作選一章，或用「編輯」動作新建一章。"
      : "還沒有任何章節。要寫正文時，先用「編輯」動作新建第一章（path 寫「章節/01」，new 放正文），之後再用「追加」接著寫。";
    return `## 當前章節\n\n暫無當前章節。${hint}`;
  }
  const body = chapter.content?.trim();
  return [
    "## 當前章節",
    `> 第 ${chapter.num} 章 · ${chapter.title} / ${chapter.titleEn}（後設資料見上方章節目錄）`,
    "",
    "### 當前正文",
    body || (isDraftOnPaper(session, chapter) ? "（這一章還沒存進章節，寫好的正文就在前面的對話裡，照那些接。對話裡看不到的段落禁止自己補編。）" : "（暫無正文）"),
  ].join("\n");
}

function getActiveChapter(session: CoCreateSession): CoCreateChapter | null {
  return session.chapters.find((chapter) => chapter.id === session.activeChapterId) || null;
}

/**
 * 正文創作：前文寫過的描述不再寫。取目前這章與有整章送出的幾章，一段約六百字當一段算。
 * 討論模式不附；要不要往下寫、寫什麼由她說，這裡不叫他推進。
 */
export function buildCoCreateUsedNote(session: CoCreateSession, userName: string): string {
  const full = Math.max(0, Math.min(10, Number(session.settings?.recentFullTextChapters ?? 2)));
  const archived = session.chapters.filter((chapter) => Boolean(chapter.archivedAt));
  const active = getActiveChapter(session);
  const bodies = [...(full > 0 ? archived.slice(-full) : []), ...(active && !active.archivedAt ? [active] : [])].map((chapter) => chapter.content ?? "");
  const texts: string[] = [];
  for (const paragraph of bodies.join("\n\n").split(/\n+/)) {
    const last = texts[texts.length - 1];
    if (last !== undefined && last.length + paragraph.length <= 600) texts[texts.length - 1] = `${last}\n${paragraph}`;
    else if (paragraph.trim()) texts.push(paragraph);
  }
  const messages = shownCoCreateMessages(session);
  const used = usedPhrasesNote({
    texts: texts.slice(-60),
    names: { char: "", user: userName },
    others: session.cast.map((member) => member.name),
    latest: [...messages].reverse().find((message) => message.role === "user")?.content,
    userTexts: messages.filter((message) => message.role === "user").map((message) => message.content),
  });
  return used ? `${used}\n只管接下來新寫的正文，禁止因此去改已經寫好的段落；${userName}指定的用語、作家筆記裡刻意重複的伏筆照常寫。` : "";
}

function messageToHistory(message: CoCreateMessage, sessionId: string): ChatMessage {
  return {
    id: message.id,
    sessionId,
    role: message.role,
    content: message.nativeToolResult?.content || message.content,
    status: "sent",
    createdAt: message.createdAt,
    rawResponseText: message.rawResponseText,
    nativeToolCalls: message.nativeToolCalls,
    nativeToolResult: message.nativeToolResult,
    nativeToolReasoning: message.nativeToolReasoning,
    nativeToolOpenRouterReasoningDetails: message.nativeToolOpenRouterReasoningDetails,
    mediaType: message.nativeToolResult ? "tool_result" : undefined,
  };
}

/** 以前檢視拿到的結果裡，現在藏起來的暗線不再送出去 */
function maskHiddenSecrets(message: ChatMessage, secrets: string[]): ChatMessage {
  if (!message.nativeToolResult || secrets.length === 0) return message;
  const mask = (text: string) => secrets.reduce((out, secret) => out.split(secret).join("（暗線已隱藏）"), text);
  return { ...message, content: mask(message.content), nativeToolResult: { ...message.nativeToolResult, content: mask(message.nativeToolResult.content) } };
}

function buildHistory(session: CoCreateSession): ChatMessage[] {
  const secrets = session.cast.filter((member) => member.secretHidden && member.secret?.trim()).map((member) => member.secret!.trim());
  return shownCoCreateMessages(session)
    .filter((message) => message.role !== "system")
    .map((message) => maskHiddenSecrets(messageToHistory(message, session.id), secrets));
}

function nativeActionPromptHint(variant: "write" | "read"): string {
  if (variant === "read") {
    return "你可以通過系統提供的原生動作讀取章節、角色、人物關係和作品筆記。討論模式只能讀取，不能寫入、編輯或刪除；需要檢視資料時直接呼叫動作，不要輸出方括號動作指令。";
  }
  return "你可以通過系統提供的原生動作讀取或維護章節、角色、人物關係和作品筆記。需要讀取或寫入時直接呼叫動作；不要輸出方括號動作指令。";
}

function formatNativeActionResult(result: CoCreateToolResult): string {
  return [
    `<action_result name="${result.name}" success="${result.success ? "true" : "false"}">`,
    result.success ? result.data || result.notice : result.error || result.notice,
    "</action_result>",
    "動作結果已經展示給使用者。繼續時不要複述動作結果；如果還需要動作，繼續呼叫；如果不需要，直接給出自然回應。",
  ].join("\n");
}

/** 用原生動作時，方括號動作不會執行：不把指令留在畫面上，並說清楚沒存進去 */
function nativeReplyText(content: string): string {
  const flow = parseCoCreateToolFlow(unwrapModelFence(content));
  if (flow.toolCalls.length === 0) return flow.cleanText;
  return [flow.cleanText, "（剛才的修改沒有存進作品，請再說一次。）"].filter(Boolean).join("\n\n");
}

async function runNativeCoCreateLoop(params: {
  runtime: CoCreateRuntime;
  llmMessages: ReturnType<typeof assemblePromptPayload>;
  workingSession: CoCreateSession;
  disabledToolNames: string[];
  autoAccept: boolean;
  toolTurn: number;
  mode: CoCreateMode;
  appTags: string[];
  signal?: AbortSignal;
  callbacks?: CoCreateGenerationCallbacks;
}): Promise<CoCreateGenerationResult> {
  const {
    runtime,
    llmMessages,
    disabledToolNames,
    autoAccept,
    toolTurn,
    mode,
    appTags,
    callbacks,
  } = params;
  let workingSession = params.workingSession;
  const actions = createActionRunner(toolTurn, disabledToolNames, autoAccept, mode);
  const nativeTools = getCoCreateNativeToolDefinitions(disabledToolNames, {
    variant: mode === "discuss" ? "read" : "write",
  });
  const requestMessages: LlmRequestMessage[] = toLlmRequestMessages(llmMessages);
  const toolNotices: string[] = [];
  const toolDebugs: string[] = [];
  const rawOutputs: string[] = [];
  let lastCleanOutput = "";

  for (let round = 0; round < MAX_COCREATE_TOOL_ROUNDS; round += 1) {
    const useToolStreaming = workingSession.settings.streamingEnabled && runtime.apiConfig.provider !== "OpenRouter";
    const result = useToolStreaming
      ? await sendLLMToolStreamRequest(
        runtime.apiConfig,
        runtime.preset,
        requestMessages,
        nativeTools,
        runtime.regexes,
        { characterName: runtime.character.name, userName: runtime.userName },
        { appId: COCREATE_APP_ID, appTags, signal: params.signal },
        {
          async onDelta(delta) {
            await callbacks?.onAssistantDelta?.(delta);
          },
          async onReasoningDelta(delta) {
            await callbacks?.onReasoningDelta?.(delta);
          },
          async onToolCallStart({ id, name }) {
            await callbacks?.onToolCallStart?.({ id, name: NATIVE_TOOL_TO_COCREATE_NAME[name] || name });
          },
        },
      )
      : await sendLLMToolRequest(
        runtime.apiConfig,
        runtime.preset,
        requestMessages,
        nativeTools,
        runtime.regexes,
        { characterName: runtime.character.name, userName: runtime.userName },
        { appId: COCREATE_APP_ID, appTags, signal: params.signal },
      );
    rawOutputs.push(result.rawResponse);
    const cleanOutput = result.toolCalls.length === 0 ? nativeReplyText(result.content) : result.content.trim();
    if (cleanOutput && !useToolStreaming) {
      lastCleanOutput = cleanOutput;
      await callbacks?.onAssistantStep?.(cleanText(cleanOutput, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT));
    } else if (cleanOutput) {
      lastCleanOutput = cleanOutput;
    }

    if (result.toolCalls.length === 0) {
      workingSession = finalizeCoCreateToolArtifacts(workingSession);
      return {
        content: cleanText(cleanOutput, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT) || actions.fallback(mode === "write" ? "我已經把正文寫入章節，我們可以繼續往下推進。" : "我們先把這個方向拆開看。"),
        model: runtime.apiConfig.defaultModel,
        presetName: runtime.preset?.name || "內建預設",
        updatedSession: workingSession,
        toolNotices,
        toolDebugs,
        rawOutputs,
      };
    }

    await callbacks?.onNativeToolAssistantTurn?.({
      content: cleanText(cleanOutput, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT),
      rawContent: result.content,
      reasoning: result.reasoning,
      openRouterReasoningDetails: result.openRouterReasoningDetails,
      toolCalls: result.toolCalls,
    });

    const basis = workingSession.chapters;
    const textCalls = result.toolCalls.map(coCreateNativeToolCallToTextCall);
    await callbacks?.onToolStart?.(textCalls.map((call) => call.name));
    toolDebugs.push(formatToolDebug(round + 1, workingSession, textCalls));
    const execution = actions.run(workingSession, textCalls, basis);
    actions.endRound();
    workingSession = execution.session;
    toolNotices.push(...execution.notices);
    await callbacks?.onWorkingSessionUpdate?.(workingSession);
    await callbacks?.onToolResult?.(execution.notices, execution.resultContent);

    requestMessages.push({
      role: "assistant",
      content: cleanOutput,
      reasoning: result.reasoning,
      openRouterReasoningDetails: result.openRouterReasoningDetails,
      toolCalls: result.toolCalls,
    });
    for (let i = 0; i < result.toolCalls.length; i += 1) {
      const nativeCall: LlmToolCall = result.toolCalls[i];
      const toolResult = execution.results[i];
      const formattedToolResult = formatNativeActionResult(toolResult);
      await callbacks?.onToolCallResult?.({
        id: nativeCall.id,
        name: NATIVE_TOOL_TO_COCREATE_NAME[nativeCall.name] || nativeCall.name,
        notice: toolResult.notice,
        content: toolResult.success ? (toolResult.data || toolResult.notice) : (toolResult.error || toolResult.notice),
      });
      await callbacks?.onNativeToolResult?.({
        toolCallId: nativeCall.id,
        name: nativeCall.name,
        content: formattedToolResult,
      });
      requestMessages.push({
        role: "tool",
        name: nativeCall.name,
        toolCallId: nativeCall.id,
        content: formattedToolResult,
      });
    }
  }

  workingSession = finalizeCoCreateToolArtifacts(workingSession);
  return {
    content: cleanText(lastCleanOutput, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT) || actions.fallback("我已經處理了這些資料，我們繼續。"),
    model: runtime.apiConfig.defaultModel,
    presetName: runtime.preset?.name || "內建預設",
    updatedSession: workingSession,
    toolNotices,
    toolDebugs,
    rawOutputs,
  };
}

export async function generateCoCreateReply(
  session: CoCreateSession,
  mode: CoCreateMode,
  callbacks?: CoCreateGenerationCallbacks,
  options?: { signal?: AbortSignal; /** 重寫：這次要換掉的那幾段（原本的字） */ replaced?: readonly CoCreateMessage[]; /** 重試時她寫的「哪裡不對」：只用這一次 */ reason?: string },
): Promise<CoCreateGenerationResult> {
  await nextPaint(); // 先讓「生成中」畫出來
  const runtime = resolveRuntime(session.partnerCharacterId);
  const toolTurn = Number(session.toolTurn || 0) + 1;
  let workingSession = pruneCoCreateToolArtifacts(session, toolTurn);
  const disabledToolNames = workingSession.settings.disabledToolNames || [];
  const autoAccept = workingSession.settings?.autoAccept !== false;
  const nativeToolProtocol = nativeToolProtocolForConfig(runtime.apiConfig);
  const nativeToolVariant = mode === "discuss" ? "read" : "write";
  const usesNativeActions = Boolean(
    nativeToolProtocol
    && getCoCreateNativeToolDefinitions(disabledToolNames, { variant: nativeToolVariant }).length > 0,
  );
  const cocreateWriteActions = usesNativeActions
    ? nativeActionPromptHint("write")
    : formatCoCreateToolsForPrompt(disabledToolNames, { autoAccept, variant: "write" });
  const cocreateReadActions = usesNativeActions
    ? nativeActionPromptHint("read")
    : formatCoCreateToolsForPrompt(disabledToolNames, { autoAccept, variant: "read" });
  const history = buildHistory(workingSession);
  const appTags = [COCREATE_APP_ID, mode];
  const projectContext = buildProjectContext(workingSession, mode, options?.replaced);
  const currentChapter = formatCurrentChapterForPrompt(workingSession, mode);
  const memConfig = loadMemoryConfig();
  const readRecent = () => prepareShortTermContext(
    runtime.character.id,
    COCREATE_APP_ID,
    { history, userName: runtime.userName, includeNativeToolHistory: usesNativeActions, maxOtherEvents: COCREATE_OTHER_EVENTS, excludeEvents: staleCoCreateEvents(workingSession, loadCoCreateProjectionEntries(runtime.character.id), options?.replaced) },
  );
  const activationOf = (recent: ReturnType<typeof readRecent>) => [
    recent.wbActivationContext,
    projectContext,
    currentChapter,
    history.map((message) => message.content).join("\n"),
  ].filter(Boolean).join("\n");
  const beforeWait = activationOf(readRecent());

  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(runtime.character.id, beforeWait, memConfig, history.length ? { events: history.slice(-6).map(message => message.content) } : undefined).catch(() => null),
    retrieveCoreMemoriesForPrompt(runtime.character.id, memConfig).catch(() => null),
  ]);
  // 想起記憶要等一下：這段時間收回、刪掉的話不能照舊送出去
  const recent = readRecent();
  const { recentBlocks, truncatedHistory, unifiedRecentItems } = recent;
  const cocreateActivationContext = activationOf(recent);

  const llmMessages = assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    storyMeet: "cocreate",
    character: runtime.character,
    history: truncatedHistory,
    preset: runtime.preset,
    worldBooks: runtime.worldBooks,
    regexes: runtime.regexes,
    userIdentity: resolveUserIdentity(runtime.character.id, COCREATE_APP_ID),
    appId: COCREATE_APP_ID,
    appTags,
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    scheduleSummary: buildCalendarScheduleMarker("character", runtime.character.id, characterWeekStart(runtime.character.id)),
    worldBookActivationContext: cocreateActivationContext,
    recentBlocks,
    unifiedRecentItems,
    cocreateWriteActions,
    cocreateReadActions,
    cocreateProjectContext: projectContext,
    cocreateCurrentMode: modeName(mode),
    cocreateCurrentChapter: currentChapter,
    cocreateChapterIndex: formatChaptersForPrompt(workingSession),
    cocreateArchivedChapterContext: formatArchivedChaptersForPrompt(workingSession),
    cocreateWriterNotebook: formatWriterNotebookBody(workingSession),
    nativeToolHistory: usesNativeActions,
  });
  const usedNote = mode === "write" ? buildCoCreateUsedNote(workingSession, runtime.userName) : "";
  if (usedNote) llmMessages.push({ role: "system", content: usedNote });
  const ownLength = mode === "write" ? lengthLimitRule("cocreate", "這一輪寫的故事正文", runtime.userName) : "";
  if (ownLength) llmMessages.push({ role: "system", content: ownLength });
  const rewriteNote = options?.reason && buildRewriteNote({
    reason: options.reason,
    rejected: rejectedReply((options.replaced ?? []).filter((message) => !message.promptHidden)),
    user: runtime.userName,
    kind: mode === "write" ? "cocreate" : "chat",
  });
  if (rewriteNote) llmMessages.push({ role: "system", content: rewriteNote });

  const toolNotices: string[] = [];
  const toolDebugs: string[] = [];
  let lastCleanOutput = "";
  const rawOutputs: string[] = [];
  const actions = createActionRunner(toolTurn, disabledToolNames, autoAccept, mode);

  if (usesNativeActions) {
    return runNativeCoCreateLoop({
      runtime,
      llmMessages,
      workingSession,
      disabledToolNames,
      autoAccept,
      toolTurn,
      mode,
      appTags,
      signal: options?.signal,
      callbacks,
    });
  }

  for (let round = 0; round < MAX_COCREATE_TOOL_ROUNDS; round += 1) {
    const resultContents: string[] = [];
    let raw = "";
    let cleanOutput = "";
    let toolCalls: CoCreateToolCall[] = [];
    const basis = workingSession.chapters;

    if (workingSession.settings.streamingEnabled) {
      let streamedRaw = "";
      let processedIndex = 0;
      let streamVisibleText = "";
      const streamedToolCalls: CoCreateToolCall[] = [];
      const firedActionStarts = new Set<number>();
      const pendingStreamIds: string[] = [];

      const emitStreamText = async (text: string) => {
        const normalized = text.replace(/\r\n?/g, "\n");
        // 單獨一段換行也要留著
        if (!normalized || (!streamVisibleText && !normalized.trim())) return;
        streamVisibleText += normalized;
        lastCleanOutput = streamVisibleText.trim();
        await callbacks?.onAssistantDelta?.(normalized);
      };

      const processAvailableStream = async (final = false) => {
        while (processedIndex < streamedRaw.length) {
          const actionStart = findStreamActionStart(streamedRaw, processedIndex);
          if (actionStart < 0) {
            if (final) {
              await emitStreamText(streamedRaw.slice(processedIndex));
              processedIndex = streamedRaw.length;
            } else {
              const safeEnd = Math.max(processedIndex, streamedRaw.length - STREAM_ACTION_SAFE_TAIL);
              if (safeEnd > processedIndex) {
                await emitStreamText(streamedRaw.slice(processedIndex, safeEnd));
                processedIndex = safeEnd;
              }
            }
            return;
          }

          if (actionStart > processedIndex) {
            await emitStreamText(streamedRaw.slice(processedIndex, actionStart));
            processedIndex = actionStart;
          }

          if (!firedActionStarts.has(actionStart)) {
            const peekedName = peekStreamActionName(streamedRaw, actionStart);
            if (peekedName) {
              firedActionStarts.add(actionStart);
              const streamId = `xml_${Date.now()}_${actionStart}`;
              pendingStreamIds.push(streamId);
              await callbacks?.onToolCallStart?.({ id: streamId, name: peekedName });
            }
          }

          const actionEnd = getStreamActionEnd(streamedRaw, actionStart);
          if (actionEnd == null) {
            if (final) {
              await emitStreamText(`\n\n${CUT_ACTION_NOTE}`);
              processedIndex = streamedRaw.length;
              // 開始了但沒做成的動作要收掉，畫面才不會一直轉
              for (const id of pendingStreamIds.splice(0)) {
                await callbacks?.onToolCallResult?.({ id, name: "動作", notice: "這個動作沒寫完，沒有執行。", content: "" });
              }
            }
            return;
          }

          const actionText = streamedRaw.slice(actionStart, actionEnd);
          const parsedAction = parseCoCreateToolFlow(actionText);
          const calls = parsedAction.toolCalls;
          if (calls.length === 0) {
            await emitStreamText(actionText);
            processedIndex = actionEnd;
            continue;
          }

          const callIds = calls.map((_, i) => pendingStreamIds.shift() ?? `xml_${Date.now()}_extra_${i}`);

          streamedToolCalls.push(...calls);
          await callbacks?.onToolStart?.(calls.map((call) => call.name));
          toolDebugs.push(formatToolDebug(round + 1, workingSession, calls));
          const execution = actions.run(workingSession, calls, basis);
          workingSession = execution.session;
          toolNotices.push(...execution.notices);
          resultContents.push(execution.resultContent);
          await callbacks?.onWorkingSessionUpdate?.(workingSession);
          for (let i = 0; i < calls.length; i += 1) {
            const r = execution.results[i];
            await callbacks?.onToolCallResult?.({
              id: callIds[i],
              name: calls[i].name,
              notice: r.notice,
              content: r.success ? (r.data || r.notice) : (r.error || r.notice),
            });
          }
          await callbacks?.onToolResult?.(execution.notices, execution.resultContent);
          processedIndex = actionEnd;
        }
      };

      try {
        const streamResult = await sendLLMStreamRequest(
          runtime.apiConfig,
          runtime.preset,
          llmMessages,
          runtime.regexes,
          { characterName: runtime.character.name, userName: runtime.userName },
          { appId: COCREATE_APP_ID, appTags, signal: options?.signal },
          {
            async onDelta(delta) {
              streamedRaw += delta;
              await processAvailableStream(false);
            },
            async onReasoningDelta(delta) {
              await callbacks?.onReasoningDelta?.(delta);
            },
          },
        );
        void streamResult;
        await processAvailableStream(true);
        raw = streamedRaw.trim();
        cleanOutput = unwrapModelFence(streamVisibleText.trim());
        toolCalls = streamedToolCalls;
      } catch (streamError) {
        if (options?.signal?.aborted) throw streamError;
        // 串流中途已經執行過動作（寫入、追加等）：不能再整輪重跑，否則同樣的動作會在已改過的會話上再做一次。
        // 保留已完成的部分，直接結束這次生成。
        // 已經收到文字的也一樣留下來，再送一次會多扣一次。
        // 為了認動作而扣著的最後幾個字，先放出來
        await processAvailableStream(true);
        if (streamedToolCalls.length > 0 || streamVisibleText.trim()) {
          rawOutputs.push(streamedRaw.trim());
          workingSession = finalizeCoCreateToolArtifacts(workingSession);
          const partial = cleanText(streamVisibleText.trim(), mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT);
          return {
            content: [partial, streamedToolCalls.length > 0 ? "（連線中斷，已保留完成的修改；需要的話請再說一次接著做。）" : "（連線中斷，只收到這些；需要的話請再說一次接著寫。）"].filter(Boolean).join("\n\n"),
            model: runtime.apiConfig.defaultModel,
            presetName: runtime.preset?.name || "內建預設",
            updatedSession: workingSession,
            toolNotices,
            toolDebugs,
            rawOutputs,
          };
        }
        if (!isStreamingUnsupportedError(streamError)) throw streamError;
        await callbacks?.onStreamFallback?.(formatErrorMessage(streamError));
      }
    }

    if (!raw) {
      raw = await sendLLMRequest(
        runtime.apiConfig,
        runtime.preset,
        llmMessages,
        runtime.regexes,
        { characterName: runtime.character.name, userName: runtime.userName },
        { appId: COCREATE_APP_ID, appTags, signal: options?.signal },
      );
      const flow = parseCoCreateToolFlow(unwrapModelFence(raw));
      cleanOutput = flow.cleanText;
      toolCalls = flow.toolCalls;
      for (const segment of flow.segments) {
        if (segment.type === "text") {
          await callbacks?.onAssistantStep?.(cleanText(segment.content, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT));
          continue;
        }

        const callIds = segment.toolCalls.map((_, i) => `xml_${Date.now()}_seg_${i}`);
        for (let i = 0; i < segment.toolCalls.length; i += 1) {
          await callbacks?.onToolCallStart?.({ id: callIds[i], name: segment.toolCalls[i].name });
        }
        await callbacks?.onToolStart?.(segment.toolCalls.map((call) => call.name));
        toolDebugs.push(formatToolDebug(round + 1, workingSession, segment.toolCalls));
        const execution = actions.run(workingSession, segment.toolCalls, basis);
        workingSession = execution.session;
        toolNotices.push(...execution.notices);
        resultContents.push(execution.resultContent);
        await callbacks?.onWorkingSessionUpdate?.(workingSession);
        for (let i = 0; i < segment.toolCalls.length; i += 1) {
          const r = execution.results[i];
          await callbacks?.onToolCallResult?.({
            id: callIds[i],
            name: segment.toolCalls[i].name,
            notice: r.notice,
            content: r.success ? (r.data || r.notice) : (r.error || r.notice),
          });
        }
        await callbacks?.onToolResult?.(execution.notices, execution.resultContent);
      }
      lastCleanOutput = cleanOutput;
    }
    actions.endRound();

    rawOutputs.push(raw);
    lastCleanOutput = cleanOutput || lastCleanOutput;

    if (toolCalls.length === 0) {
      workingSession = finalizeCoCreateToolArtifacts(workingSession);
      return {
        content: cleanText(cleanOutput || raw, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT) || actions.fallback(mode === "write" ? "我已經把正文寫入章節，我們可以繼續往下推進。" : "我們先把這個方向拆開看。"),
        model: runtime.apiConfig.defaultModel,
        presetName: runtime.preset?.name || "內建預設",
        updatedSession: workingSession,
        toolNotices,
        toolDebugs,
        rawOutputs,
      };
    }

    llmMessages.push(
      { role: "assistant", content: raw, _debugMeta: { _fromHistory: true } },
      { role: "user", content: resultContents.join("\n\n"), _debugMeta: { _fromHistory: true } },
    );
  }

  workingSession = finalizeCoCreateToolArtifacts(workingSession);
  return {
    content: cleanText(lastCleanOutput, mode === "write" ? WRITE_OUTPUT_LIMIT : DISCUSS_OUTPUT_LIMIT) || actions.fallback("我已經處理了這些資料，我們繼續。"),
    model: runtime.apiConfig.defaultModel,
    presetName: runtime.preset?.name || "內建預設",
    updatedSession: workingSession,
    toolNotices,
    toolDebugs,
    rawOutputs,
  };
}

export async function previewCoCreatePromptPayload(
  session: CoCreateSession,
  mode: CoCreateMode,
): Promise<{ messages: ReturnType<typeof previewMessagesForApi>; characterName: string; model: string; presetName: string }> {
  const runtime = resolveRuntime(session.partnerCharacterId);
  const workingSession = pruneCoCreateToolArtifacts(session, Number(session.toolTurn || 0) + 1);
  const disabledToolNames = workingSession.settings.disabledToolNames || [];
  const nativeToolProtocol = nativeToolProtocolForConfig(runtime.apiConfig);
  const nativeToolVariant = mode === "discuss" ? "read" : "write";
  const usesNativeActions = Boolean(
    nativeToolProtocol
    && getCoCreateNativeToolDefinitions(disabledToolNames, { variant: nativeToolVariant }).length > 0,
  );
  const autoAccept = workingSession.settings?.autoAccept !== false;
  const cocreateWriteActions = usesNativeActions
    ? nativeActionPromptHint("write")
    : formatCoCreateToolsForPrompt(disabledToolNames, { autoAccept, variant: "write" });
  const cocreateReadActions = usesNativeActions
    ? nativeActionPromptHint("read")
    : formatCoCreateToolsForPrompt(disabledToolNames, { autoAccept, variant: "read" });
  const history = buildHistory(workingSession);
  const appTags = [COCREATE_APP_ID, mode];
  const projectContext = buildProjectContext(workingSession, mode);
  const currentChapter = formatCurrentChapterForPrompt(workingSession, mode);
  const memConfig = loadMemoryConfig();
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(
    runtime.character.id,
    COCREATE_APP_ID,
    { history, userName: runtime.userName, includeNativeToolHistory: usesNativeActions, maxOtherEvents: COCREATE_OTHER_EVENTS, excludeEvents: staleCoCreateEvents(workingSession, loadCoCreateProjectionEntries(runtime.character.id)) },
  );
  const cocreateActivationContext = [
    wbActivationContext,
    projectContext,
    currentChapter,
    history.map((message) => message.content).join("\n"),
  ].filter(Boolean).join("\n");
  const [memories, coreMemories] = await Promise.all([
    recallForPreview(runtime.character.id, cocreateActivationContext, memConfig, history.length ? { events: history.slice(-6).map(message => message.content) } : undefined).catch(() => null),
    retrieveCoreMemoriesForPrompt(runtime.character.id, memConfig).catch(() => null),
  ]);
  const llmMessages = assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    storyMeet: "cocreate",
    character: runtime.character,
    history: truncatedHistory,
    preset: runtime.preset,
    worldBooks: runtime.worldBooks,
    regexes: runtime.regexes,
    userIdentity: resolveUserIdentity(runtime.character.id, COCREATE_APP_ID),
    appId: COCREATE_APP_ID,
    appTags,
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    scheduleSummary: buildCalendarScheduleMarker("character", runtime.character.id, characterWeekStart(runtime.character.id)),
    worldBookActivationContext: cocreateActivationContext,
    recentBlocks,
    unifiedRecentItems,
    cocreateWriteActions,
    cocreateReadActions,
    cocreateProjectContext: projectContext,
    cocreateCurrentMode: modeName(mode),
    cocreateCurrentChapter: currentChapter,
    cocreateChapterIndex: formatChaptersForPrompt(workingSession),
    cocreateArchivedChapterContext: formatArchivedChaptersForPrompt(workingSession),
    cocreateWriterNotebook: formatWriterNotebookBody(workingSession),
    nativeToolHistory: usesNativeActions,
  });
  const usedNote = mode === "write" ? buildCoCreateUsedNote(workingSession, runtime.userName) : "";
  if (usedNote) llmMessages.push({ role: "system", content: usedNote });
  const ownLength = mode === "write" ? lengthLimitRule("cocreate", "這一輪寫的故事正文", runtime.userName) : "";
  if (ownLength) llmMessages.push({ role: "system", content: ownLength });
  return {
    messages: previewMessagesForApi(runtime.apiConfig, runtime.preset, llmMessages),
    characterName: `共創:${runtime.character.name}`,
    model: runtime.apiConfig.defaultModel,
    presetName: runtime.preset?.name ?? "內建預設",
  };
}

function extractXmlTag(text: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(text);
  return match?.[1]?.trim() || "";
}

function stripArchiveXml(text: string): string {
  return text
    .replace(/<\/?(chapter_summary|memory_entry|archive_note)[^>]*>/gi, "")
    .trim();
}

export function getCoCreateRuntimeLabel(characterId: string): { partnerName: string; userName: string } {
  const runtime = resolveRuntime(characterId);
  return { partnerName: runtime.character.name, userName: runtime.userName };
}

// ─────────────────────────────────────────────────────────────────────────────
// Chapter auto-archive (bypasses preset) — triggered when chapter loses focus
// ─────────────────────────────────────────────────────────────────────────────

export type CoCreateChapterAutoArchiveResult = {
  summary: string;
  archiveNote: string;
  model: string;
};

export async function generateCoCreateChapterAutoArchive(
  session: CoCreateSession,
  chapter: CoCreateChapter,
): Promise<CoCreateChapterAutoArchiveResult | null> {
  const body = chapter.content?.trim();
  if (!body) return null;

  const runtime = resolveRuntime(session.partnerCharacterId);

  const systemPrompt = [
    "你是一位創作搭檔，需要為一本正在協作的小說生成「章節摘要」和「路人短評」。",
    "一律用台灣繁體中文書寫。",
    "章節摘要：客觀概括本章關鍵事件、人物狀態變化、情緒/動機、鋪墊和伏筆。第三人稱敘述，不超過正文的長度，最多 400 字。只寫正文寫到的，禁止推測，也禁止交代正文沒寫什麼。",
    "路人短評：用一個隨機視角（可以是閱讀這本書的讀者、咖啡店裡的看客、虛構的網友評論員等任意路人身份）對本章吐槽/點評，2-4 句。允許荒誕、犀利、調侃、片段式，但要扣緊本章具體情節，只談劇情，禁止籠統讚美或冒犯作者。",
    "",
    "嚴格按下面格式輸出，不要任何額外解釋：",
    "<chapter_summary>",
    "（章節摘要正文）",
    "</chapter_summary>",
    "<archive_note>",
    "（路人短評正文）",
    "</archive_note>",
  ].join("\n");

  const projectInfo = [
    `【專案】《${session.title || "未命名作品"}》`,
    session.subtitle ? `【副題】${session.subtitle}` : "",
    `【章節】第 ${chapter.num} 章 · ${chapter.title} / ${chapter.titleEn}`,
  ].filter(Boolean).join("\n");

  const userPrompt = [
    projectInfo,
    "",
    "【正文】",
    body,
  ].join("\n");

  const result = await simpleLLMCall(
    runtime.apiConfig,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: toneAfter(userPrompt) },
    ],
    { temperature: 0.6, max_tokens: 1800 },
  );

  if (!result.content) {
    throw new ChatEngineError(result.error || "章節自動歸檔失敗：模型返回空內容。");
  }

  const raw = unwrapModelFence(result.content);
  // 摘要收好、短評才斷的照收；摘要本身斷掉的不存
  const cutMessage = "這一章的摘要沒收完整，先不存；這一章再改過就會重寫一次。";
  if (result.wasTruncated && !/<\/chapter_summary>/i.test(raw)) throw new CoCreateCutError(cutMessage);
  // 有標籤卻拿不到摘要（空的、沒收尾、只有短評）：不拿別的字頂替
  const tagged = /<(?:chapter_summary|archive_note)/i.test(raw);
  const summary = cleanText(extractXmlTag(raw, "chapter_summary"), 1500)
    || (tagged ? "" : cleanText(stripArchiveXml(raw), 1500));
  if (!summary && tagged) throw new CoCreateCutError(cutMessage);
  // 短評寫到一半就斷：有寫到的留著
  const archiveNote = cleanText(extractXmlTag(raw, "archive_note") || (raw.match(/<archive_note>([^<]+)/i)?.[1] ?? ""), 700);

  if (!summary) {
    throw new ChatEngineError("章節自動歸檔失敗：沒有解析到章節摘要。");
  }

  return {
    summary,
    archiveNote,
    model: runtime.apiConfig.defaultModel,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Session memory summary (bypasses preset) — uses memory-summary API binding
// ─────────────────────────────────────────────────────────────────────────────

/** 摘要寫到一半就停了：要跟使用者說，也不要馬上自動再送一次 */
export class CoCreateCutError extends ChatEngineError {}

export type CoCreateSessionMemoryResult = {
  memory: string;
  /** 這段只有討論，稿子沒有動 */
  discussOnly?: boolean;
  messageCount: number;
  model: string;
};

function formatSessionMessagesForMemory(messages: CoCreateMessage[], userName: string, partnerName: string): string {
  return messages.map((message, index) => {
    if (message.role === "system" || message.role === "tool") return null;
    if (message.promptHidden) return null;
    // 署當時寫的人：之後換了搭檔或改了名字，舊的話不算到新的頭上
    const stored = message.authorName?.trim();
    const who = message.role === "user"
      ? (stored && stored !== "使用者" ? stored : userName)
      : message.role === "assistant" ? stored || partnerName : stored || "系統";
    const body = message.content?.trim();
    if (!body) return null;
    return `${index + 1}. [${who}] ${body}`;
  }).filter((line): line is string => Boolean(line)).join("\n\n");
}

export async function generateCoCreateSessionMemory(
  session: CoCreateSession,
  options?: { sinceTimestamp?: string },
): Promise<CoCreateSessionMemoryResult | null> {
  const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
  if (!apiConfig) {
    throw new ChatEngineError(NO_API_MESSAGE);
  }

  const since = options?.sinceTimestamp;
  const candidateMessages = shownCoCreateMessages(session).filter((message) => (
    message.role !== "system"
    && message.role !== "tool"
    && !message.promptHidden
    && message.content.trim()
    && (!since || message.createdAt > since)
  ));
  if (candidateMessages.length < 2) return null;

  const runtime = resolveRuntime(session.partnerCharacterId);
  const partnerName = runtime.character.name;
  const userName = runtime.userName;

  const formatted = formatSessionMessagesForMemory(candidateMessages, userName, partnerName);
  if (!formatted) return null;

  const systemPrompt = [
    `你是創作專案的記憶助理。請把下面這段共創對話總結成一條簡短的「記憶條目」，寫給後續和${userName}一起創作的${partnerName}看。`,
    "要點：",
    "- 提取這段對話浮現出的關鍵想法、判斷、風格傾向、伏筆決定、待辦、情緒基調。",
    "- 不要複述每一句；要做沉澱。",
    "- 100-300 字，一律用台灣繁體中文。",
    "- 直接輸出純文本，不要 XML / JSON / 標題 / 解釋。",
  ].join("\n");

  const userPrompt = [
    `【專案】《${session.title || "未命名作品"}》`,
    `【對話片段】（${candidateMessages.length} 條）`,
    "",
    formatted,
  ].join("\n");

  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    { temperature: 0.3, max_tokens: 800 },
  );

  if (!result.content) {
    throw new ChatEngineError(result.error || "對話記憶總結失敗：模型返回空內容。");
  }
  if (result.wasTruncated) throw new ChatEngineError("對話記憶沒收完整，這次沒有存，對話還在，可以再總結一次。");

  const memory = cleanText(unwrapModelFence(result.content), 1200);
  if (!memory) throw new ChatEngineError("對話記憶總結失敗：模型返回空內容。");

  // 稿紙上寫的、或這段期間改過章節正文的，都算有動到稿子
  const wrote = candidateMessages.some((message) => message.mode !== "discuss")
    || (session.revisions ?? []).some((revision) => Boolean(revision.afterContent?.trim()) && (!since || revision.createdAt > since));

  return {
    memory,
    discussOnly: !wrote,
    messageCount: candidateMessages.length,
    model: apiConfig.defaultModel,
  };
}
