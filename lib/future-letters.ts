// lib/future-letters.ts — 寫給未來的信：角色自己挑寄達日，到那天以私聊訊息送到。
import { PLAIN_TALK_RULE } from "./plain-talk";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { llmCutReason, llmResumeInstruction, noticeLlmCut } from "./llm-cut";
import { joinResume, resumeAddition } from "./dream-story";
import { loadCharacters } from "./character-storage";
import { askAboutLetterLine, canAskFrom, hisLetterCameUp, pushLetterNotice, receivedLetterNote, toldNotToAsk, writtenLetterNote } from "./letter-notices";
import { houseProse } from "./house-prose";
import { APP_NO_INVENTED_HISTORY_RULE, appWorldBooks, buildAppWorldSetting, formatUserIdentityLines, loadAppMemories, recentPrivateChatLines } from "./app-character-context";
import { loadApiConfigs, loadBindingConfig, resolveAppBinding, resolveUserIdentity } from "./settings-storage";
import { appRealWorldSection, resolveAiSelfModelName } from "./real-world/prompt";
import { fillCardNames } from "./user-macro";
import { NO_API_MESSAGE } from "./provider-error-text";
import { isGenerationRunning, runGenerationOnce } from "./generation-runs";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadRealWorldSettings } from "./real-world/types";
import { describeMoment, letterArrival, replyArrival, replyMomentRule, replyWrittenAt, writingMomentRule, zonedDay } from "./letter-post";

export const FUTURE_LETTERS_KEY = "float_future_letters_v1";
export const FUTURE_LETTERS_UPDATED_EVENT = "future-letters-updated";
registerKvMigration(FUTURE_LETTERS_KEY);

export type FutureLetter = {
  id: string;
  characterId: string;
  writtenAt: string; // ISO
  deliverOn: string; // YYYY-MM-DD（本機日期）
  title: string;
  body: string;
  delivered: boolean;
  deliveredAt?: string;
  /** 使用者已偷看過內文 */
  peeked?: boolean;
  /** 誰寫的：缺省＝角色寫給使用者（舊資料）；"user"＝使用者寄的慢信，到期後角色回信 */
  from?: "character" | "user";
  /** 慢信：回信還沒寫成。自動只寫一次，沒成就等她自己按「請他再回」 */
  replyPending?: boolean;
  /** 慢信：已嘗試寫回信的次數 */
  replyTries?: number;
  /** 角色的信送達後還沒在桌面打開（false 才跳信封；舊資料缺省視為已看過） */
  opened?: boolean;
  /** 慢信的回信內文與時間（新資料才有，舊回信只在私聊裡） */
  reply?: string;
  replyAt?: string;
  /** 回信先寫好、還在路上：到 replyDueAt 才放進 reply，這之前畫面不露內文 */
  replyDraft?: string;
  replyDraftCut?: true;
  /** 回信送到的時刻（寄信人那邊的白天） */
  replyDueAt?: string;
  /** 他寫回信那天（他那邊的日期），印在信紙上 */
  replyDay?: string;
  /** 回信寫到一半就停了：收到的字留著，她按「請他寫完」才接著寫 */
  replyCut?: true;
  /** 回信還沒在桌面打開 */
  replyOpened?: boolean;
  /** 他的信（或回信）送到了，她還沒提起、他也還沒問過 */
  unspoken?: true;
};

export const SLOW_LETTER_DELAYS = [1, 3, 7] as const;
export const SLOW_LETTER_DEFAULT_DELAY = 3;
export const SLOW_LETTER_MAX_CHARS = 1000;

export function isUserLetter(letter: FutureLetter): boolean {
  return letter.from === "user";
}

const MIN_DAYS = 3;
const MAX_DAYS = 365;
const DEFAULT_DAYS = 30;

export function loadFutureLetters(): FutureLetter[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(FUTURE_LETTERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as FutureLetter[]) : [];
  } catch {
    return [];
  }
}

function saveFutureLetters(letters: FutureLetter[]): void {
  kvSet(FUTURE_LETTERS_KEY, JSON.stringify(letters));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FUTURE_LETTERS_UPDATED_EVENT));
}

