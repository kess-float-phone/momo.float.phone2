import { splitBackgroundLayers } from "./ios-status-bar-edge";
import { gradientTopColor, parseAnyColor } from "./top-color";

type RgbColor = { r: number; g: number; b: number };
type CssColor = RgbColor & { a: number };

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseCssColor(value: string): CssColor | null {
  const normalized = value.trim();
  const commaRgb = normalized.match(
    /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i,
  );
  const spaceRgb = normalized.match(
    /rgba?\(\s*(\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+%?))?\s*\)/i,
  );
  const rgb = commaRgb || spaceRgb;
  if (rgb) {
    const rawAlpha = rgb[4];
    const alpha = rawAlpha?.endsWith("%")
      ? Number(rawAlpha.slice(0, -1)) / 100
      : Number(rawAlpha ?? 1);
    return {
      r: clampChannel(Number(rgb[1])),
      g: clampChannel(Number(rgb[2])),
      b: clampChannel(Number(rgb[3])),
      a: Math.max(0, Math.min(1, alpha)),
    };
  }

  const srgb = normalized.match(
    /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/i,
  );
  if (srgb) {
    const rawAlpha = srgb[4];
    const alpha = rawAlpha?.endsWith("%")
      ? Number(rawAlpha.slice(0, -1)) / 100
      : Number(rawAlpha ?? 1);
    return {
      r: clampChannel(Number(srgb[1]) * 255),
      g: clampChannel(Number(srgb[2]) * 255),
      b: clampChannel(Number(srgb[3]) * 255),
      a: Math.max(0, Math.min(1, alpha)),
    };
  }

  const hex = normalized.match(/^#([\da-f]{3,8})$/i)?.[1];
  if (!hex) {
    const other = parseAnyColor(normalized);
    return other ? { r: other[0], g: other[1], b: other[2], a: other[3] } : null;
  }
  const expanded = hex.length <= 4
    ? hex.split("").map((part) => part + part).join("")
    : hex;
  return {
    r: parseInt(expanded.slice(0, 2), 16),
    g: parseInt(expanded.slice(2, 4), 16),
    b: parseInt(expanded.slice(4, 6), 16),
    a: expanded.length >= 8 ? parseInt(expanded.slice(6, 8), 16) / 255 : 1,
  };
}

function colorBrightness(color: RgbColor): number {
  return 0.299 * color.r + 0.587 * color.g + 0.114 * color.b;
}

function composite(foreground: CssColor, background: RgbColor): RgbColor {
  return {
    r: foreground.r * foreground.a + background.r * (1 - foreground.a),
    g: foreground.g * foreground.a + background.g * (1 - foreground.a),
    b: foreground.b * foreground.a + background.b * (1 - foreground.a),
  };
}

function toHex(color: RgbColor): string {
  return `#${[color.r, color.g, color.b]
    .map((channel) => clampChannel(channel).toString(16).padStart(2, "0"))
    .join("")}`;
}

