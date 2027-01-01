// lib/her-corrections.ts — 她改口、取消，當下就算數：從最近的聊天看出她在更正什麼，對得上的舊記憶送出時寫明是以前的說法。
// 只看字，不打 API；不改也不刪存好的記憶（整理時才標成過去，見 markPastMemories）。
// 對不上是哪一件就不動。開玩笑、反問、引用、別人的事、故事裡的事都不算。
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { speakerRole } from "./chat-line-notes";
import { futureDaysIn } from "./date-anchors";
import { zonedDay } from "./letter-post";
import { sentNoteOf, setSentNote } from "./memory-sent-notes";
import type { MemoryEntry } from "./memory-types";
import { isPinned } from "./memory-rooms";
import { getLastSummarizedTimestamp } from "./memory-storage";
import { compareTime } from "./time-order";
import { canon, flatNot, sharedLength, sharesMatter, toldByOthers, withoutDates } from "./memory-stance";
import { callsFor, othersIn } from "./memory-calls";
import { planWords } from "./plan-cooldown";
import { getSystemTimeZone } from "./character-time";
import { loadCharacters } from "./character-storage";
import { resolveUserIdentity } from "./settings-storage";
import { userPronouns } from "./user-pronouns";

export type HerCorrection = {
  /** 她那則訊息 */
  id: string;
  at: string;
  /** 她說的那句 */
  said: string;
  /** cancel：約好、要做的事不算數了；change：說法改了 */
  kind: "cancel" | "change";
  /** now：從現在起；today：只有這一次；other：說的是別人 */
  scope: "now" | "today" | "other";
  /** 話裡自己就寫明在取消或更正，不必對得上什麼才算 */
  sure: boolean;
  /** 在講哪件事；話裡沒講的，用前面幾句 */
  matter: string[];
  /** 以前的說法是哪一句（「不是 A，是 B」的 A、「以前 A，現在 B」的 A、「A 的是我妹」的 A） */
  former?: string;
  /** 「豆豆是貓啦 不是狗」：說的是哪個、錯的是什麼 */
  flat?: { about: string; wrong: string };
};

type Line = Pick<ChatMessage, "role" | "content" | "createdAt"> & Partial<Pick<ChatMessage, "id" | "mediaType" | "mediaData" | "isRetracted">>;

const JOKING = /開玩笑|騙[你妳]|逗[你妳]|鬧[你妳]|才怪|假的啦|愚人節|亂講的|說說而已|唬[你妳]|整[你妳]的/;
/** 「我不是開玩笑」「沒騙你」是在強調認真；「是不是開玩笑」「不是開玩笑嗎」還是在問 */
const SERIOUS = /(?<!是)(?:不是|沒有?|不)(?:在|跟[你妳]|要|想)*(?:開玩笑|騙[你妳]|逗[你妳]|鬧[你妳]|唬[你妳]|亂講的|說說而已)(?!的?[嗎吧]|的?[?？])/g;
/** 引號裡是別人的話；整則都在引號裡的才算她自己說的 */
const unquoted = (text: string) => { const own = text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/g, " "); return own.trim() ? own : text; };
export const saysJoking = (text: string): boolean => JOKING.test(unquoted(text).replace(SERIOUS, " "));
/** 約看電影、看展是真的約，不是故事裡的事 */
const OUTING = /(?:電影|影集|漫畫|小說)(?:約會|票|院|場次|行程|之夜|首映|展|課|讀書會)|(?<!部)電影(?=(?:都|就|要|先|臨時|被|已經)*(?:取消(?!上映)|作罷|泡湯|告吹|不(?:去|約|看)了|改期|延期))|(?<=取消(?:了)?(?:我們)?(?:今天|明天|今晚|明晚|後天|週.|星期.|禮拜.)?的?(?:看|去看)?)電影(?![裡中])/g;
const tellsStory = (text: string): boolean => STORY.test(text.replace(OUTING, " "));
const STORY = /故事|劇情|小說|電影|影集|這部劇|那部劇|遊戲裡|夢到|夢見|夢裡|台詞|扮演|設定裡|角色|漫畫|主角|男主|女主|歌詞/;
/** 還在想、在假設，或在反問 */
const UNSURE = /如果|要是|假如|萬一|可能|也許|搞不好|該不會|難道|怎麼可能|怎麼會|不會是|想(?:要)?(?:取消|改)|考慮|差點|希望|能不能|可不可以|可以.{0,6}[嗎吗]|要不要|是不是|好不好|會不會|還是.*[?？嗎吗]|[嗎吗呢][?？]?$|[?？]$|以為|誰說|不是說/;
const PERSON = "(?:我)?(?:朋友|同事|同學|媽媽?|爸爸?|哥哥?|弟弟?|姊姊?|姐姐?|妹妹?|老師|老闆|主管|室友|鄰居|奶奶|爺爺|外婆|外公|阿姨|叔叔|舅舅|姑姑|表[哥姊弟妹]|堂[哥姊弟妹]|客戶|家人|閨蜜|兒子|女兒|他們|她們|他|她|別人|人家)";
const CANCEL = /取消|作罷|泡湯|告吹|停辦|不(?:去|考|約|辦|來|用考|用去|用交|用上台|用面試)了|(?:我們|先|就)不見了|不能去了|不成行|別約了/;
/** 「拜託不要取消」「別不去了」：是在留住，不是取消 */
const KEEP_IT = /(?:不要|別|不准|不許|不可以|不能|不行)(?:再|又|說|就|隨便|突然|臨時|給我|跟我)*(?:取消|作罷|泡湯|告吹|停辦|不(?:去|來|考|約|辦)了)/;
const NOT_CANCELLED = /(?:沒有?|不會|不用|(?<!不[得能])不|別|還沒)取消|恢復|照常|照舊|照原|還是(?:要|會)(?:去|考|辦|見|約)/;
/** 取消的是這些，不是約定 */
const NOT_A_PLAN = /取消(?:了)?(?:訂閱|追蹤|關注|訂單|會員|預購|鬧鐘|收藏|置頂|隱藏|靜音|釘選|按讚|這個字)|(?:訂閱|追蹤|訂單|會員|預購|鬧鐘|收藏|置頂)(?:都|已經|被|我)*取消/;
const WRONG = /(?:說|講|記|搞|打|弄|寫|聽)錯/;
const MOVED = /改期|延期|延後|延到|提前到|改(?:到|約|成|在)|換(?:到|成)/;
const THIS_TIME = /今天|今晚|今早|這次|這一次|這餐|這杯|這碗|先不/;
const FROM_NOW = /以後|之後都|再也|從今|從現在|現在|不再|其實|已經|戒|改[吃喝用搭]|本來就|一直都|都不|從來/;
/** 記憶自己已經寫明是以前的、後來改了 */
const ALREADY_PAST = /以前|曾經|後來|本來|原本|取消|改成|改到|改約|不再|延期|故事裡/;
/** 說的是某一次發生的事，不是一直都這樣 */
const EPISODE = /昨天|前天|那天|那晚|那次|上次|剛剛|當時|當下/;
const PLAN = /約好|說好|講好|答應|約定|要去|一起去|見面|碰面|考試|面試|門診|看醫生|看牙|出差|報告|截止|明天|後天|今晚|週|星期|禮拜|\d+\/\d+|號|準備|提醒/;
const FEEL = /不?喜歡|討厭|最?愛|害怕|怕|習慣|覺得|想要|可以|需要|開始/g;
/** 講喜好、習慣的說法 */
const TASTE = /喜歡|討厭|愛|怕|吃|喝|加|要|碰|養|抽|過敏|習慣/;
/** 一直都這樣、從此都這樣的說法 */
const STANDING = /以後|再也|從今|不再|戒|改[吃喝用搭]|本來就|一直|從來|喜歡|怕|愛|討厭|習慣|過敏|都不|都會/;
const NEGATIVE = /不|沒|未|別|無法|討厭|戒|拒/;
const NOT_NEGATIVE = /(.)[不沒]\1|不錯|不過|不只|不但|不管|不小心|忍不住|差不多|不好意思|對不起|沒問題|沒關係|沒錯|沒想到/g;

