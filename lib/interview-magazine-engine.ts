import { effectiveLengthLimit, LENGTH_MAX, lengthDemandText } from "./length-limits";
import { toneAfter, toneRule } from "./tone-rule";
import { foldProseInline } from "./prompt-fold";
import { unwrapModelFence } from "./model-wrap";
import { llmCutReason } from "./llm-cut";
import { houseProse, titledProse } from "./house-prose";
import { appStyleRule, savedAppStyle } from "./app-styles";
import { PLAIN_TALK_RULE, withBodyNumbers } from "./plain-talk";
import { looksLikeJson, parseLlmJson } from "./llm-json";
import { nextPaint } from "./next-paint";
import { clipText } from "./clip-text";
import { restedBlock } from "./rested-topics";
import { assertCharacterHere, isCharacterGone } from "./gone";
import { parseGroupChatResponse } from "./group-chat-engine";
import { AGREED, answerOf, conflictWith, sharedLength, sharesMatter, withoutDates } from "./memory-stance";
import { entryInScenes, rememberActivationItems, scenesForTags } from "./worldbook-scenes";

import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import type { UserIdentity } from "@/components/settings/user-identity";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { assemblePromptPayload, worldBookMatcher, type LLMMessage } from "./llm-prompt-assembler";
import { tidyHostSystem } from "./prompt-once-more";
import { banSpeakingForUser, speakForUserBanFor } from "./not-for-user";
import { buildAiSelfGroupBlock, buildRealWorldGroupBlock } from "./real-world/prompt";
import { loadRealWorldSettings } from "./real-world/types";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { forSharedScene } from "./memory-private-scale";
import { recallForPreview } from "./prompt-preview-recall";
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
import { filterActiveWorldBooks, sharedBooks } from "./worldbook-groups";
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
const stoppedMidway = (raw: string, finish: string | undefined): boolean => Boolean(llmCutReason(finish)) && !(/\}\s*(?:`{3}\s*)?$/.test(raw.trim()) && bracketsClosed(raw));
/** 停在裡面某一層的 } 也像收尾：括號要成對才算寫完 */
function bracketsClosed(raw: string): boolean {
  const body = raw.slice(raw.search(/[{[]/), raw.lastIndexOf("}") + 1);
  try { JSON.parse(body); return true; } catch { /* 格式有小毛病的看括號數 */ }
  const count = (mark: string) => body.split(mark).length;
  return count("{") === count("}") && count("[") === count("]");
}

/** 一段最多留多少字：原本 420；自己填了字數就跟著放寬，免得寫好的被切掉 */
const articleParagraphCap = () => { const own = effectiveLengthLimit("interview"); return own ? Math.max(420, own.maxChars ?? LENGTH_MAX) : 420; };

/** 實錄裡有幾題有人回答、嘉賓最長一句幾個字（一個表情算一個字） */
function recordedSize(transcript: InterviewMessage[]): { answered: number; longest: number } {
  let answered = 0;
  let asked = false;
  let longest = 0;
  for (const message of transcript) {
    if (message.role === "host") { if (message.kind === "question") asked = true; continue; }
    if (asked) { answered += 1; asked = false; }
    if (message.role === "character") longest = Math.max(longest, [...message.content.trim()].length);
  }
  return { answered, longest };
}

const QA_ONLY_SAID = "q 用主持人問過的題目縮短，a 照回答的人的原話精簡，最多 80 字，原話短就寫短的。禁止編新題目，禁止替使用者或嘉賓寫沒說過的話；使用者沒回答的題目就不放，不夠就少放。";

/** 這句話是不是實錄裡有人說過的（精簡過也算）：兩個字兩個字比，一半以上要在同一則裡找得到 */
function wasSaid(text: string, lines: readonly string[]): boolean {
  const plain = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, "");
  const said = plain(text);
  if (said.length < 2) return lines.some((line) => said ? plain(line).includes(said) : line.trim() === text.trim());
  const pairs = Array.from({ length: said.length - 1 }, (_, i) => said.slice(i, i + 2));
  return lines.some((line) => { const whole = plain(line); return pairs.filter((pair) => whole.includes(pair)).length >= pairs.length / 2; });
}

/** 專欄要幾段、幾題、能不能放大字引語：照這次實際錄到的，不逼模型補沒問過的題、沒說過的話 */
function articleSizeLines(transcript: InterviewMessage[]): string[] {
  const { answered, longest } = recordedSize(transcript);
  const own = lengthDemandText("interview");
  return [
    own
      ? `- body：全部段落合計${own}，最多 5 段。允許場景描寫、作者觀察、自然引用原話；引號裡只能放實錄裡真的說過的話；禁止為了湊字數寫實錄裡沒有的事。`
      : answered >= 3
      ? "- body：3-5 段，每段 90-180 字。允許場景描寫、作者觀察、自然引用原話；引號裡只能放實錄裡真的說過的話。"
      : "- body：1-3 段，每段 90-180 字。允許場景描寫、作者觀察、自然引用原話；引號裡只能放實錄裡真的說過的話。這次錄得不多，寫到實錄有的為止。",
    longest >= 12
      ? "- pullQuote：從嘉賓回答中抽一句 12-36 字的大字引語；多人時優先選最能代表本期主題的一句。"
      : "- pullQuote：嘉賓這次的話都很短，留空字串 \"\"。",
    answered >= 3
      ? `- qa：從實錄裡真的問答過的挑最多 3 條。${QA_ONLY_SAID}`
      : answered > 0
        ? `- qa：實錄裡只有 ${answered} 題有回答，最多寫 ${answered} 條。${QA_ONLY_SAID}`
        : "- qa：實錄裡還沒有回答過的題目，給空陣列 []。",
  ];
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanText(value: unknown, maxLength: number): string {
  // 該是文字的地方給了物件：當成沒寫，不變成 [object Object]
  if (value && typeof value === "object") return "";
  return clipText(String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim(), maxLength);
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
  const plain = cleanText(unwrapModelFence(raw.replace(/<(think|thinking|thought|reasoning)>[\s\S]*?(?:<\/\1>|$)/gi, "")), 240);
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

/** 同名的嘉賓名字後面加的座位 */
const SEAT = /（嘉賓 \d+）$/;

export function formatInterviewTranscript(
  messages: InterviewMessage[],
  characterName: string,
  userName: string,
  characterNameById?: Record<string, string>,
): string {
  if (messages.length === 0) return "（暫無採訪實錄）";
  const seats = Object.entries(characterNameById ?? {});
  /** 同名的才加座位；沒有同名回空的，照舊用當時的名字 */
  const seated = (id: string | undefined): string => {
    const name = id ? characterNameById?.[id] : undefined;
    if (!name || SEAT.test(name)) return name ?? "";
    return seats.filter(([, other]) => other === name).length > 1 ? `${name}（嘉賓 ${seats.findIndex(([other]) => other === id) + 1}）` : "";
  };
  return messages
    .map((message) => {
      if (message.role === "host") return `主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}：${message.content}`;
      if (message.role === "character") {
        const speakerName = seated(message.speakerCharacterId) || message.speakerName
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
    // 選的那份刪掉了：不拿別份身分的資料頂替
    return identities.find((identity) => identity.id === userIdentityId) ?? null;
  }
  const resolved = characterIds
    .map((characterId) => resolveUserIdentity(characterId, INTERVIEW_MAGAZINE_APP_ID))
    .filter(Boolean) as UserIdentity[];
  const uniqueIds = new Set(resolved.map((identity) => identity.id));
  if (resolved.length > 0 && uniqueIds.size === 1) return resolved[0];
  return identities[0];
}

/** 主持人、編輯讀的卡片和世界書：{{char}}、{{user}} 照那份資料是誰的換好 */
function cardText(charName: string, userName: string): (text: string | undefined) => string {
  const engine = new MacroEngine(charName, userName);
  return (text) => text ? postProcessTrim(engine.expand(text.replace(/\{\{\s*(char|user)\s*\}\}/gi, (_whole, name: string) => `{{${name.toLowerCase()}}}`))).trim() : "";
}

function formatCharacterCard(snapshot: InterviewCharacterSnapshot, userName: string): string {
  const fill = cardText(snapshot.name, userName);
  return [
    `姓名：${snapshot.name}`,
    `人設：${fill(snapshot.persona) || "（未填寫）"}`,
    `性格：${fill(snapshot.personality) || "（未填寫）"}`,
    `標籤：${snapshot.tags.length > 0 ? snapshot.tags.join("、") : "（無）"}`,
  ].join("\n");
}

/** 主持人是外人：只給名字這類公開資料。簡介和補充設定是私下的事，給了就會被當成已知的事拿來問、代為轉述 */
function formatUserSnapshot(snapshot: InterviewUserSnapshot | null): string {
  if (!snapshot) return "（未提供共同受訪者資料）";
  return [
    `姓名：${snapshot.name || "使用者"}`,
    snapshot.gender ? `性別：${snapshot.gender}` : "",
    snapshot.age ? `年齡：${snapshot.age}` : "",
    snapshot.occupation ? `職業：${snapshot.occupation}` : "",
  ].filter(Boolean).join("\n") || "（未提供共同受訪者資料）";
}

function snapshotWorldBooks(worldBooks: WorldBookConfig[]): InterviewWorldBookSnapshot[] {
  // 跟嘉賓回答同一個場合：限定私聊、記憶整理用的條目不給主持人和編輯
  const scenes = scenesForTags([INTERVIEW_MAGAZINE_APP_ID]);
  return filterActiveWorldBooks(worldBooks).map((book) => ({
    id: book.id,
    name: book.name,
    entries: (book.entries || [])
      .filter((entry) => !entry.disable && entryInScenes(entry, scenes))
      .map((entry) => ({
        key: entry.key,
        comment: entry.comment,
        content: entry.content,
      })),
  }));
}

function formatWorldBooks(snapshot: InterviewWorldBookSnapshot[], fill: (text: string | undefined) => string): string {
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
      if (entry.comment) lines.push(`說明：${fill(entry.comment)}`);
      lines.push(`內容：${fill(entry.content)}`);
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
      throw new ChatEngineError(`未給「在場」綁定 ${character.name} 的 API 設定。`);
    }

    const apiConfig = apiConfigs.find((config) => config.id === slot.apiConfigId);
    if (!apiConfig) throw new ChatEngineError(`找不到 ${character.name} 的「在場」API 設定。`);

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

/** 嘉賓的稱呼；有同名的才加座位，實錄和點名分得出是哪一位 */
function guestLabel(context: InterviewContext, guest: InterviewGuestContext): string {
  const name = guest.character.name;
  return context.guestNames.filter((other) => other === name).length > 1 ? `${name}（嘉賓 ${context.guests.indexOf(guest) + 1}）` : name;
}

function getCharacterNameMap(context: InterviewContext): Record<string, string> {
  return Object.fromEntries(context.guests.map((guest) => [guest.character.id, guestLabel(context, guest)]));
}

const targetNames = (context: InterviewContext): string => context.guests.map((guest) => guestLabel(context, guest)).join("、");

function findGuestContext(context: InterviewContext, characterId: string): InterviewGuestContext {
  if (!characterId) return context.primaryGuest;
  const guest = context.guests.find((item) => item.character.id === characterId);
  // 指定的人不在這一期：不能由別位嘉賓代答
  if (!guest) throw new ChatEngineError("這一題要問的嘉賓不在這一期裡，請重新選嘉賓再錄。");
  return guest;
}

function resolveTargetGuest(context: InterviewContext, rawTarget?: unknown, fallbackCharacterId?: string): InterviewGuestContext {
  const target = typeof rawTarget === "string" ? rawTarget.trim() : "";
  const fallback = context.guests.find((guest) => guest.character.id === fallbackCharacterId);
  /** 好幾位都符合：輪到的那位在裡面就是他 */
  const pick = (guests: InterviewGuestContext[]) => fallback && guests.includes(fallback) ? fallback : guests[0];
  if (target) {
    const byId = context.guests.find((guest) => guest.character.id === target) ?? context.guests.find((guest) => guest.character.name !== target && guestLabel(context, guest) === target);
    if (byId) return byId;
    const exact = context.guests.filter((guest) => guest.character.name === target);
    if (exact.length) return pick(exact);
    // 「小春」裡也有「春」：認最長的那個名字
    const named = context.guests.filter((guest) => target.includes(guest.character.name));
    const longest = Math.max(0, ...named.map((guest) => guest.character.name.length));
    if (named.length) return pick(named.filter((guest) => guest.character.name.length === longest));
    const partly = context.guests.filter((guest) => guest.character.name.includes(target));
    if (partly.length) return pick(partly);
  }
  return fallback ?? context.primaryGuest;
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
      formatCharacterCard(guest.characterSnapshot, context.userName),
    ].join("\n"))
    .join("\n\n");
}

/** 主持人和編輯只需要跟這一期有關的：每位嘉賓最多幾條、共幾個字 */
const BACKGROUND_ENTRIES = 15;
const BACKGROUND_CONSTANTS = 8;
const BACKGROUND_CHARS = 12000;
/** 親密場面用的書和條目不給主持人看 */
const INTIMATE = /NSFW|R-?18|18禁|親密|亲密|性愛|性爱|情色|床戲|床戏|體位|体位/i;

function formatGuestWorldBooks(context: InterviewContext, scanText: string): string {
  if (context.guests.every((guest) => guest.worldBookSnapshot.length === 0)) return "（未提供補充資料）";
  // 常駐照勾選的觸發機率、關鍵字要主題或實錄真的提到才算，跟嘉賓回答同一套；幾位嘉賓共用的書，同一條只抽一次
  const matches = worldBookMatcher();
  const scenes = scenesForTags([INTERVIEW_MAGAZINE_APP_ID]);
  return context.guests
    .map((guest) => {
      const books = filterActiveWorldBooks(guest.worldBooks).filter((book) => !INTIMATE.test(book.name));
      const open = books.flatMap((book) => (book.entries || []).filter((entry) => !entry.disable && entryInScenes(entry, scenes) && entry.content?.trim() && !INTIMATE.test(`${entry.comment} ${entry.key}`)));
      const constants = open.filter((entry) => entry.constant && matches(entry, scanText)).slice(0, BACKGROUND_CONSTANTS);
      const named = open.filter((entry) => !entry.constant && matches(entry, scanText));
      const picked = new Set<WorldBookConfig["entries"][number]>();
      let chars = 0;
      for (const entry of [...constants, ...named]) {
        if (picked.size >= BACKGROUND_ENTRIES) break;
        if (chars + entry.content.length > BACKGROUND_CHARS) continue;
        chars += entry.content.length;
        picked.add(entry);
      }
      const snapshot = snapshotWorldBooks(books.map((book) => ({ ...book, entries: (book.entries || []).filter((entry) => picked.has(entry)) }))).filter((book) => book.entries.length > 0);
      return [
        `【${guest.character.name} 的補充資料】`,
        formatWorldBooks(snapshot, cardText(guest.character.name, context.userName)),
      ].join("\n");
    })
    .join("\n\n");
}

/** 主持人不知道嘉賓和使用者在不在同一個世界，會把兩個人的日常揉成同居 */
function guestRealWorld(context: InterviewContext): string[] {
  const members = context.guests.map((guest) => ({ id: guest.character.id, name: guest.character.name }));
  let blocks: string[] = [];
  try {
    const settings = loadRealWorldSettings();
    blocks = [buildRealWorldGroupBlock(members, context.userName, { settings: { ...settings, weatherEnabled: false } }), buildAiSelfGroupBlock(members, context.userName)].filter(Boolean);
  } catch { /* 讀不到設定不擋生成 */ }
  return [...blocks.flatMap((block) => [block, ""]), `### 兩個人的生活\n- ${apartRule(context.userName)}`];
}
const apartRule = (userName: string) => `嘉賓的角色卡、補充資料、現實世界都沒寫和${userName}住在一起的，就是各住各的：禁止寫成同居，禁止編造沒發生過的日常和回憶。`;

