import { lengthLimitRule } from "./length-limits";
import { loadCharacters } from "./character-storage";
import { nextPaint } from "./next-paint";
import { unwrapModelFence } from "./model-wrap";
import type { Character } from "./character-types";
import type { ChatMessage } from "./chat-storage";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { characterWeekStart } from "./char-routine";
import { ChatEngineError, sendLLMRequest } from "./chat-engine";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import { loadMemoryConfig, incrementEventCounter } from "./memory-storage";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { maybeRunSummarization } from "./memory-summarizer";
import { prepareShortTermContext } from "./short-term-assembler";
import { adaptNeuroPace, adaptTheaterContract, adaptTheaterSummaryPrompt } from "./black-market-builtins";
import {
  appendBlackMarketSceneMessage,
  endBlackMarketSceneSession,
  getBlackMarketSceneSession,
  loadBlackMarketState,
  recordBlackMarketTheaterProjectionEvent,
} from "./black-market-storage";
import type { BlackMarketOwnedTheater, BlackMarketSceneMessage, BlackMarketSceneSession, BlackMarketTheaterTemplate } from "./black-market-types";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveAppBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { simpleLLMCall } from "./api-helpers";

type SceneConfigs = {
  character: Character;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
};

// 黑市有自己的 App 設定；沒設定的欄位沿用購物（見 APP_BINDING_FALLBACKS）。
const BLACK_MARKET_BINDING_APP_ID = "black_market";
const BLACK_MARKET_PROMPT_APP_ID = "black_market_theater";
const BLACK_MARKET_PROMPT_TAGS = ["black_market_theater"];

export type BlackMarketSceneGenerationResult = {
  session: BlackMarketSceneSession;
  reply: string;
  promptMessages: LLMMessage[];
  model: string;
  presetName: string;
};

export type BlackMarketSceneSummaryResult = {
  session: BlackMarketSceneSession;
  summary: string;
};

