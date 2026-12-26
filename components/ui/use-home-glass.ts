"use client";

import { useLayoutEffect } from "react";
import { SKY_LINE_BELOW, trackSkySides } from "@/lib/home-glass-sides";
import { splitBackgroundLayers } from "@/lib/ios-status-bar-edge";
import { HOME_GLASS_VEIL_MAX, ownsPalette, readWallpaperTone, type WallpaperTone } from "@/lib/home-glass";

const tones = new Map<string, WallpaperTone>();

/** 把桌布縮成 24×52 讀亮度；縮這麼小等於先模糊過，只看大塊明暗 */
async function measure(image: string): Promise<WallpaperTone | null> {
  const known = tones.get(image);
  if (known) return known;
  const layers = splitBackgroundLayers(image);
  const url = layers.map(layer => /^url\(["']?(.+?)["']?\)$/.exec(layer)?.[1]).find(Boolean);
  if (!url) return null;
  // 主題 App 的「不透明度」是疊一層白，算進來才是看到的顏色
  const white = Number(/rgba\(255, 255, 255, ([\d.]+)\)/.exec(layers[0])?.[1] ?? 0);
  const picture = new Image();
  picture.crossOrigin = "anonymous";
  picture.src = url;
  try {
    await picture.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 52;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    const scale = Math.max(24 / picture.naturalWidth, 52 / picture.naturalHeight);
    const width = picture.naturalWidth * scale;
    const height = picture.naturalHeight * scale;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 24, 52);
    context.drawImage(picture, (24 - width) / 2, (52 - height) / 2, width, height);
    context.fillStyle = `rgba(255, 255, 255, ${white})`;
    context.fillRect(0, 0, 24, 52);
    const tone = readWallpaperTone(context.getImageData(0, 0, 24, 52).data);
    tones.set(image, tone);
    return tone;
  } catch {
    return null; // 讀不到就用最穩的那一組
  }
}

/** 彈窗關掉時 React 已經把它拿掉了；放回最外層淡出 0.16 秒再真的移除。不能點、不能聚焦，不擋下一步。 */
function letModalsLeave(shell: HTMLElement): () => void {
  const leaving = new Set<HTMLElement>();
  const observer = new MutationObserver(records => {
    if (shell.dataset.uiMotion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const record of records) for (const node of record.removedNodes) {
      if (!(node instanceof HTMLElement) || !node.classList.contains("modal-overlay") || node.isConnected || "hgLeaving" in node.dataset) continue;
      const pane = shell.querySelector<HTMLElement>(".phone-app-pane[data-ui-surface]");
      if (!pane) continue;
      node.inert = true;
      node.setAttribute("aria-hidden", "true");
      node.style.zIndex = "9998"; // 同時開下一個彈窗時，新的在上面
      leaving.add(node);
      pane.append(node);
      void node.offsetWidth;
      node.dataset.hgLeaving = "";
      window.setTimeout(() => { leaving.delete(node); node.remove(); }, 170);
    }
  });
  observer.observe(shell, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    leaving.forEach(node => node.remove());
  };
}

/** 桌面天空（置中鋪滿）的交界：地平線在圖高 36.97%，一過地平線就換白字 */
const SKY_RATIO = 852 / 1846;
function wallpaperHorizon({ clientWidth: width, clientHeight: height }: HTMLElement): number | null {
  if (!width || !height) return null;
  const drawn = Math.max(height, width / SKY_RATIO);
  return (height - drawn) / 2 + drawn * 0.3697 + SKY_LINE_BELOW;
}

/** 彈窗、底部面板也照位置換字色：標題、按鈕各算一列，內容區自己會捲、自己找列。
 *  位置用排版座標（offsetTop），滑進來的動畫不影響。關掉時留著顏色讓它淡出，真的拿掉才停。 */
const PANELS = ".modal-dialog, .modal-sheet, .modal-expand, .binding-picker-dialog, .viewport-log-panel";
const PANEL_SCROLLERS = ".modal-body, .binding-picker-body";
function trackPanels(shell: HTMLElement, wallpaper: HTMLElement): () => void {
  const tracked = new Map<HTMLElement, () => void>();
  const horizonIn = (element: HTMLElement) => () => {
    const line = wallpaperHorizon(wallpaper);
    if (line === null) return null;
    let top = 0;
    for (let at: HTMLElement | null = element; at && at !== shell; at = at.offsetParent as HTMLElement | null) {
      top += at.offsetTop;
      if (at.matches(".modal-overlay, .viewport-log-overlay")) break;
    }
    return line - top;
  };
  const sync = () => {
    for (const [panel, stop] of tracked) if (!panel.isConnected) { stop(); tracked.delete(panel); }
    for (const panel of shell.querySelectorAll<HTMLElement>(PANELS)) {
      if (tracked.has(panel)) continue;
      const stops = [trackSkySides(panel, { horizon: horizonIn(panel), rows: root => [...root.children].filter(child => !child.matches(PANEL_SCROLLERS)) })];
      for (const body of panel.querySelectorAll<HTMLElement>(PANEL_SCROLLERS)) stops.push(trackSkySides(body, { horizon: horizonIn(body) }));
      tracked.set(panel, () => stops.forEach(stop => stop()));
    }
  };
  sync();
  // 只有真的多了、少了彈窗才找
  const isPanel = (node: Node) => node instanceof HTMLElement && (node.matches(".modal-overlay, .viewport-log-overlay") || !!node.querySelector(".modal-overlay, .viewport-log-overlay"));
  const observer = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(isPanel))) sync();
  });
  observer.observe(shell, { childList: true, subtree: true });
  return () => { observer.disconnect(); tracked.forEach(stop => stop()); };
}