function buildHostBriefing(params: {
  context: InterviewContext;
  theme: string;
  phase: string;
  transcript: InterviewMessage[];
  wholeTalk?: boolean;
}): string {
  const { context, theme, phase, transcript, wholeTalk } = params;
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
    // 追問看主題和最近幾句，成刊看整份實錄
    formatGuestWorldBooks(context, [theme, ...(wholeTalk ? transcript : transcript.slice(-6)).map((message) => message.content)].join("\n")),
    "</guest_background>",
    "",
    "<user_profile>",
    formatUserSnapshot(context.userSnapshot),
    "</user_profile>",
    "",
    ...guestRealWorld(context),
    "",
    "<transcript>",
    formatInterviewTranscript(transcript, context.character.name, context.userName, getCharacterNameMap(context)),
    "</transcript>",
    "</interview_briefing>",
  ].join("\n");
}

async function callHostJson<T>(context: InterviewContext, systemPrompt: string, userPrompt: string, parse: (raw: string) => unknown = parseLlmJson): Promise<T | null> {
  let finish: string | undefined;
  const present = context.guests.map((guest) => guest.character.id).filter((id) => !isCharacterGone(id));
  const raw = await sendLLMRequest(
    context.apiConfig,
    null,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: toneAfter(userPrompt) },
    ],
    [],
    { characterName: INTERVIEW_MAGAZINE_HOST_NAME, userName: context.userName },
    { skipOutputRegex: true, appId: INTERVIEW_MAGAZINE_APP_ID, onFinishReason: (reason) => { finish = reason; } },
  );
  // 等的時候才被刪的：這次的結果不用。送出前就不在的不擋
  present.forEach(assertCharacterHere);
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

