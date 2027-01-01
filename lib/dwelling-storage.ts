import Dexie from "dexie";
import { DurableTable, readWithReopen } from "./durable-table";
import { isIndexedDbMissing } from "./storage-health";

// ── Types ──────────────────────────────────────

export type DwellingPosition =
    | "top-left" | "top-center" | "top-right"
    | "center-left" | "center" | "center-right"
    | "bottom-left" | "bottom-center" | "bottom-right";

export type DwellingFurnitureItem = {
    id: string;
    name: string;
    preview: string;
};

export type DwellingMarker = { x: number; y: number };

export type DwellingFurniture = {
    id: string;
    icon: string;
    label: string;
    /** 英文名（大寫，標註幽靈字），舊資料可能沒有 */
    en?: string;
    position: DwellingPosition;
    /** 歸一化標註點座標 0~1，舊資料沒有時按 position 兜底 */
    marker?: DwellingMarker;
    items: DwellingFurnitureItem[];
};

export type DwellingRoom = {
    id: string;
    name: string;
    /** 英文名（大寫，頁籤副標），舊資料可能沒有 */
    en?: string;
    description: string;
    /** 生圖構圖描述（與家具佈局同源） */
    imagePrompt?: string;
    /** 已生成房間圖的媒體引用 */
    imageAssetId?: string;
    furniture: DwellingFurniture[];
};

export type DwellingLayout = {
    rooms: DwellingRoom[];
};

// ── IndexedDB (Dexie) ─────────────────────────

type DwellingLayoutRow = {
    characterId: string;
    data: DwellingLayout;
    updatedAt: string;
};

type DwellingItemHtmlRow = {
    id: string;           // 見 htmlKey；以前存的是 `${characterId}_${roomId}_${itemId}`，照樣讀得到
    characterId: string;
    html: string;
};

class DwellingDatabase extends Dexie {
    layouts!: Dexie.Table<DwellingLayoutRow, string>;
    itemHtml!: Dexie.Table<DwellingItemHtmlRow, string>;

    constructor() {
        super("AiPhoneDwellingDB");
        this.version(3).stores({
            layouts: "characterId",
            itemHtml: "id, characterId",
        });
    }
}

const db = new DwellingDatabase();
const layoutWrites = new DurableTable<DwellingLayoutRow>(db, db.layouts, item => item.characterId);
const itemHtmlWrites = new DurableTable<DwellingItemHtmlRow>(db, db.itemHtml, item => item.id);

// ── In-memory cache ───────────────────────────

type CachedLayout = { layout: DwellingLayout; updatedAt: string };
const _layoutCache: Map<string, CachedLayout> = new Map();
const _itemHtmlCache: Map<string, { characterId: string; html: string }> = new Map(); // key：存檔的 id
/** 這位的房間、這頁內容被存過或刪過幾次：慢回來的讀取看到有變，就不把舊的放回去 */
const _touched = new Map<string, number>();
const touch = (key: string) => { _touched.set(key, (_touched.get(key) ?? 0) + 1); };
const touchedAt = (key: string) => _touched.get(key) ?? 0;

/** 存過的清單裡混進空的物品（null）時跳過，畫面和提示詞才不會壞；存檔不動 */
function usableLayout(layout: DwellingLayout): DwellingLayout {
    const real = (row: unknown) => Boolean(row) && typeof row === "object";
    if (layout.rooms.every(room => real(room) && Array.isArray(room.furniture) && room.furniture.every(f => real(f) && Array.isArray(f.items) && f.items.every(real)))) return layout;
    return { ...layout, rooms: layout.rooms.filter(real).map(room => ({ ...room, furniture: (room.furniture ?? []).filter(real).map(f => ({ ...f, items: (f.items ?? []).filter(real) })) })) };
}

// ── Hydrate on app start ──────────────────────

let _hydrated = false;

export async function hydrateDwellingStorage(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return;
    const before = new Map(_touched);
    const unchanged = (key: string) => touchedAt(key) === (before.get(key) ?? 0);
    try {
        const [allLayouts, allHtml] = await readWithReopen(db, () => Promise.all([
            db.layouts.toArray(),
            db.itemHtml.toArray(),
        ]));
        _hydrated = true;
        for (const row of allLayouts) if (unchanged(row.characterId) && !_layoutCache.has(row.characterId)) _layoutCache.set(row.characterId, { layout: usableLayout(row.data), updatedAt: row.updatedAt });
        for (const row of allHtml) if (unchanged(row.id) && unchanged(goneKey(row.characterId))) _itemHtmlCache.set(row.id, { characterId: row.characterId, html: row.html });
    } catch (e) {
        console.warn("[DwellingStorage] hydrate error:", e);
    }
}

