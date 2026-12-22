"use client";

// 設定 → 通知：瀏覽器後台通知（原本在聊天 App 主頁，2026-12 移到這裡；存的還是 chat app 設定的 browserNotificationsEnabled）
import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { requestNotificationPermission } from "@/lib/browser-notification";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";

function readBrowserNotificationPermissionHint(): string {
    if (typeof window === "undefined") return "目前瀏覽器許可權：未知（服務端渲染）";
    if (!("Notification" in window)) return "目前瀏覽器許可權：不支援 Notification API";
    const permission = Notification.permission;
    const secureHint = window.isSecureContext ? "" : "；目前不是 HTTPS/安全上下文";
    const originHint = `目前站點：${window.location.origin}`;
    if (permission === "granted") return `${originHint}；瀏覽器許可權：已允許（granted）${secureHint}`;
    if (permission === "denied") return `${originHint}；瀏覽器許可權：已拒絕（denied）${secureHint}`;
    return `${originHint}；瀏覽器許可權：未授權（default）${secureHint}`;
}

function isBrowserNotificationGranted(): boolean {
    return typeof window !== "undefined"
        && "Notification" in window
        && Notification.permission === "granted";
}

export function BrowserNotificationRow() {
    const [notifEnabled, setNotifEnabled] = useState(false);
    const [notifHint, setNotifHint] = useState<string | null>(null);
    const [notifChecking, setNotifChecking] = useState(false);

    useEffect(() => {
        const settings = loadChatAppSettings();
        const browserGranted = isBrowserNotificationGranted();
        setNotifEnabled(settings.browserNotificationsEnabled === true && browserGranted);
        if (settings.browserNotificationsEnabled === true && !browserGranted) {
            setNotifHint(readBrowserNotificationPermissionHint());
        }
    }, []);

    const handleNotificationToggle = async (enabled: boolean) => {
        if (notifChecking) return;

        if (!enabled) {
            setNotifEnabled(false);
            saveChatAppSettings({ ...loadChatAppSettings(), browserNotificationsEnabled: false });
            setNotifHint(`已關閉。${readBrowserNotificationPermissionHint()}`);
            return;
        }

        setNotifChecking(true);
        setNotifHint("正在檢查瀏覽器通知許可權...");
        try {
            const granted = await requestNotificationPermission();
            const permissionHint = readBrowserNotificationPermissionHint();
            const ok = granted && isBrowserNotificationGranted();
            setNotifEnabled(ok);
            saveChatAppSettings({ ...loadChatAppSettings(), browserNotificationsEnabled: ok });
            setNotifHint(permissionHint);
        } finally {
            setNotifChecking(false);
        }
    };

    return (
        <div className="menu-item">
            <Bell size={20} className="text-[var(--c-icon)]" />
            <div className="menu-label-group">
                <span className="menu-label">瀏覽器後台通知</span>
                <span className="menu-desc">{notifHint || "允許網頁在後台時彈出新訊息橫幅提醒"}</span>
            </div>
            <div className="menu-right">
                <Toggle checked={notifEnabled} disabled={notifChecking} onChange={handleNotificationToggle} />
            </div>
        </div>
    );
}
