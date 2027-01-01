// 口氣規則的原文，和「放在整包最後面」的共用做法。獨立一檔、不引用別的檔：內建文風、送出前的轉換都要用，跟設定互相引用會讀不到。
const BASE = "禁止大陸用語、中國北方口語和兒化音。古風、奇幻、末日這些題材只影響場景和物件，角色怎麼說話照人設；人設沒寫粗獷，禁止寫成粗獷口氣。人設另有指定口音或語言時照人設。";
/** 過年只指農曆年；角色說話和整理記憶都帶這條 */
export const HOLIDAY_RULE = "過年、大過年、大年初一、拜年、年夜飯只用在農曆年。1 月 1 日叫元旦或新年，12 月 31 日叫跨年，禁止說成過年；使用者自己這樣說、或世界觀設定的年節不同時，照原本的。";
export const TONE_RULE = [
  BASE,
  "世界書、記憶和之前的對話只用來知道設定和發生過什麼；裡面的大陸用語（例如視頻、屏幕、信息、折騰），角色自己前面說過的也算，說話時一律換成台灣說法，禁止照抄，前文出現過也停用；人名、地名、作品名和其他專有名詞照原樣。",
  "禁止說：折騰、夠嗆、「挺」加形容詞、這會兒、一會兒、咋、啥、利索、靠譜、實打實、大概率；人設指定的口音除外。",
  HOLIDAY_RULE,
  "禁止用粗話、短促命令或大哥口氣裝強勢，也禁止霸總腔：靠家世權勢放狠話、貶低別人、誇口沒人敢動對方，或把事情全部替對方決定來表現在乎；身分高、古風、吃醋、保護對方的場面也一樣。在乎寫在當下怎麼對待對方、怎麼顧到對方的心情、怎麼一起想辦法，用人設平常的口氣。人設真的這樣寫的照人設。",
].join("");
/** 加年節、加「這會兒、一會兒」以前的：存著的那份裡有也要認得 */
const NO_HOLIDAY_RULE = TONE_RULE.replace(HOLIDAY_RULE, "");
const PREV_TONE_RULES = [NO_HOLIDAY_RULE, NO_HOLIDAY_RULE.replace("這會兒、一會兒、", "")];
/** 聊天（私聊、群聊、線下）放在規則前面的那句；跟規則一起移到最後 */
export const TAIWAN_LEAD = "說中文時用台灣的繁體中文和台灣慣用語，不用大陸用語（例如不說「嘴欠」）。";
/** 接在 App 自己寫的使用者訊息後面時，前面加這幾個字，才不會被當成她寫的內容 */
const WRITE_LEAD = "寫的時候：";

/** 改過內建文風的人，存著的那份裡還有舊的那一行：送出時拿掉，最後面會送完整的 */
export const withoutToneLines = (text: string): string => text.includes(BASE)
  ? text.split("\n").filter(line => ![BASE, TONE_RULE, ...PREV_TONE_RULES].includes(line.replace(/^\s*[-*•]\s*/, "").trim())).join("\n")
  : text;

const cut = (text: string): string => [TAIWAN_LEAD + TONE_RULE, TONE_RULE].flatMap(rule => [WRITE_LEAD + rule, rule]).reduce((out, rule) => out.split(rule).join(""), text).trimEnd();

/** App 自己寫的最後一則使用者訊息：規則接在後面 */
export const afterUserText = (text: string, rule: string): string => rule ? `${text}\n\n${WRITE_LEAD}${rule}` : text;

type Part = { type: string; text?: string };
export type ToneMessage = { role: string; content: string | Part[]; _debugMeta?: { _fromHistory?: boolean } };
/** 我們自己寫的那幾則，不是聊天紀錄 */
const isOurs = (message: ToneMessage) => (message.role === "system" || message.role === "user") && !message._debugMeta?._fromHistory;
const holds = (message: ToneMessage) => isOurs(message) && (typeof message.content === "string"
  ? message.content.includes(TONE_RULE)
  : message.content.some(part => part.text?.includes(TONE_RULE)));

/** 放在整包最後面，整包只有一次：前面有的先拿掉；最後一則是我們自己寫的就接在後面，是聊天紀錄就另放一則。直接改傳進來的陣列。 */
export function putToneLast<T extends ToneMessage>(messages: T[], rule: string): T[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!holds(message)) continue;
    const content = typeof message.content === "string"
      ? cut(message.content)
      : message.content.map(part => part.text?.includes(TONE_RULE) ? { ...part, text: cut(part.text) } : part).filter(part => part.type !== "text" || part.text);
    if (typeof content === "string" ? content.trim() : content.length) messages[i] = { ...message, content }; else messages.splice(i, 1);
  }
  const last = messages[messages.length - 1];
  if (!last || !isOurs(last)) messages.push({ role: "system", content: rule } as T);
  else {
    const content = typeof last.content !== "string" ? [...last.content, { type: "text", text: WRITE_LEAD + rule }]
      : last.role === "user" ? afterUserText(last.content, rule) : `${last.content}\n\n${rule}`;
    messages[messages.length - 1] = { ...last, content };
  }
  return messages;
}

/**
 * 真的送出去之前再看一次：組好之後各 App 還會在後面接資料、格式、篇幅，把口氣規則帶到最後。
 * 沒帶這條的（整理記憶、關掉「台灣用語」）原樣回傳；後面已經接了他的回覆或工具結果的不動。
 */
export function keepToneLast<T extends ToneMessage>(messages: T[]): T[] {
  const at = messages.map(holds).lastIndexOf(true);
  if (at < 0 || at === messages.length - 1 || messages.slice(at + 1).some(message => !isOurs(message))) return messages;
  const whole = JSON.stringify(messages[at].content).includes(JSON.stringify(TAIWAN_LEAD + TONE_RULE).slice(1, -1));
  return putToneLast([...messages], whole ? TAIWAN_LEAD + TONE_RULE : TONE_RULE);
}
