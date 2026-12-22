// lib/worldbook-groups.ts
// 世界書的外層分組與整書／整組開關。三層開關各自獨立保存：
//   整組（WorldBookGroup.enabled）→ 整本（WorldBookConfig.enabled）→ 單條（WorldBookEntry.disable）。
// 沒分組、沒設過開關的舊世界書照舊全部生效；分組被刪掉後書自動回到「未分組」，不刪任何書。
// 注入提示詞前用 filterActiveWorldBooks 過濾，單條開關照舊由各組裝處的 entry.disable 處理。

import { kvGet, kvSet } from "./kv-db";
import type { WorldBookConfig } from "./settings-types";

export type WorldBookGroup = {
    id: string;
    name: string;
    /** 整組開關；false＝組內所有書都不注入。 */
    enabled: boolean;
    createdAt: number;
};

export const WORLD_BOOK_GROUPS_KEY = "ai_phone_worldbook_groups_v1";
export const WORLD_BOOK_GROUPS_CHANGED_EVENT = "worldbook-groups-changed";

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function sanitizeWorldBookGroups(raw: unknown): WorldBookGroup[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: WorldBookGroup[] = [];
    for (const item of raw) {
        if (!isRec(item) || typeof item.id !== "string" || !item.id || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push({
            id: item.id,
            name: typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 40) : "未命名分組",
            enabled: item.enabled !== false,
            createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
        });
    }
    return out;
}

// 依原始字串快取，熱路徑每次回覆只做一次字串比對。
let cacheRaw: string | null | undefined;
let cacheGroups: WorldBookGroup[] = [];

export function loadWorldBookGroups(): WorldBookGroup[] {
    const raw = kvGet(WORLD_BOOK_GROUPS_KEY);
    if (raw !== cacheRaw) {
        cacheRaw = raw;
        try { cacheGroups = raw ? sanitizeWorldBookGroups(JSON.parse(raw)) : []; }
        catch { cacheGroups = []; }
    }
    return cacheGroups;
}

export function saveWorldBookGroups(groups: WorldBookGroup[]): void {
    const clean = sanitizeWorldBookGroups(groups);
    kvSet(WORLD_BOOK_GROUPS_KEY, JSON.stringify(clean));
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent(WORLD_BOOK_GROUPS_CHANGED_EVENT));
    }
}

export function createWorldBookGroup(name: string): WorldBookGroup {
    return {
        id: `wbg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim().slice(0, 40) || "未命名分組",
        enabled: true,
        createdAt: Date.now(),
    };
}

/** 書所屬的分組；分組不存在（被刪、匯入自別台）就當未分組。 */
export function groupOfBook(book: Pick<WorldBookConfig, "groupId">, groups: WorldBookGroup[]): WorldBookGroup | undefined {
    return book.groupId ? groups.find(group => group.id === book.groupId) : undefined;
}

export function isWorldBookActive(book: Pick<WorldBookConfig, "enabled" | "groupId">, groups: WorldBookGroup[]): boolean {
    if (book.enabled === false) return false;
    const group = groupOfBook(book, groups);
    return !group || group.enabled !== false;
}

/** 拿掉整本關閉或所在分組關閉的書。全部都開著時回傳原陣列，不多配置。 */
export function filterActiveWorldBooks<T extends Pick<WorldBookConfig, "enabled" | "groupId">>(
    books: T[],
    groups: WorldBookGroup[] = loadWorldBookGroups(),
): T[] {
    if (!books || books.length === 0) return books;
    const anyOff = books.some(book => !isWorldBookActive(book, groups));
    return anyOff ? books.filter(book => isWorldBookActive(book, groups)) : books;
}
