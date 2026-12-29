// lib/mixology/storage.ts
// 獨家特調 · 本地存取：酒櫃（材料）/ 特調方案 / 對局，全部走 kv-db。
// 官方出廠件（基底/杯型）不落酒櫃：按 id 從出廠工廠直讀（人人可用、永遠最新），
// 在酒材頁作為官方條目展示，吧檯槽位選擇時與酒櫃材料並排可選。

import { kvGet, kvSet, registerKvMigration } from "../kv-db";
import type {
    MixConnector,
    MixMaterial,
    MixMaterialKind,
    MixRecipe,
    MixSession,
    MixSlotEntry,
} from "./types";
import { MIX_CONNECTOR_NAME_RE, MIX_SLOT_ORDER, mixSlotEntries, normalizeMixSlots } from "./types";
import {
    MIX_BUILTIN_BASE_ID,
    MIX_BUILTIN_CHECKLIST_ID,
    MIX_BUILTIN_GLASS_ID,
    MIX_BUILTIN_PREFACE_ID,
    MIX_BUILTIN_READER_ID,
    createBuiltinBase,
    createBuiltinChecklist,
    createBuiltinGlass,
    createBuiltinPreface,
    createBuiltinReader,
} from "./builtin";

const CABINET_KEY = "mixology_cabinet_v1";
const RECIPES_KEY = "mixology_recipes_v1";
const SESSIONS_KEY = "mixology_sessions_v1";
const BUILTIN_VERSION_KEY = "mixology_builtin_version_v1";
const PROFILE_KEY = "mixology_profile_v1";
const CONNECTORS_KEY = "mixology_connectors_v1";

registerKvMigration(CABINET_KEY);
registerKvMigration(RECIPES_KEY);
registerKvMigration(SESSIONS_KEY);
registerKvMigration(BUILTIN_VERSION_KEY);
registerKvMigration(PROFILE_KEY);
registerKvMigration(CONNECTORS_KEY);

/**
 * 酒櫃被外部改寫（小卷工具）後的廣播事件：已開啟的特調 App 據此重讀列表。
 * App 自己的操作不用它——那些路徑本來就會調 refresh。
 */
export const MIX_CABINET_UPDATED_EVENT = "mix-cabinet-updated";

/** 官方件不可刪除、不可改名（內容永遠是當前出廠版） */
export const MIX_BUILTIN_IDS: readonly string[] = [
    MIX_BUILTIN_PREFACE_ID,
    MIX_BUILTIN_BASE_ID,
    MIX_BUILTIN_GLASS_ID,
    MIX_BUILTIN_CHECKLIST_ID,
    MIX_BUILTIN_READER_ID,
];

export function isMixBuiltinId(id: string): boolean {
    return MIX_BUILTIN_IDS.includes(id);
}

/** 出廠件工廠直讀：不落庫，每次現造，天然隨版本更新 */
export function listMixBuiltins(kind?: MixMaterialKind): MixMaterial[] {
    const factory: MixMaterial[] = [createBuiltinPreface(), createBuiltinBase(), createBuiltinGlass(), createBuiltinChecklist(), createBuiltinReader()];
    return kind ? factory.filter((m) => m.kind === kind) : factory;
}

export function getMixBuiltin(id: string): MixMaterial | null {
    if (!isMixBuiltinId(id)) return null;
    return listMixBuiltins().find((m) => m.id === id) ?? null;
}

function readJson<T>(key: string, fallback: T): T {
    const raw = kvGet(key);
    if (!raw) return fallback;
    try {
        const parsed = JSON.parse(raw);
        return (parsed ?? fallback) as T;
    } catch {
        return fallback;
    }
}

function writeJson(key: string, value: unknown): void {
    kvSet(key, JSON.stringify(value));
}

/** 材料與配方的修改時間只增不減：裝置時鐘調回去，改過的東西也不會被當成已同步 */
function nextStamp(previous: { updatedAt?: number } | undefined, publishedAt: number | undefined): number {
    return Math.max(Date.now(), (previous?.updatedAt || 0) + 1, (publishedAt || 0) + 1);
}

// ---------- 創作者資料 ----------

