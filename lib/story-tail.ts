// lib/story-tail.ts — 劇情正文尾部（狀態列、小劇場）與摘要的顯示判斷。純函式，解析器與渲染器共用。

/** 劇情頁固定的尾部摺疊標籤 */
export const STORY_TAIL_TAGS = ["story_status", "story_theater"] as const;

const PLACEHOLDER = /^(無|无|暫無|暂无|沒有|没有|空|略|none|null|nil|n\/a|na|tbd|todo)$/i;

/**
 * 狀態列／小劇場的內容是不是空的：拿掉標籤、註解，每行去掉「欄位名｜」後只剩標點、空白或「無」之類的佔位，就算空。
 * 空的不顯示摺疊塊，有內容才顯示。
 */
export function isBlankStoryTail(content: string): boolean {
  const text = (content || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ");
  return text.split(/\n+/).every((line) => {
    // 一格一格看：同一行兩格都寫「無」也是空的
    return line
      .split(/\s{2,}|\t/)
      .map((cell) => cell.replace(/^[^｜|:：\n]{0,12}[｜|:：]/, "").replace(/[\s\p{P}\p{S}]/gu, ""))
      .every((value) => !value || PLACEHOLDER.test(value));
  });
}

function escapeTag(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 從要顯示的正文裡拿掉摘要（<summary> 與預設的自訂摘要標籤）；摘要另外存給記憶與 recent_story 用，不出現在正文。 */
export function stripStorySummary(text: string, summaryTag?: string): string {
  const tags = Array.from(new Set(["summary", (summaryTag || "").trim()].filter(Boolean)));
  let out = text;
  for (const tag of tags) {
    out = out.replace(new RegExp(`<${escapeTag(tag)}>[\\s\\S]*?<\\/${escapeTag(tag)}>`, "gi"), "");
  }
  return out;
}
