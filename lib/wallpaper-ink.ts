// 使用者自己的照片當桌布時，桌面每個字看它後面那一塊選深字或淺字；都不夠清楚才加剛好夠的字影。
// 亮度、對比和「放在看得到的位置上取樣」跟 #283 的 lib/photo-tone.ts 同一套做法；
// 那邊是一整頁選一種玻璃，這邊是每個字各看各的，所以另外一份。照片本身不動。
// 量位置、寫回畫面在 components/use-wallpaper-ink.ts。

export type Rgb = readonly [number, number, number];
export type Ink = "light" | "dark";
/** 一格一個顏色，三個數字一組 */
export type Pixels = { width: number; height: number; data: Float32Array };
export type Box = { x: number; y: number; width: number; height: number };
/** 桌布的擺法，跟 desktop-shell 的 wallpaperStyle 同一組數字 */
export type WallpaperFit = { opacity: number; scale: number; x: number; y: number; blur: number };

/** 淺字就是原本的白；深字跟 #283 白玻璃上的字同一個顏色 */
export const INKS: Record<Ink, Rgb> = { light: [255, 255, 255], dark: [30, 38, 56] };
/** 字後面那圈暈的顏色 */
export const HALOS: Record<Ink, Rgb> = { light: [10, 15, 28], dark: [255, 255, 255] };
/** 量出來要過 4.5，多留一點給縮小取樣抹掉的細節 */
const TARGET = 4.9;
/** 看最不利的那 4% */
const WORST = 0.04;
/** 整頁同色時，字影最多加到這麼多；再多就改成一列一列看 */
const SOFT = 0.3;
/** 換個顏色能省下這麼多字影，才跟同一列的其他圖示不同色 */
const FLIP = 0.5;

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const linear = (value: number) => LINEAR[Math.max(0, Math.min(255, Math.round(value)))];
export const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
export const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** 照片在畫面上落在哪裡：cover 或寬度的幾成，再照位置百分比對齊 */
export function placeWallpaper(photo: { width: number; height: number }, screen: { width: number; height: number }, fit: WallpaperFit): Box {
  // 模糊時桌布層往外擴 2 倍半徑（跟 desktop-shell 一樣）
  const grow = fit.blur * 2;
  const full = { width: screen.width + grow * 2, height: screen.height + grow * 2 };
  const ratio = photo.width / photo.height;
  const width = fit.scale === 100 ? Math.max(full.width, full.height * ratio) : full.width * fit.scale / 100;
  const height = width / ratio;
  return { x: (full.width - width) * fit.x / 100 - grow, y: (full.height - height) * fit.y / 100 - grow, width, height };
}

/** 蓋一層半透明的顏色 */
export function cover(pixels: Pixels, color: Rgb, alpha: number): Pixels {
  if (alpha <= 0) return pixels;
  return { ...pixels, data: pixels.data.map((value, at) => value + (color[at % 3] - value) * alpha) };
}

/** 三次平均，看起來就是高斯模糊。sigma 的單位是格 */
export function soften(pixels: Pixels, sigma: number): Pixels {
  const radius = Math.round(sigma);
  const { width, height } = pixels;
  if (radius < 1 || !width || !height) return pixels;
  let from = pixels.data;
  const span = radius * 2 + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (const [lines, count, line, step] of [[height, width, width, 1], [width, height, 1, width]]) {
      const to = new Float32Array(from.length);
      for (let row = 0; row < lines; row++) for (let channel = 0; channel < 3; channel++) {
        const at = (index: number) => (row * line + Math.max(0, Math.min(count - 1, index)) * step) * 3 + channel;
        let sum = 0;
        for (let index = -radius; index <= radius; index++) sum += from[at(index)];
        for (let index = 0; index < count; index++) {
          to[at(index)] = sum / span;
          sum += from[at(index + radius + 1)] - from[at(index - radius)];
        }
      }
      from = to;
    }
  }
  return { width, height, data: from };
}

