import { loadCharacters } from "./character-storage";
import { buildEraTimeLine } from "./chat-alive";
import { buildCharacterTimeContext } from "./character-time";
import { nextPaint } from "./next-paint";
import { clipTail, clipText } from "./clip-text";
import type { Character } from "./character-types";
import { ChatEngineError, sendLLMRequest } from "./chat-engine";
import { buildRecentDaysSchedule } from "./group-schedule";
import { forSharedScene } from "./memory-private-scale";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { resolvePromptTimeAware } from "./prompt-time";
import { isAiSelfCharacter } from "./real-world/prompt";
import { resolveCharacterEra } from "./real-world/era";
import { quietFor } from "./rested-text";
import { prepareShortTermContext } from "./short-term-assembler";
import { loadCharacterWorldGroups } from "./character-world-storage";
import { relationshipLabels } from "./real-world/relationship";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import type { GameRolePackage, GameRolePackageMode } from "./game-types";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

const GAME_BINDING_APP_ID = "game";
const GAME_PROMPT_APP_ID = "game";
const GAME_PROMPT_TAGS = ["game"];

type GameConfigs = {
  character?: Character;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
};

function estimateTokensFromMessages(messages: LLMMessage[]): number {
  const text = messages.map(message => {
    if (typeof message.content === "string") return message.content;
    return message.content.map(part => part.type === "text" ? part.text : "[image]").join("\n");
  }).join("\n\n");
  return Math.ceil(text.length / 3);
}

function resolveGameConfigs(characterId?: string): GameConfigs {
  const character = characterId ? loadCharacters().find(item => item.id === characterId) : undefined;
  if (characterId && !character) throw new ChatEngineError(`Character not found: ${characterId}`);

  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, characterId, GAME_BINDING_APP_ID);
  if (!activeSlot.apiConfigId) {
    throw new ChatEngineError(NO_API_MESSAGE);
  }

  const apiConfig = loadApiConfigs().find(config => config.id === activeSlot.apiConfigId);
  if (!apiConfig) throw new ChatEngineError(BOUND_API_GONE_MESSAGE);

  const presets = loadPresets();
  let preset = activeSlot.presetId ? presets.find(item => item.id === activeSlot.presetId) || null : null;
  if (!preset) preset = presets.find(item => item.builtIn) ?? null;

  const allRegexes = loadRegexes();
  const regexes = (activeSlot.regexIds || [])
    .map(id => allRegexes.find(regex => regex.id === id))
    .filter(Boolean) as RegexConfig[];

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (activeSlot.worldBookIds || [])
    .map(id => allWorldBooks.find(worldBook => worldBook.id === id))
    .filter(Boolean) as WorldBookConfig[];

  return { character, apiConfig, preset, regexes, worldBooks };
}

const RECENT_TEXT_MAX = 1500;
const RECENT_LINE_MAX = 200;
/** 長句從中間省略時，句尾留幾個字：改口和最後決定通常在那裡 */
const RECENT_LINE_TAIL = 80;

/** 滑手機類的紀錄每種最多帶幾筆：剛連看好幾篇小紅書時，不讓那些占滿整桌。對話、見面、日記不限 */
const RECENT_SAME_APP_MAX = 3;

/** 最近幾件事：從最新的往回放到字數上限，順序維持舊到新。 */
export function pickRecentLines(events: string[]): string[] {
  const picked: string[] = [];
  const perApp = new Map<string, number>();
  let used = 0;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const text = events[i].replace(/\s+/g, " ").trim();
    if (!text) continue;
    const app = text.match(/^\[([^\s\](（「]+)/)?.[1] ?? "";
    if (/^(?:小紅書|查手機|脆|熱點|音樂)/.test(app)) {
      const count = (perApp.get(app) ?? 0) + 1;
      if (count > RECENT_SAME_APP_MAX) continue;
      perApp.set(app, count);
    }
    const line = text.length > RECENT_LINE_MAX
      ? `${clipText(text, RECENT_LINE_MAX - RECENT_LINE_TAIL - 1)}…${clipTail(text, RECENT_LINE_TAIL)}`
      : text;
    const cost = line.length + (picked.length ? 1 : 0); // 行與行之間的換行也算
    if (used + cost > RECENT_TEXT_MAX) break;
    used += cost;
    picked.unshift(line);
  }
  return picked;
}

