"use client";

// components/chat/chat-plugin-slot.tsx
// 聊天外掛 UI 坑位：把一個 React 不管轄的裸 DOM 容器交給外掛渲染。
// 外掛永遠不直接觸碰宿主 React 樹 —— 只在坑位容器內自由發揮。
// 坑位註冊變化（外掛啟停）時自動重掛載；無外掛認領時不產生任何 DOM。

import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import type { ChatPluginSlotName, ChatPluginSlotProps } from "@/lib/chat-plugin-types";
import { getChatPluginRuntime } from "@/lib/chat-plugin-runtime";

type Props = {
    name: ChatPluginSlotName;
    slotProps?: ChatPluginSlotProps;
    className?: string;
    /** 只掛載該外掛在此坑位的註冊（settings.section 按外掛歸屬到各自卡片時用） */
    pluginId?: string;
};

export const ChatPluginSlot = memo(function ChatPluginSlot({ name, slotProps, className, pluginId }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const runtime = getChatPluginRuntime();

    // useSyncExternalStore 訂閱執行時的坑位版本號：訂閱瞬間自動補讀當前值，
    // 註冊發生在本元件掛載之前/之間都不會漏（window 事件方案在 iOS 上會漏）。
    const slotVersion = useSyncExternalStore(
        runtime.subscribeSlotsChanged,
        () => runtime.getSlotsVersion(),
        () => 0,
    );

    const hasPlugins = runtime.getSlotRegistrations(name, pluginId).length > 0;

    // slotProps 逐欄位參與依賴，避免呼叫方每次渲染傳新物件導致無謂重掛載
    const sessionId = slotProps?.sessionId;
    const isGroup = slotProps?.isGroup;
    const message = slotProps?.message;

    useEffect(() => {
        const el = containerRef.current;
        if (!el || !hasPlugins) return;
        const dispose = runtime.mountSlot(name, el, { sessionId, isGroup, message }, pluginId);
        return () => {
            dispose();
            el.replaceChildren();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [name, slotVersion, hasPlugins, sessionId, isGroup, message?.id, message?.content, pluginId]);

    // chat.header 坑位是 absolute 浮層，把它的實測高度寫到聊天室 wrapper 的 CSS 變數，
    // 讓訊息區 padding-top 相應增加，避免外掛條遮住首條訊息。
    useEffect(() => {
        if (name !== "chat.header") return;
        const el = containerRef.current;
        if (!el || !hasPlugins) return;
        const wrapper = el.closest(".chat-room-wrapper") as HTMLElement | null;
        if (!wrapper) return;
        const apply = () => wrapper.style.setProperty("--chat-plugin-header-height", `${el.offsetHeight}px`);
        apply();
        const ro = new ResizeObserver(apply);
        ro.observe(el);
        return () => {
            ro.disconnect();
            wrapper.style.removeProperty("--chat-plugin-header-height");
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [name, slotVersion, hasPlugins, sessionId]);

    if (!hasPlugins) return null;
    return <div ref={containerRef} className={className} data-chat-plugin-slot={name} />;
});
