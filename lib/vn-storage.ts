import Dexie from "dexie";
import { DurableTable, readWithReopen, waitForWrites } from "./durable-table";
import { formatChatTimestamp } from "./llm-prompt-assembler";
import { byVnOrder, clipText, compareTime, findVnChapter, nextVnChapterIndex, withoutVnChapters } from "./vn-chapter";
import { markVnDeleted, readVnDeleted, VN_DELETED_KEY, type VnDeleted } from "./vn-deleted";
import type { VnSession, VnMessage, VnChapterMeta, VnLayoutPrefs, VnBeat, VnFrameAudio } from "./vn-types";
export type { VnSession, VnMessage, VnChapterMeta, VnLayoutPrefs, VnBeat };

class VnDatabase extends Dexie {
  sessions!: Dexie.Table<VnSession, string>;
  messages!: Dexie.Table<VnMessage, string>;
  config!: Dexie.Table<{ key: string; value: string }, string>;

  constructor() {
    super("AiPhoneVnDB");
    this.version(1).stores({
      sessions: "id, characterId, updatedAt",
      messages: "id, sessionId, chapterIndex, createdAt",
    });
    this.version(2).stores({
      sessions: "id, characterId, updatedAt",
      messages: "id, sessionId, chapterIndex, createdAt",
      config: "key",
    });
  }
}

const vnDb = new VnDatabase();

// ── 兩個分頁不互相蓋掉 ──
// 寫入前在同一筆交易裡重讀那一筆，只套上這一頁改過的欄位。base 是這一頁上次知道存著的樣子。

const _sessionBase = new Map<string, VnSession>();
const _messageBase = new Map<string, VnMessage>();

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function applyChanges<T extends object>(fresh: T, base: T, mine: T): T {
  const out = { ...fresh } as Record<string, unknown>;
  const was = base as Record<string, unknown>, now = mine as Record<string, unknown>;
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (same(was[key], now[key])) continue;
    if (now[key] === undefined) delete out[key];
    else out[key] = now[key];
  }
  return out as T;
}

function mergeChapters(fresh: VnChapterMeta[], base: VnChapterMeta[], mine: VnChapterMeta[]): VnChapterMeta[] {
  // 這一頁拿掉的章
  const out = fresh.filter((chapter) => mine.some((item) => item.id === chapter.id) || !base.some((item) => item.id === chapter.id));
  for (const chapter of mine) {
    const known = base.find((item) => item.id === chapter.id);
    let at = out.findIndex((item) => item.id === chapter.id);
    // 兩個分頁各自開了同一個編號的章：訊息靠編號認章，併成一章
    if (at < 0) at = out.findIndex((item) => item.index === chapter.index);
    if (at < 0) {
      if (!known) out.push(chapter);
      continue;
    }
    const there = out[at];
    const filled = Object.fromEntries(Object.entries(there).filter(([, value]) => value !== "" && value !== false && value !== undefined));
    out[at] = known ? applyChanges(there, known, chapter)
      : there.id === chapter.id ? { ...there, ...chapter }
      : { ...chapter, ...filled } as VnChapterMeta;
  }
  return out.sort((a, b) => a.index - b.index);
}

function mergeSession(fresh: VnSession | undefined, known: VnSession | undefined, mine: VnSession): VnSession | null {
  const gone = readVnDeleted();
  if (gone.sessions.includes(mine.id)) return null;
  let next = mine;
  if (fresh) {
    // 這一頁第一次寫、別的分頁已經有了：當成從空白改起，兩邊的章都留
    const base = known ?? { id: mine.id, characterId: mine.characterId, updatedAt: "", chapters: [], activeChapterIndex: -1 };
    next = {
      ...applyChanges(fresh, base, mine),
      chapters: mergeChapters(fresh.chapters ?? [], base.chapters ?? [], mine.chapters ?? []),
      updatedAt: compareTime(fresh.updatedAt ?? "", mine.updatedAt) > 0 ? fresh.updatedAt : mine.updatedAt,
    };
    const used = Math.max(fresh.nextChapterIndex ?? 0, mine.nextChapterIndex ?? 0);
    if (used) next.nextChapterIndex = used;
  }
  return withoutVnChapters(next, new Set(gone.chapters.map((chapter) => chapter.id)), []);
}

