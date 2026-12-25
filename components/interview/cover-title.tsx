import type { CSSProperties } from "react";

const HANG_ON_PREVIOUS = /^[的了嗎吧呢啊呀過著們、，。！？；：…」』》）\s,.!?;:)]/;
/** 引號、書名號還沒關上 */
const STILL_OPEN = /[「『《（(][^」』》）)]*$/;

/** 中文字算 1，英數半形約 0.55 */
function measure(text: string): number {
  let units = 0;
  for (const char of text) units += char.charCodeAt(0) < 0x2e80 ? 0.55 : 1;
  return units;
}

function splitWords(text: string): string[] {
  const words = typeof Intl !== "undefined" && "Segmenter" in Intl
    ? Array.from(new Intl.Segmenter("zh-Hant", { granularity: "word" }).segment(text), (part) => part.segment)
    : text.match(/[\x21-\x7e]+|\s+|[^\x21-\x7e\s]/g) ?? [text];
  // 斷詞器常把「關係的暗面」拆成 關係／的暗／面：「的」先分出來，再把落單的字兩兩併回去
  const pairs = words.flatMap((word) => /^的./.test(word) ? ["的", word.slice(1)] : [word]).reduce<string[]>((merged, word) => {
    const previous = merged[merged.length - 1];
    const loose = /^[\u4e00-\u9fff]$/;
    if (previous && loose.test(previous) && loose.test(word) && !HANG_ON_PREVIOUS.test(previous) && !HANG_ON_PREVIOUS.test(word)) merged[merged.length - 1] = previous + word;
    else merged.push(word);
    return merged;
  }, []);
  return pairs.reduce<string[]>((merged, word) => {
    const previous = merged[merged.length - 1];
    const oneCharNoun = word.length === 1 && Boolean(previous?.endsWith("的"));
    if (previous && (HANG_ON_PREVIOUS.test(word) || STILL_OPEN.test(previous) || oneCharNoun)) merged[merged.length - 1] = previous + word;
    else merged.push(word);
    return merged;
  }, []);
}

/** 把標題拆成長短接近的幾行，不切斷詞，標點處優先換行 */
function breakLines(text: string, count: number): { cost: number; lines: string[] } {
  const words = splitWords(text);
  if (count <= 1 || words.length <= count) {
    return { cost: 0, lines: count <= 1 ? [text] : words.map((word) => word.trim()).filter(Boolean) };
  }
  const target = measure(text) / count;
  const best: ({ cost: number; lines: string[] } | undefined)[][] = [[{ cost: 0, lines: [] }]];
  for (let end = 1; end <= words.length; end += 1) {
    best[end] = [];
    for (let line = 1; line <= Math.min(count, end); line += 1) {
      let winner: { cost: number; lines: string[] } | undefined;
      for (let start = line - 1; start < end; start += 1) {
        const before = best[start]?.[line - 1];
        if (!before) continue;
        const piece = words.slice(start, end).join("").trim();
        const atPause = end === words.length || /[，、；：！？。,;:!?]$/.test(piece);
        const cost = before.cost + (measure(piece) - target) ** 2 - (atPause ? 9 : 0);
        if (!winner || cost < winner.cost) winner = { cost, lines: [...before.lines, piece] };
      }
      best[end][line] = winner;
    }
  }
  return best[words.length][count] ?? { cost: 0, lines: [text] };
}

function layoutTitle(raw: string): { text: string; lines: string[]; size: "large" | "medium" | "small"; ring: boolean } {
  const text = raw.replace(/\s+/g, " ").trim().replace(/[。．.]$/, "");
  const ring = !/[！？!?…—]$/.test(text);
  const units = measure(text);
  if (units <= 15) return { text, ring, size: "large", lines: breakLines(text, units <= 4.6 ? 1 : 2).lines };
  if (units <= 32) {
    const [two, three] = [breakLines(text, 2), breakLines(text, 3)];
    const lines = units <= 21 && two.cost <= three.cost + 4 ? two.lines : three.lines;
    if (Math.max(...lines.map(measure)) <= 14) return { text, ring, size: "medium", lines };
  }
  return { text, ring, size: "small", lines: [text] };
}

/** 副標題：剛好兩三句短的就一句一行；句子多或太長就照一般段落排 */
export function Deck({ text }: { text: string }) {
  const parts = (mark: string) => text.split(mark === "。" ? /([^。！？\n]*[。！？\n]+)/ : /([^，；\n]*[，；\n]+)/).map((part) => part.trim()).filter(Boolean);
  const lines = [parts("。"), parts("，")].find((group) => group.length > 1 && group.length < 4 && group.every((part) => measure(part) <= 19));
  return <p className="interview-deck">{lines ? lines.map((line, index) => <span key={index}>{line}</span>) : text}</p>;
}

const STEP = 1.2;

/** 封面標題：一行一行往右錯開，最後用紅色小圈收尾。寬度不夠時整體縮小，不會切掉。 */
export function CoverTitle({ text: raw, as: Tag = "h2" }: { text: string; as?: "h1" | "h2" }) {
  const { text, lines, size, ring } = layoutTitle(raw);
  const latin = !/[\u2e80-\uffff]/.test(text);
  const tracking = latin ? 0.03 : size === "large" ? 0.27 : 0.14;
  const widest = Math.max(...lines.map((line, index) =>
    measure(line) + Array.from(line).length * tracking + index * STEP + (index === lines.length - 1 ? 0.8 : 0)));
  const mark = ring ? <i className="interview-ring" aria-hidden="true" /> : null;
  return (
    <div className="interview-title" data-size={size} data-latin={latin || undefined}>
      <Tag style={{ "--title-units": widest.toFixed(2) } as CSSProperties} aria-label={text}>
        {size === "small" ? <span>{text}{mark}</span> : lines.map((line, index) => (
          <span key={index} aria-hidden="true" style={{ marginLeft: `${index * STEP}em` }}>
            {line}{index === lines.length - 1 && mark}
          </span>
        ))}
      </Tag>
    </div>
  );
}