/** 她的時區（現實世界設定；沒設就用裝置的） */
export function userLetterZone(): string {
  let zone: string | undefined;
  try { zone = normalizeTimeZone(loadRealWorldSettings().user.timeZone); } catch { /* 讀不到設定就用裝置的 */ }
  return zone || getSystemTimeZone();
}
/** 角色的時區；沒設就用她的 */
export function characterLetterZone(characterId: string): string {
  return normalizeTimeZone(loadCharacters().find(c => c.id === characterId)?.timeZone) || userLetterZone();
}
const characterName = (characterId: string) => loadCharacters().find(c => c.id === characterId)?.name?.trim() || "他";
const userNameFor = (characterId: string) => resolveUserIdentity(characterId, "letters")?.name?.trim() || "對方";
const recipientZone = (letter: FutureLetter) => isUserLetter(letter) ? characterLetterZone(letter.characterId) : userLetterZone();

/** 這封信送到的時刻；已經送到的照記下的 */
export function letterArrivesAt(letter: FutureLetter): Date {
  const done = letter.delivered && letter.deliveredAt ? new Date(letter.deliveredAt) : null;
  return done && Number.isFinite(done.getTime()) ? done : letterArrival(letter, recipientZone(letter));
}
/** 畫面上寫的寄達日：還在路上的照收信人那邊真正送到的那天，送到的照原本的 */
export function letterArrivalDay(letter: FutureLetter): string {
  return letter.delivered ? letter.deliverOn : zonedDay(letterArrivesAt(letter), recipientZone(letter));
}
/** 回信寫好了，還在路上 */
export const isReplyOnTheWay = (letter: FutureLetter): boolean => isUserLetter(letter) && !letter.reply && !!letter.replyDraft;

/** 收到、寫回信、送到三個時刻：照這封信自己的時間算，不是打開 App 的時間 */
function replyMoments(letter: FutureLetter) {
  const receivedAt = letterArrivesAt(letter);
  const arrival = replyArrival(letter.id, receivedAt, userLetterZone());
  return { receivedAt, arrival, writtenAt: replyWrittenAt(letter.id, receivedAt, arrival) };
}

/** 本機日期 YYYY-MM-DD */
export function localDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function parseLocalDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