/** 真心話大冒險的主持人出題用：每位和玩家、和其他角色設定過的關係。只帶標籤，不帶備註 */
export function gameRelationsOf(characterId: string): { player: string; others: { id: string; label: string }[] } {
  const others = loadCharacterWorldGroups()
    .flatMap(group => group.relations)
    .filter(relation => relation.fromCharacterId === characterId && relation.label.trim())
    .map(relation => ({ id: relation.toCharacterId, label: relation.label.trim() }));
  return { player: relationshipLabels(characterId).join("、"), others };
}

/** 沒有最近的事時，不送空的 <shortTermMemory> 外框。 */
function dropEmptyRecentFrame(message: LLMMessage): LLMMessage[] {
  if (typeof message.content !== "string" || !message.content.includes("<shortTermMemory>")) return [message];
  const content = message.content.replace(/\s*<shortTermMemory>\s*<\/shortTermMemory>\s*/g, "\n\n").trim();
  return content ? [{ ...message, content }] : [];
}

/** 現在時間（關掉時間感知就不寫）；沒填性別時請他叫名字，不要猜。 */
function buildGameNowNote(character: Character, userName: string, gender?: string): string {
  const lines: string[] = [];
  if (resolvePromptTimeAware()) {
    const now = new Date();
    const aiSelf = isAiSelfCharacter(character.id);
    const era = aiSelf ? null : resolveCharacterEra(character.id);
    const time = buildCharacterTimeContext(aiSelf ? null : character.timeZone, now);
    const userTime = `${time.systemTime}，${time.systemWeekday}`;
    if (era) lines.push(buildEraTimeLine(now, time.characterTimeZone || time.systemTimeZone, era));
    // 坐在同一桌：只有一個現在，不分你那邊、對方那邊
    else lines.push(`現在：${userTime}`);
  }
  if (!gender || gender === "保密") lines.push(`${userName}的性別：上面的資料有寫就照著，沒寫就叫名字或用「你」，不要猜。`);
  return lines.filter(Boolean).join("\n");
}

