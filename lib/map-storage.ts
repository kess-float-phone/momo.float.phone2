// lib/map-storage.ts
// RPG Map Mode — IndexedDB storage

import { upgradeDMPrompt } from "./map-prompt-compat";
import Dexie from "dexie";
import { DurableTable, readWithReopen, RESCUE_PREFIX } from "./durable-table";
import { compareTime } from "./time-order";
import type { MapWorld, GameSave, CharacterAgent, StoryDirector, CharStats } from "./map-types";
import { formatChatTimestamp } from "./llm-prompt-assembler";
import { kvGet, kvSet, kvRemove, registerKvMigration, registerDynamicPrefix } from "./kv-db";
import { DEFAULT_ADVENTURE_BILINGUAL_PROMPT } from "./bilingual-prompt-defaults";

/** Roll 3d6×5 for each stat (CoC-style, range 15-90) */
function roll3d6x5(): number {
  return (Math.floor(Math.random() * 6) + 1 + Math.floor(Math.random() * 6) + 1 + Math.floor(Math.random() * 6) + 1) * 5;
}
function rollStats(): CharStats {
  return { str: roll3d6x5(), con: roll3d6x5(), dex: roll3d6x5(), int: roll3d6x5(), per: roll3d6x5(), cha: roll3d6x5(), lck: roll3d6x5() };
}
/** Roll stats with personality-based bonuses (±10) */
function rollStatsFromPersonality(p: string): CharStats {
  const base = rollStats();
  const boost = (keywords: string[]) => keywords.some(k => p.includes(k)) ? 10 : 0;
  const nerf = (keywords: string[]) => keywords.some(k => p.includes(k)) ? -10 : 0;
  const clamp = (v: number) => Math.max(15, Math.min(90, v));
  return {
    str: clamp(base.str + boost(["強壯", "力量", "熱血", "武"]) + nerf(["柔弱", "瘦小"])),
    con: clamp(base.con + boost(["堅韌", "耐力", "頑強"]) + nerf(["虛弱", "病"])),
    dex: clamp(base.dex + boost(["敏捷", "靈活", "身手"]) + nerf(["笨拙"])),
    int: clamp(base.int + boost(["聰明", "冷靜", "理性", "智"]) + nerf(["單純", "天真"])),
    per: clamp(base.per + boost(["敏銳", "觀察", "直覺", "細心"]) + nerf(["遲鈍", "粗心"])),
    cha: clamp(base.cha + boost(["魅力", "可愛", "社交", "迷人"]) + nerf(["內向", "冷漠"])),
    lck: clamp(base.lck + boost(["幸運", "運氣"]) + nerf(["倒霉"])),
  };
}

class MapDatabase extends Dexie {
  worlds!: Dexie.Table<MapWorld, string>;
  saves!: Dexie.Table<GameSave, string>;
  themeBlobs!: Dexie.Table<{ id: string; worldId: string; bgImage: string | null; customFont: string | null }, string>;

  constructor() {
    super("AiPhoneMapDB");
    this.version(1).stores({
      worlds: "id, createdAt",
      saves: "id, worldId, timestamp",
    });
    this.version(2).stores({
      worlds: "id, createdAt",
      saves: "id, worldId, timestamp",
      themeBlobs: "id, worldId",
    });
  }
}

const mapDb = new MapDatabase();

// ── 兩個分頁不互相蓋掉 ──
// 每次寫入換一個版本號。寫入前在同一筆交易裡重讀那一筆，版本不是這一頁上次知道的＝別的分頁寫過，
// 之後只套上這一頁改過的欄位。沒人動過就整筆寫。

type Row = { id: string; rev?: string };
type Known<T> = { rev?: string; value: T; stale?: boolean };

function applyChanges<T extends object>(fresh: T, base: T, mine: T): T {
  const next = { ...fresh } as Record<string, unknown>;
  const before = base as Record<string, unknown>, after = mine as Record<string, unknown>;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "rev" || JSON.stringify(after[key]) === JSON.stringify(before[key])) continue;
    if (after[key] === undefined) delete next[key];
    else next[key] = after[key];
  }
  return next as T;
}

