import { STORY_TAGS } from "./prompt-tags";
import { isStoryFailureNotice } from "./story-failure";
import { llmCutReason, type LlmCut } from "./llm-cut";
import { nextPaint } from "./next-paint";
import { loadCharacters } from "./character-storage";
import {
  loadBindingConfig,
  loadApiConfigs,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { assemblePromptPayload, latestOwnWords, type LLMMessage } from "./llm-prompt-assembler";
import { restedBlock } from "./rested-topics";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { embedContextQuery, retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { forSharedScene } from "./memory-private-scale";
import { OTHER_MEMORY_MAX_CHARACTERS, OTHER_PROMISE_BUDGET, formatCoreMemories, formatLongTermMemories, formatOtherCharacterMemories, otherMemoryConfig } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { buildGroupMemberSchedule, sceneCurrentSchedule } from "./group-schedule";
import { describeScheduleNow } from "./schedule-now";
import { withRecentTogether } from "./schedule-together";
import { scheduleTimeZoneOf } from "./char-routine";
import { parseStoryResponse } from "./story-parser";
import { STORY_PARSER_VERSION } from "./story-parser";
import { buildRewriteNote } from "./rewrite-note";
import { STORY_TAIL_TAGS, stripStorySummary, dropStoryDraft } from "./story-tail";
import { loadStoryMessages, loadStorySessions, replaceStoryMessages, resolveActiveStorySchemes,
  effectiveStorySettings, upgradeStoryProsePrompt, upgradeStoryTailPrompt, type StoryCharacterSettings, type StoryMessage } from "./story-storage";
import { hydrateChatStorage, type ChatMessage } from "./chat-storage";
import { isPhoneTranscript, storyHistoryForSend } from "./story-phone-transcript";
import { MacroEngine } from "./macro-engine";
import { mergeTurnProse } from "./house-prose";
import { bansThoughts } from "./style-texts";
import { tidyStoryMessages } from "./prompt-once";
import { tidyWording } from "./prompt-wording";
import { buildStoryTurnReminder } from "./chat-offline-bridge";
import { estimateTokens } from "./token-counter";
import { STORY_HABIT_LINE } from "./story-meet";
import { storyWorldNote } from "./real-world/relationship";
import { lastAsides, currentSummary, foldDroppedTurns, keptWords, storyTurnNotes } from "./story-continuity";
import { buildStoryFilePrompt, extractStoryExtras, type StoryExtras, type StoryFileEdit, type StoryFileItem } from "./story-file";
import { buildStoryWorldPrompt, extractStoryWorld, type StoryWorldEdit, type StoryWorldItem, type StoryWorldOp } from "./story-world";
import type { StoryScriptState } from "./story-scripts";
import { resolveContextHistoryLimit, resolveContextRangeMode } from "./context-range";
import { fillCardNames } from "./user-macro";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

const DEFAULT_STORY_FOLD_TAGS = "think,thinking,summary,story_status,story_theater";
const DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS = "think,thinking,story_theater";
const STORY_VOICE_INNER_LINE = "- *心聲*：包裹角色沒有說出口的內心想法。";
const STORY_VOICE_FORMAT_PROMPT = `# 劇情正文格式
正文語義格式：
- 「對白」：僅包裹角色真正說出口的人聲；每次說話分別包裹，不要在括號內重複角色名。
${STORY_VOICE_INNER_LINE}
- 【場景】：單獨一行，用於地點、時間或場景過場。
- ~強調~：很少用，真的要加重的短語才標，禁止每段都標。
- 物品、動作、環境發出的聲音直接寫在敘述裡，禁止用任何引號包起來。
- 對白標點唯一格式：無論使用者或歷史訊息裡的對話使用什麼標點形式（“”、""、『』、''等），你輸出的角色對白一律使用「」，不要模仿使用者的標點。
旁白、動作以及使用者的話不得寫進「」；不要解釋這些格式，也不要輸出額外的語音清單。`;

/** 正文語義格式：選「小說・動作」、或文風寫明「不用 *心聲*」時不列 *心聲*（否則互相矛盾）。 */
export function storyVoiceFormatPrompt(allowInner: boolean): string {
  return allowInner ? STORY_VOICE_FORMAT_PROMPT : STORY_VOICE_FORMAT_PROMPT.replace(`${STORY_VOICE_INNER_LINE}\n`, "");
}

/** 世界書與想起記憶要看到的劇情原文：最近幾則（含她剛寫的這一則）。 */
const STORY_SCAN_MESSAGES = 6;
/** 狀態列：只有最新一則的是「現在」，更早的每一輪都是過時的時間、地點、狀態。 */
const STORY_STATUS_TAG_RX = /<story_status>[\s\S]*?<\/story_status>/gi;

/** 舊的狀態列只留最新一則（較早的時間地點已經過時，留著會跟現在打架）。 */
export function keepLatestStoryStatus<T extends { role: string; content: string }>(messages: T[]): T[] {
  const has = (message: T) => message.role === "assistant" && /<story_status>[\s\S]*?<\/story_status>/i.test(message.content);
  let latest = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (has(messages[i])) { latest = i; break; }
  }
  if (latest < 0) return messages;
  return messages.map((message, i) => (i === latest || !has(message))
    ? message
    : { ...message, content: message.content.replace(STORY_STATUS_TAG_RX, "").replace(/\n{3,}/g, "\n\n").trim() });
}

/** 獨立劇情不走短期記憶，也要照短期預算從最舊的截；最新一則一定留下。 */
export function trimStoryHistoryToBudget<T extends { content: string }>(messages: T[], budget: number): T[] {
  if (!(budget > 0) || messages.length <= 1) return messages;
  let total = 0;
  let start = messages.length;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    total += estimateTokens(messages[i].content);
    if (total > budget && i < messages.length - 1) break;
    start = i;
  }
  return messages.slice(start);
}

