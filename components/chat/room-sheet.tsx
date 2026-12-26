"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** 聊天室裡的彈窗外層：本身不佔版面，只給樣式認（styles/chat-sheets-art.css）。會捲的清單標 data-sheet-scroll，下緣會淡出。 */
export function RoomSheet({ children }: { children: ReactNode }) {
    return <div className="room-sheet contents">{children}</div>;
}

/** 從訊息泡泡或別的檔案打開的彈窗：人在有天空的聊天室裡就掛進聊天室，其他地方照舊掛在 body。 */
export function RoomSheetPortal({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLSpanElement>(null);
    const [target, setTarget] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => { setTarget(ref.current?.closest<HTMLElement>(".chat-room-wrapper[data-room-art]") ?? document.body); }, []);
    return <><span ref={ref} hidden />{target && createPortal(<RoomSheet>{children}</RoomSheet>, target)}</>;
}