/** 讓 DurableTable 的寫入先合併再存；重試、暫存照舊 */
function mergingTable<T extends Row>(
  table: Dexie.Table<T, string>,
  known: Map<string, Known<T>>,
  merge: (fresh: T, base: T, mine: T) => T,
  adopt: (mine: T, saved: T) => void,
): Dexie.Table<T, string> {
  const save = async (values: T[]) => {
    const before = values.map(value => [value.id, known.get(value.id)] as const);
    const merged: Array<[T, T]> = [];
    try {
      await mapDb.transaction("rw", table, async () => {
        for (const mine of values) {
          const fresh = await table.get(mine.id);
          const last = known.get(mine.id);
          const stale = !!fresh && !!last && (!!last.stale || fresh.rev !== last.rev);
          const rev = Math.random().toString(36).slice(2, 10);
          const next: T = { ...(stale ? merge(fresh, last.value, mine) : mine), rev };
          await table.put(next);
          known.set(mine.id, { rev, value: { ...mine }, stale });
          if (stale) merged.push([mine, next]);
        }
      });
    } catch (error) {
      for (const [id, value] of before) { if (value) known.set(id, value); else known.delete(id); }
      throw error;
    }
    for (const [mine, next] of merged) adopt(mine, next);
  };
  return Object.assign(Object.create(table) as Dexie.Table<T, string>, {
    put: (value: T) => save([value]),
    bulkPut: save,
    // 刪除也走同一種交易，才不會搶在前一筆寫入之前
    bulkDelete: async (ids: string[]) => {
      await mapDb.transaction("rw", table, async () => { await table.bulkDelete(ids); });
      for (const id of ids) known.delete(id);
    },
  });
}

/** 快取裡還是剛寫的那一份才換成合併後的 */
function adoptInto<T>(cache: T[], mine: T, saved: T): void {
  const at = cache.indexOf(mine);
  if (at >= 0) cache[at] = saved;
}

const _knownWorlds = new Map<string, Known<MapWorld & Row>>();
const _knownSaves = new Map<string, Known<GameSave & Row>>();
const worldWrites = new DurableTable<MapWorld>(mapDb, mergingTable<MapWorld & Row>(mapDb.worlds, _knownWorlds,
  // 生成好的世界不會再變回生成中／失敗：手上是舊的那一頁不能把它標壞
  (fresh, base, mine) => !fresh.status && mine.status ? fresh : applyChanges(fresh, base, mine),
  (mine, saved) => adoptInto(_worldsCache, mine, saved)), item => item.id);
const saveWrites = new DurableTable<GameSave>(mapDb, mergingTable<GameSave & Row>(mapDb.saves, _knownSaves, applyChanges,
  (mine, saved) => adoptInto(_savesCache, mine, saved)), item => item.id);

let _worldsCache: MapWorld[] = [];
let _savesCache: GameSave[] = [];
let _hydrated = false;

// ── 刪掉的不再出現 ──
// 記在 localStorage，別的分頁馬上看得到。用暫存的前綴：匯入、還原備份前會一起清掉，還原回來的不會被擋。

type Deleted = { worlds: string[]; saves: string[] };
const DELETED_KEEP = 500;
const deletedKey = () => `${RESCUE_PREFIX}${mapDb.name}-deleted`;
let _deletedRaw: string | null = null;
let _deleted: Deleted = { worlds: [], saves: [] };
/** 存不進 localStorage 時，至少這一頁記得 */
let _deletedUnsaved = false;

function box(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage ?? null; } catch { return null; }
}

/** 沒有變的話每次都是同一個物件 */
function readDeleted(): Deleted {
  if (_deletedUnsaved) return _deleted;
  try {
    const raw = box()?.getItem(deletedKey()) ?? null;
    if (raw !== _deletedRaw) {
      _deletedRaw = raw;
      const value = raw ? JSON.parse(raw) as Partial<Deleted> : {};
      _deleted = { worlds: Array.isArray(value.worlds) ? value.worlds : [], saves: Array.isArray(value.saves) ? value.saves : [] };
    }
  } catch { /* 讀不出來：照上次的 */ }
  return _deleted;
}

function markDeleted(worlds: string[], saves: string[]): void {
  const now = readDeleted();
  _deleted = {
    worlds: [...new Set([...now.worlds, ...worlds])].slice(-DELETED_KEEP),
    saves: [...new Set([...now.saves, ...saves])].slice(-DELETED_KEEP),
  };
  try {
    const store = box();
    if (!store) { _deletedUnsaved = true; return; }
    const raw = JSON.stringify(_deleted);
    store.setItem(deletedKey(), raw);
    _deletedRaw = raw;
    _deletedUnsaved = false;
  } catch { _deletedUnsaved = true; }
}

