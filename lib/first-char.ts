// lib/first-char.ts — 沒有頭像時拿名字的第一個字：全部畫面共用這一支
let segmenter: Intl.Segmenter | null | undefined;

/** 第一個完整的字；表情可能佔好幾個字元（膚色、旗子、組合表情），整顆拿，不切成半個 */
export function firstChar(text: string | null | undefined): string {
  if (!text) return "";
  if (segmenter === undefined) segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter() : null;
  return (segmenter ? segmenter.segment(text)[Symbol.iterator]().next().value?.segment : Array.from(text)[0]) ?? "";
}
