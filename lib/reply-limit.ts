// lib/reply-limit.ts — 有些主動訊息不是什麼都能帶：群聊後私下找她只留打字的，隨機找你另外可以帶一張照片。
// 本機、雲端拉回、關掉後接回來都用這一份，留下的才會一樣。
import type { ParsedMessagePart } from "./rich-message-parser";

/** words：打字、貼圖、引用；photo：再加最多一張照片（多 1 次生圖） */
export type ReplyLimit = "words" | "photo";

export function limitParts(parts: readonly ParsedMessagePart[], limit: ReplyLimit | undefined): ParsedMessagePart[] {
  let photos = limit === "photo" ? 1 : 0;
  return parts.filter(part => !limit || !part.mediaType || part.mediaType === "sticker" || part.mediaType === "quote" || (part.mediaType === "image" && photos-- > 0));
}

/** 沒留下的照片，原文也拿掉：不然套顯示規則時會照原文再畫出來 */
export function rawWithoutExtraPhotos(raw: string, limit: ReplyLimit | undefined): string {
  if (!limit) return raw;
  let photos = limit === "photo" ? 1 : 0;
  return raw.replace(/[\[［]\s*照片\s*[:：][^\]］]*[\]］]/g, tag => photos-- > 0 ? tag : "").replace(/\n{3,}/g, "\n\n").trim();
}
