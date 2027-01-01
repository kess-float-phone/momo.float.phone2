// lib/style-texts.ts — 線下、夢境、劇情共用的寫法文字（Amber 定稿，字照抄）和給她看的一句說明。說明只放畫面，不送給模型。
// 這個檔不引用別的檔：chat-offline-bridge、house-prose 互相間接引用，放在這裡誰先載入都讀得到。

/** 線下【內心】【動作】【輕快對白】；夢境、劇情的同名選項用同一份 */
export const INNER_TEXT = "緊貼他的腦子走：以當下冒出來的念頭、顧慮和嘴上沒說出口的話為主，用他平常說話的口氣，可以跳、可以只有半句、可以跟說出口的相反。場景、光影和動作都從他的感受寫進來，他在意的才寫細，其他交代清楚就好。禁止旁白替他解釋是什麼情緒。";
export const ACTION_TEXT = "只寫看得到、聽得到的東西：動作的節奏和停頓、視線落在哪裡、神情、說話的語氣和手邊正在弄的東西。情緒讓人從他的表現自己看出來。禁止寫出他的念頭和心裡的獨白。";
export const BRISK_TEXT = "靠對話和簡短的動作、神情把場面往前推，節奏輕快。景物只交代必要的位置和變化，不做大段特寫，內心點到為止。";
/** 劇情的「輕快」認這幾個字（story-storage 的方案用同一份） */
export const STORY_DAILY_MARK = "對白多、節奏輕快";
/** 群聊：「他」是鏡頭跟著的主要角色，第一次提到時講明 */
export const GROUP_INNER_TEXT = INNER_TEXT.replace("緊貼他的", "緊貼鏡頭跟著的主要角色的");
export const GROUP_ACTION_TEXT = ACTION_TEXT.replace("從他的表現", "從鏡頭跟著的主要角色的表現");
export const GROUP_KNOWS_TEXT = "每個人只想得到自己知道的事";

/** 夢境。迷離那句 2026-12-31 照夢境「換場景要接得上、禁止沒有交代就跳」改過，其他照定稿 */
export const DREAM_INNER_TEXT = `${INNER_TEXT}內心活動佔全文一半左右，場景只當背景，夠交代在哪裡就好。`;
export const DREAM_ACTION_TEXT = `${ACTION_TEXT}以動作、神情、對話和場景變化為主。`;
export const DREAM_HAZY_TEXT = "場景、地點和時間可以忽然跳轉，每次都從上一刻接過去，帶一筆兩個人是怎麼過去的。放大局部的感官細節（聲音、溫度、觸感或顏色），把周圍其餘的東西留模糊，讓畫面像夢裡一樣一段一段跳著走。每一段的寫法和長短不要一樣，感想混在動作裡，不要每段停下來講。";

/** 選了「動作」：不寫念頭。線下、群聊線下、夢境、劇情都看這一句在不在 */
const NO_THOUGHTS = "禁止寫出他的念頭和心裡的獨白";
export const bansThoughts = (text: string): boolean => text.includes(NO_THOUGHTS);
/** 選了「動作」時，每輪提醒裡叫他寫念頭的那幾個字拿掉 */
export const withoutThoughts = (text: string): string => text
  .replace("對方看得見的反應、對白和念頭。", "對方看得見的反應和對白。")
  .replace("場上配角的話、行動和內心；", "場上配角的話和行動；")
  .replace("配角的話、行動和內心；", "配角的話和行動；");

/** 選到哪個就顯示哪句：照字寫，不跟著角色和使用者的設定換 */
export const STYLE_NOTES = {
  plain: "動作和心思都有，剛剛好",
  inner: "一直聽得到他在想什麼",
  action: "只看他怎麼做，心思讓妳猜",
  brisk: "對話多、節奏快，少寫景",
} as const;

export type DreamStyle = "inner" | "action" | "hazy";
export const DREAM_STYLES: readonly DreamStyle[] = ["inner", "action", "hazy"];
export const DEFAULT_DREAM_STYLE: DreamStyle = "inner";
export const DREAM_STYLE_LABELS: Record<DreamStyle, string> = { inner: "內心", action: "動作", hazy: "迷離" };
export const DREAM_STYLE_NOTES: Record<DreamStyle, string> = { inner: "大半都在寫他夢裡想什麼", action: "像在看他的夢，不寫心思", hazy: "場景會忽然跳走，忽近忽遠" };
/** 舊的夢、還沒選過、認不得的都當「內心」 */
export const normalizeDreamStyle = (value: unknown): DreamStyle => (DREAM_STYLES as readonly unknown[]).includes(value) ? value as DreamStyle : DEFAULT_DREAM_STYLE;

/**
 * 選了哪種寫法：整包只放在每一輪的最後一則（世界書、角色卡都在前面，這一句離生成最近），「佔全文一半」也只在這裡講。
 * 字是 Amber 定稿，照抄。醒來只有他一個人、也不是夢了：動作不提對話，迷離不送。
 */
export const DREAM_STYLE_FOCUS: Record<DreamStyle, string> = {
  inner: `- **內心**：${DREAM_INNER_TEXT}`,
  action: `- **動作**：${DREAM_ACTION_TEXT}`,
  hazy: `- **迷離跳躍**：${DREAM_HAZY_TEXT}`,
};
export const DREAM_WAKE_STYLE_FOCUS: Record<DreamStyle, string> = { inner: DREAM_STYLE_FOCUS.inner, action: `- **動作**：${ACTION_TEXT}`, hazy: "" };