function resolveSceneConfigs(characterId: string): SceneConfigs {
  const character = loadCharacters().find(item => item.id === characterId);
  if (!character) throw new ChatEngineError("找不到這個角色。");

  const bindings = loadBindingConfig();
  const activeSlot = resolveAppBinding(bindings, characterId, BLACK_MARKET_BINDING_APP_ID);
  if (!activeSlot.apiConfigId) {
    throw new ChatEngineError(`還沒幫 ${character.name} 綁定 API，請到設定 › API 套用規則 › 各 App 的 API › 黑市。`);
  }

  const apiConfig = loadApiConfigs().find(config => config.id === activeSlot.apiConfigId);
  if (!apiConfig) throw new ChatEngineError(`找不到 ${character.name} 綁定的 API 設定。`);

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

export function expandBlackMarketMacros(text: string, characterName?: string, userName?: string): string {
  const engine = new MacroEngine(characterName || "角色", userName || "使用者");
  return postProcessTrim(engine.expand(text || "")).trim();
}

function findOwnedTheater(localTheaterId: string): BlackMarketOwnedTheater | undefined {
  return loadBlackMarketState().ownedTheaters.find(item => item.localId === localTheaterId);
}

function toChatHistoryMessage(session: BlackMarketSceneSession, message: BlackMarketSceneMessage): ChatMessage {
  return {
    id: message.id,
    sessionId: session.id,
    role: message.role,
    content: message.content,
    status: "sent",
    createdAt: message.createdAt,
  };
}

const MEMORY_CLOSE_TAG = "</shortTermMemory>";

/** 近期記憶在小劇場的對話開始前就收尾，免得正在演的劇情被當成過去的聊天記錄。只動這個 App 自己組好的內容。 */
export function closeMemoryBeforeScene(messages: LLMMessage[]): LLMMessage[] {
  const first = messages.findIndex(message => message._debugMeta?._fromHistory === true);
  if (first < 0) return messages;
  const closeAt = messages.findIndex((message, index) => index >= first && message.role === "system" && typeof message.content === "string" && message.content.includes(MEMORY_CLOSE_TAG));
  if (closeAt < 0) return messages;
  const out = messages.map((message, index) => index === closeAt
    ? { ...message, content: (message.content as string).replace(MEMORY_CLOSE_TAG, "").trim() }
    : message);
  const before = out[first - 1];
  if (before?.role === "system" && typeof before.content === "string") out[first - 1] = { ...before, content: `${before.content}\n\n${MEMORY_CLOSE_TAG}` };
  else out.splice(first, 0, { role: "system", content: MEMORY_CLOSE_TAG });
  return out.filter(message => message.content !== "");
}

const FEW_TURNS_LEFT = 2;

/** 照檔案的回合數算：這一輪之後剩兩輪以內才算剩不多；演超過的不再催 */
function isNearSceneEnd(session: BlackMarketSceneSession, template: BlackMarketTheaterTemplate): boolean {
  const left = template.durationTurns - session.messages.filter(message => message.role === "user").length;
  return left >= 0 && left <= FEW_TURNS_LEFT;
}

function buildSceneDirective(template: BlackMarketTheaterTemplate, characterName: string, userName: string, fewTurnsLeft: boolean): string {
  const aiInstruction = expandBlackMarketMacros(adaptNeuroPace(template.aiInstruction, fewTurnsLeft), characterName, userName);
  const outputContract = expandBlackMarketMacros(adaptTheaterContract(template.outputContract), characterName, userName);
  return [
    "<scene_directive>",
    "【劇情指令】",
    aiInstruction,
    "\n【劇情依據】\n新揭露的事要接得上前文或劇情指令寫過的內容，禁止憑空加前面沒有的事當答案；沒有依據時，用情緒和當下的反應推進。",
    outputContract ? `\n【輸出契約】\n${outputContract}` : "",
    "</scene_directive>",
  ].filter(Boolean).join("\n");
}

async function buildScenePromptMessages(session: BlackMarketSceneSession, template: BlackMarketTheaterTemplate): Promise<{
  messages: LLMMessage[];
  configs: SceneConfigs;
}> {
  await nextPaint(); // 先讓「生成中」畫出來
  const configs = resolveSceneConfigs(session.characterId);
  const userIdentity = resolveUserIdentity(session.characterId, BLACK_MARKET_BINDING_APP_ID);
  const userName = session.userName || userIdentity?.name || "使用者";
  const history = session.messages.map(message => toChatHistoryMessage(session, message));
  const memConfig = loadMemoryConfig();
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(session.characterId, BLACK_MARKET_PROMPT_APP_ID, {
    userName,
    history,
  });
  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(session.characterId, wbActivationContext, memConfig, history.length ? { history } : undefined).catch(() => null),
    retrieveCoreMemoriesForPrompt(session.characterId, memConfig).catch(() => null),
  ]);

  const messages = closeMemoryBeforeScene(assemblePromptPayload({
    character: configs.character,
    history: truncatedHistory,
    preset: configs.preset,
    worldBooks: configs.worldBooks,
    regexes: configs.regexes,
    userIdentity,
    appId: BLACK_MARKET_PROMPT_APP_ID,
    appTags: BLACK_MARKET_PROMPT_TAGS,
    scheduleSummary: buildCalendarScheduleMarker("character", session.characterId, characterWeekStart(session.characterId)),
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    storyMeet: "theater",
  }));

  const ownLength = lengthLimitRule("blackmarket", "這一輪的正文（不含膠片、畫布這類格式）");
  messages.push({
    role: "system",
    content: buildSceneDirective(template, session.characterName, userName, isNearSceneEnd(session, template)) + (ownLength ? `\n${ownLength}` : ""),
    _debugMeta: { marker: "blackMarketSceneDirective", depth: 0, order: Number.MAX_SAFE_INTEGER },
  });

  return { messages, configs };
}