/** 解析模型輸出：日期缺漏或無效預設 +30 天，並夾在 3 天～1 年內。 */
export function parseLetterOutput(text: string, now: Date = new Date()): { deliverOn: string; title: string; body: string } | null {
  const lines = text.replace(/\r/g, "").replace(/^\s*```[a-z]*[ \t]*$/gim, "").trim().split("\n");
  let dateIdx = -1;
  let titleIdx = -1;
  let rawDate = "";
  let title = "";
  for (let i = 0; i < Math.min(lines.length, 8); i += 1) {
    const line = lines[i].trim();
    const dm = /^[【\[]?\s*寄達日\s*[】\]]?\s*[:：]\s*(.*)$/.exec(line);
    if (dm && dateIdx < 0) { dateIdx = i; rawDate = dm[1]; continue; }
    const tm = /^[【\[]?\s*標題\s*[】\]]?\s*[:：]\s*(.*)$/.exec(line);
    if (tm && titleIdx < 0) { titleIdx = i; title = tm[1].trim(); }
  }
  const bodyStart = Math.max(dateIdx, titleIdx) + 1;
  const body = lines.slice(bodyStart).join("\n").trim();
  // 停在欄位名稱（「標題」）：還沒有正文，不能寄出
  if (/^[【\[]?\s*(?:寄達日?|標題?)\s*[】\]]?$/.test(body)) return null;
  if (!body) return null;

  const dm = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(rawDate);
  const parsed = dm ? parseLocalDate(`${dm[1]}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}`) : null;
  const min = addDays(now, MIN_DAYS);
  const max = addDays(now, MAX_DAYS);
  let target = parsed ?? addDays(now, DEFAULT_DAYS);
  if (target < min) target = min;
  if (target > max) target = max;
  return { deliverOn: localDateString(target), title: title.replace(/^[「『"]|[」』"]$/g, "").trim() || "給未來的信", body };
}

/**
 * 信的背景：她的資料、世界書（時光信的綁定）、核心與想起的記憶。
 * 以前只有人設和最近 20 則私聊，信裡的「我們那次…」常是編的、跟記憶對不上，也不知道她是誰。
 */
async function buildLetterBackground(
  characterId: string,
  identity: ReturnType<typeof resolveUserIdentity>,
  names: { char: string; user: string },
  query: string,
): Promise<string> {
  const { core, recalled } = await loadAppMemories(characterId, query.slice(-600) || "信");
  const world = buildAppWorldSetting(characterId, "letters", [query, core, recalled].filter(Boolean).join("\n"), names);
  const idLines = formatUserIdentityLines(identity, names.user);
  return [
    world ? `世界設定（參考）：\n${world}` : "",
    idLines.length ? `${names.user}的資料：\n${idLines.join("\n")}` : "",
    core ? `你對${names.user}的核心記憶：\n${core}` : "",
    recalled ? `相關記憶：\n${recalled}` : "",
  ].filter(Boolean).join("\n\n");
}

/** 他最近寫給使用者的幾封信（標題和開頭），讓新的一封不要重複；沒寫過回空。 */
function recentOwnLetters(characterId: string): string {
  return loadFutureLetters()
    .filter(l => l.characterId === characterId && !isUserLetter(l) && l.body)
    .sort((a, b) => b.writtenAt.localeCompare(a.writtenAt))
    .slice(0, 3)
    .map(l => {
      const body = l.body.replace(/\s+/g, " ").trim();
      return `- ${formatWrittenDate(l.writtenAt)}「${l.title.slice(0, 40)}」：${body.slice(0, 80)}${body.length > 80 ? "…" : ""}`;
    })
    .join("\n");
}

export type WriteLetterResult = { ok: true; letter: FutureLetter; /** 寫到長度上限就停了，結尾可能沒收完 */ cut?: boolean } | { ok: false; error: string };

export async function writeFutureLetter(characterId: string, userNote?: string): Promise<WriteLetterResult> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) return { ok: false, error: "找不到這個角色" };

  const slot = resolveAppBinding(loadBindingConfig(), characterId, "letters");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) return { ok: false, error: NO_API_MESSAGE };

  const identity = resolveUserIdentity(characterId, "letters");
  const userName = identity?.name?.trim() || "對方";
  const names = { char: character.name, user: userName };
  const recent = recentPrivateChatLines(characterId, names, 20);
  const background = await buildLetterBackground(characterId, identity, names, [recent, userNote ?? ""].join("\n"));

  const today = localDateString();
  const systemLines: string[] = [];
  systemLines.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    background ? `\n${background}\n` : "",
    `現在你要寫一封信，寄給未來的${userName}（也是寫給你們之後的關係）。用你自己的口吻，繁體中文（台灣用語）。`,
    letterLengthRule(userName, 150, 500),
    APP_NO_INVENTED_HISTORY_RULE,
    PLAIN_TALK_RULE,
    houseProse("first", appWorldBooks(characterId, "letters")),
    writingMomentRule(new Date(), characterLetterZone(characterId), userName),
    `今天（${userName}那邊）是 ${today}。請依信的內容自己挑一個寄達日，必須在今天起 3 天到 1 年之間，挑得有道理（例如一個之後的節點、或剛好想起這封信的時候）。`,
    "輸出格式嚴格如下，不要加任何其他說明或程式碼框：",
    "第一行：寄達日：YYYY-MM-DD",
    "第二行：標題：（一句短標題）",
    "第三行起：信的正文。",
    // 現實世界（世界觀、所在地、天氣；本體角色的身分說明也在裡面）：放最後，空一行自成一段
    appRealWorldSection({
      characterId,
      characterName: character.name,
      characterTimeZone: character.timeZone,
      userName,
      modelName: resolveAiSelfModelName(characterId) || apiConfig.defaultModel,
    }),
  );

  const userParts = [recent ? `最近的對話：\n${recent}` : "（最近沒有對話）"];
  const written = recentOwnLetters(characterId);
  if (written) userParts.push(`你最近寫給${userName}的信（這封不要重複一樣的內容、開頭和標題）：\n${written}`);
  if (userNote?.trim()) userParts.push(`${userName}想跟你說的話：${userNote.trim()}`);
  userParts.push("請開始寫信。");

  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: systemLines.filter(Boolean).join("\n") },
      { role: "user", content: userParts.join("\n\n") },
    ],
    { temperature: 0.9, max_tokens: 1500, label: character.name },
  );
  if (!result.content) return { ok: false, error: result.error || "這次沒寫成，晚點再試" };
  const parsed = parseLetterOutput(result.content);
  if (!parsed) return { ok: false, error: "這次沒寫成，晚點再試" };

  const letter: FutureLetter = {
    id: `fl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    characterId,
    writtenAt: new Date().toISOString(),
    deliverOn: parsed.deliverOn,
    title: parsed.title,
    body: parsed.body,
    delivered: false,
  };
  saveFutureLetters([...loadFutureLetters(), letter]);
  noteWritten(letter);
  return { ok: true, letter, ...(result.wasTruncated ? { cut: true } : {}) };
}

