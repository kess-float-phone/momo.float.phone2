import { proseAnchor } from "./writing-habits";
import { withPlainTaiwan } from "./tone-rule";
import { banSpeakingForUser } from "./not-for-user";
import { buildRewriteNote } from "./rewrite-note";
import { dropStoryDraft } from "./story-tail";
import { lengthLimitRule } from "./length-limits";
import { loadCharacters } from "./character-storage";
import { foldDroppedTurns, keptWords, storyProseOf, storyTail, usedPhrasesNote } from "./story-continuity";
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
import { memoriesFor } from "./memory-access";
import type { MemoryEntry } from "./memory-types";
import { recallForPreview } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { appStyleRule, savedAppStyle } from "./app-styles";
import { buildRecentDaysSchedule } from "./group-schedule";
import { createBuiltinPreset } from "./builtin-preset";
import { unwrapModelFence } from "./model-wrap";
import { closeVnMarkup, decodeXmlEntities, isVnStoryUnclear, parseVnResponse, stripVnThinking } from "./vn-parser";
import { clipTail, clipText } from "./clip-text";
import { assertCharacterHere } from "./gone";
import type { VnMessage } from "./vn-storage";
import { findVnChapter, vnSummaryOf } from "./vn-chapter";
import { createOrGetVnSession, formatBeatsForPrompt, loadVnConfig, loadVnMessages, loadVnSessions, peekVnSession } from "./vn-storage";
import { DEFAULT_VN_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";

export const DEFAULT_VN_SUMMARY_PROMPT = "以下是{{char}}與{{user}}在漫卷模式中的一章對話。請用200字以內的台灣繁體中文總結這一章的關鍵劇情、關係變化和情感走向。";
/** 設定頁存過沒改的舊出廠原文：當成沒自訂 */
const LEGACY_VN_SUMMARY_PROMPT = DEFAULT_VN_SUMMARY_PROMPT.replace("台灣繁體中文", "中文");
import { getVnSceneNames, getVnSpriteNames, loadVnScenes, loadVnSprites } from "./vn-asset-storage";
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
    content: message.role === "assistant" ? dropStoryDraft(message.rawContent) : message.rawContent,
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
  history: VnMessage[],
  /** 重試時她寫的「哪裡不對」和被退回的那段：只用這一次 */
  rewrite?: { reason: string; rejected: string },
): Promise<VnGenerationResult> {
  const character = loadCharacters().find((c) => c.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  assertOwnHistory(characterId, history);

  // 組裝要等一下：等完設定或原文變了就照新的重組，送出的不能是已經解除、刪掉的東西
  const atStart = storedContents(history);
  let configs = resolveVnConfigs(characterId);
  let llmMessages: LLMMessage[] = [];
  const recalled: VnRecalled = {};
  for (let attempt = 0; ; attempt += 1) {
    if (attempt === 3) throw new ChatEngineError("送出前內容一直在變，這次沒有送出，請再試一次");
    const live = liveHistory(history, atStart);
    const stamp = sendStamp(characterId, configs, live);
    // 重寫舊章時送進來的前文停在那一章，節拍跟著那一章
    llmMessages = await buildVnPromptMessages(characterId, live, configs.preset, configs.regexes, configs.worldBooks, live.at(-1)?.chapterIndex, recalled);
    assertCharacterHere(characterId);
    configs = resolveVnConfigs(characterId);
    if (sendStamp(characterId, configs, liveHistory(history, atStart)) === stamp) break;
  }
  const { apiConfig, preset, regexes } = configs;
  const rewriteNote = rewrite && buildRewriteNote({ reason: rewrite.reason, rejected: storyProseOf(rewrite.rejected), user: resolveUserIdentity(characterId, "vn")?.name ?? "使用者", kind: "prose" });
  if (rewriteNote) llmMessages.push({ role: "system", content: rewriteNote });

  const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, {
    characterName: character.name,
  }, {
    appId: "vn",
    appTags: ["vn"],
  });

  const parsed = parseVnResponse(closeVnMarkup(rawOutput));
  // 只有空標籤：存進去會多一段空白，不如當成沒寫出來
  if (!parsed.options && !parsed.frames.some(frame => frame.text.trim() || frame.bg || frame.sprite)) {
    throw new ChatEngineError(isVnStoryUnclear(rawOutput)
      ? "模型的思考沒有收尾，分不出哪裡是正文，這次沒有存；再試一次，常發生就換模型"
      : "模型回了空白，再試一次；常發生就換模型");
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

/** 這次查到的記憶：送出前重組時沿用，不再查一次（查詢也會用到 API） */
type VnRecalled = {
  memories?: Promise<[
    MemoryEntry[] | null,
    MemoryEntry[] | null,
  ]>;
};

async function buildVnPromptMessages(
  characterId: string,
  history: VnMessage[],
  preset: PresetConfig | null,
  regexes: RegexConfig[],
  worldBooks: WorldBookConfig[],
  chapterIndex?: number,
  recalled: VnRecalled = {},
  /** 提示詞檢視：不連線、不開新的一篇 */
  preview = false,
): Promise<LLMMessage[]> {
  await nextPaint(); // 先讓「生成中」畫出來
  const character = loadCharacters().find((c) => c.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const userIdentity = resolveUserIdentity(characterId, "vn");
  // 沒選的選項先收起來，世界書和記憶查詢看不到；組好再放回去，送給模型的內容不變
  const hiddenOptions: string[] = [];
  const historyMessages = history.map(toHistoryMessage).map(message => message.role !== "assistant" ? message : {
    ...message,
    content: message.content.replace(/(<options\b[^>]*>)([\s\S]*?)(<\/options>)/gi, (_, open: string, inner: string, close: string) => `${open}⟦vn-opt-${hiddenOptions.push(inner) - 1}⟧${close}`),
  });
  const memConfig = loadMemoryConfig();
  const shortTerm = prepareShortTermContext(
    characterId,
    "vn",
    { userName: userIdentity?.name ?? "使用者", history: historyMessages }
  );
  const { recentBlocks, wbActivationContext } = shortTerm;
  // 跨章前文超過短期範圍、整段送不到的：已完結的章換成那一章的章節總結（總量照設定的上限；自訂「最近幾則」時照她的，不補）
  const chapters = (preview ? peekVnSession : createOrGetVnSession)(characterId).chapters;
  const chapterOf = new Map(history.map(message => [message.id, message.chapterIndex]));
  const folded = resolveContextRangeMode(memConfig) === "manual" ? null : foldDroppedTurns({
    history: historyMessages,
    kept: shortTerm.truncatedHistory,
    items: shortTerm.unifiedRecentItems,
    budget: memConfig.shortTermTokenBudget,
    summaryOf: message => {
      const chapter = findVnChapter({ chapters }, chapterOf.get(message.id) ?? -1);
      if (chapter?.archived) return vnSummaryOf(chapter)?.replace(/<[^>]+>/g, " ");
      // 還在寫的這一章沒有總結：留那一段開頭和結尾的幾句，線索才接得上
      if (message.role !== "assistant") return undefined;
      const prose = storyProseOf(message.content).replace(/\s+/g, " ");
      return prose.length > 130 ? `${prose.slice(0, 70)}${storyTail(prose.slice(70), 60)}` : prose;
    },
    // 選項要選了才算數：她選過、說過的都留
    quoteOf: message => findVnChapter({ chapters }, chapterOf.get(message.id) ?? -1)?.archived ? undefined : vnKeptWords(message, userIdentity?.name ?? "使用者"),
    lineMax: 600,
    title: "【前面幾章發生過的事（章節總結，還在寫的這章留前段），舊到新】",
  });
  const truncatedHistory = folded?.kept ?? shortTerm.truncatedHistory;
  const unifiedRecentItems = folded?.items ?? shortTerm.unifiedRecentItems;

  const chatBilingualInstruction = buildVnBilingualInstruction(
    loadVnConfig("bilingualTranslationEnabled") !== "0",
    loadVnConfig("bilingualTranslationPrompt"),
  );
  recalled.memories ??= Promise.all([
    memoriesFor(false, preview ? recallForPreview : undefined).recall(characterId, wbActivationContext, memConfig, // 敘事為主：最近幾段各自查（她常只說「繼續」，只看她那句會查不到）
    historyMessages.length ? { events: historyMessages.slice(-6).map(message => message.content) } : undefined).catch(() => null),
    memoriesFor(false).core(characterId, memConfig).catch(() => null),
  ]);
  const [memories, coreMemories] = await recalled.memories;

  const vnSession = (preview ? peekVnSession : createOrGetVnSession)(characterId);
  const activeChapter = findVnChapter(vnSession, chapterIndex ?? vnSession.activeChapterIndex) ?? findVnChapter(vnSession, vnSession.activeChapterIndex);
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
    scheduleSummary: buildRecentDaysSchedule(characterId),
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    chatBilingualInstruction,
    vnScenes: vnAssetList(loadVnScenes(characterId).length ? getVnSceneNames(characterId) : "", "場景", "bg"),
    vnSprites: vnAssetList(loadVnSprites(characterId).length ? getVnSpriteNames(characterId) : "", "立繪", "sprite"),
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
    userTexts: historyMessages.filter(message => message.role === "user").map(message => message.content),
  });
  if (used) messages.push({ role: "system", content: `${used}\n輸出格式、可用場景和立繪名照上面的規定，不受這份清單影響。` });
  messages.push({ role: "system", content: appStyleRule("vn", savedAppStyle("vn", characterId)) });
  const anchor = proseAnchor(messages.map(message => typeof message.content === "string" ? message.content : "").join("\n"));
  if (anchor) messages.push({ role: "system", content: anchor });
  const ownLength = lengthLimitRule("vn", "這一輪的旁白加臺詞（不含格式標籤）", userName);
  if (ownLength) messages.push({ role: "system", content: ownLength });
  banSpeakingForUser(messages, { char: character.name, user: userName });
  return messages.map(message => typeof message.content !== "string" || !message.content.includes("⟦vn-opt-") ? message : {
    ...message,
    content: message.content.replace(/⟦vn-opt-(\d+)⟧/g, (found, index: string) => hiddenOptions[Number(index)] ?? found),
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
  assertOwnHistory(characterId, history);
  const { apiConfig, preset, regexes, worldBooks } = resolveVnConfigs(characterId);
  // 預覽的是下一次送出：新開的空章用那一章的節拍；前文停在還沒歸檔的章就跟著它
  const lastChapter = findVnChapter(peekVnSession(characterId), history.at(-1)?.chapterIndex ?? -1);
  const llmMessages = await buildVnPromptMessages(characterId, history, preset, regexes, worldBooks, lastChapter && !lastChapter.archived ? lastChapter.index : undefined, {}, true);
  return {
    messages: previewMessagesForApi(apiConfig, preset, llmMessages),
    characterName: character.name,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "內建預設",
  };
}

/** 別的角色的漫卷不能混進這個角色的請求 */
function assertOwnHistory(characterId: string, history: VnMessage[]): void {
  const others = new Set(loadVnSessions().filter(session => session.characterId !== characterId).map(session => session.id));
  if (history.some(message => others.has(message.sessionId))) throw new ChatEngineError("這段內容不是這個角色的，沒有送出");
}

/** 這些訊息現在存著的內容 */
function storedContents(history: VnMessage[]): Map<string, string> {
  const wanted = new Set(history.map(message => message.id));
  return new Map([...new Set(history.map(message => message.sessionId))]
    .flatMap(sessionId => loadVnMessages(sessionId))
    .filter(message => wanted.has(message.id))
    .map(message => [message.id, message.rawContent]));
}

/** 開始組裝後刪掉的拿掉、改過的換新的；本來就沒存的照呼叫端給的 */
function liveHistory(history: VnMessage[], atStart: Map<string, string>): VnMessage[] {
  const now = storedContents(history);
  return history.filter(message => !atStart.has(message.id) || now.has(message.id)).map(message => {
    const content = now.get(message.id);
    return content !== undefined && content !== atStart.get(message.id) ? { ...message, rawContent: content } : message;
  });
}

function sendStamp(characterId: string, configs: ReturnType<typeof resolveVnConfigs>, history: VnMessage[]): string {
  const character = loadCharacters().find((c) => c.id === characterId);
  // 時間欄位每次讀出來可能不同，不算改過
  return JSON.stringify(
    [configs, character?.name, character?.persona, character?.personality, resolveUserIdentity(characterId, "vn"), history.map(message => [message.id, message.rawContent])],
    (key, value) => key === "updatedAt" || key === "createdAt" ? undefined : value,
  );
}

const CORRECTION = /更正|作廢|取消|不算數|改成|改為|改到|改在|改約|換成|不要再|別再/g;

/** 前文塞不下時留的原話：說出口的和做的分開寫，純切景不算；太長被截掉的最後一次更正補回來 */
function vnKeptWords(message: { role?: string; content: string }, userName: string): string | undefined {
  if (message.role !== "user") return undefined;
  const tagged = /<scene\b/i.test(message.content);
  const frames = tagged ? parseVnResponse(message.content).frames : [];
  const quote = (text: string): string | undefined => {
    const words = keptWords({ role: "user", content: text }, userName, true);
    const at = [...text.matchAll(CORRECTION)].at(-1)?.index;
    if (!words || at === undefined || words.includes(text.slice(at, at + 12))) return words;
    const from = Math.max(0, at - 20), to = Math.min(text.length, at + 40);
    return `${words}（後來又說：…${clipTail(clipText(text, to), to - from)}…）`;
  };
  if (!tagged) return quote(message.content);
  const said = frames.filter(frame => frame.speaker).map(frame => frame.text).join(" ");
  const did = frames.filter(frame => !frame.speaker && frame.text).map(frame => frame.text).join(" ");
  const parts = [said && quote(said), did && quote(did)?.replace(`${userName}說：`, `${userName}的舉動（不是說出口的話）：`)].filter(Boolean);
  return parts.length ? parts.join("；") : undefined;
}

/** 總結只看旁白和對白：<scene> 這類標籤與沒選的選項拿掉，免得抄進摘要 */
function plainVnText(raw: string): string {
  // 標籤換成換行，前後兩幕的字才不會黏成一句
  return decodeXmlEntities(raw.replace(/<options\b[^>]*>[\s\S]*?(?:<\/options>|$)/gi, "").replace(/<\/?(?:content|scene)\b[^>]*>/gi, "\n")).replace(/\n\s*\n/g, "\n").trim();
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
  assertCharacterHere(characterId);
  assertOwnHistory(characterId, messages);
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
    return `${role}: ${plainVnText(m.role === "assistant" ? dropStoryDraft(m.rawContent) : m.rawContent)}`;
  });

  const prompt = [
    resolvedPrompt,
    "",
    lines.join("\n\n"),
  ].join("\n");

  const result = await simpleLLMCall(apiConfig, [{ role: "user", content: withPlainTaiwan(prompt) }], {
    temperature: 0.3,
    // 思考型模型會先用掉一部分，500 常把總結結尾切掉
    max_tokens: 2000,
  });

  if (result.error || !result.content) {
    throw new ChatEngineError(result.error || "章節總結生成失敗");
  }
  if (result.wasTruncated) throw new ChatEngineError("總結沒收完整，這次沒有存，可以再按一次");

  // 存成記憶的只要文字：外層的 ``` 和 <content> 不要
  // 有 <summary> 就只收裡面的字，標籤外的選項之類不能寫進記憶
  const reply = stripVnThinking(unwrapModelFence(result.content));
  const tagged = [...reply.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi)].map(match => match[1]);
  const summary = (tagged.length ? tagged.join("\n") : reply.replace(/<options\b[^>]*>[\s\S]*?(?:<\/options>|$)/gi, ""))
    .replace(/<\/?(?:content|scene|summary)\b[^>]*>/gi, "").trim();
  if (!summary) throw new ChatEngineError("總結是空白的，這次沒有存，可以再按一次");
  return summary;
}
