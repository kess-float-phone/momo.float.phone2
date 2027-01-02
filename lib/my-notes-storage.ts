// lib/my-notes-storage.ts — 「我的手記」（她自己寫的）和偷看手記的設定、每一篇每一位的紀錄。
// 跟角色寫的日記分開存：角色日記會進時間軸和提示詞，她的手記只有 lib/note-peek.ts 能送出去。
// 寫入一律走 kvTransaction：照資料庫裡最新的那份改自己要改的那一格，不拿畫面或快取的整包蓋回去。同步的 load… 只給畫面用。
import { AUTO_API_PAUSED_KEY } from "./auto-api-pause";
import { UNREADABLE_SAVES_KEY, withUnreadableSave } from "./keep-unreadable";
import { kvGet, kvKeysWithPrefix, kvTransaction, type KvTx } from "./kv-db";

export const MY_NOTES_KEY = "float_my_notes_v1";
export const PEEK_SETTINGS_KEY = "float_my_note_peek_settings_v1";
export const PEEK_RECORD_PREFIX = "float_my_note_peek_v1_";

export const MY_NOTES_EVENT = "my-notes-updated";
export const NOTE_TITLE_MAX = 80;
export const NOTE_BODY_MAX = 5000;
export const PEEK_DELAY_MIN = 5;
export const PEEK_DELAY_MAX = 7 * 24 * 60;
export const PEEK_DELAY_DEFAULT = 60;

export type MyNote = {
  id: string; title: string; body: string; createdAt: string;
  /** 也是這篇的版本：每改一次一定比上一次晚，所以相等就是同一份 */
  updatedAt: string;
  /** 寫的當下可以看的是哪幾位，之後只會變少：關著、沒勾選時寫的，設定還原回來也不給看 */
  peekers: string[];
  /** 刪掉了：字都清空、只留編號，晚到的結果和舊備份不會把它帶回來 */
  deletedAt?: string;
};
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
  /** sending：已經佔住、送出中（中途關掉就停在這，不重送）；removed：手記刪掉了，蓋過其他每一種 */
  state: "sending" | "done" | "failed" | "removed";
  at: string;
  /** 看的是哪一版（那時的 updatedAt）；手記改過就對不上，還沒做完的全部作廢 */
  revision?: string;
  thought?: string;
  cut?: boolean;
  reason?: string;
  /** 還沒寫進記憶的那條：照送出當下的那份手記寫好的字，寫進去就拿掉 */
  memory?: string;
  /** 開始寫那條記憶的時間：刪手記時看這個，才知道可能有一條要清 */
  memoryAt?: string;
  remembered?: boolean;
  /**
   * 這台的記憶庫清了沒：false 是要清、還沒確定清掉；true 是這台真的刪過了。沒有這一格就是不用清。
   * 只有這台刪過才能寫 true；備份和別台來的說的是那一台，到這裡一律當 false。
   */
  cleared?: boolean;
};
export type PeekState = { paused: boolean; settings: PeekSettings; notes: MyNote[] };

const changed = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(MY_NOTES_EVENT)); };

// ── 讀懂存著的字（快取、交易、備份都用這幾個）──

const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && Boolean(id)))] : [];

function asNote(row: unknown): MyNote | null {
  const note = row as Partial<MyNote> | null;
  if (!note || typeof note.id !== "string" || typeof note.body !== "string" || typeof note.createdAt !== "string") return null;
  return { ...note, title: String(note.title ?? ""), updatedAt: note.updatedAt || note.createdAt, peekers: strings(note.peekers) } as MyNote;
}

/** broken：整份讀不出來；odd：讀不懂的那幾筆，存的時候原樣接回去 */
function parseNotes(raw: string | null): { notes: MyNote[]; odd: unknown[]; broken: boolean } {
  let rows: unknown = [];
  if (raw) try { rows = JSON.parse(raw); } catch { rows = null; }
  if (!Array.isArray(rows)) return { notes: [], odd: [], broken: true };
  const notes = rows.map(asNote);
  return { notes: notes.filter((note): note is MyNote => note !== null), odd: rows.filter((_, i) => !notes[i]), broken: false };
}

