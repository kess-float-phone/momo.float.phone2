"use client";

import { hydrateKvDb, isKvHydrated } from "./kv-db";
import { chatDb } from "./chat-db";
import type { ChatMessage } from "./chat-storage";
import { estimateValueBytes } from "./data-management/serializers";
import { collectRoomImageRefs, listDwellingLayouts, saveDwellingLayout } from "./dwelling-storage";
import {
  cleanChatMedia,
  cleanChatXiaohongshuShareImage,
  cleanupOrphanThemeAssets,
  isChatImageMessage,
  isChatXiaohongshuShareImage,
  listThemeAssetSummaries,
  mediaRefsStillUsed,
  scanAllStorageStrings,
  scannableSlice,
} from "./media-maintenance";
import {
  deleteMediaRef,
  isMediaStoreRef,
  listMediaCacheSummaries,
  loadMediaBlob,
  MEDIA_STORE_PROTOCOL,
} from "./media-cache-storage";
import { momentsDb } from "./moments-db";
import { hydrateMomentsStorage, updateMomentPost } from "./moments-storage";
import { deleteTrack, getAudioBlob, loadAllTracks } from "./music-storage";
import { deleteRawFile, hydrateReadingStorage, listRawFileSummaries, loadBooks } from "./reading-storage";
import { loadXiaohongshuState, saveXiaohongshuState } from "./xiaohongshu-storage";

/**
 * 「儲存空間」引擎：把本機佔用按使用者能看懂的內容類別統計出來，並支援
 * 逐類清理（聊天類可按時間保留最近 N 天）。
 *
 * 邊界（產品約定）：
 * - 只統計/清理使用者自己產生的資料。任何清了之後要從站點重新下載的內容
 *   （內建 3D 世界模型、內建素材等）一律不出現在這裡——重新拉取燒的是
 *   站點的流量額度。
 * - 清理動作全部走各業務模組自己的寫路徑（同步記憶體快取），清完不需要
 *   重啟應用。
 */

export type StorageCategoryId =
  | "chat_images"
  | "chat_voice"
  | "chat_media_files"
  | "moments_images"
  | "xiaohongshu_images"
  | "local_music"
  | "dwelling_images"
  | "theme_assets"
  | "reading_raw_files"
  | "orphan_media";

export type StorageCategoryStat = {
  id: StorageCategoryId;
  label: string;
  description: string;
  bytes: number;
  count: number;
  /** 支援「保留最近 N 天」粒度（按內容建立/最近使用時間） */
  supportsKeepDays: boolean;
};

export type StorageClearResult = {
  cleared: number;
  freedBytes: number;
  /** 沒刪成的有幾項；原本的還在 */
  failed?: number;
};

const MEDIA_CACHE_DB = "AiPhoneMediaCacheDB";
// 剛寫入還沒被引用方儲存的媒體（如生成中的圖片）不能當孤兒刪掉。
const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

