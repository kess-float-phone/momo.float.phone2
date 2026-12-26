// 使用者自己放背景圖時：看圖的亮暗決定用白玻璃深字還是暗玻璃白字，玻璃只厚到字剛好讀得到。
// 一張圖只讀一次；螢幕比例變了用留著的小樣本重算，捲動和回覆時都不會碰。
// 畫面用的是 components/chat/use-photo-tone.ts，樣式在 styles/chat-photo-art.css。

export type PhotoToneName = "light" | "dark";
/** 泡泡、卡片、小膠囊裡鋪的那張：圖的柔焦小樣加上玻璃，一格一個顏色 */
export type PhotoMist = { rows: number; pixels: Rgb[]; mean: Rgb };
/** 縮小後整張圖的顏色，RGBA 一格四個數字 */
export type PhotoSample = { width: number; height: number; data: ArrayLike<number> };
export type PhotoGlass = {
  tone: PhotoToneName;
  /** 圖夠暗：暗玻璃改成薄薄一層白，跟深色天空的泡泡一樣，才看得出是玻璃 */
  lift: boolean;
  /** 暗玻璃的顏色，跟著圖的色相；白玻璃和那層白不用 */
  color: Rgb | null;
  /** 玻璃多厚，0～MAX_VEIL */
  veil: number;
  /** 到上限還不夠、或只有一小塊特別亮時，字後面的暗暈（亮暈）多濃，0～1 */
  halo: number;
  /** 標題列、輸入列只看自己後面那一段圖要多厚。null：跟 veil 一樣厚，鋪柔焦 */
  bars: { top: number; bottom: number; more: number } | null;
  /** 亮度的 5%、50%、95% 分位，0～1 */
  luma: [number, number, number];
};

type Rgb = readonly [number, number, number];
/** 兩種玻璃和上面的字，跟 styles/chat-photo-art.css 同一組。暗玻璃的顏色從圖來（nightGlass），讀不到圖才用這個中性深灰。字用次要文字那一級，最淡的過了主要文字一定過 */
export const PHOTO_GLASS: Record<PhotoToneName, { glass: Rgb; ink: Rgb; min: number }> = {
  light: { glass: [248, 249, 252], ink: [30, 38, 56], min: 0.32 },
  dark: { glass: [22, 25, 31], ink: [236, 239, 245], min: 0.22 },
};
export const MAX_VEIL = 0.6;
/** 夠暗的圖上那層白：讀得到就用最多，連最少都讀不到就回到暗玻璃 */
const LIFTS = [0.12, 0.1, 0.08, 0.06];
/** 量出來要剛好過 4.5，多留一點給縮小取樣抹掉的細節 */
const TARGET = 4.7;
/** 最不利的位置：100 格裡只放過 1 格 */
const WORST = 0.99;
/** 取樣格子：直的螢幕大約 24×52 */
const COLUMNS = 24;

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
export const luminance = (r: number, g: number, b: number) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const quantile = (sorted: number[], at: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))] ?? 0;

/** 深色模式：暗玻璃要蓋到這麼厚（灰階大約 195 以上），而且白玻璃薄得多，才改用白玻璃 */
const NIGHT_BRIGHT = 0.5;
const NIGHT_THINNER = 0.12;
/** 亮度中位數比這個低，算整張偏暗 */
const DIM = 0.15;
/** 已經選好的那一種多留一點餘地，畫面尺寸變一點點不會換來換去 */
const STICKY = 0.06;
/** 細碎的圖案跟柔焦後平均差多少算花，0～1 */
const BUSY = 0.06;

/** 只有一小塊亮的暗圖：泡泡、卡片的玻璃最少這麼厚 */
const SPOT_MIN = 0.3;
/** 同上，標題列和輸入列後面夠暗時只留這麼薄，看得到照片 */
const BAR_MIN = 0.16;
/** 標題列、輸入列（連淡掉的那一截）大約各佔畫面多高 */
export const BAR_SHARE = 0.15;

/** 照 cover、置中，只留畫面上看得到的那一塊，一格一個顏色 */
export function visiblePixels(sample: PhotoSample, ratio: number): Rgb[] {
  const { width, height, data } = sample;
  if (!width || !height || !(ratio > 0)) return [];
  const shownWidth = Math.min(width, height * ratio);
  const shownHeight = Math.min(height, width / ratio);
  const left = (width - shownWidth) / 2;
  const top = (height - shownHeight) / 2;
  const rows = Math.max(1, Math.min(80, Math.round(COLUMNS / ratio)));
  const pixels: Rgb[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const x = Math.min(width - 1, Math.floor(left + ((column + 0.5) / COLUMNS) * shownWidth));
      const y = Math.min(height - 1, Math.floor(top + ((row + 0.5) / rows) * shownHeight));
      const at = (y * width + x) * 4;
      // 透明的地方後面是白底
      const alpha = data[at + 3] / 255;
      pixels.push([0, 1, 2].map((i) => data[at + i] * alpha + 255 * (1 - alpha)) as unknown as Rgb);
    }
  }
  return pixels;
}

