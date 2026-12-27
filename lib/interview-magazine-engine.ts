import { effectiveLengthLimit, LENGTH_MAX, lengthLimitText } from "./length-limits";
import { unwrapModelFence } from "./model-wrap";
import { llmCutReason } from "./llm-cut";
import { looksLikeJson, parseLlmJson } from "./llm-json";
import { nextPaint } from "./next-paint";

import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import type { UserIdentity } from "@/components/settings/user-identity";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { MacroEngine } from "./macro-engine";
import { normalizeUserNameToMacro } from "./user-macro";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { loadMemoryConfig } from "./memory-storage";
import { prepareShortTermContext } from "./short-term-assembler";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadUserIdentities,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { loadInterviewHostPrompt, loadInterviewMemoryPrompt } from "./interview-magazine-storage";
import {
  INTERVIEW_MAGAZINE_APP_ID,
  INTERVIEW_MAGAZINE_HOST_NAME,
  type InterviewArticle,
  type InterviewCharacterSnapshot,
  type InterviewGuestSnapshot,
  type InterviewMessage,
  type InterviewUserSnapshot,
  type InterviewWorldBookSnapshot,
} from "./interview-magazine-types";

type InterviewGuestContext = {
  character: Character;
  characterSnapshot: InterviewCharacterSnapshot;
  worldBooks: WorldBookConfig[];
  worldBookSnapshot: InterviewWorldBookSnapshot[];
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
};

type InterviewContext = {
  guests: InterviewGuestContext[];
  primaryGuest: InterviewGuestContext;
  character: Character;
  characterSnapshot: InterviewCharacterSnapshot;
  userIdentity: UserIdentity | null;
  userSnapshot: InterviewUserSnapshot | null;
  userName: string;
  guestNames: string[];
  guestListText: string;
  worldBooks: WorldBookConfig[];
  worldBookSnapshot: InterviewWorldBookSnapshot[];
  guestSnapshots: InterviewGuestSnapshot[];
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
};

type HostQuestionResult = {
  intro?: string;
  question: string;
  targetGuest?: string;
  targetCharacterId?: string;
};