let _dropped: Deleted | null = null;
/** 讀寫前先把刪掉的從手上拿掉 */
function dropDeleted(): Deleted {
  const gone = readDeleted();
  if (gone !== _dropped) {
    _dropped = gone;
    _worldsCache = _worldsCache.filter(w => !gone.worlds.includes(w.id));
    _savesCache = _savesCache.filter(s => !gone.saves.includes(s.id) && !gone.worlds.includes(s.worldId));
  }
  return gone;
}

/** 讀的期間這一頁寫過的，以這一頁的為準 */
function takeRows<T extends Row>(rows: T[], written: T[], known: Map<string, Known<T>>): T[] {
  for (const row of rows) if (!known.has(row.id)) known.set(row.id, { rev: row.rev, value: { ...row } });
  const newer = new Set(written.map(item => item.id));
  return [...rows.filter(row => !newer.has(row.id)), ...written];
}

let _hydrating: Promise<void> | null = null;

export async function hydrateMapStorage(): Promise<void> {
  if (typeof window === "undefined") return;
  // 讀過了就不整庫重讀，只拿掉別的分頁刪掉的
  if (_hydrated) { dropDeleted(); return; }
  // 正在讀：一起等同一次
  _hydrating ??= hydrate().finally(() => { _hydrating = null; });
  return _hydrating;
}

async function hydrate(): Promise<void> {
  try {
    const [worlds, saves] = await readWithReopen(mapDb, () => Promise.all([mapDb.worlds.toArray(), mapDb.saves.toArray()]));
    _worldsCache = takeRows<MapWorld & Row>(worlds, _worldsCache, _knownWorlds);
    _savesCache = takeRows<GameSave & Row>(saves, _savesCache, _knownSaves);
    _dropped = null;
    const gone = dropDeleted();
    // 上次刪到一半就關掉的，接著刪完
    worldWrites.deleteMany(worlds.filter(w => gone.worlds.includes(w.id)).map(w => w.id)).catch(() => undefined);
    saveWrites.deleteMany(saves.filter(s => gone.saves.includes(s.id) || gone.worlds.includes(s.worldId)).map(s => s.id)).catch(() => undefined);
  } catch (error) {
    // 讀不出來：保持未讀好，下次進來再讀
    console.warn("[MapStorage] hydration failed, will retry on next call:", error);
    return;
  }
  // Hydrate theme blobs from IDB into memory cache
  try { await hydrateThemeBlobs(); } catch { /* ignore */ }
  _hydrated = true;
}

// Auto-hydrate
if (typeof window !== "undefined") hydrateMapStorage();

// ── World CRUD ──

export function loadMapWorlds(): MapWorld[] {
  dropDeleted();
  return [..._worldsCache].sort((a, b) => compareTime(b.updatedAt, a.updatedAt));
}

export function getMapWorld(id: string): MapWorld | null {
  dropDeleted();
  return _worldsCache.find(w => w.id === id) ?? null;
}

export function saveMapWorld(world: MapWorld): void {
  if (dropDeleted().worlds.includes(world.id)) return;
  const idx = _worldsCache.findIndex(w => w.id === world.id);
  if (idx >= 0) _worldsCache[idx] = world;
  else _worldsCache.push(world);
  worldWrites.put(world).catch(() => undefined);
}

export function deleteMapWorld(id: string): void {
  const saveIds = _savesCache.filter(s => s.worldId === id).map(s => s.id);
  markDeleted([id], []);
  dropDeleted();
  worldWrites.deleteMany([id]).catch(() => undefined);
  saveWrites.deleteMany(saveIds).catch(() => undefined);
  mapDb.saves.where("worldId").equals(id).delete().catch(() => undefined);
  deleteWorldTheme(id);
}

// ── Save CRUD ──

export function loadSavesForWorld(worldId: string): GameSave[] {
  dropDeleted();
  // 時間一樣時，後加的排前面
  return _savesCache
    .filter(s => s.worldId === worldId)
    .reverse()
    .sort((a, b) => compareTime(b.timestamp, a.timestamp));
}

export function getLatestSave(worldId: string): GameSave | null {
  const saves = loadSavesForWorld(worldId);
  const save = saves[0] ?? null;
  if (save && !save.playerStats) {
    const patched = { ...save, playerStats: rollStats() };
    saveGame(patched);
    return patched;
  }
  return save;
}

export function saveGame(save: GameSave): void {
  const gone = dropDeleted();
  if (gone.saves.includes(save.id) || gone.worlds.includes(save.worldId)) return;
  const idx = _savesCache.findIndex(s => s.id === save.id);
  if (idx >= 0) _savesCache[idx] = save;
  else _savesCache.push(save);
  saveWrites.put(save).catch(() => undefined);
}

