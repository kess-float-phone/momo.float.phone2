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

/** 桌布上的卡片和標題要補多少才讀得清楚；都不用補就是原本的樣子 */
export type WallpaperFit = {
  /** 卡片玻璃的顏色，空字串＝用原本的 */
  paper: string;
  /** 標題列的字：深字或白字，挑在那一塊上比較清楚的 */
  head: "dark" | "light";
  /** 標題周圍的暈 0～1，0＝不用 */
  halo: number;
  /** 內頁左上的大標題：只看它自己後面那一塊，跟標題列分開挑 */
  big: { head: "dark" | "light"; halo: number };
};

const HEAD = { dark: [26, 35, 58], light: [250, 251, 252] } as const;
/** 標題列和內頁大標題佔畫面最上面多少（874 高的螢幕約 130） */
const HEAD_PART = 0.15;
/** 內頁大標題的位置（佔畫面的比例），細字的暈要多一點才夠 */
const BIG_SPOT = { top: 0.105, bottom: 0.165, left: 0.04, right: 0.5 };
const BIG_CONTRAST = 5.5;
const SMOKE = [22, 25, 31] as const;
const PAPER_MAX = 0.8;

/** data 是桌布縮圖（由上到下）。照片不動：卡片後面有太亮或太暗的小塊就把卡片加厚到剛好夠讀，
 *  標題直接壓在照片上，照最上面那一塊挑深字或白字。across 是縮圖一列幾格。 */
export function fitWallpaper(data: ArrayLike<number>, { tone, veil }: WallpaperTone, across = 1): WallpaperFit {
  const set = tone === "light" ? LIGHT : DARK;
  const colors: Rgb[] = [];
  for (let i = 0; i + 3 < data.length; i += 4) colors.push(over(set.veil, veil, [data[i], data[i + 1], data[i + 2]]));
  if (!colors.length) {
    const head = tone === "light" ? "dark" : "light";
    return { paper: "", head, halo: 0, big: { head, halo: 0 } };
  }
  const split = Math.max(1, Math.floor(colors.length * HEAD_PART));
  const range = (part: Rgb[]) => {
    const sorted = part.map(color => ({ color, light: luminance(color) })).sort((a, b) => a.light - b.light);
    const at = (ratio: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))].color;
    return { dark: at(0.02), light: at(0.985), middle: at(0.5), darker: at(0.2), lighter: at(0.8) };
  };

  const usual = tone === "light" ? "dark" : "light";
  const pick = (part: Rgb[], enough: number) => {
    const spot = range(part);
    const score = { dark: contrast(HEAD.dark, spot.middle), light: contrast(HEAD.light, spot.middle) };
    // 不深不淺的照片上兩種都勉強時用白字，周圍補一圈暗暈比深字清楚
    const head: "dark" | "light" = score[usual] >= CONTRAST ? usual : score.light >= 3.5 || score.light > score.dark ? "light" : "dark";
    const behind = head === "dark" ? spot.darker : spot.lighter;
    let halo = 0;
    while (halo < 1 && contrast(HEAD[head], over(HEAD[head === "dark" ? "light" : "dark"], halo, behind)) < enough) halo += 0.05;
    return { head, halo: Number(Math.min(1, halo).toFixed(2)) };
  };
  const { head, halo } = pick(colors.slice(0, split), CONTRAST);
  const down = colors.length / across;
  const patch = colors.filter((_, i) => {
    const x = (i % across) / across, y = Math.floor(i / across) / down;
    return across === 1 ? y < HEAD_PART : y >= BIG_SPOT.top && y < BIG_SPOT.bottom && x >= BIG_SPOT.left && x < BIG_SPOT.right;
  });
  const big = pick(patch.length ? patch : colors.slice(0, split), BIG_CONTRAST);

  // 只有一格時標題那塊就是全部，卡片也看它
  const rest = range(colors.length > split ? colors.slice(split) : colors);
  const worst = tone === "light" ? rest.dark : rest.light;
  const paint = tone === "light" ? LIGHT.paper : SMOKE;
  const enough = (alpha: number) => contrast(set.ink, tone === "light"
    ? over(paint, alpha, worst)
    : over(set.paper, alpha ? 0 : set.paperAlpha, over(paint, alpha, worst))) >= CONTRAST;
  const start = tone === "light" ? LIGHT.paperAlpha : 0;
  let alpha: number = start;
  while (alpha < PAPER_MAX && !enough(alpha)) alpha += 0.02;
  return {
    paper: alpha === start ? "" : `rgb(${paint.join(" ")} / ${Math.round(alpha * 100)}%)`,
    head,
    halo,
    big,
  };
}

const PALETTE_KEY = /--c-(?:header-bg|page-body-bg|card|panel|input|text|text-title|icon|icon-active)\s*:/;
const WHOLE_PHONE = /^(?::root|html|body|\.phone-shell|\*)(?:[[:.][^\s>+~]*)?$/;

/** 站在同一片天空上的系統介面：置中彈出框共用 styles/system-dialog.css 那一種。""＝桌面（更新了什麼、桌面自己開的彈窗） */
const SYSTEM_GLASS_APPS = new Set(["", "settings", "realworld", "characters", "theme", "resources", "calendar"]);
/** 有自己的配色，或自己改過彈窗，就照使用者的 */
export const usesSystemGlass = (app: string | null | undefined, overrides: Record<string, string | undefined>, css: string): boolean =>
    SYSTEM_GLASS_APPS.has(app ?? "") && !Object.entries(overrides).some(([key, value]) => value && PALETTE_KEY.test(`${key}:`))
    && !ownsPalette(css) && !/\.modal-(?:dialog|overlay|title|body|footer)|data-ui=["']?modal/.test(css);

/** 使用者在主題或自訂 CSS 改過整支手機的介面配色：顏色照她的。只改聊天室之類單一地方的不算 */
export const ownsPalette = (css: string): boolean =>
    [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(([, selectors, body]) =>
        PALETTE_KEY.test(body) && selectors.split(",").some(selector => WHOLE_PHONE.test(selector.trim())));