function mergeMessage(fresh: VnMessage | undefined, known: VnMessage | undefined, mine: VnMessage): VnMessage | null {
  if (isGone(readVnDeleted(), mine.sessionId, mine.chapterIndex)) return null;
  // 以前存著、現在沒有了：別的分頁刪掉的，不寫回去
  if (!fresh) return known ? null : mine;
  if (!known) return mine;
  const next = applyChanges(fresh, known, mine);
  const audio = applyChanges(fresh.frameAudio ?? {}, known.frameAudio ?? {}, mine.frameAudio ?? {});
  if (Object.keys(audio).length) next.frameAudio = audio;
  else delete next.frameAudio;
  return next;
}

/** 讓 DurableTable 的寫入先合併再存；重試、暫存照舊 */
function mergingTable<T extends { id: string }>(
  table: Dexie.Table<T, string>,
  base: Map<string, T>,
  merge: (fresh: T | undefined, known: T | undefined, mine: T) => T | null,
  adopt: (mine: T, saved: T | null) => void,
): Dexie.Table<T, string> {
  const save = async (values: T[]) => {
    const before = values.map((value) => [value.id, base.get(value.id)] as const);
    const done: Array<[T, T | null]> = [];
    try {
      await vnDb.transaction("rw", table, async () => {
        for (const mine of values) {
          const [fresh] = await table.where("id").equals(mine.id).toArray();
          const next = merge(fresh, base.get(mine.id), mine);
          if (next) {
            await table.put(next);
            base.set(mine.id, mine);
          }
          done.push([mine, next]);
        }
      });
    } catch (error) {
      for (const [id, value] of before) { if (value) base.set(id, value); else base.delete(id); }
      throw error;
    }
    for (const [mine, next] of done) adopt(mine, next);
  };
  return Object.assign(Object.create(table) as Dexie.Table<T, string>, {
    put: (value: T) => save([value]),
    bulkPut: save,
    // 刪除也走同一種交易，才不會搶在前一筆寫入之前
    bulkDelete: async (ids: string[]) => {
      await vnDb.transaction("rw", table, async () => { await table.bulkDelete(ids); });
      for (const id of ids) base.delete(id);
    },
  });
}

/** 合併後跟手上的不一樣：手上這份沒再改過就換成合併後的 */
function adoptInto<T extends { id: string }>(cache: T[], base: Map<string, T>, mine: T, saved: T | null): boolean {
  const at = cache.indexOf(mine);
  if (at < 0 || (saved && same(saved, mine))) return false;
  if (saved) { cache[at] = saved; base.set(mine.id, saved); }
  else { cache.splice(at, 1); base.delete(mine.id); }
  return true;
}

const sessionWrites = new DurableTable<VnSession>(vnDb, mergingTable(vnDb.sessions, _sessionBase, mergeSession,
  (mine, saved) => { if (adoptInto(_sessionsCache, _sessionBase, mine, saved)) emitVnChange(); }), item => item.id);
const messageWrites = new DurableTable<VnMessage>(vnDb, mergingTable(vnDb.messages, _messageBase, mergeMessage,
  (mine, saved) => { if (adoptInto(_messagesCache, _messageBase, mine, saved)) emitVnChange(); }), item => item.id);
const configWrites = new DurableTable<{ key: string; value: string }>(vnDb, vnDb.config, item => item.key);

let _hydrated = false;
let _sessionsCache: VnSession[] = [];
let _messagesCache: VnMessage[] = [];

// ── 刪掉的不再出現 ──

const _listeners = new Set<() => void>();
let _version = 0;
function emitVnChange(): void {
  _version += 1;
  // 畫面畫到一半也可能走到這裡，等這一輪畫完再通知
  queueMicrotask(() => { for (const listener of [..._listeners]) listener(); });
}

