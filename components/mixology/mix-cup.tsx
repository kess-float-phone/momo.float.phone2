"use client";

// 獨家特調 · 杯子：同一個酒名每次都是同一只杯、同一種酒色，不另外存欄位。

import type { CSSProperties, ReactNode } from "react";

type CupKind = "champagne" | "coupe" | "highball" | "hot-drink" | "martini" | "old-fashioned";

/** 座標是去背圖原本的 1254 見方；size 是圖框高度佔杯位的倍數，base 是杯底在圖裡的位置 */
const CUPS: Record<CupKind, { size: number; base: number; x: number; level: number; rx: number; ry: number; body: string }> = {
    champagne: { size: 1.13, base: 1168, x: 628, level: 230, rx: 94, ry: 8, body: "M534 230C526 380 565 540 612 632Q628 650 644 632C692 540 730 380 722 230Z" },
    coupe: { size: 1.08, base: 1112, x: 630, level: 262, rx: 394, ry: 17, body: "M236 262C246 340 292 385 380 410 470 432 520 440 630 446 740 440 790 432 880 410 968 385 1014 340 1024 262Z" },
    highball: { size: .98, base: 1112, x: 628, level: 330, rx: 183, ry: 14, body: "M445 330V1010Q446 1058 628 1058T811 1010V330Z" },
    "hot-drink": { size: .86, base: 1080, x: 506, level: 400, rx: 366, ry: 34, body: "M140 400V780C145 930 190 985 505 990 820 985 868 930 872 780V400Z" },
    martini: { size: 1.24, base: 1105, x: 631, level: 262, rx: 264, ry: 13, body: "M367 262 590 506Q632 536 674 506L895 262Z" },
    "old-fashioned": { size: .72, base: 1110, x: 631, level: 480, rx: 470, ry: 42, body: "M161 480 182 850C220 960 420 985 631 985 850 985 1040 960 1080 850L1101 480Z" },
};
const KINDS: CupKind[] = ["coupe", "champagne", "highball", "old-fashioned", "martini", "hot-drink"];
/** 酒名裡寫了是哪種喝法就用那種杯子 */
const NAMED: [RegExp, CupKind][] = [
    [/馬丁尼|马丁尼|martini/i, "martini"],
    [/香檳|香槟|氣泡|champagne/i, "champagne"],
    [/威士忌|古典|old.?fashioned|whisk/i, "old-fashioned"],
    [/咖啡|可可|熱|茶|拿鐵|奶|coffee|tea|latte/i, "hot-drink"],
    [/高球|蘇打|汽水|檸檬|highball|soda/i, "highball"],
];
const LIQUIDS = ["#d3e9e4", "#cfe2ef", "#efe9cc", "#f1dfe0", "#d9e4d2"];

function hashName(text: string): number {
    let hash = 2166136261;
    for (const char of text) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
    return (hash ^ (hash >>> 15)) >>> 0;
}

function cupFor(name: string): { kind: CupKind; liquid: string } {
    const key = name.trim().replace(/( 副本)+$/, "");
    if (!key) return { kind: "coupe", liquid: LIQUIDS[0] };
    const hash = hashName(key);
    const kind = NAMED.find(([pattern]) => pattern.test(key))?.[1] ?? KINDS[hash % KINDS.length];
    return {
        kind,
        liquid: kind === "hot-drink" ? "#eadfc6" : LIQUIDS[Math.floor(hash / 7) % LIQUIDS.length],
    };
}

/** name 是酒名；empty 只畫空杯。scene 用在吧檯：多畫杯影和落在桌面的光 */
export function MixCup({ name, empty, scene }: { name: string; empty?: boolean; scene?: boolean }): ReactNode {
    const { kind, liquid } = cupFor(name);
    const cup = CUPS[kind];
    const src = `/art/mixology/${kind}.webp`;
    return (
        <div className="mix-cup" data-cup={kind} data-scene={scene ? "true" : undefined} aria-hidden="true"
            style={{ "--cup-size": cup.size, "--cup-base": cup.base / 1254, "--cup-shift": .5 - cup.x / 1254 } as CSSProperties}>
            {scene ? <>
                <svg className="mix-cup-glow" viewBox="0 0 400 130" fill="none" stroke="#fffaf0" strokeLinecap="round">
                    <path d="M20 26C70 20 92 52 150 46S214 78 272 72 342 98 388 96" strokeWidth="5" />
                    <path d="M58 12C96 34 128 18 170 40S236 44 290 66M40 44C84 74 120 58 160 84S226 92 262 112M112 24C124 44 116 60 136 76M196 34C190 56 214 68 208 90" strokeWidth="3" />
                    <path d="M84 40 142 52M168 62 232 72M116 74 170 82" stroke="#fff" strokeWidth="7" />
                </svg>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="mix-cup-shadow" src={src} alt="" />
                <i className="mix-cup-contact" />
            </> : null}
            {empty ? null : (
                <svg viewBox="0 0 1254 1254" style={{ color: liquid }}>
                    <path d={cup.body} fill="currentColor" opacity=".85" />
                    <ellipse cx={cup.x} cy={cup.level} rx={cup.rx} ry={cup.ry} fill="currentColor" stroke="#fff" strokeOpacity=".8" strokeWidth="4" />
                </svg>
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="" />
            {empty ? null : (
                <svg viewBox="0 0 1254 1254" style={{ color: liquid }}>
                    <g className="mix-cup-tint" fill="currentColor">
                        <path d={cup.body} />
                        <ellipse cx={cup.x} cy={cup.level} rx={cup.rx} ry={cup.ry} stroke="#fff" strokeWidth="4" />
                    </g>
                    <g fill="none" stroke="#fff" strokeWidth="4" opacity=".75">
                        <circle cx={cup.x - 34} cy={cup.level + 60} r="8" />
                        <circle cx={cup.x + 22} cy={cup.level + 92} r="6" />
                        <circle cx={cup.x - 8} cy={cup.level + 132} r="7" />
                    </g>
                </svg>
            )}
        </div>
    );
}