export type StoryGenerationOptions = {
  sessionFoldTags?: string;
  sessionContextExcludedTags?: string;
  settings?: StoryCharacterSettings;
  floatingChatContext?: string;
  /** 多人劇情角色列表；第一個角色仍作為 API、預設和語音繫結的主角色。 */
  participantIds?: string[];
  storyMemory?: {
    independent?: boolean;
    inheritRecentMemory?: boolean;
    startedAt?: string;
  };
  /** 這條劇情選的劇本，和故事檔案裡使用者自己改過的 */
  script?: StoryScriptState;
  fileEdits?: StoryFileEdit[];
  /** 這一局有在記世界狀態才給；沒給就跟以前完全一樣 */
  world?: { edits?: StoryWorldEdit[] };
  /** 重試時她寫了哪裡不對：只用這一次 */
  rewrite?: { reason: string; rejected: string };
  signal?: AbortSignal;
};

/** 這一局所有欄位的順序，整包只講這一次，放在各欄位都介紹完之後。狀態列、小劇場的方案自己寫了別的位置，就照方案的，這裡不排它 */
export function storyFieldOrder(tails: readonly string[], { ending = false, world = false }: { ending?: boolean; world?: boolean } = {}): string {
  const on = tails.map((prompt, i) => ({ prompt, tag: STORY_TAIL_TAGS[i] })).filter(({ prompt }) => prompt);
  const fits = on.every(({ prompt, tag }) => prompt.startsWith(`在 </content> 之後、<summary> 之前輸出 <${tag}>`));
  const order = ["<content>", ...(fits ? on.map(({ tag }) => `<${tag}>`) : []), "<summary>", "<his_side>（有不在場的時間才寫）", ...(ending ? ["<story_ending>（寫結局才寫）"] : []), "<story_file>", ...(world ? ["<story_world>"] : [])];
  return `# 欄位順序\n這一局照這個順序寫完：${order.join(" → ")}。沒註明的每個都要寫，禁止寫到 </summary> 就停。${fits ? "除了 <story_slip>，" : ""}其他欄位都禁止放進 <content> 裡。`;
}
const storyTails = (settings: StoryCharacterSettings): string[] => {
  const { status, theater } = resolveActiveStorySchemes(settings);
  return [status, theater].map(scheme => upgradeStoryTailPrompt(scheme?.prompt?.trim() || ""));
};