// ── Sync cache read (for prompt injection) ────

export function readDwellingLayoutCache(characterId: string): CachedLayout | null {
    return _layoutCache.get(characterId) ?? null;
}

// ── Layout CRUD ───────────────────────────────

/** 沒有房間回 null；讀不到就丟錯，不當成沒有房間 */
export async function loadDwellingLayout(characterId: string): Promise<CachedLayout | null> {
    const cached = _layoutCache.get(characterId);
    if (cached) return cached;

    const before = touchedAt(characterId);
    try {
        const row = await readWithReopen(db, () => db.layouts.get(characterId));
        // 讀的時候又存過或刪過：照新的
        if (touchedAt(characterId) !== before) return _layoutCache.get(characterId) ?? null;
        if (row) {
            const entry = { layout: usableLayout(row.data), updatedAt: row.updatedAt };
            _layoutCache.set(characterId, entry);
            return entry;
        }
    } catch (e) {
        console.warn("[DwellingStorage] loadLayout error:", e);
        if (!isIndexedDbMissing(e)) throw new Error("房間沒讀到，再打開一次試試");
    }
    return null;
}

/** List every character's dwelling layout (for storage-space scanning/cleanup). */
export async function listDwellingLayouts(): Promise<Array<{ characterId: string; layout: DwellingLayout }>> {
    try {
        const rows = await db.layouts.toArray();
        return rows.map((row) => ({ characterId: row.characterId, layout: row.data }));
    } catch (e) {
        console.warn("[DwellingStorage] listLayouts error:", e);
        return [];
    }
}

/** 這位有幾間房、幾張房間圖、幾件探索過的內容（房間裡還看得到的才算）。讀不到就丟錯 */
export async function countDwellingData(characterId: string): Promise<{ rooms: number; images: number; explored: number }> {
    const layout = (await loadDwellingLayout(characterId))?.layout;
    const ids = new Set([..._itemHtmlCache].filter(([, row]) => row.characterId === characterId).map(([id]) => id));
    try {
        const stored = await readWithReopen(db, () => db.itemHtml.where("characterId").equals(characterId).primaryKeys());
        for (const id of stored) ids.add(id);
    } catch (e) {
        if (!isIndexedDbMissing(e)) throw e;
    }
    // 沒有房間、只剩探索內容的：全部算
    if (!layout) return { rooms: 0, images: 0, explored: ids.size };
    let explored = 0;
    for (const room of layout.rooms) for (const f of room.furniture ?? []) for (const item of f.items ?? []) {
        if (ids.has(htmlKey(characterId, room.id, item.id)) || ids.has(`${characterId}_${room.id}_${item.id}`)) explored += 1;
    }
    return { rooms: layout.rooms.length, images: collectRoomImageRefs(layout).length, explored };
}

/** 別的角色的房間用到的圖。讀不到就丟錯 */
export async function roomImagesOfOthers(characterId: string): Promise<Set<string>> {
    const rows = await readWithReopen(db, () => db.layouts.toArray());
    return new Set(rows.filter(row => row.characterId !== characterId).flatMap(row => collectRoomImageRefs(row.data)));
}

export async function saveDwellingLayout(characterId: string, layout: DwellingLayout): Promise<void> {
    const updatedAt = new Date().toISOString();
    touch(characterId);
    _layoutCache.set(characterId, { layout, updatedAt });
    try {
        await layoutWrites.put({
            characterId,
            data: layout,
            updatedAt,
        });
    } catch (e) {
        console.warn("[DwellingStorage] saveLayout error:", e);
    }
}

// ── Clear data for a character ────────────────

const goneKey = (characterId: string) => `gone:${characterId}`;

