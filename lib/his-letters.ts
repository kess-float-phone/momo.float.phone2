// lib/his-letters.ts — 角色自己想寫信給她：夾在他本來就要回的那次私聊回覆裡，不多打 API。
// 條件：這個角色的開關開著、離上一封主動寫的滿她設的天數（沒設過是 7 天）、沒有主動寫的信還在路上。
import { cancelledPlanItems } from "./her-corrections";
import { isAutoApiPaused } from "./auto-api-pause";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { APP_NO_INVENTED_HISTORY_RULE } from "./app-character-context";
import { loadOwnerCalendarPlans } from "./calendar-storage";
import { loadCharacters } from "./character-storage";
import { isCharacterGone } from "./gone";
import { daysBetween, futureDaysIn } from "./date-anchors";
import { FUTURE_LETTERS_UPDATED_EVENT, OWN_LETTER_DAYS_MAX, letterClaimedAt, letterLengthRule, letterFocusRule, claimLetter, loadFutureLetters, addOwnLetter, isUserLetter, releaseLetterClaim, removeLetters, userLetterZone, type FutureLetter } from "./future-letters";
import { nextDay, readLaterRule, zonedDay } from "./letter-post";
import type { LetterInReply } from "./letter-tag";
import { SPEAK_FOR_USER_BAN } from "./not-for-user";
import { halfWidthDigits } from "./number-draft";
import { compareTime } from "./time-order";

export const HIS_LETTERS_KEY = "float_his_letters_v1";
registerKvMigration(HIS_LETTERS_KEY);
const DAY_MS = 86_400_000;
/** 至少隔幾天才能再寫一封：沒設過的天數、最多能填幾天 */
export const HIS_LETTER_DAYS = 7;
export const HIS_LETTER_DAYS_MAX = OWN_LETTER_DAYS_MAX;
export const HIS_LETTER_GAP_MS = HIS_LETTER_DAYS * DAY_MS;
/** 那一段提示詞的開頭：雲端代回的那份照這個拿掉 */
export const HIS_LETTER_MARK = "【想寫信的話】";
/** 特別的日子提前幾天告訴他 */
const SPECIAL_DAYS_AHEAD = 7;

type Pref = { off?: boolean; /** 至少隔幾天；沒有就是 7 */ days?: number; /** 上一封主動寫的時間：信刪掉也照算 */ lastAt?: string; /** 再前一封：重試那次回覆時退回去 */ prevAt?: string };

function loadPrefs(): Record<string, Pref> {
  try {
    const saved: unknown = JSON.parse(kvGet(HIS_LETTERS_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, Pref> : {};
  } catch { return {}; }
}
function savePref(characterId: string, change: (pref: Pref) => Pref): void {
  const all = loadPrefs();
  kvSet(HIS_LETTERS_KEY, JSON.stringify({ ...all, [characterId]: change(all[characterId] ?? {}) }));
}

const tell = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FUTURE_LETTERS_UPDATED_EVENT)); };

/** 新角色和現有角色都有明確的值（proactive-defaults）；沒有的只剩舊備份還原的，照舊當作開 */
export const isHisLettersOn = (characterId: string): boolean => !loadPrefs()[characterId]?.off;
export function setHisLettersOn(characterId: string, on: boolean): void {
  savePref(characterId, pref => ({ ...pref, off: !on }));
  tell();
}

/** 他至少隔幾天才會再主動寫一封；沒設過、存壞了就是 7 */
export function getHisLetterDays(characterId: string): number {
  const days = loadPrefs()[characterId]?.days;
  return Number.isInteger(days) && days! >= 1 && days! <= HIS_LETTER_DAYS_MAX ? days! : HIS_LETTER_DAYS;
}
export function setHisLetterDays(characterId: string, days: number): void {
  if (!Number.isInteger(days) || days < 1 || days > HIS_LETTER_DAYS_MAX || days === getHisLetterDays(characterId)) return;
  savePref(characterId, pref => ({ ...pref, days }));
  tell();
}

const ownLetters = (characterId: string): FutureLetter[] => loadFutureLetters().filter(l => l.characterId === characterId && !isUserLetter(l) && l.own);

