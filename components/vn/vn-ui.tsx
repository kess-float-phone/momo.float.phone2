"use client";
// 漫卷共用的小零件：照設計圖畫的細線圖示、頭像、淡接圖層、量場景明暗。
import { firstChar } from "@/lib/first-char";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { VnAssetLayout } from "@/lib/vn-asset-storage";

function Line({ w, h, children, width = 0.82 }: { w: number; h: number; children: ReactNode; width?: number }) {
  return (
    <svg className="vn-line" viewBox={`0 0 ${w} ${h}`} style={{ width: `calc(${w * 1.06}px * var(--app-text-scale, 1))`, height: `calc(${h * 1.06}px * var(--app-text-scale, 1))` }}
      fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  );
}

export const BackIcon = () => <Line w={8} h={14} width={1.05}><path d="M7.2.9.9 7l6.3 6.1" strokeLinecap="butt" strokeLinejoin="miter" /></Line>;
export const MoreIcon = () => <Line w={17} h={4}><g fill="currentColor" stroke="none"><circle cx="2" cy="2" r="1.5" /><circle cx="8.5" cy="2" r="1.5" /><circle cx="15" cy="2" r="1.5" /></g></Line>;
export const ReviewIcon = () => <Line w={12.4} h={13.6}><rect x=".5" y=".5" width="11.4" height="12.6" rx="1.4" /><path d="M3.2 4.5h6M3.2 6.8h6M3.2 9.3h2.8M8.1 9.3h.8" /></Line>;
export const PlayIcon = () => <Line w={11.6} h={13.2}><path d="M.7 1.4v10.4c0 .6.6.9 1.1.6l8.7-5.2c.5-.3.5-.9 0-1.2L1.8.8C1.3.5.7.8.7 1.4Z" /></Line>;
export const PauseIcon = () => <Line w={11.6} h={13.2}><path d="M3 1.2v10.8M8.6 1.2v10.8" /></Line>;
export const HideIcon = () => <Line w={15.2} h={13}><path d="M9.9 2.9A7.6 7.6 0 0 0 7.4 2.5C4.3 2.5 1.9 4.2.5 6.5c.8 1.4 1.9 2.5 3.2 3.2M12.1 4.1c.9.6 1.7 1.5 2.3 2.4-1.5 2.4-4 4-7 4-.7 0-1.4-.1-2-.3" /><path d="M9.3 5A2.5 2.5 0 0 0 5.3 7.9M9.9 6.3a2.5 2.5 0 0 1-3 2.7" /><path d="M13.5.6 1.6 12.4" /></Line>;
export const ShowIcon = () => <Line w={15.2} h={13}><path d="M.5 6.5C1.9 4.2 4.3 2.5 7.4 2.5s5.5 1.7 7 4c-1.5 2.4-4 4-7 4s-5.5-1.6-6.9-4Z" /><circle cx="7.45" cy="6.5" r="2.3" /></Line>;
export const ReplayIcon = () => <Line w={14.4} h={13.4}><path d="M1.95 6.1A6.1 6.1 0 1 1 2.8 9.8" /><path d="M.5 3.7 1.9 6.3 4.4 5" /></Line>;
export const VoiceIcon = () => <Line w={14.8} h={11.8}><path d="M.6 4.1c0-.4.2-.6.6-.6h2L7 .7c.4-.3.7-.1.7.4v9.6c0 .5-.3.7-.7.4L3.2 8.3h-2c-.4 0-.6-.2-.6-.6Z" /><path d="M9.9 3.4c1.4 1.5 1.4 3.5 0 5M11.9 1.5c2.5 2.5 2.5 6.3 0 8.8" /></Line>;

/** 頭像：沒有圖就放名字的一個字，不放人形 */
export function VnAvatar({ src, name }: { src?: string; name: string }) {
  return (
    <span className="vn-avatar" aria-hidden="true" style={src ? { backgroundImage: `url("${src}")` } : undefined}>
      {!src && firstChar(name)}
    </span>
  );
}

type FadeLayer = { key: string; style: CSSProperties };

