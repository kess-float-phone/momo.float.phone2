import { useEffect, useState } from "react";

const seen = new Set<string>();

/** 聊天 App 分頁的進場樣式：這次開 App 第一次看到用 enter-first（清單依序浮現），之後切分頁用 enter-again（內容淡入）。
 *  App 本身正在打開時不加第二層。播完就拿掉 class，之後載入的項目不會跟著動。 */
export function useChatEntrance(tab: string): string {
    const [enter, setEnter] = useState(() => {
        if (typeof document === "undefined") return "";
        if (!seen.has(tab)) return "enter-first";
        return document.querySelector(".phone-shell[data-app-opening]") ? "" : "enter-again";
    });
    useEffect(() => {
        seen.add(tab);
        const timer = window.setTimeout(() => setEnter(""), 900);
        return () => window.clearTimeout(timer);
    }, [tab]);
    return enter;
}
