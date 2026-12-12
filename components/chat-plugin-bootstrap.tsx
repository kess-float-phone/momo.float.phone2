"use client";

// components/chat-plugin-bootstrap.tsx
// 聊天外掛執行時啟動引導：應用掛載後加載全部啟用外掛。
// 放在根佈局，保證外掛的 hook 在使用者進入聊天前就已註冊。

import { useEffect } from "react";
import { hydrateKvDb } from "@/lib/kv-db";
import { loadChatPlugins } from "@/lib/chat-plugin-storage";
import {
    getChatPluginRuntime,
    setChatPluginSafeMode,
} from "@/lib/chat-plugin-runtime";

const EMERGENCY_BLOCKED_PLUGIN_IDS = new Set([
    "image-api-floating-ball",
    "emergency-touch-repair",
]);

export function ChatPluginBootstrap() {
    useEffect(() => {
        void (async () => {
            // 先讀取 iOS 桌面 Web App 自己的本地資料庫，再啟動任何外掛。
            await hydrateKvDb();

            // 只要已確認會鎖死觸控的外掛仍處於啟用狀態，就進入安全模式。
            // 這裡只改變外掛啟動狀態，不刪除角色、聊天、圖片、API 或備份資料。
            const hasBlockedPlugin = loadChatPlugins().some(
                plugin => plugin.enabled && EMERGENCY_BLOCKED_PLUGIN_IDS.has(plugin.manifest.id),
            );
            if (hasBlockedPlugin) setChatPluginSafeMode(true);

            await getChatPluginRuntime().ensureStarted();
        })();
    }, []);

    return null;
}