const CATEGORY_META: Record<StorageCategoryId, { label: string; description: string; supportsKeepDays: boolean }> = {
  chat_images: {
    label: "聊天圖片",
    description: "聊天裡收發和 AI 生成的圖片。清理後聊天文字保留，原本放圖片的地方會寫明是為了省空間清掉的。",
    supportsKeepDays: true,
  },
  chat_voice: {
    label: "語音訊息",
    description: "聊天裡的語音條和音訊檔案。清理後氣泡保留但無法再播放。",
    supportsKeepDays: true,
  },
  chat_media_files: {
    label: "聊天影片與檔案",
    description: "聊天裡收發的影片和其他檔案。清理後無法再開啟。",
    supportsKeepDays: true,
  },
  moments_images: {
    label: "朋友圈圖片",
    description: "朋友圈帖子裡的真實圖片。清理後帖子和文字保留。",
    supportsKeepDays: true,
  },
  xiaohongshu_images: {
    label: "小紅書圖片",
    description: "小紅書筆記裡的真實圖片。清理後筆記文字保留。",
    supportsKeepDays: true,
  },
  local_music: {
    label: "本機音樂",
    description: "匯入的本地音樂檔案（不含線上音樂）。清理後需重新匯入。",
    supportsKeepDays: true,
  },
  dwelling_images: {
    label: "棲所房間圖",
    description: "棲所生成的房間效果圖。清理後可以在棲所裡重新生成。",
    supportsKeepDays: false,
  },
  theme_assets: {
    label: "主題素材",
    description: "桌布、字型、圖示等素材總佔用。清理只刪除確定無引用的舊素材，正在使用的不受影響。",
    supportsKeepDays: false,
  },
  reading_raw_files: {
    label: "閱讀原始檔案",
    description: "TXT/EPUB 匯入後的原始檔案（章節已單獨入庫，刪除不影響閱讀）。PDF 需要原文才能閱讀，會自動保留。",
    supportsKeepDays: false,
  },
  orphan_media: {
    label: "殘留媒體",
    description: "沒有任何內容引用的遺留媒體檔案，可以放心清理。",
    supportsKeepDays: false,
  },
};

function makeStat(id: StorageCategoryId, bytes: number, count: number): StorageCategoryStat {
  return { id, ...CATEGORY_META[id], bytes, count };
}

// ── 聊天媒體歸類 ──

type ChatMediaClass = "image" | "voice" | "file";

function chatMediaClass(message: ChatMessage): ChatMediaClass | null {
  if (isChatXiaohongshuShareImage(message)) return "image";
  if (isChatImageMessage(message)) {
    return message.mediaUrl || message.mediaData?.imageGenerationMediaRef ? "image" : null;
  }
  // 只留封面的影片沒有本體，抽出來的畫面照樣清得掉
  if (message.mediaData?.videoFrames?.length) return "file";
  if (!message.mediaUrl) return null;
  const fileType = message.mediaData?.fileType;
  if (message.mediaType === "audio" || (message.mediaType === "media_file" && fileType === "audio")) return "voice";
  if (message.mediaType === "video" || (message.mediaType === "media_file" && (fileType === "video" || fileType === "file"))) return "file";
  return null;
}

/** 同步版媒體尺寸：media-store 引用查摘要表（不載入 blob），dataURL 按字串估算。
 *  統計路徑必須保持"游標逐條 + 零 blob 載入"，否則重度使用者（訊息表裡帶
 *  語音 dataURL 音訊）會在進入資料管理時整頁 OOM 閃退。 */
function mediaRefBytes(ref: string | undefined, seen: Set<string>, mediaBytesById: Map<string, number>): number {
  if (!ref || seen.has(ref)) return 0;
  seen.add(ref);
  if (isMediaStoreRef(ref)) {
    return mediaBytesById.get(ref.slice(MEDIA_STORE_PROTOCOL.length)) ?? 0;
  }
  if (ref.startsWith("data:")) return estimateValueBytes(ref);
  return 0;
}

function chatMessageMediaBytes(
  message: ChatMessage,
  themeBytesById: Map<string, number>,
  mediaBytesById: Map<string, number>,
  seen = new Set<string>(),
): number {
  let bytes = 0;
  bytes += mediaRefBytes(message.mediaUrl, seen, mediaBytesById);
  bytes += mediaRefBytes(message.mediaData?.imageGenerationMediaRef, seen, mediaBytesById);
  for (const ref of [message.mediaData?.videoCover, ...(message.mediaData?.videoFrames ?? [])]) bytes += mediaRefBytes(ref, seen, mediaBytesById);
  const assetId = message.mediaData?.xiaohongshuImageAssetId;
  if (assetId) bytes += themeBytesById.get(assetId) ?? 0;
  return bytes;
}

// ── 孤兒媒體判定（全儲存引用掃描，安全性與「清理未引用主題素材」同構） ──

const MEDIA_ID_RE = /mc_\d+_[a-z0-9]+/g;