const mix = (pixel: Rgb, glass: Rgb, veil: number) => luminance(
  pixel[0] + (glass[0] - pixel[0]) * veil,
  pixel[1] + (glass[1] - pixel[1]) * veil,
  pixel[2] + (glass[2] - pixel[2]) * veil,
);

/** 圖的彩度（最濃和最淡的色版差，除以最濃的）：低於前者照圖原本那麼淡，高於後者用滿的顏色，中間慢慢過去 */
const PALE = 0.3;
const VIVID = 0.38;

/** 暗玻璃是圖的平均色壓暗：灰青的圖就是灰青，沒有顏色的圖就是深灰。再亮的底蓋到上限，白字都還讀得到 */
export function nightGlass(pixels: Rgb[]): Rgb {
  const mean = [0, 1, 2].map((i) => pixels.reduce((sum, pixel) => sum + pixel[i], 0) / (pixels.length || 1));
  const low = Math.min(...mean);
  const high = Math.max(...mean);
  const pure = mean.map((value) => high > low ? (value - low) / (high - low) : 1);
  const chroma = high > 0 ? (high - low) / high : 0;
  const vivid = Math.min(1, Math.max(0, (chroma - PALE) / (VIVID - PALE)));
  const color = Math.min(0.88, chroma * 1.3) * (1 - vivid) + 0.88 * vivid;
  for (let peak = 76; peak > 16; peak -= 4) {
    const glass = pure.map((value) => Math.round(peak * (1 - color + color * value))) as unknown as Rgb;
    if (contrast(1, mix([255, 255, 255], glass, MAX_VEIL)) >= TARGET) return glass;
  }
  return PHOTO_GLASS.dark.glass;
}