/** 引號、括號、標籤裡的不是她現在要說的 */
const outside = (text: string) => text.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|（[^）]*）|\([^)]*\)|\*[^*]*\*|\[[^\]\n]*\]/g, " ");
const sentences = (text: string) => outside(text).split(/(?<=[。！？!?\n～~；;])/).map(part => part.trim()).filter(Boolean);
/** 「Kevin 很喜歡」的空格不是斷句 */
const clauses = (text: string) => text.replace(/(?<=[A-Za-z])\s+(?=\p{Script=Han})/gu, "").split(/[，,。！？!?\n～~；;、\s]+/).filter(Boolean);
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");
const negative = (text: string) => NEGATIVE.test(text.replace(NOT_NEGATIVE, ""));
/** 只剩在講哪件事的字：日期、語助詞、代詞不算 */
const matterOf = (text: string) => withoutDates(text).replace(/\||我們?|[你妳]們?|那個|這個|那場|這場|那件事|這件事|行程|約會|約定|見面|的約|剛剛|突然|臨時|已經|通知|決定|確定|因為|所以|然後|欸|誒|[了啦喔哦啊呀耶嘛吧的被就又都要約]/g, " ").replace(/\s+/g, " ").trim();
const nothingLeft = (matter: string) => letters(matter).length < 2;

/** 說的是別人的事：「我朋友說她不去了」「我朋友的考試取消了」；「老師說考試取消了」是在轉告她自己的事 */
function someoneElses(clause: string): boolean {
  const hit = new RegExp(`(?<![跟和陪幫替與找約給])${PERSON}(說|講|問|的)?`).exec(clause);
  if (!hit) return false;
  if (hit[1] !== "說" && hit[1] !== "講") return true;
  return !/取消|停辦|延期|改期|泡湯/.test(clause) || new RegExp(PERSON).test(clause.slice(hit.index + hit[0].length)) || /我/.test(clause.slice(hit.index + hit[0].length));
}

// ── 整理記憶時：她這句是不是認真說的 ─────────────────────────────