/** 設定、現實世界的背景與玻璃：淺色就是桌面那張天空（含使用者自己換的桌布），深色是同一個構圖的夜空。
 *  畫面掛著時在 .phone-shell 標 data-home-glass，樣式都在 styles/home-glass.css。
 *  sky＝用這一套的顏色；own＝使用者改過配色，顏色照她的，只換線條和字。
 *  page：現在是哪一頁；換頁時重新看有哪些列（淺色的內建天空才需要一列一列換字色）。 */
export function useHomeGlass(active = true, page = "") {
  useLayoutEffect(() => {
    const shell = document.querySelector<HTMLElement>(".phone-shell");
    const wallpaper = shell?.querySelector<HTMLElement>(".phone-wallpaper");
    if (!active || !shell || !wallpaper) return;
    const css = ["ai-phone-theme-overrides", "ai-phone-global-custom-css"]
      .map(id => document.getElementById(id)?.textContent ?? "").join("\n");
    const scheme = document.documentElement.dataset;
    // 美化包的深色也是自己的一套配色，不是 Float 內建的深色
    const own = ownsPalette(css) || (scheme.floatTheme === "dark" && scheme.floatDark !== undefined && scheme.floatDark !== "app");
    shell.dataset.homeGlass = own ? "own" : "sky";
    let gone = false;
    const apply = async () => {
      if (!wallpaper.hasAttribute("data-custom")) {
        delete shell.dataset.wallpaperTone;
        shell.style.removeProperty("--hg-veil");
        return;
      }
      const image = getComputedStyle(wallpaper).backgroundImage;
      const known = tones.get(image);
      if (!known) {
        shell.dataset.wallpaperTone ??= "dark";
        shell.style.setProperty("--hg-veil", String(HOME_GLASS_VEIL_MAX));
      }
      const tone = known ?? await measure(image);
      if (gone || !tone) return;
      shell.dataset.wallpaperTone = tone.tone;
      shell.style.setProperty("--hg-veil", String(tone.veil));
    };
    void apply();
    const stopLeaving = letModalsLeave(shell);
    const observer = new MutationObserver(() => void apply());
    observer.observe(wallpaper, { attributes: true, attributeFilter: ["data-custom", "style"] });
    return () => {
      gone = true;
      stopLeaving();
      observer.disconnect();
      delete shell.dataset.homeGlass;
      delete shell.dataset.wallpaperTone;
      shell.style.removeProperty("--hg-veil");
    };
  }, [active]);

  useLayoutEffect(() => {
    const shell = document.querySelector<HTMLElement>(".phone-shell");
    const wallpaper = shell?.querySelector<HTMLElement>(".phone-wallpaper");
    if (!active || !shell || !wallpaper) return;
    let stop: (() => void) | null = null;
    let now = "";
    const apply = () => {
      // 夜色、自己換的桌布、自己的配色都是整頁同一種字色
      const { floatTheme } = document.documentElement.dataset;
      const body = shell.querySelector<HTMLElement>(".phone-app-pane .page-shell > .page-body");
      const next = shell.dataset.homeGlass === "sky" && floatTheme !== "dark" && !wallpaper.hasAttribute("data-custom") && body ? "on" : "off";
      if (next === now) return;
      now = next;
      stop?.();
      if (next !== "on" || !body) { stop = null; return; }
      const stops = [trackSkySides(body, { horizon: () => wallpaperHorizon(wallpaper) }), trackPanels(shell, wallpaper)];
      stop = () => stops.forEach(end => end());
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(wallpaper, { attributes: true, attributeFilter: ["data-custom"] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-theme"] });
    return () => { observer.disconnect(); stop?.(); };
  }, [active, page]);
}
