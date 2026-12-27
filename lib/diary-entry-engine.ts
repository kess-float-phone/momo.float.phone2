import { lengthLimitRule } from "./length-limits";
import { loadCharacters } from "./character-storage";
import { nextPaint } from "./next-paint";
import { recordAppRecall } from "./memory-usage-log";
import type { Character } from "./character-types";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { llmCutReason } from "./llm-cut";
import { resolveAiSelfModelName } from "./real-world/prompt";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { loadBindingConfig, loadApiConfigs, loadPresets, loadWorldBooks, loadRegexes, resolveBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { formatDiaryEntryContext, parseDiaryEntryContent, type ParsedDiaryEntry } from "./diary-entry-utils";
import type { DiaryEntry, DiaryEntryTrigger } from "./diary-entry-types";
import { beginDiaryGeneration, endDiaryGeneration } from "./diary-generating-tracker";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { characterWeekStart } from "./char-routine";
import { buildGoalsPromptLine } from "./char-goals";
import { buildMoodPromptLine } from "./mood-tracker";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

type ResolvedDiaryEntryGeneration = {
  character: Character;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  messages: LLMMessage[];
  userName: string;
};

async function resolveDiaryEntryGeneration(
  characterId: string,
  entries: DiaryEntry[],
  /** 真的要生成才算「被想起」；預覽提示詞不算 */
  countRecall = false,
): Promise<ResolvedDiaryEntryGeneration> {
  await nextPaint(); // 先讓「生成中」畫出來
  const character = loadCharacters().find(entry => entry.id === characterId);
  if (!character) throw new ChatEngineError("找不到要寫日記的角色。");

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, character.id, "diary");
  if (!slot.apiConfigId) {
    throw new ChatEngineError(NO_API_MESSAGE);
  }

  const apiConfig = loadApiConfigs().find(entry => entry.id === slot.apiConfigId);
  if (!apiConfig) throw new ChatEngineError(BOUND_API_GONE_MESSAGE);

  const presets = loadPresets();
  let preset = slot.presetId ? presets.find(entry => entry.id === slot.presetId) ?? null : null;
  if (!preset) preset = presets.find(entry => entry.builtIn) ?? null;

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (slot.worldBookIds || [])
    .map(id => allWorldBooks.find(entry => entry.id === id))
    .filter(Boolean) as WorldBookConfig[];

  const allRegexes = loadRegexes();
  const regexes = (slot.regexIds || [])
    .map(id => allRegexes.find(entry => entry.id === id))
    .filter(Boolean) as RegexConfig[];

  const userIdentity = resolveUserIdentity(character.id, "diary");
  const userName = userIdentity?.name ?? "使用者";
  const memConfig = loadMemoryConfig();
  const prepared = prepareShortTermContext(character.id, "diary", { history: [] });

  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(character.id, prepared.wbActivationContext, memConfig, { events: prepared.recallEvents }).catch(() => []),
    retrieveCoreMemoriesForPrompt(character.id, memConfig).catch(() => []),
  ]);
  if (countRecall) recordAppRecall(character.id, memories);

  const messages = assemblePromptPayload({
    character,
    history: [],
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "diary",
    appTags: ["diary", "entries"],
    longTermMemories: formatLongTermMemories(memories),
    coreMemories: formatCoreMemories(coreMemories),
    worldBookActivationContext: prepared.wbActivationContext,
    recentBlocks: prepared.recentBlocks,
    unifiedRecentItems: prepared.unifiedRecentItems,
    diaryEntryContext: formatDiaryEntryContext(entries.filter(entry => entry.characterId === character.id)),
    // 本週日程：日記寫「今天做了什麼」時對得上他真的排了的事（以前沒帶，日記會自己編一天）
    scheduleSummary: buildCalendarScheduleMarker("character", character.id, characterWeekStart(character.id)),
    // 現實世界段由組裝器放（本體模式的身分說明也在裡面：日記是 AI 本人寫的，不編實體生活）
    includeRealWorld: true,
    aiSelfModelName: resolveAiSelfModelName(character.id) || apiConfig.defaultModel,
  });
  // 自己的目標與心情基調（私聊、朋友圈都有）：日記寫「最近狀態」時有依據
  const drive = [buildGoalsPromptLine(character.id), buildMoodPromptLine(character.id)].filter(Boolean).join("\n");
  if (drive) messages.push({ role: "system", content: `### 自己的近況\n${drive}` });
  const ownLength = lengthLimitRule("diary", "這一篇日記的文字合計");
  if (ownLength) messages.push({ role: "system", content: ownLength });
  return { character, apiConfig, preset, regexes, messages, userName };
}

export async function generateDiaryEntryForCharacter(
  characterId: string,
  entries: DiaryEntry[],
  _trigger: DiaryEntryTrigger = "manual",
): Promise<ParsedDiaryEntry> {
  // Tracked at the engine so every caller (manual + background timer) shows up
  // in the diary app's "generating" indicator, even across app re-entry.
  beginDiaryGeneration(characterId);
  try {
    const resolved = await resolveDiaryEntryGeneration(characterId, entries, true);
    let finish: string | undefined;
    const raw = await sendLLMRequest(
      resolved.apiConfig,
      resolved.preset,
      resolved.messages,
      resolved.regexes,
      { characterName: `日記:${resolved.character.name}`, userName: resolved.userName },
      { appId: "diary", appTags: ["diary", "entries"], onFinishReason: reason => { finish = reason; } },
    );
    return parseDiaryEntryContent(raw, Boolean(llmCutReason(finish)));
  } finally {
    endDiaryGeneration(characterId);
  }
}

export async function previewDiaryEntryPromptPayload(
  characterId: string,
  entries: DiaryEntry[],
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const resolved = await resolveDiaryEntryGeneration(characterId, entries);
  return {
    messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, resolved.messages),
    characterName: `日記:${resolved.character.name}`,
    model: resolved.apiConfig.defaultModel,
    presetName: resolved.preset?.name ?? "內建預設",
  };
}
