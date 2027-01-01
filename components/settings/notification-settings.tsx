"use client";

import { SettingRow } from "@/components/ui/setting-row";
import { useEffect, useState } from "react";
import { BellRing, ChevronRight, MessageSquare, Satellite, Smartphone } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ChatSoundsSection } from "@/components/chat/global-chat-info-settings";
import { loadKeepAlive, saveKeepAlive } from "@/lib/weixin-storage";
import { BrowserNotificationRow } from "@/components/settings/browser-notification-row";

type NotificationSettingsProps = {
    onNotice: (msg: string) => void;
    onOpenPage: (page: "weixin" | "line" | "push") => void;
};

/** 設定 → 通知：提示音、離線推送、後台保活與訊息接入集中在這一頁。 */
export function NotificationSettings({ onNotice, onOpenPage }: NotificationSettingsProps) {
    const [keepAlive, setKeepAlive] = useState(false);

    useEffect(() => {
        setKeepAlive(loadKeepAlive());
    }, []);

    const handleKeepAliveChange = (next: boolean) => {
        setKeepAlive(next);
        saveKeepAlive(next);
        // use-weixin-bridge 監聽這個事件來起停保活（與微信 Bot 的啟用狀態無關）
        window.dispatchEvent(new CustomEvent("weixin-config-changed"));
        onNotice(next ? "已開啟背景保活" : "已關閉背景保活");
    };

    return (
        <div className="flex flex-col gap-[14px]">
            <section className="settings-section">
                <p className="settings-menu-section-title">提示音與橫幅</p>
                <ChatSoundsSection />
                <div className="menu-group">
                    <BrowserNotificationRow />
                </div>
            </section>

            <section className="settings-section">
                <p className="settings-menu-section-title">關掉 App 也能收到</p>
                <div className="menu-group">
                    <SettingRow onClick={() => onOpenPage("push")} icon={<Satellite size={20} className="text-[var(--c-icon)]" />} label="離線推送與定時訊息" desc="系統推送、安靜時段、定時主動訊息" />
                    <SettingRow icon={<Smartphone size={20} className="text-[var(--c-icon)]" />} label="背景保活" desc="切到背景時盡量不中斷主動訊息" checked={keepAlive} onChange={handleKeepAliveChange} />
                </div>
            </section>

            <section className="settings-section">
                <p className="settings-menu-section-title">轉到其他聊天軟體</p>
                <div className="menu-group">
                    <SettingRow onClick={() => onOpenPage("weixin")} icon={<MessageSquare size={20} className="text-[var(--c-icon)]" />} label="微信接入" desc="用微信收發角色訊息" />
                    <SettingRow onClick={() => onOpenPage("line")} icon={<BellRing size={20} className="text-[var(--c-icon)]" />} label="LINE 接入" desc="用 LINE 收發角色訊息" />
                </div>
            </section>

        </div>
    );
}
