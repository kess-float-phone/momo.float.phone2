// components/strategy/strategy-portrait.tsx — 攻略本的人物圖：把角色頭像融進底圖。
// 只在畫面上處理，不改存檔。讀得到像素時多做兩件事：找臉的位置（長圖、橫圖裁切不切到臉），
// 背景是單純淺色時把背景化掉，人物直接站在底圖上。讀不到（外部網址）就只裁切。
"use client";

import { useEffect, useRef, useState } from "react";

type Portrait = {
    src: string;
    /** 去掉背景的那張（只給淺色用；深色底上邊緣和白衣服會露餡，改用原圖壓成夜色） */
    cutout?: string;
    ratio: number;
    faceX: number;
    faceY: number;
    /** 整張偏暗：要多蓋一點霧，不然是一塊黑 */
    dark?: boolean;
};

const MAX_SIDE = 880;
const cache = new Map<string, Promise<Portrait | null>>();

/** 像不像膚色（0～1），照片和動漫圖都認得到大概 */
function skin(r: number, g: number, b: number): number {
    const mag = Math.hypot(r, g, b);
    if (mag < 150 || r <= g || g < b * 0.92) return 0;
    const d = Math.hypot(r / mag - 0.68, g / mag - 0.55, b / mag - 0.48);
    return Math.max(0, 1 - d / 0.16);
}

/** 一排數字裡，寬度 size 的哪一段加起來最多；差不多時偏向 prefer（0～1） */
function bestWindow(values: number[], size: number, prefer: number, first = false): number {
    const n = values.length;
    const span = Math.max(1, Math.min(n, Math.round(size)));
    const sums = Array.from({ length: n - span + 1 }, (_, i) => values.slice(i, i + span).reduce((a, v) => a + v, 0));
    const top = Math.max(...sums);
    if (!(top > 0)) return prefer;
    if (first) return (sums.findIndex(s => s >= top * 0.72) + span / 2) / n;
    const score = sums.map((s, i) => s / top - Math.abs((i + span / 2) / n - prefer) * 0.25);
    return (score.indexOf(Math.max(...score)) + span / 2) / n;
}

function findFace(image: HTMLImageElement): { x: number; y: number } {
    const scale = 72 / Math.max(image.naturalWidth, image.naturalHeight);
    const w = Math.max(8, Math.round(image.naturalWidth * scale));
    const h = Math.max(8, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const at = (x: number, y: number) => skin(data[(y * w + x) * 4], data[(y * w + x) * 4 + 1], data[(y * w + x) * 4 + 2]);
    const box = Math.min(w, h) * 0.42;
    const x = bestWindow(Array.from({ length: w }, (_, i) => Array.from({ length: h }, (_, k) => at(i, k)).reduce((a, v) => a + v, 0)), box, 0.5);
    const from = Math.max(0, Math.round(x * w - box / 2));
    const to = Math.min(w, Math.round(x * w + box / 2));
    const y = bestWindow(Array.from({ length: h }, (_, k) => {
        let sum = 0;
        for (let i = from; i < to; i += 1) sum += at(i, k);
        return sum;
    }), box, 0.36, true);
    return { x, y };
}

/** 上緣和兩側上半是同一種淺色：回傳那個底色；雜的、暗的就回 null */
function plainBackground(data: Uint8ClampedArray, w: number, h: number): number[] | null {
    const picks: number[][] = [];
    const pick = (x: number, y: number) => { const i = (y * w + x) * 4; picks.push([data[i], data[i + 1], data[i + 2]]); };
    const inset = Math.round(Math.min(w, h) * 0.03);
    for (let k = 0; k < 60; k += 1) {
        pick(Math.round(inset + (w - 1 - inset * 2) * k / 59), inset);
        if (k < 40) {
            const y = Math.round(inset + h * 0.42 * k / 39);
            pick(inset, y);
            pick(w - 1 - inset, y);
        }
    }
    const mid = [0, 1, 2].map(c => picks.map(p => p[c]).sort((a, b) => a - b)[Math.floor(picks.length / 2)]);
    if (mid[0] * 0.3 + mid[1] * 0.59 + mid[2] * 0.11 < 165) return null;
    const near = picks.filter(p => Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]) < 42).length;
    return near / picks.length >= 0.72 ? mid : null;
}

