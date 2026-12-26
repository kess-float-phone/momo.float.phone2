"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { trackSkySides } from "@/lib/home-glass-sides";
import { skyLine, useModalSky } from "./use-chat-sky";
import { usePhotoTone } from "./use-photo-tone";

/** 聊天資訊整頁的天空：背景固定，內容捲過去，字照位置換深淺。
 *  使用者自己設了顏色或自訂 CSS 時 art 是 false，原樣輸出（樣式在 styles/chat-info-art.css）；
 *  放了背景圖就鋪使用者的圖（styles/chat-photo-art.css）。 */
export function ChatInfoSky({ art, photo, children }: { art?: boolean; photo?: string | null; children: ReactNode }) {
    if (!art) return <>{children}</>;
    return photo ? <Photo url={photo}>{children}</Photo> : <Sky>{children}</Sky>;
}

function Photo({ url, children }: { url: string; children: ReactNode }) {
    const rootRef = useRef<HTMLDivElement>(null);
    usePhotoTone(rootRef, url);
    return (
        <div ref={rootRef} data-photo="" className="chat-info-root absolute inset-0">
            <div className="chat-list-page chat-sky-inner chat-info-sky">
                <div className="chat-photo-back" aria-hidden="true" />
                {children}
            </div>
        </div>
    );
}

function Sky({ children }: { children: ReactNode }) {
    const rootRef = useRef<HTMLDivElement>(null);
    const pageRef = useRef<HTMLDivElement>(null);
    useModalSky(rootRef, true);
    useEffect(() => {
        const page = pageRef.current;
        if (!page) return;
        const tracked = new Map<HTMLElement, () => void>();
        const sync = () => {
            // 開著子頁時只看子頁，底下那頁先停
            const bodies = new Set([...page.querySelectorAll<HTMLElement>(".page-shell > .page-body")].filter(body => !body.querySelector(".chat-info-sub")));
            for (const [body, stop] of tracked) if (!bodies.has(body)) { stop(); tracked.delete(body); }
            for (const body of bodies) {
                if (tracked.has(body)) continue;
                // 捲動區都貼到頁面底，用高度反推上緣，不受開頁動畫影響
                tracked.set(body, trackSkySides(body, { horizon: () => page.clientHeight ? skyLine(page) - (page.clientHeight - body.offsetHeight) : null }));
            }
        };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(page, { childList: true, subtree: true });
        return () => {
            observer.disconnect();
            tracked.forEach(stop => stop());
        };
    }, []);
    return (
        <div ref={rootRef} className="chat-info-root absolute inset-0">
            <div ref={pageRef} className="chat-list-page chat-sky-inner chat-info-sky">
                <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="chat-list-sky" />
                {children}
            </div>
        </div>
    );
}