const HOST_INCOMPLETE = "主持人這次沒寫完整，再試一次。";
/** 停在半路：JSON 有好好收尾的照收，沒收尾的當成沒寫完 */
const stoppedMidway = (raw: string, finish: string | undefined): boolean => Boolean(llmCutReason(finish)) && !/\}\s*(?:`{3}\s*)?$/.test(raw.trim());

/** 一段最多留多少字：原本 420；自己填了字數就跟著放寬，免得寫好的被切掉 */
const articleParagraphCap = () => { const own = effectiveLengthLimit("interview"); return own ? Math.max(420, own.maxChars ?? LENGTH_MAX) : 420; };

/** 專欄要幾段、幾題、能不能放大字引語：照這次實際錄到的，不逼模型補沒問過的題、沒說過的話 */
function articleSizeLines(transcript: InterviewMessage[]): string[] {
  let answered = 0;
  let asked = false;
  let longest = 0;
  for (const message of transcript) {
    if (message.role === "host") { if (message.kind === "question") asked = true; continue; }
    if (asked) { answered += 1; asked = false; }
    if (message.role === "character") longest = Math.max(longest, message.content.trim().length);
  }
  const own = lengthLimitText("interview");
  return [
    own
      ? `- body：全部段落合計寫${own}，最多 5 段。允許場景描寫、作者觀察、自然引用原話；禁止為了湊字數寫實錄裡沒有的事。`
      : answered >= 3
      ? "- body：3-5 段，每段 90-180 字。允許場景描寫、作者觀察、自然引用原話。"
      : "- body：1-3 段，每段 90-180 字。允許場景描寫、作者觀察、自然引用原話。這次錄得不多，寫到實錄有的為止。",
    longest >= 12
      ? "- pullQuote：從嘉賓回答中抽一句 12-36 字的大字引語；多人時優先選最能代表本期主題的一句。"
      : "- pullQuote：嘉賓這次的話都很短，留空字串 \"\"。",
    answered >= 3
      ? "- qa：精選 3 條 Q&A，問題簡短，回答 30-80 字。"
      : answered > 0
        ? `- qa：實錄裡只有 ${answered} 題有回答，最多寫 ${answered} 條。問題簡短，回答照原話，原話短就寫短的。`
        : "- qa：實錄裡還沒有回答過的題目，給空陣列 []。",
  ];
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function cleanArray(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => cleanText(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

/** 主持人的問題：讀不到 JSON 但直接寫成一句話時，那句話就是問題 */
export function parseHostQuestion(raw: string): HostQuestionResult | null {
  const parsed = parseLlmJson(raw);
  if (parsed && !Array.isArray(parsed)) return parsed as HostQuestionResult;
  const plain = cleanText(unwrapModelFence(raw.replace(/<think>[\s\S]*?<\/think>/gi, "")), 240);
  return plain && !looksLikeJson(raw) ? { question: plain } : null;
}

export function makeInterviewMessage(
  role: InterviewMessage["role"],
  content: string,
  options?: Pick<InterviewMessage, "kind" | "target" | "targetCharacterId" | "targetCharacterName" | "speakerCharacterId" | "speakerName">,
): InterviewMessage {
  return {
    id: createId("imsg"),
    role,
    content,
    kind: options?.kind,
    target: options?.target,
    targetCharacterId: options?.targetCharacterId,
    targetCharacterName: options?.targetCharacterName,
    speakerCharacterId: options?.speakerCharacterId,
    speakerName: options?.speakerName,
    createdAt: new Date().toISOString(),
  };
}

function joinChineseNames(names: string[]): string {
  const cleaned = names.map((name) => name.trim()).filter(Boolean);
  if (cleaned.length === 0) return "嘉賓";
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length === 2) return `${cleaned[0]}和${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join("、")}和${cleaned[cleaned.length - 1]}`;
}

function normalizeCharacterIds(characterIds: string | string[]): string[] {
  const source = Array.isArray(characterIds) ? characterIds : [characterIds];
  return [...new Set(source.map((id) => id.trim()).filter(Boolean))];
}

export function formatInterviewTranscript(
  messages: InterviewMessage[],
  characterName: string,
  userName: string,
  characterNameById?: Record<string, string>,
): string {
  if (messages.length === 0) return "（暫無採訪實錄）";
  return messages
    .map((message) => {
      if (message.role === "host") return `主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}：${message.content}`;
      if (message.role === "character") {
        const speakerName = message.speakerName
          || (message.speakerCharacterId ? characterNameById?.[message.speakerCharacterId] : undefined)
          || characterName;
        return `${speakerName}：${message.content}`;
      }
      return `${userName}：${message.content}`;
    })
    .join("\n");
}

function snapshotCharacter(character: Character): InterviewCharacterSnapshot {
  return {
    id: character.id,
    name: character.name,
    avatar: character.avatar,
    persona: character.persona ?? "",
    personality: character.personality,
    tags: character.tags ?? [],
  };
}

function snapshotUserIdentity(identity: UserIdentity | null): InterviewUserSnapshot | null {
  if (!identity) return null;
  return {
    name: identity.name,
    gender: identity.gender,
    age: identity.age,
    occupation: identity.occupation,
    bio: identity.bio,
    customSettings: identity.customSettings,
  };
}

function resolveInterviewUserIdentity(characterIds: string[], userIdentityId?: string): UserIdentity | null {
  const identities = loadUserIdentities();
  if (identities.length === 0) return null;
  if (userIdentityId) {
    return identities.find((identity) => identity.id === userIdentityId) || identities[0];
  }
  const resolved = characterIds
    .map((characterId) => resolveUserIdentity(characterId, INTERVIEW_MAGAZINE_APP_ID))
    .filter(Boolean) as UserIdentity[];
  const uniqueIds = new Set(resolved.map((identity) => identity.id));
  if (resolved.length > 0 && uniqueIds.size === 1) return resolved[0];
  return identities[0];
}

function formatCharacterCard(snapshot: InterviewCharacterSnapshot): string {
  return [
    `姓名：${snapshot.name}`,
    `人設：${snapshot.persona || "（未填寫）"}`,
    `性格：${snapshot.personality || "（未填寫）"}`,
    `標籤：${snapshot.tags.length > 0 ? snapshot.tags.join("、") : "（無）"}`,
  ].join("\n");
}

function formatUserSnapshot(snapshot: InterviewUserSnapshot | null): string {
  if (!snapshot) return "（未提供共同受訪者資料）";
  return [
    `姓名：${snapshot.name || "使用者"}`,
    snapshot.gender ? `性別：${snapshot.gender}` : "",
    snapshot.age ? `年齡：${snapshot.age}` : "",
    snapshot.occupation ? `職業：${snapshot.occupation}` : "",
    snapshot.bio ? `簡介：${snapshot.bio}` : "",
    snapshot.customSettings ? `補充設定：${snapshot.customSettings}` : "",
  ].filter(Boolean).join("\n") || "（未提供共同受訪者資料）";
}

function snapshotWorldBooks(worldBooks: WorldBookConfig[]): InterviewWorldBookSnapshot[] {
  return filterActiveWorldBooks(worldBooks).map((book) => ({
    id: book.id,
    name: book.name,
    entries: (book.entries || [])
      .filter((entry) => !entry.disable)
      .map((entry) => ({
        key: entry.key,
        comment: entry.comment,
        content: entry.content,
      })),
  }));
}

function formatWorldBooks(snapshot: InterviewWorldBookSnapshot[]): string {
  if (snapshot.length === 0) return "（未提供補充資料）";
  const lines: string[] = [];
  for (const book of snapshot) {
    lines.push(`【${book.name}】`);
    if (book.entries.length === 0) {
      lines.push("（無啟用詞條）");
      continue;
    }
    book.entries.forEach((entry, index) => {
      lines.push(`${index + 1}. 關鍵詞：${entry.key || "（無）"}`);
      if (entry.comment) lines.push(`說明：${entry.comment}`);
      lines.push(`內容：${entry.content}`);
    });
  }
  return lines.join("\n");
}

export function loadInterviewContext(characterId: string): InterviewContext {
  return loadInterviewContextForGuests([characterId]);
}

export function loadInterviewContextForGuests(characterIds: string[], userIdentityId?: string): InterviewContext {
  const ids = normalizeCharacterIds(characterIds);
  if (ids.length === 0) throw new ChatEngineError("請選擇至少一位有效角色。");
  const allCharacters = loadCharacters();
  const bindings = loadBindingConfig();
  const presets = loadPresets();
  const apiConfigs = loadApiConfigs();
  const allWorldBooks = loadWorldBooks();
  const allRegexes = loadRegexes();
  const guests = ids.map((id) => {
    const character = allCharacters.find((item) => item.id === id);
    if (!character) throw new ChatEngineError("這一期的受訪角色已經被刪除，沒辦法接著錄，也沒辦法成刊。");

    const slot = resolveBinding(bindings, id, INTERVIEW_MAGAZINE_APP_ID);
    if (!slot.apiConfigId) {
      throw new ChatEngineError(`未給「在場」綁定 ${character.name} 的 API 配置。`);
    }

    const apiConfig = apiConfigs.find((config) => config.id === slot.apiConfigId);
    if (!apiConfig) throw new ChatEngineError(`找不到 ${character.name} 的「在場」API 配置。`);

    let preset = slot.presetId ? presets.find((entry) => entry.id === slot.presetId) ?? null : null;
    if (!preset) preset = presets.find((entry) => entry.builtIn) ?? null;

    const worldBooks = (slot.worldBookIds || [])
      .map((bookId) => allWorldBooks.find((book) => book.id === bookId))
      .filter(Boolean) as WorldBookConfig[];

    const regexes = (slot.regexIds || [])
      .map((regexId) => allRegexes.find((group) => group.id === regexId))
      .filter(Boolean) as RegexConfig[];

    return {
      character,
      characterSnapshot: snapshotCharacter(character),
      worldBooks,
      worldBookSnapshot: snapshotWorldBooks(worldBooks),
      apiConfig,
      preset,
      regexes,
    };
  });

  const primaryGuest = guests[0];
  const userIdentity = resolveInterviewUserIdentity(ids, userIdentityId);
  const userSnapshot = snapshotUserIdentity(userIdentity);
  const guestNames = guests.map((guest) => guest.character.name);
  const guestSnapshots = guests.map((guest) => ({
    characterId: guest.character.id,
    characterName: guest.character.name,
    characterSnapshot: guest.characterSnapshot,
    worldBookSnapshot: guest.worldBookSnapshot,
  }));

  return {
    guests,
    primaryGuest,
    character: primaryGuest.character,
    characterSnapshot: primaryGuest.characterSnapshot,
    userIdentity,
    userSnapshot,
    userName: userSnapshot?.name || "使用者",
    guestNames,
    guestListText: joinChineseNames(guestNames),
    worldBooks: primaryGuest.worldBooks,
    worldBookSnapshot: primaryGuest.worldBookSnapshot,
    guestSnapshots,
    apiConfig: primaryGuest.apiConfig,
    preset: primaryGuest.preset,
    regexes: primaryGuest.regexes,
  };
}

function getCharacterNameMap(context: InterviewContext): Record<string, string> {
  return Object.fromEntries(context.guests.map((guest) => [guest.character.id, guest.character.name]));
}

function findGuestContext(context: InterviewContext, characterId: string): InterviewGuestContext {
  return context.guests.find((guest) => guest.character.id === characterId) || context.primaryGuest;
}

function resolveTargetGuest(context: InterviewContext, rawTarget?: string, fallbackCharacterId?: string): InterviewGuestContext {
  const target = rawTarget?.trim();
  if (target) {
    const exact = context.guests.find((guest) => guest.character.id === target || guest.character.name === target);
    if (exact) return exact;
    const fuzzy = context.guests.find((guest) => target.includes(guest.character.name) || guest.character.name.includes(target));
    if (fuzzy) return fuzzy;
  }
  if (fallbackCharacterId) {
    const fallback = context.guests.find((guest) => guest.character.id === fallbackCharacterId);
    if (fallback) return fallback;
  }
  return context.primaryGuest;
}

function getOtherGuestNames(context: InterviewContext, currentCharacterId: string): string {
  const names = context.guests
    .filter((guest) => guest.character.id !== currentCharacterId)
    .map((guest) => guest.character.name);
  return names.length > 0 ? joinChineseNames(names) : "無";
}

function formatGuestCards(context: InterviewContext): string {
  return context.guests
    .map((guest, index) => [
      `【嘉賓 ${index + 1}：${guest.character.name}】`,
      formatCharacterCard(guest.characterSnapshot),
    ].join("\n"))
    .join("\n\n");
}

function formatGuestWorldBooks(context: InterviewContext): string {
  if (context.guests.every((guest) => guest.worldBookSnapshot.length === 0)) return "（未提供補充資料）";
  return context.guests
    .map((guest) => [
      `【${guest.character.name} 的補充資料】`,
      formatWorldBooks(guest.worldBookSnapshot),
    ].join("\n"))
    .join("\n\n");
}

function buildHostBriefing(params: {
  context: InterviewContext;
  theme: string;
  phase: string;
  transcript: InterviewMessage[];
}): string {
  const { context, theme, phase, transcript } = params;
  return [
    "<interview_briefing>",
    `本期主題：${theme}`,
    `當前採訪階段：${phase}`,
    `本期嘉賓：${context.guestListText}`,
    `共同受訪者：${context.userName}`,
    "",
    "<guest_reference>",
    formatGuestCards(context),
    "</guest_reference>",
    "",
    "<guest_background>",
    formatGuestWorldBooks(context),
    "</guest_background>",
    "",
    "<user_profile>",
    formatUserSnapshot(context.userSnapshot),
    "</user_profile>",
    "",
    "<transcript>",
    formatInterviewTranscript(transcript, context.character.name, context.userName, getCharacterNameMap(context)),
    "</transcript>",
    "</interview_briefing>",
  ].join("\n");
}

async function callHostJson<T>(context: InterviewContext, systemPrompt: string, userPrompt: string, parse: (raw: string) => unknown = parseLlmJson): Promise<T | null> {
  let finish: string | undefined;
  const raw = await sendLLMRequest(
    context.apiConfig,
    null,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    [],
    { characterName: INTERVIEW_MAGAZINE_HOST_NAME, userName: context.userName },
    { skipOutputRegex: true, appId: INTERVIEW_MAGAZINE_APP_ID, onFinishReason: (reason) => { finish = reason; } },
  );
  if (stoppedMidway(raw, finish)) throw new ChatEngineError("這次沒收完整，先留著目前錄到的，可以再試一次。");
  return parse(raw) as T | null;
}

function expandInterviewPromptMacros(prompt: string, context: InterviewContext): string {
  const engine = new MacroEngine(context.character.name, context.userName);
  engine.interviewGuests = context.guestListText;
  engine.interviewGuestCount = String(context.guests.length);
  engine.interviewCurrentGuest = context.character.name;
  engine.interviewOtherGuests = getOtherGuestNames(context, context.character.id);
  return engine.expand(prompt);
}

function expandMemoryPromptMacros(prompt: string, context: InterviewContext): string {
  const literalUserMacro = "__INTERVIEW_LITERAL_USER_MACRO__";
  return expandInterviewPromptMacros(
    prompt.replace(/\{\{\s*user\s*\}\}/gi, literalUserMacro),
    context,
  ).replaceAll(literalUserMacro, "{{user}}");
}

function buildHostSystemPrompt(context: InterviewContext, lines: string[]): string {
  return [
    expandInterviewPromptMacros(loadInterviewHostPrompt(), context),
    "",
    ...lines,
    "所有文字都用台灣繁體中文，用詞照台灣習慣。",
    "輸出必須是 JSON，不要 markdown，不要解釋。",
  ].join("\n");
}

export async function generateHostOpening(
  theme: string,
  characterIds: string | string[],
  userIdentityId?: string,
): Promise<{ context: InterviewContext; intro: string; question: string; targetCharacterId: string; targetCharacterName: string }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(characterIds), userIdentityId);
  const briefing = buildHostBriefing({ context, theme, phase: "開場，主持人需要介紹本期主題並向嘉賓發出第一問", transcript: [] });
  const result = await callHostJson<HostQuestionResult>(
    context,
    buildHostSystemPrompt(context, [
      "當前任務：為本期採訪開場，並向嘉賓提出第一問。",
      "你不扮演嘉賓，也不替使用者回答。你只負責做足功課、提出有現場感和人物縱深的問題。",
    ]),
    [
      briefing,
      "",
      "請生成開場：",
      "- intro：30-60 字，像雜誌影片欄目的開場白，點出本期主題、嘉賓和共同受訪者。",
      "- question：第一個問嘉賓的問題，35-70 字，具體、鋒利、不套話。",
      `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${context.guestNames.join("、")}。`,
      "",
      '返回格式：{"intro":"...","question":"...","targetGuest":"..."}',
    ].join("\n"),
    parseHostQuestion,
  );
  const targetGuest = resolveTargetGuest(context, result?.targetCharacterId || result?.targetGuest);
  const question = cleanText(result?.question, 220);
  // 沒讀到問題就說沒寫成，不拿內建句子頂替（這次已經算了一次，要讓她知道）
  if (!question) throw new ChatEngineError(HOST_INCOMPLETE);

  return {
    context,
    intro: cleanText(result?.intro, 220) || `歡迎來到《在場》。本期主題是「${theme}」，我們從一個無法繞開的細節開始。`,
    question,
    targetCharacterId: targetGuest.character.id,
    targetCharacterName: targetGuest.character.name,
  };
}

export async function generateHostQuestion(params: {
  theme: string;
  characterIds: string | string[];
  userIdentityId?: string;
  transcript: InterviewMessage[];
  target: "character" | "user";
  phase: string;
  fallbackTargetCharacterId?: string;
}): Promise<{ question: string; targetCharacterId?: string; targetCharacterName?: string }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const fallbackGuest = resolveTargetGuest(context, undefined, params.fallbackTargetCharacterId);
  const targetLabel = params.target === "character" ? fallbackGuest.character.name : context.userName;
  const briefing = buildHostBriefing({
    context,
    theme: params.theme,
    phase: params.phase,
    transcript: params.transcript,
  });
  const result = await callHostJson<HostQuestionResult>(
    context,
    buildHostSystemPrompt(context, [
      "當前任務：根據嘉賓材料和已有實錄自然追問。",
      "問題要推動對談，不要總結，不要代答。",
    ]),
    [
      briefing,
      "",
      params.target === "character"
        ? `請提出下一問，提問對象需要是本期嘉賓之一。預設可問：${targetLabel}。`
        : `請提出下一問，提問對象：${targetLabel}。`,
      "- 問題必須自然承接上一輪回答。",
      "- 30-70 字。",
      "- 避免“你怎麼看”“有什麼感受”這類泛問。",
      params.target === "user" ? "- 向使用者提問時，要把嘉賓剛才的話轉成使用者可回應的個人經驗或判斷。" : "- 向嘉賓提問時，要把使用者剛才的話拋回給嘉賓，製造真正的對談。",
      params.target === "character" ? `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${context.guestNames.join("、")}。` : "",
      "",
      params.target === "character"
        ? '返回格式：{"question":"...","targetGuest":"..."}'
        : '返回格式：{"question":"..."}',
    ].join("\n"),
    parseHostQuestion,
  );
  const question = cleanText(result?.question, 240);
  if (!question) throw new ChatEngineError(HOST_INCOMPLETE);
  const targetGuest = params.target === "character"
    ? resolveTargetGuest(context, result?.targetCharacterId || result?.targetGuest, params.fallbackTargetCharacterId)
    : undefined;
  return {
    question,
    targetCharacterId: targetGuest?.character.id,
    targetCharacterName: targetGuest?.character.name,
  };
}

export async function generateCharacterInterviewAnswer(params: {
  theme: string;
  characterIds: string | string[];
  characterId: string;
  userIdentityId?: string;
  question: string;
  transcript: InterviewMessage[];
  round: number;
  lastUserAnswer?: string;
}): Promise<string> {
  await nextPaint(); // 先讓「生成中」畫出來
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const guest = findGuestContext(context, params.characterId);
  const transcript = formatInterviewTranscript(params.transcript, guest.character.name, context.userName, getCharacterNameMap(context));
  const characterAnswerHistory = params.transcript
    .filter((message) => message.role === "character" && (!message.speakerCharacterId || message.speakerCharacterId === guest.character.id))
    .map((message) => message.content)
    .join("\n\n");

  // 嘉賓回答要帶自己的記憶（與共創同一套召回），不然被問到自己的經歷時什麼都想不起來。
  const memConfig = loadMemoryConfig();
  const recallQuery = [params.theme, params.question, params.lastUserAnswer || "", transcript.slice(-1500)]
    .filter(Boolean)
    .join("\n");
  const { recentBlocks, unifiedRecentItems } = prepareShortTermContext(
    guest.character.id,
    INTERVIEW_MAGAZINE_APP_ID,
    { history: [], userName: context.userName },
  );
  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(guest.character.id, recallQuery, memConfig).catch(() => null),
    retrieveCoreMemoriesForPrompt(guest.character.id, memConfig).catch(() => null),
  ]);

  const llmMessages = assemblePromptPayload({
    character: guest.character,
    history: [],
    preset: guest.preset,
    worldBooks: guest.worldBooks,
    regexes: guest.regexes,
    userIdentity: context.userIdentity,
    appId: INTERVIEW_MAGAZINE_APP_ID,
    appTags: ["interview_magazine", "answer"],
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    recentBlocks,
    unifiedRecentItems,
    worldBookActivationContext: `${params.theme}\n${params.question}\n${transcript}`,
    interviewTheme: params.theme,
    interviewHostName: INTERVIEW_MAGAZINE_HOST_NAME,
    interviewGuests: context.guestListText,
    interviewGuestCount: String(context.guests.length),
    interviewCurrentGuest: guest.character.name,
    interviewOtherGuests: getOtherGuestNames(context, guest.character.id),
    interviewQuestion: params.question,
    interviewTranscript: transcript,
    interviewPhase: "嘉賓回答主持人問題",
    interviewRound: String(params.round),
    interviewUserAnswer: params.lastUserAnswer || "",
    interviewCharacterAnswerHistory: characterAnswerHistory,
  });

  let finish: string | undefined;
  const raw = await sendLLMRequest(
    guest.apiConfig,
    guest.preset,
    llmMessages,
    guest.regexes,
    { characterName: guest.character.name, userName: context.userName },
    { appId: INTERVIEW_MAGAZINE_APP_ID, appTags: ["interview_magazine", "answer"], onFinishReason: (reason) => { finish = reason; } },
  );
  if (llmCutReason(finish)) throw new ChatEngineError("嘉賓這次話沒說完，先留著目前錄到的，可以再試一次。");

  const answer = unwrapModelFence(raw);
  // 照主持人的格式回（一段 JSON）就不是嘉賓的話：說沒答成，讓她重試
  if (/^\s*\{[\s\S]*"(?:question|intro|targetGuest)"\s*:/.test(answer)) throw new ChatEngineError("嘉賓這次沒有好好回答，請再試一次。");
  return cleanText(answer, 1000) || "（沉默了一會兒）這個問題，我需要從一個很小的地方說起。";
}

export async function previewInterviewMagazinePromptPayload(params: {
  theme: string;
  characterIds: string | string[];
  mode: "opening" | "host" | "answer" | "article";
  transcript?: InterviewMessage[];
  question?: string;
  issueNumber?: number;
  userIdentityId?: string;
}): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const transcript = params.transcript ?? [];
  if (params.mode === "opening") {
    const briefing = buildHostBriefing({
      context,
      theme: params.theme,
      phase: "開場，主持人需要介紹本期主題並向嘉賓發出第一問",
      transcript: [],
    });
    const messages: LLMMessage[] = [
      {
        role: "system",
        content: buildHostSystemPrompt(context, [
          "當前任務：為本期採訪開場，並向嘉賓提出第一問。",
          "你不扮演嘉賓，也不替使用者回答。你只負責做足功課、提出有現場感和人物縱深的問題。",
        ]),
      },
      {
        role: "user",
        content: [
          briefing,
          "",
          "請生成開場：",
          "- intro：30-60 字，像雜誌影片欄目的開場白，點出本期主題、嘉賓和共同受訪者。",
          "- question：第一個問嘉賓的問題，35-70 字，具體、鋒利、不套話。",
          `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${context.guestNames.join("、")}。`,
          "",
          '返回格式：{"intro":"...","question":"...","targetGuest":"..."}',
        ].join("\n"),
      },
    ];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "在場主持人·開場",
      model: context.apiConfig.defaultModel,
      presetName: "(無預設)",
    };
  }
  if (params.mode === "host") {
    const fallbackGuest = resolveTargetGuest(context, undefined);
    const briefing = buildHostBriefing({
      context,
      theme: params.theme,
      phase: "預覽主持人下一問",
      transcript,
    });
    const messages: LLMMessage[] = [
      {
        role: "system",
        content: buildHostSystemPrompt(context, [
          "當前任務：根據嘉賓材料和已有實錄自然追問。",
          "問題要推動對談，不要總結，不要代答。",
        ]),
      },
      {
        role: "user",
        content: [
          briefing,
          "",
          `請提出下一問，提問對象需要是本期嘉賓之一。預設可問：${fallbackGuest.character.name}。`,
          "- 問題必須自然承接上一輪回答。",
          "- 30-70 字。",
          "- 避免“你怎麼看”“有什麼感受”這類泛問。",
          "- 向嘉賓提問時，要把使用者剛才的話拋回給嘉賓，製造真正的對談。",
          `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${context.guestNames.join("、")}。`,
          "",
          '返回格式：{"question":"...","targetGuest":"..."}',
        ].join("\n"),
      },
    ];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "在場主持人",
      model: context.apiConfig.defaultModel,
      presetName: "(無預設)",
    };
  }
  if (params.mode === "article") {
    const briefing = buildHostBriefing({
      context,
      theme: params.theme,
      phase: "採訪結束，編輯部將實錄整理為雜誌專欄",
      transcript,
    });
    const memoryPrompt = expandMemoryPromptMacros(loadInterviewMemoryPrompt(), context);
    const messages: LLMMessage[] = [
      {
        role: "system",
        content: buildHostSystemPrompt(context, [
          "當前任務：以主編視角將採訪實錄整理成中文雜誌專欄。",
          "你不新增使用者事實，不編造參考材料以外的背景。",
        ]),
      },
      {
        role: "user",
        content: [
          briefing,
          "",
          `本期刊號：${params.issueNumber ?? 1}`,
          "請撰寫一篇雜誌專欄：",
          "- title：4-10 字中文主標題，凝練有記憶點。",
          "- subtitle：18-40 字副標題，像 deck，不要空泛。",
          ...articleSizeLines(transcript),
          "- memorySummary：根據下方“訪談記憶摘要提示詞”生成短期記憶摘要，只寫摘要正文。",
          "- memorySummary 中凡是指代共同受訪者或使用者本人時，必須寫作 {{user}}，不要寫具體姓名。",
          "",
          "<memory_summary_instruction>",
          memoryPrompt,
          "</memory_summary_instruction>",
          "",
          '返回格式：{"title":"...","subtitle":"...","body":["..."],"pullQuote":"...","qa":[{"q":"...","a":"..."}],"memorySummary":"..."}',
        ].join("\n"),
      },
    ];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "在場主編·專欄",
      model: context.apiConfig.defaultModel,
      presetName: "(無預設)",
    };
  }

  const guest = context.primaryGuest;
  const transcriptText = formatInterviewTranscript(transcript, context.character.name, context.userName, getCharacterNameMap(context));
  const llmMessages = assemblePromptPayload({
    character: guest.character,
    history: [],
    preset: guest.preset,
    worldBooks: guest.worldBooks,
    regexes: guest.regexes,
    userIdentity: context.userIdentity,
    appId: INTERVIEW_MAGAZINE_APP_ID,
    appTags: ["interview_magazine", "answer"],
    worldBookActivationContext: `${params.theme}\n${params.question || "請談談你此刻最想回應的問題。"}\n${transcriptText}`,
    interviewTheme: params.theme,
    interviewHostName: INTERVIEW_MAGAZINE_HOST_NAME,
    interviewGuests: context.guestListText,
    interviewGuestCount: String(context.guests.length),
    interviewCurrentGuest: guest.character.name,
    interviewOtherGuests: getOtherGuestNames(context, guest.character.id),
    interviewQuestion: params.question || "請談談你此刻最想回應的問題。",
    interviewTranscript: transcriptText,
    interviewPhase: "嘉賓回答主持人問題",
    interviewRound: "1",
    interviewUserAnswer: "",
    interviewCharacterAnswerHistory: "",
  });
  return {
    messages: previewMessagesForApi(guest.apiConfig, guest.preset, llmMessages),
    characterName: `在場:${guest.character.name}`,
    model: guest.apiConfig.defaultModel,
    presetName: guest.preset?.name ?? "內建預設",
  };
}

export async function composeInterviewArticle(params: {
  theme: string;
  characterIds: string | string[];
  userIdentityId?: string;
  transcript: InterviewMessage[];
  issueNumber: number;
}): Promise<{ context: InterviewContext; article: InterviewArticle }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const briefing = buildHostBriefing({
    context,
    theme: params.theme,
    phase: "採訪結束，編輯部將實錄整理為雜誌專欄",
    transcript: params.transcript,
  });
  const memoryPrompt = expandMemoryPromptMacros(loadInterviewMemoryPrompt(), context);
  const result = await callHostJson<Partial<InterviewArticle>>(
    context,
    buildHostSystemPrompt(context, [
      "當前任務：以主編視角將採訪實錄整理成中文雜誌專欄。",
      "你不新增使用者事實，不編造參考材料以外的背景。",
    ]),
    [
      briefing,
      "",
      `本期刊號：${params.issueNumber}`,
      "請撰寫一篇雜誌專欄：",
      "- title：4-10 字中文主標題，凝練有記憶點。",
      "- subtitle：18-40 字副標題，像 deck，不要空泛。",
      ...articleSizeLines(params.transcript),
      "- memorySummary：根據下方“訪談記憶摘要提示詞”生成短期記憶摘要，只寫摘要正文。",
      "- memorySummary 中凡是指代共同受訪者或使用者本人時，必須寫作 {{user}}，不要寫具體姓名。",
      "",
      "<memory_summary_instruction>",
      memoryPrompt,
      "</memory_summary_instruction>",
      "",
      '返回格式：{"title":"...","subtitle":"...","body":["..."],"pullQuote":"...","qa":[{"q":"...","a":"..."}],"memorySummary":"..."}',
    ].join("\n"),
  );

  // 解析不出內容就當失敗，讓使用者重試；不能拿罐頭文字當成文章或寫進記憶。
  if (!result || cleanArray(result.body, 5, articleParagraphCap()).length === 0) {
    throw new ChatEngineError("文章沒有生成成功，請再試一次。");
  }

  const fallbackTitle = params.theme.slice(0, 10) || "未命名訪談";
  const article: InterviewArticle = {
    title: cleanText(result?.title, 40) || fallbackTitle,
    subtitle: cleanText(result?.subtitle, 90),
    body: cleanArray(result?.body, 5, articleParagraphCap()),
    pullQuote: cleanText(result?.pullQuote, 80),
    qa: Array.isArray(result?.qa)
      ? result!.qa!.map((item) => ({
        q: cleanText((item as Record<string, unknown>).q, 140),
        a: cleanText((item as Record<string, unknown>).a, 220),
      })).filter((item) => item.q && item.a).slice(0, 3)
      : [],
    memorySummary: normalizeUserNameToMacro(cleanText(result?.memorySummary, 360), context.userName),
  };

  // 模型沒給記憶摘要時就留空，不寫編出來的記憶。
  return { context, article };
}