const LAUGH = /哈{2,}|嘻嘻|呵呵|笑死/;
/** 她強調自己是認真的 */
export const saysSerious = (text: string): boolean => /認真/.test(text) || new RegExp(SERIOUS.source).test(text);
/** 「騙你的啦」是在說前面那句不是真的；「我不會騙你」「是不是騙你」「他騙你的」不是 */
const NOT_CONFESSING = /(?:(?<!跟)[你妳][^，。]{0,4}|[少別愛]|不要)開玩笑|開玩笑(?![的啦。！～~，,\s]|而已|$)/g;
const takesBack = (text: string): boolean => saysJoking(text.replace(NOT_CONFESSING, " ")) && !UNSURE.test(text) && !/[會敢想別]騙|被/.test(text) && !someoneElses(text);

/** 一則話分成說笑的和不是說笑的：說笑的那句和它前面的都不算真的，後面在笑的也不算 */
export function splitJoke(text: string): Array<{ text: string; joke: boolean }> {
  if (!saysJoking(text)) return [{ text, joke: false }];
  const parts = text.split(/(?<=[，,。！？!?\n～~；;、\s])/), at = parts.findIndex(part => saysJoking(part));
  const own = at < 0 ? text : parts.slice(0, at + 1).join(""), rest = text.slice(own.length);
  return !rest.trim() || LAUGH.test(rest) ? [{ text, joke: true }] : [{ text: own, joke: true }, { text: rest, joke: false }];
}

type Said = { id: string; by: "user" | "me" | "other"; text: string };
/** 她後來說是騙人的那幾則 → 是哪一則說破的。只往回看剛剛那一段：最近的那句，加上他接話時講到的那幾句 */
export function jokedLines(lines: readonly Said[]): Map<string, Said> {
  const out = new Map<string, Said>();
  lines.forEach((line, at) => {
    if (line.by !== "user" || !takesBack(line.text)) return;
    // 同一則裡前面已經有話：說的就是那幾句
    const own = splitJoke(line.text)[0].text.split(/[，,。！？!?\n～~；;、\s]+/).filter(part => part && !saysJoking(part));
    if (own.some(part => letters(part.replace(LAUGH, "")).length >= 4)) return;
    let end = at - 1;
    while (end >= 0 && at - end <= 12 && lines[end].by !== "user") end -= 1;
    if (end < 0 || lines[end].by !== "user") return;
    const burst: Said[] = [];
    for (let i = end; i >= 0 && burst.length < 6 && lines[i].by === "user"; i -= 1) if (letters(lines[i].text.replace(LAUGH, "")).length >= 2) burst.push(lines[i]);
    const told = burst.filter(one => !UNSURE.test(one.text)), last = told[0];
    if (!last) return;
    const heard = lines.slice(end + 1, at).map(one => canon(one.text));
    const hit = told.filter((one, i) => i === 0 || heard.some(text => sharesMatter(text, canon(one.text))));
    // 「下禮拜的飛機」接在「我搬去日本了」後面：沒說是誰，跟前面那句是同一件
    if (!last.text.includes("我") && told[1] && !hit.includes(told[1])) hit.push(told[1]);
    for (const one of hit) out.set(one.id, line);
  });
  return out;
}

/** 她認真講出來的那幾小句：在鬧、在問、在假設、說故事、說別人的都不算。content 寫的就是那個人的，照算 */
export function plainlySaid(text: string, content: string): string {
  // 「電影改週六」是真的約，content 自己也寫看電影
  if (saysJoking(text) || (tellsStory(text) && !tellsStory(content))) return "";
  const person = new RegExp(PERSON), parts = sentences(text).filter(sentence => !UNSURE.test(sentence)).flatMap(clauses), others = othersIn(parts);
  return parts.filter((clause, i) => !toldByOthers(clause) && (!others[i] || content.includes(others[i])))
    .filter(clause => !someoneElses(clause) || content.includes((person.exec(clause)?.[0] ?? "").replace(/^我/, "")[0] ?? "\0")).join("，");
}

/** 「X 是 A 不是 B」裡的 X 和 B；X 只寫「我」「牠」的對不上是哪個，不算 */
function flatOf(sentence: string): HerCorrection["flat"] | undefined {
  const hit = flatNot(sentence), about = hit?.about.replace(/其實|應該|明明|才$/g, "") ?? "";
  return hit && hit.right !== hit.wrong && letters(about).length >= 2 && !/[我你妳他她牠它]|^[這那]/.test(about) ? { about, wrong: hit.wrong } : undefined;
}
/** 這條記憶還在說 X 是 B：「豆豆是小滿的狗」「一隻狗叫豆豆」。「豆豆不是狗」「豆豆會跟狗打架」不算 */
function saysFlat(text: string, { about, wrong }: NonNullable<HerCorrection["flat"]>): boolean {
  const plain = canon(text), esc = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), a = esc(about), b = esc(wrong);
  return new RegExp(`${a}(?:就|其實|也|還)?是(?![^，。；！]*(?:不|沒|怕|像|跟|和))[^，。；！]{0,10}(?<!熱|像)${b}(?=$|[，。；！]|了|啦|喔)|(?:隻|條|的|養了?)${b}[，]?(?:名字)?(?:叫做?|名叫|是)?${a}`).test(plain);
}

