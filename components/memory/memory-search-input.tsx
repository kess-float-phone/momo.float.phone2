"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

/** 停手多久才真的去篩記憶 */
export const MEMORY_SEARCH_DEBOUNCE_MS = 150;

/**
 * 記憶搜尋框：打字只更新這個小元件，停手一下才把字交給記憶頁去篩（記憶多時整頁重畫很重，邊打邊篩會卡）。
 * 清除鍵立刻生效；交出去的重畫用 startTransition，結果很多時接著打字也不會卡。
 */
export function MemorySearchInput({ value, onCommit }: { value: string; onCommit: (next: string) => void }) {
    const [text, setText] = useState(value);
    const committed = useRef(value);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // 外面改了（不是這裡交出去的字）才跟著換
    useEffect(() => {
        if (value === committed.current) return;
        // 還沒送出的舊字不要了，免得晚一步又蓋回來
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        committed.current = value;
        setText(value);
    }, [value]);

    useEffect(() => () => {
        if (timer.current) clearTimeout(timer.current);
    }, []);

    const commit = (next: string) => {
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        if (next === committed.current) return;
        committed.current = next;
        // 重畫結果放低優先：結果很多時，接著打字也不會被擋住
        startTransition(() => onCommit(next));
    };

    return (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 12px", borderRadius: 14, background: "rgba(127,127,127,0.12)" }}>
            <Search size={15} strokeWidth={1.8} />
            <input
                value={text}
                onChange={event => {
                    const next = event.target.value;
                    setText(next);
                    if (timer.current) clearTimeout(timer.current);
                    timer.current = setTimeout(() => commit(next), MEMORY_SEARCH_DEBOUNCE_MS);
                }}
                placeholder="搜尋長期＋核心記憶，例如：青蘋果"
                style={{ flex: 1, minWidth: 0, minHeight: 44, border: "none", outline: "none", background: "transparent", fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "inherit" }}
            />
            {text && (
                <button aria-label="清除搜尋" onClick={() => { setText(""); commit(""); }} style={{ border: "none", background: "transparent", color: "inherit", display: "flex", alignItems: "center", justifyContent: "center", minWidth: 44, minHeight: 44, margin: "0 -12px 0 -8px", padding: 0 }}>
                    <X size={16} />
                </button>
            )}
        </div>
    );
}