/** 換圖時新的疊在舊的上面淡進來，淡完才拿掉舊的，中間不會閃 */
export function VnFadeLayers({ className, layerKey, style, hold = 760 }: { className: string; layerKey: string; style: CSSProperties; hold?: number }) {
  const [previous, setPrevious] = useState<FadeLayer[]>([]);
  const [currentKey, setCurrentKey] = useState(layerKey);
  const shownStyle = useRef(style);
  if (currentKey !== layerKey) {
    setPrevious(currentKey ? [{ key: currentKey, style: shownStyle.current }] : []);
    setCurrentKey(layerKey);
  }
  useLayoutEffect(() => { shownStyle.current = style; });
  useLayoutEffect(() => {
    if (!previous.length) return;
    const timer = setTimeout(() => setPrevious([]), hold);
    return () => clearTimeout(timer);
  }, [previous, hold]);
  return <>
    {previous.map((layer) => <div key={layer.key} className={className} data-leaving="true" style={layer.style} />)}
    {layerKey && <div key={layerKey} className={className} style={style} />}
  </>;
}

/** 台詞短的時候照句子斷行：第二句另起一行（只影響顯示，不動存的字） */
export function breakVnLine(shown: string, full: string): string {
  const length = Array.from(full).length;
  if (length < 14 || length > 40) return shown;
  const first = full.match(/^[^。！？]{3,18}[。！？]+[」』]?/)?.[0].length ?? 0;
  return first && first < full.length && !/^\s*\n/.test(full.slice(first)) && shown.length > first ? `${shown.slice(0, first)}\n${shown.slice(first)}` : shown;
}

export type VnTone = "light" | "dark";
/** mist：標題列底下那層淡霧要多濃（0～1）。畫面越花越濃，乾淨的天空幾乎不加 */
export type VnTones = { top: VnTone; bottom: VnTone; mist: number };

const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = url;
});

const lightness = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

/** 標題列和底部按鈕直接寫在場景上：看那兩塊是亮是暗，決定用深字還是淺字。只在本機量，不改圖。 */
export async function readVnTones(
  sceneUrl: string, scene: VnAssetLayout, spriteUrl: string, sprite: VnAssetLayout, width: number, height: number,
): Promise<VnTones | null> {
  const w = 48;
  const h = Math.max(1, Math.round((w * height) / Math.max(1, width)));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const draw = (image: HTMLImageElement, fit: "cover" | "contain", layout: VnAssetLayout) => {
    const base = (fit === "cover" ? Math.max : Math.min)(w / image.naturalWidth, h / image.naturalHeight);
    const zoom = (layout.scale ?? 100) / 100;
    const iw = image.naturalWidth * base * zoom;
    const ih = image.naturalHeight * base * zoom;
    const dx = (((layout.x ?? 50) - 50) / 100) * w;
    const dy = (((layout.y ?? (fit === "cover" ? 50 : 100)) - (fit === "cover" ? 50 : 100)) / 100) * h;
    ctx.drawImage(image, (w - iw) / 2 + dx, (fit === "cover" ? (h - ih) / 2 : h - ih) + dy, iw, ih);
  };
  draw(await loadImage(sceneUrl), "cover", scene);
  if (spriteUrl) draw(await loadImage(spriteUrl), "contain", sprite);
  const tone = (from: number, to: number): VnTone => {
    const top = Math.round(h * from);
    const { data } = ctx.getImageData(0, top, w, Math.max(1, Math.round(h * to) - top));
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * lightness(data[i] / 255) + 0.7152 * lightness(data[i + 1] / 255) + 0.0722 * lightness(data[i + 2] / 255);
    }
    return sum / (data.length / 4) < 0.27 ? "dark" : "light";
  };
  // 標題列和章節小字那一帶有多花：相鄰兩格的明暗差
  const from = Math.round(h * 0.055);
  const { data } = ctx.getImageData(0, from, w, Math.max(1, Math.round(h * 0.13) - from));
  let change = 0;
  let pairs = 0;
  for (let i = 0; i + 7 < data.length; i += 4) {
    if ((i / 4) % w === w - 1) continue;
    change += Math.abs(0.3 * (data[i] - data[i + 4]) + 0.59 * (data[i + 1] - data[i + 5]) + 0.11 * (data[i + 2] - data[i + 6]));
    pairs++;
  }
  return { top: tone(0.05, 0.14), bottom: tone(0.9, 0.97), mist: Math.min(1, change / Math.max(1, pairs) / 11) };
}
