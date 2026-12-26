"use client";

import { useLayoutEffect, type RefObject } from "react";
import { cachedPhoto, MAX_VEIL, nightGlass, PHOTO_GLASS, readPhoto, safeGlass, veilFor, visiblePixels, type PhotoInfo } from "@/lib/photo-tone";

/** 標題列往下再看這麼多：捲過 160 就換回天空（moments-feed.tsx 的 headerScrolled），在那之前經過標題後面的都算 */
const REACH = 160;

/** 封面要照原樣：深字、淺字哪一種整體墊得比較薄就用哪一種（glassFor 看最不利的一格，暗照片上有一塊雪就會整片墊白）。
 *  厚度照顧到 95% 的格子，剩下的靠字的光暈；本來就讀得到就是 0 */
function thinnest(pixels: ReturnType<typeof visiblePixels>) {
    const [light, dark] = (["light", "dark"] as const).map(tone => {
        const color = tone === "light" ? PHOTO_GLASS.light.glass : nightGlass(pixels);
        const need = pixels.map(pixel => veilFor(pixel, tone, undefined, color)).sort((a, b) => a - b);
        return { tone, color, total: need.reduce((sum, value) => sum + value, 0), veil: Math.round(Math.min(MAX_VEIL, need[Math.floor(need.length * 0.95)]) * 100) / 100 };
    });
    return light.total <= dark.total ? light : dark;
}

/** 朋友圈換過封面：看標題列後面那一段照片的亮暗，字用深的還是淺的、要不要墊一點玻璃寫在這一頁上
 *  （data-cover-tone、--cover-*，樣式在 styles/moments-art.css）。判斷用 lib/photo-tone.ts。
 *  只在換封面、畫面尺寸改變時算，捲動不會碰。 */
export function useCoverTone(bodyRef: RefObject<HTMLElement | null>, url: string | null) {
    useLayoutEffect(() => {
        const page = bodyRef.current?.closest<HTMLElement>(".moments-art");
        const box = page?.querySelector<HTMLElement>(".feed-cover-bg");
        const header = page?.querySelector<HTMLElement>(".page-header");
        if (!page || !box || !header || !url) return;
        let info: PhotoInfo | null | undefined = cachedPhoto(url);
        let stopped = false;

        const apply = () => {
            const { clientWidth: width, clientHeight: height } = box;
            if (info === undefined || !width || !height) return;
            const pixels = info?.sample ? visiblePixels(info.sample, width / height) : [];
            const strip = pixels.slice(0, Math.ceil(pixels.length * Math.min(1, (header.offsetHeight + REACH) / height)));
            const { tone, veil, color } = strip.length ? thinnest(strip) : { ...safeGlass(document.documentElement.dataset.floatTheme === "dark"), color: null };
            page.dataset.coverTone = tone;
            page.style.setProperty("--cover-glass", (color ?? PHOTO_GLASS[tone].glass).join(" "));
            page.style.setProperty("--cover-veil", String(veil));
        };

        if (info === undefined) void readPhoto(url).then(value => { if (!stopped) { info = value; apply(); } });
        else apply();
        const resized = new ResizeObserver(apply);
        resized.observe(box);
        return () => {
            stopped = true;
            resized.disconnect();
            delete page.dataset.coverTone;
            page.style.removeProperty("--cover-glass");
            page.style.removeProperty("--cover-veil");
        };
    }, [bodyRef, url]);
}
