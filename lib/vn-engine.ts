import { loadCharacters } from "./character-storage";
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
import { closeVnMarkup, parseVnResponse } from "./vn-parser";
import type { VnMessage } from "./vn-storage";
import { createOrGetVnSession, formatBeatsForPrompt, loadVnConfig } from "./vn-storage";
import { DEFAULT_VN_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";

export const DEFAULT_VN_SUMMARY_PROMPT = "以下是{{char}}與{{user}}在漫卷模式中的一章對話。請用200字以內的中文總結這一章的關鍵劇情、關係變化和情感走向。";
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
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(
    characterId,
    "vn",
    { userName: userIdentity?.name ?? "使用者", history: historyMessages }
  );

  const chatBilingualInstruction = buildVnBilingualInstruction(
    loadVnConfig("bilingualTranslationEnabled") !== "0",
    loadVnConfig("bilingualTranslationPrompt"),
  );
  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(characterId, wbActivationContext, memConfig, // 敘事為主：最近幾段各自查（她常只說「繼續」，只看她那句會查不到）
    historyMessages.length ? { events: historyMessages.slice(-6).map(message => message.content) } : undefined).catch(() => null),
    retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
  ]);

  return assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    character,
    history: truncatedHistory,
    preset,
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
    vnScenes: getVnSceneNames(characterId),
    vnSprites: getVnSpriteNames(characterId),
    ...(() => {
      const sess = createOrGetVnSession(characterId);
      const ch = sess.chapters[sess.activeChapterIndex];
      if (!ch) return {};
      const { beatsList, currentBeat } = formatBeatsForPrompt(ch);
      return { vnBeats: beatsList, vnCurrentBeat: currentBeat };
    })(),
  });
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
  const customPrompt = memConfig.vnSummaryPrompt?.trim() || DEFAULT_VN_SUMMARY_PROMPT;
  const resolvedPrompt = customPrompt
    .replace(/\{\{char(?:Name)?\}\}/g, charName)
    .replace(/\{\{user(?:Name)?\}\}/g, userName);

  // Build conversation text
  const lines = messages.map((m) => {
    const role = m.role === "user" ? userName : m.role === "assistant" ? charName : "system";
    return `${role}: ${m.rawContent}`;
  });

  const prompt = [
    resolvedPrompt,
    "",
    lines.join("\n\n"),
  ].join("\n");

  const result = await simpleLLMCall(apiConfig, [{ role: "user", content: prompt }], {
    temperature: 0.3,
    max_tokens: 500,
  });

  if (result.error || !result.content) {
    throw new ChatEngineError(result.error || "章節總結生成失敗");
  }

  return result.content;
}
