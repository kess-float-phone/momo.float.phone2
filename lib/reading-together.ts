// lib/reading-together.ts — 共讀紀錄：她選了陪讀角色看書時，記下哪天看了哪本、看到哪一章、他寫在讀過段落上的批註。
// 同一天同一本同一個角色只有一筆，邊看邊更新。書的內文不存。讀取端見 short-term-assembler 的 loadReadingTogetherEntries。
import { splitBilingualText } from "./bilingual-text";
import { clipText } from "./clip-text";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { markLine } from "./reading-marks";
import type { BookChapter, ReadingAnnotation, ReadingMark } from "./reading-types";
import { compareTime } from "./time-order";

export const READING_TOGETHER_KEY = "float_reading_together_v1";
registerKvMigration(READING_TOGETHER_KEY);

/** 一段或一頁停在畫面上滿幾秒才算看過；PDF 一頁常常比畫面長，要久一點 */
export const SEEN_SECONDS = 2;
export const SEEN_SECONDS_PDF = 10;
/** 有翻頁或捲動：看滿這麼多秒就記；沒有動過：停留滿一分鐘才記 */
export const MOVED_SECONDS = 15;
export const STAYED_SECONDS = 60;
/** 在一章裡停滿幾秒，才寫成「看到這一章」 */
const CHAPTER_SECONDS = 15;
/** 一筆最多留最近幾則批註、每則幾個字、合計幾個字 */
export const MAX_NOTES = 6;
export const MAX_NOTE_CHARS = 80;
export const MAX_NOTES_CHARS = 300;
const MAX_RECORDS = 300;
const TOUCH_MS = 60_000;

/** 批註：id 是批註的編號，at 是她讀到那段的時間 */
export type ReadingNote = { id: string; chapter: string; text: string; at: string };
export type ReadingTogetherRecord = {
    id: string; characterId: string; bookId: string; title: string; day: string;
    chapterIndex: number; chapter: string;
    /** 看到這一章的時間；舊紀錄沒有 */
    chapterAt?: string;
    /** 這天開始記的時間 */
    startedAt: string;
    /** 最後看的時間 */
    at: string;
    notes: ReadingNote[];
    /** 她自己劃的線、寫的批註；上限和 notes 一樣，各算各的。舊紀錄沒有 */
    mine?: ReadingNote[];
};

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const oneLine = (text: string, max: number) => { const line = text.replace(/\s+/g, " ").trim(); return line.length > max ? `${clipText(line, max - 1)}…` : line; };
const markText = (mark: ReadingMark) => oneLine(markLine(mark, 24), MAX_NOTE_CHARS);
const noteText = (content: string) => oneLine(splitBilingualText(content)?.original ?? content, MAX_NOTE_CHARS);

/** 讀不出來回 null：這時不寫，免得把看不懂的存檔蓋掉 */
function readAll(): ReadingTogetherRecord[] | null {
    const raw = kvGet(READING_TOGETHER_KEY);
    if (!raw) return [];
    try {
        const list = JSON.parse(raw);
        return Array.isArray(list) ? list.filter(item => item && typeof item === "object") : null;
    } catch { return null; }
}
/** 先讀最新的再改；沒有變就不寫 */
function change(edit: (list: ReadingTogetherRecord[]) => ReadingTogetherRecord[]): void {
    const list = readAll();
    if (!list) return;
    const next = edit(list);
    if (next.length !== list.length || next.some((item, i) => item !== list[i])) kvSet(READING_TOGETHER_KEY, JSON.stringify(next));
}

/** 留最近的幾則，字數滿了就停 */
function capNotes(notes: ReadingNote[]): ReadingNote[] {
    const kept: ReadingNote[] = [];
    let chars = 0;
    // 同一時間的照編號排，每次算都留同樣幾則
    for (const note of [...notes].sort((a, b) => compareTime(b.at, a.at) || (a.id < b.id ? 1 : -1))) {
        if (kept.length >= MAX_NOTES || chars + note.text.length > MAX_NOTES_CHARS) break;
        kept.push(note);
        chars += note.text.length;
    }
    return kept.reverse();
}