export function deleteSave(id: string): void {
  markDeleted([], [id]);
  dropDeleted();
  saveWrites.deleteMany([id]).catch(() => undefined);
}

// ── New Game State ──

export function createInitialSave(worldId: string, startNodeId: string): GameSave {
  const now = new Date().toISOString();
  return {
    id: `save_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    worldId,
    timestamp: now,
    currentNodeId: startNodeId,
    currentNodeType: "l1",
    discoveredNodes: [startNodeId],
    visitedNodes: [startNodeId],
    hp: 100,
    maxHp: 100,
    playerStats: rollStats(),
    agents: [],
    mainQuestStage: 0,
    usedEncounterIds: [],
    director: createInitialDirector(),
    gameDay: 1,
    gameTime: "morning",
    journal: [{
      id: `j_${Date.now()}`,
      timestamp: "第1天 · 清晨",
      realTime: now,
      locationName: "起點",
      text: "冒險開始了。",
      type: "discovery",
    }],
    keyChoices: [],
    searchedNodes: {},
  };
}

/** Add a character agent to a save */
export function addAgentToSave(save: GameSave, characterId: string, personality: string): GameSave {
  if (save.agents.some(a => a.characterId === characterId)) return save;
  const p = personality.toLowerCase();
  const agent: CharacterAgent = {
    characterId,
    currentNodeId: save.currentNodeId,  // starts at user's location
    currentNodeType: save.currentNodeType,
    discoveredNodes: [...save.discoveredNodes],
    visitedNodes: [save.currentNodeId],
    activeSideQuests: [],
    completedSideQuests: [],
    hp: 100,
    maxHp: 100,
    journal: [],
    affinity: 15,
    stats: rollStatsFromPersonality(p),
  };
  return { ...save, agents: [...save.agents, agent] };
}

/** Remove a character agent from a save */
export function removeAgentFromSave(save: GameSave, characterId: string): GameSave {
  return { ...save, agents: save.agents.filter(a => a.characterId !== characterId) };
}

// ── Projection for short-term memory ──

export type MapProjectionEntry = {
  id: string;
  timestamp: string;
  content: string;
};

/** Load map adventure projections — single-character worlds only (multi-character → shared memory) */
export function loadMapProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string },
): MapProjectionEntry[] {
  const projections: MapProjectionEntry[] = [];
  dropDeleted();
  for (const save of _savesCache) {
    // Only include if this character is in the world AND it's a single-character world
    if (save.agents.length !== 1) continue;
    if (save.agents[0]?.characterId !== characterId) continue;
    const summary = loadAdventureSummary(save.worldId);
    if (!summary) continue;
    if (options?.afterTimestamp && compareTime(summary.timestamp, options.afterTimestamp) <= 0) continue;
    projections.push({
      id: `map_summary_${save.worldId}`,
      timestamp: summary.timestamp,
      content: `[跑團遊戲 ${formatChatTimestamp(summary.timestamp)}] （故事情節，不是真的發生）${summary.text}`,
    });
  }
  return projections;
}

/** Load map adventure projections for shared memory — multi-character worlds only */
export function loadMapSharedProjectionEntries(
  characterIds: string[],
  options?: { afterTimestamp?: string },
): MapProjectionEntry[] {
  const projections: MapProjectionEntry[] = [];
  const charSet = new Set(characterIds);
  dropDeleted();
  for (const save of _savesCache) {
    // Only include multi-character worlds where at least one of the characters participated
    if (save.agents.length <= 1) continue;
    if (!save.agents.some(a => charSet.has(a.characterId))) continue;
    const summary = loadAdventureSummary(save.worldId);
    if (!summary) continue;
    if (options?.afterTimestamp && compareTime(summary.timestamp, options.afterTimestamp) <= 0) continue;
    projections.push({
      id: `map_shared_${save.worldId}`,
      timestamp: summary.timestamp,
      content: `[跑團遊戲 ${formatChatTimestamp(summary.timestamp)}] （故事情節，不是真的發生）${summary.text}`,
    });
  }
  return projections;
}

// ── Helpers ──

export function createInitialDirector(): StoryDirector {
  return {
    mainArc: { currentStage: 0, stageResults: [] },
    sideArcResults: {},
    keyItems: [],
    keyNpcsMet: [],
    worldChanges: [],
    plantedClues: [],
    unrevealedSecrets: [],
  };
}

export function generateWorldId(): string {
  return `world_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ── Adventure Interaction Config ──

const ADVENTURE_INTERACTION_CONFIG_KEY = "map_adventure_interaction_config_v1";

export type AdventureInteractionConfig = {
  bilingualTranslationEnabled: boolean;
  collapseBilingualTranslation: boolean;
  bilingualTranslationPrompt: string;
};

export const DEFAULT_ADVENTURE_INTERACTION_CONFIG: AdventureInteractionConfig = {
  bilingualTranslationEnabled: true,
  collapseBilingualTranslation: true,
  bilingualTranslationPrompt: DEFAULT_ADVENTURE_BILINGUAL_PROMPT,
};

export function loadAdventureInteractionConfig(): AdventureInteractionConfig {
  if (typeof window === "undefined") return DEFAULT_ADVENTURE_INTERACTION_CONFIG;
  try {
    const raw = kvGet(ADVENTURE_INTERACTION_CONFIG_KEY);
    if (!raw) return DEFAULT_ADVENTURE_INTERACTION_CONFIG;
    return { ...DEFAULT_ADVENTURE_INTERACTION_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_ADVENTURE_INTERACTION_CONFIG;
  }
}

export function saveAdventureInteractionConfig(config: AdventureInteractionConfig): void {
  if (typeof window === "undefined") return;
  kvSet(ADVENTURE_INTERACTION_CONFIG_KEY, JSON.stringify(config));
}

// ── DM Prompt Customization (localStorage) ──

export type DMPromptKey = "scene" | "resolve" | "worldGen" | "ending";

const DM_PROMPT_STORAGE_KEY = "map_dm_prompts";

export function loadDMPrompts(): Record<DMPromptKey, string> {
  if (typeof window === "undefined") return { scene: "", resolve: "", worldGen: "", ending: "" };
  try {
    const raw = kvGet(DM_PROMPT_STORAGE_KEY);
    if (raw) {
      const saved = { scene: "", resolve: "", worldGen: "", ending: "", ...JSON.parse(raw) } as Record<DMPromptKey, string>;
      for (const key of ["scene", "resolve", "worldGen", "ending"] as const) saved[key] = upgradeDMPrompt(String(saved[key] ?? ""));
      return saved;
    }
  } catch { /* ignore */ }
  return { scene: "", resolve: "", worldGen: "", ending: "" };
}

export function saveDMPrompts(prompts: Record<DMPromptKey, string>): void {
  if (typeof window === "undefined") return;
  kvSet(DM_PROMPT_STORAGE_KEY, JSON.stringify(prompts));
}

// ── DM Token Budget Config ──

export type DMTokenConfig = {
  journalTokenBudget: number;    // max tokens for journal in DM context
  dialogueTokenBudget: number;   // max tokens for current event dialogue
};

const DM_TOKEN_CONFIG_KEY = "map_dm_token_config";
const DEFAULT_DM_TOKEN_CONFIG: DMTokenConfig = {
  journalTokenBudget: 100000,
  dialogueTokenBudget: 100000,
};

export function loadDMTokenConfig(): DMTokenConfig {
  if (typeof window === "undefined") return DEFAULT_DM_TOKEN_CONFIG;
  try {
    const raw = kvGet(DM_TOKEN_CONFIG_KEY);
    if (raw) return { ...DEFAULT_DM_TOKEN_CONFIG, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return DEFAULT_DM_TOKEN_CONFIG;
}

export function saveDMTokenConfig(config: DMTokenConfig): void {
  if (typeof window === "undefined") return;
  kvSet(DM_TOKEN_CONFIG_KEY, JSON.stringify(config));
}

// ── World Theme (per world) ──
// Small config → localStorage; large blobs (customFont, legacy bgImage cleanup) → IndexedDB

export type WorldTheme = {
  colorScheme?: number;     // 0-5
  customFont?: string;      // data URL (loaded from IDB)
  customFontName?: string;  // display name
  lineHeightScale?: number; // 0.8-2.0, default 1
  fontScale?: number;       // 0.8-1.5, default 1
};

type WorldThemeConfig = Omit<WorldTheme, "customFont">;

const WORLD_THEME_PREFIX = "map_world_theme_";

// In-memory cache for blobs (loaded from IDB)
const _themeBlobCache: Record<string, { customFont?: string }> = {};

export function loadWorldTheme(worldId: string): WorldTheme {
  if (typeof window === "undefined") return {};
  try {
    const raw = kvGet(WORLD_THEME_PREFIX + worldId);
    const parsed = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    delete parsed.bgImage;
    delete parsed.customFont;
    const config = parsed as WorldThemeConfig;
    const blobs = _themeBlobCache[worldId] || {};
    return { ...config, customFont: blobs.customFont };
  } catch { /* ignore */ }
  return {};
}

function deleteWorldTheme(worldId: string): void {
  if (typeof window === "undefined") return;
  kvRemove(WORLD_THEME_PREFIX + worldId);
  delete _themeBlobCache[worldId];
  // 同步丟的錯（沒有 IndexedDB）也不能讓刪世界中斷
  Promise.resolve().then(() => mapDb.table("themeBlobs").where("worldId").equals(worldId).delete()).catch(() => undefined);
}

export function saveWorldTheme(worldId: string, theme: WorldTheme): void {
  if (typeof window === "undefined" || readDeleted().worlds.includes(worldId)) return;
  // Save small config to localStorage (without blobs)
  const { customFont, ...config } = theme;
  kvSet(WORLD_THEME_PREFIX + worldId, JSON.stringify(config));
  // Save blobs to IndexedDB (fire-and-forget)
  _themeBlobCache[worldId] = { customFont };
  mapDb.table("worlds").get(worldId).then(() => {
    // Store blobs in a separate IDB object store
    _saveThemeBlobs(worldId, customFont);
  }).catch(() => undefined);
}

// IDB blob storage
async function _saveThemeBlobs(worldId: string, customFont?: string): Promise<void> {
  try {
    const key = `theme_blob_${worldId}`;
    const data = { id: key, worldId, bgImage: null, customFont: customFont || null };
    // 排隊的這段時間世界可能剛刪掉
    if (readDeleted().worlds.includes(worldId)) return;
    await mapDb.table("themeBlobs").put(data);
  } catch { /* ignore */ }
}

export async function hydrateThemeBlobs(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const blobs = await mapDb.table("themeBlobs").toArray();
    const gone = readDeleted().worlds;
    for (const b of blobs) {
      if (gone.includes(b.worldId)) continue;
      _themeBlobCache[b.worldId] = { customFont: b.customFont || undefined };
    }
  } catch { /* first run — table may not exist */ }
}

// ── Adventure Summary Config ──

export type AdventureSummaryConfig = {
  interval: number;          // summarize every N journal entries (0 = disabled)
  prompt: string;            // custom summary prompt (empty = use default)
};

const ADVENTURE_SUMMARY_CONFIG_KEY = "map_adventure_summary_config";
const DEFAULT_ADVENTURE_SUMMARY_CONFIG: AdventureSummaryConfig = {
  interval: 20,
  prompt: "",
};

export function loadAdventureSummaryConfig(): AdventureSummaryConfig {
  if (typeof window === "undefined") return DEFAULT_ADVENTURE_SUMMARY_CONFIG;
  try {
    const raw = kvGet(ADVENTURE_SUMMARY_CONFIG_KEY);
    if (raw) return { ...DEFAULT_ADVENTURE_SUMMARY_CONFIG, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return DEFAULT_ADVENTURE_SUMMARY_CONFIG;
}

export function saveAdventureSummaryConfig(config: AdventureSummaryConfig): void {
  if (typeof window === "undefined") return;
  kvSet(ADVENTURE_SUMMARY_CONFIG_KEY, JSON.stringify(config));
}

// ── Adventure Summary Storage (per world, single entry overwritten) ──

const ADVENTURE_SUMMARY_KEY_PREFIX = "map_adventure_summary_";
registerKvMigration(ADVENTURE_INTERACTION_CONFIG_KEY);
registerKvMigration(DM_PROMPT_STORAGE_KEY);
registerKvMigration(DM_TOKEN_CONFIG_KEY);
registerKvMigration(ADVENTURE_SUMMARY_CONFIG_KEY);
registerDynamicPrefix(WORLD_THEME_PREFIX);
registerDynamicPrefix(ADVENTURE_SUMMARY_KEY_PREFIX);

export type AdventureSummary = {
  text: string;
  timestamp: string;
  journalCount: number;    // how many journal entries this summary covers
  userName?: string;
};

export function loadAdventureSummary(worldId: string): AdventureSummary | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = kvGet(ADVENTURE_SUMMARY_KEY_PREFIX + worldId);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return null;
}

export function saveAdventureSummary(worldId: string, summary: AdventureSummary): void {
  if (typeof window === "undefined") return;
  kvSet(ADVENTURE_SUMMARY_KEY_PREFIX + worldId, JSON.stringify(summary));
}
