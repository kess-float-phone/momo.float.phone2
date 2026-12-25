"use client";

// 獨家特調 · 杯子：預設鬱金香杯；酒名或杯型寫明香檳、威士忌、咖啡這些才換別只。不另外存欄位。

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cupKindFor, type CupKind } from "@/lib/mixology/cup-kind";

/** 座標是去背圖原本的 1254 見方；size 是圖框高度佔杯位的倍數，base 是杯底在圖裡的位置 */
const CUPS: Record<CupKind, { size: number; base: number; x: number; level: number; rx: number; ry: number; /** 杯腳半寬 */ foot: number; depth: number; body: string }> = {
    tulip: { size: 1.278, base: 1048, x: 625, level: 189, rx: 193, ry: 12, foot: 212, depth: 195, body: "" },
    champagne: { size: 1.13, base: 1168, x: 628, level: 230, rx: 94, ry: 8, foot: 160, depth: 400, body: "M534 230C526 380 565 540 612 632Q628 650 644 632C692 540 730 380 722 230Z" },
    coupe: { size: 1.08, base: 1112, x: 630, level: 262, rx: 394, ry: 17, foot: 258, depth: 185, body: "M236 262C246 340 292 385 380 410 470 432 520 440 630 446 740 440 790 432 880 410 968 385 1014 340 1024 262Z" },
    highball: { size: .98, base: 1112, x: 628, level: 330, rx: 183, ry: 14, foot: 190, depth: 720, body: "M445 330V1010Q446 1058 628 1058T811 1010V330Z" },
    "hot-drink": { size: .86, base: 1080, x: 506, level: 400, rx: 366, ry: 34, foot: 300, depth: 590, body: "M140 400V780C145 930 190 985 505 990 820 985 868 930 872 780V400Z" },
    martini: { size: 1.24, base: 1105, x: 631, level: 262, rx: 264, ry: 13, foot: 238, depth: 255, body: "M367 262 590 506Q632 536 674 506L895 262Z" },
    "old-fashioned": { size: .72, base: 1110, x: 631, level: 480, rx: 470, ry: 42, foot: 470, depth: 500, body: "M161 480 182 850C220 960 420 985 631 985 850 985 1040 960 1080 850L1101 480Z" },
};
const LIQUIDS: Record<CupKind, string> = { tulip: "#cfdcd2", champagne: "#dfd2a4", coupe: "#cfdcd2", highball: "#bfd4d4", "hot-drink": "#d6c8a9", martini: "#d5dac6", "old-fashioned": "#d6bd8c" };

/** 上一次倒好的那杯：回到同一杯不重播 */
let lastPour = "";
const kindOf = (pour: string) => pour.split("|")[0];

/** 吧檯的那一杯，跟窗景同一張畫布對位（402×874）。鬱金香杯的玻璃、酒、桌上的光分層，深淺各一套圖。
 *  換杯子重新倒一次；只多放一樣材料時水面輕晃一下 */
export function MixScene({ name, glasses, empty, parts = "" }: { name: string; glasses?: readonly string[]; empty?: boolean; parts?: string }): ReactNode {
    const kind = cupKindFor(name, glasses);
    const pour = empty ? "" : `${kind}|${parts}`;
    const [play, setPlay] = useState({ pour: "", mode: "" });
    const [done, setDone] = useState(() => lastPour);
    const frame = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!pour) { lastPour = ""; setDone(""); return; }
        if (pour === lastPour) { setDone(pour); return; }
        // 等圖到了再倒，第一次開才不會看到空杯跳成滿杯；圖慢也最多等一下
        let live = true;
        let stop = 0;
        const urls = [...(frame.current?.querySelectorAll<HTMLElement>("[data-art]") ?? [])]
            .map((el) => getComputedStyle(el).backgroundImage.match(/url\("?([^")]+)/)?.[1]).filter((url): url is string => Boolean(url));
        const ready = Promise.all(urls.map((url) => { const img = new Image(); img.src = url; return img.decode().catch(() => undefined); }));
        void Promise.race([ready, new Promise((ok) => setTimeout(ok, 900))]).then(() => {
            if (!live) return;
            setPlay({ pour, mode: kindOf(lastPour) === kindOf(pour) ? "ripple" : "pour" });
            lastPour = pour;
            stop = window.setTimeout(() => setDone(pour), 4200);
        });
        return () => { live = false; clearTimeout(stop); };
    }, [pour]);
    const state = empty ? "empty" : done === pour ? "full" : play.pour === pour ? play.mode : kindOf(done) === kind ? "full" : "wait";
    return (
        <div className="mix-scene" aria-hidden="true">
            <div className="mix-scene-frame" ref={frame} key={kind} data-cup={kind} data-state={state}>
                {kind === "tulip" ? (
                    <>
                        <div className="mix-scene-glass" data-art />
                        <div className="mix-scene-drink"><div data-art /></div>
                    </>
                ) : <MixCup name={name} glasses={glasses} empty={empty} scene />}
                <i className="mix-scene-stream" />
            </div>
        </div>
    );
}

/** name 是酒名；empty 只畫空杯。scene 用在吧檯：多一層杯影和桌上的光斑。鬱金香杯的圖裡本來就有酒 */
export function MixCup({ name, glasses, empty, scene }: { name: string; glasses?: readonly string[]; empty?: boolean; scene?: boolean }): ReactNode {
    const kind = cupKindFor(name, glasses);
    const cup = CUPS[kind];
    const id = useId();
    const src = `/art/mixology/${kind}`;
    return (
        <div className="mix-cup" data-cup={kind} data-scene={scene ? "true" : undefined} aria-hidden="true"
            style={{ "--cup-size": cup.size, "--cup-base": cup.base / 1254, "--cup-shift": .5 - cup.x / 1254, "--cup-foot": cup.foot / 1254 } as CSSProperties}>
            {scene ? (
                // 影子和光斑從杯腳右緣往右前方散開
                <span className="mix-cup-light" />
            ) : null}
            <span className="mix-cup-glass" data-art style={{ "--day": `url("${src}.webp")`, "--night": `url("${src}${kind === "tulip" ? "" : "-dark"}.webp")` } as CSSProperties} />
            {empty || kind === "tulip" ? null : (
                <svg className="mix-cup-drink" viewBox="0 0 1254 1254" style={{ color: LIQUIDS[kind] }}>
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