/** 到 until 為止看到哪一章。那之後才看到的不說，退回那時讀過的批註在哪一章；都不知道就空著 */
function chapterBy(item: ReadingTogetherRecord, until: string): string {
    if (compareTime(item.chapterAt ?? item.at, until) <= 0) return item.chapter;
    const read = [...(item.notes ?? []), ...(item.mine ?? [])].filter(note => compareTime(note.at, until) <= 0);
    return read.sort((a, b) => compareTime(a.at, b.at)).at(-1)?.chapter ?? "";
}

/**
 * 這位角色在這段時間裡的共讀紀錄，舊到新；時間在未來的（手機調過時間）不給。
 * 邊看邊聊時整理只到 untilTimestamp：那時已經讀到的批註先給，之後的留給下次，不漏也不重複。
 */
export function loadReadingTogether(characterId: string, afterTimestamp?: string, untilTimestamp?: string): ReadingTogetherRecord[] {
    const now = new Date().toISOString();
    const until = untilTimestamp && compareTime(untilTimestamp, now) < 0 ? untilTimestamp : now;
    const fresh = (note: ReadingNote) => compareTime(note.at, until) <= 0 && (!afterTimestamp || compareTime(note.at, afterTimestamp) > 0);
    return (readAll() ?? [])
        .filter(item => item.characterId === characterId && item.title && Number.isFinite(Date.parse(item.at)) && compareTime(item.at, now) <= 0 && compareTime(item.startedAt ?? item.at, until) <= 0
            && !(afterTimestamp && compareTime(item.at, afterTimestamp) <= 0))
        // 整理過的批註不再送，只留之後才讀到的
        .map(item => ({
            ...item,
            chapter: chapterBy(item, until),
            at: compareTime(item.at, until) > 0 ? until : item.at,
            notes: (item.notes ?? []).filter(fresh),
            ...(item.mine ? { mine: item.mine.filter(fresh) } : {}),
        }))
        .sort((a, b) => compareTime(a.at, b.at));
}

export type ReadingUpdate = { characterId: string; bookId: string; title: string; chapterIndex: number; chapter: string; notes: ReadingNote[]; mine?: ReadingNote[] };

export function recordReadingTogether(update: ReadingUpdate, now = new Date()): void {
    const at = now.toISOString(), day = dayOf(now), id = `${update.characterId}|${update.bookId}|${day}`;
    change(list => {
        const old = list.find(item => item.id === id);
        // 前幾天記過的同一則（回到同一頁再看一次）不重複記
        const before = list.filter(item => item.id !== id && item.characterId === update.characterId && item.bookId === update.bookId);
        const merge = (key: "notes" | "mine") => {
            const known = new Set(before.flatMap(item => (item[key] ?? []).map(note => note.id)));
            const kept = new Map((old?.[key] ?? []).map(note => [note.id, note]));
            for (const note of update[key] ?? []) if (!known.has(note.id)) kept.set(note.id, { ...note, at: kept.get(note.id)?.at ?? note.at });
            return capNotes([...kept.values()]);
        };
        const notes = merge("notes"), mine = merge("mine");
        const chapterAt = old && old.chapterIndex >= update.chapterIndex ? old.chapterAt : at;
        const place = { ...(old && old.chapterIndex > update.chapterIndex ? { chapterIndex: old.chapterIndex, chapter: old.chapter } : { chapterIndex: update.chapterIndex, chapter: oneLine(update.chapter, 40) }), ...(chapterAt ? { chapterAt } : {}) };
        const next: ReadingTogetherRecord = { id, characterId: update.characterId, bookId: update.bookId, title: oneLine(update.title, 60), day, ...place, startedAt: old?.startedAt ?? at, at, notes, ...(mine.length ? { mine } : {}) };
        if (!old) return [...list, next].slice(-MAX_RECORDS);
        const same = JSON.stringify({ ...next, at: "" }) === JSON.stringify({ ...old, at: "" });
        const gap = now.getTime() - Date.parse(old.at);
        // 內容沒變時一分鐘才更新一次時間；時鐘往回撥時不把時間改早
        if (same && gap < TOUCH_MS) return list;
        return list.map(item => item === old ? { ...next, at: gap < 0 ? old.at : at } : item);
    });
}

