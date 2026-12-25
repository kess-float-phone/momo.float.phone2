"use client";

// 獨家特調 · 杯子：同一個酒名每次都是同一只杯、同一種酒色，不另外存欄位。

import { useId, type CSSProperties, type ReactNode } from "react";

type CupKind = "champagne" | "coupe" | "highball" | "hot-drink" | "martini" | "old-fashioned";

/** 座標是去背圖原本的 1254 見方；size 是圖框高度佔杯位的倍數，base 是杯底在圖裡的位置 */
const CUPS: Record<CupKind, { size: number; base: number; x: number; level: number; rx: number; ry: number; /** 杯腳半寬 */ foot: number; depth: number; body: string }> = {
    champagne: { size: 1.13, base: 1168, x: 628, level: 230, rx: 94, ry: 8, foot: 160, depth: 400, body: "M534 230C526 380 565 540 612 632Q628 650 644 632C692 540 730 380 722 230Z" },
    coupe: { size: 1.08, base: 1112, x: 630, level: 262, rx: 394, ry: 17, foot: 258, depth: 185, body: "M236 262C246 340 292 385 380 410 470 432 520 440 630 446 740 440 790 432 880 410 968 385 1014 340 1024 262Z" },
    highball: { size: .98, base: 1112, x: 628, level: 330, rx: 183, ry: 14, foot: 190, depth: 720, body: "M445 330V1010Q446 1058 628 1058T811 1010V330Z" },
    "hot-drink": { size: .86, base: 1080, x: 506, level: 400, rx: 366, ry: 34, foot: 300, depth: 590, body: "M140 400V780C145 930 190 985 505 990 820 985 868 930 872 780V400Z" },
    martini: { size: 1.24, base: 1105, x: 631, level: 262, rx: 264, ry: 13, foot: 238, depth: 255, body: "M367 262 590 506Q632 536 674 506L895 262Z" },
    "old-fashioned": { size: .72, base: 1110, x: 631, level: 480, rx: 470, ry: 42, foot: 470, depth: 500, body: "M161 480 182 850C220 960 420 985 631 985 850 985 1040 960 1080 850L1101 480Z" },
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
const LIQUIDS = ["#b3cfcd", "#b2c9db", "#d3d0ae", "#dcc6c9", "#b6cbc0"];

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
        liquid: kind === "hot-drink" ? "#d6c8a9" : LIQUIDS[Math.floor(hash / 7) % LIQUIDS.length],
    };
}

/** name 是酒名；empty 只畫空杯。scene 用在吧檯：多一層杯影和桌上的光斑 */
export function MixCup({ name, empty, scene }: { name: string; empty?: boolean; scene?: boolean }): ReactNode {
    const { kind, liquid } = cupFor(name);
    const cup = CUPS[kind];
    const id = useId();
    const src = `/art/mixology/${kind}.webp`;
    return (
        <div className="mix-cup" data-cup={kind} data-scene={scene ? "true" : undefined} aria-hidden="true"
            style={{ "--cup-size": cup.size, "--cup-base": cup.base / 1254, "--cup-shift": .5 - cup.x / 1254, "--cup-foot": cup.foot / 1254 } as CSSProperties}>
            {scene ? (
                // 影子和光斑從杯腳右緣往右前方散開
                // eslint-disable-next-line @next/next/no-img-element
                <img className="mix-cup-light" src="/art/mixology/light.webp" alt="" />
            ) : null}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="" />
            {empty ? null : (
                <svg className="mix-cup-drink" viewBox="0 0 1254 1254" style={{ color: liquid }}>
                    <defs>
                        <linearGradient id={`${id}d`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={cup.level} y2={cup.level + cup.depth}>
                            <stop stopColor="currentColor" stopOpacity=".52" /><stop offset="1" stopColor="currentColor" stopOpacity=".06" />
                        </linearGradient>
                    </defs>
                    <path d={cup.body} fill={`url(#${id}d)`} />
                    <ellipse cx={cup.x} cy={cup.level} rx={cup.rx} ry={cup.ry} fill="#fff" fillOpacity=".34" />
                    <path d={`M${cup.x - cup.rx} ${cup.level}a${cup.rx} ${cup.ry} 0 0 0 ${cup.rx * 2} 0`} fill="none" stroke="#fffdf4" strokeOpacity=".95" strokeWidth="3" />
                    <g fill="#fff" fillOpacity=".5" stroke="#fff" strokeWidth="1.6" opacity=".7">
                        <circle cx={cup.x + 14} cy={cup.level + cup.depth * .22} r="4" />
                        <circle cx={cup.x + 9} cy={cup.level + cup.depth * .46} r="4.5" />
                        <circle cx={cup.x - 22} cy={cup.level + cup.depth * .6} r="3.5" />
                    </g>
                </svg>
            )}
        </div>
    );
}
