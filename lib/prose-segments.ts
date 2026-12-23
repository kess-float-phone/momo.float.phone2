// lib/prose-segments.ts — 把小說體正文切成段落與「旁白／對白」片段，給沒有 Markdown 管線的畫面（攻略本）上色用。純函式。

export type ProseRun = { text: string; dialogue: boolean };

/**
 * 線下正文的一個段落區塊（已用空行切開）再按單換行切成段落：模型常用單換行分段，
 * 單換行在線下的 pre-wrap 版面會變成「換行＋整行空白」，段距忽大忽小。
 * 帶 HTML、表格或清單的區塊照原樣（逐行切會拆壞結構）。
 */
export function splitProseLines(block: string): string[] {
  if (/[<|]/.test(block) || /^\s*(?:[-*+]|\d+\.)\s/m.test(block)) return [block];
  return block.split("\n").map((line) => line.trim()).filter(Boolean);
}

const DIALOGUE = /「[^」\n]+」|“[^”\n]+”|"[^"\n]+"/g;

/** 每一行一段（空行略過）；段內引號包住的對白標成 dialogue，其餘是旁白。 */
export function splitProse(text: string): ProseRun[][] {
  return (text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const runs: ProseRun[] = [];
      let last = 0;
      for (const m of line.matchAll(DIALOGUE)) {
        const at = m.index ?? 0;
        if (at > last) runs.push({ text: line.slice(last, at), dialogue: false });
        runs.push({ text: m[0], dialogue: true });
        last = at + m[0].length;
      }
      if (last < line.length) runs.push({ text: line.slice(last), dialogue: false });
      return runs;
    });
}