/** 疊在白上會變成底圖的粉（跟 strategy.css 的 --strategy-tint 同色），最暗處提亮一點像隔著霧 */
const TINT = [245 / 255, 226 / 255, 231 / 255];
const LIFT = [16, 9, 11];
/** 比這個亮、又跟外緣連在一起的，才算背景；往白的方向慢慢變透明 */
const CLEAR = 252;
const SOLID = 214;

/** 把底色洗成白，再從外緣往內把連著的白化成透明；衣服、眼白這些被線條圍住的留著 */
function cutBackground(data: Uint8ClampedArray, w: number, h: number, base: number[]): void {
    const gain = base.map(v => 255 / Math.max(1, v * 0.965));
    const low = new Uint8ClampedArray(w * h);
    for (let p = 0; p < w * h; p += 1) {
        for (let c = 0; c < 3; c += 1) data[p * 4 + c] = data[p * 4 + c] * gain[c];
        low[p] = Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
    }
    const outside = new Uint8Array(w * h);
    const queue: number[] = [];
    const visit = (p: number) => { if (!outside[p] && low[p] > SOLID) { outside[p] = 1; queue.push(p); } };
    for (let x = 0; x < w; x += 1) { visit(x); visit((h - 1) * w + x); }
    for (let y = 0; y < h; y += 1) { visit(y * w); visit(y * w + w - 1); }
    while (queue.length > 0) {
        const p = queue.pop()!;
        const x = p % w;
        if (x > 0) visit(p - 1);
        if (x < w - 1) visit(p + 1);
        if (p >= w) visit(p - w);
        if (p < (h - 1) * w) visit(p + w);
    }
    for (let p = 0; p < w * h; p += 1) {
        const alpha = outside[p] ? Math.max(0, Math.min(1, (CLEAR - low[p]) / (CLEAR - SOLID))) : 1;
        for (let c = 0; c < 3; c += 1) {
            const own = alpha > 0 ? Math.max(0, (data[p * 4 + c] - 255 * (1 - alpha)) / alpha) : 255;
            data[p * 4 + c] = 255 - (255 - own * TINT[c]) * (255 - LIFT[c]) / 255;
        }
        data[p * 4 + 3] = alpha * 255;
    }
}

function load(src: string, cors: boolean): Promise<HTMLImageElement | null> {
    return new Promise(resolve => {
        const image = new Image();
        if (cors) image.crossOrigin = "anonymous";
        image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0 ? image : null);
        image.onerror = () => resolve(null);
        image.src = src;
    });
}

async function prepare(src: string): Promise<Portrait | null> {
    const remote = /^https?:/i.test(src);
    const image = await load(src, remote) ?? (remote ? await load(src, false) : null);
    if (!image) return null;
    const ratio = image.naturalWidth / image.naturalHeight;
    try {
        const face = findFace(image);
        const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
        const w = Math.max(1, Math.round(image.naturalWidth * scale));
        const h = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.fillStyle = "#fff"; // 去背的頭像
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(image, 0, 0, w, h);
        const pixels = ctx.getImageData(0, 0, w, h);
        const base = plainBackground(pixels.data, w, h);
        if (!base) {
            let light = 0;
            for (let i = 0; i < pixels.data.length; i += 4) light += pixels.data[i] * 0.3 + pixels.data[i + 1] * 0.59 + pixels.data[i + 2] * 0.11;
            return { src, ratio, faceX: face.x, faceY: face.y, dark: light / (pixels.data.length / 4) < 78 };
        }
        cutBackground(pixels.data, w, h, base);
        ctx.putImageData(pixels, 0, 0);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        if (!blob) return { src, ratio, faceX: face.x, faceY: face.y };
        return { src, cutout: URL.createObjectURL(blob), ratio, faceX: face.x, faceY: face.y };
    } catch {
        return { src, ratio, faceX: 0.5, faceY: 0.36 };
    }
}