/** 刪除（這裡或別的分頁）之後重畫 */
export function subscribeVnStorage(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === VN_DELETED_KEY) dropDeleted(); };
  _listeners.add(listener);
  if (typeof window !== "undefined") window.addEventListener?.("storage", onStorage);
  return () => {
    _listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener?.("storage", onStorage);
  };
}
export const getVnStorageVersion = (): number => _version;

const isGone = (gone: VnDeleted, sessionId: string, chapterIndex: number): boolean =>
  gone.sessions.includes(sessionId) || gone.chapters.some((chapter) => chapter.sessionId === sessionId && chapter.index === chapterIndex);

/** 這一章（或整篇）已經刪掉了：晚到的內容不要存 */
export function isVnChapterGone(sessionId: string, chapterIndex: number): boolean {
  return isGone(dropDeleted(), sessionId, chapterIndex);
}

const lastMessageOf = (sessionId: string): Pick<VnSession, "lastMessageId" | "lastMessagePreview"> => {
  const last = _messagesCache.filter((m) => m.sessionId === sessionId).sort(byVnOrder).at(-1);
  return { lastMessageId: last?.id, lastMessagePreview: last && previewOf(last) };
};
const previewOf = (message: VnMessage): string => clipText(message.rawContent.replace(/\s+/g, " ").trim(), 64);

let _dropped: VnDeleted | null = null;
/**
 * 每次讀寫前先把刪掉的拿掉：別的分頁剛刪的，這裡手上的舊資料不會再存回去。
 * clean＝連存著的一起清，只有刪除的這一頁和重新打開時做；別的分頁手上可能是舊的，存回去會蓋掉人家新寫的。
 */