/** 她這則在更正或取消什麼；看不出來回 null */
export function readCorrection(line: Line, before: readonly string[] = []): HerCorrection | null {
  const text = line.content ?? "";
  if (saysJoking(text) || tellsStory(text)) return null;
  const base = { id: line.id ?? "", at: line.createdAt, said: outside(text).replace(/\s+/g, " ").replace(/；/g, "，").trim().slice(0, 60) };
  for (const sentence of sentences(text)) {
    const parts = clauses(sentence), asks = (part: string) => UNSURE.test(part) || (part === parts.at(-1) && UNSURE.test(sentence.slice(sentence.lastIndexOf(part)))) || UNSURE.test(parts.slice(0, parts.indexOf(part)).join("，").match(/難道|如果|要是|假如|萬一|以為/)?.[0] ?? "");
    const matterFrom = (own: string): string[] => nothingLeft(own) ? before.slice(-4).filter(text => PLAN.test(text)) : [own];
    // 「怕打雷的是我妹」「怕打雷的不是我」
    const other = new RegExp(`^(.{1,14}?)的(?:那個)?(?:人)?(?:其實)?(?:是${PERSON}|不是我)(?:$|[，,。！!～~啦啊喔耶的不])`).exec(sentence);
    if (other && !UNSURE.test(sentence) && !/^(?:我|[你妳])?(?:說|講|問)/.test(other[1])) return { ...base, kind: "change", scope: "other", sure: true, matter: [other[1]], former: other[1] };
    for (const part of parts) {
      if (!CANCEL.test(part) || asks(part) || NOT_CANCELLED.test(part) || KEEP_IT.test(part) || NOT_A_PLAN.test(sentence) || someoneElses(part)) continue;
      return { ...base, kind: "cancel", scope: "now", sure: true, matter: matterFrom(matterOf(sentence.replace(CANCEL, " "))) };
    }
    if (KEEP_IT.test(sentence) || UNSURE.test(sentence) || parts.some(part => someoneElses(part))) continue;
    const past = /以前(.{2,20}?)[，,]?(?:但|可是)?(?:現在|後來)(.{2,})/.exec(sentence);
    if (past) return { ...base, kind: "change", scope: "now", sure: false, matter: [past[1]], former: past[1] };
    const wrong = WRONG.test(sentence) || /更正/.test(sentence);
    const notThis = /(?<!是)不是([^，,。！!～~]{1,12}?)(?:[，,]\s*(?:而)?是|而是|啦|喔|[。！!～~，,]|$)/.exec(sentence);
    const flat = flatOf(sentence);
    if (notThis && letters(notThis[1]).length >= 2 && !/^(?:這樣|故意|不|我|[你妳]|因為|只)/.test(notThis[1])) return { ...base, kind: "change", scope: "now", sure: wrong, matter: [notThis[1]], former: notThis[1], ...(flat ? { flat } : {}) };
    if (flat) return { ...base, kind: "change", scope: "now", sure: wrong, matter: [flat.about], flat };
    if (wrong) return { ...base, kind: "change", scope: "now", sure: true, matter: matterFrom(matterOf(sentence.replace(WRONG, " "))) };
    if (MOVED.test(sentence)) return { ...base, kind: "change", scope: "now", sure: false, matter: matterFrom(matterOf(sentence.replace(MOVED, " "))) };
    if (FROM_NOW.test(sentence) || parts.some(part => TASTE.test(part))) {
      // 「昨天沒喝咖啡」「沒吃晚餐」是某一次的事，不是改口
      if (!FROM_NOW.test(sentence) && !THIS_TIME.test(sentence) && (/沒|昨|早上|晚上|中午|下午|剛/.test(sentence) || EPISODE.test(sentence))) continue;
      // 「不想吃火鍋」說的是現在，不是從此不喜歡
      const once = (THIS_TIME.test(sentence) && !/以後|再也|從今|從現在|不再|戒/.test(sentence)) || (/想|要/.test(sentence) && !STANDING.test(sentence));
      return { ...base, kind: "change", scope: once ? "today" : "now", sure: false, matter: [sentence] };
    }
  }
  return null;
}

/** 一段聊天裡還算數的更正（舊到新）：後來說是開玩笑、說沒取消的拿掉 */
export function correctionsIn(history: readonly Line[]): HerCorrection[] {
  const out: HerCorrection[] = [];
  const said: string[] = [];
  let since = 0;
  for (const line of history) {
    if (line.isRetracted || (line.mediaType && line.mediaType !== "quote") || typeof line.content !== "string" || !line.content.trim() || line.content.length > 600) continue;
    const role = speakerRole(line as ChatMessage);
    if (role !== "user") { if (role === "assistant") said.push(line.content); continue; }
    since += 1;
    if (saysJoking(line.content) && since <= 3) out.pop();
    if (NOT_CANCELLED.test(line.content) && !UNSURE.test(line.content)) {
      const own = matterOf(outside(line.content).replace(/(?:沒有?|不會|不用|不|別|還沒)取消|恢復|照常|照舊|還是|其實/g, " "));
      const at = out.map(item => item.kind === "cancel" && (nothingLeft(own) || item.matter.some(text => sharesMatter(canon(text), canon(own))))).lastIndexOf(true);
      if (at >= 0) out.splice(at, 1);
    }
    const kept = outside(line.content);
    if (KEEP_IT.test(kept) && !UNSURE.test(kept)) {
      // 「算了，不要取消」接著剛才那件；有講是哪一件的，要對得上才算
      const rest = kept.replace(KEEP_IT, " "), own = matterOf(rest), date = /約|見面|行程/;
      const bare = nothingLeft(rest.replace(/拜託|算了|還是|其實|好啦|求[你妳]|[那就吧了啦喔好我們你妳]/g, ""));
      const at = out.map(item => item.kind === "cancel" && (bare || (date.test(rest) && date.test(item.said)) || (!nothingLeft(own) && item.matter.some(text => sharesMatter(canon(text), canon(own)))))).lastIndexOf(true);
      if (at >= 0) out.splice(at, 1);
    }
    const found = readCorrection(line, said.slice(-4));
    if (found) { out.push(found); since = 0; }
    said.push(line.content);
  }
  return out;
}

