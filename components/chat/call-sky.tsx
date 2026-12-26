"use client";

import { useEffect, useMemo, type RefObject } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { chatRoomArtAllowed } from "@/lib/chat-room-art";
import { loadChatAppSettings, resolveChatBackgroundImage, type ChatSession } from "@/lib/chat-storage";
import { trackSkySides } from "@/lib/home-glass-sides";
import { skyLine } from "./use-chat-sky";

/** 跟聊天室同一個條件：使用者自己設了聊天背景、顏色或自訂 CSS 時，通話也照舊樣子（樣式在 styles/chat-call-art.css） */
export function useCallArt(session: ChatSession): boolean {
    return useMemo(
        () => !resolveChatBackgroundImage(session) && chatRoomArtAllowed(`${loadChatAppSettings().globalChatCustomCSS || ""}\n${session.customCSS || ""}`),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [session.id, session.backgroundImage, session.customCSS],
    );
}

/** 聊天室那片天空，固定不動；鍵盤打開、通話畫面變矮時也不跟著縮 */
export function CallSky() {
    return <div className="call-sky" aria-hidden="true">
        <ArtBackdrop src="/art/chat/sky-room.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#6f7fa6" />
    </div>;
}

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
export function useCallSides(rootRef: RefObject<HTMLElement | null>, enabled: boolean) {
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