function dropDeleted(clean = false): VnDeleted {
  const gone = readVnDeleted();
  if (gone === _dropped && !clean) return gone;
  _dropped = gone;
  if (!gone.sessions.length && !gone.chapters.length) return gone;
  const sessionIds = new Set(gone.sessions);
  const chapterIds = new Set(gone.chapters.map((chapter) => chapter.id));
  const before = _messagesCache;
  const messages = before.filter((m) => !isGone(gone, m.sessionId, m.chapterIndex));
  const lost = messages.length < before.length ? before.filter((m) => isGone(gone, m.sessionId, m.chapterIndex)).map((m) => m.id) : [];
  if (lost.length) _messagesCache = messages;
  const sessions: VnSession[] = [];
  const lostSessions: string[] = [];
  const changed: VnSession[] = [];
  for (const session of _sessionsCache) {
    if (sessionIds.has(session.id)) { lostSessions.push(session.id); continue; }
    const next = withoutVnChapters(session, chapterIds, before.filter((m) => m.sessionId === session.id));
    const item = next === session ? session : { ...next, ...lastMessageOf(session.id) };
    if (item !== session) changed.push(item);
    sessions.push(item);
  }
  if (!lost.length && !lostSessions.length && !changed.length) return gone;
  _sessionsCache = sessions;
  // 還欠著沒存進去的舊內容一定要換掉，不然補寫時又冒出來
  sessionWrites.change(changed.filter((item) => clean || sessionWrites.isPending(item.id)), lostSessions.filter((id) => clean || sessionWrites.isPending(id))).catch(() => undefined);
  messageWrites.deleteMany(lost.filter((id) => clean || messageWrites.isPending(id))).catch(() => undefined);
  emitVnChange();
  return gone;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

let _seq = 0;
/** 只增不減，重開後也接得下去 */
const nextSeq = (): number => (_seq = Math.max(_seq + 1, Date.now() * 1000));

function parseTime(value: string | undefined): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function getVnSessionActivityTime(session: VnSession): number {
  const lastMessageTime = _messagesCache
    .filter((message) => message.sessionId === session.id)
    .reduce((latest, message) => Math.max(latest, parseTime(message.createdAt)), 0);
  return Math.max(lastMessageTime, parseTime(session.updatedAt));
}

function isPreferredVnSession(candidate: VnSession, current: VnSession): boolean {
  // 只打開看過、什麼都沒寫的那份比較新，也不能擋住寫過的（換手機先打開才還原備份）
  const written = (session: VnSession) => session.chapters?.length > 0 || _messagesCache.some((message) => message.sessionId === session.id);
  if (written(candidate) !== written(current)) return written(candidate);
  const candidateTime = getVnSessionActivityTime(candidate);
  const currentTime = getVnSessionActivityTime(current);
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  const candidateUpdated = parseTime(candidate.updatedAt);
  const currentUpdated = parseTime(current.updatedAt);
  if (candidateUpdated !== currentUpdated) return candidateUpdated > currentUpdated;
  return candidate.id.localeCompare(current.id) > 0;
}

/** 同一個角色有好幾份（舊資料）時挑最近用的那份來顯示；其他的照樣留著 */
function visibleSessions(): VnSession[] {
  const byCharacter = new Map<string, VnSession>();
  for (const session of _sessionsCache) {
    const current = byCharacter.get(session.characterId);
    if (!current || isPreferredVnSession(session, current)) byCharacter.set(session.characterId, session);
  }
  return [...byCharacter.values()];
}

/** 前後多了空白的舊編號，在手上修好 */
function trimVnSessions(sessions: VnSession[]): VnSession[] {
  return sessions.flatMap((session) => {
    const id = session.id?.trim();
    const characterId = session.characterId?.trim();
    if (!id || !characterId) return [];
    return [id === session.id && characterId === session.characterId ? session : { ...session, id, characterId }];
  });
}

export function isVnHydrated(): boolean {
  return _hydrated;
}

export async function hydrateVnStorage(): Promise<void> {
  if (_hydrated || typeof window === "undefined") return;
  // 讀不出來就保持「還沒讀好」，不當成沒有漫卷（理由同 story-storage）
  let sessions: VnSession[];
  let messages: VnMessage[];
  try {
    [sessions, messages] = await readWithReopen(vnDb, () => Promise.all([
      vnDb.sessions.toArray(),
      vnDb.messages.toArray(),
    ]));
  } catch (error) {
    console.warn("[VnStorage] hydration failed, will retry on next call:", error);
    return;
  }
  if (_hydrated) return;
  _messagesCache = messages;
  _sessionsCache = trimVnSessions(sessions);
  for (const message of messages) _messageBase.set(message.id, message);
  for (const session of _sessionsCache) _sessionBase.set(session.id, session);
  // 上次刪到一半就關掉：接著刪完
  dropDeleted(true);
  _hydrated = true;
}

export function loadVnSessions(): VnSession[] {
  dropDeleted();
  return visibleSessions().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createOrGetVnSession(characterId: string): VnSession {
  const gone = dropDeleted();
  const owner = characterId.trim();
  const existing = visibleSessions().find((s) => s.characterId === owner);
  if (existing) return existing;

  // 編號由角色決定：兩個分頁同時開第一章才會落在同一份。刪過整篇就換下一號
  let id = `vn_sess_${owner}`;
  for (let n = 2; gone.sessions.includes(id) || _sessionsCache.some((s) => s.id === id); n++) id = `vn_sess_${owner}_${n}`;
  const session: VnSession = {
    id,
    characterId: owner,
    updatedAt: new Date().toISOString(),
    chapters: [],
    activeChapterIndex: -1,
  };
  _sessionsCache.unshift(session);
  sessionWrites.put(session).catch(() => undefined);
  return session;
}

export function loadVnMessages(sessionId: string): VnMessage[] {
  dropDeleted();
  return _messagesCache
    .filter((m) => m.sessionId === sessionId)
    .sort(byVnOrder);
}

export function loadVnMessagesForChapter(sessionId: string, chapterIndex: number): VnMessage[] {
  dropDeleted();
  return _messagesCache
    .filter((m) => m.sessionId === sessionId && m.chapterIndex === chapterIndex)
    .sort(byVnOrder);
}

export function pushVnMessage(
  input: Omit<VnMessage, "id" | "createdAt">
): VnMessage {
  const message: VnMessage = {
    ...input,
    id: generateId("vn_msg"),
    createdAt: new Date().toISOString(),
    seq: nextSeq(),
  };
  if (isVnChapterGone(message.sessionId, message.chapterIndex)) return message;
  _messagesCache.push(message);
  messageWrites.put(message).catch(() => undefined);

  const preview = previewOf(message);
  updateVnSession(message.sessionId, {
    lastMessageId: message.id,
    lastMessagePreview: preview,
    updatedAt: message.createdAt,
  });

  return message;
}

/** 章的起訖和會話預覽不能停在已經刪掉的訊息上 */
function removeVnMessages(ids: string[]): void {
  const lost = new Set(ids);
  const removed = _messagesCache.filter((m) => lost.has(m.id));
  _messagesCache = _messagesCache.filter((m) => !lost.has(m.id));
  for (const id of ids) _messageBase.delete(id);
  messageWrites.deleteMany(ids).catch(() => undefined);
  for (const sessionId of new Set(removed.map((m) => m.sessionId))) {
    const session = _sessionsCache.find((s) => s.id === sessionId);
    if (!session) continue;
    const left = _messagesCache.filter((m) => m.sessionId === sessionId).sort(byVnOrder);
    let changed = false;
    const chapters = session.chapters.map((chapter) => {
      const startGone = lost.has(chapter.startMessageId);
      const endGone = chapter.endMessageId !== undefined && lost.has(chapter.endMessageId);
      if (!startGone && !endGone) return chapter;
      changed = true;
      const own = left.filter((m) => m.chapterIndex === chapter.index);
      return {
        ...chapter,
        ...(startGone ? { startMessageId: own[0]?.id ?? "" } : {}),
        ...(endGone ? { endMessageId: own.at(-1)?.id } : {}),
      };
    });
    const lastGone = session.lastMessageId !== undefined && lost.has(session.lastMessageId);
    if (!changed && !lastGone) continue;
    updateVnSession(sessionId, { chapters, ...(lastGone ? lastMessageOf(sessionId) : {}), updatedAt: session.updatedAt });
  }
}

export function deleteVnMessage(messageId: string): void {
  removeVnMessages([messageId]);
}

/** 「刪除以下」會刪掉的訊息：照畫面的先後，這則和它後面的（後面章節的也算）；這個會話沒有這則就是空的 */
export function loadVnMessagesFrom(sessionId: string, messageId: string): VnMessage[] {
  const all = loadVnMessages(sessionId);
  const start = all.findIndex((m) => m.id === messageId);
  return start < 0 ? [] : all.slice(start);
}

/** 重寫失敗時把剛拿掉的訊息原樣放回 */
export function restoreVnMessages(messages: VnMessage[]): void {
  const gone = dropDeleted();
  const missing = messages.filter((message, i) => !isGone(gone, message.sessionId, message.chapterIndex) && !_messagesCache.some((m) => m.id === message.id) && messages.findIndex((m) => m.id === message.id) === i);
  const back = missing.map((message) => (message.seq === undefined ? { ...message, seq: nextSeq() } : message));
  _messagesCache.push(...back);
  messageWrites.putMany(back).catch(() => undefined);
}

export function deleteVnMessagesFrom(sessionId: string, messageId: string): void {
  const idsToDelete = loadVnMessagesFrom(sessionId, messageId).map((m) => m.id);
  if (idsToDelete.length > 0) removeVnMessages(idsToDelete);
}

export function editVnMessage(messageId: string, newRawContent: string): void {
  dropDeleted();
  const idx = _messagesCache.findIndex((m) => m.id === messageId);
  if (idx === -1) return;
  const before = _messagesCache[idx];
  const next: VnMessage = { ...before, rawContent: newRawContent };
  if (before.frameAudio) {
    // 唸的那句改掉了才拿掉語音；對不上原文的（翻譯等）留著，免得白白重做
    const kept = Object.entries(before.frameAudio).filter(([, audio]) =>
      newRawContent.includes(audio.synthesizedFromText) || !before.rawContent.includes(audio.synthesizedFromText));
    if (kept.length) next.frameAudio = Object.fromEntries(kept);
    else delete next.frameAudio;
  }
  _messagesCache[idx] = next;
  messageWrites.put(next).catch(() => undefined);
  const session = _sessionsCache.find((s) => s.id === next.sessionId);
  if (session?.lastMessageId === messageId) updateVnSession(session.id, { lastMessagePreview: previewOf(next), updatedAt: session.updatedAt });
}

export function updateVnMessageFrameAudio(
  messageId: string,
  frameIndex: number,
  audio: VnFrameAudio,
): VnMessage | null {
  dropDeleted();
  const idx = _messagesCache.findIndex((m) => m.id === messageId);
  if (idx === -1) return null;
  const frameAudio = {
    ..._messagesCache[idx].frameAudio,
    [frameIndex]: audio,
  };
  _messagesCache[idx] = {
    ..._messagesCache[idx],
    frameAudio,
  };
  messageWrites.put(_messagesCache[idx]).catch(() => undefined);
  return _messagesCache[idx];
}

function updateVnSession(sessionId: string, updates: Partial<VnSession>): VnSession | null {
  dropDeleted();
  const idx = _sessionsCache.findIndex((s) => s.id === sessionId);
  if (idx === -1) return null;
  const next: VnSession = {
    ..._sessionsCache[idx],
    ...updates,
    updatedAt: updates.updatedAt || new Date().toISOString(),
  };
  _sessionsCache[idx] = next;
  sessionWrites.put(next).catch(() => undefined);
  return next;
}

export function saveVnLayoutPrefs(sessionId: string, prefs: VnLayoutPrefs): void {
  updateVnSession(sessionId, { layoutPrefs: prefs });
}

function updateVnChapter(sessionId: string, chapterIndex: number, update: (chapter: VnChapterMeta) => Partial<VnChapterMeta> | null): void {
  dropDeleted();
  const session = _sessionsCache.find((s) => s.id === sessionId);
  const chapter = session && findVnChapter(session, chapterIndex);
  const updates = chapter && update(chapter);
  if (!session || !updates) return;
  updateVnSession(sessionId, { chapters: session.chapters.map((item) => (item === chapter ? { ...item, ...updates } : item)) });
}

export function updateChapterBeats(sessionId: string, chapterIndex: number, beats: VnBeat[]): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ beats }));
}

