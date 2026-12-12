"use client";

// 微信雲同步 toast：weixin-cloud-sync 廣播的同步事件在這裡視覺化。
// 現在只有失敗會廣播（進度/成功提示按使用者反饋撤掉了），同 id 的後續事件
// 原地替換、text 為 null 時無聲撤下。掛在桌面殼根部，停在哪個 App 都看得見。
// 掛在頂部（狀態列下方）：常駐條放底部會擋住聊天輸入欄。

import { useEffect, useRef, useState } from "react";
import { WEIXIN_SYNC_TOAST_EVENT } from "@/lib/weixin-cloud-sync";

type ToastEntry = { id: string; text: string; sticky: boolean };

export function WeixinSyncToast() {
    const [entries, setEntries] = useState<ToastEntry[]>([]);
    const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

    useEffect(() => {
        const timersMap = timers.current;
        const clearTimer = (id: string) => {
            const timer = timersMap.get(id);
            if (timer) clearTimeout(timer);
            timersMap.delete(id);
        };
        const remove = (id: string) => {
            clearTimer(id);
            setEntries(prev => prev.filter(entry => entry.id !== id));
        };
        const onToast = (event: Event) => {
            const detail = (event as CustomEvent).detail as
                { id?: string; text?: string | null; sticky?: boolean; duration?: number } | undefined;
            if (!detail?.id) return;
            const id = detail.id;
            if (detail.text === null || detail.text === undefined || !detail.text) {
                remove(id);
                return;
            }
            const entry: ToastEntry = { id, text: detail.text, sticky: detail.sticky === true };
            setEntries(prev => {
                const rest = prev.filter(item => item.id !== id);
                return [...rest, entry];
            });
            clearTimer(id);
            // sticky 常駐到被同 id 的後續事件替換/撤下；結果條到點自動消隱
            if (!entry.sticky) {
                timersMap.set(id, setTimeout(() => remove(id), Math.max(1200, Number(detail.duration) || 2200)));
            }
        };
        window.addEventListener(WEIXIN_SYNC_TOAST_EVENT, onToast);
        return () => {
            window.removeEventListener(WEIXIN_SYNC_TOAST_EVENT, onToast);
            for (const timer of timersMap.values()) clearTimeout(timer);
            timersMap.clear();
        };
    }, []);

    if (entries.length === 0) return null;
    return (
        <div
            style={{
                position: "fixed",
                left: "50%",
                top: "calc(env(safe-area-inset-top, 0px) + 44px)",
                transform: "translateX(-50%)",
                zIndex: 3000,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                pointerEvents: "none",
            }}
        >
            {entries.map(entry => (
                // wp-toast 本身是 sticky（為 App 內佈局設計），此處在固定容器裡改回常規流
                <div className="wp-toast" style={{ position: "static" }} key={entry.id}>
                    {entry.text}
                </div>
            ))}
        </div>
    );
}
