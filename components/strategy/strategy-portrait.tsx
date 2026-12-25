// components/strategy/strategy-portrait.tsx — 攻略本的人物圖：把角色頭像融進底圖。
// 只在畫面上處理，不改存檔。讀得到像素時多做兩件事：找臉的位置（長圖、橫圖裁切不切到臉），
// 再把照片調成底圖的顏色（strategy-cutout.ts），看不到框。讀不到（外部網址）就只裁切、四邊化開。
"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { blendBusy, blendPlain, smooth, type Rgb } from "@/components/strategy/strategy-cutout";

type Portrait = {
    src: string;
    image: HTMLImageElement;
    /** 背景是單純淺色：它的顏色 */
    ground?: Rgb;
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
        return { src, image, ratio, faceX: face.x, faceY: face.y, ground: ground ?? undefined, dark: !ground && light / (pixels.data.length / 4) < 78 };
    } catch {
        return { src, image, ratio, faceX: 0.5, faceY: 0.36 };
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

/** 讓臉落在框裡 target 的位置，圖的邊緣不會露出來。回傳 object-position 的百分比 */
function position(face: number, target: number, shown: number, frame: number): number {
    if (shown - frame < 1) return 50;
    return Math.max(0, Math.min(100, ((face * shown - target * frame) / (shown - frame)) * 100));
}

type Box = { left: number; top: number; width: number; height: number; tail: number; position: string; full: { left: number; top: number; width: number; height: number } };

/** 圖要放多大、放哪裡（位置照設計圖）：背景單純的整張放進來，其他的填滿寬度、照臉的位置裁 */
function layout(p: Portrait, frame: { w: number; h: number }): Box {
    const long = p.ratio < 0.85;
    let width = p.ground ? frame.w * (long ? 0.7885 : 0.9) : frame.w;
    let height = p.ground ? Math.max(width / p.ratio, width * 0.92) : Math.min(frame.h, Math.max(width * 0.98, Math.min(width / p.ratio, width * 1.18)));
    const fit = p.ground ? Math.min(1, frame.h * (frame.h < 330 ? 0.98 : 1.1) / height) : 1;
    width *= fit;
    height *= fit;
    const shown = Math.max(width / p.ratio, height);
    const x = position(p.faceX, 0.52, shown * p.ratio, width);
    const y = position(p.faceY, 0.44, shown, height);
    const top = p.ground ? (long ? 7 : 18) * fit : 0;
    return {
        width,
        height,
        // 夠寬就靠右，肩膀從畫面右邊出去；縮小的那幾頁放中間偏右
        left: (frame.w - width) * (width > frame.w * 0.7 ? 1 : 0.62),
        top,
        tail: Math.max(0, Math.min(height * 0.45, frame.h - top - height)),
        position: `${x}% ${y}%`,
        /** 整張圖（含裁掉的）相對於這個框 */
        full: { left: (width - shown * p.ratio) * x / 100, top: (height - shown) * y / 100, width: shown * p.ratio, height: shown },
    };
}

/** 把照片調成底圖那個位置的顏色。at 是這個框在頁面上的位置，page 是底圖的大小，fadeTo 是框內要完全淡掉的高度 */
async function blend(p: Portrait, sceneSrc: string, box: Box, at: { left: number; top: number }, page: { width: number; height: number }, fadeTo: number): Promise<string | null> {
    const scene = await load(sceneSrc, false);
    if (!scene) return null;
    // 一點畫幾格：照片有多細就畫多細，最多兩倍
    const density = Math.max(1.25, Math.min(2, p.image.naturalWidth / box.full.width));
    const w = Math.round(box.width * density);
    const h = Math.round(box.height * density);
    const tail = Math.round(box.tail * density);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h + tail;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff"; // 去背的頭像
    ctx.fillRect(0, 0, w, h + tail);
    ctx.drawImage(p.image, box.full.left * density, box.full.top * density, box.full.width * density, box.full.height * density);
    const data = ctx.getImageData(0, 0, w, h).data;
    // 底圖跟 .art-backdrop 一樣是置中填滿
    const cover = Math.max(page.width / scene.naturalWidth, page.height / scene.naturalHeight) * density;
    const sw = scene.naturalWidth * cover;
    const sh = scene.naturalHeight * cover;
    ctx.drawImage(scene, (page.width * density - sw) / 2 - at.left * density, (page.height * density - sh) / 2 - at.top * density, sw, sh);
    const figure = {
        data, w, h, tail,
        scene: ctx.getImageData(0, 0, w, h + tail).data,
        faceX: (p.faceX * box.full.width + box.full.left) / box.width,
        faceY: (p.faceY * box.full.height + box.full.top) / box.height,
    };
    const out = await (p.ground ? blendPlain(figure, p.ground) : blendBusy(figure));
    // 照片比框短的時候，在照片自己的底端就要淡完
    const end = Math.min(fadeTo, box.height + box.tail);
    const from = (end - Math.min(118, end * 0.26)) * density;
    const to = (end - 6) * density;
    for (let y = 0; y < h + tail; y += 1) {
        const fade = smooth(0, 18, y) * (1 - smooth(from, to, y));
        for (let x = 0; x < w; x += 1) out[(y * w + x) * 4 + 3] *= fade * smooth(0, 40, x) * (at.left + box.width < page.width - 2 ? smooth(0, 40, w - x) : 1);
    }
    const image = ctx.createImageData(w, h + tail);
    image.data.set(out);
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    return blob && URL.createObjectURL(blob);
}

/** 名字裡最有代表性的一個字：中文取最後一個字，英文取字首 */
export function portraitLetter(name: string): string {
    const letters = Array.from(name.trim().replace(/[\s()（）・·.。,，!！?？~～\p{Extended_Pictographic}\uFE0F]+$/u, "") || name.trim());
    if (letters.length === 0) return "他";
    return /[a-z]/i.test(letters[letters.length - 1]) || letters.length > 4 ? letters[0].toUpperCase() : letters[letters.length - 1];
}

export function StrategyPortrait({ name, avatar, scene, beat = "" }: { /** 換一段時人物重新淡入 */ beat?: string; name: string; avatar: string | null; /** 底圖，背景要調成它的顏色 */ scene: string }) {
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

    // 淺色才用（深色底上白衣服會太亮，改用原圖壓成夜色，CSS 切換）。框的大小變了才重算
    const [blended, setBlended] = useState<{ of: string; url: string; box: Box } | null>(null);
    const place = box ? [box.left, box.top, box.width, box.height, box.tail].map(v => Math.round(v / 6)).join() : "";
    useEffect(() => {
        const el = frameRef.current;
        const page = el?.closest<HTMLElement>(".page-shell");
        if (!place || !portrait || !el || !page) return;
        let alive = true;
        const at = el.getBoundingClientRect();
        const home = page.getBoundingClientRect();
        // 開啟動畫中整頁可能正在縮放：換回沒縮放時的尺寸
        const zoom = home.width / (page.clientWidth || home.width) || 1;
        const scrolled = el.closest(".strategy-scroll")?.scrollTop ?? 0;
        const target = layout(portrait, { w: el.clientWidth || 402, h: el.clientHeight || 535 });
        const corner = { left: (at.left - home.left) / zoom + target.left, top: (at.top - home.top) / zoom + scrolled + target.top };
        void blend(portrait, scene, target, corner, { width: page.clientWidth, height: page.clientHeight }, el.clientHeight - target.top)
            .catch(() => null)
            .then(url => {
                // 沒調成就用原圖四邊化開
                if (alive) setBlended({ of: portrait.src, url: url ?? "", box: target });
                else if (url) URL.revokeObjectURL(url);
            });
        return () => { alive = false; };
    }, [place, portrait, scene]);
    useEffect(() => () => { if (blended?.url) URL.revokeObjectURL(blended.url); }, [blended]);
    const settled = !!blended && blended.of === portrait?.src;
    const cutout = settled ? blended.url : "";

    return (
        <div ref={frameRef} className="strategy-portrait" data-kind={letter ? "letter" : "photo"} aria-hidden="true">
            {letter
                ? <span className="strategy-portrait-letter">{portraitLetter(name)}</span>
                : portrait && frame && box && (
                    <div key={`${beat}|${portrait.src.slice(-48)}`} className="strategy-portrait-in">
                        {cutout && blended && <img className="strategy-portrait-cutout" src={cutout} alt="" draggable={false} style={{ left: blended.box.left, top: blended.box.top, width: blended.box.width, height: blended.box.height + blended.box.tail }} />}
                        <div className="strategy-portrait-photo" data-dark={portrait.dark || undefined} data-wait={!settled || undefined} style={{ left: box.left, top: box.top, width: box.width, height: Math.min(box.height, frame.h - box.top) }}>
                            <img src={portrait.src} alt="" draggable={false} style={{ objectPosition: box.position }} />
                        </div>
                    </div>
                )}
        </div>
    );
}