/** 釋出到酒材/配方頁時用的署名與頭像（都選填；名字留空時線上回退到賬號暱稱） */
export type MixProfile = {
    name?: string;
    /** 頭像 dataURL（壓縮後的小圖） */
    avatar?: string;
};

export function loadMixProfile(): MixProfile {
    const stored = readJson<MixProfile>(PROFILE_KEY, {});
    if (!stored || typeof stored !== "object") return {};
    return {
        name: typeof stored.name === "string" && stored.name.trim() ? stored.name.trim() : undefined,
        avatar: typeof stored.avatar === "string" && stored.avatar ? stored.avatar : undefined,
    };
}

export function saveMixProfile(profile: MixProfile): void {
    writeJson(PROFILE_KEY, {
        name: profile.name?.trim() || undefined,
        avatar: profile.avatar || undefined,
    });
}

// ---------- 聯結器 ----------
// 玩家自己的外部介面配置（地址與金鑰）。不是材料：不進酒櫃列表、不匯出、不上大廳。

export const MIX_CONNECTORS_UPDATED_EVENT = "mix-connectors-updated";

export function loadMixConnectors(): MixConnector[] {
    const stored = readJson<MixConnector[]>(CONNECTORS_KEY, []);
    if (!Array.isArray(stored)) return [];
    return stored
        .filter((c): c is MixConnector => Boolean(c) && typeof c === "object" && typeof c.id === "string" && typeof c.name === "string")
        .map((c): MixConnector => ({
            ...c,
            name: c.name.trim().toLowerCase(),
            url: typeof c.url === "string" ? c.url : "",
            method: c.method === "GET" ? "GET" : "POST",
            headers: c.headers && typeof c.headers === "object" ? c.headers : {},
            body: typeof c.body === "string" ? c.body : "",
            response: c.response === "text" || c.response === "blob" ? c.response : "json",
        }))
        .filter((c) => MIX_CONNECTOR_NAME_RE.test(c.name))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/** 機括按名字找聯結器；同名只會有一件（儲存時按名字去重） */
export function findMixConnector(name: string): MixConnector | null {
    const key = name.trim().toLowerCase();
    return loadMixConnectors().find((c) => c.name === key) ?? null;
}

function broadcastConnectors(): void {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(MIX_CONNECTORS_UPDATED_EVENT));
}

/** 新增或覆蓋（id 相同即覆蓋；改成已有的名字會頂掉同名那件） */
export function saveMixConnector(connector: MixConnector): void {
    const name = connector.name.trim().toLowerCase();
    const list = loadMixConnectors().filter((c) => c.id !== connector.id && c.name !== name);
    list.push({ ...connector, name, updatedAt: Date.now() });
    writeJson(CONNECTORS_KEY, list);
    broadcastConnectors();
}

export function deleteMixConnector(id: string): void {
    writeJson(CONNECTORS_KEY, loadMixConnectors().filter((c) => c.id !== id));
    broadcastConnectors();
}

// ---------- 酒櫃（材料） ----------

export function loadMixCabinet(): MixMaterial[] {
    const stored = readJson<MixMaterial[]>(CABINET_KEY, []);
    const list = Array.isArray(stored) ? stored : [];
    // 遷移：老版本把出廠件種進了酒櫃——現在出廠件工廠直讀、酒材頁展示，從櫃裡剔掉
    const next = list.filter((m) => !isMixBuiltinId(m.id));
    if (next.length !== list.length) writeJson(CABINET_KEY, next);
    return next;
}

