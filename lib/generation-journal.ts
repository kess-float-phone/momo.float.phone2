// lib/generation-journal.ts — 生成到一半的底稿：頁面被重新整理、被系統關掉時，
// 已經收到的字和她剛寫的內容還在，下次開啟接回來。不會自動重送（API 按次計費）。
// 放 localStorage：頁面要關的那一刻只有它寫得進去；收完就刪，平常是空的。

import type { ReplyLimit } from "./reply-limit";
import { claimAcrossTabs } from "./generation-runs";

const JOURNAL_PREFIX = "float_generation_journal_v1:";
const WRITE_INTERVAL_MS = 300;
const STAY_CHECK_MS = 5_000;
/** 放太久的不接回來（中間可能已經重新聊過很多輪） */
const STALE_MS = 24 * 60 * 60_000;

export type GenerationJournalKind = "chat" | "offline" | "dream" | "story" | "calendar";
export type GenerationJournalEntry = {
    key: string;
    kind: GenerationJournalKind;
    /** 聊天室或角色的 id */
    ownerId: string;
    startedAt: number;
    /** 已經收到的字 */
    text: string;
    /** 整則都收到了，正在一條條存（值是開始存的時間）：接回來時只補還沒存的 */
    receivedAt?: number;
    /** 收到一半斷線，text 只有前面那段 */
    partial?: boolean;
    /** 還沒存起來的、她這次寫的內容 */
    input?: string;
    /** 他自己主動傳的（追問、定時）：一個字都沒收到就不用提 */
    background?: boolean;
    /** 整輪收完才開始一則則出現的（追發、主動傳）：這幾則是哪一批、誰說的 */
    batch?: { id: string; senderCharacterId?: string; senderName?: string; followUpIndex?: number; proactiveId?: string; only?: ReplyLimit };
};

type LiveJournal = { entry: GenerationJournalEntry; dirty: boolean; wroteAt: number };
const live = new Map<string, LiveJournal>();
let listening = false;

function write(item: LiveJournal): boolean {
    item.dirty = false;
    item.wroteAt = Date.now();
    try {
        localStorage.setItem(JOURNAL_PREFIX + item.entry.key, JSON.stringify(item.entry));
        return true;
    } catch { item.dirty = true; return false; /* 空間滿了：不影響生成，下次要存時再補這一段 */ }
}

/** 切到背景、鎖屏、要關掉時把手上的字全部寫下去。 */
export function flushGenerationJournals(): void {
    for (const item of live.values()) if (item.dirty) write(item);
}

/** 頁面正在關：這時請求會被瀏覽器中斷，看起來像「失敗收尾」，底稿不能跟著刪 */
let closing = false;
/** 頁面正在關：這時不要再補送請求，送出去也收不到 */
export function isPageClosing(): boolean {
    return closing;
}
const endedWhileClosing = new Set<string>();

function remove(key: string): void {
    try { localStorage.removeItem(JOURNAL_PREFIX + key); } catch { /* 下次開啟會當成放太久清掉 */ }
}

function listen(): void {
    if (listening || typeof window === "undefined" || typeof document === "undefined") return;
    listening = true;
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushGenerationJournals(); });
    const onClosing = () => {
        closing = true;
        flushGenerationJournals();
    };
    // 頁面沒真的關掉、又回來了：關頁期間收完的現在才刪
    const onStay = () => {
        closing = false;
        for (const key of endedWhileClosing) if (!live.has(key)) remove(key);
        endedWhileClosing.clear();
    };
    // 重新整理時請求在 pagehide 之前就會被中斷，要更早知道；只是下載檔案之類沒離開的，幾秒後復原
    window.addEventListener("beforeunload", () => {
        onClosing();
        setTimeout(onStay, STAY_CHECK_MS);
    });
    window.addEventListener("pagehide", onClosing);
    window.addEventListener("pageshow", onStay);
}

export type GenerationJournal = { append: (text: string) => void; /** 有沒有真的寫下去；沒有的話就不要慢慢出現 */ received: (text: string) => boolean; markPartial: () => void; reset: () => void; end: () => void };

