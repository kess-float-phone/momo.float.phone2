import { lengthLimitRule } from "./length-limits";
import { loadCharacters } from "./character-storage";
import { foldDroppedTurns, storyProseOf, usedPhrasesNote } from "./story-continuity";
import { resolveContextRangeMode } from "./context-range";
import { nextPaint } from "./next-paint";
import {
  loadBindingConfig,
  loadApiConfigs,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
  resolveAuxiliaryApiConfig,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { characterWeekStart } from "./char-routine";
import { createBuiltinPreset } from "./builtin-preset";
import { unwrapModelFence } from "./model-wrap";
import { closeVnMarkup, parseVnResponse } from "./vn-parser";
import type { VnMessage } from "./vn-storage";
import { createOrGetVnSession, formatBeatsForPrompt, loadVnConfig } from "./vn-storage";
import { DEFAULT_VN_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";

export const DEFAULT_VN_SUMMARY_PROMPT = "以下是{{char}}與{{user}}在漫卷模式中的一章對話。請用200字以內的台灣繁體中文總結這一章的關鍵劇情、關係變化和情感走向。";
/** 設定頁存過沒改的舊出廠原文：當成沒自訂 */
const LEGACY_VN_SUMMARY_PROMPT = DEFAULT_VN_SUMMARY_PROMPT.replace("台灣繁體中文", "中文");
import { getVnSceneNames, getVnSpriteNames } from "./vn-asset-storage";
import type { ChatMessage } from "./chat-storage";
import type { VnFrame, VnOptions } from "./vn-types";
import { simpleLLMCall } from "./api-helpers";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

export type VnGenerationResult = {
  rawText: string;
  frames: VnFrame[];
  options: VnOptions | null;
  promptMessages: LLMMessage[];
  model: string;
  presetName: string;
};

function buildVnBilingualInstruction(enabled: boolean, customPrompt?: string): string {
  return resolveBilingualPrompt(enabled, customPrompt, DEFAULT_VN_BILINGUAL_PROMPT);
}

function toHistoryMessage(message: VnMessage): ChatMessage {
  return {
    id: message.id,
    sessionId: message.sessionId,
    role: message.role,
    content: message.rawContent,
    status: "sent",
    createdAt: message.createdAt,
  };
}

export function resolveVnConfigs(characterId: string): {
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
} {
  const character = loadCharacters().find((c) => c.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, characterId, "vn");
  if (!activeSlot.apiConfigId) {
    throw new ChatEngineError(
      NO_API_MESSAGE
    );
  }

  const apiConfig = loadApiConfigs().find((c) => c.id === activeSlot.apiConfigId);
  if (!apiConfig) {
    throw new ChatEngineError(BOUND_API_GONE_MESSAGE);
  }

  const presets = loadPresets();
  let preset = activeSlot.presetId
    ? presets.find((p) => p.id === activeSlot.presetId) || null
    : null;
  if (!preset) {
    preset = presets.find((p) => p.builtIn) ?? null;
  }

  const allRegexes = loadRegexes();
  const regexes = (activeSlot.regexIds || [])
    .map((id) => allRegexes.find((r) => r.id === id))
    .filter(Boolean) as RegexConfig[];

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (activeSlot.worldBookIds || [])
    .map((id) => allWorldBooks.find((wb) => wb.id === id))
    .filter(Boolean) as WorldBookConfig[];

  return { apiConfig, preset, regexes, worldBooks };
}

export async function generateVnCompletion(
  characterId: string,
  history: VnMessage[]
): Promise<VnGenerationResult> {
  const character = loadCharacters().find((c) => c.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const { apiConfig, preset, regexes, worldBooks } = resolveVnConfigs(characterId);
  const llmMessages = await buildVnPromptMessages(characterId, history, preset, regexes, worldBooks);

  const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, {
    characterName: character.name,
  }, {
    appId: "vn",
    appTags: ["vn"],
  });

  const parsed = parseVnResponse(closeVnMarkup(rawOutput));
  // 只有空標籤：存進去會多一段空白，不如當成沒寫出來
  if (!parsed.options && !parsed.frames.some(frame => frame.text.trim() || frame.bg || frame.sprite)) {
    throw new ChatEngineError("模型回了空白，再試一次；常發生就換模型");
  }
  return {
    rawText: parsed.rawText,
    frames: parsed.frames,
    options: parsed.options,
    promptMessages: llmMessages,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "內建預設",
  };
}

async function buildVnPromptMessages(
  characterId: string,
  history: VnMessage[],
  preset: PresetConfig | null,
  regexes: RegexConfig[],
  worldBooks: WorldBookConfig[]
): Promise<LLMMessage[]> {
  await nextPaint(); // 先讓「生成中」畫出來
  const character = loadCharacters().find((c) => c.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const userIdentity = resolveUserIdentity(characterId, "vn");
  const historyMessages = history.map(toHistoryMessage);
  const memConfig = loadMemoryConfig();
  const shortTerm = prepareShortTermContext(
    characterId,
    "vn",
    { userName: userIdentity?.name ?? "使用者", history: historyMessages }
  );
  const { recentBlocks, wbActivationContext } = shortTerm;
  // 跨章前文超過短期範圍、整段送不到的：已完結的章換成那一章的章節總結（總量照設定的上限；自訂「最近幾則」時照她的，不補）
  const chapters = createOrGetVnSession(characterId).chapters;
  const chapterOf = new Map(history.map(message => [message.id, message.chapterIndex]));
  const folded = resolveContextRangeMode(memConfig) === "manual" ? null : foldDroppedTurns({
    history: historyMessages,
    kept: shortTerm.truncatedHistory,
    items: shortTerm.unifiedRecentItems,
    budget: memConfig.shortTermTokenBudget,
    summaryOf: message => {
      const chapter = chapters[chapterOf.get(message.id) ?? -1];
      return chapter?.archived && chapter.summaryContent ? chapter.summaryContent.replace(/<[^>]+>/g, " ") : undefined;
    },
    lineMax: 600,
    title: "【前面幾章發生過的事（章節總結，舊到新）】",
  });
  const truncatedHistory = folded?.kept ?? shortTerm.truncatedHistory;
  const unifiedRecentItems = folded?.items ?? shortTerm.unifiedRecentItems;

  const chatBilingualInstruction = buildVnBilingualInstruction(
    loadVnConfig("bilingualTranslationEnabled") !== "0",
    loadVnConfig("bilingualTranslationPrompt"),
  );
  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(characterId, wbActivationContext, memConfig, // 敘事為主：最近幾段各自查（她常只說「繼續」，只看她那句會查不到）
    historyMessages.length ? { events: historyMessages.slice(-6).map(message => message.content) } : undefined).catch(() => null),
    retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
  ]);

  const vnSession = createOrGetVnSession(characterId);
  const activeChapter = vnSession.chapters[vnSession.activeChapterIndex];
  const beats = activeChapter ? formatBeatsForPrompt(activeChapter) : { beatsList: "", currentBeat: "" };
  const messages = assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    storyMeet: "vn",
    character,
    history: truncatedHistory,
    preset: beats.currentBeat ? preset : withoutEmptyBeats(preset),
    worldBooks,
    regexes,
    userIdentity,
    appId: "vn",
    scheduleSummary: buildCalendarScheduleMarker("character", characterId, characterWeekStart(characterId)),
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    chatBilingualInstruction,
    vnScenes: vnAssetList(getVnSceneNames(characterId), "場景", "bg"),
    vnSprites: vnAssetList(getVnSpriteNames(characterId), "立繪", "sprite"),
    vnBeats: beats.beatsList,
    vnCurrentBeat: beats.currentBeat,
  });
  // 旁白與臺詞寫過的描述不再寫；推進照劇情節拍與她選的選項，這裡不另外叫他推進
  const userName = userIdentity?.name ?? "使用者";
  const used = usedPhrasesNote({
    texts: truncatedHistory.filter(message => message.role === "assistant")
      .map(message => storyProseOf(message.content).replace(/^[^|｜\n]{1,24}[|｜]\s*/gm, "")).filter(Boolean).slice(-40),
    names: { char: character.name, user: userName },
    persona: [character.persona, character.personality].filter(Boolean).join("\n"),
    latest: [...truncatedHistory].reverse().find(message => message.role === "user")?.content,
  });
  if (used) messages.push({ role: "system", content: `${used}\n輸出格式、可用場景和立繪名照上面的規定，不受這份清單影響。` });
  const ownLength = lengthLimitRule("vn", "這一輪的旁白加臺詞（不含格式標籤）");
  if (ownLength) messages.push({ role: "system", content: ownLength });
  return messages;
}