/** 沒進設定頁按過儲存的，也照畫面顯示的預設送 */
export function buildStorySettingsPrompt(value: StoryCharacterSettings | undefined): string {
  const settings = effectiveStorySettings(value);
  // 怎麼稱呼使用者（第二／第三人稱、名字）和字數，由貼在最後的「這一輪的寫法」講一次，這裡不重複
  // 方案定義統一存於公用倉庫，角色設定只帶“啟用哪一個”的 id
  const { proseStyle } = resolveActiveStorySchemes(settings);
  const tails = storyTails(settings);
  const lines = [
    // 新建方案 prompt 留空時不注入（避免出現“文風方案【xxx】：”這樣的空行）
    proseStyle?.prompt?.trim() ? `正文文風方案【${proseStyle.name}】（僅約束寫作風格，不是尾部輸出格式）：${upgradeStoryProsePrompt(proseStyle.prompt.trim())}` : (settings.proseStyle ? `文風：${settings.proseStyle}。` : ""),
    proseStyle?.prompt?.trim() ? "" : (settings.proseStylePrompt?.trim() || ""),
    settings.extraPrompt?.trim() || "",
    ...(settings.customPromptEntries || []).filter((item) => item.enabled && item.content.trim()).map((item) => `專屬條目【${item.name || "未命名"}】：${item.content.trim()}`),
    ...tails,
  ].filter(Boolean);
  return lines.length ? ["# 當前劇情 APP 專屬生成設定", ...lines].join("\n") : "";
}

/** 劇情設定的字數，收斂到 50–10000：使用者存 0/負數按 50 生效，超過 10000 按 10000 生效 */
function storyLength(value: StoryCharacterSettings | undefined): { minChars: number; maxChars: number } {
  const settings = effectiveStorySettings(value);
  const minChars = Math.max(50, Math.min(10000, settings.minChars ?? 800));
  return { minChars, maxChars: Math.max(minChars, Math.min(10000, settings.maxChars ?? 1500)) };
}

export type StoryGenerationResult = StoryExtras & {
  worldOps?: StoryWorldOp[];
  rawText: string;
  renderedText: string;
  storySummary: string;
  regexSignature: string;
  parserVersion: number;
  promptMessages: LLMMessage[];
  model: string;
  presetName: string;
  /** 模型寫到一半停了（長度上限、安全過濾…）；正常寫完沒有 */
  cut?: LlmCut;
};

export type StoryPreviewResult = {
  messages: LLMMessage[];
  characterName: string;
  model: string;
  presetName: string;
};