/** 她刪了批註：紀錄裡的那則一起拿掉 */
export function forgetReadingNote(annotationId: string): void {
    change(list => list.map(item => item.notes?.some(note => note.id === annotationId) ? { ...item, notes: item.notes.filter(note => note.id !== annotationId) } : item));
}
/** 批註改過字：已經記下的那則換成新的 */
export function refreshReadingNote(annotation: Pick<ReadingAnnotation, "id" | "content" | "private">): void {
    if (annotation.private) { forgetReadingNote(annotation.id); return; }
    const text = noteText(annotation.content);
    change(list => list.map(item => item.notes?.some(note => note.id === annotation.id && note.text !== text)
        ? { ...item, notes: item.notes.map(note => note.id === annotation.id ? { ...note, text } : note) } : item));
}
/** 她刪了自己的劃線或批註 */
export function forgetReadingMark(markId: string): void {
    change(list => list.map(item => item.mine?.some(note => note.id === markId) ? { ...item, mine: item.mine.filter(note => note.id !== markId) } : item));
}
export function refreshReadingMark(mark: ReadingMark): void {
    const text = markText(mark);
    change(list => list.map(item => item.mine?.some(note => note.id === mark.id && note.text !== text)
        ? { ...item, mine: item.mine.map(note => note.id === mark.id ? { ...note, text } : note) } : item));
}
export function forgetReadingBook(bookId: string): void { change(list => list.filter(item => item.bookId !== bookId)); unpick(item => item.bookId === bookId); }
export function forgetReadingCharacter(characterId: string): void { change(list => list.filter(item => item.characterId !== characterId)); unpick(item => item.characterId === characterId); }

// ── 她親手選的陪讀角色 ──
// 打開書時畫面會自動帶第一位聯絡人，存檔分不出是不是她選的；親手選的另外記。以前選的沒有這筆，照「聊過或寫過批註」判斷。

export const READING_PICKED_KEY = "float_reading_picked_v1";
registerKvMigration(READING_PICKED_KEY);
type Picked = { id: string; characterId: string; bookId: string };

function readPicked(): Picked[] | null {
    const raw = kvGet(READING_PICKED_KEY);
    if (!raw) return [];
    try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter(item => item && typeof item === "object") : null; } catch { return null; }
}
function unpick(match: (item: Picked) => boolean): void {
    const list = readPicked();
    if (list?.some(match)) kvSet(READING_PICKED_KEY, JSON.stringify(list.filter(item => !match(item))));
}
export function pickReadingCompanion(characterId: string, bookId: string): void {
    const list = readPicked(), id = `${characterId}|${bookId}`;
    if (list && !list.some(item => item.id === id)) kvSet(READING_PICKED_KEY, JSON.stringify([...list, { id, characterId, bookId }]));
}
export const isReadingCompanionPicked = (characterId: string, bookId: string): boolean => Boolean(readPicked()?.some(item => item.characterId === characterId && item.bookId === bookId));

// ── 看到哪裡 ──

/** 畫面上的位置。ends：這個畫面裡「整段都看得到結尾」的段落 */
export type ReadingSpot = { key: string; chapterIndex: number; ends: { chapterIndex: number; paragraphIndex: number }[]; seconds?: number };
type PageItem = { chapterIndex: number; paragraphIndex: number };

/** 翻頁：這一頁裡、沒有接到下一頁的段落 */
export function pageSpot(chapterIndex: number, page: number, pages: readonly (readonly PageItem[])[]): ReadingSpot | null {
    const items = pages[page];
    if (!items?.length) return null;
    const next = pages[page + 1]?.[0]?.paragraphIndex;
    const ends = [...new Set(items.map(item => item.paragraphIndex))].filter(index => index !== next).map(paragraphIndex => ({ chapterIndex, paragraphIndex }));
    return { key: `${chapterIndex}:p${page}`, chapterIndex, ends };
}

