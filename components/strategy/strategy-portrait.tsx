// 只從角色頭像估計構圖。顯示原圖，保留髮絲、衣料及原有的透明度。
"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { photoPosition } from "./strategy-cutout";

type Portrait = {
    src: string;
    ratio: number;
    faceX: number;
    transparent: boolean;
    darkTitle?: boolean;
    close?: boolean;
    margin?: string;
};

const cache = new Map<string, Promise<Portrait | null>>();

/** 像不像膚色（0～1），照片和動漫圖都認得到大概 */
function skin(r: number, g: number, b: number): number {
    const mag = Math.hypot(r, g, b);
    if (mag < 150 || r <= g || g < b * 0.92) return 0;
    const d = Math.hypot(r / mag - 0.68, g / mag - 0.55, b / mag - 0.48);
    return Math.max(0, 1 - d / 0.16);
}

/** 一排數字裡，寬度 size 的哪一段加起來最多；差不多時偏向 prefer（0～1） */
function bestWindow(values: number[], size: number, prefer: number): number {
    const n = values.length;
    const span = Math.max(1, Math.min(n, Math.round(size)));
    const sums = Array.from({ length: n - span + 1 }, (_, i) => values.slice(i, i + span).reduce((a, v) => a + v, 0));
    const top = Math.max(...sums);
    if (!(top > 0)) return prefer;
    const score = sums.map((s, i) => s / top - Math.abs((i + span / 2) / n - prefer) * 0.25);
    return (score.indexOf(Math.max(...score)) + span / 2) / n;
}

function inspect(image: HTMLImageElement): Pick<Portrait, "faceX" | "transparent" | "darkTitle" | "close" | "margin"> {
    const scale = 72 / Math.max(image.naturalWidth, image.naturalHeight);
    const w = Math.max(8, Math.round(image.naturalWidth * scale));
    const h = Math.max(8, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    // 僅檢查縮圖，不重繪或替換原本的 alpha。邊角少量透明像素不算立繪。
    let clear = 0;
    let light = 0;
    let samples = 0;
    let lowerFace = 0;
    const columns = new Array<number>(w).fill(0);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            if (data[i + 3] < 32) clear++;
            if (y > h * 0.78 && x > w * 0.28 && x < w * 0.72) lowerFace += skin(data[i], data[i + 1], data[i + 2]);
            if (y < h * 0.66) columns[x] += skin(data[i], data[i + 1], data[i + 2]);
            if (y >= h * 0.08 && y < h * 0.2 && x > w * 0.39 && x < w * 0.61) {
                light += data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
                samples++;
            }
        }
    }
    // 開局頁的小圖靠右。純色背景按左緣光線延伸到空白處，保留原圖所有像素。
    const base = data.slice(0, 3);
    const stops: string[] = [];
    for (let y = 0; y < h; y += 2) {
        const i = y * w * 4;
        if (base.some((v, j) => Math.abs(v - data[i + j]) > 27)) break;
        stops.push(`rgb(${data[i]} ${data[i + 1]} ${data[i + 2]}) ${(100 * y / h).toFixed(1)}%`);
    }
    return {
        margin: stops.length * 2 >= h * 0.36 ? `linear-gradient(${stops.join(",")})` : undefined,
        faceX: bestWindow(columns, Math.min(w, h) * 0.42, 0.5),
        transparent: clear > w * h * 0.025,
        darkTitle: light < samples * 130,
        close: lowerFace > w * h * 0.018 && (w >= h * 0.92 || w < h * 0.72),
    };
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
        return { src, ratio, ...inspect(image) };
    } catch {
        // 外站未開放畫布讀取時仍顯示原圖。
        return { src, ratio, faceX: 0.5, transparent: false };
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
    const kind = letter ? "letter" : portrait?.transparent ? "figure" : "photo";
    const position = portrait && frame && kind === "photo"
        ? photoPosition(portrait, frame) : undefined;

    return (
        <div ref={frameRef} className="strategy-portrait" data-kind={kind}
            data-dark-title={(kind === "photo" && portrait?.darkTitle) || undefined}
            data-close={portrait?.close || undefined}
            data-square={(portrait && portrait.ratio >= 0.92) || undefined}
            aria-hidden="true">
            {letter
                ? <span className="strategy-portrait-letter">{portraitLetter(name)}</span>
                : portrait && (
                    <div key={`${beat}|${portrait.src.slice(-48)}`} className="strategy-portrait-in"
                        style={kind === "photo" && portrait.margin ? { backgroundImage: portrait.margin } : undefined}>
                        <img src={portrait.src} alt="" draggable={false} style={{ objectPosition: position }} />
                    </div>
                )}
        </div>
    );
}
