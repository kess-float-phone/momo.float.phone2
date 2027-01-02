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
    /** 現在不能用：淡一點，按了說原因 */
    dim?: boolean;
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

/** 一格的寬度（字級放大時跟著放大）；五格一排時最窄到這麼窄，再窄五個字會擠在一起 */
const CELL = 74, CELL_MIN = 66;
/** 選單左右的留白加框線 */
const PADDING = 14;

/** 一排幾格、每格多寬。九個、十個時一排五格（剛好兩排），放不下時九個一排三格（不會剩一個自己一排）、十個照平常一排四格；永遠不超出畫面。 */
export function messageMenuGrid(count: number, frameWidth: number, textScale = 1): { columns: number; cell: number } {
    const room = frameWidth - EDGE * 2 - PADDING;
    const fits = (columns: number) => Math.min(CELL * textScale, room / columns);
    const columns = (count === 9 || count === 10) && fits(5) >= CELL_MIN * textScale ? 5 : count === 9 ? 3 : Math.min(4, Math.max(1, count));
    return { columns, cell: Math.floor(fits(columns) * 10) / 10 };
}

/**
 * 長按訊息的選單：一排四格（九格、十格時一排五格），圖示在上、字在下，每格一樣大。樣式在 styles/chat-message-menu.css。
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
        const place = () => {
            const rect = bubble.getBoundingClientRect(), frame = host.getBoundingClientRect();
            const head = host.querySelector(":scope > .page-header")?.getBoundingClientRect();
            const dock = host.querySelector(":scope > .chat-input-bar")?.getBoundingClientRect();
            const grid = messageMenuGrid(items.length, frame.width, Number(getComputedStyle(menu).getPropertyValue("--app-text-scale")) || 1);
            menu.style.setProperty("--msg-menu-columns", String(grid.columns));
            menu.style.setProperty("--msg-menu-cell", `${grid.cell}px`);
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
        };
        place();
        // 選單開著時轉向或換寬度：重排，不然會超出畫面
        const watch = new ResizeObserver(place);
        watch.observe(host);
        return () => watch.disconnect();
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
                    onPointerDown={event => event.stopPropagation()}
                    onPointerUp={event => event.stopPropagation()}
                    onClick={event => event.stopPropagation()}
                >
                    {sorted.map(item => (
                        <button
                            key={item.key}
                            type="button"
                            role="menuitem"
                            aria-label={item.title ?? item.label}
                            className={`ctx-menu-btn msg-menu-item${item.danger ? " ctx-menu-btn-danger" : ""}`}
                            data-dim={item.dim ? "" : undefined}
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