function escapeTagName(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripContextExcludedTags(text: string, excludedTags?: string): string {
  const tags = Array.from(new Set((excludedTags ?? DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS).split(",").map(t => t.trim()).filter(Boolean)));
  if (tags.length === 0) return text;

  const tagAlternation = tags.map(escapeTagName).join("|");
  // 開頭標籤帶屬性的也算；寫到一半沒收尾的，拿掉到下一個欄位為止
  const rx = new RegExp(`<(${tagAlternation})(?=[\\s>/])[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, "gi");
  const open = new RegExp(`<(?:${tagAlternation})(?=[\\s>/])[^>]*>[\\s\\S]*?(?=<(?:content|summary|story_status|story_theater|his_side|story_file|story_ending|story_world)\\b|</content>|$)`, "gi");
  return text.replace(rx, "").replace(open, "").replace(/\n{3,}/g, "\n\n").trim();
}

function toHistoryMessage(message: StoryMessage, contextExcludedTags?: string, summaryTag?: string): ChatMessage {
  // 她改過正文、摘要還是舊版的事：那段摘要不跟著送，不然新舊兩種說法一起進去
  const current = message.summaryStale ? stripStorySummary(message.rawContent, summaryTag) : message.rawContent;
  // 跟畫面同一個判斷：<content> 前面的草稿不送進下一輪
  const raw = message.role === "assistant" ? dropStoryDraft(current) : current;
  return {
    id: message.id,
    sessionId: message.sessionId,
    role: message.role,
    content: stripContextExcludedTags(raw, contextExcludedTags),
    status: "sent",
    createdAt: message.createdAt,
  };
}

function resolveStoryConfigs(characterId: string): {
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
  regexSignature: string;
  summaryTag: string;
} {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, characterId, "story");
  if (!activeSlot.apiConfigId) {
    throw new ChatEngineError(NO_API_MESSAGE);
  }

  const apiConfig = loadApiConfigs().find((config) => config.id === activeSlot.apiConfigId);
  if (!apiConfig) {
    throw new ChatEngineError(BOUND_API_GONE_MESSAGE);
  }

  const presets = loadPresets();
  let preset = activeSlot.presetId ? presets.find((item) => item.id === activeSlot.presetId) || null : null;
  if (!preset) {
    preset = presets.find((item) => item.builtIn) ?? null;
  }

  const allRegexes = loadRegexes();
  const charBinding = bindings.characterBindings.find((item) => item.characterId === characterId);
  const storyOverrideRegexIds = charBinding?.appOverrides.story?.regexIds;
  const regexIds = storyOverrideRegexIds && storyOverrideRegexIds.length > 0
    ? storyOverrideRegexIds
    : activeSlot.regexIds || [];
  const regexes = regexIds
    .map((id) => allRegexes.find((regex) => regex.id === id))
    .filter(Boolean) as RegexConfig[];

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (activeSlot.worldBookIds || [])
    .map((id) => allWorldBooks.find((worldBook) => worldBook.id === id))
    .filter(Boolean) as WorldBookConfig[];
  const summaryTag = preset?.story_summary_tag?.trim() || "summary";

  return {
    apiConfig,
    preset,
    regexes,
    worldBooks,
    regexSignature: [...regexes.map((regex) => `${regex.id}:${regex.updatedAt}`), `summary:${summaryTag}`].join("|"),
    summaryTag,
  };
}

export function getStoryRenderSignature(characterId: string): { regexSignature: string; parserVersion: number; regexes: RegexConfig[] } {
  const { regexSignature, regexes } = resolveStoryConfigs(characterId);
  return {
    regexSignature,
    parserVersion: STORY_PARSER_VERSION,
    regexes,
  };
}

export async function generateStoryCompletion(
  characterId: string,
  history: StoryMessage[],
  options?: StoryGenerationOptions,
): Promise<StoryGenerationResult> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const { apiConfig, preset, regexes, worldBooks, regexSignature, summaryTag } = resolveStoryConfigs(characterId);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;
  const effectiveContextExcludedTags = options?.sessionContextExcludedTags?.trim() || DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS;
  const file: StoryFileContext = { script: options?.script, edits: options?.fileEdits, shown: [], canEnd: false, ...(options?.world ? { world: { edits: options.world.edits, shown: [] } } : {}) };
  const llmMessages = await buildStoryPromptMessages(
    characterId,
    history,
    preset,
    regexes,
    worldBooks,
    effectiveContextExcludedTags,
    options?.settings,
    options?.floatingChatContext,
    options?.participantIds,
    options?.storyMemory,
    file,
  );

  const userIdentity = resolveUserIdentity(characterId, "story");
  const macroEngine = new MacroEngine(character.name, userIdentity?.name ?? "使用者");
  const rewriteNote = options?.rewrite && buildRewriteNote({ ...options.rewrite, user: userIdentity?.name ?? "使用者", kind: "prose" });
  if (rewriteNote) llmMessages.push({ role: "system", content: rewriteNote });

  let finishReason: string | undefined;
  const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, {
    characterName: character.name,
  }, { skipOutputRegex: true, includeReasoning: true, appId: "story", appTags: STORY_TAGS, signal: options?.signal, onFinishReason: reason => { finishReason = reason; } });
  const newId = (mark: string) => () => `${mark}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  // 世界狀態寫在最後面，先拿走；再拆故事檔案、他那邊、結局。沒寫或寫壞就是沒有，正文照常
  const world = file.world ? extractStoryWorld(rawOutput, { shown: file.world.shown, newId: newId("w"), finished: !llmCutReason(finishReason) }) : { text: rawOutput };
  const { text: storyText, ...extras } = extractStoryExtras(world.text, { ...file, newId: newId("f") });
  // 正文已經寫完、只斷在後面的欄位：不算沒寫完
  const stopped = llmCutReason(finishReason);
  const reachedWorld = file.world && /<story_world\b/i.test(rawOutput.slice(Math.max(0, rawOutput.toLowerCase().lastIndexOf("</think"))));
  const cut = stopped === "length" && reachedWorld ? undefined : stopped === "length" && /<\/content>/i.test(storyText) && /<(?:his_side|story_file|story_ending)\b/i.test(rawOutput.slice(rawOutput.toLowerCase().lastIndexOf("</content>"))) ? undefined : stopped;
  // 整份回覆只剩欄位時不當成正文寫好了，照原文留著讓她看得到
  const parsed = parseStoryResponse(storyText || rawOutput, regexes, {
    summaryTag,
    foldTags: effectiveFoldTags,
    macroEngine,
    activeTags: STORY_TAGS,
  });
  return {
    rawText: parsed.rawText,
    renderedText: parsed.renderedText,
    storySummary: parsed.summaryText,
    regexSignature,
    parserVersion: STORY_PARSER_VERSION,
    promptMessages: llmMessages,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "內建預設",
    ...(cut ? { cut } : {}),
    ...extras,
    ...(world.worldOps ? { worldOps: world.worldOps } : {}),
  };
}

/** 這一輪送出去的故事檔案：回覆裡的編號要對回同一份 */
type StoryFileContext = { script?: StoryScriptState; edits?: StoryFileEdit[]; shown: StoryFileItem[]; canEnd: boolean; world?: { edits?: StoryWorldEdit[]; shown: StoryWorldItem[] } };

async function buildStoryPromptMessages(
  characterId: string,
  storedHistory: StoryMessage[],
  preset: PresetConfig | null,
  regexes: RegexConfig[],
  worldBooks: WorldBookConfig[],
  contextExcludedTags: string = DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS,
  settings?: StoryCharacterSettings,
  floatingChatContext?: string,
  participantIds?: string[],
  storyMemory?: StoryGenerationOptions["storyMemory"],
  file: StoryFileContext = { shown: [], canEnd: false },
  /** 提示詞檢視用不連線的那份 */ recall = retrieveMemoriesForPrompt,
): Promise<LLMMessage[]> {
  await nextPaint(); // 先讓「生成中」畫出來
  // 小手機接回來的那幾段要對照聊天室現在的樣子；下面每個送出前文的地方都用這一份
  // 自己關掉的才整段不送；沒碰過開關的照舊接得上（在小手機約好的事，劇情要知道）
  const phoneInContext = settings?.floatingPhoneInContext !== false;
  if (phoneInContext && storedHistory.some(isPhoneTranscript)) await hydrateChatStorage();
  const history = storyHistoryForSend(storedHistory, { phoneInContext, characterIds: participantIds?.length ? participantIds : [characterId] });
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const userIdentity = resolveUserIdentity(characterId, "story");
  // 「生成失敗」那幾行是畫面上的提示，不是故事
  const told = keepLatestStoryStatus(history.filter((message) => !isStoryFailureNotice(message)).map((message) => toHistoryMessage(message, contextExcludedTags, preset?.story_summary_tag)));
  const memConfig = loadMemoryConfig();
  const independent = Boolean(storyMemory?.independent);
  // 獨立分線不走短期記憶那一套，她自訂的「最近幾則」在這裡照樣算
  const historyMessages = independent && resolveContextRangeMode(memConfig) === "manual" ? told.slice(-resolveContextHistoryLimit(memConfig)) : told;
  const context = independent
    ? {
      recentBlocks: [],
      // 獨立劇情也照短期預算截，不然長分線整段照送會超過模型上限
      truncatedHistory: trimStoryHistoryToBudget(historyMessages, memConfig.shortTermTokenBudget),
      // 跟指定掃描幾則的條目一樣，每則前面帶是誰說的，用名字當關鍵字的才讀得到
      wbActivationContext: historyMessages.slice(-10).map((message) => {
        const who = message.role === "user" ? userIdentity?.name?.trim() : message.role === "assistant" ? character.name : "";
        return who ? `${who}: ${message.content}` : message.content;
      }).join("\n"),
      unifiedRecentItems: [],
    }
    : prepareShortTermContext(characterId, "story", {
      userName: userIdentity?.name ?? "使用者",
      history: historyMessages,
      afterTimestamp: storyMemory?.inheritRecentMemory === false ? storyMemory.startedAt : undefined,
    });
  // 超過短期範圍、整段送不到的前文：換成那幾段自己的劇情摘要（總量照她設的上限；自訂「最近幾則」時照她的，不補）
  const summaries = new Map(history.map((message) => [message.id, message.role === "assistant" ? currentSummary(message) : undefined]));
  const folded = resolveContextRangeMode(memConfig) === "manual" ? null : foldDroppedTurns({
    history: historyMessages,
    kept: context.truncatedHistory,
    items: context.unifiedRecentItems,
    budget: memConfig.shortTermTokenBudget,
    summaryOf: (message) => summaries.get(message.id),
    quoteOf: (message) => keptWords(message, userIdentity?.name ?? "使用者"),
    title: "【這個劇情更早發生過的事（摘要，舊到新）】",
  });
  const truncatedHistory = folded?.kept ?? context.truncatedHistory;
  const unifiedRecentItems = folded?.items ?? context.unifiedRecentItems;
  const recentBlocks = folded?.block && !unifiedRecentItems.length ? [...context.recentBlocks, { tag: "recent_events", content: folded.block }] : context.recentBlocks;
  // 短期時間線裡劇情只有每輪摘要、沒有她寫的話；世界書關鍵字與想起記憶要看到這段劇情最近幾則（含她剛寫的）
  const storyScan = historyMessages.slice(-STORY_SCAN_MESSAGES).map((message) => message.content).join("\n");
  const wbActivationContext = independent
    ? context.wbActivationContext
    : [context.wbActivationContext, storyScan].filter(Boolean).join("\n");

  let memories: Awaited<ReturnType<typeof retrieveMemoriesForPrompt>> | null = null;
  let coreMemories: Awaited<ReturnType<typeof retrieveCoreMemoriesForPrompt>> | null = null;
  // 多人劇情：其他在場角色也各自想起自己的事（條數照記憶設定、最多 15；預算合計不超過主角色，平分）
  // 角色只查一次；其他在場角色最多 4 位
  const characterById = new Map(loadCharacters().map((item) => [item.id, item]));
  const participantCharacters = Array.from(new Set(participantIds || []))
    .map((id) => characterById.get(id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const others = participantCharacters.filter((item) => item.id !== characterId).slice(0, OTHER_MEMORY_MAX_CHARACTERS);
  let otherMemories: Array<{ name: string; memories: Awaited<ReturnType<typeof retrieveMemoriesForPrompt>>; timeZone?: string; promises?: Awaited<ReturnType<typeof retrieveCoreMemoriesForPrompt>> }> = [];
  if (!independent) {
    const otherConfig = otherMemoryConfig(memConfig, others.length);
    // 大家查的是同一段原文：查詢向量算一次共用
    const sharedQueryEmbedding = others.length ? recall === retrieveMemoriesForPrompt ? await embedContextQuery(wbActivationContext, memConfig) : null : undefined;
    const [main, core, ...rest] = await Promise.all([
      // 主角照最近幾段各自查（她常只說「繼續」，只看她那句會查不到）；其他角色共用同一個查詢向量
      recall(characterId, wbActivationContext, memConfig, historyMessages.length ? { events: historyMessages.slice(-6).map((message) => message.content) } : { sharedQueryEmbedding }).catch(() => null),
      retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
      ...others.map((other) => recall(other.id, wbActivationContext, otherConfig, { sharedQueryEmbedding }).catch(() => [])),
    ]);
    // 其他人自己的便利貼和約定也要帶：排第二的角色不能忘記他明天要做的事（只讀本機）
    const promises = await Promise.all(others.map((other) => retrieveCoreMemoriesForPrompt(other.id, { ...memConfig, coreMemoryTokenBudget: Math.min(memConfig.coreMemoryTokenBudget, OTHER_PROMISE_BUDGET) }, undefined, true).catch(() => [])));
    // 有其他角色在場：跟群聊同一套，私下親密的不帶
    const shared = (list: NonNullable<typeof memories>) => others.length ? forSharedScene(list) : list;
    memories = main && shared(main);
    coreMemories = core && shared(core);
    otherMemories = others.map((other, i) => ({ name: other.name, memories: shared(rest[i] ?? []), timeZone: other.timeZone, promises: shared(promises[i]) }));
  }

  const now = new Date();

  // 選了「小說・動作」（或她自己的文風也寫了那句）就不寫念頭；文風自己寫明不用 *心聲* 的照舊只是不列心聲
  const prosePrompt = upgradeStoryProsePrompt(resolveActiveStorySchemes(effectiveStorySettings(settings)).proseStyle?.prompt ?? "");
  const noThoughts = bansThoughts(prosePrompt), allowInner = !noThoughts && !/不用\s*\*心聲\*/.test(prosePrompt);
  // 獨立劇情和照劇本演的有自己的前提：平常隔著手機那套世界觀補充不帶，兩人的關係以劇本寫的為先
  const ownPremise = independent || Boolean(file.script);
  const messages = assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    noThoughts,
    storyMeet: "story",
    skipWorldNote: ownPremise,
    character,
    history: truncatedHistory,
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "story",
    // 獨立分線只用局內的事：這週行程和現在在做什麼都不帶
    scheduleSummary: independent ? "" : withRecentTogether(characterId, buildGroupMemberSchedule(characterId, now, { scene: true }), now),
    // 跟私聊、群聊同一句：空檔時也寫剛結束什麼、人在哪、接下來什麼，不只寫「無」
    currentSchedule: independent ? "不帶入，照這條分線裡寫的" : sceneCurrentSchedule(characterId, now, describeScheduleNow(characterId, now, scheduleTimeZoneOf(characterId)), historyMessages.some((message) => message.role === "assistant")),
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    // 多人同場時下面另外寫明是誰
    skipRestedTopics: participantCharacters.length > 1,
  });
  for (const message of messages) {
    if (typeof message.content !== "string" || message.role !== "system") continue;
    if (file.script) message.content = message.content.replace(/(你和[^\n]{1,60}的關係：[^\n]*)照這個關係互動。/g, "$1劇本寫了兩人關係的照劇本，沒寫到的照這個。");
    // 獨立劇情不帶記憶，說明也不提
    if (independent) message.content = message.content.replace("；<memoryCore>、<memoryLongTerm> 和 <shortTermMemory> 是你可以呼叫的記憶與近期事件。", "。");
  }
  const settingsPrompt = buildStorySettingsPrompt(settings);
  if (participantCharacters.length > 1) {
    // 其他在場角色的完整角色卡放在前文之前，不然只有主角色像他自己
    const cards = participantCharacters.filter((item) => item.id !== characterId).flatMap((item) => {
      const text = [item.persona, item.personality].map((part) => part?.trim()).filter(Boolean).join("\n\n");
      return text ? [{ role: "system" as const, content: `# ${item.name}的角色卡\n以下只寫${item.name}：裡面的「你」指${item.name}，性格、稱呼、習慣、說話方式和禁止事項只用在${item.name}身上，禁止寫到別人身上。\n${fillCardNames(text, item.name, userIdentity?.name)}` }] : [];
    });
    const beforeHistory = messages.findIndex((message) => message.role !== "system");
    messages.splice(beforeHistory < 0 ? messages.length : beforeHistory, 0, ...cards);
    const roster = participantCharacters.map((item, index) => {
      // 主角色的完整角色卡已在開頭，這裡不再整份重貼一次（只給簡介或性格）
      const profile = item.id === characterId
        ? (item.briefPersona?.trim() || item.personality?.trim() || "角色卡見上方")
        : (item.briefPersona?.trim() || "角色卡見上方");
      return `${index + 1}. ${item.name}${profile ? `：${fillCardNames(profile, item.name, userIdentity?.name)}` : ""}`;
    }).join("\n");
    messages.push({
      role: "system",
      content: `# 多人見面劇情\n當前場景共有以下角色：\n${roster}\n請讓每個角色保持各自人設、稱呼和行動邏輯，按場景自然分配對白與反應；不要把多人合併成同一個說話者，也不要代替使用者決定行動。`,
    });
    // 主角色那份組裝時已經帶了；其他在場的各寫各的
    const otherNotes = ownPremise ? [] : others.map((item) => storyWorldNote(item.id, item.name, userIdentity?.name?.trim() || "對方")).filter(Boolean);
    if (otherNotes.length) messages.push({ role: "system", content: `# 其他在場角色的世界觀補充\n${otherNotes.map((note) => `- ${note}`).join("\n")}` });
    const otherText = formatOtherCharacterMemories(otherMemories);
    if (otherText) messages.push({ role: "system", content: otherText });
    const rested = restedBlock(participantCharacters, userIdentity?.name ?? "使用者", latestOwnWords(historyMessages));
    if (rested) messages.push({ role: "system", content: rested });
  }
  if (independent) {
    messages.push({ role: "system", content: "# 獨立劇情\n本分線不參考角色既有短期、核心或長期記憶，只根據角色設定和本分線已經發生的內容繼續。" });
  }
  if (settingsPrompt) messages.push({ role: "system", content: settingsPrompt });
  if (settings?.floatingPhoneInContext && floatingChatContext?.trim()) {
    messages.push({ role: "system", content: `# 懸浮小手機最近線上聊天\n以下記錄用於銜接線上與線下劇情，不要逐字複述：\n${floatingChatContext.trim()}` });
  }
  messages.push({ role: "system", content: storyVoiceFormatPrompt(allowInner) });
  messages.push({ role: "system", content: STORY_HABIT_LINE });
  // 接續：前文用過的描述不再寫、從上一段的狀態接、只按繼續時由角色往前推進
  const names = { char: participantCharacters.length > 1 ? "在場的角色" : character.name, user: userIdentity?.name ?? "使用者" };
  const fileBlock = buildStoryFilePrompt({ turns: history, edits: file.edits, script: file.script, names });
  file.shown = fileBlock.shown;
  file.canEnd = fileBlock.canEnd;
  messages.push({ role: "system", content: fileBlock.text });
  if (file.world) {
    const worldBlock = buildStoryWorldPrompt({ turns: history, edits: file.world.edits, names });
    file.world.shown = worldBlock.shown;
    messages.push({ role: "system", content: worldBlock.text });
  }
  messages.push({ role: "system", content: storyFieldOrder(storyTails(effectiveStorySettings(settings)), { ending: file.canEnd, world: !!file.world }) });
  const continuity = storyTurnNotes({
    turns: truncatedHistory,
    userTexts: historyMessages.filter((message) => message.role === "user").map((message) => message.content),
    names,
    others: participantCharacters.map((item) => item.name),
    persona: participantCharacters.length > 1 ? "" : [character.persona, character.personality].filter(Boolean).join("\n"),
    who: participantCharacters.length > 1 ? "在場的人" : "兩人",
    yieldTo: "上面的文風方案或專屬條目有另外要求時，以那邊為準。",
    noThoughts,
    // 送出的前文拿掉了小劇場，從原文取；沒開小劇場就不送
    asides: /<story_theater/.test(settingsPrompt) ? lastAsides(history.filter((message) => message.role === "assistant").map((message) => message.rawContent)) : [],
  });
  if (continuity) messages.push({ role: "system", content: continuity });
  // 每輪貼在最後的寫法提醒：所有文風都套（第三人稱、稱呼、分段對白、配角、換詞、只寫發生過的）
  messages.push({
    role: "system",
    content: mergeTurnProse(buildStoryTurnReminder({
      charName: character.name,
      userName: userIdentity?.name ?? "使用者",
      userGender: userIdentity?.gender,
      perspective: effectiveStorySettings(settings).userPerspective,
      allowInner,
      multi: participantCharacters.length > 1,
      length: storyLength(settings),
    })),
  });
  tidyStoryMessages(messages, { char: character.name, user: names.user }, { multi: participantCharacters.length > 1 });
  tidyWording(messages, { char: character.name, user: names.user });
  return messages;
}

export async function previewStoryPromptPayload(
  characterId: string,
  history: StoryMessage[],
  options?: { sessionContextExcludedTags?: string },
): Promise<StoryPreviewResult> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }
  const { apiConfig, preset, regexes, worldBooks } = resolveStoryConfigs(characterId);
  // 預覽要跟真正送出的一樣：照這段劇情所屬分頁的設定（字數、文風、多人、獨立分線）組
  const sessionId = history.find((message) => message.sessionId)?.sessionId;
  const session = sessionId ? loadStorySessions().find((item) => item.id === sessionId) : undefined;
  const effectiveContextExcludedTags = options?.sessionContextExcludedTags?.trim() || session?.contextExcludedTags?.trim() || DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS;
  const llmMessages = await buildStoryPromptMessages(
    characterId,
    history,
    preset,
    regexes,
    worldBooks,
    effectiveContextExcludedTags,
    session?.settings,
    undefined,
    session?.participantIds || [characterId],
    session ? { independent: session.independentStory, inheritRecentMemory: session.inheritRecentMemory ?? true, startedAt: session.createdAt } : undefined,
    { script: session?.script, edits: session?.fileEdits, shown: [], canEnd: false, ...(session?.worldOn ? { world: { edits: session.worldEdits, shown: [] } } : {}) },
    recallForPreview,
  );
  return {
    messages: previewMessagesForApi(apiConfig, preset, llmMessages),
    characterName: character.name,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "內建預設",
  };
}