function parseSettings(raw: string | null): PeekSettings {
  let stored: Partial<PeekSettings> = {};
  try { stored = JSON.parse(raw || "{}") ?? {}; } catch { /* 讀不出來當作沒開 */ }
  return {
    // 只有真的是 true 才算開
    enabled: stored.enabled === true,
    characterIds: strings(stored.characterIds),
    delayMinutes: clampPeekDelay(stored.delayMinutes),
    since: stored.since && typeof stored.since === "object" ? stored.since : {},
  };
}

function parseRecord(raw: string | null): PeekRecord | null {
  try { const record = JSON.parse(raw || "null") as PeekRecord | null; return record?.noteId && record.characterId ? record : null; } catch { return null; }
}

export const clampPeekDelay = (value: unknown): number => {
  const minutes = Math.round(Number(value));
  return Number.isFinite(minutes) && minutes > 0 ? Math.max(PEEK_DELAY_MIN, Math.min(PEEK_DELAY_MAX, minutes)) : PEEK_DELAY_DEFAULT;
};

// ── 畫面用的（快取）──

export const loadMyNotes = (): MyNote[] => parseNotes(kvGet(MY_NOTES_KEY)).notes.filter(note => !note.deletedAt)
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
export const loadPeekSettings = (): PeekSettings => parseSettings(kvGet(PEEK_SETTINGS_KEY));
export const peekRecordKey = (noteId: string, characterId: string): string => `${PEEK_RECORD_PREFIX}${noteId}__${characterId}`;
export function loadPeekRecords(noteId?: string): PeekRecord[] {
  return kvKeysWithPrefix(noteId ? `${PEEK_RECORD_PREFIX}${noteId}__` : PEEK_RECORD_PREFIX)
    .map(key => parseRecord(kvGet(key))).filter((record): record is PeekRecord => record !== null)
    .sort((a, b) => a.at.localeCompare(b.at));
}

// ── 照資料庫最新的那份讀、改 ──

/** 讀不到會丟錯，不會當成「沒暫停」「沒有手記」 */
async function readState(tx: KvTx): Promise<PeekState> {
  const [paused, settings, notes] = [await tx.get(AUTO_API_PAUSED_KEY), await tx.get(PEEK_SETTINGS_KEY), await tx.get(MY_NOTES_KEY)];
  return { paused: paused === "1", settings: parseSettings(settings), notes: parseNotes(notes).notes };
}
export const readPeekState = (): Promise<PeekState> => kvTransaction(readState);
/** 資料庫裡每一格偷看紀錄；有這一格就是用掉了，讀不懂的（null）也算 */
export const readPeekRecords = (noteId?: string): Promise<Map<string, PeekRecord | null>> => kvTransaction(async tx => settleRemoved(tx, (await readState(tx)).notes, noteId));

/** 別的分頁改過的換進快取，畫面重讀 */
export async function refreshMyNotes(): Promise<void> {
  await kvTransaction(async tx => { await readState(tx); await tx.withPrefix(PEEK_RECORD_PREFIX); });
  changed();
}

/** 改手記清單：change 拿到最新的全部（含刪掉的），回傳要存的；回 null 不存 */
async function editNotes(tx: KvTx, change: (notes: MyNote[]) => MyNote[] | null): Promise<void> {
  const raw = await tx.get(MY_NOTES_KEY), { notes, odd, broken } = parseNotes(raw), next = change(notes);
  if (!next) return;
  // 整份讀不出來：原文先另外留一份
  if (broken && raw) tx.set(UNREADABLE_SAVES_KEY, withUnreadableSave(await tx.get(UNREADABLE_SAVES_KEY), MY_NOTES_KEY, raw));
  tx.set(MY_NOTES_KEY, JSON.stringify([...next, ...odd]));
}

