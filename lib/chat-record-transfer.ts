import {
  CHAT_MESSAGE_PUSHED_EVENT,
  loadChatMessages,
  bulkUpsertImportedMessages,
  type ChatMessage,
  type ChatSession,
} from "./chat-storage";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "./chat-asset-storage";
import { isMediaStoreRef, loadMediaBlob, storeMediaBlob } from "./media-cache-storage";

type EmbeddedMedia = {
  kind: "media-store" | "image-asset";
  dataUrl: string;
};

type ChatRecordFile = {
  type: "float-chat-records";
  version: 1;
  exportedAt: string;
  session: {
    id: string;
    contactId: string;
    name: string;
    isGroup: boolean;
  };
  messages: ChatMessage[];
  media: Record<string, EmbeddedMedia>;
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error("媒體讀取失敗"));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: match[1] || "application/octet-stream" });
  } catch {
    return null;
  }
}

function collectMessageMediaCandidates(messages: ChatMessage[]): Array<{ ref: string; kind: EmbeddedMedia["kind"] }> {
  const candidates = new Map<string, EmbeddedMedia["kind"]>();
  for (const message of messages) {
    const direct = message.mediaUrl;
    if (direct && isMediaStoreRef(direct)) candidates.set(direct, "media-store");
    const generated = message.mediaData?.imageGenerationMediaRef;
    if (generated && isMediaStoreRef(generated)) candidates.set(generated, "media-store");
    const imageAsset = message.mediaData?.xiaohongshuImageAssetId;
    if (imageAsset && !imageAsset.startsWith("http") && !imageAsset.startsWith("data:")) {
      candidates.set(imageAsset, "image-asset");
    }
  }
  return [...candidates].map(([ref, kind]) => ({ ref, kind }));
}

function replaceDeep(value: unknown, replacements: Map<string, string>): unknown {
  if (typeof value === "string") return replacements.get(value) || value;
  if (Array.isArray(value)) return value.map((item) => replaceDeep(item, replacements));
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    output[key] = replaceDeep(entry, replacements);
  }
  return output;
}

function isValidMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<ChatMessage>;
  return typeof message.id === "string"
    && typeof message.sessionId === "string"
    && typeof message.role === "string"
    && typeof message.content === "string"
    && typeof message.createdAt === "string";
}

export async function createChatRecordExport(session: ChatSession, name: string): Promise<Blob> {
  const messages = loadChatMessages(session.id).map((message) => {
    const clone = JSON.parse(JSON.stringify(message)) as ChatMessage;
    delete clone.isTyping;
    return clone;
  });
  const media: Record<string, EmbeddedMedia> = {};
  for (const candidate of collectMessageMediaCandidates(messages)) {
    if (candidate.kind === "media-store") {
      const stored = await loadMediaBlob(candidate.ref).catch(() => null);
      if (stored) media[candidate.ref] = { kind: candidate.kind, dataUrl: await blobToDataUrl(stored.blob) };
    } else {
      const dataUrl = await getChatImageFromIndexedDB(candidate.ref).catch(() => null);
      if (dataUrl) media[candidate.ref] = { kind: candidate.kind, dataUrl };
    }
  }
  const payload: ChatRecordFile = {
    type: "float-chat-records",
    version: 1,
    exportedAt: new Date().toISOString(),
    session: {
      id: session.id,
      contactId: session.contactId,
      name,
      isGroup: session.isGroup === true,
    },
    messages,
    media,
  };
  return new Blob([JSON.stringify(payload)], { type: "application/json" });
}

export async function importChatRecordFile(
  file: File,
  targetSession: ChatSession,
): Promise<{ inserted: number; skipped: number; mediaRestored: number }> {
  const parsed = JSON.parse(await file.text()) as Partial<ChatRecordFile>;
  if (parsed.type !== "float-chat-records" || parsed.version !== 1 || !Array.isArray(parsed.messages)) {
    throw new Error("不是有效的 Float 聊天記錄檔案");
  }
  if (parsed.messages.length > 100_000) throw new Error("聊天記錄超過 100000 條，請拆分後再匯入");

  const mediaReplacements = new Map<string, string>();
  let mediaRestored = 0;
  for (const [oldRef, entry] of Object.entries(parsed.media || {})) {
    if (!entry || typeof entry !== "object" || typeof entry.dataUrl !== "string") continue;
    const blob = dataUrlToBlob(entry.dataUrl);
    if (!blob) continue;
    const nextRef = entry.kind === "image-asset"
      ? await saveChatImageToIndexedDB(blob)
      : await storeMediaBlob(
          blob,
          blob.type || "application/octet-stream",
          blob.type.startsWith("image/") ? "image" : blob.type.startsWith("audio/") ? "audio" : blob.type.startsWith("video/") ? "video" : "file",
        );
    mediaReplacements.set(oldRef, nextRef);
    mediaRestored += 1;
  }

  const validMessages = parsed.messages.filter(isValidMessage);
  const sourceSessionId = parsed.session?.id || "";
  const idReplacements = new Map<string, string>();
  for (const message of validMessages) {
    const nextId = sourceSessionId === targetSession.id
      ? message.id
      : `import_${targetSession.id}_${message.id}`;
    idReplacements.set(message.id, nextId);
  }
  const allReplacements = new Map([...mediaReplacements, ...idReplacements]);
  const baseOrder = loadChatMessages(targetSession.id).length;
  let skipped = parsed.messages.length - validMessages.length;
  // 先在記憶體裡一次性完成全部欄位的改寫（媒體引用、訊息 ID、目標會話、
  // 順序號），再交給批次介面統一落庫。舊的逐條 upsert 路徑每條訊息都會
  // 觸發全量會話預覽重算並對 sessions 表排隊一次 clear+bulkPut，幾千條
  // 記錄就會凍結主執行緒、堆積上千個清表事務——那是匯入後「資料被清空、
  // 小手機變成初始狀態」的直接來源。
  const prepared = validMessages.map((source, index) => {
    const replaced = replaceDeep(source, allReplacements) as ChatMessage;
    return {
      ...replaced,
      id: idReplacements.get(source.id) || source.id,
      sessionId: targetSession.id,
      order: baseOrder + index,
      status: source.status || "sent",
    };
  });
  let inserted = 0;
  try {
    const result = await bulkUpsertImportedMessages(prepared);
    inserted = result.insertedCount;
    skipped += result.skippedCount;
  } catch (error) {
    // 落庫失敗必須如實丟擲（批次寫入按塊提交，重試時已寫入的部分會被
    // 自動去重跳過），絕不能吞掉錯誤讓使用者以為匯入成功、重啟後資料消失。
    throw new Error(`聊天記錄寫入本地資料庫失敗（已寫入的部分在重試時會自動跳過）：${
      error instanceof Error ? error.message : String(error)
    }`);
  }
  if (inserted > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: targetSession.id } }));
    window.dispatchEvent(new CustomEvent(CHAT_MESSAGE_PUSHED_EVENT, { detail: { imported: true, sessionId: targetSession.id } }));
  }
  return { inserted, skipped, mediaRestored };
}