export function rebuildStorySessionRenderCache(characterId: string, sessionId: string, options?: { sessionFoldTags?: string }): StoryMessage[] {
  const { regexSignature, parserVersion } = getStoryRenderSignature(characterId);
  const { regexes, summaryTag } = resolveStoryConfigs(characterId);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;

  const character = loadCharacters().find((c) => c.id === characterId);
  const userIdentity = resolveUserIdentity(characterId, "story");
  const macroEngine = new MacroEngine(character?.name ?? "", userIdentity?.name ?? "使用者");

  const rebuilt = loadStoryMessages(sessionId).map((message) => {
    if (message.role !== "assistant") {
      return {
        ...message,
        renderedContent: message.renderedContent || message.rawContent,
        regexSignature,
        parserVersion,
      };
    }
    const parsed = parseStoryResponse(message.rawContent, regexes, {
      summaryTag,
      foldTags: effectiveFoldTags,
      macroEngine,
      activeTags: STORY_TAGS,
    });
    return {
      ...message,
      renderedContent: parsed.renderedText,
      storySummary: parsed.summaryText || message.storySummary,
      // 她把摘要也改了：新的這份作數
      ...(message.summaryStale && parsed.summaryText && parsed.summaryText !== message.storySummary ? { summaryStale: undefined } : {}),
      regexSignature,
      parserVersion,
    };
  });
  replaceStoryMessages(sessionId, rebuilt);
  return rebuilt;
}