/** 在場實際寫出來過的：現成句型、北方口語 */
const NO_STOCK_LINES = "禁止：「這哪裡是……，分明是……」、「是……，而不是……」、拿「偏偏」做轉折、嘴角藏不住笑意、捅破窗戶紙、「一會兒」、「幹……的活」、「挺」加形容詞（挺無奈的）";

/** 好幾位嘉賓時照第一位的；策劃那一頁選的時候，選到的人會一起記 */
const interviewStyle = (context: InterviewContext) => appStyleRule("interview", savedAppStyle("interview", context.primaryGuest.character.id));

/** 主持人和編輯是外人：只知道公開的事；先不要提的事也不從他們嘴裡出來 */
const publicOnlyRule = (userName: string) => `你只知道嘉賓對外公開的身分和經歷，還有旁人平常看得到的樣子。參考材料裡的機密、私事、嘉賓瞞著別人的事、只有嘉賓和${userName}知道的事，禁止當成已經知道的事來問、拿來暗示或寫進刊物；嘉賓或${userName}在實錄裡自己說出來的才可以接。
嘉賓和${userName}的私下習慣、作息、家裡的事、寵物、角色卡裡的私人稱呼和自稱，還沒在 <transcript> 裡說出口的，一律禁止當成已知的事拿來問，也禁止代為轉述。要說「誰剛才說」，只能是 <transcript> 裡那個人真的說過的話，禁止加油添醋。`;

