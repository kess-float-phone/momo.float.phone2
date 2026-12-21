"use client";

import { useEffect, useState } from "react";
import { BellRing, ChevronRight, MessageSquare, Satellite, Smartphone } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ChatSoundsSection } from "@/components/chat/global-chat-info-settings";
import { OfflinePushSettingsPage } from "@/components/chat/user-profile-panel";
import { loadKeepAlive, saveKeepAlive } from "@/lib/weixin-storage";

type NotificationSettingsProps = {
    onNotice: (msg: string) => void;
    onOpenPage: (page: "weixin" | "line") => void;
};

/** 設定 → 通知：提示音、離線推送、後台保活與訊息接入集中在這一頁。 */
export function NotificationSettings({ onNotice, onOpenPage }: NotificationSettingsProps) {
    const [keepAlive, setKeepAlive] = useState(false);
    const [pushOpen, setPushOpen] = useState(false);

    useEffect(() => {
        setKeepAlive(loadKeepAlive());
    }, []);

    const handleKeepAliveChange = (next: boolean) => {
        setKeepAlive(next);
        saveKeepAlive(next);
        // use-weixin-bridge 監聽這個事件來起停保活（與微信 Bot 的啟用狀態無關）
        window.dispatchEvent(new CustomEvent("weixin-config-changed"));
        onNotice(next ? "已開啟後台保活" : "已關閉後台保活");
    };

    return (
        <div className="flex flex-col gap-4">
            <section className="flex flex-col gap-2">
                <p className="settings-menu-section-title">提示音與橫幅</p>
                <p className="menu-desc">收到新訊息、送出訊息、來電時的聲音與桌面橫幅。</p>
                <ChatSoundsSection />
            </section>

            <section className="flex flex-col gap-2">
                <p className="settings-menu-section-title">關掉 App 也能收到</p>
                <div className="menu-group">
                    <button type="button" className="menu-item w-full text-left" onClick={() => setPushOpen(true)}>
                        <Satellite size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group">
                            <span className="menu-label">離線推送與定時訊息</span>
                            <span className="menu-desc">系統推送、安靜時段、定時主動訊息</span>
                        </div>
                        <div className="menu-right"><ChevronRight size={16} /></div>
                    </button>
                    <div className="menu-item">
                        <Smartphone size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group">
                            <span className="menu-label">後台保活</span>
                            <span className="menu-desc">切到後台時盡量保持執行，主動訊息不中斷</span>
                        </div>
                        <div className="menu-right">
                            <Toggle checked={keepAlive} onChange={handleKeepAliveChange} />
                        </div>
                    </div>
                </div>
            </section>

            <section className="flex flex-col gap-2">
                <p className="settings-menu-section-title">其他通道</p>
                <p className="menu-desc">把訊息轉到其他聊天軟體收。</p>
                <div className="menu-group">
                    <button type="button" className="menu-item w-full text-left" onClick={() => onOpenPage("weixin")}>
                        <MessageSquare size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">微信接入</span><span className="menu-desc">用微信收發角色訊息</span></div>
                        <div className="menu-right"><ChevronRight size={16} /></div>
                    </button>
                    <button type="button" className="menu-item w-full text-left" onClick={() => onOpenPage("line")}>
                        <BellRing size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">LINE 接入</span><span className="menu-desc">用 LINE 收發角色訊息</span></div>
                        <div className="menu-right"><ChevronRight size={16} /></div>
                    </button>
                </div>
            </section>

            {pushOpen ? <OfflinePushSettingsPage onBack={() => setPushOpen(false)} /> : null}
        </div>
    );
}