/** 他記得自己寫了什麼、寄出去了；她收到沒他不知道 */
function noteWritten(letter: FutureLetter): void {
  const reply = isUserLetter(letter);
  const at = reply ? replyMoments(letter).writtenAt : new Date(letter.writtenAt);
  const body = reply ? letter.reply ?? letter.replyDraft ?? "" : letter.body;
  tryNotice(() => pushLetterNotice({
    characterId: letter.characterId, letterId: letter.id, event: "wrote", name: characterName(letter.characterId), at,
    told: writtenLetterNote(userNameFor(letter.characterId), { title: reply ? undefined : letter.title, body, reply, writtenOn: describeMoment(at, characterLetterZone(letter.characterId)) }),
  }));
}
function tryNotice(push: () => void): void {
  try { push(); } catch (err) { console.warn("[future-letters] notice failed", err); }
}

export function deleteFutureLetter(id: string): void {
  saveFutureLetters(loadFutureLetters().filter(l => l.id !== id));
}

export function markFutureLetterPeeked(id: string): void {
  const all = loadFutureLetters();
  const target = all.find(l => l.id === id);
  if (!target || target.peeked) return;
  target.peeked = true;
  saveFutureLetters(all);
}

/** 桌面信封：還沒打開的信（角色寄來的信、慢信的回信），舊到新。 */
export type EnvelopeItem = { letter: FutureLetter; kind: "letter" | "reply" };

export function listUnopenedEnvelopes(): EnvelopeItem[] {
  const out: EnvelopeItem[] = [];
  for (const l of loadFutureLetters()) {
    if (!l.delivered) continue;
    if (!isUserLetter(l) && l.opened === false) out.push({ letter: l, kind: "letter" });
    if (isUserLetter(l) && l.reply && l.replyOpened === false) out.push({ letter: l, kind: "reply" });
  }
  const at = (e: EnvelopeItem) => (e.kind === "reply" ? e.letter.replyAt : e.letter.deliveredAt) ?? "";
  return out.sort((a, b) => at(a).localeCompare(at(b)));
}

export function markEnvelopeOpened(id: string, kind: "letter" | "reply"): void {
  const all = loadFutureLetters();
  const target = all.find(l => l.id === id);
  if (!target) return;
  if (kind === "letter") target.opened = true;
  else target.replyOpened = true;
  saveFutureLetters(all);
}

export function formatWrittenDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : localDateString(d);
}