const KEEP_LINES = 300;
const KEEP_MS = 45 * 86_400_000;

/** 這個角色聽得到的聊天（私聊、他在的群）裡，她最近更正過的 */
export function recentCorrections(characterId: string, now = Date.now()): HerCorrection[] {
  try {
    return loadChatSessions()
      .filter(session => session.isGroup ? !session.isSpectator && session.participantIds?.includes(characterId) : session.contactId === characterId)
      .flatMap(session => correctionsIn(loadChatMessages(session.id, KEEP_LINES)))
      .filter(item => { const at = Date.parse(item.at); return at <= now && now - at < KEEP_MS; })
      .sort((a, b) => a.at.localeCompare(b.at));
  } catch { return []; }
}

/** 說了、還沒整理進長期記憶，而且話裡寫明在取消或更正的那幾句：整理過的已經照改在記憶裡，不再用比字的方式標一次 */
const unsettled = (characterId: string, now: number): HerCorrection[] => {
  const done = getLastSummarizedTimestamp(characterId);
  return recentCorrections(characterId, now).filter(item => item.sure && item.scope !== "today" && (!done || compareTime(item.at, done) > 0));
};

// ── 對上是哪一條 ─────────────────────────────

export type CorrectionNames = { user: string; she: string; timeZone: string; /** 看她平常怎麼叫自己 */ characterId?: string };
export function correctionNames(characterId: string): CorrectionNames {
  try {
    const identity = resolveUserIdentity(characterId, "chat");
    return { characterId, user: identity?.name?.trim() || "對方", she: userPronouns(identity?.gender).third, timeZone: loadCharacters().find(item => item.id === characterId)?.timeZone || getSystemTimeZone() };
  } catch { return { user: "對方", she: "", timeZone: getSystemTimeZone() }; }
}

/** at：什麼時候知道的；plan：約好、要做的事；days：已經知道是哪幾天 */
export type Claim = { text: string; at: string; plan: boolean; days?: string[] };

const daysOf = (text: string, at: string, zone: string) => { const time = new Date(at); return Number.isFinite(time.getTime()) ? futureDaysIn(text, zonedDay(time, zone)).map(item => item.day) : []; };
const meets = (a: readonly string[], b: readonly string[]) => a.some(item => b.includes(item));

/** 這一段寫的是不是她的事（「我」是他） */
function aboutHer(clause: string, whole: string, { user, she }: CorrectionNames): boolean {
  const who = [user, "對方", "使用者", ...(she ? [she] : [])];
  if (/我/.test(clause) && !who.some(word => clause.includes(word))) return false;
  return who.some(word => whole.includes(word));
}

const EATEN = /(吃|喝|加|要|怕|碰|養|抽|愛|喜歡|討厭|過敏)(?:了|過)?((?![了過的完])[\u4e00-\u9fff])(?=$|[^\u4e00-\u9fff]|了|啦|喔|的|啊|耶|過敏)/;
/** 她現在說的跟這一段記憶意思相反 */
function contradicts(claim: string, said: string, names: CorrectionNames): boolean {
  if (EPISODE.test(claim)) return false;
  return clauses(claim).some(one => aboutHer(one, claim, names) && clauses(said).some(other => {
    if (negative(one) === negative(other)) return false;
    if (sharesMatter(canon(one.split(names.user).join("|")).replace(FEEL, "，"), canon(other).replace(FEEL, "，"))) return true;
    // 只有一個字的東西（蔥、貓、酒）：兩邊都要是在講吃不吃、怕不怕
    const thing = EATEN.exec(other)?.[2];
    return Boolean(thing && new RegExp(`(?:吃|喝|加|要|怕|碰|養|抽|愛|喜歡|討厭)[^，。]{0,2}${thing}`).test(one));
  }));
}

/** 她那句裡，跟這條記憶有關的部分：說別人的（「佩佩超愛吃香菜」）、別人說的拿掉，除非這條記憶本來就寫了那個人 */
function saidAbout(item: HerCorrection, names: CorrectionNames): (claim: Claim) => string {
  const parts = clauses(item.said);
  let others = othersIn(parts, [names.user]);
  if (others.some(Boolean) && names.characterId) others = othersIn(parts, [names.user, ...callsFor(names.characterId).her]);
  const told = parts.map(toldByOthers);
  return claim => parts.filter((_, i) => !told[i] && (!others[i] || claim.text.includes(others[i]))).join("，");
}