function getPortrait(src: string): Promise<Portrait | null> {
    let item = cache.get(src);
    if (!item) {
        if (cache.size >= 6) {
            const oldest = cache.keys().next().value!;
            void cache.get(oldest)!.then(p => { if (p?.cutout) URL.revokeObjectURL(p.cutout); });
            cache.delete(oldest);
        }
        item = prepare(src);
        cache.set(src, item);
    }
    return item;
}

/** 讓臉落在框裡 target 的位置，圖的邊緣不會露出來。回傳 object-position 的百分比 */
function position(face: number, target: number, shown: number, frame: number): number {
    if (shown - frame < 1) return 50;
    return Math.max(0, Math.min(100, ((face * shown - target * frame) / (shown - frame)) * 100));
}

/** 框底下有這麼多是疊在名字後面淡掉的（跟 CSS 的 .strategy-hero .strategy-portrait 一致） */
const TAIL = 74;

/** 圖要放多大、放哪裡：背景單純的盡量整張放進來，其他的填滿寬度、照臉的位置裁 */
function layout(p: Portrait, frame: { w: number; h: number }) {
    const width = p.cutout ? Math.min(frame.w * (p.ratio < 0.85 ? 0.86 : 0.92), frame.h * 1.04) : frame.w;
    const height = Math.min(frame.h, Math.max(width / p.ratio, width * 0.92));
    const shown = Math.max(width / p.ratio, height);
    return {
        width,
        height,
        // 夠寬就靠右，肩膀從畫面右邊出去；縮小的那幾頁放中間偏右
        left: (frame.w - width) * (width > frame.w * 0.8 ? 1 : 0.62),
        inset: width <= frame.w * 0.8,
        top: Math.max(0, Math.min(32, (frame.h - TAIL - height) * 0.6)),
        position: `${position(p.faceX, 0.52, shown * p.ratio, width)}% ${position(p.faceY, 0.44, shown, height)}%`,
    };
}

/** 名字裡最有代表性的一個字：中文取最後一個字，英文取字首 */
export function portraitLetter(name: string): string {
    const letters = Array.from(name.trim().replace(/[\s()（）・·.。,，!！?？~～\p{Extended_Pictographic}\uFE0F]+$/u, "") || name.trim());
    if (letters.length === 0) return "他";
    return /[a-z]/i.test(letters[letters.length - 1]) || letters.length > 4 ? letters[0].toUpperCase() : letters[letters.length - 1];
}

export function StrategyPortrait({ name, avatar }: { name: string; avatar: string | null }) {
    const [portrait, setPortrait] = useState<Portrait | null>(null);
    const [failed, setFailed] = useState(false);
    const frameRef = useRef<HTMLDivElement>(null);
    const [frame, setFrame] = useState({ w: 402, h: 460 });

    useEffect(() => {
        let alive = true;
        setPortrait(null);
        setFailed(false);
        if (avatar) void getPortrait(avatar).then(p => { if (alive) { setPortrait(p); setFailed(!p); } });
        return () => { alive = false; };
    }, [avatar]);

    useEffect(() => {
        const el = frameRef.current;
        if (!el) return;
        const measure = () => setFrame({ w: el.clientWidth || 402, h: el.clientHeight || 460 });
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const letter = !avatar || failed;
    const box = portrait && layout(portrait, frame);

    return (
        <div ref={frameRef} className="strategy-portrait" data-kind={letter ? "letter" : "photo"} aria-hidden="true">
            {letter
                ? <span className="strategy-portrait-letter">{portraitLetter(name)}</span>
                : portrait && box && (
                    <div key={portrait.src} className="strategy-portrait-box" data-inset={box.inset || undefined} style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
                        {portrait.cutout && <img className="strategy-portrait-cutout" src={portrait.cutout} alt="" draggable={false} style={{ objectPosition: box.position }} />}
                        <div className="strategy-portrait-photo" data-dark={portrait.dark || undefined}>
                            <img src={portrait.src} alt="" draggable={false} style={{ objectPosition: box.position }} />
                        </div>
                    </div>
                )}
        </div>
    );
}