/** 多圖貼文的圖都在陣列裡，第一張另外也存在單圖欄 */
const noteImageIds = (note: { imageAssetId?: string; imageAssetIds?: string[] }): string[] =>
  [...new Set([...(note.imageAssetIds ?? []), ...(note.imageAssetId ? [note.imageAssetId] : [])])];

async function collectOrphanMedia(): Promise<Array<{ id: string; bytes: number }>> {
  // 還沒讀好、或有一個庫打不開，都不能判斷誰沒人在用
  await hydrateKvDb().catch(() => undefined);
  if (!isKvHydrated()) throw new Error("手機資料還沒讀完，先不清，等一下再試");
  const summaries = await listMediaCacheSummaries();
  if (summaries.length === 0) return [];
  const known = new Set(summaries.map((item) => item.id));
  const referenced = new Set<string>();
  await scanAllStorageStrings((raw) => {
    if (!raw.includes("mc_")) return;
    const value = scannableSlice(raw);
    MEDIA_ID_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MEDIA_ID_RE.exec(value)) !== null) {
      if (known.has(match[0])) referenced.add(match[0]);
    }
  }, [MEDIA_CACHE_DB]);
  const now = Date.now();
  return summaries
    .filter((item) => !referenced.has(item.id) && now - item.createdAt >= ORPHAN_GRACE_MS)
    .map((item) => ({ id: item.id, bytes: item.bytes }));
}

// ── 掃描 ──