/** 使用者寄一封慢信：過 1／3／7 天才送到，到那天角色才會回信。 */
export function sendSlowLetter(characterId: string, body: string, days: number, now: Date = new Date()): WriteLetterResult {
  const text = body.trim().slice(0, SLOW_LETTER_MAX_CHARS);
  if (!text) return { ok: false, error: "信還是空的" };
  if (!loadCharacters().some(c => c.id === characterId)) return { ok: false, error: "找不到這個角色" };
  const delay = (SLOW_LETTER_DELAYS as readonly number[]).includes(days) ? days : SLOW_LETTER_DEFAULT_DELAY;
  const letter: FutureLetter = {
    id: `fl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    characterId,
    writtenAt: now.toISOString(),
    deliverOn: localDateString(addDays(now, delay)),
    title: "慢信",
    body: text,
    delivered: false,
    from: "user",
  };
  const answering = isAnswering(characterId);
  saveFutureLetters([...loadFutureLetters(), letter]);
  tryNotice(() => pushLetterNotice({ characterId, letterId: letter.id, event: "sent", name: characterName(characterId), at: now, answering }));
  return { ok: true, letter };
}

/** 她看過他的信（或回信），之後還沒寄過信給他：這次寄的就是回信 */
function isAnswering(characterId: string): boolean {
  const letters = loadFutureLetters().filter(l => l.characterId === characterId);
  const read = letters.map(l => isUserLetter(l) ? (l.reply && l.replyOpened !== false ? l.replyAt : "") : (l.delivered && l.opened !== false ? l.deliveredAt : "")).filter(Boolean).sort().at(-1);
  return !!read && !letters.some(l => isUserLetter(l) && l.writtenAt > read);
}

/**
 * 他的信送到她手上，隔天起她都沒提：他可以順口問一次。放進他本來就要說話的那一次，不多打一次。
 * 有人提過（或她又寄了信給他）就記住，不再問。沒有要問的回空字串。
 */
export function askAboutLetter(characterId: string, userName: string, now = Date.now()): string {
  const waiting = loadFutureLetters().filter(l => l.characterId === characterId && l.unspoken);
  if (!waiting.length) return "";
  const arrivedAt = (l: FutureLetter) => (isUserLetter(l) ? l.replyAt : l.deliveredAt) ?? "";
  const settled = new Set(waiting.filter(l => hisLetterCameUp(characterId, arrivedAt(l)) || toldNotToAsk(characterId, arrivedAt(l))
    || loadFutureLetters().some(o => o.characterId === characterId && isUserLetter(o) && o.writtenAt > arrivedAt(l))).map(l => l.id));
  if (settled.size) saveFutureLetters(loadFutureLetters().map(l => { if (!settled.has(l.id)) return l; const { unspoken: _done, ...rest } = l; return rest; }));
  const today = zonedDay(new Date(now), userLetterZone());
  const ask = waiting.filter(l => !settled.has(l.id) && arrivedAt(l) && canAskFrom(arrivedAt(l), userLetterZone()) <= today)
    .sort((a, b) => arrivedAt(b).localeCompare(arrivedAt(a)))[0];
  return ask ? askAboutLetterLine(userName, isUserLetter(ask)) : "";
}

/** 信的長短：使用者交代的優先，再來是角色平常說話的長短；範圍只是一般情況的參考，上限不變 */
export function letterLengthRule(userName: string, min: number, max: number): string {
  return `長短先照${userName}交代的，沒交代就照你平常說話的長短：一般 ${min}～${max} 字，話少或${userName}說不用多時可以更短，最多 ${max} 字；禁止為了湊字數補感想或往事。`;
}

/** 角色回信：口吻貼角色、本體角色帶身分說明，100～400 字。written：上次寫到一半的，從斷掉的地方接下去。 */
async function writeReplyLetter(letter: FutureLetter, onSend: () => void, written = ""): Promise<{ text: string; cut: boolean }> {
  const character = loadCharacters().find(c => c.id === letter.characterId);
  if (!character) throw new Error("找不到這個角色");
  const slot = resolveAppBinding(loadBindingConfig(), letter.characterId, "letters");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) throw new Error(NO_API_MESSAGE);

  const identity = resolveUserIdentity(letter.characterId, "letters");
  const userName = identity?.name?.trim() || "對方";
  const names = { char: character.name, user: userName };
  const { receivedAt, arrival, writtenAt } = replyMoments(letter);
  // 他寫信那時還沒發生的對話不帶（隔幾天才開 App 補送時）
  const recent = recentPrivateChatLines(letter.characterId, names, 12, 160, writtenAt.toISOString());
  // 想起的記憶照信的內容找（信裡提到的事），再加最近的私聊
  const background = await buildLetterBackground(letter.characterId, identity, names, [letter.body, recent].join("\n"));

  const systemLines: string[] = [];
  systemLines.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    background ? `\n${background}\n` : "",
    `${userName}在 ${formatWrittenDate(letter.writtenAt)} 寄了一封慢信給你。現在請寫一封回信，用你自己的口吻，繁體中文（台灣用語），回應信裡的內容。`,
    replyMomentRule({ receivedAt, writtenAt, arrival, writerZone: characterLetterZone(letter.characterId), userZone: userLetterZone(), userName }),
    letterLengthRule(userName, 100, 400),
    APP_NO_INVENTED_HISTORY_RULE,
    PLAIN_TALK_RULE,
    houseProse("first", appWorldBooks(letter.characterId, "letters")),
    "只輸出回信正文，不要標題、不要說明、不要程式碼框。",
    appRealWorldSection({
      characterId: letter.characterId,
      characterName: character.name,
      characterTimeZone: character.timeZone,
      userName,
      modelName: resolveAiSelfModelName(letter.characterId) || apiConfig.defaultModel,
      now: writtenAt.getTime(),
    }),
  );
  const userParts = [
    recent ? `最近的對話：\n${recent}` : "（最近沒有對話）",
    `收到的信：\n${letter.body}`,
    "請開始回信。",
  ];
  onSend();
  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: systemLines.filter(Boolean).join("\n") },
      { role: "user", content: userParts.join("\n\n") },
      ...(written ? [{ role: "assistant" as const, content: written }, { role: "user" as const, content: llmResumeInstruction(written) }] : []),
    ],
    { temperature: 0.9, max_tokens: 1200, label: character.name },
  );
  const text = result.content?.replace(/^\s*```[a-z]*[ \t]*$/gim, "").trim();
  if (!text) throw new Error(result.error || "這次沒寫成，再試一次");
  noticeLlmCut(result.finishReason, "letters");
  return { text, cut: Boolean(llmCutReason(result.finishReason)) };
}

