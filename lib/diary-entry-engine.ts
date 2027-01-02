import { lengthLimitRule } from "./length-limits";
import { loadCharacters } from "./character-storage";
import { withoutWaiting } from "./house-prose";
import { nextPaint } from "./next-paint";
import { recordAppRecall } from "./memory-usage-log";
import type { Character } from "./character-types";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { assertCharacterHere } from "./gone";
import { llmCutReason } from "./llm-cut";
import { resolveAiSelfModelName } from "./real-world/prompt";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { banSpeakingForUser } from "./not-for-user";
import { loadBindingConfig, loadApiConfigs, loadPresets, loadWorldBooks, loadRegexes, resolveBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { loadMemoryConfig } from "./memory-storage";
import { memoriesFor, type RecallSource } from "./memory-access";
import { recallForPreview, type RecallMemories } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { appStyleRule, savedAppStyle } from "./app-styles";
import { formatDiaryEntryContext, parseDiaryEntryContent, type ParsedDiaryEntry } from "./diary-entry-utils";
import type { DiaryEntry, DiaryEntryTrigger } from "./diary-entry-types";
import { loadDiaryEntries } from "./diary-entry-storage";
import { beginDiaryGeneration, endDiaryGeneration, isDiaryGenerating } from "./diary-generating-tracker";
import { zonedWallClock } from "./calendar-storage";
import { buildRecentDaysSchedule } from "./group-schedule";
import { scheduleTimeZoneOf } from "./char-routine";
import { describeScheduleNow } from "./schedule-now";
import { withRecentTogether } from "./schedule-together";
import { isAiSelfCharacter } from "./real-world/prompt";
import { buildGoalsPromptLine } from "./char-goals";
import { buildLifePromptLine } from "./char-life";
import { buildMoodPromptLine } from "./mood-tracker";
import { buildLiveNowPromptLine } from "./now-moment";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

type ResolvedDiaryEntryGeneration = {
  character: Character;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  messages: LLMMessage[];
  userName: string;
};

/** 現在幾點、他正在做什麼：早上寫日記時，下午才要做的事不能寫成做完了 */
function diaryNowBlock(characterId: string, now: Date): string {
  const wall = zonedWallClock(now, scheduleTimeZoneOf(characterId)), two = (n: number) => String(n).padStart(2, "0");
  const doing = isAiSelfCharacter(characterId) ? "無" : describeScheduleNow(characterId, now);
  return ["### 此刻", `- 現在是 ${two(wall.getHours())}:${two(wall.getMinutes())}，你正在寫日記。`, ...(doing === "無" ? [] : [`- 你此刻的日程：${doing}`]), "- 今天還沒到的時段只能寫成打算，禁止寫成已經做完。"].join("\n");
}

/** 有沒有設手記用的 API（不呼叫任何東西） */
export function hasDiaryApi(characterId: string): boolean {
  const id = resolveBinding(loadBindingConfig(), characterId, "diary").apiConfigId;
  return Boolean(id) && loadApiConfigs().some(entry => entry.id === id);
}

/** 他在手記裡說話要帶的背景：綁定的 API 和預設、他自己的記憶和近況。寫日記和偷看手記共用 */
export async function resolveDiaryVoice(
  characterId: string,
  /** 提示詞檢視用它自己那份；偷看手記用 local */ recall?: RecallSource,
) {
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
    memoriesFor(false, recall).recall(character.id, prepared.wbActivationContext, memConfig, { events: prepared.recallEvents }).catch(() => []),
    memoriesFor(false).core(character.id, memConfig).catch(() => []),
  ]);
  return {
    character, apiConfig, userName, memories,
    /** 每次呼叫都照現在重讀近況：等的時候收回的話、刪掉的日記不帶 */
    get payload() {
      const recent = prepareShortTermContext(character.id, "diary", { history: [] });
      return {
        character, preset, worldBooks, regexes, userIdentity,
        longTermMemories: formatLongTermMemories(memories),
        coreMemories: formatCoreMemories(coreMemories),
        worldBookActivationContext: recent.wbActivationContext,
        recentBlocks: recent.recentBlocks,
        unifiedRecentItems: recent.unifiedRecentItems,
      };
    },
  };
}