/** PDF：這一頁上的段落 */
export function pdfSpot(chapterIndex: number, page: number, chapters: readonly Pick<BookChapter, "index" | "paragraphPages">[]): ReadingSpot {
    const ends = chapters.flatMap(chapter => (chapter.paragraphPages ?? []).flatMap((at, paragraphIndex) => at === page ? [{ chapterIndex: chapter.index, paragraphIndex }] : []));
    return { key: `pdf${page}`, chapterIndex, ends, seconds: SEEN_SECONDS_PDF };
}

export type ScrollBlock = { chapterIndex: number; paragraphIndex: number; rect: () => { left: number; bottom: number } };
/** 上下捲、直排：量每一段的結尾（橫排是下緣、直排是左緣）有沒有在畫面裡。段落照順序排，用二分找第一段 */
export function scrollSpot(blocks: readonly ScrollBlock[], view: { left: number; right: number; top: number; bottom: number }, vertical: boolean): ReadingSpot | null {
    const [from, to] = vertical ? [-view.right, -view.left] : [view.top, view.bottom];
    if (to <= from || !blocks.length) return null;
    const end = (i: number) => { const rect = blocks[i].rect(); return vertical ? -rect.left : rect.bottom; };
    let low = 0, high = blocks.length;
    while (low < high) { const mid = (low + high) >> 1; if (end(mid) > from) high = mid; else low = mid + 1; }
    const ends: ReadingSpot["ends"] = [];
    // 小數誤差：貼齊邊緣的那一段算看得到
    for (let i = low; i < blocks.length && end(i) <= to + 1; i++) ends.push({ chapterIndex: blocks[i].chapterIndex, paragraphIndex: blocks[i].paragraphIndex });
    const first = blocks[Math.min(low, blocks.length - 1)];
    // 章的交界：下一章還沒讀到任何一段的結尾時，照最後讀完的那段算
    return { key: `${first.chapterIndex}:${first.paragraphIndex}`, chapterIndex: ends.at(-1)?.chapterIndex ?? first.chapterIndex, ends };
}

/** 一位角色陪著看一本書的這一段時間；換書、換人、跨到隔天都重新算 */
export class ReadingSession {
    private total = 0;
    private spots = new Map<string, number>();
    private ends = new Map<string, number>();
    private chapterTime = new Map<number, number>();
    private seen = new Map<string, string>();
    private moved = 0;
    private last = -1;
    private started = false;
    readonly day: string;
    constructor(private who: { characterId: string; bookId: string }, now = new Date()) { this.day = dayOf(now); }

    matches(characterId: string, bookId: string, now = new Date()): boolean {
        return this.who.characterId === characterId && this.who.bookId === bookId && this.day === dayOf(now);
    }

    /** 每秒一次：畫面停在哪 */
    tick(spot: ReadingSpot, now = new Date()): void {
        const need = spot.seconds ?? SEEN_SECONDS;
        const add = <K>(map: Map<K, number>, key: K) => { const n = (map.get(key) ?? 0) + 1; map.set(key, n); return n; };
        this.total += 1;
        if (add(this.spots, spot.key) === SEEN_SECONDS) this.moved += 1;
        add(this.chapterTime, spot.chapterIndex);
        this.last = spot.chapterIndex;
        for (const end of spot.ends) {
            const key = `${end.chapterIndex}:${end.paragraphIndex}`;
            if (add(this.ends, key) >= need && !this.seen.has(key)) this.seen.set(key, now.toISOString());
        }
    }

    /** 真的在看：動過而且看了一會兒，或停留夠久 */
    get reading(): boolean { return (this.moved >= 2 && this.total >= MOVED_SECONDS) || this.total >= STAYED_SECONDS; }

