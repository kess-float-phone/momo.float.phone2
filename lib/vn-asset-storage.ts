// lib/vn-asset-storage.ts
// VN scene/sprite asset management.
// Metadata in localStorage, binary data in IndexedDB via theme-storage.

import { saveThemeAssetFromBlob, deleteThemeAsset, getThemeAssetMap } from "./theme-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { getVnBuiltinScene, getVnBuiltinUrl, isBuiltinAssetId } from "./vn-builtin-scenes";

const SCENES_KEY = "ai_phone_vn_scenes_v1";
const SPRITES_KEY = "ai_phone_vn_sprites_v1";
registerKvMigration(SCENES_KEY);
registerKvMigration(SPRITES_KEY);

// ── Types ──

export interface VnAssetLayout {
  scale?: number;  // % (default 100)
  x?: number;      // % (default 50 for sprite, 50 for scene)
  y?: number;      // % (default 100 for sprite bottom, 50 for scene center)
}

export interface VnSceneAsset {
  id: string;
  characterId: string;
  name: string;
  /** IndexedDB 裡的圖；內建場景是代號 builtin:vn/<檔名> */
  assetId: string;
  layout?: VnAssetLayout;
  /** 改名前用過的名稱：舊章節是用名稱找圖的 */
  aliases?: string[];
}

export interface VnSpriteAsset {
  id: string;
  characterId: string;
  key: string;
  assetId: string;
  layout?: VnAssetLayout;
}

// ── localStorage helpers ──