export async function scanStorageSpace(onProgress?: (detail: string) => void): Promise<StorageCategoryStat[]> {
  const stats: StorageCategoryStat[] = [];

  onProgress?.("統計主題素材…");
  const themeSummaries = await listThemeAssetSummaries().catch(() => []);
  const themeBytesById = new Map(themeSummaries.map((item) => [item.id, item.bytes] as const));
  stats.push(makeStat("theme_assets", themeSummaries.reduce((sum, item) => sum + item.bytes, 0), themeSummaries.length));

  onProgress?.("統計聊天媒體…");
  const mediaSummaries = await listMediaCacheSummaries().catch(() => []);
  const mediaBytesById = new Map(mediaSummaries.map((item) => [item.id, item.bytes] as const));
  const chatTotals: Record<ChatMediaClass, { bytes: number; count: number }> = {
    image: { bytes: 0, count: 0 },
    voice: { bytes: 0, count: 0 },
    file: { bytes: 0, count: 0 },
  };
  /** 已經算過的檔案：同一張圖在兩則訊息裡只佔一份空間 */
  const counted = new Set<string>();
  // 游標逐條：不再 toArray() 把整張訊息表二次搬進記憶體（啟動水合已有一份全量快取，
  // 語音條的 dataURL 音訊動輒數 MB，重度使用者曾因此進資料管理頁即 OOM 閃退）
  await chatDb.messages.each((message) => {
    const kind = chatMediaClass(message);
    if (!kind) return;
    const bytes = chatMessageMediaBytes(message, themeBytesById, mediaBytesById);
    if (bytes <= 0) return;
    const refs = [message.mediaUrl, message.mediaData?.imageGenerationMediaRef].filter((ref): ref is string => Boolean(ref) && isMediaStoreRef(ref!));
    chatTotals[kind].bytes += chatMessageMediaBytes(message, themeBytesById, mediaBytesById, new Set(refs.filter((ref) => counted.has(ref))));
    refs.forEach((ref) => counted.add(ref));
    chatTotals[kind].count += 1;
  }).catch(() => undefined);
  stats.push(makeStat("chat_images", chatTotals.image.bytes, chatTotals.image.count));
  stats.push(makeStat("chat_voice", chatTotals.voice.bytes, chatTotals.voice.count));
  stats.push(makeStat("chat_media_files", chatTotals.file.bytes, chatTotals.file.count));

  onProgress?.("統計朋友圈圖片…");
  await hydrateMomentsStorage().catch(() => undefined);
  let momentsBytes = 0;
  let momentsCount = 0;
  // 同聊天：游標逐條，避免整表二次進記憶體
  await momentsDb.posts.each((post) => {
    if (!post.photoUrl) return;
    const assetId = themeAssetIdFromUrl(post.photoUrl);
    const bytes = assetId
      ? themeBytesById.get(assetId) ?? 0
      : mediaRefBytes(post.photoUrl, new Set(), mediaBytesById);
    if (bytes <= 0) return;
    momentsBytes += bytes;
    momentsCount += 1;
  }).catch(() => undefined);
  stats.push(makeStat("moments_images", momentsBytes, momentsCount));

  onProgress?.("統計小紅書圖片…");
  const xhsState = loadXiaohongshuState();
  let xhsBytes = 0;
  let xhsCount = 0;
  for (const note of xhsState.notes) {
    const bytes = noteImageIds(note).reduce((sum, id) => sum + (themeBytesById.get(id) ?? 0), 0);
    if (bytes <= 0) continue;
    xhsBytes += bytes;
    xhsCount += 1;
  }
  stats.push(makeStat("xiaohongshu_images", xhsBytes, xhsCount));

  onProgress?.("統計本機音樂…");
  const tracks = await loadAllTracks().catch(() => []);
  let musicBytes = 0;
  let musicCount = 0;
  for (const track of tracks) {
    if (track.id.startsWith("netease_")) continue;
    const blob = await getAudioBlob(track.id).catch(() => null);
    if (!blob) continue;
    musicBytes += blob.size;
    musicCount += 1;
  }
  stats.push(makeStat("local_music", musicBytes, musicCount));

  onProgress?.("統計棲所房間圖…");
  const layouts = await listDwellingLayouts();
  let dwellingBytes = 0;
  let dwellingCount = 0;
  for (const { layout } of layouts) {
    for (const ref of collectRoomImageRefs(layout)) {
      const stored = await loadMediaBlob(ref).catch(() => null);
      if (!stored) continue;
      dwellingBytes += stored.blob.size;
      dwellingCount += 1;
    }
  }
  stats.push(makeStat("dwelling_images", dwellingBytes, dwellingCount));

  onProgress?.("統計閱讀原始檔案…");
  const deletableRawFiles = await listDeletableRawFiles().catch(() => []);
  stats.push(makeStat(
    "reading_raw_files",
    deletableRawFiles.reduce((sum, item) => sum + item.bytes, 0),
    deletableRawFiles.length,
  ));

  onProgress?.("掃描殘留媒體（全庫引用檢查，需要一點時間）…");
  const orphans = await collectOrphanMedia().catch(() => []);
  stats.push(makeStat("orphan_media", orphans.reduce((sum, item) => sum + item.bytes, 0), orphans.length));

  return stats.sort((a, b) => b.bytes - a.bytes);
}

function themeAssetIdFromUrl(value: string | undefined): string | null {
  if (!value?.startsWith("asset://")) return null;
  return value.slice("asset://".length).trim() || null;
}

// ── 清理 ──

function cutoffMs(keepDays?: number): number {
  if (!keepDays || keepDays <= 0) return Number.POSITIVE_INFINITY; // 全部清理
  return Date.now() - keepDays * 24 * 60 * 60 * 1000;
}

function isBeforeCutoff(iso: string | undefined, cutoff: number): boolean {
  if (cutoff === Number.POSITIVE_INFINITY) return true;
  if (!iso) return true; // 沒有時間戳的按最舊算
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed <= cutoff; // 時間看不懂的不當成過期
}