function firstBackgroundImageUrl(backgroundImage: string): string | null {
  return backgroundImage.match(/url\(\s*["']?(.+?)["']?\s*\)/i)?.[1] || null;
}

function firstGradientColor(backgroundImage: string): CssColor | null {
  if (!/(?:linear|radial)-gradient\(/i.test(backgroundImage)) return null;
  const gradient = backgroundImage.match(/rgba?\([^)]*\)|#[\da-f]{3,8}/i)?.[0];
  return gradient ? parseCssColor(gradient) : null;
}

/** 取樣圖片上部 40% 區域（狀態列所在位置）的平均顏色。 */
function sampleImageColor(url: string): Promise<RgbColor | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const size = 50;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) { resolve(null); return; }
      ctx.drawImage(img, 0, 0, size, size);
      const sampleH = Math.round(size * 0.4);
      let data: Uint8ClampedArray;
      try {
        data = ctx.getImageData(0, 0, size, sampleH).data;
      } catch {
        resolve(null);
        return;
      }
      let red = 0;
      let green = 0;
      let blue = 0;
      let weight = 0;
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3] / 255;
        red += (data[i] * alpha) + (255 * (1 - alpha));
        green += (data[i + 1] * alpha) + (255 * (1 - alpha));
        blue += (data[i + 2] * alpha) + (255 * (1 - alpha));
        weight += 1;
      }
      resolve(weight > 0 ? { r: red / weight, g: green / weight, b: blue / weight } : null);
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** 保留亮度檢測 API，供舊呼叫方使用。 */
export async function detectImageBrightness(url: string): Promise<"light" | "dark"> {
  const color = await sampleImageColor(url);
  return colorBrightness(color || { r: 248, g: 247, b: 242 }) < 128 ? "dark" : "light";
}

/**
 * 檢測任意 DOM 元素的視覺背景顏色。
 * 依次檢查 background-image（URL）和 background-color。
 */
async function detectElementColor(el: HTMLElement): Promise<RgbColor | null> {
  const style = getComputedStyle(el);
  const backgroundColor = parseCssColor(style.backgroundColor);
  const solidBackground = backgroundColor && backgroundColor.a > 0
    ? composite(backgroundColor, { r: 255, g: 255, b: 255 })
    : null;

  // 1. 優先檢測背景圖片
  const bgImage = style.backgroundImage;
  const imageUrl = firstBackgroundImageUrl(bgImage);
  if (imageUrl) {
    const sampled = await sampleImageColor(imageUrl);
    if (sampled) {
      // 主題桌布使用白色 linear-gradient 作為透明度蒙層，合成後才是螢幕實際顏色。
      const overlay = firstGradientColor(bgImage);
      return overlay ? composite(overlay, sampled) : sampled;
    }
  }

  // 2. 純 CSS 漸變沒有 URL，用首個漸變色與底色合成近似頂部主色。
  if (/gradient\(/i.test(bgImage)) {
    const bounds = el.getBoundingClientRect();
    const sizes = style.backgroundSize.split(",");
    let mixed: RgbColor | null = solidBackground;
    // 第一層在最上面，從底下往上疊
    for (const [index, layer] of [...splitBackgroundLayers(bgImage).entries()].reverse()) {
      const top = gradientTopColor(layer, bounds.width, bounds.height, 1, sizes[index % sizes.length]);
      if (top && top[3] > 0) mixed = composite({ r: top[0], g: top[1], b: top[2], a: top[3] }, mixed || { r: 255, g: 255, b: 255 });
    }
    if (mixed) return mixed;
  }

  // 3. 檢測背景色
  if (solidBackground) return solidBackground;

  return null;
}

/** 檢測任意 DOM 元素的視覺背景亮度。 */
export async function detectElementTone(el: HTMLElement): Promise<"light" | "dark"> {
  const color = await detectElementColor(el);
  return colorBrightness(color || { r: 248, g: 247, b: 242 }) < 128 ? "dark" : "light";
}

/**
 * 按優先順序查詢當前可見的背景元素。
 * 更具體的（如聊天室）優先於更通用的（如 app 外殼）。
 */
function findBgElements(shell: HTMLElement, activeApp: string | null): HTMLElement[] {
  if (!activeApp) {
    // 主頁 → 桌布
    const wallpaper = shell.querySelector(".phone-wallpaper") as HTMLElement | null;
    return wallpaper ? [wallpaper] : [];
  }

  // 按優先順序：具體子頁面 > app 容器 > workspace 兜底
  const selectors = [
    '[class*="session-"]',        // 聊天室（z-20，最上層）
    '.qa-app-shell',               // 工坊
    '.reading-app-surface',        // 閱讀書架/閱讀器（暖黃色背景）
    '.page-body',                  // 頁面內容底色（page-shell 自身通常透明）
    '.page-shell',                // 設定/外觀/資源庫
    '[class*="char-page"]',       // 角色管理
    '.chat-app',                  // 聊天 app 容器（聯絡人/會話列表）
    '.phone-app-pane > *',        // 任何 app 最外層容器（改進 fallback）
  ];

  const found: HTMLElement[] = [];
  for (const sel of selectors) {
    const elements = Array.from(shell.querySelectorAll(sel)) as HTMLElement[];
    for (const el of elements) {
      const style = getComputedStyle(el);
      const visible = style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
      if (visible && !found.includes(el)) found.push(el);
    }
  }
  return withoutCovered(shell, found);
}

/** 上面還蓋著一整頁不透明畫面的（在場的文章、錄製頁底下那層首頁）不算：以前會抓到底下的淺色。 */
function withoutCovered(shell: HTMLElement, found: HTMLElement[]): HTMLElement[] {
  const bounds = shell.getBoundingClientRect();
  const stack = document.elementsFromPoint?.(bounds.left + bounds.width / 2, bounds.top + bounds.height * 0.3) ?? [];
  const cover = stack.findIndex(el => {
    if (!(el instanceof HTMLElement) || el.getBoundingClientRect().height < bounds.height * 0.8) return false;
    const style = getComputedStyle(el);
    return Number(style.opacity) === 1 && (parseCssColor(style.backgroundColor)?.a ?? 0) >= 1;
  });
  if (cover < 0) return found;
  const hidden = new Set<Element>(stack.slice(cover + 1).filter(el => !el.contains(stack[cover])));
  const shown = found.filter(el => !hidden.has(el));
  return shown.length > 0 && found[0] === shown[0] ? found : [stack[cover] as HTMLElement, ...shown];
}

let latestToneUpdate = 0;

/**
 * 檢測當前可見背景的亮度並設定 --status-bar-color。
 * 由 desktop-shell 在 app 切換和 DOM 變化時呼叫。
 */
export async function updateStatusBarTone(shell: HTMLElement, activeApp: string | null) {
  const updateId = ++latestToneUpdate;
  const elements = findBgElements(shell, activeApp);
  let color: RgbColor | null = null;
  for (const el of elements) {
    color = await detectElementColor(el);
    if (color || updateId !== latestToneUpdate) break;
  }
  color ||= parseCssColor(getComputedStyle(document.documentElement).getPropertyValue("--c-page-body-bg"));
  if (updateId !== latestToneUpdate) return;
  const resolvedColor = color || { r: 248, g: 247, b: 242 };
  const tone = colorBrightness(resolvedColor) < 128 ? "dark" : "light";

  shell.style.setProperty(
    "--status-bar-color",
    tone === "dark" ? "rgba(255,255,255,0.9)" : "#1a1a1a"
  );

  // Drive the browser/PWA status-bar background to follow the actual page color.
  // Chrome/Edge use this meta tag for the Android status bar in standalone/minimal-ui.
  if (typeof document !== "undefined") {
    let meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = toHex(resolvedColor);
  }
}
