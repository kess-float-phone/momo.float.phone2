// lib/round-summary.ts — 線下（私聊、群聊）和劇情每輪附的摘要：要寫什麼、進記憶最多取多少。
// 摘要漏寫的，長期記憶就不會有，所以寫細一點；跟正文分開，不顯示在正文裡。

/** 進記憶時大約取幾個字；最後一句跨過去就寫完它 */
export const ROUND_SUMMARY_MAX = 800;
/** 為了寫完最後一句，最多放寬到這裡 */
export const ROUND_SUMMARY_HARD_MAX = 1200;

/** 群聊的摘要每個成員都會讀到：只寫看得出來的感受 */
const GROUP_FEELING = "在場角色看得出來的感受";

/** 她不要的也要記：漏了的話，之後只剩約定，他會一直提 */
const REFUSALS = "、對方說過不要或不要再提的事";

/** 三個地方和補提共用的要求。feeling：誰的感受、寫到哪裡 */
export function roundSummaryDetail(feeling = "{{char}}當下的感受（正文照寫法不寫出來的感受，只寫在這裡）", user = "{{user}}"): string {
  return `照這一輪的內容寫：平淡的短寫，有事的約 150～400 字。留下發生了什麼、在哪裡、約定和答應的事${REFUSALS}、關鍵的話是誰說的、${feeling}、關係或狀態的變化、還沒完的事。禁止編正文沒有的事，禁止替${user}補想法或感受，禁止把猜測寫成事實，禁止抄寫景和比喻。摘要是另外寫的，正文的篇幅不因此縮短`;
}

export const OFFLINE_SUMMARY_SCOPE_RULE = "- <{{offlineSummaryTag}}> 中只寫本輪互動發生的事，寫成一段，不要總結前文。";
export const OFFLINE_SUMMARY_RULE = `- <{{offlineSummaryTag}}> 用第三人稱、事實化地寫，不要寫成角色獨白。${roundSummaryDetail()}。`;
export const GROUP_OFFLINE_SUMMARY_SCOPE_RULE = "- <{{offlineSummaryTag}}> 中只寫本輪群體互動發生的事，寫成一段共享的事件總結，不要按角色分段，不要總結前文。";
export const GROUP_OFFLINE_SUMMARY_RULE = `- <{{offlineSummaryTag}}> 用第三人稱、事實化地寫，會寫入每個群成員的短期記憶，只寫在場的人都看得到或聽得到的。${roundSummaryDetail(GROUP_FEELING)}。`;
export const STORY_SUMMARY_RULE = `- <summary> 用第三人稱寫。${roundSummaryDetail()}`;

/** 以前的出廠原文：存著的副本送出前逐字換新，改過的不動 */
export const LEGACY_ROUND_SUMMARY_RULES: ReadonlyArray<readonly [string, string]> = [
  ["- <{{offlineSummaryTag}}> 中只寫本輪互動形成的一條事件總結，不要總結前文，不要羅列多條事件。", OFFLINE_SUMMARY_SCOPE_RULE],
  ["- <{{offlineSummaryTag}}> 必須簡潔、事實化，適合寫入短期記憶事件流；不要寫成角色獨白。", OFFLINE_SUMMARY_RULE],
  ["- <{{offlineSummaryTag}}> 中只寫本輪群體互動形成的一條共享事件總結，不要按角色分別總結，不要總結前文。", GROUP_OFFLINE_SUMMARY_SCOPE_RULE],
  ["- <{{offlineSummaryTag}}> 必須簡潔、事實化，系統會把這一條共享事件寫入每個群成員的短期記憶事件流。", GROUP_OFFLINE_SUMMARY_RULE],
  ["- <summary> 保持簡潔，概括關鍵事件、關係變化、情緒推進", STORY_SUMMARY_RULE],
  // 上一版（還沒寫她不要的也要記）
  ...[OFFLINE_SUMMARY_RULE, GROUP_OFFLINE_SUMMARY_RULE, STORY_SUMMARY_RULE].map(rule => [rule.split(REFUSALS).join(""), rule] as const),
];

/** 模型漏寫摘要時補提的那句（原本就有的請求，不另外多打） */
export function missingSummaryRequest(summaryTag: string, charName: string | null, user: string): string {
  const feeling = charName ? `${charName}當下的感受` : GROUP_FEELING;
  return `剛才的回覆裡沒有輸出 <${summaryTag}> 摘要。請只針對上面這段補一段第三人稱摘要。${roundSummaryDetail(feeling, user)}。嚴格按以下格式輸出，不要輸出任何其他內容：\n<${summaryTag}>摘要</${summaryTag}>`;
}

/**
 * 超過上限時把跨過去的那句寫完；那句長到放寬後還沒完，就退到前一個句尾。
 * 半句話進記憶會變成別的意思（後半常是更正），整段都沒有句尾才照字數切。
 */
export function clipAtSentence(text: string, max = ROUND_SUMMARY_MAX, hard = Math.round(max * ROUND_SUMMARY_HARD_MAX / ROUND_SUMMARY_MAX)): string {
  if (text.length <= max) return text;
  const ends = [...text.slice(0, hard).matchAll(/[。！？!?]+[」』）)”"]*|」(?=\s|$)/g)].map(mark => mark.index + mark[0].length);
  const end = ends.find(at => at >= max) ?? ends.at(-1);
  return end ? text.slice(0, end) : `${text.slice(0, max)}…`;
}