export function setActiveBeatIndex(sessionId: string, chapterIndex: number, beatIndex: number): void {
  updateVnChapter(sessionId, chapterIndex, (chapter) =>
    (chapter.beats?.length ? { activeBeatIndex: Math.max(0, Math.min(beatIndex, chapter.beats.length - 1)) } : null));
}

export function formatBeatsForPrompt(chapter: VnChapterMeta): { beatsList: string; currentBeat: string } {
  const beats = chapter.beats;
  if (!beats || beats.length === 0) return { beatsList: "", currentBeat: "" };
  const activeIdx = Math.max(0, Math.min(chapter.activeBeatIndex ?? 0, beats.length - 1));
  const lines = beats.map((b, i) => {
    const marker = i < activeIdx ? "✓" : i === activeIdx ? "→" : " ";
    return `${marker} ${i + 1}. ${b.title}`;
  });
  const current = beats[activeIdx];
  const currentText = current
    ? `${current.title}${current.description ? `：${current.description}` : ""}`
    : "";
  return { beatsList: lines.join("\n"), currentBeat: currentText };
}

export function startNewChapter(
  sessionId: string,
  title: string,
  subtitle?: string
): VnChapterMeta | null {
  dropDeleted();
  const session = _sessionsCache.find((s) => s.id === sessionId);
  if (!session || !title.trim()) return null;

  const index = nextVnChapterIndex(session, _messagesCache.filter((m) => m.sessionId === sessionId));
  const chapter: VnChapterMeta = {
    id: generateId("vn_ch"),
    index,
    title,
    subtitle,
    startMessageId: "",
    archived: false,
  };

  const updatedChapters = [...session.chapters, chapter];
  updateVnSession(sessionId, {
    chapters: updatedChapters,
    activeChapterIndex: index,
    nextChapterIndex: index + 1,
  });

  return chapter;
}