let delivering = false;
let replying = false;

export const letterReplyRunKey = (id: string) => `letter-reply:${id}`;

/** 自動那次沒寫成（或寫到一半 App 被關掉）：不再自己重送，由她決定要不要再請他回 */
export function isLetterReplyStuck(letter: FutureLetter): boolean {
  return isUserLetter(letter) && letter.delivered && !!letter.replyPending && (letter.replyTries ?? 0) > 0
    && !isGenerationRunning(letterReplyRunKey(letter.id));
}

/**
 * 寫一封慢信的回信：同一封同時只會寫一次。寫好先收著，到了送達時刻才拿出來（見 postReply）；
 * 時刻已經過了（隔幾天才開 App）就直接送到。
 */
export function writeSlowLetterReply(id: string): Promise<void> {
  return runGenerationOnce(letterReplyRunKey(id), async () => {
    const target = loadFutureLetters().find(l => l.id === id);
    if (!target || !target.replyPending) return;
    // 真的要送出去才記次數：還沒設好 API 不算，設好之後照樣會自動回
    const reply = await writeReplyLetter(target, () => {
      claimOnce(id, "reply");
      saveFutureLetters(loadFutureLetters().map(l => l.id === id ? { ...l, replyTries: (l.replyTries ?? 0) + 1 } : l));
    });
    const all = loadFutureLetters();
    const letter = all.find(l => l.id === id);
    if (!letter || !letter.replyPending) return;
    const { arrival, writtenAt } = replyMoments(letter);
    letter.replyPending = false;
    letter.replyDraft = reply.text;
    if (reply.cut) letter.replyDraftCut = true;
    letter.replyDueAt = arrival.toISOString();
    letter.replyDay = zonedDay(writtenAt, characterLetterZone(letter.characterId));
    saveFutureLetters(all);
    noteWritten(letter);
    postDueReplies();
  });
}

/** 到了時刻的回信送到：放進信箱，私聊提示一句 */
export function postDueReplies(now = Date.now()): number {
  const due = loadFutureLetters().filter(l => isReplyOnTheWay(l) && !(Date.parse(l.replyDueAt ?? "") > now));
  for (const { id } of due) {
    const all = loadFutureLetters();
    const letter = all.find(l => l.id === id);
    if (!letter || !isReplyOnTheWay(letter)) continue;
    letter.reply = letter.replyDraft;
    if (letter.replyDraftCut) letter.replyCut = true;
    delete letter.replyDraft;
    delete letter.replyDraftCut;
    letter.replyAt = letter.replyDueAt ?? new Date(now).toISOString();
    letter.replyOpened = false;
    letter.unspoken = true;
    saveFutureLetters(all);
    const at = new Date(letter.replyAt);
    tryNotice(() => pushLetterNotice({ characterId: letter.characterId, letterId: id, event: "reply", name: characterName(letter.characterId), at }));
  }
  return due.length;
}

/** 回信寫到一半，而且現在沒有在接著寫 */
export function isLetterReplyCut(letter: FutureLetter): boolean {
  return isUserLetter(letter) && !!letter.reply && letter.replyCut === true && !isGenerationRunning(letterReplyRunKey(letter.id));
}

/** 她按「請他寫完」：從斷掉的地方接著寫，一次只送一次；沒寫成就照原樣留著。 */
export function finishSlowLetterReply(id: string): Promise<void> {
  return runGenerationOnce(letterReplyRunKey(id), async () => {
    const target = loadFutureLetters().find(l => l.id === id);
    if (!target?.reply || !target.replyCut) return;
    const written = target.reply;
    const more = await writeReplyLetter(target, () => {}, written);
    if (!/[\p{L}\p{N}]/u.test(resumeAddition(written, more.text))) throw new Error("這次沒有接下去，可以再按一次");
    const all = loadFutureLetters();
    const letter = all.find(l => l.id === id);
    if (!letter || letter.reply !== written) return;
    letter.reply = joinResume(written, more.text);
    if (more.cut) letter.replyCut = true;
    else delete letter.replyCut;
    saveFutureLetters(all);
    noteWritten(letter);
  });
}

