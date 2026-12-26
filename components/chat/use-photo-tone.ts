"use client";

import { useLayoutEffect, type RefObject } from "react";
import { BAR_SHARE, cachedPhoto, glassFor, mistFor, mistImage, readPhoto, safeGlass, visiblePixels, type PhotoInfo, type PhotoToneName } from "@/lib/photo-tone";

/** 圖還沒讀完先不露出內容（樣式看有沒有 data-photo-tone），最多等這麼久；超過就用保守值先顯示 */
const WAIT = 300;
const NAMES = ["--photo-url", "--photo-soft-url", "--photo-width", "--photo-over", "--photo-veil", "--photo-halo", "--photo-rgb", "--photo-top-veil", "--photo-bottom-veil", "--photo-bottom-more", "--photo-bar", "--photo-bar-url", "--photo-spot", "--photo-mist", "--photo-mist-mean", "--photo-mist-size"];

/** 背景用使用者自己的圖時，把玻璃的種類和厚度寫在外層：data-photo-tone 和 --photo-*（樣式在 styles/chat-photo-art.css）。
 *  聊天室、聊天資訊、通話、一起看都能用。只在換圖、換深淺色、畫面尺寸改變時算。
 *  @param url 圖的網址；null 就是沒有放圖
 *  @param frame 鋪圖的那一塊（選擇器，在外層裡）；沒給就是外層自己
 *  @param mount 外層節點重建時會變的值 */
export function usePhotoTone(rootRef: RefObject<HTMLElement | null>, url: string | null, frame?: string, mount?: unknown) {
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root || !url) return;
        const page = document.documentElement;
        const box = (frame ? root.querySelector<HTMLElement>(frame) : null) ?? root;
        let info: PhotoInfo | null | undefined = cachedPhoto(url);
        let done = "";
        let stopped = false;
        const was: { day?: PhotoToneName; night?: PhotoToneName } = {};

        const apply = () => {
            const { clientWidth: width, clientHeight: height } = box;
            if (info === undefined || !width || !height) return;
            const night = page.dataset.floatTheme === "dark";
            const key = `${width}/${height}/${night}/${info?.href.length ?? 0}`;
            if (key === done) return;
            done = key;
            const pixels = info?.sample ? visiblePixels(info.sample, width / height) : null;
            const glass = pixels ? glassFor(pixels, night, was[night ? "night" : "day"]) : safeGlass(night);
            if (pixels) was[night ? "night" : "day"] = glass.tone;
            // 很花的圖：泡泡裡鋪柔焦的同一張圖
            const mist = pixels ? mistFor(pixels, glass) : null;
            const mistUrl = mist && mistImage(mist);
            root.toggleAttribute("data-photo-mist", !!mistUrl);
            if (mist && mistUrl) {
                root.style.setProperty("--photo-mist", `url("${mistUrl}")`);
                root.style.setProperty("--photo-mist-mean", `rgb(${mist.mean.join(" ")})`);
                root.style.setProperty("--photo-mist-size", `${width}px ${height}px`);
            } else for (const name of NAMES.slice(-3)) root.style.removeProperty(name);
            root.dataset.photoTone = glass.tone;
            root.style.setProperty("--photo-veil", String(glass.veil));
            root.style.setProperty("--photo-halo", String(glass.halo));
            if (glass.color) root.style.setProperty("--photo-rgb", glass.color.join(" "));
            else root.style.removeProperty("--photo-rgb");
            // 只有一小塊亮的暗圖：標題列、輸入列照自己後面那一段算，夠暗就直接看到原圖
            if (glass.bars) {
                root.style.setProperty("--photo-spot", "1");
                root.style.setProperty("--photo-top-veil", String(glass.bars.top));
                root.style.setProperty("--photo-bottom-veil", String(glass.bars.bottom));
                root.style.setProperty("--photo-bottom-more", String(glass.bars.more));
                root.style.setProperty("--photo-bar", `${Math.round(height * BAR_SHARE)}px`);
                if (info && Math.max(glass.bars.top, glass.bars.bottom) < glass.veil) root.style.setProperty("--photo-bar-url", `url("${info.href}")`);
                else root.style.removeProperty("--photo-bar-url");
            } else for (const name of NAMES.filter((name) => /-(top|bottom|bar|spot)\b/.test(name))) root.style.removeProperty(name);
            root.toggleAttribute("data-photo-lift", glass.lift);
            root.toggleAttribute("data-photo-halo", glass.halo > 0);
            if (info) {
                // 標題列、輸入列再鋪一次同一張圖、同一個位置，訊息捲到後面才不會透出來
                const drawn = Math.max(width, height * info.ratio);
                root.style.setProperty("--photo-url", `url("${info.href}")`);
                root.style.setProperty("--photo-soft-url", `url("${info.soft}")`);
                root.style.setProperty("--photo-width", `${drawn}px`);
                root.style.setProperty("--photo-over", `${(drawn / info.ratio - height) / 2}px`);
            }
        };

        let timer = 0;
        if (info === undefined) {
            const settle = (value: PhotoInfo | null) => { if (!stopped) { window.clearTimeout(timer); info = value; done = ""; apply(); } };
            timer = window.setTimeout(() => { info = null; apply(); }, WAIT);
            void readPhoto(url).then(settle);
        } else apply();

        const resized = new ResizeObserver(apply);
        resized.observe(box);
        const themed = new MutationObserver(apply);
        themed.observe(page, { attributes: true, attributeFilter: ["data-float-theme"] });
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            resized.disconnect();
            themed.disconnect();
            delete root.dataset.photoTone;
            delete root.dataset.photoHalo;
            delete root.dataset.photoLift;
            delete root.dataset.photoMist;
            for (const name of NAMES) root.style.removeProperty(name);
        };
    }, [rootRef, url, frame, mount]);
}
