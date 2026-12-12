// lib/resource-hub-flowers.ts
// 資源集市送花：下載成功自動送一朵，詳情頁也可手動送。
// 計數存在資源倉庫根目錄 _flowers.json（由上傳服務的機器人維護），
// 數量只在「我的貨攤」裡展示給作者本人。
// 去重雙保險：服務端按 IP+資源+天限 1 朵；本機也記錄當天已送過的資源。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { fetchResourceHubText } from "./resource-hub-client";
import type { ResourceHubSource } from "./resource-hub-types";

const FLOWERS_SENT_KEY = "ai_phone_resource_hub_flowers_sent_v1";
registerKvMigration(FLOWERS_SENT_KEY);

const FLOWERS_FILE = "_flowers.json";

export type FlowerCounts = Record<string, number>;

function today(): string {
    return new Date().toISOString().slice(0, 10);
}

function loadSentMap(): Record<string, string> {
    try {
        const parsed = JSON.parse(kvGet(FLOWERS_SENT_KEY) || "{}") as Record<string, string>;
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch { return {}; }
}

/** 今天是否已給該資源送過花（本機記錄） */
export function hasSentFlowerToday(path: string): boolean {
    return loadSentMap()[path] === today();
}

function recordFlowerSent(path: string): void {
    const map = loadSentMap();
    const day = today();
    // 只保留今天的記錄，表不會無限膨脹
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(map)) {
        if (value === day) next[key] = value;
    }
    next[path] = day;
    kvSet(FLOWERS_SENT_KEY, JSON.stringify(next));
}

/**
 * 送一朵花。返回 true 表示這朵真的送出去了（今天第一次）。
 * 網路失敗靜默返回 false —— 送花永遠不該打斷下載主流程。
 */
export async function sendFlower(endpoint: string, path: string): Promise<boolean> {
    if (hasSentFlowerToday(path)) return false;
    try {
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "flower", path }),
        });
        const data = await res.json().catch(() => ({})) as { ok?: boolean; already?: boolean };
        if (!res.ok || data.ok === false) return false;
        recordFlowerSent(path);
        return !data.already;
    } catch {
        return false;
    }
}

// 見過的最高花數（本機）：服務端計數只增不減，取 max 可以抹平 CDN 快取的"時光倒流"
//（GitHub API 限流時 CDN 退回按分支名拉，jsDelivr 對分支的快取可滯後數小時，
//  表現為花數忽然變少幾朵，稍後又漲回來——純顯示問題，倉庫賬本是單調遞增的）。
const FLOWERS_SEEN_KEY = "ai_phone_resource_hub_flowers_seen_v1";
registerKvMigration(FLOWERS_SEEN_KEY);

function loadSeenCounts(): FlowerCounts {
    try {
        const parsed = JSON.parse(kvGet(FLOWERS_SEEN_KEY) || "{}") as FlowerCounts;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
}

function mergeMonotonic(fetched: FlowerCounts): FlowerCounts {
    const seen = loadSeenCounts();
    const merged: FlowerCounts = { ...seen };
    for (const [path, count] of Object.entries(fetched)) {
        merged[path] = Math.max(Number(count) || 0, Number(seen[path]) || 0);
    }
    kvSet(FLOWERS_SEEN_KEY, JSON.stringify(merged));
    return merged;
}

/** 讀取全部資源的花數。優先走 raw 源（快取僅數分鐘，比 jsDelivr 的分支快取新鮮得多），
 *  失敗退回映象鏈；再疊加"本機見過的最高值"保證顯示單調。檔案不存在時返回空表。 */
export async function fetchFlowerCounts(source: ResourceHubSource): Promise<FlowerCounts> {
    let fetched: FlowerCounts | null = null;
    try {
        const res = await fetch(
            `https://raw.githubusercontent.com/${source.owner}/${source.repo}/${encodeURIComponent(source.branch)}/${FLOWERS_FILE}`,
            { cache: "no-cache" },
        );
        if (res.ok) {
            const parsed = JSON.parse(await res.text()) as FlowerCounts;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fetched = parsed;
        }
    } catch { /* raw 不可達（部分地區被牆），走映象鏈 */ }
    if (!fetched) {
        try {
            const parsed = JSON.parse(await fetchResourceHubText(source, FLOWERS_FILE)) as FlowerCounts;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fetched = parsed;
        } catch { /* 沒有人送過花或網路失敗 */ }
    }
    return mergeMonotonic(fetched || {});
}