/** 在這個顏色上，字要讀得到至少要多厚 */
export function veilFor(pixel: Rgb, tone: PhotoToneName, target = TARGET, glass: Rgb = PHOTO_GLASS[tone].glass): number {
  const { ink } = PHOTO_GLASS[tone];
  const text = luminance(...ink);
  const enough = (veil: number) => {
    const under = mix(pixel, glass, veil);
    return (tone === "light" ? under > text : under < text) && contrast(under, text) >= target;
  };
  if (enough(0)) return 0;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 12; step++) {
    const middle = (low + high) / 2;
    if (enough(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** 讀不到圖（跨網域、壞掉）時的保守值 */
export function safeGlass(night: boolean): PhotoGlass {
  return { tone: night ? "dark" : "light", lift: false, color: null, veil: MAX_VEIL, halo: 0.6, bars: null, luma: [0, 0.5, 1] };
}

/** 一格跟旁邊的平均，做兩次 */
function soften(pixels: Rgb[]): Rgb[] {
  const rows = pixels.length / COLUMNS;
  let soft = pixels;
  for (let pass = 0; pass < 2; pass++) {
    for (const [stepX, stepY] of [[1, 0], [0, 1]]) {
      soft = soft.map((_, at) => {
        const x = at % COLUMNS;
        const y = (at - x) / COLUMNS;
        const sum = [0, 0, 0];
        for (let step = -1; step <= 1; step++) {
          const near = soft[Math.max(0, Math.min(rows - 1, y + step * stepY)) * COLUMNS + Math.max(0, Math.min(COLUMNS - 1, x + step * stepX))];
          for (let i = 0; i < 3; i++) sum[i] += near[i] / 3;
        }
        return sum as unknown as Rgb;
      });
    }
  }
  return soft;
}

/** 跟柔焦後差多少，0～1：細碎的圖案才會高 */
const grain = (pixels: Rgb[], soft: Rgb[]) => pixels.reduce((sum, pixel, at) => sum + Math.abs(pixel[0] - soft[at][0]) + Math.abs(pixel[1] - soft[at][1]) + Math.abs(pixel[2] - soft[at][2]), 0) / pixels.length / 765;

/** @param was 同一張圖、同一種深淺色上次選的 */
export function glassFor(pixels: Rgb[], night: boolean, was?: PhotoToneName): PhotoGlass {
  if (!pixels.length) return safeGlass(night);
  const luma = pixels.map((pixel) => luminance(...pixel)).sort((a, b) => a - b);
  const color = nightGlass(pixels);
  const need = (tone: PhotoToneName) => quantile(pixels.map((pixel) => veilFor(pixel, tone, TARGET, tone === "dark" ? color : undefined)).sort((a, b) => a - b), WORST);
  const dark = need("dark");
  const light = need("light");
  // 淺色模式：哪一種比較薄用哪一種；差不多時一般用白玻璃，整張偏暗的圖用暗玻璃，才不會變灰塊。深色模式：圖本來就亮才用白玻璃，中間亮度還是暗玻璃
  const lean = was === "light" ? STICKY : was === "dark" ? -STICKY : 0;
  const tone: PhotoToneName = (night ? dark >= NIGHT_BRIGHT - lean && dark - light >= NIGHT_THINNER - lean : light <= dark + (quantile(luma, 0.5) < DIM ? -0.03 : 0.06) + lean) ? "light" : "dark";
  const needed = tone === "dark" ? dark : light;
  const ink = luminance(...PHOTO_GLASS.dark.ink);
  const bright = [0, 1, 2].map((i) => quantile(pixels.map((pixel) => pixel[i]).sort((a, b) => a - b), WORST)) as unknown as Rgb;
  const lift = tone === "dark" ? LIFTS.find((veil) => contrast(ink, mix(bright, [255, 255, 255], veil)) >= TARGET) : undefined;
  // 大半張都暗、只有一小塊特別亮（夜裡的雪山）：玻璃照大半張的厚度，壓到亮塊的字靠暗暈，不讓整片跟著變厚
  const needs = tone === "dark" && lift === undefined ? pixels.map((pixel) => veilFor(pixel, "dark", TARGET, color)) : [];
  const most = Math.max(SPOT_MIN, quantile([...needs].sort((a, b) => a - b), 0.9));
  if (needs.length && most < needed - 0.06 && grain(pixels, soften(pixels)) < BUSY) {
    const strip = Math.ceil((needs.length / COLUMNS) * BAR_SHARE) * COLUMNS;
    const worst = (part: number[]) => Math.round(Math.min(MAX_VEIL, Math.max(BAR_MIN, quantile(part.sort((a, b) => a - b), 0.97))) * 100) / 100;
    const thick = Math.min(MAX_VEIL, needed);
    const bottom = worst(needs.slice(-strip));
    return {
      tone,
      lift: false,
      color,
      veil: Math.round(most * 100) / 100,
      halo: Math.round(Math.min(1, 0.4 + (needed - most) * 2) * 100) / 100,
      bars: { top: worst(needs.slice(0, strip)), bottom, more: Math.round(Math.max(0, 1 - (1 - thick) / (1 - bottom)) * 100) / 100 },
      luma: [quantile(luma, 0.05), quantile(luma, 0.5), quantile(luma, 0.95)],
    };
  }
  return {
    tone,
    lift: lift !== undefined,
    color: tone === "dark" && lift === undefined ? color : null,
    veil: lift ?? Math.round(Math.min(MAX_VEIL, Math.max(PHOTO_GLASS[tone].min, needed)) * 100) / 100,
    halo: Math.round(Math.min(1, Math.max(0, (needed - MAX_VEIL) * 8)) * 100) / 100,
    bars: null,
    luma: [quantile(luma, 0.05), quantile(luma, 0.5), quantile(luma, 0.95)],
  };
}

/** 很花的圖：同一張圖糊開再蓋玻璃，鋪在泡泡裡就看不到銳利的圖案邊。乾淨的圖回傳 null，泡泡照舊是一層薄玻璃。
 *  @param pixels visiblePixels 的結果 */
export function mistFor(pixels: Rgb[], glass: PhotoGlass): PhotoMist | null {
  const rows = pixels.length / COLUMNS;
  if (rows < 2) return null;
  let soft = soften(pixels);
  if (grain(pixels, soft) < BUSY) return null;
  // 糊開後顏色會混灰，補一點鮮豔回來
  soft = soft.map((pixel) => {
    const gray = (pixel[0] + pixel[1] + pixel[2]) / 3;
    return pixel.map((value) => Math.max(0, Math.min(255, gray + (value - gray) * 1.3))) as unknown as Rgb;
  });
  const over: Rgb = glass.lift ? [255, 255, 255] : glass.color ?? PHOTO_GLASS[glass.tone].glass;
  const needed = soft.map((pixel) => veilFor(pixel, glass.tone, TARGET, over)).sort((a, b) => a - b);
  const veil = glass.lift ? glass.veil : Math.min(0.8, Math.max(PHOTO_GLASS[glass.tone].min, quantile(needed, WORST)) + (glass.tone === "light" ? 0.16 : 0.08));
  const mixed = soft.map((pixel) => pixel.map((value, i) => Math.round(value + (over[i] - value) * veil)) as unknown as Rgb);
  return { rows, pixels: mixed, mean: [0, 1, 2].map((i) => Math.round(mixed.reduce((sum, pixel) => sum + pixel[i], 0) / mixed.length)) as unknown as Rgb };
}

/** 柔焦小樣畫成一張小圖（幾 KB），所有泡泡共用 */
export function mistImage(mist: PhotoMist): string | null {
  const small = document.createElement("canvas");
  small.width = COLUMNS;
  small.height = mist.rows;
  const context = small.getContext("2d");
  const large = document.createElement("canvas");
  large.width = COLUMNS * 5;
  large.height = mist.rows * 5;
  const out = large.getContext("2d");
  if (!context || !out) return null;
  const data = context.createImageData(COLUMNS, mist.rows);
  mist.pixels.forEach((pixel, at) => data.data.set([...pixel, 255], at * 4));
  context.putImageData(data, 0, 0);
  out.imageSmoothingQuality = "high";
  out.drawImage(small, 0, 0, large.width, large.height);
  return large.toDataURL("image/jpeg", 0.85);
}

/* ── 讀圖 ── */

export type PhotoInfo = {
  /** 可以放進 CSS 的網址；data: 太長，換成 blob: */
  href: string;
  /** 同一張圖的柔焦小檔，墊在標題列、輸入列和聊天資訊後面；做不出來就用原圖 */
  soft: string;
  /** 寬除以高 */
  ratio: number;
  /** 讀不到像素就是 null */
  sample: PhotoSample | null;
};

const SAMPLE_SIDE = 160;
const KEEP = 6;
const read = new Map<string, PhotoInfo>();
const reading = new Map<string, Promise<PhotoInfo | null>>();

/** 圖的指紋：網址很短直接用，整張塞在字串裡的取頭、中、尾 */
export function photoKey(url: string): string {
  if (url.length <= 512) return url;
  const middle = url.length >> 1;
  return `${url.length}:${url.slice(0, 96)}:${url.slice(middle, middle + 96)}:${url.slice(-96)}`;
}

export const cachedPhoto = (url: string): PhotoInfo | undefined => read.get(photoKey(url));

async function load(url: string): Promise<PhotoInfo | null> {
  const image = new Image();
  if (/^https?:/i.test(url)) image.crossOrigin = "anonymous";
  image.src = url;
  try {
    await image.decode();
  } catch {
    if (!image.crossOrigin) return null;
    // 不給跨網域讀：圖照樣顯示，只是量不到亮度
    const plain = new Image();
    plain.src = url;
    try { await plain.decode(); } catch { return null; }
    return { href: url, soft: url, ratio: plain.naturalWidth / plain.naturalHeight, sample: null };
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return null;
  let sample: PhotoSample | null = null;
  try {
    const scale = Math.min(1, SAMPLE_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context) {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      sample = { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
    }
  } catch { /* 讀不到像素就用保守值 */ }
  let href = url;
  if (url.startsWith("data:")) {
    try { href = URL.createObjectURL(await (await fetch(url)).blob()); } catch { /* 原本的網址也能用 */ }
  }
  // 先解好碼，換上去時才不會白一下
  if (href !== url) {
    const ready = new Image();
    ready.src = href;
    await ready.decode().catch(() => { href = url; });
  }
  const soft = sample ? await softCopy(image, width / height).catch(() => null) : null;
  return { href, soft: soft ?? href, ratio: width / height, sample };
}

/** 縮到很小再一倍一倍放大，自然就是柔焦；不用 filter，iPhone 也做得出來 */
function softCopy(image: HTMLImageElement, ratio: number): Promise<string | null> {
  let from: CanvasImageSource = image;
  for (const side of [320, 80, 40, 80, 160, 320, 640]) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(ratio < 1 ? side * ratio : side));
    canvas.height = Math.max(1, Math.round(ratio < 1 ? side : side / ratio));
    const context = canvas.getContext("2d");
    if (!context) return Promise.resolve(null);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(from, 0, 0, canvas.width, canvas.height);
    from = canvas;
  }
  return new Promise((resolve) => (from as HTMLCanvasElement).toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), "image/jpeg", 0.8));
}

/** 同一張圖只讀一次 */
export function readPhoto(url: string): Promise<PhotoInfo | null> {
  const key = photoKey(url);
  const ready = read.get(key);
  if (ready) return Promise.resolve(ready);
  let job = reading.get(key);
  if (!job) {
    job = load(url).catch(() => null).then((info) => {
      reading.delete(key);
      if (info) {
        read.set(key, info);
        // 只留最近幾張；blob 網址不收回，還開著的畫面可能正在用
        if (read.size > KEEP) read.delete(read.keys().next().value as string);
      }
      return info;
    });
    reading.set(key, job);
  }
  return job;
}
