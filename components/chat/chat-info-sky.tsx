"use client";

import { useRef, type ReactNode, type RefObject } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { useOwnInk } from "@/components/ui/own-css";
import { INFO_SPOTS, RoomStyleTags, useRoomStyles } from "./room-own-css";
import { usePhotoTone } from "./use-photo-tone";

/** 聊天資訊整頁的天空：背景固定，內容從上面捲過去。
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
    const own = useInfoStyles(rootRef);
    return (
        <div ref={rootRef} className="chat-info-root absolute inset-0">
            {own}
            <div className="chat-list-page chat-sky-inner chat-info-sky">
                <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="chat-list-sky" />
                {children}
            </div>
        </div>
    );
}
