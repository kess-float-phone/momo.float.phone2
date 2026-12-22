// 棲所重新生成的純邏輯：先產生、成功後才替換；物品重新整理按 ID（對不上再按名稱）套回原佈局。
import type { DwellingFurnitureItem, DwellingLayout } from "./dwelling-storage";

export type DwellingGenerateResult = { layout: DwellingLayout | null; error?: string };

/**
 * 整間重新生成：先呼叫模型，成功才把舊資料換掉。失敗時舊的房子原封不動。
 * commit 負責清掉舊資料並存入新佈局。
 */
export async function regenerateDwellingSafely(deps: {
    generate: () => Promise<DwellingGenerateResult>;
    commit: (layout: DwellingLayout) => Promise<void>;
}): Promise<{ ok: true; layout: DwellingLayout } | { ok: false; error: string }> {
    const { layout, error } = await deps.generate();
    if (!layout) return { ok: false, error: error || "生成失敗" };
    await deps.commit(layout);
    return { ok: true, layout };
}

const normalizeName = (value: unknown): string => String(value ?? "").replace(/\s+/g, "").toLowerCase();

/**
 * 物品重新整理：房間與家具結構沿用舊的，只換物品。
 * 先比房間 ID＋家具 ID，對不上再比房間名稱＋家具名稱；都對不上的家具保留原本物品。
 */
export function mergeDwellingItems(oldLayout: DwellingLayout, newLayout: DwellingLayout): DwellingLayout {
    const byId = new Map<string, DwellingFurnitureItem[]>();
    const byName = new Map<string, DwellingFurnitureItem[]>();
    for (const room of newLayout.rooms ?? []) {
        for (const f of room.furniture ?? []) {
            const items = Array.isArray(f.items) ? f.items : [];
            if (room.id && f.id) byId.set(`${room.id}\u0000${f.id}`, items);
            const nameKey = `${normalizeName(room.name)}\u0000${normalizeName(f.label)}`;
            if (!byName.has(nameKey)) byName.set(nameKey, items);
        }
    }
    const merged = structuredClone(oldLayout);
    for (const room of merged.rooms) {
        for (const f of room.furniture) {
            const next = byId.get(`${room.id}\u0000${f.id}`)
                ?? byName.get(`${normalizeName(room.name)}\u0000${normalizeName(f.label)}`);
            if (next) {
                // 模型漏給物品 ID 時補上，避免物品詳情的快取鍵撞在一起。
                f.items = next.map((item, index) => (
                    item && typeof item.id === "string" && item.id.trim()
                        ? item
                        : { ...item, id: `${f.id}_item_${index + 1}` }
                ));
            }
        }
    }
    return merged;
}
