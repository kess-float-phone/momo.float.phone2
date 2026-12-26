"use client";

import { useEffect, type RefObject } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { SKY_LINE_BELOW, trackSkySides } from "@/lib/home-glass-sides";

/** 天空底圖 1290×2795、置中鋪滿；地平線在圖高 41.6% 的地方 */
function skyLine({ clientWidth: width, clientHeight: height }: HTMLElement): number {
    return height / 2 - Math.max(height, width * 2795 / 1290) * 0.084 + SKY_LINE_BELOW;
}

/** 聊天室那片天空，固定不動；鍵盤打開、通話畫面變矮時也不跟著縮 */
export function CallSky() {
    return <div className="call-sky" aria-hidden="true">
        <ArtBackdrop src="/art/chat/sky-room.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#6f7fa6" />
    </div>;
}

/** 使用者自己的背景圖：原圖鋪滿、不壓暗，跟天空一樣不跟著鍵盤縮。玻璃的深淺厚薄由 use-photo-tone.ts 看圖決定；
 *  一起看不給 url，直接用聊天室已經讀好的那張 */
export function CallPhoto({ url }: { url?: string }) {
    return <div className="call-photo" aria-hidden="true" style={{ backgroundImage: `var(--photo-url, ${url ? `url("${url}")` : "none"})` }} />;
}
/** 給 usePhotoTone：鋪圖的那一塊 */
export const CALL_PHOTO = ":scope > .call-photo";

/** 哪些字要照位置換深淺：外層（觀察的範圍）→ 裡面的一列 */
const SUBTITLES = ".voicecall-subtitle-mask, .gcall-subtitle-overlay, .call-subtitles-log";
const PARTS: [string, string][] = [
    [".gcall-body", ".gcall-topbar-title, .gcall-topbar-sub, .call-name, .call-initial, .call-hint, .gcall-tile-name, .gcall-tile-avatar"],
    [".gcall-topbar-video", ".gcall-topbar-title, .gcall-topbar-sub"],
    [SUBTITLES, ".call-subtitle, .gcall-subtitle-bubble"],
    [".call-initial-area", ".call-initial"],
    [".watch-overlay", ".watch-header > *, .watch-status > *, .watch-caption-line, .watch-overlay > .watch-hint, .watch-chat > :is(.watch-hint, .watch-error)"],
    [".watch-start", ".watch-lead, .watch-input, .watch-btn, .watch-error, .watch-card, .watch-history-label"],
    [".watch-log", ".watch-msg, .watch-log-empty"],
    [".modal-overlay", ".modal-title, .modal-body p, .modal-footer button"],
];

/** 字在天空上用深色、到雲海換白字，字幕區變矮時停在最新一句。畫面裡沒有天空（自己的背景、角色圖片）就不標 */
export function useCallSides(rootRef: RefObject<HTMLElement | null>, enabled = true) {
    useEffect(() => {
        const root = rootRef.current;
        if (!root || !enabled) return;
        const tracked = new Map<HTMLElement, () => void>();
        const seen = new WeakSet<Element>();
        // 鍵盤打開、換成打字時字幕區會變矮，最新一句要留在看得到的地方
        const resized = new ResizeObserver(entries => { for (const { target } of entries) target.scrollTop = target.scrollHeight; });
        const sync = () => {
            for (const area of root.querySelectorAll(`${SUBTITLES}, .watch-log`)) if (!seen.has(area)) { seen.add(area); resized.observe(area); }
            const sky = root.querySelector<HTMLElement>(":scope > .call-sky");
            const found = new Map<HTMLElement, string>();
            if (sky) for (const [area, rows] of PARTS) {
                if (root.matches(area)) found.set(root, rows);
                for (const part of root.querySelectorAll<HTMLElement>(area)) found.set(part, rows);
            }
            for (const [part, stop] of tracked) if (!found.has(part)) { stop(); tracked.delete(part); }
            for (const [part, rows] of found) {
                if (tracked.has(part)) continue;
                tracked.set(part, trackSkySides(part, {
                    horizon: () => sky?.clientHeight ? sky.getBoundingClientRect().top - part.getBoundingClientRect().top + skyLine(sky) : null,
                    rows: area => area.querySelectorAll(rows),
                    near: 44,
                }));
            }
        };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(root, { childList: true, subtree: true });
        return () => {
            observer.disconnect();
            resized.disconnect();
            tracked.forEach(stop => stop());
        };
    }, [rootRef, enabled]);
}