export function canWriteHisLetter(characterId: string, now = Date.now()): boolean {
  if (!isHisLettersOn(characterId) || isCharacterGone(characterId) || !loadCharacters().some(c => c.id === characterId)) return false;
  const gap = getHisLetterDays(characterId) * DAY_MS;
  const own = ownLetters(characterId);
  if (own.some(l => !l.delivered)) return false;
  const times = [loadPrefs()[characterId]?.lastAt, ...own.map(l => l.writtenAt)].map(at => Date.parse(at ?? ""));
  // 另一個分頁剛寫過，這邊的存檔還沒看到
  times.push(letterClaimedAt(characterId, "own"));
  // 時間比現在晚很多（手機時間調過）的不算，不然會永遠寫不了
  return times.every(at => !Number.isFinite(at) || at > now + 86_400_000 || now - at >= gap);
}

const SPECIAL = "生日|紀念日|週年|周年|情人節";
const SPECIAL_RE = new RegExp(SPECIAL);

/** 資料裡寫的「生日：4月12日」「3/5 是紀念日」：今年過了就算明年 */
function yearlyDays(written: string, today: string): Array<{ what: string; day: string }> {
  const text = halfWidthDigits(written), iso = "\\d{4}-(\\d{1,2})-(\\d{1,2})(?!\\d)";
  const date = "(\\d{1,2})\\s*(?:月|/)\\s*(\\d{1,2})\\s*[日號]?";
  const found = [
    ...text.matchAll(new RegExp(`(${SPECIAL})[^。；;\\n\\d]{0,6}(?:\\d{4}\\s*[年/-]\\s*)?${date}`, "g")),
    ...text.matchAll(new RegExp(`${date}[^。；;，,\\n\\d]{0,6}(${SPECIAL})`, "g")),
    ...text.matchAll(new RegExp(`(${SPECIAL})[^。；;\\n\\d]{0,6}${iso}`, "g")),
    ...text.matchAll(new RegExp(`${iso}[^。；;，,\\n\\d]{0,6}(${SPECIAL})`, "g")),
  ];
  return found.flatMap(m => {
    const [month, day] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[3]];
    const at = futureDaysIn(`${month}/${day}`, today)[0]?.day
      ?? futureDaysIn(`${Number(today.slice(0, 4)) + 1}/${month}/${day}`, today)[0]?.day;
    return at ? [{ what: m[0].trim(), day: at }] : [];
  });
}

const namesIn = (text: string, raw?: string): boolean => {
  const name = raw?.trim();
  return Boolean(name && (text.includes(name) || (/^[\u4e00-\u9fff]{3}$/.test(name) && text.includes(name.slice(1)))));
};

/** 她行事曆上的紀念日、情人節寫著別的角色、沒寫到他：那是她跟別人的事，不拿給他看 */
function aboutSomeoneElse(characterId: string, item: { title: string; detail?: string }): boolean {
  const text = `${item.title} ${item.detail ?? ""}`;
  const chars = loadCharacters();
  return !namesIn(text, chars.find(c => c.id === characterId)?.name) && chars.some(c => c.id !== characterId && namesIn(text, c.name));
}

/** 她自己行事曆上的約：寫了他的名字才算跟他約的；沒寫是誰、又只有他一個人時也算。跟別人的不能說成跟他約好 */
function withHim(characterId: string, item: { title: string; location?: string; detail?: string }): boolean {
  const chars = loadCharacters(), text = `${item.title} ${item.detail ?? ""}`;
  if (namesIn(text, chars.find(c => c.id === characterId)?.name)) return true;
  return chars.length === 1 && !/[跟和與陪找]|約(?!會|定|好)/.test(text);
}

/** 接下來幾天裡的生日、紀念日、約好的日子 */
export function specialDaysAhead(characterId: string, userName: string, texts: { his: string; hers: string }, now = Date.now()): string[] {
  const today = zonedDay(new Date(now), userLetterZone());
  const out: Array<{ line: string; day: string }> = [];
  const add = (day: string, line: string) => {
    const left = daysBetween(today, day);
    if (left >= 1 && left <= SPECIAL_DAYS_AHEAD && !out.some(item => item.line === line && item.day === day)) out.push({ day, line });
  };
  for (const { what, day } of yearlyDays(texts.his, today)) add(day, `你的資料裡寫的「${what}」`);
  for (const { what, day } of yearlyDays(texts.hers, today)) add(day, `${userName}的資料裡寫的「${what}」`);
  for (const [owner, whose] of [["character", "你"], ["user", userName]] as const) {
    const items = loadOwnerCalendarPlans(owner, owner === "user" ? "self" : characterId).flatMap(plan => plan.items);
    const off = new Set(cancelledPlanItems(characterId, items.filter(item => item.date >= today), now));
    for (const item of items) {
      if (off.has(item) || item.cancelled) continue;
      if ((item.kind === "meetup" || item.agreed) && (owner === "character" || withHim(characterId, item))) add(item.date, `你和${userName}約好的「${item.title}」`);
      else if (SPECIAL_RE.test(item.title) && (owner === "character" || !aboutSomeoneElse(characterId, item))) add(item.date, `${whose}行事曆上的「${item.title}」`);
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day)).slice(0, 3).map(({ day, line }) => `${line}，還有 ${daysBetween(today, day)} 天`);
}