export function archiveChapter(sessionId: string, chapterIndex: number): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ archived: true, endMessageId: loadVnMessagesForChapter(sessionId, chapterIndex).at(-1)?.id }));
}

export function updateChapterSummary(
  sessionId: string,
  chapterIndex: number,
  summary: string
): void {
  updateVnChapter(sessionId, chapterIndex, () => ({ summaryContent: summary, summaryTimestamp: new Date().toISOString() }));
}

export function updateChapterStartMessageId(
  sessionId: string,
  chapterIndex: number,
  messageId: string
): void {
  updateVnChapter(sessionId, chapterIndex, (chapter) => (chapter.startMessageId ? null : { startMessageId: messageId }));
}

// ── 刪一章、刪整篇 ──

/** 視窗上寫的那一份：按確認時要跟存著的一模一樣才刪 */
export type VnDeleteScope = {
  characterId: string;
  /** 只刪這一章；沒有就是整篇 */
  chapterId?: string;
  sessionIds: string[];
  /** 第幾章（從 1 起）和章名，刪一章時才有 */
  position?: number;
  title?: string;
  chapters: number;
  messages: number;
  /** 整理過總結的章：可能已經寫進長期記憶 */
  summarized: boolean;
  stamp: string;
};

function vnDeleteScope(characterId: string, chapterId?: string): VnDeleteScope | null {
  dropDeleted();
  const sessions = _sessionsCache.filter((session) => session.characterId === characterId && (!chapterId || session.chapters.some((chapter) => chapter.id === chapterId)));
  const chapters = sessions.flatMap((session) => session.chapters.map((chapter, position) => ({ chapter, position, sessionId: session.id })))
    .filter((item) => !chapterId || item.chapter.id === chapterId);
  if (!chapters.length) return null;
  const ids = _messagesCache.filter((m) => sessions.some((session) => session.id === m.sessionId)
    && (!chapterId || chapters.some((item) => item.sessionId === m.sessionId && item.chapter.index === m.chapterIndex))).map((m) => m.id).sort();
  return {
    characterId,
    chapterId,
    sessionIds: sessions.map((session) => session.id),
    ...(chapterId ? { position: chapters[0].position + 1, title: chapters[0].chapter.title } : {}),
    chapters: chapters.length,
    messages: ids.length,
    summarized: chapters.some((item) => Boolean(item.chapter.summaryContent)),
    stamp: JSON.stringify([chapters.map((item) => [item.sessionId, item.chapter.id, item.position]), ids]),
  };
}