async function clearChatCategory(kind: ChatMediaClass, keepDays?: number): Promise<StorageClearResult> {
  const cutoff = cutoffMs(keepDays);
  const nowIso = new Date().toISOString();
  const messages = await chatDb.messages.toArray();
  const chosen = (message: ChatMessage) => chatMediaClass(message) === kind && isBeforeCutoff(message.createdAt, cutoff);
  const stillUsed = mediaRefsStillUsed(messages, chosen);
  let failed = 0;
  let cleared = 0;
  let freedBytes = 0;
  let strippedThemeAssetRefs = false;
  for (const message of messages) {
    if (!chosen(message)) continue;
    try {
      const shared = kind === "image" && isChatXiaohongshuShareImage(message);
      const freed = shared ? await cleanChatXiaohongshuShareImage(message, nowIso) : await cleanChatMedia(message, nowIso, stillUsed);
      if (shared) strippedThemeAssetRefs = true;
      if (freed === null) continue;
      freedBytes += freed;
      cleared += 1;
    } catch {
      failed += 1;
    }
  }
  // 小紅書分享圖存在主題素材庫裡，剝掉引用後立刻回收孤兒素材，讓釋放真實發生。
  if (strippedThemeAssetRefs) {
    const orphan = await cleanupOrphanThemeAssets().catch(() => ({ deletedAssets: 0, freedBytes: 0 }));
    freedBytes += orphan.freedBytes;
  }
  return { cleared, freedBytes, failed };
}

async function clearMomentsImages(keepDays?: number): Promise<StorageClearResult> {
  const cutoff = cutoffMs(keepDays);
  const nowIso = new Date().toISOString();
  await hydrateMomentsStorage().catch(() => undefined);
  const posts = await momentsDb.posts.toArray();
  let failed = 0;
  let cleared = 0;
  let freedBytes = 0;
  let strippedThemeAssetRefs = false;
  for (const post of posts) {
    if (!post.photoUrl) continue;
    if (!isBeforeCutoff(post.createdAt, cutoff)) continue;
    const updated = updateMomentPost(post.id, { photoUrl: undefined, photoCleanedAt: nowIso });
    if (!updated) continue;
    try { await momentsDb.posts.put(updated); } catch { failed += 1; continue; }
    if (themeAssetIdFromUrl(post.photoUrl)) strippedThemeAssetRefs = true;
    else freedBytes += estimateValueBytes(post.photoUrl);
    cleared += 1;
  }
  if (strippedThemeAssetRefs) {
    const orphan = await cleanupOrphanThemeAssets().catch(() => ({ deletedAssets: 0, freedBytes: 0 }));
    freedBytes += orphan.freedBytes;
  }
  if (cleared > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("moments-updated"));
  }
  return { cleared, freedBytes, failed };
}

async function clearXiaohongshuImages(keepDays?: number): Promise<StorageClearResult> {
  const cutoff = cutoffMs(keepDays);
  const nowIso = new Date().toISOString();
  let state = loadXiaohongshuState();
  let cleared = 0;
  for (const note of state.notes) {
    if (noteImageIds(note).length === 0) continue;
    if (!isBeforeCutoff(note.createdAt, cutoff)) continue;
    state = {
      ...state,
      notes: state.notes.map((item) => (item.id === note.id
        ? { ...item, imageAssetId: undefined, imageAssetIds: undefined, imageCleanedAt: nowIso, updatedAt: nowIso }
        : item)),
    };
    cleared += 1;
  }
  let freedBytes = 0;
  if (cleared > 0) {
    saveXiaohongshuState(state);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("xiaohongshu-updated"));
    const orphan = await cleanupOrphanThemeAssets().catch(() => ({ deletedAssets: 0, freedBytes: 0 }));
    freedBytes = orphan.freedBytes;
  }
  return { cleared, freedBytes };
}

async function clearLocalMusic(keepDays?: number): Promise<StorageClearResult> {
  const cutoff = cutoffMs(keepDays);
  const tracks = await loadAllTracks();
  let failed = 0;
  let cleared = 0;
  let freedBytes = 0;
  for (const track of tracks) {
    if (track.id.startsWith("netease_")) continue;
    if (!isBeforeCutoff(track.lastPlayedAt || track.addedAt, cutoff)) continue;
    const blob = await getAudioBlob(track.id).catch(() => null);
    try { await deleteTrack(track.id); } catch { failed += 1; continue; }
    cleared += 1;
    freedBytes += blob?.size ?? 0;
  }
  if (cleared > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("music-library-updated"));
  }
  return { cleared, freedBytes, failed };
}

