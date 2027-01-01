import type { Character, CanvasBgItem } from "./character-types";
import { normalizeTimeZone } from "./character-time";
import type { DownloadResult } from "./download-utils";
import { exampleDialogueField } from "./example-dialogue";
import { firstChar } from "./first-char";
import { isOwnHandFontId } from "./hand-fonts";
import { noteRenames } from "./former-names";
import { kvGet, kvReload, kvSet, registerKvMigration } from "./kv-db";
import { turnOffNewCharacters } from "./proactive-defaults";

const STORAGE_KEY = "ai_phone_characters_v1";
const BG_ITEMS_STORAGE_KEY = "ai_phone_bg_items_v1";
export const CHARACTERS_UPDATED_EVENT = "characters-updated";
registerKvMigration(STORAGE_KEY);
registerKvMigration(BG_ITEMS_STORAGE_KEY);

// ── Read Cache (invalidated on writes) ──────────
let _charsCache: Character[] | null = null;
/** 存著的那份誰叫什麼（字另外抄一份：呼叫的人可能直接改快取裡的角色） */
const savedNames = (): Array<{ id: string; name?: string }> => {
  try {
    const saved: unknown = JSON.parse(kvGet(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isValidCharacter) : [];
  } catch { return []; }
};

// ── localStorage CRUD ────────────────────────────────

export function generateWechatID(): string {
  const prefixes = ["138", "139", "150", "151", "158", "159", "170", "176", "186", "188", "199"];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const suffix = Math.floor(Math.random() * 100000000).toString().padStart(8, '0');
  return prefix + suffix;
}

export function loadCharacters(): Character[] {
  if (_charsCache) return _charsCache;
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];

    let needsSave = false;
    const chars = parsed.filter(isValidCharacter).map((raw: Character) => {
      const char = { ...raw } as Character & { greeting?: unknown; alternate_greetings?: unknown };
      if ("greeting" in char) {
        delete char.greeting;
        needsSave = true;
      }
      if ("alternate_greetings" in char) {
        delete char.alternate_greetings;
        needsSave = true;
      }
      if (!char.wechatID) {
        char.wechatID = generateWechatID();
        needsSave = true;
      }
      const normalizedTimeZone = normalizeTimeZone(char.timeZone);
      if (char.timeZone !== normalizedTimeZone) {
        if (normalizedTimeZone) char.timeZone = normalizedTimeZone;
        else delete char.timeZone;
        needsSave = true;
      }
      // Sanitize avatars: only keep data-URLs and http(s) URLs
      if (char.avatar && (typeof char.avatar !== "string" || (!char.avatar.startsWith("data:") && !char.avatar.startsWith("http://") && !char.avatar.startsWith("https://")))) {
        char.avatar = null;
        needsSave = true;
      }
      return char as Character;
    });

    if (needsSave) {
      // 等的這一下有人存過新的（刪除、改人設）就不寫，免得把舊名單蓋回去；還缺的下次讀取再補
      setTimeout(() => { if (kvGet(STORAGE_KEY) === raw) saveCharacters(chars); }, 0);
    }
    _charsCache = chars;
    return chars;
  } catch {
    return [];
  }
}

/** 清單真的是空的（存著一份空清單），不是剛好讀不出來 */
export function charactersCleared(): boolean {
  try {
    const saved: unknown = JSON.parse(kvGet(STORAGE_KEY) ?? "null");
    return Array.isArray(saved) && saved.length === 0;
  } catch { return false; }
}

/** 別的視窗可能改過（例如刪了角色）：重讀資料庫再回傳 */
export async function reloadCharacters(): Promise<Character[]> {
  await kvReload(STORAGE_KEY);
  _charsCache = null;
  return loadCharacters();
}

export function saveCharacters(chars: Character[]): void {
  if (typeof window === "undefined") return;
  const before = savedNames();
  noteRenames("characters", before, chars);
  kvSet(STORAGE_KEY, JSON.stringify(chars));
  _charsCache = null;
  turnOffNewCharacters(before, chars);
  window.dispatchEvent(new CustomEvent(CHARACTERS_UPDATED_EVENT));
}

export function loadBackgroundItems(): CanvasBgItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(BG_ITEMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidBgItem);
  } catch {
    return [];
  }
}

/** 存過道具（丟光了存的是空清單）和從沒放過是兩回事 */
export function hasSavedBackgroundItems(): boolean {
  return kvGet(BG_ITEMS_STORAGE_KEY) !== null;
}

export function saveBackgroundItems(items: CanvasBgItem[]): void {
  if (typeof window === "undefined") return;
  kvSet(BG_ITEMS_STORAGE_KEY, JSON.stringify(items));
}

