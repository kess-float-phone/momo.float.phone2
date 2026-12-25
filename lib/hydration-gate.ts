// lib/hydration-gate.ts
// 開機讀資料的把關：聊天、設定、劇情、動態、漫卷有任何一個沒讀出來，就不要往下走。
import { isChatStorageHydrated } from "./chat-storage";
import { isMomentsHydrated } from "./moments-storage";
import { isSettingsHydrated } from "./settings-db";
import { isStoryHydrated } from "./story-storage";
import { isVnHydrated } from "./vn-storage";

export const HYDRATION_FAILED_EVENT = "storage-hydration-failed";

export function unreadStores(): string[] {
    return [
        !isChatStorageHydrated() && "聊天",
        !isSettingsHydrated() && "預設與世界書",
        !isStoryHydrated() && "劇情",
        !isMomentsHydrated() && "朋友圈",
        !isVnHydrated() && "漫卷",
    ].filter((name): name is string => Boolean(name));
}

/** 有沒讀出來的就通知入口顯示重試畫面，回傳 true。 */
export function reportHydrationFailure(): boolean {
    const missing = unreadStores();
    if (missing.length === 0) return false;
    window.dispatchEvent(new CustomEvent(HYDRATION_FAILED_EVENT, { detail: missing }));
    return true;
}
