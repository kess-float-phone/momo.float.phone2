import { useLayoutEffect, useState, type RefObject } from "react";

const seen = new Set<string>();

/** 聊天 App 分頁的進場樣式：這次開 App 第一次看到用 enter-first（清單依序浮現），之後切分頁用 enter-again（內容淡入）。
 *  App 本身正在打開時不加第二層；收在後台的迷你聊天看不到，不算。播完就拿掉 class，之後載入的項目不會跟著動。 */
export function useChatEntrance(tab: string, ref: RefObject<HTMLElement | null>): string {
    const [enter, setEnter] = useState("");
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el?.checkVisibility?.({ visibilityProperty: true, opacityProperty: true })) return;
        if (!seen.has(tab)) setEnter("enter-first");
        else if (!el.closest("[data-app-opening]")) setEnter("enter-again");
        const mark = window.setTimeout(() => seen.add(tab), 50);
        const done = window.setTimeout(() => setEnter(""), 900);
        return () => { window.clearTimeout(mark); window.clearTimeout(done); };
    }, [tab, ref]);
    return enter;
}
