// 使用者自己寫的 CSS、選的主題色蓋上來之後，看使用者鋪了什麼底，替沒寫字色的地方選深字或淺字。
// 只在套用 CSS、換深淺色時讀一次；捲動和回覆不會碰。畫面用的是 components/ui/own-css.tsx。
import { contrast, luminance, PHOTO_GLASS } from "./photo-tone";

type Rgba = [number, number, number, number];
export type Ink = {
  /** 字色 */
  color: string;
  /** 字是深的還是淺的 */
  tone: "dark" | "light";
  /** 使用者自己寫的字色，不是我們選的 */
  own: boolean;
  /** 使用者鋪的底（算好的值），要補同一塊底時用 */
  paint: string;
};

/** 比這個還透的底不算鋪底：後面的天空還是主角，字照原本的位置換深淺 */
const SOLID = 0.35;
/** 半透明的底，後面大概是什麼顏色 */
const BEHIND = { light: [148, 146, 172], dark: [44, 52, 64] } as const;

/** 底色上該用深字還是淺字；照片玻璃用的同兩個字色、同一個對比算法 */
export function inkOn(rgb: readonly [number, number, number]): "dark" | "light" {
  const under = luminance(...rgb);
  const against = (tone: "light" | "dark") => contrast(under, luminance(...PHOTO_GLASS[tone].ink));
  // PHOTO_GLASS 的名字說的是玻璃：light 是白玻璃深字
  return against("light") >= against("dark") ? "dark" : "light";
}

export const inkColor = (tone: "dark" | "light") => `rgb(${PHOTO_GLASS[tone === "dark" ? "light" : "dark"].ink.join(" ")})`;

/** 半透明的幾層疊起來是什麼顏色、多實；layers 由下到上 */
export function flatten(layers: Rgba[], night: boolean): { rgb: [number, number, number]; solid: number } {
  let rgb = [...BEHIND[night ? "dark" : "light"]] as [number, number, number];
  let clear = 1;
  for (const [r, g, b, a] of layers) {
    rgb = [r, g, b].map((value, i) => rgb[i] + (value - rgb[i]) * a) as [number, number, number];
    clear *= 1 - a;
  }
  return { rgb, solid: 1 - clear };
}

let pen: CanvasRenderingContext2D | null | undefined;
/** 瀏覽器看得懂的任何顏色（color-mix、oklch…）→ RGBA */
export function readColor(color: string): Rgba {
  pen ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  if (!pen) return [0, 0, 0, 0];
  pen.clearRect(0, 0, 1, 1);
  pen.fillStyle = "transparent";
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}

/** 這個字色算深還是淺：深的要亮底才讀得到 */
export const toneOf = (color: string): "dark" | "light" => {
  const [r, g, b] = readColor(color);
  return luminance(r, g, b) < 0.3 ? "dark" : "light";
};

const COLOR = /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/g;

/** 漸層取各段顏色的平均；用圖片當底就不猜 */
function layersOf(style: CSSStyleDeclaration): Rgba[] | null {
  const image = style.backgroundImage;
  if (image.includes("url(")) return null;
  const stops = (image.match(COLOR) ?? []).map(readColor);
  const base = readColor(style.backgroundColor);
  if (!stops.length) return [base];
  const alpha = stops.reduce((sum, stop) => sum + stop[3], 0) / stops.length;
  const mean = [0, 1, 2].map((i) => stops.reduce((sum, stop) => sum + stop[i] * stop[3], 0) / (alpha * stops.length || 1));
  return [base, [mean[0], mean[1], mean[2], alpha]];
}

/** 使用者的規則裡，指到這個元素的那幾條寫了什麼 */
function written(element: Element, sheets: Iterable<CSSStyleSheet>): { paint: boolean; color: boolean } {
  const found = { paint: false, color: false };
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        let hit = false;
        try { hit = element.matches(rule.selectorText); } catch { /* 瀏覽器不認得的選擇器 */ }
        if (!hit) continue;
        const { style } = rule;
        found.paint ||= !!(style.getPropertyValue("background") || style.getPropertyValue("background-color") || style.getPropertyValue("background-image"));
        found.color ||= !!style.getPropertyValue("color");
      } else if (rule instanceof CSSMediaRule) {
        if (matchMedia(rule.conditionText).matches) walk(rule.cssRules);
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) walk(rule.cssRules);
      } else if ("cssRules" in rule && !(rule instanceof CSSKeyframesRule)) walk(rule.cssRules as CSSRuleList);
    }
  };
  for (const sheet of sheets) walk(sheet.cssRules);
  return found;
}

/** 使用者替這個元素寫了字色嗎 */
export const hasOwnColor = (element: Element, sheets: Iterable<CSSStyleSheet>) => written(element, sheets).color;

/** 換分頁時顏色正在漸變，先停掉才讀得到最後的顏色 */
export function settled<T>(element: Element, read: (style: CSSStyleDeclaration) => T): T {
  if (!(element instanceof HTMLElement)) return read(getComputedStyle(element));
  const before = element.style.transition;
  element.style.transition = "none";
  const value = read(getComputedStyle(element));
  element.style.transition = before;
  return value;
}

/** 使用者替這塊鋪了底才有結果：有寫字色照使用者的，沒寫就選看得清楚的。
 *  title：使用者主題的標題色，有設就先用它 */
export function ownInk(element: Element, sheets: Iterable<CSSStyleSheet>, night: boolean, title = ""): Ink | null {
  const { paint, color } = written(element, sheets);
  if (!paint) return null;
  const { layers, words, under } = settled(element, (style) => ({ layers: layersOf(style), words: style.color, under: style.background }));
  const base = layers && flatten(layers, night);
  if (color || title) {
    if (base && base.solid < SOLID) return null;
    const own = color ? words : title;
    return { color: own, tone: toneOf(own), own: true, paint: under };
  }
  if (!base || base.solid < SOLID) return null;
  const tone = inkOn(base.rgb);
  return { color: inkColor(tone), tone, own: false, paint: under };
}

/** 主題變數給的底（例如 --own-card）：沒有設標題色時選字色 */
export function inkOnColor(paint: string, night: boolean, title = ""): Ink | null {
  const base = flatten([readColor(paint)], night);
  if (base.solid < SOLID) return null;
  const tone = title ? toneOf(title) : inkOn(base.rgb);
  return { color: title || inkColor(tone), tone, own: !!title, paint };
}