function buildHostSystemPrompt(context: InterviewContext, lines: string[], theme: string, transcript: InterviewMessage[]): string {
  const host = expandInterviewPromptMacros(loadInterviewHostPrompt(), context);
  return [
    host,
    "",
    ...tidyHostSystem(host, lines),
    speakForUserBanFor(lines, context.userName),
    publicOnlyRule(context.userName),
    ...[restedBlock(context.guests.map((guest) => ({ id: guest.character.id, name: guest.character.name })), context.userName, [theme, ...transcript.filter((message) => message.role === "user").map((message) => message.content)])].filter(Boolean),
    PLAIN_TALK_RULE,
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
      interviewStyle(context),
    ], theme, []),
    [
      briefing,
      "",
      "請生成開場：",
      "- intro：30-60 字，像雜誌影片欄目的開場白，點出本期主題、嘉賓和共同受訪者。",
      "- question：第一個問嘉賓的問題，35-70 字，具體、鋒利、不套話。",
      `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${targetNames(context)}。`,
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
  const targetLabel = params.target === "character" ? guestLabel(context, fallbackGuest) : context.userName;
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
      interviewStyle(context),
    ], params.theme, params.transcript),
    [
      briefing,
      "",
      params.target === "character"
        ? `請提出下一問，提問對象需要是本期嘉賓之一。預設可問：${targetLabel}。`
        : `請提出下一問，提問對象：${targetLabel}。`,
      "- 問題必須自然承接上一輪回答。",
      "- 30-70 字。",
      "- 避免“你怎麼看”“有什麼感受”這類泛問。",
      params.target === "user" ? "- 向使用者提問時，要把嘉賓剛才的話轉成使用者可回應的個人經驗或判斷。" : "- 向嘉賓提問時，要把使用者剛才的話拋回給嘉賓，製造真正的對談；只能照實錄裡的原話轉述，禁止加上使用者沒說過的內容。",
      params.target === "character" ? `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${targetNames(context)}。` : "",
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

type AnswerParams = {
  theme: string;
  question: string;
  transcript: InterviewMessage[];
  round: number;
  lastUserAnswer?: string;
};

const guestTranscript = (context: InterviewContext, guest: InterviewGuestContext, transcript: InterviewMessage[]): string =>
  formatInterviewTranscript(transcript, guest.character.name, context.userName, getCharacterNameMap(context));

/** 嘉賓自己的記憶：有別人在場，私下親密的不帶。實際送出和提示詞預覽用同一份 */
async function loadGuestMemories(context: InterviewContext, guest: InterviewGuestContext, params: AnswerParams, /** 提示詞檢視用不連線的那份 */ recall = retrieveMemoriesForPrompt): Promise<{ longTerm: string; core: string }> {
  const memConfig = loadMemoryConfig(), guestId = guest.character.id;
  const recallQuery = [params.theme, params.question, params.lastUserAnswer || "", guestTranscript(context, guest, params.transcript).slice(-1500)]
    .filter(Boolean)
    .join("\n");
  const [memories, coreMemories] = await Promise.all([
    recall(guestId, recallQuery, memConfig).then(forSharedScene).catch(() => null),
    retrieveCoreMemoriesForPrompt(guestId, memConfig).then(forSharedScene).catch(() => null),
  ]);
  return { longTerm: memories ? formatLongTermMemories(memories) : "", core: coreMemories ? formatCoreMemories(coreMemories) : "" };
}

/** 嘉賓回答：實際送出和提示詞預覽用同一份。近況在這裡才讀，照現在的開關和撤回 */
function buildAnswerMessages(context: InterviewContext, guest: InterviewGuestContext, params: AnswerParams, memories: { longTerm: string; core: string }): LLMMessage[] {
  const transcript = guestTranscript(context, guest, params.transcript);
  const characterAnswerHistory = params.transcript
    .filter((message) => message.role === "character" && (!message.speakerCharacterId || message.speakerCharacterId === guest.character.id))
    .map((message) => message.content)
    .join("\n\n");
  const { recentBlocks, unifiedRecentItems } = prepareShortTermContext(
    guest.character.id,
    INTERVIEW_MAGAZINE_APP_ID,
    { history: [], userName: context.userName },
  );
  // 條目設了「只看最近幾則」時照實錄一則一則算；現在這一題連同主題是最近的一則
  const worldBookActivationContext = `${params.theme}\n${params.question}\n${transcript}`;
  const said = params.transcript.map((message) => message.content);
  if (said.at(-1) === params.question) said.pop();
  rememberActivationItems(worldBookActivationContext, [...said, `${params.theme}\n${params.question}`]);

  const llmMessages = assemblePromptPayload({
    character: guest.character,
    history: [],
    preset: guest.preset,
    worldBooks: guest.worldBooks,
    regexes: guest.regexes,
    userIdentity: context.userIdentity,
    appId: INTERVIEW_MAGAZINE_APP_ID,
    appTags: ["interview_magazine", "answer"],
    longTermMemories: memories.longTerm,
    coreMemories: memories.core,
    recentBlocks,
    unifiedRecentItems,
    worldBookActivationContext,
    includeRealWorld: true,
    hers: [params.theme, params.lastUserAnswer ?? "", ...params.transcript.filter((message) => message.role === "user").map((message) => message.content)],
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

  llmMessages.push({
    role: "system",
    content: [
      interviewStyle(context),
      `${apartRule(context.userName)}主持人把沒發生過的事當成真的來問，就照實說沒有這回事。`,
      `${NO_STOCK_LINES}。`,
      // 他說的話其他嘉賓都看得到：跟群聊同一條
      context.guests.length > 1 ? `你和${context.userName}的私聊，同場其他嘉賓都看不到：不要把私聊的事變成訪談的話題，也不要說出私聊的內容。` : "",
    ].filter(Boolean).join("\n"),
  });
  banSpeakingForUser(llmMessages, { char: guest.character.name, user: context.userName });
  return llmMessages;
}

const NO_ANSWER = "嘉賓這次沒有好好回答，請再試一次。";

/** 只留這位嘉賓自己說的：替使用者、主持人、其他嘉賓寫的台詞拿掉，認法跟群聊同一套 */
function ownWords(answer: string, context: InterviewContext, guest: InterviewGuestContext): string {
  const speakers = new Map<string, string>([
    ["主持人", "host"], [INTERVIEW_MAGAZINE_HOST_NAME, "host"], [`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`, "host"],
    [context.userName, "user"], ["使用者", "user"], ["{{user}}", "user"],
    ...context.guests.map((item): [string, string] => [item.character.name, item.character.id]),
    [guest.character.name, guest.character.id], ["我", guest.character.id],
  ]);
  return parseGroupChatResponse(`[我]:\n${answer}`, speakers, context.userName)
    .filter((part) => part.characterId === guest.character.id)
    .map((part) => part.responseText)
    .join("\n");
}

export async function generateCharacterInterviewAnswer(params: AnswerParams & {
  characterIds: string | string[];
  characterId: string;
  userIdentityId?: string;
}): Promise<string> {
  await nextPaint(); // 先讓「生成中」畫出來
  const characterIds = normalizeCharacterIds(params.characterIds);
  const before = loadInterviewContextForGuests(characterIds, params.userIdentityId);
  const guestId = findGuestContext(before, params.characterId).character.id;

  // 嘉賓回答要帶自己的記憶（與共創同一套召回），不然被問到自己的經歷時什麼都想不起來。
  const memories = await loadGuestMemories(before, findGuestContext(before, guestId), params);

  // 查記憶要等一下：這段時間撤回的、關掉的、改過的，照送出這一刻的重讀
  const context = loadInterviewContextForGuests(characterIds, params.userIdentityId);
  const guest = findGuestContext(context, guestId);
  const llmMessages = buildAnswerMessages(context, guest, params, memories);

  let finish: string | undefined;
  const raw = await sendLLMRequest(
    guest.apiConfig,
    guest.preset,
    llmMessages,
    guest.regexes,
    { characterName: guest.character.name, userName: context.userName },
    { appId: INTERVIEW_MAGAZINE_APP_ID, appTags: ["interview_magazine", "answer"], onFinishReason: (reason) => { finish = reason; } },
  );
  assertCharacterHere(guestId);
  if (llmCutReason(finish)) throw new ChatEngineError("嘉賓這次話沒說完，先留著目前錄到的，可以再試一次。");

  let answer = unwrapModelFence(raw);
  // 照主持人的格式回（一段 JSON）就不是嘉賓的話：說沒答成，讓她重試
  if (/^\s*\{[\s\S]*"(?:question|intro|targetGuest)"\s*:/.test(answer)) throw new ChatEngineError(NO_ANSWER);
  if (/^\s*[{[]/.test(answer) && looksLikeJson(answer)) {
    const parsed = parseLlmJson(answer) as Record<string, unknown> | null;
    answer = cleanText(parsed?.answer ?? parsed?.content ?? parsed?.text, 1000);
  }
  const own = cleanText(ownWords(answer, context, guest), 1000);
  if (!own) throw new ChatEngineError(NO_ANSWER);
  return own;
}

/** 專欄成稿：實際送出和提示詞預覽用同一份 */
function buildArticlePrompt(context: InterviewContext, params: { theme: string; transcript: InterviewMessage[]; issueNumber: number }): { system: string; user: string } {
  const briefing = buildHostBriefing({
    context,
    theme: params.theme,
    phase: "採訪結束，編輯部將實錄整理為雜誌專欄",
    transcript: params.transcript,
    wholeTalk: true,
  });
  const memoryPrompt = expandMemoryPromptMacros(loadInterviewMemoryPrompt(), context);
  return {
    system: buildHostSystemPrompt(context, [
      "當前任務：以主編視角將採訪實錄整理成中文雜誌專欄。",
      "你不新增使用者事實，不編造參考材料以外的背景。",
      titledProse(foldProseInline(withBodyNumbers(houseProse("interview", sharedBooks(context.guests.map((guest) => filterActiveWorldBooks(guest.worldBooks))), { scenes: ["other_apps"] })), Boolean(toneRule()))),
    ], params.theme, params.transcript),
    user: [
      briefing,
      "",
      `本期刊號：${params.issueNumber}`,
      "請撰寫一篇雜誌專欄：",
      "- title：4-10 字中文主標題，凝練有記憶點。",
      "- subtitle：18-40 字副標題，像 deck，不要空泛。",
      ...articleSizeLines(params.transcript),
      `- ${NO_STOCK_LINES}；引號裡照實錄的原話除外。上面的禁用套話、禁用 AI 腔，標題、副標題、正文、qa 都要照做。`,
      "- memorySummary：根據下方“訪談記憶摘要提示詞”生成短期記憶摘要，只寫摘要正文；只寫實錄裡真的說過的事，禁止補沒說過的。",
      memoryPrompt.includes("凡是指代共同受訪者或使用者本人時，一律寫成 {{user}}，不要寫具體姓名。") ? "" : "- memorySummary 中凡是指代共同受訪者或使用者本人時，必須寫作 {{user}}，不要寫具體姓名。",
      "",
      "<memory_summary_instruction>",
      memoryPrompt,
      "</memory_summary_instruction>",
      "",
      '返回格式：{"title":"...","subtitle":"...","body":["..."],"pullQuote":"...","qa":[{"q":"...","a":"..."}],"memorySummary":"..."}',
    ].join("\n"),
  };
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
          interviewStyle(context),
        ], params.theme, []),
      },
      {
        role: "user",
        content: toneAfter([
          briefing,
          "",
          "請生成開場：",
          "- intro：30-60 字，像雜誌影片欄目的開場白，點出本期主題、嘉賓和共同受訪者。",
          "- question：第一個問嘉賓的問題，35-70 字，具體、鋒利、不套話。",
          `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${targetNames(context)}。`,
          "",
          '返回格式：{"intro":"...","question":"...","targetGuest":"..."}',
        ].join("\n")),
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
          interviewStyle(context),
        ], params.theme, transcript),
      },
      {
        role: "user",
        content: toneAfter([
          briefing,
          "",
          `請提出下一問，提問對象需要是本期嘉賓之一。預設可問：${guestLabel(context, fallbackGuest)}。`,
          "- 問題必須自然承接上一輪回答。",
          "- 30-70 字。",
          "- 避免“你怎麼看”“有什麼感受”這類泛問。",
          "- 向嘉賓提問時，要把使用者剛才的話拋回給嘉賓，製造真正的對談；只能照實錄裡的原話轉述，禁止加上使用者沒說過的內容。",
          `- targetGuest：從本期嘉賓中選擇一個被提問者，只能填寫這些名字之一：${targetNames(context)}。`,
          "",
          '返回格式：{"question":"...","targetGuest":"..."}',
        ].join("\n")),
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
    const { system, user } = buildArticlePrompt(context, { theme: params.theme, transcript, issueNumber: params.issueNumber ?? 1 });
    const messages: LLMMessage[] = [{ role: "system", content: system }, { role: "user", content: toneAfter(user) }];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "在場主編·專欄",
      model: context.apiConfig.defaultModel,
      presetName: "(無預設)",
    };
  }

  const guest = context.primaryGuest;
  const answer: AnswerParams = {
    theme: params.theme,
    question: params.question || "請談談你此刻最想回應的問題。",
    transcript,
    round: transcript.filter((message) => message.role === "character").length + 1,
    lastUserAnswer: transcript.filter((message) => message.role === "user").at(-1)?.content,
  };
  const llmMessages = buildAnswerMessages(context, guest, answer, await loadGuestMemories(context, guest, answer, recallForPreview));
  return {
    messages: previewMessagesForApi(guest.apiConfig, guest.preset, llmMessages),
    characterName: `在場:${guest.character.name}`,
    model: guest.apiConfig.defaultModel,
    presetName: guest.preset?.name ?? "內建預設",
  };
}