/** 房間和探索過的內容同一筆交易換掉（next 是 null 就是刪掉）：沒成功就整個不動，丟錯 */
async function swapDwelling(characterId: string, next: DwellingLayoutRow | null): Promise<void> {
    try {
        await readWithReopen(db, () => db.transaction("rw", db.layouts, db.itemHtml, async () => {
            await db.itemHtml.where("characterId").equals(characterId).delete();
            if (next) await db.layouts.put(next);
            else await db.layouts.delete(characterId);
        }));
    } catch (e) {
        if (!isIndexedDbMissing(e)) throw e;
    }
    touch(characterId);
    touch(goneKey(characterId));
    const htmlIds = [...new Set([
        ...[..._itemHtmlCache].filter(([, row]) => row.characterId === characterId).map(([id]) => id),
        ...itemHtmlWrites.unsaved().filter(([, row]) => row?.characterId === characterId).map(([id]) => id),
    ])];
    for (const id of htmlIds) _itemHtmlCache.delete(id);
    if (next) _layoutCache.set(characterId, { layout: next.data, updatedAt: next.updatedAt });
    else _layoutCache.delete(characterId);
    // 之前沒寫進去、還等著補寫的也作廢，不然補寫時又回來
    await Promise.all([
        next ? layoutWrites.put(next) : layoutWrites.deleteMany([characterId]),
        itemHtmlWrites.deleteMany(htmlIds),
    ]).catch(e => console.warn("[DwellingStorage] supersede error:", e));
}

/** 刪掉這位的房間；沒刪成會丟錯，房間照舊 */
export const clearDwellingData = (characterId: string): Promise<void> => swapDwelling(characterId, null);

/** 整間換成新的（探索過的內容一起清）；沒存成會丟錯，舊的照舊 */
export const replaceDwellingData = (characterId: string, layout: DwellingLayout): Promise<void> =>
    swapDwelling(characterId, { characterId, data: layout, updatedAt: new Date().toISOString() });

// ── Item HTML CRUD ────────────────────────────

/** 三個編號各自分開寫，編號裡有底線也不會跟別間、別人撞在一起 */
const htmlKey = (characterId: string, roomId: string, itemId: string) => JSON.stringify([characterId, roomId, itemId]);
/** 畫面用的：同一位角色裡哪一間的哪一件 */
export const dwellingItemKey = (roomId: string, itemId: string) => JSON.stringify([roomId, itemId]);

export function readItemHtmlCache(characterId: string, roomId: string, itemId: string): string | null {
    const own = _itemHtmlCache.get(htmlKey(characterId, roomId, itemId));
    if (own) return own.html;
    const old = _itemHtmlCache.get(`${characterId}_${roomId}_${itemId}`);
    return old?.characterId === characterId ? old.html : null;
}

export async function saveItemHtml(characterId: string, roomId: string, itemId: string, html: string): Promise<void> {
    const key = htmlKey(characterId, roomId, itemId);
    touch(key);
    _itemHtmlCache.set(key, { characterId, html });
    try {
        await itemHtmlWrites.put({ id: key, characterId, html });
    } catch (e) {
        console.warn("[DwellingStorage] saveItemHtml error:", e);
    }
}

/** 這間房子裡每件物品探索過的內容，鍵是 dwellingItemKey */
export function loadAllItemHtmlForChar(characterId: string, layout: DwellingLayout): Record<string, string> {
    const result: Record<string, string> = {};
    for (const room of layout.rooms) for (const f of room.furniture ?? []) for (const item of f.items ?? []) {
        const html = readItemHtmlCache(characterId, room.id, item.id);
        if (html) result[dwellingItemKey(room.id, item.id)] = html;
    }
    return result;
}

// ── Dwelling image generation toggle ──────────

const DWELLING_IMAGE_TOGGLE_KEY = "dwelling_image_gen_enabled";

export function loadDwellingImageEnabled(): boolean {
    if (typeof window === "undefined") return false;
    try {
        return localStorage.getItem(DWELLING_IMAGE_TOGGLE_KEY) !== "0";
    } catch {
        return true;
    }
}

export function saveDwellingImageEnabled(enabled: boolean): void {
    try {
        localStorage.setItem(DWELLING_IMAGE_TOGGLE_KEY, enabled ? "1" : "0");
    } catch { /* ignore */ }
}

/** Collect all room image media refs in a layout (for cleanup before delete/rebuild) */
export function collectRoomImageRefs(layout: DwellingLayout | null | undefined): string[] {
    if (!layout) return [];
    return layout.rooms.map(r => r.imageAssetId).filter((v): v is string => Boolean(v));
}