async function resolveDiaryEntryGeneration(
  characterId: string,
  entries: DiaryEntry[],
  /** 真的要生成才算「被想起」；預覽提示詞不算 */
  countRecall = false,
  /** 提示詞檢視用不連線的那份 */ recall?: RecallMemories,
): Promise<ResolvedDiaryEntryGeneration> {
  const stored = new Set(loadDiaryEntries().map(entry => entry.id));
  await nextPaint(); // 先讓「生成中」畫出來
  const voice = await resolveDiaryVoice(characterId, recall);
  const { character, apiConfig, userName, memories } = voice;

  if (countRecall) recordAppRecall(character.id, memories);
  // 等的時候收回的話、刪掉的日記：近況照現在的重讀一次
  const payload = voice.payload, { preset, regexes } = payload;
  // 找記憶的時候刪掉的那篇不給他看；日期寫在以後的也不當成以前的事
  const still = new Map(loadDiaryEntries().map(entry => [entry.id, entry])), soon = Date.now() + 60 * 60 * 1000;
  // 等的時候改過的，帶改好的那份
  const past = entries.map(entry => still.get(entry.id) ?? entry).filter(entry => entry.characterId === character.id && (still.has(entry.id) || !stored.has(entry.id)) && !(Date.parse(entry.createdAt) > soon));

  const now = new Date();
  const messages = assemblePromptPayload({
    ...payload,
    history: [],
    appId: "diary",
    appTags: ["diary", "entries"],
    diaryEntryContext: formatDiaryEntryContext(past),
    // 昨天和今天的日程：日記寫「今天做了什麼」時對得上他真的排了的事；整週都帶會把還沒到的寫成做完
    scheduleSummary: withRecentTogether(character.id, buildRecentDaysSchedule(character.id, now), now, { post: true }),
    // 現實世界段由組裝器放（本體模式的身分說明也在裡面：日記是 AI 本人寫的，不編實體生活）
    includeRealWorld: true,
    aiSelfModelName: resolveAiSelfModelName(character.id) || apiConfig.defaultModel,
  });
  // 自己的目標、自己在做的事與心情基調（私聊、朋友圈都有）：日記寫「最近狀態」時有依據；畫面上那句「此刻」還有效也帶
  const drive = [buildGoalsPromptLine(character.id), buildLifePromptLine(character.id, "diary"), buildMoodPromptLine(character.id), buildLiveNowPromptLine(character.id, now, userName, "diary")].filter(Boolean).join("\n");
  if (drive) messages.push({ role: "system", content: `### 自己的近況\n${drive}` });
  messages.push({ role: "system", content: diaryNowBlock(character.id, now) });
  messages.push({ role: "system", content: appStyleRule("diary", savedAppStyle("diary", character.id)) });
  const ownLength = lengthLimitRule("diary", "這一篇日記的文字合計");
  if (ownLength) messages.push({ role: "system", content: ownLength });
  banSpeakingForUser(messages, { char: character.name, user: userName });
  // 日記寫完就是寫完，沒有人在等著接話
  for (const message of messages) if (message.role === "system" && typeof message.content === "string") message.content = withoutWaiting(message.content);
  messages.push({ role: "user", content: "請寫一篇今天的日記。", _debugMeta: { marker: "diary_trigger" } });
  return { character, apiConfig, preset, regexes, messages, userName };
}

export async function generateDiaryEntryForCharacter(
  characterId: string,
  entries: DiaryEntry[],
  _trigger: DiaryEntryTrigger = "manual",
): Promise<ParsedDiaryEntry> {
  // 手動和定時撞在一起：同一位只寫一篇，不多送一次
  if (isDiaryGenerating(characterId)) throw new Error("正在寫這位的日記，等這篇寫好");
  // Tracked at the engine so every caller (manual + background timer) shows up
  // in the diary app's "generating" indicator, even across app re-entry.
  beginDiaryGeneration(characterId);
  try {
    const resolved = await resolveDiaryEntryGeneration(characterId, entries, true);
    assertCharacterHere(characterId); // 找記憶的時候他被刪了：不送
    let finish: string | undefined;
    const raw = await sendLLMRequest(
      resolved.apiConfig,
      resolved.preset,
      resolved.messages,
      resolved.regexes,
      { characterName: `日記:${resolved.character.name}`, userName: resolved.userName },
      { appId: "diary", appTags: ["diary", "entries"], onFinishReason: reason => { finish = reason; } },
    );
    assertCharacterHere(characterId);
    return parseDiaryEntryContent(raw, Boolean(llmCutReason(finish)));
  } finally {
    endDiaryGeneration(characterId);
  }
}

export async function previewDiaryEntryPromptPayload(
  characterId: string,
  entries: DiaryEntry[],
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const resolved = await resolveDiaryEntryGeneration(characterId, entries, false, recallForPreview);
  return {
    messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, resolved.messages),
    characterName: `日記:${resolved.character.name}`,
    model: resolved.apiConfig.defaultModel,
    presetName: resolved.preset?.name ?? "內建預設",
  };
}
