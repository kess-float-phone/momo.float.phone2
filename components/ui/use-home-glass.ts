"use client";

import { useLayoutEffect } from "react";
import { splitBackgroundLayers } from "@/lib/ios-status-bar-edge";
import { fitWallpaper, HOME_GLASS_VEIL_MAX, ownsPalette, readWallpaperTone, type WallpaperFit, type WallpaperTone } from "@/lib/home-glass";

type Measured = WallpaperTone & { fit: WallpaperFit };
const tones = new Map<string, Measured>();

/** 照畫面置中鋪滿的方式把桌布縮小再讀 */
function shrink(picture: HTMLImageElement, white: number, across: number, down: number): Uint8ClampedArray | null {
  const canvas = document.createElement("canvas");
  canvas.width = across;
  canvas.height = down;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const scale = Math.max(across / picture.naturalWidth, down / picture.naturalHeight);
  const width = picture.naturalWidth * scale;
  const height = picture.naturalHeight * scale;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, across, down);
  context.drawImage(picture, (across - width) / 2, (down - height) / 2, width, height);
  context.fillStyle = `rgba(255, 255, 255, ${white})`;
  context.fillRect(0, 0, across, down);
  return context.getImageData(0, 0, across, down).data;
}

/** 把桌布縮成 24×52 讀亮度；縮這麼小等於先模糊過，只看大塊明暗。小塊的亮處（雪、浪花）再用 96×208 看一次。一張圖只讀一次 */
async function measure(image: string): Promise<Measured | null> {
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
    const rough = shrink(picture, white, 24, 52);
    const fine = shrink(picture, white, 96, 208);
    if (!rough || !fine) return null;
    const tone = readWallpaperTone(rough);
    const result = { ...tone, fit: fitWallpaper(fine, tone) };
    tones.set(image, result);
    return result;
  } catch {
    return null; // 讀不到就用最穩的那一組
  }
}

const FIT_VARS = ["--hg-paper", "--hg-ink", "--hg-head", "--hg-head-halo"];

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

/** 設定、現實世界的背景與玻璃：淺色就是桌面那張天空（含使用者自己換的桌布），深色是同一個構圖的夜空。
 *  畫面掛著時在 .phone-shell 標 data-home-glass，樣式都在 styles/home-glass.css。
 *  sky＝用這一套的顏色；own＝使用者改過配色，顏色照她的，只換線條和字。 */
export function useHomeGlass(active = true) {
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
        for (const name of ["--hg-veil", ...FIT_VARS]) shell.style.removeProperty(name);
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
      for (const name of FIT_VARS) shell.style.removeProperty(name);
      if (own) return; // 使用者自己的配色照她的
      const { paper, head, halo } = tone.fit;
      if (paper) shell.style.setProperty("--hg-paper", paper);
      if ((tone.tone === "light") !== (head === "dark")) for (const name of ["--hg-ink", "--hg-head"]) shell.style.setProperty(name, head === "dark" ? "rgb(26 35 58)" : "rgb(250 251 252)");
      if (halo) {
        const glow = head === "dark" ? "250 251 252" : "20 26 38";
        shell.style.setProperty("--hg-head-halo", [2, 5, 10, 20].map((size, i) => `0 0 ${size}px rgb(${glow} / ${Math.round(Math.min(.92, halo * (3 - i * .4)) * 100)}%)`).join(", "));
      }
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
      for (const name of ["--hg-veil", ...FIT_VARS]) shell.style.removeProperty(name);
    };
  }, [active]);
}
