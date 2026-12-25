// 只從角色頭像估計構圖。顯示原圖，保留髮絲、衣料及原有的透明度。
"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { findHead, placeFigure, type Head, type Place, type Rgb } from "@/components/strategy/strategy-cutout";

type Portrait = {
    src: string;
    /** 背景是單純淺色：它的顏色 */
    ground?: Rgb;
    head?: Head | null;
    ratio: number;
    faceX: number;
    faceY: number;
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
function plainBackground(data: Uint8ClampedArray, w: number, h: number): [number, number, number] | null {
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
    const mid = [0, 1, 2].map(c => picks.map(p => p[c]).sort((a, b) => a - b)[Math.floor(picks.length / 2)]) as [number, number, number];
    if (mid[0] * 0.3 + mid[1] * 0.59 + mid[2] * 0.11 < 165) return null;
    const near = picks.filter(p => Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]) < 42).length;
    return near / picks.length >= 0.72 ? mid : null;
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

/** 縮到夠用的大小、透明處墊白，讀出像素 */
function readPixels(image: HTMLImageElement): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; pixels: ImageData } {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx, pixels: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}

async function prepare(src: string): Promise<Portrait | null> {
    const remote = /^https?:/i.test(src);
    const image = await load(src, remote) ?? (remote ? await load(src, false) : null);
    if (!image) return null;
    const ratio = image.naturalWidth / image.naturalHeight;
    try {
        const face = findFace(image);
        const { canvas, pixels } = readPixels(image);
        const ground = plainBackground(pixels.data, canvas.width, canvas.height);
        let light = 0;
        for (let i = 0; i < pixels.data.length; i += 4) light += pixels.data[i] * 0.3 + pixels.data[i + 1] * 0.59 + pixels.data[i + 2] * 0.11;
        return { src, ratio, faceX: face.x, faceY: face.y, ground: ground ?? undefined, head: ground && findHead(pixels.data, canvas.width, canvas.height, ground, chinOf(face.y, ratio)), dark: !ground && light / (pixels.data.length / 4) < 78 };
    } catch {
        return { src, ratio, faceX: 0.5, faceY: 0.36 };
    }
}

function getPortrait(src: string): Promise<Portrait | null> {
    let item = cache.get(src);
    if (!item) {
        if (cache.size >= 4) cache.delete(cache.keys().next().value!);
        item = prepare(src);
        cache.set(src, item);
    }
    return item;
}

/** 下巴大概的高度（照片的比例） */
const chinOf = (faceY: number, ratio: number) => Math.min(0.9, faceY + 0.24 * Math.min(1, ratio));

const layout = (p: Portrait, frame: { w: number; h: number }): Place => placeFigure({ ...p, plain: !!p.ground }, frame);

/** 名字裡最有代表性的一個字：中文取最後一個字，英文取字首 */
export function portraitLetter(name: string): string {
    const letters = Array.from(name.trim().replace(/[\s()（）・·.。,，!！?？~～\p{Extended_Pictographic}\uFE0F]+$/u, "") || name.trim());
    if (letters.length === 0) return "他";
    return /[a-z]/i.test(letters[letters.length - 1]) || letters.length > 4 ? letters[0].toUpperCase() : letters[letters.length - 1];
}

export function StrategyPortrait({ name, avatar, beat = "" }: { /** 換一段時人物重新淡入 */ beat?: string; name: string; avatar: string | null; }) {
    const [portrait, setPortrait] = useState<Portrait | null>(null);
    const [failed, setFailed] = useState(false);
    const frameRef = useRef<HTMLDivElement>(null);
    const [frame, setFrame] = useState<{ w: number; h: number } | null>(null);

    useEffect(() => {
        let alive = true;
        setPortrait(null);
        setFailed(false);
        if (avatar) void getPortrait(avatar).then(p => { if (alive) { setPortrait(p); setFailed(!p); } });
        return () => { alive = false; };
    }, [avatar]);

    useLayoutEffect(() => {
        const el = frameRef.current;
        if (!el) return;
        const measure = () => setFrame({ w: el.clientWidth || 402, h: el.clientHeight || 535 });
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const letter = !avatar || failed;
    const box = portrait && frame && layout(portrait, frame);

    return (
        <div ref={frameRef} className="strategy-portrait" data-kind={letter ? "letter" : "photo"} aria-hidden="true">
            {letter
                ? <span className="strategy-portrait-letter">{portraitLetter(name)}</span>
                : portrait && frame && box && (
                    <div key={`${beat}|${portrait.src.slice(-48)}`} className="strategy-portrait-in">
                        <div className="strategy-portrait-photo" data-dark={portrait.dark || undefined} data-flush={box.left + box.width >= frame.w - 1 || undefined} style={{ left: box.left, top: box.top, width: box.width, height: Math.min(box.height, frame.h - box.top) }}>
                            <img src={portrait.src} alt="" draggable={false} style={{ objectPosition: box.position }} />
                        </div>
                    </div>
                )}
        </div>
    );
}
