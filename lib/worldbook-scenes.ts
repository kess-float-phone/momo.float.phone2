// lib/worldbook-scenes.ts
// 世界書條目的使用場合：每條可限定只在私聊、主動找你、群聊、線下、其他 App、記憶與整理裡用。
// 沒設定的條目照舊：除了「記憶與整理」以外都用（記憶整理以前不看世界書，要自己勾才會帶）。
// 場合不符的條目在掃描關鍵字之前就拿掉。

import type { WorldBookEntry, WorldBookScene } from "./settings-types";

export const WORLD_BOOK_SCENES: Array<{ id: WorldBookScene; label: string }> = [
    { id: "private", label: "私聊" },
    { id: "proactive", label: "主動找你" },
    { id: "group", label: "群聊" },
    { id: "offline", label: "線下" },
    { id: "other_apps", label: "其他 App" },
    { id: "memory", label: "記憶與整理" },
];

export const DEFAULT_WORLD_BOOK_SCENES: WorldBookScene[] = ["private", "proactive", "group", "offline", "other_apps"];

const PROACTIVE_TAGS = new Set(["followup", "idle_wake", "timed_wake", "user_timed_wake", "period_care"]);

export function sanitizeWorldBookScenes(value: unknown): WorldBookScene[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const scenes = WORLD_BOOK_SCENES.map(scene => scene.id).filter(id => value.includes(id));
    return scenes.length > 0 ? scenes : undefined;
}

export function entryScenes(entry: Pick<WorldBookEntry, "scenes">): WorldBookScene[] {
    return Array.isArray(entry.scenes) && entry.scenes.length > 0 ? entry.scenes : DEFAULT_WORLD_BOOK_SCENES;
}

/** 從提示詞的 App 標籤判斷這次是哪個場合（群聊線下算兩個）。 */
export function scenesForTags(tags: string[]): WorldBookScene[] {
    const has = (tag: string) => tags.includes(tag);
    if (has("group_chat")) return has("offline") ? ["group", "offline"] : ["group"];
    if (tags[0] === "chat") {
        if (has("offline")) return ["offline"];
        if (tags.some(tag => PROACTIVE_TAGS.has(tag))) return ["proactive"];
        return ["private"];
    }
    return ["other_apps"];
}

export function entryInScenes(entry: Pick<WorldBookEntry, "scenes">, scenes: WorldBookScene[]): boolean {
    const allowed = entryScenes(entry);
    return scenes.some(scene => allowed.includes(scene));
}

// 其他 App 的觸發文字是「角色最近 10 筆紀錄」接起來的；記下每筆，條目有掃描深度時才能只看最近幾筆。
const activationItems = new Map<string, string[]>();
export function rememberActivationItems(context: string, items: string[]): void {
    if (!context) return;
    activationItems.delete(context);
    activationItems.set(context, items);
    while (activationItems.size > 8) activationItems.delete(activationItems.keys().next().value as string);
}
export function activationItemsFor(context: string): string[] | undefined {
    return activationItems.get(context);
}
