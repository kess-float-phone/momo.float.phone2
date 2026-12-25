"use client";

import { useState, type CSSProperties } from "react";
import type { GameTemplate } from "@/lib/game-types";

type GameArtKind = "casual" | "interactive" | "management" | "other" | "puzzle" | "story";

const ART_BY_TAG: Record<string, GameArtKind> = {
  休閒: "casual", 互動: "interactive", 經營: "management", 解謎: "puzzle", 劇情: "story",
};

/** 同一類的遊戲共用一張圖：用遊戲 id 固定挑一種取景（左右、遠近、位置、色調），每次打開都一樣 */
const FRAMINGS = [
  { flip: 1, zoom: 1, x: 50, y: 50, hue: 0, sat: 1 },
  { flip: -1, zoom: 1.14, x: 50, y: 30, hue: -9, sat: .92 },
  { flip: 1, zoom: 1.3, x: 72, y: 24, hue: 8, sat: .96 },
  { flip: -1, zoom: 1.02, x: 50, y: 50, hue: 11, sat: .88 },
  { flip: 1, zoom: 1.2, x: 26, y: 40, hue: -14, sat: .9 },
  { flip: -1, zoom: 1.36, x: 40, y: 20, hue: 5, sat: 1 },
  { flip: 1, zoom: 1.1, x: 90, y: 0, hue: 15, sat: .82 },
];

function hashOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  return hash >>> 0;
}

function artKind(template: GameTemplate): GameArtKind {
  const kinds = template.tags.map(tag => ART_BY_TAG[tag]).filter(Boolean);
  return kinds.length > 0 ? kinds[hashOf(template.id) % kinds.length] : "other";
}

/** 名字越長字越小；最長的靠行數上限收住 */
function titleSize(title: string): "xs" | "s" | "m" | "l" | "xl" {
  const width = [...title].reduce((sum, char) => sum + (char.charCodeAt(0) < 256 ? .55 : 1), 0);
  return width <= 4.5 ? "xl" : width <= 6 ? "l" : width <= 14 ? "m" : width <= 26 ? "s" : "xs";
}

/** 透明卡匣。有自己的封面就放自己的；沒有（或圖載不到）就照類別放圖並疊上遊戲名。
 *  寬度由外層的 --case-w 決定。fit="whole" 時殼跟著封面的比例變，整張圖都看得到。 */
export function GameCase({ template, fit = "case", eager = false }: {
  template: GameTemplate | null;
  fit?: "case" | "whole";
  eager?: boolean;
}) {
  const src = template?.coverImage ?? "";
  const [failedSrc, setFailedSrc] = useState("");
  const [measured, setMeasured] = useState<{ src: string; ratio: number } | null>(null);
  const own = Boolean(src) && failedSrc !== src;
  const ratio = measured?.src === src ? measured.ratio : 0;
  // 橫的封面塞進直的殼會被切掉兩側：整張放中間，上下用同一張圖暈開
  const wide = own && fit === "case" && ratio > .92;
  const framing = template ? FRAMINGS[hashOf(template.id + template.title) % FRAMINGS.length] : FRAMINGS[0];
  const style = own && fit === "whole" && ratio > 0
    ? { "--case-ratio": Math.min(1.7, Math.max(.7, ratio)) } as CSSProperties
    : undefined;

  return (
    <span className="gh-case" style={style} data-empty={template ? undefined : ""}>
      <span className="gh-case-cover">
        {own ? (
          <>
            {wide ? <img className="gh-cover-blur" src={src} alt="" aria-hidden="true" /> : null}
            <img
              className="gh-cover-own"
              data-wide={wide ? "" : undefined}
              data-ready={ratio > 0 ? "" : undefined}
              src={src}
              alt=""
              loading={eager ? "eager" : "lazy"}
              decoding="async"
              onLoad={event => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                setMeasured({ src, ratio: naturalHeight > 0 ? naturalWidth / naturalHeight : 1 });
              }}
              onError={() => setFailedSrc(src)}
            />
          </>
        ) : template ? (
          <>
            <img
              className="gh-cover-art"
              src={`/art/game/${artKind(template)}.webp`}
              alt=""
              loading={eager ? "eager" : "lazy"}
              decoding="async"
              style={{
                objectPosition: `${framing.x}% ${framing.y}%`,
                transformOrigin: `${framing.x}% ${framing.y}%`,
                transform: `scale(${framing.zoom * framing.flip}, ${framing.zoom})`,
                filter: framing.hue ? `hue-rotate(${framing.hue}deg) saturate(${framing.sat})` : undefined,
              }}
            />
            <span className="gh-cover-title" data-kind={artKind(template)} data-size={titleSize(template.title)} aria-hidden="true">
              <span>{template.title}</span>
            </span>
          </>
        ) : null}
      </span>
      <span className="gh-case-shell" aria-hidden="true" />
    </span>
  );
}