export async function generateBlackMarketSceneReply(sessionId: string, userText: string): Promise<BlackMarketSceneGenerationResult> {
  const current = getBlackMarketSceneSession(sessionId);
  if (!current) throw new ChatEngineError("小劇場會話不存在。");
  if (current.status !== "active") throw new ChatEngineError("小劇場已經結束。");
  const owned = findOwnedTheater(current.localTheaterId);
  if (!owned) throw new ChatEngineError("暗櫃中沒有找到這份夜間檔案。");

  let withUser = current;
  const lastMessage = current.messages[current.messages.length - 1];
  if (!(lastMessage?.role === "user" && lastMessage.content === userText)) {
    const appended = appendBlackMarketSceneMessage(sessionId, "user", userText);
    if (!appended) throw new ChatEngineError("無法寫入玩家行動。");
    withUser = appended;
  }

  const { messages, configs } = await buildScenePromptMessages(withUser, owned.templateSnapshot);
  const userName = withUser.userName || resolveUserIdentity(withUser.characterId, BLACK_MARKET_BINDING_APP_ID)?.name || "使用者";
  const reply = await sendLLMRequest(configs.apiConfig, configs.preset, messages, configs.regexes, {
    characterName: withUser.characterName,
    userName,
  }, {
    appId: BLACK_MARKET_PROMPT_APP_ID,
    appTags: BLACK_MARKET_PROMPT_TAGS,
  });

  const updated = appendBlackMarketSceneMessage(sessionId, "assistant", reply);
  if (!updated) throw new ChatEngineError("無法寫入角色回覆。");

  return {
    session: updated,
    reply,
    promptMessages: messages,
    model: configs.apiConfig.defaultModel,
    presetName: configs.preset?.name || "內建預設",
  };
}

/** 寫記憶用的劇情記錄：畫布的 html 程式碼（含沒寫完的）不送，只有畫布的那一則略過 */
function formatSceneTranscript(session: BlackMarketSceneSession): string {
  return session.messages.flatMap(message => {
    const speaker = message.role === "assistant" ? session.characterName : session.userName;
    const content = message.role === "assistant"
      ? message.content.replace(/```html[\s\S]*?(?:```|$)/gi, "").replace(/\n{3,}/g, "\n\n").trim()
      : message.content;
    return content ? [`${speaker}: ${content}`] : [];
  }).join("\n\n");
}

export async function summarizeAndRecordBlackMarketScene(sessionId: string): Promise<BlackMarketSceneSummaryResult> {
  const session = getBlackMarketSceneSession(sessionId);
  if (!session) throw new ChatEngineError("小劇場會話不存在。");
  const owned = findOwnedTheater(session.localTheaterId);
  if (!owned) throw new ChatEngineError("暗櫃中沒有找到這份夜間檔案。");
  if (session.messages.length === 0) throw new ChatEngineError("小劇場還沒有可總結的劇情。");
  // 已結束且寫過記憶的場次不再重跑，避免重複扣費與重複寫記憶。
  if (session.status === "ended" && session.summaryWrittenAt) {
    return { session, summary: session.summary || "" };
  }

  const { apiConfig } = resolveSceneConfigs(session.characterId);
  const promptTemplate = expandBlackMarketMacros(
    adaptTheaterSummaryPrompt(owned.templateSnapshot.memorySummaryPrompt) || "請把以下小劇場劇情整理為 1 條短期記憶，保留關鍵事實、角色態度變化和關係變化，不要寫系統資訊。",
    session.characterName,
    session.userName,
  );
  const prompt = [
    promptTemplate,
    "",
    `小劇場標題：${owned.templateSnapshot.title}`,
    `角色：${session.characterName}`,
    `使用者：${session.userName}`,
    "",
    "劇情記錄：",
    formatSceneTranscript(session),
    "",
    "請只輸出短期記憶正文。",
  ].join("\n");

  const result = await simpleLLMCall(apiConfig, [{ role: "user", content: prompt }], {
    temperature: 0.3,
  });
  const summary = unwrapModelFence(result.content || "").trim();
  if (!summary) throw new ChatEngineError(result.error || "記憶總結為空。");
  if (result.wasTruncated) throw new ChatEngineError("記憶沒收完整，這次沒有寫入，小劇場還在，可以再按一次。");

  const ended = endBlackMarketSceneSession(sessionId, summary);
  const finalSession = ended ?? session;
  const timestamp = finalSession.endedAt || new Date().toISOString();
  recordBlackMarketTheaterProjectionEvent({
    sessionId,
    characterId: finalSession.characterId,
    characterName: finalSession.characterName,
    userName: finalSession.userName,
    theaterTitle: finalSession.title,
    summary,
    timestamp,
  });

  try {
    incrementEventCounter(finalSession.characterId);
    maybeRunSummarization(finalSession.characterId, finalSession.characterName)
      .catch(err => console.warn("[BlackMarketScene] Summarization check failed:", err));
  } catch (err) {
    console.warn("[BlackMarketScene] Memory counter failed:", err);
  }

  return {
    session: {
      ...finalSession,
      status: "ended",
      summary,
      summaryWrittenAt: timestamp,
    },
    summary,
  };
}