export type NoteText = Pick<MyNote, "title" | "body">;
/** 她改的那一欄，別的分頁也改成不一樣的字：沒有存。current 是現在存著的 */
export class NoteChangedError extends Error { constructor(readonly current: MyNote) { super("別的分頁也改了這一篇"); } }

/**
 * 沒給 id 是新的一篇。改舊的要給 base（打開編輯時的字）：只寫回她真的改過的那一欄，沒動的照現在存著的。
 * 內文是空的、要改的那篇已經刪掉，都不存，回傳 null。同一欄兩邊都改了丟 NoteChangedError；沒存進去會丟錯。
 */
export async function saveMyNote(input: NoteText & ({ id?: undefined } | { id: string; base: NoteText }), now = Date.now()): Promise<MyNote | null> {
  const body = input.body.replace(/\r\n?/g, "\n").trim().slice(0, NOTE_BODY_MAX), title = input.title.trim().slice(0, NOTE_TITLE_MAX);
  if (!body) return null;
  const stamp = new Date(now).toISOString(), freshId = `mynote_${crypto.randomUUID()}`;
  const { saved, clash } = await kvTransaction(async tx => {
    const settings = parseSettings(await tx.get(PEEK_SETTINGS_KEY)), allowed = settings.enabled ? settings.characterIds : [];
    let note: MyNote | null = null, clash: MyNote | null = null;
    await editNotes(tx, notes => {
      const old = notes.find(item => item.id === (input.id ?? freshId));
      if (input.id && (!old || old.deletedAt)) return null;
      const text = { title, body };
      if (old && input.id) for (const field of ["title", "body"] as const) {
        if (text[field] === input.base[field]) text[field] = old[field];
        else if (old[field] !== input.base[field] && old[field] !== text[field]) { clash = old; return null; }
      }
      if (old && old.title === text.title && old.body === text.body) { note = old; return null; }
      note = old
        // 關著、沒勾選時改的：新寫的字也不給看
        ? { ...old, ...text, updatedAt: new Date(Math.max(now, (Date.parse(old.updatedAt) || 0) + 1)).toISOString(), peekers: old.peekers.filter(id => allowed.includes(id)) }
        : { id: freshId, title, body, createdAt: stamp, updatedAt: stamp, peekers: allowed };
      return old ? notes.map(item => item.id === old.id ? note! : item) : [note, ...notes];
    });
    return { saved: note as MyNote | null, clash: clash as MyNote | null };
  });
  changed();
  if (clash) throw new NoteChangedError(clash);
  return saved;
}

/** 只改這次動到的那一項；別的分頁改過的其他項照留 */
export async function updatePeekSettings(change: { enabled?: boolean; delayMinutes?: number; character?: { id: string; on: boolean } }, now = Date.now()): Promise<PeekSettings> {
  const stamp = new Date(now).toISOString();
  const next = await kvTransaction(async tx => {
    const raw = await tx.get(PEEK_SETTINGS_KEY), settings = parseSettings(raw);
    if (change.delayMinutes !== undefined) settings.delayMinutes = clampPeekDelay(change.delayMinutes);
    if (change.enabled !== undefined) {
      // 剛打開的從現在起算
      if (change.enabled && !settings.enabled) settings.since = Object.fromEntries(settings.characterIds.map(id => [id, stamp]));
      settings.enabled = change.enabled;
    }
    if (change.character) {
      const { id, on } = change.character, had = settings.characterIds.includes(id);
      if (on && !had) { settings.characterIds = [...settings.characterIds, id]; settings.since = { ...settings.since, [id]: stamp }; }
      if (!on) { settings.characterIds = settings.characterIds.filter(one => one !== id); const { [id]: _gone, ...since } = settings.since; settings.since = since; }
      if (!on && !had) return settings;
    }
    tx.set(PEEK_SETTINGS_KEY, JSON.stringify(settings));
    return settings;
  });
  changed();
  return next;
}