/** 這次更正說的是哪幾條；有兩件不一樣的事都像，就當作對不上 */
export function matchCorrection<T extends Claim>(item: HerCorrection, claims: readonly T[], names: CorrectionNames): T[] {
  const about = saidAbout(item, names), whole = clauses(item.said).join("，"), relayed = item.kind === "cancel" && /說|講|通知/.test(item.said);
  const known = claims.filter(claim => claim.at < item.at && !ALREADY_PAST.test(claim.text));
  const moved = item.kind === "change" && item.former === undefined && MOVED.test(item.said);
  if (item.kind === "change" && !moved && item.flat) {
    const still = known.filter(claim => saysFlat(claim.text, item.flat!));
    return item.former === undefined ? still : [...new Set([...still, ...matchCorrection({ ...item, flat: undefined }, claims, names)])];
  }
  if (item.kind === "change" && !moved) {
    if (item.former !== undefined) {
      const former = letters(item.former);
      return known.filter(claim => about(claim) === whole && clauses(claim.text).some(one => aboutHer(one, claim.text, names) && (letters(one).includes(former) || (sharesMatter(canon(one).replace(FEEL, "，"), canon(item.former!).replace(FEEL, "，")) || singleThing(one, item.former!)) && negative(one) === negative(item.former!))));
    }
    return known.filter(claim => contradicts(claim.text, about(claim), names));
  }
  const today = zonedDay(new Date(item.at), names.timeZone), days = daysOf(item.said, item.at, names.timeZone), own = nothingLeft(matterOf(item.said.replace(CANCEL, " ").replace(MOVED, " ")));
  const fits = known.filter(claim => {
    if (!claim.plan || (!relayed && about(claim) !== whole)) return false;
    const when = claim.days ?? daysOf(claim.text, claim.at, names.timeZone);
    if (when.length && when.every(day => day < today)) return false;
    // 改期說的是新的日子，跟舊的本來就不一樣
    if (!moved && days.length && when.length && !meets(days, when)) return false;
    if (item.matter.some(text => sharesMatter(canon(claim.text.split(names.user).join("|")), canon(text)))) return true;
    // 「明天的約取消了」：沒說是什麼，靠日子和「我們」
    return own && !moved && days.length > 0 && meets(days, when) && /約|見面|一起|我們|跟我|和我|出門/.test(claim.text);
  });
  if (!mixed(fits, item, names)) return fits;
  // 「駕照考試取消了」跟兩場考試都像：留最像的那場，還分不出來就不動
  const like = fits.map(claim => Math.max(0, ...item.matter.map(text => sharedLength(canon(claim.text), canon(text))))), best = Math.max(...like);
  const closest = fits.filter((_, i) => like[i] === best);
  return closest.length < fits.length && !mixed(closest, item, names) ? closest : [];
}
/** 對上的裡面有兩件不一樣的事 */
function mixed(fits: readonly Claim[], item: HerCorrection, names: CorrectionNames): boolean {
  const facts = fits.map(claim => ({ when: claim.days ?? daysOf(claim.text, claim.at, names.timeZone), words: planWords(claim.text, [names.user, ...item.matter.flatMap(text => planWords(text))]) }));
  return facts.some((a, i) => facts.some((b, j) => j > i && (a.when.length && b.when.length ? !meets(a.when, b.when) : a.words.length > 0 && b.words.length > 0 && !meets(a.words, b.words) && !a.words.some(word => b.words.some(other => other.includes(word) || word.includes(other))))));
}
function singleThing(one: string, said: string): boolean {
  const thing = EATEN.exec(said)?.[2];
  return Boolean(thing && EATEN.exec(one)?.[2] === thing);
}

/** 接在那條記憶後面的說明 */
export function pastNote(item: Pick<HerCorrection, "kind" | "scope" | "said">, user: string): string {
  if (item.kind === "cancel") return `（${user}後來取消了這件事：禁止再催、再約、再提醒）`;
  if (item.scope === "other") return `（${user}後來說那是別人的事，不是${user}自己）`;
  return `（這是以前的說法；${user}後來說「${item.said}」，以後來的為準）`;
}

// ── 記憶 ─────────────────────────────

/** 這條記憶算不算還沒到的約定、要做的事 */
export const isPlanEntry = (entry: MemoryEntry, now: number): boolean => isPinned(entry, now) || entry.metadata?.block === "promises" || entry.category === "promise" || entry.metadata?.room === "hopes"
  || (PLAN.test(entry.content) && now - Date.parse(entry.createdAt) < 45 * 86_400_000 && !EPISODE.test(entry.content) && futureDaysIn(entry.content, zonedDay(new Date(entry.createdAt), getSystemTimeZone())).length > 0);

/** 這條是什麼時候知道的：照她的更正改過的，從她那句算起，那句和更早的就不會再對上改好的內容 */
const knownAt = (entry: MemoryEntry): string => {
  const last = (Array.isArray(entry.metadata?.corrections) ? entry.metadata.corrections as Array<{ at?: string; saidAt?: string }> : []).at(-1), at = last?.saidAt ?? last?.at ?? "";
  return at > entry.createdAt ? at : entry.createdAt;
};
const claimOf = (entry: MemoryEntry, now: number): Claim & { entry: MemoryEntry } => ({ text: entry.content, at: knownAt(entry), plan: isPlanEntry(entry, now), entry });

