import { unwrapModelFence } from "./model-wrap";
import type { RegexConfig } from "./settings-types";
import { applyAllOutputRegex, applyAllReasoningRegex } from "./llm-prompt-assembler";
import type { MacroEngine } from "./macro-engine";
import { isBlankStoryTail, STORY_TAIL_TAGS, stripStorySummary } from "./story-tail";

// 9：摘要不進正文；空的狀態列／小劇場不顯示
// 10：外層多包的 ```、寫到一半沒收尾的摘要／狀態列／小劇場
export const STORY_PARSER_VERSION = 10;

export type ParsedStoryResponse = {
  rawText: string;
  renderedText: string;
  summaryText: string;
};

function escapeTagName(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractXmlField(rawText: string, preferredTag?: string): string {
  const candidates = [preferredTag?.trim(), "summary"]
    .filter(Boolean)
    .filter((value, index, list) => list.indexOf(value) === index) as string[];

  for (const tag of candidates) {
    const match = rawText.match(new RegExp(`<${escapeTagName(tag)}>([\\s\\S]*?)</${escapeTagName(tag)}>`, "i"));
    const content = match?.[1]?.trim();
    if (content) return content;
  }
  return "";
}

/** Convert `<tagname>...</tagname>` into renderer fold markers for each configured fold tag. */
function applyFoldTags(text: string, foldTags?: string): string {
  // 狀態列和小劇場是劇情頁的固定尾部區域：即使使用者改過高階摺疊標籤，
  // 這兩類輸出也始終保留為可展開的摺疊塊。
  const tags = Array.from(new Set([
    ...(foldTags || "").split(",").map(t => t.trim()).filter(Boolean),
    ...STORY_TAIL_TAGS,
  ]));
  if (tags.length === 0) return text;

  const placeholders: { placeholder: string; label: string; content: string }[] = [];
  const tagAlternation = tags.map(escapeTagName).join("|");
  const rx = new RegExp(`<(${tagAlternation})>([\\s\\S]*?)<\\/\\1>`, "gi");
  const protectedText = text.replace(rx, (_match, tag: string, content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return "";
    // 狀態列／小劇場只有標題、欄位名或「無」：不顯示空的摺疊塊
    if ((STORY_TAIL_TAGS as readonly string[]).includes(tag.toLowerCase()) && isBlankStoryTail(trimmed)) return "";
    const placeholder = `\x00STORY_FOLD_${placeholders.length}\x00`;
    placeholders.push({
      placeholder,
      label: tag.toLowerCase(),
      content: trimmed,
    });
    return placeholder;
  });

  let result = protectedText;
  for (const { placeholder, label, content } of placeholders) {
    const replacement = `\n<!--RHR-FOLD:${label}-->\n${content}\n<!--/RHR-FOLD-->\n`;
    result = result.split(placeholder).join(replacement);
  }
  return result;
}

/** 寫到一半就停：摘要、狀態列、小劇場沒收尾會整段印在正文裡，補上收尾。思考內容不動。 */
function closeStoryMarkup(text: string, summaryTag: string): string {
  const think = text.toLowerCase().lastIndexOf("</think");
  const head = think < 0 ? "" : text.slice(0, think);
  const tags = Array.from(new Set([...STORY_TAIL_TAGS, "summary", summaryTag]));
  const names = tags.map(escapeTagName).join("|");
  const body = text.slice(head.length).replace(/<\/?[a-z_]*$/i, "")
    .replace(new RegExp(`<(${names})>((?:(?!</?(?:${names}|content)>)[\\s\\S])*)(?=<(?:${names}|content)>|</content>|$)`, "gi"), "<$1>$2</$1>\n");
  return head + body;
}

/** 沒收尾的思考：收到正文或摘要之外的下一段為止 */
const dropOpenThink = (text: string): string => /<think(?:ing)?\b[^>]*>(?![\s\S]*<\/think)/i.test(text) ? text.replace(/<think(?:ing)?\b[^>]*>[\s\S]*?(?=<content\b|<\/content>|$)/i, "") : text;

export function parseStoryResponse(
  rawText: string,
  regexes: RegexConfig[],
  options?: { summaryTag?: string; foldTags?: string; macroEngine?: MacroEngine; activeTags?: string[] },
): ParsedStoryResponse {
  const trimmed = rawText.trim();
  // Strip fold-tag blocks (thinking/think) BEFORE extracting summary,
  // so that <summary> mentioned inside thinking content isn't matched first.
  // 注意跳過摘要標籤本身——summary 也可以配進摺疊標籤（預設已包含），
  // 若在此被剝掉，摘要就提取不到了（recent_story/記憶會斷）。
  const effectiveSummaryTag = (options?.summaryTag?.trim() || "summary").toLowerCase();
  const closed = closeStoryMarkup(unwrapModelFence(trimmed), effectiveSummaryTag);
  let textForSummary = closed;
  if (options?.foldTags) {
    for (const tag of options.foldTags.split(",").map(t => t.trim()).filter(Boolean)) {
      if (tag.toLowerCase() === effectiveSummaryTag) continue;
      const escaped = escapeTagName(tag);
      textForSummary = textForSummary.replace(new RegExp(`<${escaped}>[\\s\\S]*?</${escaped}>`, "gi"), "");
    }
  }
  // 思考寫到一半沒收尾：裡面提到的摘要不算
  const summaryText = extractXmlField(dropOpenThink(textForSummary), options?.summaryTag);

  // Temporarily replace fold-tag blocks with placeholders before output regex,
  // so that <content>/<summary> mentioned inside thinking aren't matched by regex rules
  let textForRegex = closed;
  const foldPlaceholders: { placeholder: string; original: string }[] = [];
  if (options?.foldTags) {
    for (const tag of options.foldTags.split(",").map(t => t.trim()).filter(Boolean)) {
      const escaped = escapeTagName(tag);
      const rx = new RegExp(`<${escaped}>[\\s\\S]*?</${escaped}>`, "gi");
      textForRegex = textForRegex.replace(rx, (match) => {
        const placeholder = `\x00FOLD_${foldPlaceholders.length}\x00`;
        foldPlaceholders.push({ placeholder, original: match });
        return placeholder;
      });
    }
  }
  const regexRendered = applyAllOutputRegex(textForRegex, regexes, {
    macroEngine: options?.macroEngine,
    activeTags: options?.activeTags,
  });
  // Restore fold blocks and apply reasoning regex inside them
  let reasoningProcessed = regexRendered;
  for (const { placeholder, original } of foldPlaceholders) {
    let restored = original;
    // Apply placement=6 (reasoning) regex inside the fold block
    if (regexes.length > 0) {
      // Extract tag name and content from the original fold block
      const tagMatch = original.match(/^<(\w+)>([\s\S]*)<\/\1>$/i);
      if (tagMatch) {
        const [, tagName, content] = tagMatch;
        const regexed = applyAllReasoningRegex(content.trim(), regexes, {
          macroEngine: options?.macroEngine,
          activeTags: options?.activeTags,
        });
        restored = `<${tagName}>${regexed}</${tagName}>`;
      }
    }
    reasoningProcessed = reasoningProcessed.replace(placeholder, () => restored);
  }

  // 摘要只存給記憶與 recent_story（summaryText），不出現在正文：新會話的摺疊標籤沒有 summary，以前會原樣印在正文最後
  const folded = applyFoldTags(stripStorySummary(reasoningProcessed, options?.summaryTag), options?.foldTags);
  const renderedText = folded
    .replace(/\r\n/g, "\n")
    // 「【場景】：燈塔，入夜」照場景行顯示，不露出【場景】這個標籤
    .replace(/^[ \t]*【場景】[ \t]*[:：][ \t]*([^【】\n]{1,80}?)[ \t]*$/gm, "【$1】")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();

  return {
    rawText: trimmed,
    renderedText,
    summaryText,
  };
}