export async function buildGameRolePackage(input: {
  characterId: string;
  slotId?: string;
  mode: GameRolePackageMode;
  activationContext?: string;
  /** 輕量包另外帶最近幾件事和現在時間（內建遊戲用）；自製遊戲的輕量包不變 */
  recent?: boolean;
  /** 確定同桌只有他一位角色；沒說就當作有別人在，兩個人私下親密的不帶 */
  alone?: boolean;
}): Promise<GameRolePackage> {
  await nextPaint(); // 先讓「生成中」畫出來
  const before = resolveGameConfigs(input.characterId);
  if (!before.character) throw new ChatEngineError(`Character not found: ${input.characterId}`);

  const memConfig = loadMemoryConfig();
  const userNameOf = () => resolveUserIdentity(input.characterId, GAME_BINDING_APP_ID)?.name || "使用者";
  const custom = input.activationContext?.trim();

  // 這裡只拿想起記憶用的那段；送出用的內容等查完記憶再組，期間收回的訊息、刪掉的記錄、關掉的來源才不會照送
  const recall = input.mode === "full"
    ? prepareShortTermContext(input.characterId, GAME_PROMPT_APP_ID, { userName: userNameOf(), history: [], activationOnly: true })
    : null;

  const heard = (list: Awaited<ReturnType<typeof retrieveMemoriesForPrompt>>) => input.alone ? list : forSharedScene(list);
  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(input.characterId,
      custom || recall?.wbActivationContext || before.character.persona || before.character.name,
      memConfig,
      // 呼叫端給了自己的查詢文字就照那段查；否則跟其他 App 一樣照最近幾件事逐件查
      !custom && recall?.recallEvents.length ? { events: recall.recallEvents } : undefined).then(heard).catch(() => null),
    retrieveCoreMemoriesForPrompt(input.characterId, memConfig).then(heard).catch(() => null),
  ]);

  const configs = resolveGameConfigs(input.characterId);
  if (!configs.character) throw new ChatEngineError(`Character not found: ${input.characterId}`);
  const userIdentity = resolveUserIdentity(input.characterId, GAME_BINDING_APP_ID);
  const userName = userNameOf();
  const shortTerm = input.mode === "full"
    ? prepareShortTermContext(input.characterId, GAME_PROMPT_APP_ID, { userName, history: [] })
    : null;
  // 只讀時間軸尾端，不改查記憶的方式，請求次數跟原本的輕量包一樣
  const recentLines = !shortTerm && input.recent
    ? pickRecentLines(prepareShortTermContext(input.characterId, GAME_PROMPT_APP_ID, { userName, history: [], activationOnly: true }).recallEvents)
    : [];
  const activationContext = custom
    || shortTerm?.wbActivationContext
    || configs.character.persona
    || configs.character.name;

  const quiet = quietFor(input.characterId);
  const messages = assemblePromptPayload({
    character: configs.character,
    history: shortTerm?.truncatedHistory ?? [],
    preset: configs.preset,
    worldBooks: configs.worldBooks,
    regexes: configs.regexes,
    userIdentity,
    appId: GAME_PROMPT_APP_ID,
    appTags: GAME_PROMPT_TAGS,
    scheduleSummary: input.mode === "full"
      ? buildRecentDaysSchedule(input.characterId)
      : "",
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    // 內建桌遊（真心話、鬥地主）預設就坐在同一桌，不看世界觀；自製遊戲不帶
    ...(input.recent ? { storyMeet: "table" as const, imaginative: true } : {}),
    worldBookActivationContext: activationContext,
    recentBlocks: shortTerm?.recentBlocks ?? [],
    unifiedRecentItems: shortTerm?.unifiedRecentItems
      ?? recentLines.map(text => ({ kind: "event" as const, timestamp: "", sourceApp: "chat" as const, sourceTag: "recent", text: quiet(text) })).filter(item => item.text),
  }).flatMap(dropEmptyRecentFrame);
  if (input.recent) {
    const note = buildGameNowNote(configs.character, userName, userIdentity?.gender);
    if (note) messages.push({ role: "system", content: note });
  }

  return {
    characterId: input.characterId,
    characterName: configs.character.name,
    slotId: input.slotId,
    mode: input.mode,
    messages,
    tokenEstimate: estimateTokensFromMessages(messages),
  };
}

export async function callGameLLM(input: {
  messages: LLMMessage[];
  characterId?: string;
  /** 還沒送出去之前可以取消 */
  signal?: AbortSignal;
  onSend?: () => void;
}): Promise<{ content: string; model: string; presetName: string }> {
  const configs = resolveGameConfigs(input.characterId);
  const characterName = configs.character?.name || "遊戲";
  const userName = input.characterId
    ? resolveUserIdentity(input.characterId, GAME_BINDING_APP_ID)?.name || "使用者"
    : "使用者";
  const content = await sendLLMRequest(configs.apiConfig, configs.preset, input.messages, configs.regexes, {
    characterName,
    userName,
  }, {
    appId: GAME_PROMPT_APP_ID,
    appTags: GAME_PROMPT_TAGS,
    signal: input.signal,
    onSend: input.onSend,
  });
  return {
    content,
    model: configs.apiConfig.defaultModel,
    presetName: configs.preset?.name || "內建預設",
  };
}
