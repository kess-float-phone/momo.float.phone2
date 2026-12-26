"use client";

import { useLayoutEffect, useMemo, useState, type CSSProperties, type RefObject } from "react";
import { cachedPhoto, glassFor, luminance, PHOTO_GLASS, readPhoto, veilFor, visiblePixels, type PhotoInfo, type PhotoToneName } from "@/lib/photo-tone";
import { useNight } from "./reading-night";

type Rgb = [number, number, number];
/** 玻璃最厚到這裡，再不夠就靠字後面的暈 */
const THICKEST = 0.68;
/** 白字和黑字一樣好讀的亮度，圖比它暗就用淺字 */
const EVEN = 0.18;

/** 內頁整頁都是字，玻璃會蓋到整張圖，所以跟著圖走：暗的圖用同色的暗玻璃配淺字，亮的圖用白玻璃配深字，
 *  圖的顏色才不會被洗掉。深色模式照 glassFor，中間亮度還是暗玻璃。 */
function glassOf(pixels: ReturnType<typeof visiblePixels>, night: boolean): { tone: PhotoToneName; paint: Rgb; veil: number; mean: number[] | null } {
    const safe = night ? "dark" : "light";
    if (!pixels.length) return { tone: safe, paint: [...PHOTO_GLASS[safe].glass], veil: THICKEST, mean: null };
    const middle = pixels.map(pixel => luminance(...pixel)).sort((a, b) => a - b)[pixels.length >> 1];
    const tone = night ? glassFor(pixels, true).tone : middle < EVEN ? "dark" : "light";
    const mean = [0, 1, 2].map(i => pixels.reduce((sum, pixel) => sum + pixel[i], 0) / pixels.length);
    const paint = (tone === "light" ? [...PHOTO_GLASS.light.glass] : mean.map(value => Math.round(value * 34 / Math.max(34, ...mean)))) as Rgb;
    const needs = pixels.map(pixel => veilFor(pixel, tone, undefined, paint)).sort((a, b) => a - b);
    const veil = Math.min(THICKEST, Math.max(0.2, needs[Math.floor(needs.length * 0.98)] + 0.03));
    return { tone, paint, veil: Math.round(veil * 100) / 100, mean };
}

/** 背景用自己的圖時：字用深的還是淺的，字後面那層玻璃多厚。圖照原樣，玻璃只厚到字剛好讀得到。
 *  換圖、換深淺色、換螢幕大小才重算，捲動和翻頁不會碰。沒放圖是 null。 */
export function useReadingPhoto(url: string | null, rootRef: RefObject<HTMLElement | null>, ready: boolean) {
    const night = useNight();
    const [read, setRead] = useState<{ url: string; info: PhotoInfo | null } | null>(null);
    const [ratio, setRatio] = useState(0);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!url || !root) return;
        let gone = false;
        const measure = () => { if (root.clientHeight) setRatio(root.clientWidth / root.clientHeight); };
        measure();
        const resized = new ResizeObserver(measure);
        resized.observe(root);
        const known = cachedPhoto(url);
        if (known) setRead({ url, info: known });
        else void readPhoto(url).then(info => { if (!gone) setRead({ url, info }); });
        return () => { gone = true; resized.disconnect(); };
    }, [url, rootRef, ready]);

    return useMemo(() => {
        if (!url) return null;
        const sample = read?.url === url ? read.info?.sample : null;
        const { tone, paint, veil, mean } = glassOf(sample && ratio ? visiblePixels(sample, ratio) : [], night);
        const glass = `rgb(${paint.join(" ")} / ${veil})`;
        return {
            tone,
            /** 整張圖（和加了玻璃後）的平均顏色：翻開書時紙頁先轉成它，再淡入照片，不會白一下 */
            mean: `rgb(${(mean ?? paint).map(Math.round).join(" ")})`,
            pageMean: `rgb(${(mean ?? paint).map((value, i) => Math.round(value + (paint[i] - value) * veil)).join(" ")})`,
            /** 玻璃跟圖疊成同一張背景，翻頁和載入中也會一致；--glass-halo 是字後面的暈 */
            page: { "--glass-halo": `rgb(${paint.join(" ")} / .7)`, "--reading-bg-image": `linear-gradient(${glass}, ${glass}), url("${url}")` } as CSSProperties,
        };
    }, [url, read, ratio, night]);
}
