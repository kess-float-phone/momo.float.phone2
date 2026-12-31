import { wholeChars } from "./reading-line-wrap";

/** 切點落在表情中間就挪開：膚色、家庭、旗子、數字鍵這種組合型整顆留或整顆不留，禁止剩半個變成別的圖。只看切點附近，長文不用整篇拆 */
function wholeCut(text: string, cut: number, forward: boolean): number {
  let at = Math.max(0, cut - 64);
  if (/[\uDC00-\uDFFF]/.test(text[at])) at += 1;
  for (const char of wholeChars(text.slice(at, cut + 64))) {
    if (at === cut || at + char.length > cut) return at === cut || !forward ? at : at + char.length;
    at += char.length;
  }
  return cut;
}

/** 截到 max 個字；剛好切在表情中間時整顆不要 */
export function clipText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, wholeCut(text, max, false));
}

/** 留最後 max 個字；剛好切在表情中間時整顆不要 */
export function clipTail(text: string, max: number): string {
  return text.length <= max ? text : text.slice(wholeCut(text, text.length - max, true));
}
