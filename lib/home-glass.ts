/** 桌布當背景時，字要用深的還是淺的、桌布要柔化多少。純計算，畫面在 components/ui/use-home-glass.ts。 */

export type WallpaperTone = {
  /** 桌布偏亮（用深字、白玻璃）或偏暗（用淺字、夜藍玻璃） */
  tone: "light" | "dark";
  /** 蓋在桌布上的柔化濃度 0～1，剛好讀得到就停 */
  veil: number;
};

type Rgb = readonly [number, number, number];

/** 跟 styles/home-glass.css 的顏色一致；ink 取說明小字的顏色，最淡的讀得到其他就讀得到 */
const DARK = { ink: [240, 242, 248], paper: [255, 247, 242], paperAlpha: 0.06, veil: [32, 43, 82] } as const;
const LIGHT = { ink: [58, 68, 94], paper: [255, 255, 255], paperAlpha: 0.42, veil: [246, 248, 252] } as const;
const CONTRAST = 4.5;
export const HOME_GLASS_VEIL_MAX = 0.55;

const luminance = (color: Rgb): number => {
  const [r, g, b] = color.map(value => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const over = (top: Rgb, alpha: number, base: Rgb): Rgb =>
  [0, 1, 2].map(i => top[i] * alpha + base[i] * (1 - alpha)) as unknown as Rgb;

const contrast = (a: Rgb, b: Rgb): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

const veilFor = (base: Rgb, set: typeof DARK | typeof LIGHT): number => {
  for (let veil = 0; veil < HOME_GLASS_VEIL_MAX; veil += 0.02) {
    if (contrast(set.ink, over(set.paper, set.paperAlpha, over(set.veil, veil, base))) >= CONTRAST) return Number(veil.toFixed(2));
  }
  return HOME_GLASS_VEIL_MAX;
};

/** data 是縮小後的 RGBA。各看最亮、最暗的 6%，挑需要柔化比較少的那一組 */
export function readWallpaperTone(data: ArrayLike<number>): WallpaperTone {
  const colors: Rgb[] = [];
  for (let i = 0; i + 3 < data.length; i += 4) colors.push([data[i], data[i + 1], data[i + 2]]);
  if (!colors.length) return { tone: "dark", veil: HOME_GLASS_VEIL_MAX };
  colors.sort((a, b) => luminance(a) - luminance(b));
  const at = (ratio: number) => colors[Math.min(colors.length - 1, Math.floor(colors.length * ratio))];
  const dark = veilFor(at(0.94), DARK);
  const light = veilFor(at(0.06), LIGHT);
  return light < dark ? { tone: "light", veil: light } : { tone: "dark", veil: dark };
}

const PALETTE_KEY = /--c-(?:header-bg|page-body-bg|card|panel|input|text|text-title|icon|icon-active)\s*:/;
const WHOLE_PHONE = /^(?::root|html|body|\.phone-shell|\*)(?:[[:.][^\s>+~]*)?$/;

/** 使用者在主題或自訂 CSS 改過整支手機的介面配色：顏色照她的。只改聊天室之類單一地方的不算 */
export const ownsPalette = (css: string): boolean =>
    [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(([, selectors, body]) =>
        PALETTE_KEY.test(body) && selectors.split(",").some(selector => WHOLE_PHONE.test(selector.trim())));