function isValidBgItem(x: unknown): x is CanvasBgItem {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as CanvasBgItem).id === "string" &&
    typeof (x as CanvasBgItem).type === "string" &&
    typeof (x as CanvasBgItem).x === "number" &&
    typeof (x as CanvasBgItem).y === "number"
  );
}

function isValidCharacter(x: unknown): x is Character {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as Character).id === "string" &&
    typeof (x as Character).name === "string"
  );
}

export function createCharacter(
  data: Omit<Character, "id" | "createdAt" | "updatedAt" | "wechatID"> & { wechatID?: string }
): Character {
  const now = new Date().toISOString();
  return {
    ...data,
    id: `char_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    wechatID: data.wechatID || generateWechatID(),
    tags: data.tags || [],
    createdAt: now,
    updatedAt: now,
  };
}

/** 畫面上顯示的短編號：用整個 id 算，同一毫秒建立的兩人也分得出來 */
export function characterFileCode(id: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return `CHAR_${hash.toString(36).toUpperCase().padStart(7, "0").slice(-6)}`;
}

// ── JSON import/export ───────────────────────────────

/** 簽名圖（和自己匯入的筆跡編號）只留在裝置和自己的備份裡：角色物件要交給外掛、小應用、雲端執行包之前先拿掉。 */
export function withoutSignatureImage(char: Character): Character {
  if (!("signatureImage" in char) && !isOwnHandFontId(char.handwriting)) return char;
  const { signatureImage: _signatureImage, ...rest } = char;
  if (isOwnHandFontId(rest.handwriting)) delete rest.handwriting;
  return rest;
}

/** 角色卡只帶內建筆跡的 id；簽名圖、自己匯入的字型不匯出也不收別人的。沒有就不帶欄位，覆蓋匯入時才不會洗掉手機上原有的。 */
function handwritingField(src: { handwriting?: unknown }): Pick<Character, "handwriting"> {
  const handwriting = typeof src.handwriting === "string" ? src.handwriting.trim().slice(0, 40) : "";
  return handwriting && !isOwnHandFontId(handwriting) ? { handwriting } : {};
}

/** extra：額外放進卡裡的欄位（例：worldBooks 掛載的世界書）。 */
export function exportCharacterAsJson(char: Character, extra?: Record<string, unknown>): Promise<DownloadResult> {
  const payload = {
    schema: "ai_phone_character",
    schema_version: "1.0",
    name: char.name,
    description: char.persona,
    personality: char.personality || "",
    avatar: char.avatar ?? "none",
    tags: char.tags || [],
    wechatID: char.wechatID || "",
    timeZone: char.timeZone || "",
    polaroidStyle: char.polaroidStyle ?? 0,
    polaroidSize: char.polaroidSize || "random",
    polaroidImageX: char.polaroidImageX ?? 50,
    polaroidImageY: char.polaroidImageY ?? 50,
    polaroidImageZoom: char.polaroidImageZoom ?? 1,
    ...handwritingField(char),
    ...exampleDialogueField(char),
    ...(extra ?? {}),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  return triggerDownload(blob, `${sanitizeFilename(char.name)}.json`);
}

export type CharacterImportData = Omit<
  Character,
  "id" | "createdAt" | "updatedAt"
>;

export function parseCharacterFromJson(
  text: string
): CharacterImportData | null {
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;

    // Helper: validate avatar — only accept data-URLs and http(s) URLs
    function validAvatar(v: unknown): string | null {
      if (typeof v !== "string" || !v.trim()) return null;
      const s = v.trim();
      if (s === "none") return null;
      if (s.startsWith("data:") || s.startsWith("http://") || s.startsWith("https://")) return s;
      return null;
    }

    const isExternalCard = typeof obj.spec === "string" && obj.spec.startsWith("chara_card");
    const src = ((obj.schema === "ai_phone_character" || isExternalCard) && typeof obj.data === "object" && obj.data !== null)
      ? obj.data as Record<string, unknown>
      : obj;

    // 開場白、場景不收，也不塞進人設；結果裡由 cardSkippedNotes 說明
    // 只認文字和數字，空白的跳過
    const firstText = (...values: unknown[]) =>
      values.map(v => typeof v === "string" || typeof v === "number" ? String(v) : "").find(v => v.trim()) ?? "";
    const name = firstText(src.name);
    const persona = firstText(src.description, src.persona);
    // 沒名字也沒人設：不是角色卡
    if (!name && !persona) return null;

    const polaroidStyle = typeof src.polaroidStyle === "number" && Number.isFinite(src.polaroidStyle)
      ? Math.max(0, Math.min(4, Math.round(src.polaroidStyle)))
      : undefined;
    const polaroidSize = src.polaroidSize === "small" || src.polaroidSize === "medium" || src.polaroidSize === "large"
      ? src.polaroidSize
      : "random" as const;
    const polaroidImageX = typeof src.polaroidImageX === "number" && Number.isFinite(src.polaroidImageX)
      ? Math.max(0, Math.min(100, src.polaroidImageX))
      : undefined;
    const polaroidImageY = typeof src.polaroidImageY === "number" && Number.isFinite(src.polaroidImageY)
      ? Math.max(0, Math.min(100, src.polaroidImageY))
      : undefined;
    const polaroidImageZoom = typeof src.polaroidImageZoom === "number" && Number.isFinite(src.polaroidImageZoom)
      ? Math.max(1, Math.min(3, src.polaroidImageZoom))
      : undefined;

    return {
      name,
      persona,
      avatar: validAvatar(src.avatar),
      personality: typeof src.personality === "string" && src.personality.trim() ? src.personality : undefined,
      tags: Array.isArray(src.tags) ? src.tags.map(String) : [],
      wechatID: typeof src.wechatID === "string" && src.wechatID.trim() ? src.wechatID : undefined,
      timeZone: normalizeTimeZone(src.timeZone ?? src.timezone ?? src.time_zone),
      polaroidStyle,
      polaroidSize,
      polaroidImageX,
      polaroidImageY,
      polaroidImageZoom,
      ...handwritingField(src),
      ...exampleDialogueField(src),
    };
  } catch {
    return null;
  }
}

// ── PNG import/export ────────────────────────────────

function readPngTextChunk(u8: Uint8Array, keyword: string): string | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (u8[i] !== sig[i]) return null;
  }

  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let offset = 8;

  while (offset + 12 <= u8.length) {
    const length = dv.getUint32(offset);
    const type = String.fromCharCode(
      u8[offset + 4],
      u8[offset + 5],
      u8[offset + 6],
      u8[offset + 7]
    );

    if (type === "tEXt") {
      const data = u8.subarray(offset + 8, offset + 8 + length);
      let sep = -1;
      for (let i = 0; i < data.length; i++) {
        if (data[i] === 0) {
          sep = i;
          break;
        }
      }
      if (sep >= 0) {
        const kw = new TextDecoder().decode(data.subarray(0, sep));
        if (kw === keyword) {
          // tEXt 文本是 latin1 編碼
          return new TextDecoder("latin1").decode(data.subarray(sep + 1));
        }
      }
    } else if (type === "iTXt") {
      const data = u8.subarray(offset + 8, offset + 8 + length);
      let pos = 0;
      while (pos < data.length && data[pos] !== 0) pos++;
      const kw = new TextDecoder().decode(data.subarray(0, pos));
      if (kw === keyword) {
        pos++; // skip null
        const compressionFlag = data[pos++];
        pos++; // compression method
        while (pos < data.length && data[pos] !== 0) pos++;
        pos++; // lang tag null
        while (pos < data.length && data[pos] !== 0) pos++;
        pos++; // translated keyword null
        if (compressionFlag === 0) {
          return new TextDecoder().decode(data.subarray(pos));
        }
      }
    }

    offset += 12 + length;
  }

  return null;
}

/** PNG 角色卡內嵌的原始 JSON 字串；沒有就回傳 null。 */
export function readCharacterJsonFromPng(buffer: ArrayBuffer): string | null {
  const u8 = new Uint8Array(buffer);
  // chara 是外部角色卡的欄位：跟外部 .json 走同一套
  const charaBase64 = readPngTextChunk(u8, "ai_phone_character") ?? readPngTextChunk(u8, "chara");
  if (!charaBase64) return null;
  try {
    return decodeURIComponent(escape(atob(charaBase64)));
  } catch {
    return null;
  }
}

export function parseCharacterFromPng(
  buffer: ArrayBuffer
): CharacterImportData | null {
  const json = readCharacterJsonFromPng(buffer);
  return json === null ? null : parseCharacterFromJson(json);
}

// ── CRC32 ────────────────────────────────────────────

let _crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (_crcTable) return _crcTable;
  _crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    _crcTable[n] = c;
  }
  return _crcTable;
}

function crc32(buf: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildPngTextChunk(keyword: string, text: string): Uint8Array {
  const kwBytes = new TextEncoder().encode(keyword);
  // base64 是純 ASCII，用 latin1 儲存
  const textBytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) textBytes[i] = text.charCodeAt(i);
  const dataLen = kwBytes.length + 1 + textBytes.length;
  const typeBytes = new TextEncoder().encode("tEXt");

  const crcInput = new Uint8Array(4 + dataLen);
  crcInput.set(typeBytes, 0);
  crcInput.set(kwBytes, 4);
  crcInput[4 + kwBytes.length] = 0;
  crcInput.set(textBytes, 4 + kwBytes.length + 1);
  const crcVal = crc32(crcInput);

  const chunk = new Uint8Array(4 + 4 + dataLen + 4);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, dataLen);
  chunk.set(typeBytes, 4);
  chunk.set(kwBytes, 8);
  chunk[8 + kwBytes.length] = 0;
  chunk.set(textBytes, 8 + kwBytes.length + 1);
  dv.setUint32(4 + 4 + dataLen, crcVal);
  return chunk;
}

function injectPngTextChunk(pngBytes: Uint8Array, chunk: Uint8Array): Uint8Array {
  // 在 IHDR 之後插入（偏移量 = 8簽名 + 4長度 + 4型別 + 13資料 + 4CRC = 33）
  const insertAt = 33;
  const result = new Uint8Array(pngBytes.length + chunk.length);
  result.set(pngBytes.subarray(0, insertAt), 0);
  result.set(chunk, insertAt);
  result.set(pngBytes.subarray(insertAt), insertAt + chunk.length);
  return result;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("圖片處理失敗，換一張再試"));
        return;
      }
      blob.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)), reject);
    }, "image/png");
  });
}

function drawInitialsAvatar(ctx: CanvasRenderingContext2D, name: string): void {
  ctx.fillStyle = "#7a6080";
  ctx.fillRect(0, 0, 400, 400);
  ctx.fillStyle = "rgba(255,255,255,0.18)";
  ctx.beginPath();
  ctx.arc(200, 200, 185, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 160px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(firstChar(name) || "?", 200, 210);
}

async function avatarToPngBytes(avatar: string | null, name: string): Promise<Uint8Array> {
  if (avatar) {
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("這個瀏覽器現在沒辦法處理圖片，重開 App 再試"));
            return;
          }
          ctx.drawImage(img, 0, 0);
          canvasToPngBytes(canvas).then(resolve).catch(reject);
        };
        img.onerror = reject;
        img.src = avatar;
      });
    } catch {
      // Fallback below
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 400;
  const ctx = canvas.getContext("2d")!;
  drawInitialsAvatar(ctx, name);
  return canvasToPngBytes(canvas);
}

export async function exportCharacterAsPng(char: Character, extra?: Record<string, unknown>): Promise<DownloadResult> {
  const payload = {
    schema: "ai_phone_character",
    schema_version: "1.0",
    name: char.name,
    description: char.persona,
    personality: char.personality || "",
    avatar: "none",
    tags: char.tags || [],
    wechatID: char.wechatID || "",
    timeZone: char.timeZone || "",
    ...handwritingField(char),
    ...exampleDialogueField(char),
    ...(extra ?? {}),
  };
  const jsonStr = JSON.stringify(payload);
  const base64 = btoa(unescape(encodeURIComponent(jsonStr)));

  const pngBytes = await avatarToPngBytes(char.avatar, char.name);
  const textChunk = buildPngTextChunk("ai_phone_character", base64);
  const finalBytes = injectPngTextChunk(pngBytes, textChunk);

  const blob = new Blob([finalBytes.buffer as ArrayBuffer], { type: "image/png" });
  return triggerDownload(blob, `${sanitizeFilename(char.name)}.png`);
}

// ── 工具函式 ─────────────────────────────────────────

function sanitizeFilename(name: string): string {
  return (name || "角色").replace(/[/\\:*?"<>|]/g, "_").slice(0, 60);
}

async function triggerDownload(blob: Blob, filename: string): Promise<DownloadResult> {
  const { downloadFile } = await import("./download-utils");
  return downloadFile(blob, filename);
}

const sameValue = (a: unknown, b: unknown): boolean => a === b || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

/**
 * 把畫面上的改動（base → mine）套到最新存著的清單：只動這裡真的改過的角色和欄位。
 * 別處在這段時間存的、新增的、刪掉的都照最新的，不會被畫面手上的舊清單蓋回去。
 */
export function mergeCharacterEdits(base: Character[], mine: Character[], latest: Character[], cleared = false): Character[] {
  // 讀到空的可能是剛好讀不出來：照畫面上的，不當成全部被刪；確定是別處刪光的（cleared）才照空的
  if (latest === base || (latest.length === 0 && !cleared)) return mine;
  const was = new Map(base.map(c => [c.id, c])), edited = new Map(mine.map(c => [c.id, c])), there = new Set(latest.map(c => c.id));
  const kept = latest.flatMap(now => {
    const before = was.get(now.id), after = edited.get(now.id);
    if (!after) return before ? [] : [now];
    if (!before) return [after];
    if (after === before) return [now];
    const next = { ...now } as Record<string, unknown>;
    const from = before as Record<string, unknown>, to = after as Record<string, unknown>;
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) if (!sameValue(from[key], to[key])) next[key] = to[key];
    return [next as Character];
  });
  return [...kept, ...mine.filter(c => !there.has(c.id) && !was.has(c.id))];
}