async function clearDwellingImages(): Promise<StorageClearResult> {
  const layouts = await listDwellingLayouts();
  let failed = 0;
  let cleared = 0;
  let freedBytes = 0;
  for (const { characterId, layout } of layouts) {
    const refs = collectRoomImageRefs(layout);
    if (refs.length === 0) continue;
    const gone = new Set<string>();
    for (const ref of refs) {
      const stored = await loadMediaBlob(ref).catch(() => null);
      try { await deleteMediaRef(ref); } catch { failed += 1; continue; }
      freedBytes += stored?.blob.size ?? 0;
      gone.add(ref);
      cleared += 1;
    }
    const nextLayout = {
      ...layout,
      rooms: layout.rooms.map((room) => (room.imageAssetId && gone.has(room.imageAssetId) ? { ...room, imageAssetId: undefined } : room)),
    };
    await saveDwellingLayout(characterId, nextLayout);
  }
  return { cleared, freedBytes, failed };
}

/** 可刪除的原始檔案 = 非 PDF 書的原件（TXT/EPUB 章節已入庫）+ 書已刪除的孤兒原件。
 *  PDF 的正文渲染和章節懶解析都要現讀原檔案，刪了書就打不開了，必須保留。 */
async function listDeletableRawFiles(): Promise<Array<{ bookId: string; bytes: number }>> {
  const [summaries] = await Promise.all([
    listRawFileSummaries(),
    hydrateReadingStorage(), // 書目讀不出來就丟錯：不知道哪些是 PDF，不能刪
  ]);
  if (summaries.length === 0) return [];
  const pdfBookIds = new Set(loadBooks().filter((book) => book.format === "pdf").map((book) => book.id));
  return summaries.filter((item) => !pdfBookIds.has(item.bookId));
}

async function clearReadingRawFiles(): Promise<StorageClearResult> {
  const deletable = await listDeletableRawFiles();
  let cleared = 0;
  let freedBytes = 0;
  for (const item of deletable) {
    try {
      await deleteRawFile(item.bookId);
    } catch {
      continue;
    }
    cleared += 1;
    freedBytes += item.bytes;
  }
  return { cleared, freedBytes };
}

async function clearOrphanMedia(): Promise<StorageClearResult> {
  const orphans = await collectOrphanMedia();
  let cleared = 0;
  let freedBytes = 0;
  for (const orphan of orphans) {
    // 單個刪除失敗不中斷整批，下次掃描還會看到它。
    try {
      await deleteMediaRef(`media-store://${orphan.id}`);
    } catch {
      continue;
    }
    cleared += 1;
    freedBytes += orphan.bytes;
  }
  return { cleared, freedBytes };
}

export async function clearStorageCategory(
  id: StorageCategoryId,
  options: { keepDays?: number } = {},
): Promise<StorageClearResult> {
  switch (id) {
    case "chat_images": return clearChatCategory("image", options.keepDays);
    case "chat_voice": return clearChatCategory("voice", options.keepDays);
    case "chat_media_files": return clearChatCategory("file", options.keepDays);
    case "moments_images": return clearMomentsImages(options.keepDays);
    case "xiaohongshu_images": return clearXiaohongshuImages(options.keepDays);
    case "local_music": return clearLocalMusic(options.keepDays);
    case "dwelling_images": return clearDwellingImages();
    case "theme_assets": {
      const result = await cleanupOrphanThemeAssets();
      return { cleared: result.deletedAssets, freedBytes: result.freedBytes };
    }
    case "reading_raw_files": return clearReadingRawFiles();
    case "orphan_media": return clearOrphanMedia();
  }
}