/** 附在私聊提示詞裡的那一小段；這次不能寫就回空字串 */
export function hisLetterOffer(characterId: string, userName: string, texts: { his: string; hers: string }, now = Date.now()): string {
  if (isAutoApiPaused() || !canWriteHisLetter(characterId, now)) return "";
  let days: string[] = [];
  try { days = specialDaysAhead(characterId, userName, texts, now); } catch { /* 日子讀不到不影響回覆 */ }
  const titles = loadFutureLetters().filter(l => l.characterId === characterId && !isUserLetter(l)).slice(-3).map(l => `「${l.title.slice(0, 20)}」`).join("、");
  return [
    `${HIS_LETTER_MARK}這次除了回聊天，你也可以另外寫一封信寄給${userName}。寫不寫由你照個性和當下的感受決定；沒有真的想寫的就不寫，禁止為了寫而寫。`,
    `- 不寫：照平常回，禁止提到信。`,
    `- 要寫：先把聊天照平常回完，句數、長短、口吻都跟平常一樣，禁止變短或寫成書信口吻。然後在整則回覆的最後面放一封，標記要寫完整：`,
    "[寄信]",
    "標題：（一句短標題）",
    "幾天後寄到：（1～365 的數字，挑得有道理）",
    "（信的正文）",
    "[/寄信]",
    `- 信寄到以前${userName}不會知道。禁止在聊天和[內心]裡先說或暗示你寫了信、想寫信。`,
    `- 信用你自己的口吻寫，${SPEAK_FOR_USER_BAN.slice(2).split("{{user}}").join(userName)}${letterLengthRule(userName, 150, 500)}${letterFocusRule()}${APP_NO_INVENTED_HISTORY_RULE}信會在那天的早上或中午送到，信裡的「今天」「明天」從你寫信的這天算起。${readLaterRule(userName, "先決定幾天後寄到再寫正文，")}`,
    titles ? `- 你寫過的信：${titles}。這封禁止重複一樣的內容和標題，開頭的稱呼和第一句的結構也要換。` : "",
    days.length ? `- 快到的日子：${days.join("；")}。要不要為它寫、哪天寄到，由你決定。` : "",
  ].filter(Boolean).join("\n");
}

/** 收下他夾在回覆裡的信。條件再看一次：等回覆的時候可能關掉了，或另一個分頁已經寫了一封。 */
export function keepHisLetter(characterId: string, written: LetterInReply, now = Date.now()): FutureLetter | null {
  if (!canWriteHisLetter(characterId, now)) return null;
  claimLetter(characterId, "own", now);
  const at = new Date(now).toISOString();
  const letter: FutureLetter = {
    id: `fl_${now}_${Math.random().toString(36).slice(2, 7)}`,
    characterId,
    writtenAt: at,
    // 照她那邊的日子算，至少隔天
    deliverOn: nextDay(zonedDay(new Date(now), userLetterZone()), written.days),
    title: written.title,
    body: written.body,
    delivered: false,
    own: true,
  };
  savePref(characterId, pref => ({ ...pref, lastAt: at, prevAt: pref.lastAt }));
  addOwnLetter(letter);
  return letter;
}

/** 她重試那次回覆：那次夾著、還沒寄到的信也當沒寫過。已經送到或她偷看過的留著。回傳撤下的那幾封，重試沒成時放回去。 */
export function withdrawHisLetters(characterId: string, since: string): FutureLetter[] {
  const gone = ownLetters(characterId).filter(l => !l.delivered && !l.peeked && compareTime(l.writtenAt, since) >= 0);
  if (!gone.length) return gone;
  removeLetters(gone.map(l => l.id));
  releaseLetterClaim(characterId, "own");
  savePref(characterId, ({ prevAt, lastAt: _last, ...rest }) => prevAt ? { ...rest, lastAt: prevAt } : rest);
  return gone;
}