/** 讀現在真的存著的（別的分頁剛寫的也算），再算會刪掉什麼。讀不到會丟錯；已經沒有了回 null */
export async function readVnDeleteScope(characterId: string, chapterId?: string): Promise<VnDeleteScope | null> {
  await waitForWrites(4_000);
  const [sessions, messages] = await readWithReopen(vnDb, async () => {
    const rows = await vnDb.sessions.where("characterId").equals(characterId).toArray();
    return [rows, await vnDb.messages.where("sessionId").anyOf(rows.map((row) => row.id)).toArray()] as const;
  });
  // 還沒存進去的以手上的為準
  const latest = <T extends { id: string }>(rows: readonly T[], unsaved: Array<[string, T | null]>, mine: (row: T) => boolean): T[] => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const [id, row] of unsaved) { if (row && mine(row)) byId.set(id, row); else byId.delete(id); }
    return [...byId.values()];
  };
  for (const row of sessions) if (!sessionWrites.isPending(row.id)) _sessionBase.set(row.id, row);
  for (const row of messages) if (!messageWrites.isPending(row.id)) _messageBase.set(row.id, row);
  const mySessions = latest(sessions, sessionWrites.unsaved(), (row) => row.characterId === characterId);
  const ids = new Set([...mySessions, ..._sessionsCache.filter((row) => row.characterId === characterId)].map((row) => row.id));
  _sessionsCache = [..._sessionsCache.filter((row) => row.characterId !== characterId), ...mySessions];
  _messagesCache = [..._messagesCache.filter((row) => !ids.has(row.sessionId)), ...latest(messages, messageWrites.unsaved(), (row) => ids.has(row.sessionId))];
  dropDeleted(true);
  emitVnChange();
  return vnDeleteScope(characterId, chapterId);
}