const REFUSED = /不(?:太|是很|怎麼)?(?:想|要|願|會|能|去|行|可能|答應|同意|肯)|拒絕|沒辦法|無法/;
const UNSURE = /[不沒未無]|是否|拒絕|能否|可否|請|考慮/;
const SUPPOSED = /如果|要是|除非|希望/;

/** 摘要寫誰答應了，實錄裡他最後講到那件事卻是明白說不要：那一句不記。看不準的照留 */
function dropReversedPromises(summary: string, transcript: InterviewMessage[], context: InterviewContext): string {
  const people = [
    ...context.guests.map((guest) => ({ name: guest.character.name, said: (message: InterviewMessage) => message.role === "character" && message.speakerCharacterId === guest.character.id })),
    ...["{{user}}", context.userName].map((name) => ({ name, said: (message: InterviewMessage) => message.role === "user" })),
  ].filter((person, _index, all) => all.filter((other) => other.name === person.name).length === 1);
  const refused = (person: typeof people[number], matter: string): boolean => {
    // 反問、假設、以前的想法不算表態
    const lines = transcript.filter(person.said).map((message) => (message.content.match(/[^。！？!?\n]+[。！？!?]?/g) ?? [])
      .filter((part) => !/[?？]$|嗎|本來|原本|以前/.test(part) && !SUPPOSED.test(part)).join(""));
    // 只有「去看」兩個字一樣，不算同一件事
    const enough = Math.min(3, withoutDates(matter).replace(/[|了]/g, "").length);
    const last = enough < 2 ? -1 : lines.map((line) => sharedLength(matter, line) >= enough).lastIndexOf(true);
    if (last < 0 || !REFUSED.test(lines[last])) return false;
    // 後來鬆口了：摘要沒寫錯
    if (lines.slice(last + 1).some((line) => answerOf(line) === "yes" || AGREED.test(line) || (sharesMatter(matter, line) && !REFUSED.test(line)))) return false;
    return conflictWith(matter, { text: lines[last], speaker: "him" }, { user: context.userName, she: "" }) === "跟你說的意思相反";
  };
  return (summary.match(/[^。！？!?；;\n]+[。！？!?；;\n]*/g) ?? []).filter((sentence) => {
    const verb = /答應|同意|願意/.exec(sentence);
    if (!verb) return true;
    const head = sentence.slice(0, verb.index);
    if (SUPPOSED.test(sentence) || UNSURE.test(head.split(/[，,、]/).at(-1)!)) return true;
    const who = people.map((person) => ({ person, at: head.lastIndexOf(person.name) })).filter((item) => item.at >= 0).sort((a, b) => b.at - a.at)[0];
    const matter = sentence.slice(verb.index + verb[0].length).split(/[，,。！？!?；;\n]/)[0];
    return !who || UNSURE.test(matter) || !refused(who.person, matter);
  }).join("").trim();
}