export type VnPreviewResult = {
  messages: LLMMessage[];
  characterName: string;
  model: string;
  presetName: string;
};

export async function previewVnPromptPayload(
  characterId: string,
  history: VnMessage[]
): Promise<VnPreviewResult> {
  const character = loadCharacters().find((c) => c.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }
  const { apiConfig, preset, regexes, worldBooks } = resolveVnConfigs(characterId);
  const llmMessages = await buildVnPromptMessages(characterId, history, preset, regexes, worldBooks);
  return {
    messages: previewMessagesForApi(apiConfig, preset, llmMessages),
    characterName: character.name,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "內建預設",
  };
}

/** 總結只看旁白和對白：<scene> 這類標籤與沒選的選項拿掉，免得抄進摘要 */
function plainVnText(raw: string): string {
  return raw.replace(/<options>[\s\S]*?(?:<\/options>|$)/gi, "").replace(/<\/?(?:content|scene)\b[^>]*>/gi, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** 清單是空的：直接說不用寫，免得照「一定要從清單挑」自己編名字 */
function vnAssetList(names: string, label: string, attr: string): string {
  return names && names !== "暫無" ? names : `目前沒有${label}，${attr} 一律不要寫（下面要求寫明 ${attr} 的規則這次不適用）`;
}

/** 這一章沒有節拍：出廠的節拍段落整段不送（自己改過的照送） */
function withoutEmptyBeats(preset: PresetConfig | null): PresetConfig | null {
  const factory = createBuiltinPreset().prompts.find(prompt => prompt.identifier === "vn_story_beats")?.content;
  if (!preset?.prompts.some(prompt => prompt.identifier === "vn_story_beats" && prompt.content === factory)) return preset;
  return { ...preset, prompts: preset.prompts.filter(prompt => prompt.identifier !== "vn_story_beats") };
}

export async function summarizeVnChapter(
  characterId: string,
  messages: VnMessage[]
): Promise<string> {
  const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
  if (!apiConfig) {
    throw new ChatEngineError(NO_API_MESSAGE);
  }

  const character = loadCharacters().find((c) => c.id === characterId);
  const charName = character?.name ?? "角色";
  const userIdentity = resolveUserIdentity(characterId, "vn");
  const userName = userIdentity?.name ?? "使用者";
  const memConfig = loadMemoryConfig();
  const saved = memConfig.vnSummaryPrompt?.trim();
  const customPrompt = saved && saved !== LEGACY_VN_SUMMARY_PROMPT ? saved : DEFAULT_VN_SUMMARY_PROMPT;
  const resolvedPrompt = customPrompt
    .replace(/\{\{char(?:Name)?\}\}/g, charName)
    .replace(/\{\{user(?:Name)?\}\}/g, userName);

  // Build conversation text
  const lines = messages.map((m) => {
    const role = m.role === "user" ? userName : m.role === "assistant" ? charName : "system";
    return `${role}: ${plainVnText(m.rawContent)}`;
  });

  const prompt = [
    resolvedPrompt,
    "",
    lines.join("\n\n"),
  ].join("\n");

  const result = await simpleLLMCall(apiConfig, [{ role: "user", content: prompt }], {
    temperature: 0.3,
    // 思考型模型會先用掉一部分，500 常把總結結尾切掉
    max_tokens: 2000,
  });

  if (result.error || !result.content) {
    throw new ChatEngineError(result.error || "章節總結生成失敗");
  }
  if (result.wasTruncated) throw new ChatEngineError("總結沒收完整，這次沒有存，可以再按一次");

  // 存成記憶的只要文字：外層的 ``` 和 <content> 不要
  return unwrapModelFence(result.content).replace(/<\/?(?:content|scene|summary)\b[^>]*>/gi, "").trim();
}
