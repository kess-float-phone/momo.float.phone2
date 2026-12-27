// lib/future-letters.ts — 寫給未來的信：角色自己挑寄達日，到那天以私聊訊息送到。
import { lengthLimitText, lengthTokenCap } from "./length-limits";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { noticeLlmCut } from "./llm-cut";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { APP_NO_INVENTED_HISTORY_RULE, buildAppWorldSetting, formatUserIdentityLines, loadAppMemories, recentPrivateChatLines } from "./app-character-context";
import { loadApiConfigs, loadBindingConfig, resolveAppBinding, resolveUserIdentity } from "./settings-storage";
import { appRealWorldSection, resolveAiSelfModelName } from "./real-world/prompt";
import { fillCardNames } from "./user-macro";
import { NO_API_MESSAGE } from "./provider-error-text";
import { isGenerationRunning, runGenerationOnce } from "./generation-runs";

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
  /** 回信還沒在桌面打開 */
  replyOpened?: boolean;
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
    { temperature: 0.9, max_tokens: lengthTokenCap("letters", 1500), label: character.name },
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
  return { ok: true, letter, ...(result.wasTruncated ? { cut: true } : {}) };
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
  saveFutureLetters([...loadFutureLetters(), letter]);
  return { ok: true, letter };
}

/** 信寄到的那天和今天分開寫：隔幾天才回時，不能說成今天才收到 */
export function letterReceivedLine(letter: Pick<FutureLetter, "deliveredAt" | "deliverOn">, today: string = localDateString()): string {
  const at = letter.deliveredAt ? new Date(letter.deliveredAt) : null;
  const received = at && Number.isFinite(at.getTime()) ? localDateString(at) : letter.deliverOn || today;
  return received >= today ? `今天（${today}）你才收到。現在請寫一封回信。` : `你在 ${received} 收到。今天是 ${today}，現在請寫一封回信。`;
}

/** 信的長短：使用者交代的優先，再來是角色平常說話的長短；範圍只是一般情況的參考，上限不變 */
export function letterLengthRule(userName: string, min: number, max: number): string {
  const own = lengthLimitText("letters");
  if (own) return `長短：這封信寫${own}；禁止為了湊字數補感想或往事。`;
  return `長短先照${userName}交代的，沒交代就照你平常說話的長短：一般 ${min}～${max} 字，話少或${userName}說不用多時可以更短，最多 ${max} 字；禁止為了湊字數補感想或往事。`;
}