export async function composeInterviewArticle(params: {
  theme: string;
  characterIds: string | string[];
  userIdentityId?: string;
  transcript: InterviewMessage[];
  issueNumber: number;
}): Promise<{ context: InterviewContext; article: InterviewArticle }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const { system, user } = buildArticlePrompt(context, params);
  const result = await callHostJson<Partial<InterviewArticle>>(context, system, user);

  // 解析不出內容就當失敗，讓使用者重試；不能拿罐頭文字當成文章或寫進記憶。
  if (!result || cleanArray(result.body, 5, articleParagraphCap()).length === 0) {
    throw new ChatEngineError("文章沒有生成成功，請再試一次。");
  }

  // 沒人說過的台詞不刊
  const answers = params.transcript.filter((message) => message.role !== "host").map((message) => message.content);
  const guestLines = params.transcript.filter((message) => message.role === "character").map((message) => message.content);
  const fallbackTitle = clipText(params.theme, 10) || "未命名訪談";
  const article: InterviewArticle = {
    title: cleanText(result?.title, 40) || fallbackTitle,
    subtitle: cleanText(result?.subtitle, 90),
    body: cleanArray(result?.body, 5, articleParagraphCap()),
    pullQuote: wasSaid(cleanText(result?.pullQuote, 80), guestLines) ? cleanText(result?.pullQuote, 80) : "",
    qa: Array.isArray(result?.qa)
      ? result!.qa!.map((item) => ({
        q: cleanText((item as Partial<typeof item> | null)?.q, 140),
        a: cleanText((item as Partial<typeof item> | null)?.a, 220),
      })).filter((item) => item.q && item.a && wasSaid(item.a, answers)).slice(0, Math.min(3, recordedSize(params.transcript).answered))
      : [],
    memorySummary: dropReversedPromises(cleanText(result?.memorySummary, 360), params.transcript, context),
  };

  // 模型沒給記憶摘要時就留空，不寫編出來的記憶。
  return { context, article };
}
