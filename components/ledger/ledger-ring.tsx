// components/ledger/ledger-ring.tsx — 記帳上半的圓環：第一次打開從 0 走到位，之後金額變了就從目前位置平順走過去。
"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** 這次開 App 只走一次完整的進場，再進來直接到位 */
let introPlayed = false;

/** 進場還沒走完：花出去、還剩的數字也從 0 滾到位 */
export const ledgerIntroPending = () => !introPlayed;

function motionOff(el: Element | null): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || !!el?.closest('[data-ui-motion="off"]');
}

type RingProps = {
  /** 資料讀好了才開始走 */
  ready: boolean;
  /** 圓環走到哪（1 是一整圈，可以超過）；沒設預算是 0 */
  ratio: number;
  /** 中間的字，數字用 amount 走 */
  amount: number;
  label: string;
  value: string;
  /** 走到一半時的字；沒有就直接換 */
  format?: (amount: number) => string;
  size: string;
  over: boolean;
  /** 給讀螢幕用的進度；沒設預算就不是進度條 */
  progress: boolean;
};

export function LedgerRing({ ready, ratio, amount, label, value, format, size, over, progress }: RingProps) {
  const glowId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const shown = useRef({ ratio: 0, amount: 0, label: "" });
  const [frame, setFrame] = useState<{ ratio: number; amount: number } | null>({ ratio: 0, amount: 0 });

  // 要在畫面更新前就退回起點，否則會先閃一格新的最終數字
  useLayoutEffect(() => {
    if (!ready) return;
    const from = shown.current;
    const intro = !introPlayed && from.label === "";
    // 標題換了（例如從百分比變成金額）數字不能接著走，圓環照走
    const startAmount = intro ? 0 : from.label === label ? from.amount : amount;
    const start = { ratio: from.label === "" && !intro ? ratio : from.ratio, amount: startAmount };
    const finish = () => {
      introPlayed = true;
      shown.current = { ratio, amount, label };
      setFrame(null);
    };
    if (motionOff(rootRef.current) || (start.ratio === ratio && start.amount === amount)) { finish(); return; }
    const duration = intro ? 900 : 560;
    let raf = 0;
    let began = 0;
    const step = (now: number) => {
      began ||= now;
      const t = Math.min(1, (now - began) / duration);
      if (t >= 1) { finish(); return; }
      const eased = 1 - (1 - t) ** 3;
      const next = { ratio: start.ratio + (ratio - start.ratio) * eased, amount: start.amount + (amount - start.amount) * eased };
      shown.current = { ...next, label };
      setFrame(next);
      raf = requestAnimationFrame(step);
    };
    setFrame(start);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [ready, ratio, amount, label]);

  const arc = Math.min(1, frame ? frame.ratio : ratio);
  let text: ReactNode = value;
  if (frame && format) text = format(frame.amount);

  return (
    <div
      ref={rootRef}
      className="ledger-ring"
      data-over={over ? "1" : "0"}
      {...(progress ? {
        role: "progressbar", "aria-label": "預算已用", "aria-valuetext": value,
        "aria-valuenow": Math.round(Math.min(1, ratio) * 100), "aria-valuemin": 0, "aria-valuemax": 100,
      } : {})}
    >
      <svg viewBox="0 0 176 176" fill="none" aria-hidden="true">
        <radialGradient id={glowId}>
          {[[.26, .62], [.375, .42], [.45, .3], [.525, .22], [.68, .12], [.83, .05], [1, 0]].map(([at, alpha]) => <stop key={at} offset={at} className="ledger-ring-glow" stopOpacity={alpha} />)}
        </radialGradient>
        <circle className="ledger-ring-track" cx="88" cy="88" r="84.6" strokeWidth="6.8" />
        <circle className="ledger-ring-edge" cx="88" cy="88" r="87.7" strokeWidth="0.75" />
        {arc > 0 && <circle className="ledger-ring-arc" cx="88" cy="88" r="84.5" strokeWidth="6.8" pathLength={100} strokeDasharray={arc < 1 ? `${arc * 100} 200` : undefined} transform="rotate(-90 88 88)" />}
        {/* 弧端的亮點：外圈是照設計圖量的暖色光，由近到遠淡掉 */}
        {arc > 0 && !over && (
          <g transform={`rotate(${arc * 360} 88 88)`}>
            <circle cx="88" cy="3.4" r="12" fill={`url(#${glowId})`} />
            <circle className="ledger-ring-dot" cx="88" cy="3.4" r="3.1" />
          </g>
        )}
      </svg>
      <div className="ledger-ring-text" style={ready ? undefined : { visibility: "hidden" }}>
        <span className="ledger-ring-label">{label}</span>
        <strong data-size={size}>{text}</strong>
      </div>
    </div>
  );
}