// 兩個分頁各有自己的一份資料：誰先送的記在兩邊都看得到的地方，另一邊就不再送一次
const CLAIM_KEY = "float_letter_claims_v1";
/** 過了這麼久還沒看到結果，就當另一邊沒做成（寫到一半被關掉），可以再送 */
const CLAIM_TTL_MS = 6 * 60 * 60_000;
function readClaims(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(CLAIM_KEY) ?? "{}");
    const recent = Object.entries(saved && typeof saved === "object" ? saved : {}).filter(([, at]) => Date.now() - Number(at) < CLAIM_TTL_MS);
    return Object.fromEntries(recent.map(([key, at]) => [key, Number(at)]));
  } catch { return {}; }
}
const claimedElsewhere = (id: string, step: "deliver" | "reply"): boolean => `${step}:${id}` in readClaims();
function claimOnce(id: string, step: "deliver" | "reply"): void {
  try { window.localStorage.setItem(CLAIM_KEY, JSON.stringify({ ...readClaims(), [`${step}:${id}`]: Date.now() })); } catch { /* 存不了就照舊 */ }
}

const needsAutoReply = (l: FutureLetter) => isUserLetter(l) && l.delivered && !!l.replyPending && !(l.replyTries ?? 0) && !claimedElsewhere(l.id, "reply");

/** 到期的慢信各自動回一次；沒寫成就停，不自己重送（API 按次計費）。 */
async function processPendingReplies(): Promise<void> {
  if (replying) return;
  replying = true;
  try {
    for (const { id } of loadFutureLetters().filter(needsAutoReply)) {
      try {
        await writeSlowLetterReply(id);
      } catch (err) {
        console.warn("[future-letters] reply failed", err);
      }
    }
  } finally {
    replying = false;
  }
}

/** 送出到時刻的信和回信。先標記已送達再推訊息；每封都重新讀一次，避免兩個分頁重複送。 */
export function deliverDueFutureLetters(now = Date.now()): number {
  if (typeof window === "undefined" || delivering) return 0;
  delivering = true;
  let count = 0;
  let needReplies = false;
  try {
    postDueReplies(now);
    const knownIds = new Set(loadCharacters().map(c => c.id));
    const dueIds = loadFutureLetters()
      .filter(l => !l.delivered && knownIds.has(l.characterId) && letterArrivesAt(l).getTime() <= now && !claimedElsewhere(l.id, "deliver"))
      .map(l => l.id);
    for (const id of dueIds) {
      const all = loadFutureLetters();
      const letter = all.find(l => l.id === id);
      if (!letter || letter.delivered) continue;
      // 記真正送到的時刻，不是打開 App 的時間；路上改過時區就照送到那天寫
      const arrival = letterArrivesAt(letter);
      letter.deliverOn = letterArrivalDay(letter);
      letter.delivered = true;
      letter.deliveredAt = arrival.toISOString();
      claimOnce(id, "deliver");
      const fromUser = isUserLetter(letter);
      if (fromUser) {
        letter.replyPending = true;
        letter.replyTries = 0;
      } else {
        letter.opened = false;
        letter.unspoken = true;
      }
      saveFutureLetters(all);
      const name = characterName(letter.characterId);
      tryNotice(() => pushLetterNotice(fromUser
        // 不是她在聊天裡說話：畫面只有一行，也不會被當成「還沒回她」而自動回一次；原文放在只給他和記憶整理讀的那段
        ? { characterId: letter.characterId, letterId: id, event: "arrived", name, at: arrival, told: receivedLetterNote(userNameFor(letter.characterId), letter.body, formatWrittenDate(letter.writtenAt), describeMoment(arrival, characterLetterZone(letter.characterId))) }
        : { characterId: letter.characterId, letterId: id, event: "letter", name, at: arrival }));
      count += 1;
    }
    needReplies = loadFutureLetters().some(l => needsAutoReply(l) && knownIds.has(l.characterId));
  } finally {
    delivering = false;
  }
  if (needReplies) void processPendingReplies();
  return count;
}