/** 每一條對上了哪個更正（id → 最新的那個）；只說這一次的不算改口 */
export function correctedEntries(characterId: string, entries: readonly MemoryEntry[], now = Date.now()): Map<string, HerCorrection> {
  const out = new Map<string, HerCorrection>();
  const found = unsettled(characterId, now);
  if (!found.length) return out;
  const names = correctionNames(characterId), claims = entries.filter(entry => entry.type === "long_term").map(entry => claimOf(entry, now));
  for (const item of found) for (const claim of matchCorrection(item, claims, names)) out.set(claim.entry.id, item);
  return out;
}

/** 好幾件寫在一起的（核心記憶、常駐認知）：只在對上的那一句後面接說明 */
export function noteInside(characterId: string, content: string, at: string, plan: boolean, split: RegExp, now = Date.now()): { text: string; found: HerCorrection[] } {
  const found = unsettled(characterId, now);
  if (!found.length) return { text: content, found: [] };
  const names = correctionNames(characterId), used = new Set<HerCorrection>();
  const parts = content.split(split).map(text => ({ text, at, plan: plan || PLAN.test(text) }));
  // 主詞常只寫在第一句
  const claims = parts.map(part => ({ ...part, text: plan || part.text.includes(names.user) ? part.text : `${names.user}${part.text}`, part }));
  const notes = new Map<object, string>();
  for (const item of found) for (const claim of matchCorrection(item, claims, names)) { notes.set(claim.part, pastNote(item, names.user)); used.add(item); }
  return { text: parts.map(part => { const note = notes.get(part), tail = /[。；;\n]*$/.exec(part.text)![0]; return note ? `${part.text.slice(0, part.text.length - tail.length)}${note}${tail}` : part.text; }).join(""), found: [...used] };
}

/** 這次拿出來的記憶：對上她後來改口的，掛上要接在後面的說明（只跟著這份走，不存檔） */
export function attachPastNotes(characterId: string, entries: readonly MemoryEntry[], all: readonly MemoryEntry[], now = Date.now()): void {
  const live = correctedEntries(characterId, all, now);
  let user = "";
  for (const entry of entries) {
    const mark = pastMarkOf(entry);
    // 補寫以前的信：那時候她還沒改口的不寫
    const item = live.get(entry.id) ?? (mark && Date.parse(mark.at) > now ? undefined : mark);
    setSentNote(entry, item ? { text: pastNote(item, user ||= correctionNames(characterId).user), from: [item.id] } : undefined);
  }
}

/** 她這次改口，有沒有對上這些拿出來的記憶 */
export function hitsIn(characterId: string, entries: readonly MemoryEntry[], now = Date.now()): (item: HerCorrection) => boolean {
  const from = new Set(entries.flatMap(entry => sentNoteOf(entry)?.from ?? []));
  const names = correctionNames(characterId);
  const claims = entries.flatMap(entry => entry.type === "long_term" ? [claimOf(entry, now)] : entry.content.replace(/^【[^】]*】/, "").split(/[；。\n]/).filter(Boolean).map(text => ({ text: text.includes(names.user) ? text : `${names.user}${text}`, at: "", plan: PLAN.test(text) || entry.metadata?.block === "promises" })));
  return item => from.has(item.id) || matchCorrection(item, claims, names).length > 0;
}

type PlanItem = { id: string; title: string; detail?: string; location: string; date: string; createdAt: string };
/** 行程、提醒上的取消標記：是哪一則說的 */
export type CancelMark = { id: string; at: string };
/** 日程裡她取消了的是哪幾項、哪一句說的 */
export function matchCancelledPlans<T extends PlanItem>(characterId: string, items: readonly T[], now = Date.now()): Map<T, HerCorrection> {
  const out = new Map<T, HerCorrection>();
  const found = recentCorrections(characterId, now).filter(item => item.kind === "cancel");
  if (!found.length || !items.length) return out;
  const names = correctionNames(characterId);
  const claims = items.map(item => ({ item, text: `跟我約好${item.title}，${item.location}，${item.detail ?? ""}`, at: item.createdAt, plan: true, days: [item.date] }));
  for (const one of found) for (const claim of matchCorrection(one, claims, names)) if (claim.item.date >= zonedDay(new Date(one.at), names.timeZone)) out.set(claim.item, one);
  return out;
}
export const cancelledPlanItems = <T extends PlanItem>(characterId: string, items: readonly T[], now = Date.now()): T[] => [...matchCancelledPlans(characterId, items, now).keys()];

/** 標記說的那則後來不算取消了：她說沒取消、是開玩笑，改掉或收回那句。整則找不到（清掉聊天）不算，照舊當取消 */
export function cancellationUndone(characterId: string, mark: CancelMark): boolean {
  try {
    for (const session of loadChatSessions()) {
      if (session.isGroup ? !session.participantIds?.includes(characterId) : session.contactId !== characterId) continue;
      const lines = loadChatMessages(session.id), at = lines.findIndex(line => line.id === mark.id);
      // 從那句前面一點看到現在，聊再久都看得到後來的「沒取消」
      if (at >= 0) return !correctionsIn(lines.slice(Math.max(0, at - 8))).some(item => item.id === mark.id);
    }
  } catch { /* 讀不到就照舊 */ }
  return false;
}

