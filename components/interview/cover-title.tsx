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

/** 拆成長短接近的幾行，不切斷詞，標點處優先換行 */
function breakLines(text: string, count: number): string[] {
  const words = splitWords(text);
  if (count <= 1) return [text];
  if (words.length <= count) return words.map((word) => word.trim()).filter(Boolean);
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
  return best[words.length][count]?.lines ?? [text];
}

type Fitted = { lines: string[]; size: number };

/** 在寬 width、高 height（單位都是 px，以 402 寬的畫面為準）裡找出字最大的排法 */
function fit(text: string, box: { width: number; height: number; max: number; min: number; tracking: number; leading: number; packed?: number; lines: number; quoted?: boolean }): Fitted | null {
  let best: Fitted | null = null;
  for (let count = 1; count <= box.lines; count += 1) {
    const lines = breakLines(text, count);
    if (box.quoted) {
      lines[0] = `「${lines[0]}`;
      lines[lines.length - 1] += "」";
    }
    // 開頭的「掛在左緣外、結尾的」落在右邊留白裡，都不佔寬度
    const widest = Math.max(...lines.map((line) => line.replace(/^「|」$/g, "")).map((line) => measure(line) + Array.from(line).length * box.tracking));
    const size = Math.min(box.max, box.width / widest, box.height / (lines.length * (lines.length > 2 ? box.packed ?? box.leading : box.leading)));
    // 差不多大時行數少的優先
    if (!best || size > best.size * 1.04) best = { lines, size };
  }
  return best && best.size >= box.min ? best : null;
}

/** 開頭的引號往左掛出去，第一個字才會跟刊頭、標題對齊；句末標點後面的引號往前收 */
function QuoteLine({ text }: { text: string }) {
  const open = text.startsWith("「");
  const close = /[，、。！？…]」$/.test(text);
  // 大字短句的全形逗號、句號會往前靠一點（樣式在 [data-mark="pause"]），三行以上照原本的寬度
  const body = text.slice(open ? 1 : 0, close ? -1 : undefined).split(/([，。])/)
    .map((part, index) => (index % 2 ? <i key={index} data-mark="pause">{part}</i> : part));
  return <>{open ? <i data-mark="open">「</i> : null}{body}{close ? <i data-mark="close">」</i> : null}</>;
}

const QUOTE = { width: 335.3, height: 128, max: 35.5, min: 21, tracking: 0.054, leading: 1.422, packed: 1.36, lines: 4 };

/** 放不下時從後面往前找句號、逗號截斷；整段沒有標點才照詞截 */
function shorten(text: string, quoted: boolean): Fitted | null {
  const at = (cuts: string[]) => {
    for (let end = cuts.length - 1; end > 0; end -= 1) {
      const head = cuts.slice(0, end).join("").replace(/[，、；：。！？…,.;:!?\s]+$/, "");
      const fitted = head ? fit(`${head}……`, { ...QUOTE, quoted }) : null;
      if (fitted) return fitted;
    }
    return null;
  };
  return at(text.match(/[^，；：。！？,;:!?]+[，；：。！？,;:!?]*/g) ?? []) ?? at(splitWords(text));
}

/** 大引言，靠左。封面最多四行，字不小於設計圖的六成；內頁（full）放全文，可以更多行 */
export function CoverQuote({ text, quoted, full = false }: { text: string; quoted: boolean; full?: boolean }) {
  const clean = text.replace(/\s+/g, " ").trim().replace(/^[「『“"]+|[」』”"]+$/g, "");
  const shown = quoted ? `「${clean}」` : clean;
  const fitted = fit(clean, { ...QUOTE, quoted }) ?? (full ? fit(clean, { ...QUOTE, quoted, height: 330, min: 20, lines: 8 }) : shorten(clean, quoted));
  if (!fitted) return <p className="interview-quote" data-long="">{shown}</p>;
  return (
    <p className="interview-quote" data-packed={fitted.lines.length > 2 || undefined} aria-label={shown} style={{ "--quote-size": fitted.size.toFixed(2) } as CSSProperties}>
      {fitted.lines.map((line, index) => <span key={index} aria-hidden="true" style={{ "--line": index } as CSSProperties}><QuoteLine text={line} /></span>)}
    </p>
  );
}

/** 內頁標題：靠左，一到三行，字級跟著長短走 */
export function CoverTitle({ text: raw, as: Tag = "h2" }: { text: string; as?: "h1" | "h2" }) {
  const text = raw.replace(/\s+/g, " ").trim();
  const fitted = fit(text, { width: 352, height: 124, max: 30, min: 19, tracking: 0.1, leading: 1.4, lines: 3 });
  return (
    <div className="interview-title">
      {fitted ? (
        <Tag aria-label={text} style={{ "--title-size": fitted.size.toFixed(2) } as CSSProperties}>
          {fitted.lines.map((line, index) => <span key={index} aria-hidden="true">{line}</span>)}
        </Tag>
      ) : <Tag data-long="">{text}</Tag>}
    </div>
  );
}

/** 副標題：剛好兩三句短的就一句一行；句子多或太長就照一般段落排 */
export function Deck({ text }: { text: string }) {
  const parts = (mark: string) => text.split(mark === "。" ? /([^。！？\n]*[。！？\n]+)/ : /([^，；\n]*[，；\n]+)/).map((part) => part.trim()).filter(Boolean);
  const lines = [parts("。"), parts("，")].find((group) => group.length > 1 && group.length < 4 && group.every((part) => measure(part) <= 19));
  return <p className="interview-deck">{lines ? lines.map((line, index) => <span key={index}>{line}</span>) : text}</p>;
}
