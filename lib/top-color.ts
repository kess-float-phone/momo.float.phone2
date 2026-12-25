// lib/top-color.ts — 讀 CSS 顏色與漸層在頁面最上緣實際呈現的顏色，給狀態列配色用。
// 瀏覽器算完的顏色不一定是 rgb()：color-mix 會變成 color(srgb …)、相對色會變成 oklch(…)。
// 只讀顏色，不碰版面。

export type Rgba = [number, number, number, number];

/** 按最外層逗號拆開（括號裡的逗號不算） */
function splitTop(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const alphaOf = (raw: string | undefined): number => raw === undefined ? 1 : Math.min(1, Math.max(0, parseFloat(raw) / (raw.endsWith("%") ? 100 : 1)));

let painter: CanvasRenderingContext2D | null | undefined;
const painted = new Map<string, Rgba | null>();
/** 其他寫法（oklch、oklab、lab、色名）交給瀏覽器畫一點再讀回來 */
function paintColor(value: string): Rgba | null {
  if (typeof document === "undefined") return null;
  if (painted.has(value)) return painted.get(value)!;
  if (painter === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    painter = canvas.getContext("2d", { willReadFrequently: true });
  }
  let result: Rgba | null = null;
  if (painter && typeof CSS !== "undefined" && CSS.supports("color", value)) {
    painter.clearRect(0, 0, 1, 1);
    painter.fillStyle = value;
    painter.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = painter.getImageData(0, 0, 1, 1).data;
    result = [r, g, b, a / 255];
  }
  if (painted.size > 200) painted.clear();
  painted.set(value, result);
  return result;
}

export function parseAnyColor(input: string): Rgba | null {
  const value = input.trim();
  if (!value || value === "none") return null;
  if (value === "transparent") return [0, 0, 0, 0];
  const srgb = /^color\(\s*srgb\s+(\S+)\s+(\S+)\s+([^\s/)]+)(?:\s*\/\s*([\d.e-]+%?))?\s*\)$/i.exec(value);
  if (srgb) {
    const channel = (raw: string) => Math.min(255, Math.max(0, (raw === "none" ? 0 : parseFloat(raw) / (raw.endsWith("%") ? 100 : 1)) * 255));
    return [channel(srgb[1]), channel(srgb[2]), channel(srgb[3]), alphaOf(srgb[4])];
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(value)?.[1].split(/[,\s/]+/).filter(Boolean);
  if (rgb && rgb.length >= 3) {
    const [r, g, b] = rgb.slice(0, 3).map(part => parseFloat(part) * (part.endsWith("%") ? 2.55 : 1));
    if ([r, g, b].every(Number.isFinite)) return [r, g, b, alphaOf(rgb[3])];
  }
  return paintColor(value);
}

const COLOR_AT_START = /^(#[\da-f]{3,8}|(?:rgba?|hsla?|color|oklch|oklab|lab|lch|hwb|color-mix)\((?:[^()]|\([^()]*\))*\)|[a-z]+)(?=\s|$)\s*(.*)$/i;
const NOT_A_COLOR = /^(to|at|in|from|circle|ellipse|closest|farthest|left|right|top|bottom|center)$/i;

/** 位置：% 或 px，或 calc(100% - 70px) 這種；讀不懂回 null */
function lengthOf(raw: string | undefined, full: number): number | null {
  const calc = /^calc\((-?[\d.]+)%([+-])([\d.]+)px\)$/.exec(raw ?? "");
  if (calc) return parseFloat(calc[1]) / 100 * full + (calc[2] === "-" ? -1 : 1) * parseFloat(calc[3]);
  const match = /^(-?[\d.]+)(%|px)?$/.exec(raw ?? "");
  if (!match) return null;
  return match[2] === "%" ? parseFloat(match[1]) / 100 * full : parseFloat(match[1]);
}

const KEYWORD: Record<string, string> = { left: "0%", top: "0%", center: "50%", right: "100%", bottom: "100%" };

type Stop = { color: Rgba; at: number | null };

function colorAt(stops: Stop[], t: number): Rgba {
  const at = stops.map(stop => stop.at);
  if (at[0] === null) at[0] = 0;
  if (at[at.length - 1] === null) at[at.length - 1] = 1;
  for (let i = 1; i < at.length; i += 1) {
    if (at[i] === null) {
      let next = i;
      while (at[next] === null) next += 1;
      const from = at[i - 1]!;
      const step = (at[next]! - from) / (next - i + 1);
      for (let k = i; k < next; k += 1) at[k] = from + step * (k - i + 1);
    }
    at[i] = Math.max(at[i]!, at[i - 1]!);
  }
  if (t <= at[0]!) return stops[0].color;
  for (let i = 1; i < stops.length; i += 1) {
    if (t > at[i]!) continue;
    const span = at[i]! - at[i - 1]!;
    const k = span > 0 ? (t - at[i - 1]!) / span : 1;
    const [a, b] = [stops[i - 1].color, stops[i].color];
    const alpha = a[3] + (b[3] - a[3]) * k;
    if (alpha <= 0) return [0, 0, 0, 0];
    // 透明度先乘進去再混，淡出到透明時才不會變灰
    const mix = (n: 0 | 1 | 2) => (a[n] * a[3] * (1 - k) + b[n] * b[3] * k) / alpha;
    return [mix(0), mix(1), mix(2), alpha];
  }
  return stops[stops.length - 1].color;
}

/**
 * 一層漸層在「水平正中、離上緣 y」那一點的顏色。width、height 是元素大小。
 * 小花紋（size 是固定的小尺寸）與讀不懂的寫法回 null，由底下的顏色決定。
 */
export function gradientTopColor(layer: string, width: number, height: number, y = 1, size = "auto"): Rgba | null {
  const match = /^(?:-webkit-)?(repeating-)?(linear|radial|conic)-gradient\(([\s\S]*)\)$/i.exec(layer.trim());
  if (!match || width <= 0 || height <= 0) return null;
  const tile = /^([\d.]+)px/.exec(size.trim());
  if (match[1] || (tile && parseFloat(tile[1]) < width / 2)) return null;
  const parts = splitTop(match[3]);
  let head = "";
  const stops: Stop[] = [];
  const kind = match[2].toLowerCase();

  const lead = COLOR_AT_START.exec(parts[0] ?? "");
  if (!lead || NOT_A_COLOR.test(lead[1])) head = parts.shift() ?? "";

  let radians = Math.PI;
  let lineLength = height;
  if (kind === "linear") {
    const degrees = /(-?[\d.]+)deg/.exec(head)?.[1];
    if (degrees !== undefined) radians = parseFloat(degrees) * Math.PI / 180;
    else if (/^to\s/.test(head)) {
      const x = /right/.test(head) ? 1 : /left/.test(head) ? -1 : 0;
      const up = /top/.test(head) ? 1 : /bottom/.test(head) ? -1 : 0;
      // 往角落的方向：跟另外兩個角的連線垂直
      radians = x && up ? Math.atan2(x * height, up * width) : Math.atan2(x, up);
    }
    lineLength = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
  }
  for (const part of parts) {
    const stop = COLOR_AT_START.exec(part);
    if (!stop) continue; // 單獨的中點提示
    const color = parseAnyColor(stop[1]);
    if (!color) return null;
    const places = stop[2].split(/\s+/).filter(Boolean);
    if (places.length === 0) stops.push({ color, at: null });
    for (const place of places) {
      const value = lengthOf(place, kind === "linear" ? lineLength : 1);
      stops.push({ color, at: value === null ? null : kind === "linear" ? value / lineLength : value });
    }
  }
  if (stops.length === 0) return null;
  if (kind === "conic") return stops[0].color;
  if (kind === "linear") return colorAt(stops, 0.5 + (height / 2 - y) * Math.cos(radians) / lineLength);

  // calc() 裡的空格先拿掉，才能照空格拆成水平、垂直
  const [shape, place = "center"] = head.replace(/calc\([^()]*\)/g, value => value.replace(/\s+/g, "")).split(/\bat\b/).map(part => part.trim());
  const words = place.split(/\s+/).filter(Boolean).map(word => KEYWORD[word.toLowerCase()] ?? word);
  const vertical = /^(top|bottom)$/i.test(place);
  const cx = lengthOf(vertical ? "50%" : words[0], width) ?? width / 2;
  const cy = lengthOf(vertical ? words[0] : words[1] ?? "50%", height) ?? height / 2;
  const sizes = shape.split(/\s+/).filter(word => /\d/.test(word));
  let rx: number;
  let ry: number;
  if (/closest-side/.test(shape)) { rx = Math.min(cx, width - cx); ry = Math.min(cy, height - cy); }
  else if (sizes.length > 0) {
    rx = lengthOf(sizes[0], width) ?? width;
    ry = sizes.length > 1 ? lengthOf(sizes[1], height) ?? height : rx;
  } else if (/circle/.test(shape)) {
    rx = ry = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy));
  } else {
    rx = Math.max(Math.abs(cx), Math.abs(width - cx)) * Math.SQRT2;
    ry = Math.max(Math.abs(cy), Math.abs(height - cy)) * Math.SQRT2;
  }
  if (rx <= 0 || ry <= 0) return stops[stops.length - 1].color;
  return colorAt(stops, Math.hypot((width / 2 - cx) / rx, (y - cy) / ry));
}
