"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { trackSkySides } from "@/lib/home-glass-sides";
import { skyLine, useModalSky } from "./use-chat-sky";
import { useOwnInk } from "@/components/ui/own-css";
import { INFO_SPOTS, RoomStyleTags, useRoomStyles } from "./room-own-css";
import { usePhotoTone } from "./use-photo-tone";

/** 聊天資訊整頁的天空：背景固定，內容捲過去，字照位置換深淺。
 *  樣式在 styles/chat-info-art.css；放了背景圖就鋪使用者的圖（styles/chat-photo-art.css）。
 *  使用者的主題色、全域 CSS、外掛和外觀 CSS 加權蓋在上面（styles/chat-own-art.css）；聊天室自己的 CSS 本來就不管這裡。 */
export function ChatInfoSky({ photo, children }: { photo?: string | null; children: ReactNode }) {
    return photo ? <Photo url={photo}>{children}</Photo> : <Sky>{children}</Sky>;
}

const NO_ROOM_CSS: string[] = [];
function useInfoStyles(rootRef: RefObject<HTMLElement | null>) {
    const styles = useRoomStyles(NO_ROOM_CSS);
    useOwnInk(rootRef, styles.text, INFO_SPOTS);
    return <RoomStyleTags styles={styles} scope=".chat-info-root" />;
}

function Photo({ url, children }: { url: string; children: ReactNode }) {
    const rootRef = useRef<HTMLDivElement>(null);
    usePhotoTone(rootRef, url);
    const own = useInfoStyles(rootRef);
    return (
        <div ref={rootRef} data-photo="" className="chat-info-root absolute inset-0">
            {own}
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
    const own = useInfoStyles(rootRef);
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
            {own}
            <div ref={pageRef} className="chat-list-page chat-sky-inner chat-info-sky">
                <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="chat-list-sky" />
                {children}
            </div>
        </div>
    );
}
