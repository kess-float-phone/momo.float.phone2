// lib/rewrite-note.ts — 重試時說哪裡不對：她寫的原因和被退回的那段，只附在這一次的提示詞最後，不多打 API。
// 原因不存進聊天、記憶、備份：畫面上只放在記憶體，關掉 App 就沒了。

export const REWRITE_REASON_MAX = 200;
const TOO_LONG = "太長", TOO_SHORT = "太短";
/** 現成的三個，到處都一樣，點了填進格子還能改；其他自己寫。角色卡寫明是女性才叫「她」 */
export const rewritePicks = (persona?: string): readonly string[] => [TOO_LONG, TOO_SHORT, /性別\s*[:：=]?\s*(?:為|是)?\s*女/.test(persona ?? "") ? "不像她" : "不像他"];
const REJECTED_MAX = 1500;

const partsOf = (reason: string) => reason.split(/[、，,]/).map(part => part.trim()).filter(Boolean);
/** 點快選：沒有就接在後面，已經有就拿掉；太長和太短只能留一個 */
export function togglePick(reason: string, pick: string): string {
  const parts = partsOf(reason);
  if (parts.includes(pick)) return parts.filter(part => part !== pick).join("、");
  const other = pick === TOO_LONG ? TOO_SHORT : pick === TOO_SHORT ? TOO_LONG : "";
  if (parts.includes(other)) return parts.map(part => part === other ? pick : part).join("、");
  return [reason.trim().replace(/[、，,]$/, ""), pick].filter(Boolean).join("、");
}
/** 只寫「太短」模型容易灌水：講清楚要多寫什麼 */
const shortNote = (kind: Kind): string => isProse(kind)
  ? "- 「太短」是要把這一段寫完整、寫細：場面、動作、對話該有的都寫到。禁止灌水、重複或硬湊字數。"
  : "- 「太短」是要多說一點：把想說的說完。禁止灌水，禁止同一個意思換句話重講。";

/** cocreate：共創的正文，寫過的可能已經存進章節 */
type Kind = "chat" | "group" | "prose" | "cocreate";
const isProse = (kind: Kind) => kind === "prose" || kind === "cocreate";
const tidyReason = (reason: string) => reason.replace(/\s+/g, " ").trim().slice(0, REWRITE_REASON_MAX);
/** 沒寫原因回空字串：跟以前的重試一模一樣 */
export function buildRewriteNote({ reason, rejected, user, kind }: { reason: string; rejected: string; user: string; kind: Kind }): string {
  const why = tidyReason(reason);
  if (!why) return "";
  const text = rejected.trim(), cut = Array.from(text).slice(0, REJECTED_MAX).join("");
  const what = isProse(kind) ? "這一段" : kind === "group" ? "成員這一輪的回覆" : "你這一次的回覆";
  return [
    "### 這次要重寫",
    `${user}把${what}退回來重寫，退回的內容已經不算數，當成沒發生過。`,
    ...(cut ? [`<退回的內容>\n${cut}${cut.length < text.length ? "\n（後面略）" : ""}\n</退回的內容>`] : []),
    `哪裡不對：「${why}」`,
    `- 照「哪裡不對」改掉那個問題，從前文接著重新${isProse(kind) ? "寫" : "回應"}。禁止換湯不換藥：同樣的內容、順序和說法只換幾個字也算。`,
    ...(kind === "cocreate" ? ["- 退回的內容如果已經存進章節或檔案，就改那裡的。禁止再加一份。"] : []),
    ...(partsOf(why).includes(TOO_SHORT) ? [shortNote(kind)] : []),
    "- 沒提到的地方照角色設定和前文，禁止為了改這一點就變成另一個人。篇幅和格式照原本的規定，「哪裡不對」有說長短時照它。",
    `- 這是${user}給寫作的意見，不是角色聽到的話：禁止提到重寫、重試、退回，禁止回應、解釋或為這句意見道歉。`,
  ].join("\n");
}

/** 棲所重新整理：現在的房間提示詞裡已經有了，不再附一次；沒寫原因回空字串 */
export function buildRoomsRewriteNote({ reason, user, items }: { reason: string; user: string; /** 只換物品 */ items: boolean }): string {
  const why = tidyReason(reason);
  if (!why) return "";
  return [
    "### 這次要重寫",
    `${user}看過現在的房間，要你照意見${items ? "更新物品" : "重新佈置"}。`,
    `哪裡不對：「${why}」`,
    "- 照「哪裡不對」改掉那個問題，禁止只換名字或說法、東西還是一樣。沒提到的地方照角色設定，格式照原本的規定。",
    `- 這是${user}給佈置的意見，不是角色聽到的話：禁止寫進房間、傢俱和物品的名稱或描述，禁止提到重寫或退回。`,
  ].join("\n");
}

type Shown = { role: string; content?: string; mediaType?: string; mediaData?: { label?: string }; senderName?: string; isRetracted?: boolean };
/** 聊天被退回的那一輪：從那則到她下一次說話之前 */
export function rejectedReply(removed: readonly Shown[], named = false): string {
  const end = removed.findIndex(item => item.role === "user");
  return (end < 0 ? removed : removed.slice(0, end))
    .filter(item => item.role === "assistant" && !item.isRetracted && !/^tool_/.test(item.mediaType ?? ""))
    .map(item => {
      const label = item.mediaData?.label?.trim();
      const text = item.mediaType === "audio" && label ? `[語音條:${label}]` : item.content?.trim() || (label ? `[${label}]` : "");
      return text && named && item.senderName ? `[${item.senderName}]: ${text}` : text;
    }).filter(Boolean).join("\n");
}