/** 切出一塊；超出畫面的不算 */
export function crop(pixels: Pixels, box: Box): Pixels {
  const left = Math.max(0, Math.min(pixels.width - 1, Math.floor(box.x)));
  const top = Math.max(0, Math.min(pixels.height - 1, Math.floor(box.y)));
  const right = Math.max(left + 1, Math.min(pixels.width, Math.ceil(box.x + box.width)));
  const bottom = Math.max(top + 1, Math.min(pixels.height, Math.ceil(box.y + box.height)));
  const data = new Float32Array((right - left) * (bottom - top) * 3);
  for (let y = top; y < bottom; y++) data.set(pixels.data.subarray((y * pixels.width + left) * 3, (y * pixels.width + right) * 3), (y - top) * (right - left) * 3);
  return { width: right - left, height: bottom - top, data };
}

/** 這塊底上，這種顏色的字後面要蓋多濃的暈才讀得到；0 就是不用 */
export function haloNeed(pixels: Pixels, ink: Ink, color: Rgb = INKS[ink]): number {
  const count = pixels.width * pixels.height;
  if (!count) return 0;
  // 大張的卡片隔幾格看一次就夠；步伐跟寬度錯開，不會只看到同一直排
  let step = Math.ceil(count / 600);
  if (step > 1 && pixels.width % step === 0) step++;
  const luma = new Float32Array(Math.ceil(count / step));
  for (let cell = 0; cell < luma.length; cell++) {
    const at = cell * step * 3;
    luma[cell] = luminance([pixels.data[at], pixels.data[at + 1], pixels.data[at + 2]]);
  }
  const sorted = luma.slice().sort();
  const rank = Math.floor(luma.length * WORST);
  const at = luma.indexOf(sorted[ink === "light" ? luma.length - 1 - rank : rank]) * step * 3;
  const under = [pixels.data[at], pixels.data[at + 1], pixels.data[at + 2]];
  const text = luminance(color);
  const enough = (veil: number) => {
    const luma = luminance(under.map((value, i) => value + (HALOS[ink][i] - value) * veil) as unknown as Rgb);
    return (ink === "light" ? luma < text : luma > text) && contrast(luma, text) >= TARGET;
  };
  if (enough(0)) return 0;
  let low = 0;
  let high = 1;
  for (let pass = 0; pass < 10; pass++) {
    const middle = (low + high) / 2;
    if (enough(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** 一個要讀的東西（圖示加名稱、時鐘的一行）：兩種顏色各要多濃的暈 */
export type InkUnit = { row: string; need: Record<Ink, number> };

/** 先看整頁能不能同一個顏色；不行就一列一列看；一列的左段或右段有兩個以上換色會清楚很多，才讓那一段換。
 *  零星的加字影就好，不會東一個黑西一個白
 *  @param units 同一列的照左到右排 */
export function chooseInks(units: InkUnit[]): Ink[] {
  if (!units.length) return [];
  // 細筆畫的深字靠白暈讀，沒有白字加暗影清楚；要加暈的話算貴一點，中間亮度的照片就會留白字加淡影
  const weigh = (need: number, ink: Ink) => ink === "dark" && need > 0 ? need * 1.6 + 0.3 : need;
  const cost = (list: InkUnit[], ink: Ink) => list.reduce((sum, unit) => sum + weigh(unit.need[ink], ink), 0);
  // 一樣清楚就維持原本的白字
  const better = (list: InkUnit[]): Ink => cost(list, "dark") < cost(list, "light") - 0.001 ? "dark" : "light";
  const page = better(units);
  if (units.every(unit => unit.need[page] <= SOFT)) return units.map(() => page);
  const rows = new Map<string, InkUnit[]>();
  for (const unit of units) rows.set(unit.row, [...rows.get(unit.row) ?? [], unit]);
  const inks = new Map<InkUnit, Ink>();
  for (const row of rows.values()) {
    // 兩邊差不多時跟整頁走
    const ink = Math.abs(cost(row, "dark") - cost(row, "light")) < 0.2 * row.length ? page : better(row);
    const other: Ink = ink === "light" ? "dark" : "light";
    const flips = row.filter(unit => weigh(unit.need[ink], ink) - weigh(unit.need[other], other) > FLIP);
    const side = flips.length > 1 && (row.slice(0, flips.length).every(unit => flips.includes(unit)) || row.slice(-flips.length).every(unit => flips.includes(unit)));
    for (const unit of row) inks.set(unit, side && flips.includes(unit) ? other : ink);
  }
  return units.map(unit => inks.get(unit)!);
}

/* ── 讀照片 ── */

/** 縮小後的照片，留著給換位置、換尺寸時重畫 */
export type PhotoCopy = HTMLCanvasElement;
const SIDE = 512;
let latest: { url: string; copy: Promise<PhotoCopy | null> } | null = null;

async function shrink(url: string): Promise<PhotoCopy | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return null;
  const scale = Math.min(1, SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 同一張只讀一次。桌布存在本機（data:），不會連網路；讀不到就回 null，畫面照原樣 */
export function readWallpaper(url: string): Promise<PhotoCopy | null> {
  if (latest?.url !== url) latest = { url, copy: shrink(url).catch(() => null) };
  return latest.copy;
}

/** 照實際的擺法畫成一張小圖，cell 是一格幾個 CSS 像素 */
export function renderScreen(photo: PhotoCopy, screen: { width: number; height: number }, fit: WallpaperFit, cell: number): Pixels | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(screen.width / cell));
    canvas.height = Math.max(1, Math.round(screen.height / cell));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const box = placeWallpaper(photo, screen, fit);
    // 不透明度就是照片上面那層白
    context.globalAlpha = fit.opacity;
    context.imageSmoothingQuality = "high";
    context.drawImage(photo, box.x / cell, box.y / cell, box.width / cell, box.height / cell);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = new Float32Array(canvas.width * canvas.height * 3);
    for (let from = 0, to = 0; from < data.length; from += 4) {
      pixels[to++] = data[from];
      pixels[to++] = data[from + 1];
      pixels[to++] = data[from + 2];
    }
    return soften({ width: canvas.width, height: canvas.height, data: pixels }, fit.blur / cell);
  } catch {
    return null;
  }
}

/** 照片做成的底部列：照 cover、置中疊上去 */
export function layPhoto(pixels: Pixels, photo: PhotoCopy, opacity: number): Pixels {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return pixels;
    const scale = Math.max(canvas.width / photo.width, canvas.height / photo.height);
    const width = photo.width * scale;
    const height = photo.height * scale;
    context.drawImage(photo, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return {
      ...pixels,
      data: pixels.data.map((value, at) => {
        const from = Math.floor(at / 3) * 4;
        return value + (data[from + at % 3] - value) * data[from + 3] / 255 * opacity;
      }),
    };
  } catch {
    return pixels;
  }
}

/* ── 字影 ── */

const rgb = (color: Rgb, alpha: number) => `rgb(${color.join(" ")} / ${Math.round(Math.min(1, alpha) * 100) / 100})`;
/** 要蓋到 need 那麼濃，每一層該多濃。係數是實際畫出來、量筆畫外圍一像素得到的 */
const layer = (need: number, strength: number) => -Math.log(1 - Math.min(0.95, need)) / strength;

/** 貼著筆畫的一圈柔邊，不是一大片陰影 */
export function textHalo(ink: Ink, need: number, large = false): string {
  if (need <= 0) return "none";
  const color = rgb(HALOS[ink], layer(need, large ? (ink === "dark" ? 2.2 : 2.3) : ink === "dark" ? 0.95 : 1.1));
  return [[1, 2], [0.7, 2], [0.7, 4]].flatMap(([away, blur]) => [[away, 0], [-away, 0], [0, away], [0, -away]].map(([x, y]) => `${x}px ${y}px ${blur}px ${color}`)).join(", ");
}

/** 線條圖示用的同一種柔邊 */
export function glyphHalo(ink: Ink, need: number): string {
  if (need <= 0) return "none";
  const color = rgb(HALOS[ink], layer(need, 0.63));
  return [1, 1, 2].map(blur => `drop-shadow(0 0 ${blur}px ${color})`).join(" ");
}