/**
 * 改一格偷看紀錄：同一筆交易裡讀最新的手記、設定和這一格，再決定要存什麼。
 * change 回 undefined 不動，回 null 拿掉這一格。只有這次真的存了才回傳存進去的那份，不動、拿掉都回 null：
 * 呼叫的人看這個就知道有沒有輪到自己，禁止拿時間猜（同一毫秒會猜錯）。
 * 刪掉是終點：手記刪了、或這一格已經是「刪掉了」，不管 change 回什麼都只會存成「刪掉了」。
 */
export async function changePeekRecord(noteId: string, characterId: string, change: (now: PeekState & { /** 刪掉的也找得到（看 deletedAt） */ note: MyNote | undefined; record: PeekRecord | null; /** 有這一格，讀不懂也算 */ taken: boolean }) => PeekRecord | null | undefined): Promise<PeekRecord | null> {
  const key = peekRecordKey(noteId, characterId);
  const next = await kvTransaction(async tx => {
    const state = await readState(tx), raw = await tx.get(key), note = state.notes.find(item => item.id === noteId), record = parseRecord(raw);
    let next = change({ ...state, note, record, taken: raw !== null });
    const last = next ?? record;
    if (next !== undefined && last && (record?.state === "removed" || note?.deletedAt)) next = removedRecord(last);
    if (next !== undefined) tx.set(key, next && JSON.stringify(next));
    return next;
  });
  if (next !== undefined) changed();
  return next ?? null;
}

/** 手記刪掉了：這一格只留「用過了」。有沒有寫過記憶不用猜，一律等這台刪過一次才算清好；沒寫清了沒的也當還沒 */
const removedRecord = (record: PeekRecord): PeekRecord => record.state === "removed" && record.cleared !== undefined ? record : {
  noteId: record.noteId, characterId: record.characterId, characterName: record.characterName, state: "removed", at: record.at, cleared: false,
  ...(record.memoryAt ? { memoryAt: record.memoryAt } : {}), ...(record.remembered ? { remembered: true } : {}),
};
/** 這台的記憶庫可能還有一條要清 */
export const needsClearing = (record: PeekRecord): boolean => record.cleared === false;
/** 備份、別台來的那一格：「開始寫了」「清好了」說的都是那一台的記憶庫，不算這台的 */
function foreignRecord({ memoryAt: _theirs, ...record }: PeekRecord): PeekRecord {
  return record.state === "removed" || record.cleared !== undefined ? { ...record, cleared: false } : record;
}

/** 手記已經刪掉的，紀錄一律收成「刪掉了」，不管之前停在哪裡、哪一格先到。回傳收好之後的每一格 */
async function settleRemoved(tx: KvTx, notes: readonly MyNote[], noteId?: string): Promise<Map<string, PeekRecord | null>> {
  const gone = new Set(notes.flatMap(note => note.deletedAt ? [note.id] : [])), records = new Map<string, PeekRecord | null>();
  for (const { key, value } of await tx.withPrefix(noteId ? `${PEEK_RECORD_PREFIX}${noteId}__` : PEEK_RECORD_PREFIX)) {
    const record = parseRecord(value), settled = record && (record.state === "removed" || gone.has(record.noteId)) ? removedRecord(record) : record;
    if (settled !== record) tx.set(key, JSON.stringify(settled));
    records.set(key, settled);
  }
  return records;
}

const tombstone = (note: Pick<MyNote, "id" | "createdAt">, deletedAt: string): MyNote => ({ id: note.id, title: "", body: "", createdAt: note.createdAt, updatedAt: deletedAt, deletedAt, peekers: [] });

