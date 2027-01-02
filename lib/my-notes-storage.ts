// lib/my-notes-storage.ts — 「我的手記」（她自己寫的）和偷看手記的設定、每一篇每一位的紀錄。
// 跟角色寫的日記分開存：角色日記會進時間軸和提示詞，她的手記只有 lib/note-peek.ts 能送出去。
import { keepUnreadableSave } from "./keep-unreadable";
import { kvGet, kvKeysWithPrefix, kvReload, kvRemove, kvSet, kvSetAsync, registerDynamicPrefix, registerKvMigration } from "./kv-db";

export const MY_NOTES_KEY = "float_my_notes_v1";
export const PEEK_SETTINGS_KEY = "float_my_note_peek_settings_v1";
export const PEEK_RECORD_PREFIX = "float_my_note_peek_v1_";
registerKvMigration(MY_NOTES_KEY);
registerKvMigration(PEEK_SETTINGS_KEY);
registerDynamicPrefix(PEEK_RECORD_PREFIX);

export const MY_NOTES_EVENT = "my-notes-updated";
export const NOTE_TITLE_MAX = 80;
export const NOTE_BODY_MAX = 5000;
export const PEEK_DELAY_MIN = 5;
export const PEEK_DELAY_MAX = 7 * 24 * 60;
export const PEEK_DELAY_DEFAULT = 60;

export type MyNote = { id: string; title: string; body: string; createdAt: string; updatedAt: string };
export type PeekSettings = {
  enabled: boolean;
  characterIds: string[];
  delayMinutes: number;
  /** 哪一位從什麼時候起可以看：在這之前寫的不給他 */
  since: Record<string, string>;
};
export type PeekRecord = {
  noteId: string;
  characterId: string;
  characterName: string;
  /** sending：已經佔住、送出中（中途關掉就停在這，不重送）；removed：手記刪掉了 */
  state: "sending" | "done" | "failed" | "removed";
  at: string;
  thought?: string;
  cut?: boolean;
  reason?: string;
  remembered?: boolean;
};

const changed = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(MY_NOTES_EVENT)); };

const isNote = (row: unknown): row is MyNote => {
  const note = row as Partial<MyNote> | null;
  return Boolean(note && typeof note.id === "string" && typeof note.body === "string" && typeof note.createdAt === "string");
};

function readRows(): unknown[] | null {
  const raw = kvGet(MY_NOTES_KEY);
  if (!raw) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

export function loadMyNotes(): MyNote[] {
  return (readRows() ?? []).filter(isNote)
    .map(note => ({ ...note, title: String(note.title ?? ""), updatedAt: note.updatedAt || note.createdAt }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

function writeNotes(notes: MyNote[]): void {
  const rows = readRows();
  // 整份讀不出來：原文先另外留一份；讀不懂的那幾筆原樣接回去
  if (!rows) keepUnreadableSave(MY_NOTES_KEY);
  kvSet(MY_NOTES_KEY, JSON.stringify([...notes, ...(rows ?? []).filter(row => !isNote(row))]));
  changed();
}

/** 沒給 id 是新的一篇；內文是空的不存，回傳 null */
export function saveMyNote(input: { id?: string; title: string; body: string }, now = Date.now()): MyNote | null {
  const body = input.body.replace(/\r\n?/g, "\n").trim().slice(0, NOTE_BODY_MAX), title = input.title.trim().slice(0, NOTE_TITLE_MAX);
  if (!body) return null;
  const notes = loadMyNotes(), old = notes.find(note => note.id === input.id), stamp = new Date(now).toISOString();
  if (input.id && !old) return null;
  if (old && old.title === title && old.body === body) return old;
  const note: MyNote = old ? { ...old, title, body, updatedAt: stamp } : { id: `mynote_${crypto.randomUUID()}`, title, body, createdAt: stamp, updatedAt: stamp };
  writeNotes(old ? notes.map(item => item.id === note.id ? note : item) : [note, ...notes]);
  return note;
}

export function removeMyNote(id: string): void {
  writeNotes(loadMyNotes().filter(note => note.id !== id));
}

export const clampPeekDelay = (value: unknown): number => {
  const minutes = Math.round(Number(value));
  return Number.isFinite(minutes) && minutes > 0 ? Math.max(PEEK_DELAY_MIN, Math.min(PEEK_DELAY_MAX, minutes)) : PEEK_DELAY_DEFAULT;
};

export function loadPeekSettings(): PeekSettings {
  let stored: Partial<PeekSettings> = {};
  try { stored = JSON.parse(kvGet(PEEK_SETTINGS_KEY) || "{}") ?? {}; } catch { /* 讀不出來當作沒開 */ }
  return {
    // 只有真的是 true 才算開
    enabled: stored.enabled === true,
    characterIds: Array.isArray(stored.characterIds) ? stored.characterIds.filter((id): id is string => typeof id === "string" && Boolean(id)) : [],
    delayMinutes: clampPeekDelay(stored.delayMinutes),
    since: stored.since && typeof stored.since === "object" ? stored.since : {},
  };
}

export function savePeekSettings(patch: Partial<Pick<PeekSettings, "enabled" | "characterIds" | "delayMinutes">>, now = Date.now()): PeekSettings {
  const prev = loadPeekSettings(), next = { ...prev, ...patch };
  next.characterIds = [...new Set(next.characterIds)];
  next.delayMinutes = clampPeekDelay(next.delayMinutes);
  // 剛打開、剛勾上的從現在起算
  next.since = Object.fromEntries(next.characterIds.map(id => [id, prev.enabled && prev.characterIds.includes(id) && prev.since[id] ? prev.since[id] : new Date(now).toISOString()]));
  kvSet(PEEK_SETTINGS_KEY, JSON.stringify(next));
  changed();
  return next;
}

export const peekRecordKey = (noteId: string, characterId: string): string => `${PEEK_RECORD_PREFIX}${noteId}__${characterId}`;

function readRecord(key: string): PeekRecord | null {
  try { return JSON.parse(kvGet(key) || "null") as PeekRecord | null; } catch { return null; }
}

/** 有這一格就是用掉了，讀不懂也算 */
export const hasPeekRecord = (noteId: string, characterId: string): boolean => kvGet(peekRecordKey(noteId, characterId)) !== null;
export const loadPeekRecord = (noteId: string, characterId: string): PeekRecord | null => readRecord(peekRecordKey(noteId, characterId));

export function loadPeekRecords(noteId?: string): PeekRecord[] {
  return kvKeysWithPrefix(noteId ? `${PEEK_RECORD_PREFIX}${noteId}__` : PEEK_RECORD_PREFIX)
    .map(readRecord).filter((record): record is PeekRecord => Boolean(record?.noteId))
    .sort((a, b) => a.at.localeCompare(b.at));
}

export async function savePeekRecord(record: PeekRecord): Promise<void> {
  await kvSetAsync(peekRecordKey(record.noteId, record.characterId), JSON.stringify(record));
  changed();
}

/** 佔住這一篇的這一位：已經有人佔過回 false。跨分頁用瀏覽器的鎖，確定寫進去了才算佔到 */
export async function claimPeek(record: PeekRecord): Promise<boolean> {
  const key = peekRecordKey(record.noteId, record.characterId);
  const claim = async () => {
    await kvReload(key);
    if (kvGet(key) !== null) return false;
    await savePeekRecord(record);
    return true;
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? await locks.request(key, claim) : claim();
}

/** 還沒送出就收手：這一次不算 */
export function releasePeek(noteId: string, characterId: string): void {
  kvRemove(peekRecordKey(noteId, characterId));
  changed();
}
