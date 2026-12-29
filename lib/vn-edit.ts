// 漫卷回顧的編輯：只把每一幕的字拿出來改，<scene> 標籤、場景、立繪、選項原樣留著。
import { decodeXmlEntities, escapeXmlText, maskVnHidden, splitVnTalkLine } from "./vn-parser";

export type VnEditPart = { speaker?: string; text: string };

type Slot = { start: number; end: number; lead: string; trail: string; part: VnEditPart };

// 一行一格，跟播放時的分法一樣
function findSlots(raw: string): Slot[] {
  const slots: Slot[] = [];
  // 想法和數值不會播出來，也不列出來改；位置和原文一樣長
  for (const match of maskVnHidden(raw).matchAll(/(<scene(?:\s+[^>]*)?>)([\s\S]*?)<\/scene>/gi)) {
    const literal = /\stype\s*=\s*"narration"/.test(match[1]);
    for (const row of match[2].matchAll(/[^\r\n]+/g)) {
      let from = 0;
      for (const piece of literal ? [row[0]] : splitVnTalkLine(row[0])) {
        const at = row[0].indexOf(piece, from);
        from = at + piece.length;
        const inner = piece.trim();
        if (!inner) continue;
        const start = match.index + match[1].length + row.index + at + piece.indexOf(inner);
        const text = decodeXmlEntities(inner);
        const line = literal ? null : text.match(/^((?:[^|｜]|[|｜](?!\s*["“「]))+)([|｜]\s*["“「])(.+)(["”」])$/);
        slots.push({
          start,
          end: start + inner.length,
          lead: line ? line[1] + line[2] : "",
          trail: line ? line[4] : "",
          part: line ? { speaker: line[1].trim(), text: line[3] } : { text },
        });
      }
    }
  }
  return slots;
}

/** 可以逐幕編輯的內容；認不出格式就回傳空陣列，畫面改用原文編輯 */
export function splitVnEdit(raw: string): VnEditPart[] {
  return findSlots(raw).map(slot => slot.part);
}

/** 把改過的字放回原位；沒改的幕一個字都不動，清空的幕留空（不顯示） */
export function joinVnEdit(raw: string, texts: string[]): string {
  let result = raw;
  const slots = findSlots(raw);
  for (let i = slots.length - 1; i >= 0; i -= 1) {
    const { start, end, lead, trail, part } = slots[i];
    const next = texts[i] ?? part.text;
    if (next === part.text) continue;
    // 對白要在同一行，不然會被當成旁白
    const body = lead ? next.trim().replace(/\s*\n\s*/g, " ") : next.trim();
    result = result.slice(0, start) + (body ? escapeXmlText(lead + body + trail) : "") + result.slice(end);
  }
  return result;
}