/** 刪一篇：手記和每一位的感想同一筆交易一起換成「刪掉了」。別的分頁剛佔住的也在內；記憶照紀錄另外清（見 note-peek） */
export async function buryMyNote(noteId: string, now = Date.now()): Promise<void> {
  const stamp = new Date(now).toISOString();
  await kvTransaction(async tx => {
    await editNotes(tx, notes => {
      const old = notes.find(note => note.id === noteId);
      if (old?.deletedAt) return null;
      const grave = tombstone(old ?? { id: noteId, createdAt: stamp }, stamp);
      return old ? notes.map(note => note.id === noteId ? grave : note) : [...notes, grave];
    });
    await settleRemoved(tx, parseNotes(await tx.get(MY_NOTES_KEY)).notes, noteId);
  });
  changed();
}

// ── 備份還原、雲端恢復：合併，不整包蓋 ──

/** 同一篇留哪一份：刪掉的優先，再來是比較晚改的；一樣就留手機上的 */
function newerNote(mine: MyNote, theirs: MyNote): MyNote {
  if (Boolean(mine.deletedAt) !== Boolean(theirs.deletedAt)) return mine.deletedAt ? mine : theirs;
  return Date.parse(theirs.updatedAt) > Date.parse(mine.updatedAt) ? theirs : mine;
}
const FINISHED: Record<PeekRecord["state"], number> = { sending: 0, failed: 1, done: 2, removed: 3 };
/** 同一篇同一位留哪一格：有結果的優先；一樣就留手機上的 */
const fartherRecord = (mine: PeekRecord, theirs: PeekRecord): PeekRecord => FINISHED[theirs.state] > FINISHED[mine.state] ? theirs : mine;

export type NotesImport = "added" | "overwritten" | "skipped";
/** 只用 kvTransaction 讀寫的那幾格：資料庫那份才算數，快取只給畫面 */
export const isMyNotesKey = (key: string): boolean => key === MY_NOTES_KEY || key === PEEK_SETTINGS_KEY || key.startsWith(PEEK_RECORD_PREFIX);

/** 手記和偷看紀錄的還原：哪一種匯入都一樣合，先還原哪一格結果都一樣。設定是一整份：overwrite 才換成備份的 */
export async function importMyNotes(key: string, incoming: string, overwrite: boolean): Promise<NotesImport> {
  const outcome = await kvTransaction<NotesImport>(async tx => {
    const before = await tx.get(key);
    if (key === PEEK_SETTINGS_KEY) {
      if (before === null || overwrite) tx.set(key, incoming);
    } else if (key === MY_NOTES_KEY) {
      const theirs = parseNotes(incoming);
      if (theirs.broken) return "skipped";
      await editNotes(tx, notes => {
        const merged = new Map(notes.map(note => [note.id, note]));
        for (const note of theirs.notes) {
          const mine = merged.get(note.id);
          merged.set(note.id, mine ? newerNote(mine, note) : note);
        }
        const next = [...merged.values()];
        return next.length === notes.length && next.every((note, i) => note === notes[i]) ? null : next;
      });
      await settleRemoved(tx, parseNotes(await tx.get(MY_NOTES_KEY)).notes);
    } else {
      const row = parseRecord(incoming), theirs = row && foreignRecord(row);
      if (!theirs || peekRecordKey(theirs.noteId, theirs.characterId) !== key) return "skipped";
      const mine = parseRecord(before), gone = parseNotes(await tx.get(MY_NOTES_KEY)).notes.some(note => note.id === theirs.noteId && note.deletedAt);
      // 刪掉了：照這台自己的那一格換，寫過什麼、清了沒都是這台的
      const next = gone || theirs.state === "removed" ? removedRecord(mine ?? theirs) : mine ? fartherRecord(mine, theirs) : theirs;
      if (next !== mine) tx.set(key, JSON.stringify(next));
    }
    const after = await tx.get(key);
    return after === before ? "skipped" : before === null ? "added" : "overwritten";
  });
  if (outcome !== "skipped") changed();
  return outcome;
}

/** 已經刪掉的手記是哪幾篇：還原記憶時，它們的那條不帶回來 */
export async function deletedNoteIds(): Promise<Set<string>> {
  return new Set((await readPeekState()).notes.flatMap(note => note.deletedAt ? [note.id] : []));
}