export function beginGenerationJournal(kind: GenerationJournalKind, ownerId: string, input?: string, background = false): GenerationJournal {
    if (typeof localStorage === "undefined") return { append: () => undefined, received: () => true, markPartial: () => undefined, reset: () => undefined, end: () => undefined };
    listen();
    const key = `${kind}:${ownerId}`;
    const item: LiveJournal = { entry: { key, kind, ownerId, startedAt: Date.now(), text: "", ...(input ? { input } : {}), ...(background ? { background } : {}) }, dirty: false, wroteAt: 0 };
    live.set(key, item);
    write(item);
    const current = () => live.get(key) === item;
    return {
        append: text => {
            if (!text || !current()) return;
            item.entry.text += text;
            item.dirty = true;
            if (Date.now() - item.wroteAt >= WRITE_INTERVAL_MS) write(item);
        },
        /** 整則收完、要開始一條條存之前 */
        received: text => {
            if (!current()) return false;
            item.entry.text = text;
            item.entry.receivedAt = Date.now();
            return write(item);
        },
        markPartial: () => {
            if (!current()) return;
            item.entry.partial = true;
            write(item);
        },
        /** 這一輪收到的字已經存成訊息：底稿清空，接著等下一輪 */
        reset: () => {
            // 頁面正在關：剛存的訊息不一定寫得進資料庫，底稿留著，接回來時只補缺的
            if (!current() || closing) return;
            item.entry.text = "";
            delete item.entry.receivedAt;
            delete item.entry.partial;
            write(item);
        },
        end: () => {
            if (!current()) return;
            live.delete(key);
            if (closing) endedWhileClosing.add(key);
            else remove(key);
        },
    };
}

/** 整輪已經收到、要一則則出現：每一批自己一份底稿，同一個聊天室可以同時有好幾批 */
export function keepReceivedReply(sessionId: string, text: string, batch: NonNullable<GenerationJournalEntry["batch"]>): { saved: boolean; end: () => void } {
    if (typeof localStorage === "undefined") return { saved: true, end: () => undefined };
    listen();
    const key = `chat:${sessionId}#${batch.id}`;
    const at = Date.now();
    const item: LiveJournal = { entry: { key, kind: "chat", ownerId: sessionId, startedAt: at, receivedAt: at, text, background: true, batch }, dirty: false, wroteAt: 0 };
    live.set(key, item);
    const saved = write(item);
    // 別的分頁看到這把鎖就不會來接
    const lock = claimAcrossTabs(key);
    return {
        saved,
        end: () => {
            if (live.get(key) !== item) return;
            live.delete(key);
            if (closing) endedWhileClosing.add(key);
            else remove(key);
            void lock.then(release => release?.());
        },
    };
}

/** 拿出上次沒收完的底稿並清掉；別的分頁還在寫的不碰。 */
export async function takeInterruptedGenerations(now = Date.now()): Promise<GenerationJournalEntry[]> {
    if (typeof localStorage === "undefined") return [];
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key?.startsWith(JOURNAL_PREFIX)) keys.push(key);
    }
    const out: GenerationJournalEntry[] = [];
    for (const storageKey of keys) {
        const key = storageKey.slice(JOURNAL_PREFIX.length);
        if (live.has(key)) continue;
        const release = await claimAcrossTabs(key);
        if (!release) continue;
        try {
            const entry = JSON.parse(localStorage.getItem(storageKey) ?? "null") as GenerationJournalEntry | null;
            localStorage.removeItem(storageKey);
            if (entry && typeof entry.ownerId === "string" && typeof entry.text === "string" && now - Number(entry.startedAt) < STALE_MS) out.push({ ...entry, key });
        } catch {
            localStorage.removeItem(storageKey);
        } finally {
            release();
        }
    }
    return out.sort((a, b) => a.startedAt - b.startedAt);
}

// ── 還沒存起來的輸入：接回來後交還給輸入框 ──

const recoveredInputs = new Map<string, string>();
export const GENERATION_INPUT_RECOVERED_EVENT = "float-generation-input-recovered";

export function giveBackInput(key: string, input: string): void {
    recoveredInputs.set(key, input);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GENERATION_INPUT_RECOVERED_EVENT, { detail: { key } }));
}

/** 只看不拿走：還放不回去時先留著 */
export const peekRecoveredInput = (key: string): string => recoveredInputs.get(key) ?? "";

export function takeRecoveredInput(key: string): string {
    const input = recoveredInputs.get(key) ?? "";
    recoveredInputs.delete(key);
    return input;
}

/** 斷在半路的文字：尾巴沒寫完的標籤（[語音:…、<summary…）去掉，前面照留。 */
export function trimPartialReply(text: string, thinkingTag?: string): string {
    const tags = [...new Set(["thinking", "think", "thought", ...(thinkingTag && /^[\w\u4e00-\u9fff-]+$/.test(thinkingTag) ? [thinkingTag] : [])])];
    let out = text;
    for (const tag of tags) {
        const open = out.toLowerCase().lastIndexOf(`<${tag.toLowerCase()}>`);
        if (open >= 0 && !out.toLowerCase().includes(`</${tag.toLowerCase()}>`, open)) out = out.slice(0, open);
    }
    return out
        .replace(/(?:\[[^\]\n]*|【[^】\n]*|<[^>\n]*)$/, "")
        .trimEnd();
}