function readScenes(): VnSceneAsset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(SCENES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function writeScenes(scenes: VnSceneAsset[]): void {
  if (typeof window === "undefined") return;
  kvSet(SCENES_KEY, JSON.stringify(scenes));
}

function readSprites(): VnSpriteAsset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(SPRITES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function writeSprites(sprites: VnSpriteAsset[]): void {
  if (typeof window === "undefined") return;
  kvSet(SPRITES_KEY, JSON.stringify(sprites));
}

// ── Scene CRUD ──

export function loadVnScenes(characterId?: string): VnSceneAsset[] {
  const all = readScenes();
  if (!characterId) return all;
  return all.filter((s) => s.characterId === characterId || s.characterId === "");
}

export async function addVnScene(characterId: string, name: string, blob: Blob): Promise<VnSceneAsset> {
  const assetId = await saveThemeAssetFromBlob(blob, "vn_scene");
  const scene: VnSceneAsset = {
    id: `vn_scene_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    characterId,
    name,
    assetId,
  };
  const scenes = readScenes();
  scenes.push(scene);
  writeScenes(scenes);
  return scene;
}

export async function deleteVnScene(id: string): Promise<void> {
  const scenes = readScenes();
  const idx = scenes.findIndex((s) => s.id === id);
  if (idx === -1) return;
  const [removed] = scenes.splice(idx, 1);
  writeScenes(scenes);
  if (!isBuiltinAssetId(removed.assetId)) await deleteThemeAsset(removed.assetId);
}

/** 兩個歸屬會不會一起出現（空字串＝所有角色） */
function scopesOverlap(a: string, b: string): boolean {
  return a === "" || b === "" || a === b;
}

/** 這個內建場景在這個範圍是不是已經加過 */
export function findAddedBuiltinScene(scenes: VnSceneAsset[], assetId: string, characterId: string): VnSceneAsset | undefined {
  return scenes.find((s) => s.assetId === assetId && scopesOverlap(s.characterId, characterId));
}

/** 名稱在這個範圍的使用情形：taken＝同名（不能用）；alias＝別的場景改名前用過（可以用，舊章節會改用新的這張） */
export function checkVnSceneName(characterId: string, name: string, excludeId?: string): "taken" | "alias" | null {
  const others = readScenes().filter((s) => s.id !== excludeId && scopesOverlap(s.characterId, characterId));
  if (others.some((s) => s.name === name)) return "taken";
  return others.some((s) => s.aliases?.includes(name)) ? "alias" : null;
}

/** 加入內建場景：只記代號。已加過、同名或代號不認得時回 null，不動資料。 */
export function addBuiltinVnScene(characterId: string, assetId: string, name?: string): VnSceneAsset | null {
  const sceneName = (name ?? getVnBuiltinScene(assetId)?.name ?? "").trim();
  const scenes = readScenes();
  if (!sceneName || !getVnBuiltinScene(assetId) || findAddedBuiltinScene(scenes, assetId, characterId)
    || checkVnSceneName(characterId, sceneName) === "taken") return null;
  const scene: VnSceneAsset = {
    id: `vn_scene_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    characterId,
    name: sceneName,
    assetId,
  };
  writeScenes([...scenes, scene]);
  return scene;
}

/** 改名：舊名稱記在 aliases，用舊名稱的章節照樣找得到圖。同名或空白回 false。 */
export function renameVnScene(id: string, name: string): boolean {
  const next = name.trim();
  const scenes = readScenes();
  const idx = scenes.findIndex((s) => s.id === id);
  if (idx === -1 || !next) return false;
  const scene = scenes[idx];
  if (scene.name === next) return true;
  if (checkVnSceneName(scene.characterId, next, id) === "taken") return false;
  const aliases = [...new Set([...(scene.aliases ?? []), scene.name])].filter((alias) => alias !== next);
  scenes[idx] = { ...scene, name: next, aliases };
  writeScenes(scenes);
  return true;
}

// ── Sprite CRUD ──

export function loadVnSprites(characterId?: string): VnSpriteAsset[] {
  const all = readSprites();
  if (!characterId) return all;
  return all.filter((s) => s.characterId === characterId || s.characterId === "");
}

export async function addVnSprite(characterId: string, key: string, blob: Blob): Promise<VnSpriteAsset> {
  const assetId = await saveThemeAssetFromBlob(blob, "vn_sprite");
  const sprite: VnSpriteAsset = {
    id: `vn_sprite_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    characterId,
    key,
    assetId,
  };
  const sprites = readSprites();
  sprites.push(sprite);
  writeSprites(sprites);
  return sprite;
}

export async function deleteVnSprite(id: string): Promise<void> {
  const sprites = readSprites();
  const idx = sprites.findIndex((s) => s.id === id);
  if (idx === -1) return;
  const [removed] = sprites.splice(idx, 1);
  writeSprites(sprites);
  await deleteThemeAsset(removed.assetId);
}

// ── Layout update ──

export function updateVnSceneLayout(id: string, layout: VnAssetLayout): void {
  const scenes = readScenes();
  const idx = scenes.findIndex((s) => s.id === id);
  if (idx === -1) return;
  scenes[idx] = { ...scenes[idx], layout };
  writeScenes(scenes);
}

export function updateVnSpriteLayout(id: string, layout: VnAssetLayout): void {
  const sprites = readSprites();
  const idx = sprites.findIndex((s) => s.id === id);
  if (idx === -1) return;
  sprites[idx] = { ...sprites[idx], layout };
  writeSprites(sprites);
}

// ── Layout lookup for rendering ──

function findSpriteAsset(sprites: VnSpriteAsset[], key: string, characterId?: string): VnSpriteAsset | undefined {
  const nameAfterSlash = key.includes("/") ? key.split("/").pop()! : key;
  const candidates = characterId
    ? sprites.filter((s) => s.characterId === characterId || s.characterId === "")
    : sprites;

  return (
    (characterId ? candidates.find((s) => s.characterId === characterId && s.key === key) : undefined) ||
    (characterId ? candidates.find((s) => s.characterId === characterId && s.key === nameAfterSlash) : undefined) ||
    candidates.find((s) => s.key === key) ||
    candidates.find((s) => s.key === nameAfterSlash)
  );
}

/** 用名稱找場景：現在的名稱優先，找不到再看改名前的 */
export function findVnScene(scenes: VnSceneAsset[], name: string): VnSceneAsset | undefined {
  return scenes.find((s) => s.name === name) ?? scenes.find((s) => s.aliases?.includes(name));
}

export function getVnSceneLayout(name: string, characterId?: string): VnAssetLayout {
  return findVnScene(loadVnScenes(characterId), name)?.layout ?? {};
}

export function getVnSpriteLayout(key: string, characterId?: string): VnAssetLayout {
  const sprites = readSprites();
  const sprite = findSpriteAsset(sprites, key, characterId);
  return sprite?.layout ?? {};
}

// ── Prompt injection helpers ──

/** 「暫無」代表清單是空的；真的只有一個叫「暫無」的素材時尾端多一個空格，免得被當成沒有 */
function assetNameList(names: string[]): string {
  if (names.length === 0) return "暫無";
  const list = names.join("，");
  return list === "暫無" ? `${list} ` : list;
}

export function getVnSceneNames(characterId: string): string {
  return assetNameList(loadVnScenes(characterId).map((s) => s.name));
}

export function getVnSpriteNames(characterId: string): string {
  return assetNameList(loadVnSprites(characterId).map((s) => s.key));
}

// ── Rendering helpers ──

export async function resolveVnAssetMap(
  names: string[],
  type: "scene" | "sprite",
  characterId?: string
): Promise<Record<string, string>> {
  if (names.length === 0) return {};

  const items = type === "scene"
    ? (characterId ? loadVnScenes(characterId) : readScenes())
    : (characterId ? loadVnSprites(characterId) : readSprites());
  const matched: { name: string; assetId: string }[] = [];
  for (const name of names) {
    let item;
    if (type === "scene") {
      item = findVnScene(items as VnSceneAsset[], name);
    } else {
      // Match exact key, or strip "角色名/" prefix from AI output
      item = findSpriteAsset(items as VnSpriteAsset[], name, characterId);
    }
    if (item) matched.push({ name, assetId: item.assetId });
  }

  if (matched.length === 0) return {};

  // 內建場景直接是檔案路徑；不認得的代號略過，不去 IndexedDB 找
  const assetIds = matched.map((m) => m.assetId).filter((id) => !isBuiltinAssetId(id));
  const assetMap = assetIds.length > 0 ? await getThemeAssetMap(assetIds) : {};

  const result: Record<string, string> = {};
  for (const m of matched) {
    const url = getVnBuiltinUrl(m.assetId) ?? assetMap[m.assetId];
    if (url) result[m.name] = url;
  }
  return result;
}