/** 他打算主動說的那句在催已經取消的事：是哪一句取消的 */
export function cancellationOf(characterId: string, intent: string, createdAt: number, now = Date.now(), day?: string): HerCorrection | undefined {
  const found = recentCorrections(characterId, now).filter(item => item.kind === "cancel");
  if (!found.length) return undefined;
  const names = correctionNames(characterId), claim: Claim = { text: intent, at: new Date(createdAt).toISOString(), plan: true, ...(day ? { days: [day] } : {}) };
  return found.filter(item => matchCorrection(item, [claim], names).length > 0).at(-1);
}
export const urgesCancelled = (characterId: string, intent: string, now = Date.now()): boolean => Boolean(cancellationOf(characterId, intent, 0, now));

// ── 這一輪 ─────────────────────────────

/**
 * 她最新的話就是在更正：緊貼最新訊息放這幾句。沒有就回空的，提示詞一個字都不變。
 * hit：想起來的、日程裡有沒有對上這個更正的。
 */
export function correctionLines(history: readonly Line[], characterId: string, hit: (item: HerCorrection) => boolean = () => false): string[] {
  const talk = history.filter(line => !line.isRetracted && (line.role === "user" || line.role === "assistant"));
  let at = talk.length;
  while (at > 0 && speakerRole(talk[at - 1] as ChatMessage) === "user") at -= 1;
  const latest = talk.slice(at);
  if (!latest.length) return [];
  const names = correctionNames(characterId), { user } = names;
  const ids = new Set(latest.map(line => line.id ?? line.createdAt));
  // 他剛剛還照舊的說：也算手上有舊的說法
  const his = talk.slice(Math.max(0, at - 8), at).filter(line => speakerRole(line as ChatMessage) === "assistant").map(line => ({ text: `${user}${line.content.replace(/[你妳]/g, user)}`, at: "", plan: true }));
  const found = correctionsIn(talk.slice(-20)).filter(item => ids.has(item.id || item.at) && (item.sure || hit(item) || matchCorrection(item, his, names).length > 0));
  if (!found.length) return [];
  const has = (kind: HerCorrection["kind"], scope: HerCorrection["scope"]) => found.some(item => item.kind === kind && item.scope === scope);
  return [
    ...(has("cancel", "now") ? [`${user}最新這句在取消一件事：以這句為準。被取消的那件當作不會發生，禁止再催、再約、再提醒，禁止照舊的時間做準備；記憶、便利貼、日程裡還寫著的是以前的安排。`] : []),
    ...(has("change", "now") ? [`${user}最新這句在更正：以這句為準，從現在起都照新的。記憶、便利貼、日程裡跟它衝突的是以前的說法，禁止再當成現況，禁止拿舊的反駁${user}。`] : []),
    ...(has("change", "today") ? [`${user}最新這句只說這一次：這次照${user}說的，平常仍照原來的，禁止當成以後都這樣。`] : []),
    ...(has("change", "other") ? [`${user}最新這句說的是別人，不是${user}自己：禁止再把那件事算在${user}身上。`] : []),
    `沒被提到的事照舊。看不出改的是哪一件，就自然問一句，禁止自己猜。${user}問起以前，照實說以前是怎樣、後來改了。`,
  ];
}
export const CORRECTION_TITLE = (user: string) => `### ${user}剛剛改口`;

// ── 整理之後 ─────────────────────────────

/** 整理到她改口的那幾句時：對得上的舊記憶標成過去（內容一個字不改），便利貼不再置頂。沒取消的又恢復 */
export function markPastMemories(characterId: string, entries: readonly MemoryEntry[], now = Date.now()): Map<string, (entry: MemoryEntry) => MemoryEntry> {
  const out = new Map<string, (entry: MemoryEntry) => MemoryEntry>();
  const live = new Set(recentCorrections(characterId, now).map(item => item.id));
  for (const [id, item] of correctedEntries(characterId, entries, now)) {
    const old = entries.find(entry => entry.id === id)?.metadata?.past as PastMark | undefined;
    if (old?.id === item.id) continue;
    const mark = { id: item.id, at: item.at, kind: item.kind, scope: item.scope, said: item.said };
    out.set(id, entry => {
      const unpin = item.kind === "cancel" && Boolean(entry.metadata?.pinnedUntil) && !entry.metadata?.pinDone;
      return { ...entry, metadata: { ...entry.metadata, past: { ...mark, ...(unpin ? { unpinned: true } : {}) }, ...(unpin ? { pinDone: true } : {}) } };
    });
  }
  // 她後來說沒取消、收回那句：那則還在，但已經不算更正
  for (const entry of entries) {
    const mark = entry.metadata?.past as PastMark | undefined;
    if (!mark || mark.joke || live.has(mark.id) || out.has(entry.id) || !cancellationUndone(characterId, mark)) continue;
    out.set(entry.id, current => { const { past, ...metadata } = (current.metadata ?? {}) as Record<string, unknown> & { past?: PastMark }; if (past?.unpinned) delete metadata.pinDone; return { ...current, metadata }; });
  }
  return out;
}

export type PastMark = { id: string; at: string; kind: HerCorrection["kind"]; scope: HerCorrection["scope"]; said: string; /** 便利貼是因為這次取消才拿下來的 */ unpinned?: true; /** 她說那句是騙人的、開玩笑的 */ joke?: true };
export const pastMarkOf = (entry: MemoryEntry): PastMark | undefined => {
  const mark = entry.metadata?.past as PastMark | undefined;
  return mark && typeof mark === "object" && typeof mark.said === "string" ? mark : undefined;
};
