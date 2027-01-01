// lib/memory-sent-notes.ts — 想起的記憶送出時要接在後面的說明（她後來改口、取消了）。只跟著這次想起來的那份走，不存檔。
import type { MemoryEntry } from "./memory-types";

type SentNote = { text: string; /** 是哪幾則訊息說的 */ from: string[]; /** 當時的原話：有別人在的場合不帶 */ quote?: string };
const notes = new WeakMap<MemoryEntry, SentNote>();
export const setSentNote = (entry: MemoryEntry, note: SentNote | undefined): void => { if (note) notes.set(entry, note); else notes.delete(entry); };
export const sentNoteOf = (entry: MemoryEntry): SentNote | undefined => notes.get(entry);
