"use client";

// components/letters/letter-scene.tsx — 首頁那張信封照片切成幾層：拆信時封蓋掀開、信紙抽出來；封信時倒著走，最後蓋上火漆。
// 每一層都從 envelope.webp（夜裡是 envelope-dark.webp）切下來，疊起來跟底圖一模一樣，動畫結束就是設計圖那個畫面。

import type { CSSProperties, ReactNode } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";

const ART = "/art/letters/";
const LAYERS = ["envelope-flap-back", "envelope-body", "envelope-flap", "seal"];
const night = () => !!document.querySelector('[data-float-theme="dark"][data-float-dark="app"]');

const kept = new Map<string, HTMLImageElement>();

/** 進 App 先抓好、解好碼並留著，按下去第一格就有圖 */
export function preloadLetterScene() {
  const tail = night() ? "-dark" : "";
  for (const layer of LAYERS) {
    const src = `${ART}${layer}${tail}.webp`;
    if (kept.has(src)) continue;
    const image = new Image();
    image.src = src;
    void image.decode().catch(() => {});
    kept.set(src, image);
  }
}

/** 整頁的信封照片：白天是晨光布面，夜裡是窗台 */
export function EnvelopePhoto() {
  return <ArtBackdrop src={`${ART}envelope.webp`} darkSrc={`${ART}envelope-dark.webp`} tone="var(--lt-cloth)" />;
}

/** 內頁和讀信頁的底：同一塊布、同一扇窗，信封拿走 */
export function LetterCloth() {
  return <ArtBackdrop className="letter-cloth" src={`${ART}cloth.webp`} darkSrc={`${ART}cloth-dark.webp`} tone="var(--lt-cloth)" />;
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

export function LetterScene({ play, date }: { play: "open" | "seal"; date?: string }) {
  return (
    <div className="letter-scene" data-play={play} aria-hidden="true">
      <EnvelopePhoto />
      <EnvelopeFrame>
        <i className="scene-flap scene-flap-back" />
        <i className="scene-sheet" />
        <i className="scene-body" />
        <EnvelopeDate date={date} />
        <i className="scene-flap scene-flap-front" />
        <i className="scene-seal" />
      </EnvelopeFrame>
    </div>
  );
}

/** 系統或 App 裡關了動效 */
export function motionOff(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || !!document.querySelector('[data-ui-motion="off"]');
}