/** 角色回信：口吻貼角色、本體角色帶身分說明，100～400 字。 */
async function writeReplyLetter(letter: FutureLetter, onSend: () => void): Promise<string> {
  const character = loadCharacters().find(c => c.id === letter.characterId);
  if (!character) throw new Error("找不到這個角色");
  const slot = resolveAppBinding(loadBindingConfig(), letter.characterId, "letters");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) throw new Error(NO_API_MESSAGE);

  const identity = resolveUserIdentity(letter.characterId, "letters");
  const userName = identity?.name?.trim() || "對方";
  const names = { char: character.name, user: userName };
  const recent = recentPrivateChatLines(letter.characterId, names, 12, 160);
  // 想起的記憶照信的內容找（信裡提到的事），再加最近的私聊
  const background = await buildLetterBackground(letter.characterId, identity, names, [letter.body, recent].join("\n"));

  const systemLines: string[] = [];
  systemLines.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    background ? `\n${background}\n` : "",
    `${userName}在 ${formatWrittenDate(letter.writtenAt)} 寄了一封慢信給你，${letterReceivedLine(letter)}用你自己的口吻，繁體中文（台灣用語），回應信裡的內容。`,
    letterLengthRule(userName, 100, 400),
    APP_NO_INVENTED_HISTORY_RULE,
    "只輸出回信正文，不要標題、不要說明、不要程式碼框。",
    appRealWorldSection({
      characterId: letter.characterId,
      characterName: character.name,
      characterTimeZone: character.timeZone,
      userName,
      modelName: resolveAiSelfModelName(letter.characterId) || apiConfig.defaultModel,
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
    ],
    { temperature: 0.9, max_tokens: lengthTokenCap("letters", 1200), label: character.name },
  );
  const text = result.content?.replace(/^\s*```[a-z]*[ \t]*$/gim, "").trim();
  if (!text) throw new Error(result.error || "這次沒寫成，再試一次");
  noticeLlmCut(result.finishReason, "letters");
  return text;
}

let delivering = false;
let replying = false;

export const letterReplyRunKey = (id: string) => `letter-reply:${id}`;

/** 自動那次沒寫成（或寫到一半 App 被關掉）：不再自己重送，由她決定要不要再請他回 */
export function isLetterReplyStuck(letter: FutureLetter): boolean {
  return isUserLetter(letter) && letter.delivered && !!letter.replyPending && (letter.replyTries ?? 0) > 0
    && !isGenerationRunning(letterReplyRunKey(letter.id));
}

/** 寫一封慢信的回信：同一封同時只會寫一次；寫成後先關掉待辦再推訊息。 */
export function writeSlowLetterReply(id: string): Promise<void> {
  return runGenerationOnce(letterReplyRunKey(id), async () => {
    const target = loadFutureLetters().find(l => l.id === id);
    if (!target || !target.replyPending) return;
    // 真的要送出去才記次數：還沒設好 API 不算，設好之後照樣會自動回
    const reply = await writeReplyLetter(target, () => {
      saveFutureLetters(loadFutureLetters().map(l => l.id === id ? { ...l, replyTries: (l.replyTries ?? 0) + 1 } : l));
    });
    const all = loadFutureLetters();
    const letter = all.find(l => l.id === id);
    if (!letter || !letter.replyPending) return;
    letter.replyPending = false;
    letter.reply = reply;
    letter.replyAt = new Date().toISOString();
    letter.replyOpened = false;
    saveFutureLetters(all);
    try {
      // 全文在桌面信封裡；私聊只留短提示，免得先在聊天裡被看光
      const session = createOrGetSession(letter.characterId);
      pushChatMessage({ sessionId: session.id, role: "assistant", content: "📮 回了你的慢信，信收在時光信裡" });
    } catch (err) {
      console.warn("[future-letters] push reply failed", err);
    }
  });
}

const needsAutoReply = (l: FutureLetter) => isUserLetter(l) && l.delivered && !!l.replyPending && !(l.replyTries ?? 0);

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

/** 送出到期的信。先標記已送達再推訊息；每封都重新讀一次，避免兩個分頁重複送。 */
export function deliverDueFutureLetters(): number {
  if (typeof window === "undefined" || delivering) return 0;
  delivering = true;
  let count = 0;
  let needReplies = false;
  try {
    const today = localDateString();
    const knownIds = new Set(loadCharacters().map(c => c.id));
    const dueIds = loadFutureLetters()
      .filter(l => !l.delivered && l.deliverOn <= today && knownIds.has(l.characterId))
      .map(l => l.id);
    for (const id of dueIds) {
      const all = loadFutureLetters();
      const letter = all.find(l => l.id === id);
      if (!letter || letter.delivered) continue;
      letter.delivered = true;
      letter.deliveredAt = new Date().toISOString();
      const fromUser = isUserLetter(letter);
      if (fromUser) {
        letter.replyPending = true;
        letter.replyTries = 0;
      } else {
        letter.opened = false;
      }
      saveFutureLetters(all);
      try {
        const session = createOrGetSession(letter.characterId);
        pushChatMessage(fromUser
          ? {
            sessionId: session.id,
            role: "user",
            content: `✉️ 慢信（${formatWrittenDate(letter.writtenAt)} 寫的，寄到了）\n${letter.body}`,
          }
          : {
            sessionId: session.id,
            role: "assistant",
            content: `📮 寄給你一封信「${letter.title}」（${formatWrittenDate(letter.writtenAt)} 寫的），信收在時光信裡`,
          });
        count += 1;
      } catch (err) {
        console.warn("[future-letters] deliver failed", err);
      }
    }
    needReplies = loadFutureLetters().some(l => needsAutoReply(l) && knownIds.has(l.characterId));
  } finally {
    delivering = false;
  }
  if (needReplies) void processPendingReplies();
  return count;
}