/** 跟視窗上那一份不一樣就不刪，回 false。角色、立繪、場景、主題、寫法設定都不在這裡面 */
export function deleteVnScope(scope: VnDeleteScope): boolean {
  if (vnDeleteScope(scope.characterId, scope.chapterId)?.stamp !== scope.stamp) return false;
  const chapters = _sessionsCache.filter((session) => scope.sessionIds.includes(session.id))
    .flatMap((session) => session.chapters.filter((chapter) => chapter.id === scope.chapterId).map((chapter) => ({ id: chapter.id, sessionId: session.id, index: chapter.index })));
  markVnDeleted(scope.chapterId ? [] : scope.sessionIds, chapters);
  dropDeleted(true);
  return true;
}

export type VnProjectionEntry = {
  id: string;
  timestamp: string;
  content: string;
};

function compactText(text: string, maxLen = 160): string {
  // 只拿掉長得像標籤的；「< 0」「> 10」這種是內文
  const plain = text
    .replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][\w:.-]*(?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*\s*\/?>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "";
  return plain.length > maxLen ? `${clipText(plain, maxLen)}...` : plain;
}

export function loadVnProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string }
): VnProjectionEntry[] {
  dropDeleted();
  const session = visibleSessions().find((s) => s.characterId === characterId);
  if (!session) return [];

  const projections: VnProjectionEntry[] = [];

  for (const chapter of session.chapters) {
    if (!chapter.archived || !chapter.summaryContent) continue;
    const ts = chapter.summaryTimestamp || session.updatedAt;
    if (options?.afterTimestamp && compareTime(ts, options.afterTimestamp) <= 0) continue;

    const snippet = compactText(chapter.summaryContent, 500);
    if (!snippet) continue;

    const formattedTs = formatChatTimestamp(ts);
    projections.push({
      id: `vn_projection_${chapter.id}`,
      timestamp: ts,
      // 漫卷是一起寫的故事：標成漫卷、註明不是真的發生
      content: `[漫卷 ${formattedTs}] （故事情節，不是真的發生）${snippet}`,
    });
  }

  return projections;
}

// ── Global VN Config (key-value in IndexedDB) ──

let _configCache: Record<string, string> = {};
let _configHydrated = false;
/** 讀完之前就改過的：慢到的舊值不能蓋掉 */
const _configTouched = new Set<string>();

async function hydrateConfig(): Promise<void> {
  if (_configHydrated) return;
  try {
    const rows = await readWithReopen(vnDb, () => vnDb.config.toArray());
    for (const r of rows) if (!_configTouched.has(r.key)) _configCache[r.key] = r.value;
  } catch { return; }
  _configHydrated = true;
}

// Call during app init (alongside hydrateVnStorage)
hydrateVnStorage().then(() => hydrateConfig());

export function loadVnConfig(key: string): string {
  return _configCache[key] || "";
}

export function saveVnConfig(key: string, value: string): void {
  if (!_configHydrated) _configTouched.add(key);
  if (value) {
    _configCache[key] = value;
    configWrites.put({ key, value }).catch(() => undefined);
  } else {
    delete _configCache[key];
    configWrites.deleteMany([key]).catch(() => undefined);
  }
}
