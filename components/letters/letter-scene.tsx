"use client";

// components/letters/letter-scene.tsx — 首頁那張信封照片切成幾層：拆信時封蓋掀開、信紙抽出來；封信時倒著走，最後蓋上火漆。
// 每一層都從 envelope.webp 切下來，疊起來跟底圖一模一樣，動畫結束就是設計圖那個畫面。

import type { CSSProperties, ReactNode } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";

const ART = "/art/letters/";
const LAYERS = ["envelope-flap-back", "envelope-body", "envelope-flap", "seal"];

const kept: HTMLImageElement[] = [];

/** 進 App 先抓好、解好碼並留著，按下去第一格就有圖 */
export function preloadLetterScene() {
  if (kept.length) return;
  for (const name of LAYERS) {
    const image = new Image();
    image.src = `${ART}${name}.webp`;
    void image.decode().catch(() => {});
    kept.push(image);
  }
}

/** 內頁和讀信頁的布面：同一塊布，信封拿走 */
export function LetterCloth() {
  return <ArtBackdrop className="letter-cloth" src={`${ART}cloth.webp`} tone="var(--lt-cloth)" />;
}

/** 跟著底圖一起縮放的框：裡面用百分比定位，就會一直貼在信封上 */
export function EnvelopeFrame({ children }: { children?: ReactNode }) {
  return (
    <div className="letters-ink" style={{ "--ink-ratio": 899 / 1955 } as CSSProperties}>
      <div className="letters-ink-frame">{children}</div>
    </div>
  );
}

export function EnvelopeDate({ date }: { date?: string }) {
  return date ? <span className="letter-pen-date" aria-label={`寄信日 ${date}`}>{date}</span> : null;
}

const layer = (name: string, className: string) =>
  <img className={className} src={`${ART}${name}.webp`} alt="" decoding="sync" draggable={false} />;

export function LetterScene({ play, date }: { play: "open" | "seal"; date?: string }) {
  return (
    <div className="letter-scene" data-play={play} aria-hidden="true">
      <ArtBackdrop src={`${ART}envelope.webp`} tone="var(--lt-cloth)" />
      <EnvelopeFrame>
        {layer("envelope-flap-back", "scene-flap scene-flap-back")}
        <i className="scene-sheet" />
        {layer("envelope-body", "scene-body")}
        <EnvelopeDate date={date} />
        {layer("envelope-flap", "scene-flap scene-flap-front")}
        {layer("seal", "scene-seal")}
      </EnvelopeFrame>
      <i className="scene-night" />
    </div>
  );
}

/** 系統或 App 裡關了動效 */
export function motionOff(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || !!document.querySelector('[data-ui-motion="off"]');
}
