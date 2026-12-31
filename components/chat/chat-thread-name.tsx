"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** 聊天室標題的名字：放不下時可以左右滑，還有字沒看到的那一側淡出；放得下就不淡 */
export function ChatThreadName({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const box = ref.current;
        if (!box) return;
        const mark = () => {
            const rest = box.scrollWidth - box.clientWidth, more = rest > 1;
            box.toggleAttribute("data-more-start", more && box.scrollLeft > 1);
            box.toggleAttribute("data-more-end", more && box.scrollLeft < rest - 1);
        };
        mark();
        // 名字換了、旁邊的「正在輸入」出現、字級改了，寬度都會變
        const watch = new ResizeObserver(mark);
        watch.observe(box);
        if (box.firstElementChild) watch.observe(box.firstElementChild);
        box.addEventListener("scroll", mark, { passive: true });
        return () => { watch.disconnect(); box.removeEventListener("scroll", mark); };
    }, []);
    return <span className="chat-thread-name" ref={ref}><span className="chat-thread-name-text">{children}</span></span>;
}
