"use client";

import { useState, type CSSProperties } from "react";
import type { GameTemplate } from "@/lib/game-types";

type GameArtKind = "casual" | "interactive" | "management" | "other" | "puzzle" | "story";

const ART_BY_TAG: Record<string, GameArtKind> = {
  休閒: "casual", 互動: "interactive", 經營: "management", 解謎: "puzzle", 劇情: "story",
};

// 舊存檔裡的兩張內建橫圖只在顯示時換成直式插畫，不改快照或自訂封面。
function builtInArt(template: GameTemplate | null) {
  if (template?.source !== "builtin") return null;
  switch (template.coverImage) {
    case "/game-covers/doudizhu.webp": return "doudizhu";
    case "/game-covers/truth-or-dare.webp": return "truth-or-dare";
    default: return null;
  }
}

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
  const portrait = builtInArt(template);
  const src = portrait ? "" : template?.coverImage ?? "";
  const [failedSrc, setFailedSrc] = useState("");
  const [measured, setMeasured] = useState<{ src: string; ratio: number } | null>(null);
  const own = Boolean(src) && failedSrc !== src;
  const ratio = measured?.src === src ? measured.ratio : 0;
  // 橫的封面塞進直的殼會被切掉兩側：整張放中間，上下用同一張圖暈開
  const wide = own && fit === "case" && ratio > .92;
  const kind = portrait ?? (template ? artKind(template) : "other");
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
              src={`/art/game/${kind}.webp`}
              alt=""
              loading={eager ? "eager" : "lazy"}
              decoding="async"
            />
            <span className="gh-cover-title" data-kind={kind} data-size={titleSize(template.title)} aria-hidden="true">
              <span>{template.title}</span>
            </span>
          </>
        ) : null}
      </span>
      <span className="gh-case-shell" aria-hidden="true" />
    </span>
  );
}
