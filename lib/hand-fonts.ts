// 使用者匯入、拿來當角色筆跡的字型。檔案跟外觀的上傳字型放同一個素材庫，只在這台裝置，跟著她自己的備份還原。
// 清單只有名字和編號；角色資料只記編號，字型檔和編號都不交給外掛、小應用、微信或模型。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { deleteThemeAsset, getThemeAssetDataUrl, saveThemeAssetFromBlob } from "./theme-storage";

export const HAND_FONTS_KEY = "float_hand_fonts_v1";
registerKvMigration(HAND_FONTS_KEY);

export const HAND_FONTS_UPDATED_EVENT = "float-hand-fonts-updated";
export const HAND_FONT_MAX_BYTES = 20 * 1024 * 1024;

export type OwnHandFont = { id: string; name: string; assetId: string };

const OWN_ID_RE = /^own_[a-z0-9]{1,36}$/;

/** 匯入的筆跡編號；別台手機認不得，匯出角色卡時不帶 */
export function isOwnHandFontId(id: unknown): id is string {
  return typeof id === "string" && OWN_ID_RE.test(id);
}

let parsed: { raw: string; list: OwnHandFont[] } = { raw: "", list: [] };

export function loadOwnHandFonts(): OwnHandFont[] {
  const raw = kvGet(HAND_FONTS_KEY) || "";
  if (raw === parsed.raw) return parsed.list;
  let list: OwnHandFont[] = [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (Array.isArray(value)) {
      list = value.filter((item): item is OwnHandFont => isOwnHandFontId(item?.id) && typeof item.name === "string" && typeof item.assetId === "string");
    }
  } catch {
    // 壞掉的清單當作沒有
  }
  parsed = { raw, list };
  return list;
}

function saveList(list: OwnHandFont[]): void {
  kvSet(HAND_FONTS_KEY, JSON.stringify(list));
}

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(HAND_FONTS_UPDATED_EVENT));
}

const faceName = (id: string) => `Float Own Hand ${id}`;

export function ownHandFontFamily(id: string): string {
  return `"${faceName(id)}"`;
}

/** 看檔頭認格式，副檔名不算數 */
export function readFontType(head: Uint8Array): string {
  const tag = String.fromCharCode(...head.slice(0, 4));
  if (tag === "\x00\x01\x00\x00" || tag === "true") return "font/ttf";
  if (tag === "OTTO") return "font/otf";
  if (tag === "wOFF") return "font/woff";
  if (tag === "wOF2") return "font/woff2";
  if (tag === "ttcf") throw new Error("這個檔案裡有好幾套字型（TTC），請換成單一字型的 TTF 或 OTF");
  if (tag.startsWith("PK")) throw new Error("這是壓縮檔，請先解開，再選裡面的 TTF 或 OTF");
  throw new Error("這不是字型檔，請選 TTF、OTF、WOFF 或 WOFF2");
}

/** 放大到畫面能用的字型；同一套只載一次 */
const faces = new Map<string, Promise<FontFace | null>>();
const ready = new Set<string>();

export function isOwnHandFontReady(id: string): boolean {
  return ready.has(id);
}

export function ensureOwnHandFont(font: OwnHandFont): Promise<FontFace | null> {
  let job = faces.get(font.id);
  if (!job) {
    job = (async () => {
      const dataUrl = await getThemeAssetDataUrl(font.assetId);
      if (!dataUrl?.startsWith("data:")) return null;
      const face = await new FontFace(faceName(font.id), `url("${dataUrl}")`).load();
      if (!loadOwnHandFonts().some(item => item.id === font.id)) return null; // 載到一半被移除
      document.fonts.add(face);
      ready.add(font.id);
      return face;
    })().catch(() => null);
    faces.set(font.id, job);
  }
  return job;
}

export async function importOwnHandFont(file: File): Promise<OwnHandFont> {
  if (file.size > HAND_FONT_MAX_BYTES) throw new Error("字型檔太大了，請選 20 MB 以下的");
  const type = readFontType(new Uint8Array(await file.slice(0, 4).arrayBuffer()));
  try {
    await new FontFace("Float Own Hand Check", await file.arrayBuffer()).load();
  } catch {
    throw new Error("這個字型檔壞了，或這台手機讀不了，請換一個");
  }
  const id = `own_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const name = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 24) || "我的字型";
  const assetId = await saveThemeAssetFromBlob(new Blob([file], { type }), "font");
  const font = { id, name, assetId };
  saveList([...loadOwnHandFonts(), font]);
  announce();
  return font;
}

/** 移除後，用這套的角色會自己退回預設筆跡（lib/handwriting.ts） */
export async function removeOwnHandFont(id: string): Promise<void> {
  const font = loadOwnHandFonts().find(item => item.id === id);
  if (!font) return;
  saveList(loadOwnHandFonts().filter(item => item.id !== id));
  const loaded = faces.get(id);
  faces.delete(id);
  ready.delete(id);
  announce();
  const face = await loaded;
  if (face) document.fonts.delete(face);
  await deleteThemeAsset(font.assetId);
}