    /** 要記下的內容；還不算在看時回 null */
    update(title: string, chapters: readonly Pick<BookChapter, "index" | "title">[], annotations: readonly ReadingAnnotation[], now = new Date(), marks: readonly ReadingMark[] = []): ReadingUpdate | null {
        if (!this.reading) return null;
        // 開始記之前看過的段落，時間從現在算（先後照舊）：整理剛好在那十幾秒跑過也不會漏
        if (!this.started) [...this.seen.keys()].forEach((key, i, keys) => this.seen.set(key, new Date(now.getTime() - (keys.length - 1 - i)).toISOString()));
        this.started = true;
        const stayed = [...this.chapterTime].filter(([, seconds]) => seconds >= CHAPTER_SECONDS).map(([index]) => index);
        // 沒有一章停夠久：記停最久的那章，不記最後閃過去的
        const longest = [...this.chapterTime].reduce((best, now) => now[1] > best[1] ? now : best, [this.last, 0])[0];
        const chapterIndex = stayed.length ? Math.max(...stayed) : longest;
        const name = (index: number) => chapters.find(chapter => chapter.index === index)?.title?.trim() || `第 ${index + 1} 章`;
        const notes = annotations.flatMap(item => {
            const at = this.seen.get(`${item.chapterIndex}:${item.paragraphIndex}`);
            const text = noteText(item.content);
            // 只放他自己寫的、她已經讀到的；讀過之後才寫好的，時間照寫好的算
            // 共讀紀錄別的地方也會帶到：只有兩個人看得到的不記
            if (!at || !text || item.private || item.bookId !== this.who.bookId || item.characterId !== this.who.characterId) return [];
            return [{ id: item.id, chapter: oneLine(name(item.chapterIndex), 40), text, at: compareTime(item.createdAt, at) > 0 ? item.createdAt : at }];
        });
        const mine = marks.flatMap(item => {
            const at = this.seen.get(`${item.chapterIndex}:${item.paragraphIndex}`);
            if (!at || item.kind !== "text" || item.bookId !== this.who.bookId) return [];
            const written = item.updatedAt ?? item.createdAt;
            return [{ id: item.id, chapter: oneLine(name(item.chapterIndex), 40), text: markText(item), at: compareTime(written, at) > 0 ? written : at }];
        });
        return { ...this.who, title, chapterIndex, chapter: name(chapterIndex), notes, mine };
    }
}

// ── 給模型看的字 ──

export const READING_ENTRY_PREFIX = "reading_together_";
export const isReadingTogetherEntry = (entry: { id: string }): boolean => entry.id.startsWith(READING_ENTRY_PREFIX);

/** 第一行只寫事實（看了哪本、看到哪）；他的批註另起，不會被當成她說的話 */
export function readingTogetherText(record: ReadingTogetherRecord, names: { user: string; character: string }): string {
    const head = `${names.user}和${names.character}一起看書《${record.title}》${record.chapter ? `，看到「${record.chapter}」` : ""}`;
    const lines = (notes: readonly ReadingNote[]) => notes.map(note => `・（${note.chapter}）${note.text}`).join("\n");
    return [
        head,
        record.notes.length ? `${names.character}寫在書上的批註：\n${lines(record.notes)}` : "",
        record.mine?.length ? `${names.user}自己在書上劃的線、寫的批註（是${names.user}對書的看法，不是${names.user}生活裡發生的事）：\n${lines(record.mine)}` : "",
    ].filter(Boolean).join("\n");
}
export function readingTogetherRule(names: { user: string; character: string }): string {
    return `（共讀紀錄是一起看書的紀錄。禁止把書裡的情節、人物做的事當成${names.user}或${names.character}真的發生過的事；禁止說看過還沒看到的章節。）`;
}
export const READING_SUMMARY_RULE = "前面標了「共讀紀錄」的，是一起看書的紀錄：書名、看到哪一章、我寫在書上的批註。記成一起看了哪本書、看到哪裡、我的看法，並寫出書名；禁止把書裡的情節、人物做的事當成對方或我真的發生過的事，禁止寫成看過還沒看到的章節。寫明是對方自己劃的線、寫的批註的，是對方對這本書的看法，照這樣記，禁止寫成對方生活裡發生的事，也禁止寫成是我寫的。";