export function listMixMaterials(kind: MixMaterialKind): MixMaterial[] {
    return loadMixCabinet()
        .filter((m) => m.kind === kind)
        .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 吧檯/對局的槽位候選：官方出廠件在前 + 酒櫃材料在後 */
export function listMixPickables(kind: MixMaterialKind): MixMaterial[] {
    return [...listMixBuiltins(kind), ...listMixMaterials(kind)];
}

export function getMixMaterial(id: string): MixMaterial | null {
    return getMixBuiltin(id) ?? loadMixCabinet().find((m) => m.id === id) ?? null;
}

/** 新增或整體覆蓋一件材料（id 相同即覆蓋） */
export function saveMixMaterial(material: MixMaterial): void {
    const list = loadMixCabinet();
    const idx = list.findIndex((m) => m.id === material.id);
    const stamped = { ...material, updatedAt: nextStamp(list[idx], material.publishedAt) };
    // 只有角色卡收封面：其餘種類的列表海報由渲染縮樣自動生成，
    // 老材料/匯入檔案殘留的 cover 在落庫這道總閘口洗掉，不再跟著材料到處走
    if (stamped.kind !== "character") delete (stamped as { cover?: string }).cover;
    if (idx >= 0) list[idx] = stamped;
    else list.push(stamped);
    writeJson(CABINET_KEY, list);
}

/**
 * 雲端同步成功後的記賬：寫 publishedId 與 publishedAt。
 * sentUpdatedAt = 實際送出那一版的 updatedAt；上傳期間又改過的話，仍算有未上架修改。
 * 不能走 saveMixMaterial（它會重打 updatedAt，材料就永遠顯示"有未上架修改"）。
 */
export function markMixMaterialSynced(id: string, publishedId: string, sentUpdatedAt?: number): void {
    const list = loadMixCabinet();
    const idx = list.findIndex((m) => m.id === id);
    if (idx < 0) return;
    list[idx] = { ...list[idx], publishedId, publishedAt: sentUpdatedAt ?? list[idx].updatedAt };
    writeJson(CABINET_KEY, list);
}

/**
 * 按雲端條目 id 反查本地件。
 * 用在「把自己釋出的作品拉回本地」：櫃裡已經有關聯著這條雲端條目的原件時，
 * 直接用那一件，不要再拉一份出來變成兩件同名材料。
 */
export function findMixMaterialByPublishedId(cloudId: string): MixMaterial | null {
    return loadMixCabinet().find((m) => m.publishedId === cloudId) ?? null;
}

/** 雲端條目已下架/丟失時清掉本地的釋出關聯，回到"未上架"態 */
export function clearMixMaterialPublished(id: string): void {
    const list = loadMixCabinet();
    const idx = list.findIndex((m) => m.id === id);
    if (idx < 0) return;
    const { publishedId: _publishedId, publishedAt: _publishedAt, ...rest } = list[idx];
    list[idx] = rest as MixMaterial;
    writeJson(CABINET_KEY, list);
}

/** 刪除材料（官方件拒刪）。返回是否真的刪了。 */
export function deleteMixMaterial(id: string): boolean {
    if (isMixBuiltinId(id)) return false;
    const list = loadMixCabinet();
    const next = list.filter((m) => m.id !== id);
    if (next.length === list.length) return false;
    writeJson(CABINET_KEY, next);
    return true;
}

// ---------- 特調方案 ----------

/** 早期一格只放一件、槽位存的是材料 id 字串；讀盤時統一成新形狀（有序清單） */
function migrateRecipeSlots<T extends { slots?: unknown }>(item: T): T {
    return { ...item, slots: normalizeMixSlots(item.slots as never) };
}

export function loadMixRecipes(): MixRecipe[] {
    const stored = readJson<MixRecipe[]>(RECIPES_KEY, []);
    return (Array.isArray(stored) ? stored : [])
        .map(migrateRecipeSlots)
        .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getMixRecipe(id: string): MixRecipe | null {
    return loadMixRecipes().find((r) => r.id === id) ?? null;
}

export function saveMixRecipe(recipe: MixRecipe): void {
    const list = readJson<MixRecipe[]>(RECIPES_KEY, []);
    const idx = list.findIndex((r) => r.id === recipe.id);
    const stamped = { ...recipe, updatedAt: nextStamp(list[idx], recipe.publishedAt) };
    if (idx >= 0) list[idx] = stamped;
    else list.push(stamped);
    writeJson(RECIPES_KEY, list);
}

export function deleteMixRecipe(id: string): void {
    const list = readJson<MixRecipe[]>(RECIPES_KEY, []);
    writeJson(RECIPES_KEY, list.filter((r) => r.id !== id));
}

/** 同 markMixMaterialSynced：配方雲端同步成功後的記賬 */
export function markMixRecipeSynced(id: string, publishedId: string, sentUpdatedAt?: number): void {
    const list = readJson<MixRecipe[]>(RECIPES_KEY, []);
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return;
    list[idx] = { ...list[idx], publishedId, publishedAt: sentUpdatedAt ?? list[idx].updatedAt };
    writeJson(RECIPES_KEY, list);
}

/** 同 findMixMaterialByPublishedId：按雲端條目 id 反查本地配方 */
export function findMixRecipeByPublishedId(cloudId: string): MixRecipe | null {
    return loadMixRecipes().find((r) => r.publishedId === cloudId) ?? null;
}

/** 雲端配方條目已下架/丟失時清掉本地釋出關聯 */
export function clearMixRecipePublished(id: string): void {
    const list = readJson<MixRecipe[]>(RECIPES_KEY, []);
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return;
    const { publishedId: _publishedId, publishedAt: _publishedAt, ...rest } = list[idx];
    list[idx] = rest as MixRecipe;
    writeJson(RECIPES_KEY, list);
}

/**
 * 按雲端條目 id 反查本地件並清掉髮布關聯——在「我的釋出」裡下架成功後呼叫，
 * 讓酒櫃/配方列表的「已上架」徽章立刻消失，而不是等下次更新時撞 404。
 */
export function clearMixPublishedByCloudId(type: "material" | "recipe", cloudId: string): void {
    if (type === "material") {
        const material = loadMixCabinet().find((m) => m.publishedId === cloudId);
        if (material) clearMixMaterialPublished(material.id);
    } else {
        const recipe = readJson<MixRecipe[]>(RECIPES_KEY, []).find((r) => r.publishedId === cloudId);
        if (recipe) clearMixRecipePublished(recipe.id);
    }
}

// ---------- 對局 ----------

export function loadMixSessions(): MixSession[] {
    const stored = readJson<MixSession[]>(SESSIONS_KEY, []);
    return (Array.isArray(stored) ? stored : [])
        // 對局裡存的是開局時的方案快照，同樣要遷
        .map((session) => ({ ...session, recipe: migrateRecipeSlots(session.recipe) }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getMixSession(id: string): MixSession | null {
    return loadMixSessions().find((s) => s.id === id) ?? null;
}

export function saveMixSession(session: MixSession): void {
    const list = readJson<MixSession[]>(SESSIONS_KEY, []);
    const idx = list.findIndex((s) => s.id === session.id);
    const stamped = { ...session, updatedAt: Date.now() };
    if (idx >= 0) list[idx] = stamped;
    else list.push(stamped);
    writeJson(SESSIONS_KEY, list);
}

export function deleteMixSession(id: string): void {
    const list = readJson<MixSession[]>(SESSIONS_KEY, []);
    writeJson(SESSIONS_KEY, list.filter((s) => s.id !== id));
}

/**
 * 按方案槽位取材料實體（出廠件走工廠直讀）。一格可能疊了多件，按順序全部取出；
 * 取不到的（材料被刪）靜默跳過並記進 missing。這裡不判生效條件——條件要看對局現場，
 * 由引擎在裝配前逐條判定。
 */
export function resolveMixRecipeMaterials(
    recipe: MixRecipe,
): {
    materials: Partial<Record<MixMaterialKind, MixMaterial[]>>;
    entries: Partial<Record<MixMaterialKind, { entry: MixSlotEntry; material: MixMaterial }[]>>;
    missing: MixMaterialKind[];
} {
    const cabinet = loadMixCabinet();
    const materials: Partial<Record<MixMaterialKind, MixMaterial[]>> = {};
    const entries: Partial<Record<MixMaterialKind, { entry: MixSlotEntry; material: MixMaterial }[]>> = {};
    const missing: MixMaterialKind[] = [];
    for (const kind of MIX_SLOT_ORDER) {
        const slotEntries = mixSlotEntries(recipe.slots, kind);
        if (!slotEntries.length) continue;
        const resolved: { entry: MixSlotEntry; material: MixMaterial }[] = [];
        for (const entry of slotEntries) {
            const found = getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId) ?? null;
            if (found && found.kind === kind) resolved.push({ entry, material: found });
            else if (!missing.includes(kind)) missing.push(kind);
        }
        if (resolved.length) {
            entries[kind] = resolved;
            materials[kind] = resolved.map((r) => r.material);
        }
    }
    return { materials, entries, missing };
}
