"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type MessageMenuItem = {
    key: string;
    label: string;
    /** 念給螢幕閱讀器的完整名稱；畫面上的字比較短時才需要 */
    title?: string;
    icon: ReactNode;
    count?: number;
    /** 刪除類：一律排在最後 */
    danger?: boolean;
    onSelect: () => void;
};

const GAP = 10;
const EDGE = 12;

/** 選單放在泡泡上面還是下面：放得下就放上面，不然放下面；兩邊都放不下時放空間多的那邊，貼著邊，盡量少擋。 */
export function placeMessageMenu(bubble: { top: number; bottom: number }, menuHeight: number, area: { top: number; bottom: number }): { top: number; side: "above" | "below" } {
    const above = bubble.top - GAP - menuHeight;
    if (above >= area.top) return { top: above, side: "above" };
    const below = bubble.bottom + GAP;
    if (below + menuHeight <= area.bottom) return { top: below, side: "below" };
    const roomAbove = bubble.top - area.top, roomBelow = area.bottom - bubble.bottom;
    return roomAbove > roomBelow
        ? { top: area.top, side: "above" }
        : { top: Math.max(area.top, area.bottom - menuHeight), side: "below" };
}

/**
 * 長按訊息的選單：一排四格，圖示在上、字在下，每格一樣大。樣式在 styles/chat-message-menu.css。
 * 放在被按的泡泡裡面渲染（用來量泡泡的位置），實際掛到聊天室最外層。
 */
export function MessageMenu({ items }: { items: MessageMenuItem[] }) {
    const markRef = useRef<HTMLSpanElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [host, setHost] = useState<HTMLElement | null>(null);
    const sorted = [...items.filter(item => !item.danger), ...items.filter(item => item.danger)];

    useLayoutEffect(() => { setHost(markRef.current?.closest<HTMLElement>(".chat-room-wrapper") ?? document.body); }, []);
    useLayoutEffect(() => {
        const menu = menuRef.current, bubble = markRef.current?.parentElement;
        if (!host || !menu || !bubble) return;
        const rect = bubble.getBoundingClientRect(), frame = host.getBoundingClientRect();
        const head = host.querySelector(":scope > .page-header")?.getBoundingClientRect();
        const dock = host.querySelector(":scope > .chat-input-bar")?.getBoundingClientRect();
        const width = menu.offsetWidth;
        // 群聊的名字在泡泡上面，也不要蓋到
        const name = bubble.parentElement?.querySelector(":scope > .chat-group-sender-name")?.getBoundingClientRect();
        const { top, side } = placeMessageMenu({ top: name?.height ? Math.min(name.top, rect.top) : rect.top, bottom: rect.bottom }, menu.offsetHeight, {
            top: (head?.height ? head.bottom : frame.top) + 6,
            bottom: (dock?.height ? dock.top : frame.bottom) - 6,
        });
        // 靠自己那側的泡泡邊對齊，不超出畫面
        const wanted = rect.left + rect.width / 2 > frame.left + frame.width / 2 ? rect.right - width : rect.left;
        menu.style.top = `${top}px`;
        menu.style.right = "auto";
        menu.style.left = `${Math.max(frame.left + EDGE, Math.min(wanted, frame.right - EDGE - width))}px`;
        menu.dataset.side = side;
        menu.dataset.ready = "";
    }, [host, items.length]);

    return (
        <>
            <span ref={markRef} hidden />
            {host && createPortal(
                <div
                    ref={menuRef}
                    role="menu"
                    aria-label="訊息選單"
                    className="ctx-menu msg-menu"
                    style={{ ["--msg-menu-columns" as string]: Math.min(4, Math.max(1, sorted.length)) }}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => event.stopPropagation()}
                >
                    {sorted.map(item => (
                        <button
                            key={item.key}
                            type="button"
                            role="menuitem"
                            aria-label={item.title ?? item.label}
                            className={`ctx-menu-btn msg-menu-item${item.danger ? " ctx-menu-btn-danger" : ""}`}
                            onClick={event => { event.stopPropagation(); item.onSelect(); }}
                        >
                            <span className="msg-menu-icon" aria-hidden="true">{item.icon}{item.count ? <i>{item.count}</i> : null}</span>
                            <span className="msg-menu-label">{item.label}</span>
                        </button>
                    ))}
                </div>,
                host,
            )}
        </>
    );
}
