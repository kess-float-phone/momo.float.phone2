// lib/memory-state.ts — 一件事現在怎樣了：還在、做完、取消、後來有新的說法。只有這一份算數。
// 整理時由模型指明，程式照寫；別的地方只讀，不再各自比字猜一次。
// 以前存的沒有 state：讀的時候從原本的欄位換算，不寫回去。原本的欄位也同時照寫，退回舊版一樣讀得到。
import { isPinned, hopeStateOf } from "./memory-rooms";
import { isUserMemory } from "./memory-patch";
import type { MemoryEntry } from "./memory-types";

/** same：已經記過，沒有新的；related：同一件事的另一段；update：改變或補上細節；done、cancelled：原本在等的事做完、取消了；joke：那條記的其實是玩笑、騙人的，這次說破了 */
export const ACTS = ["same", "related", "update", "done", "cancelled", "joke"] as const;
export type Act = (typeof ACTS)[number];
export const isAct = (value: unknown): value is Act => (ACTS as readonly unknown[]).includes(value);

export type StateName = "open" | "done" | "cancelled" | "updated";
export type MemoryState = { is: StateName; at: string; /** 是哪一條寫明的 */ by?: string; /** 裡面只有一部分變了，其他的還成立：字不動，送出時接著寫變的是什麼 */ partly?: true; /** 改狀態之前的分類和欄位：那句話收回時放得回去 */ category?: MemoryEntry["category"]; was?: Record<string, unknown> };

export function stateOf(entry: MemoryEntry): StateName {
    const meta = entry.metadata ?? {}, state = meta.state as Partial<MemoryState> | undefined, own = state?.partly ? "open" : state?.is;
    if (own === "open" || own === "done" || own === "cancelled" || own === "updated") return own;
    const past = meta.past as { kind?: string; joke?: boolean; scope?: string } | undefined;
    if (past) return past.kind === "cancel" ? "cancelled" : "updated";
    if (meta.closedBy || ["fulfilled", "disappointed"].includes(hopeStateOf(entry))) return "done";
    return "open";
}

/** 整理時寫明「還在等」的，或標成約定、盼著、便利貼的：還沒做的事 */
const saysOpen = (entry: MemoryEntry) => (entry.metadata?.state as Partial<MemoryState> | undefined)?.is === "open";
export const isPlan = (entry: MemoryEntry, now: number): boolean => entry.type === "long_term" && entry.metadata?.origin !== "box" && (saysOpen(entry) || entry.category === "promise" || entry.metadata?.room === "hopes" || isPinned(entry, now));
/** 還在等的那幾件 */
export const isOpenPlan = (entry: MemoryEntry, now: number): boolean => isPlan(entry, now) && stateOf(entry) === "open" && !entry.metadata?.fiction;

/** 「還有哪些約定」要列的：約定，和整理時寫明還在等的 */
export const isPromise = (entry: MemoryEntry): boolean => entry.category === "promise" || saysOpen(entry);
/** 整理時寫明還在等：分類不是約定也算 */
export const markOpen = (entry: MemoryEntry, now: string): MemoryEntry => ({ ...entry, metadata: { ...(entry.metadata ?? {}), state: { is: "open", at: now } satisfies MemoryState } });

/** 做完、取消之後：不再是約定或盼著的，便利貼拿下來，日期照真的發生那天 */
export function closeEntry(entry: MemoryEntry, is: "done" | "cancelled", now: string, { by, eventAt, timeSpan }: { by?: string; eventAt?: string; timeSpan?: string } = {}): MemoryEntry {
    const meta = entry.metadata ?? {};
    return {
        ...entry,
        ...(entry.category === "promise" ? { category: "experience" as const } : {}),
        metadata: {
            ...meta, state: { is, at: now, ...(by ? { by } : {}), category: entry.category, was: Object.fromEntries(["room", "roomFrom", "roomMovedAt", "hopeState", "pinDone", "eventAt", "timeSpan"].filter(key => meta[key] !== undefined).map(key => [key, meta[key]])) } satisfies MemoryState, ...(by ? { closedBy: by } : {}), ...(eventAt ? { eventAt } : {}), ...(timeSpan ? { timeSpan } : {}),
            ...(meta.room === "hopes" ? { room: "bond", roomFrom: "hopes", roomMovedAt: now, hopeState: is === "done" ? "fulfilled" : "disappointed", ...(is === "done" ? { fulfilledAt: now } : { disappointedAt: now }) } : {}),
            ...(meta.pinnedUntil ? { pinDone: now } : {}),
        },
    };
}

/** 她自己寫的、改過的：字、分類、房間都不動，只記下現在怎樣了 */
export const markHers = (entry: MemoryEntry, is: Exclude<StateName, "open">, now: string, by?: string): MemoryEntry => ({
    ...entry, metadata: { ...(entry.metadata ?? {}), state: { is, at: now, ...(by ? { by } : {}) } satisfies MemoryState, ...(is !== "updated" && entry.metadata?.pinnedUntil ? { pinDone: now } : {}) },
});

/** 一條裡寫了好幾件、只有一件變了，又分不開的：字不動，記下是哪一條說的 */
export const markPartly = (entry: MemoryEntry, now: string, by: string): MemoryEntry => ({ ...entry, metadata: { ...(entry.metadata ?? {}), state: { is: "updated", at: now, by, partly: true } satisfies MemoryState } });

/** 說它變了的那一條不在了（那句話收回、刪掉了）：照原本的，當成沒變過 */
export function reopen(entry: MemoryEntry, gone: (id: string) => boolean): MemoryEntry | null {
    const meta = entry.metadata ?? {}, state = meta.state as Partial<MemoryState> | undefined;
    // 換下來的那件事寫在 by 那條裡、這條只留其他的：整條還原
    if (typeof meta.splitBy === "string" && gone(meta.splitBy) && typeof meta.splitFrom === "string" && meta.splitAt === meta.contentEditedAt) {
        const { splitBy: _by, splitFrom, splitAt: _at, contentEditedAt: _edited, ...rest } = meta;
        return { ...entry, content: splitFrom, embedding: undefined, ...(meta.splitWas as Partial<MemoryEntry> | undefined ?? {}), metadata: { ...rest, splitWas: undefined } };
    }
    if (!state?.by || !gone(state.by)) return null;
    return { ...entry, metadata: before(meta, state), ...(state.category ? { category: state.category } : {}) };
}
const before = (meta: NonNullable<MemoryEntry["metadata"]>, state: Partial<MemoryState> | undefined) => {
    const { state: _state, closedBy: _by, pinDone: _pin, fulfilledAt: _done, disappointedAt: _off, ...rest } = meta;
    return { ...rest, ...(state?.was ?? {}) };
};

/** 現在找得到的編號 → 是哪一條。被併進別條的（absorbed），算在留下的那條上；之後又分開，就還是它自己 */
export function holders(entries: readonly MemoryEntry[]): Map<string, MemoryEntry> {
    const out = new Map(entries.flatMap(entry => (Array.isArray(entry.metadata?.absorbed) ? entry.metadata.absorbed as string[] : []).map(id => [id, entry] as const)));
    for (const entry of entries) out.set(entry.id, entry);
    return out;
}

/** 這幾條裡有沒有兩個人私下的：從它們寫出來的東西（期待、清單、側寫、核心）也要帶著這個記號 */
export const fromPrivate = (ids: readonly string[] | undefined, held: ReadonlyMap<string, MemoryEntry>): boolean => (ids ?? []).some(id => held.get(id)?.metadata?.private === true);

/** 要給別人看之前才問：根據的那幾條裡有私下的，或有一條已經不在了（看不出原本是不是），都當成私下的。held 要給存著的全部 */
export const mayBePrivate = (ids: readonly string[] | undefined, held: ReadonlyMap<string, MemoryEntry>): boolean => fromPrivate(ids, held) || (ids ?? []).some(id => !held.has(id));

/** 讀出來的這一批裡，說它變了的那條已經不在的，一律當成沒變過。給的要是這個角色全部的記憶 */
export function withReopened(entries: MemoryEntry[]): MemoryEntry[] {
    const byOf = (entry: MemoryEntry) => (entry.metadata?.state as Partial<MemoryState> | undefined)?.by ?? entry.metadata?.splitBy;
    if (!entries.some(byOf)) return entries;
    const held = holders(entries);
    /** 說它變了的那條被併掉了：改指留下的那條 */
    const follow = (entry: MemoryEntry): MemoryEntry => {
        const meta = entry.metadata ?? {}, state = meta.state as Partial<MemoryState> | undefined, now = (id: unknown) => typeof id === "string" ? held.get(id)?.id ?? id : id;
        if (now(state?.by) === state?.by && now(meta.splitBy) === meta.splitBy) return entry;
        return { ...entry, metadata: { ...meta, ...(state?.by ? { state: { ...state, by: now(state.by) } } : {}), ...(meta.closedBy ? { closedBy: now(meta.closedBy) } : {}), ...(meta.splitBy ? { splitBy: now(meta.splitBy) } : {}) } };
    };
    return entries.map(entry => byOf(entry) ? reopen(entry, id => !held.has(id)) ?? follow(entry) : entry);
}

/** 最近一次改寫完全是靠這幾則訊息：那幾則收回了，就換回改之前的那句和狀態，不問模型。不是這種情況回 null */
export function undoChange(entry: MemoryEntry, gone: ReadonlySet<string>): MemoryEntry | null {
    const meta = entry.metadata ?? {}, from = Array.isArray(meta.changedFrom) ? meta.changedFrom as string[] : [], state = meta.state as Partial<MemoryState> | undefined;
    if (!from.length || typeof meta.correctedFrom !== "string" || !from.every(id => gone.has(id))) return null;
    const { changedFrom: _from, correctedFrom, proofWas, howKnownWas, corrections, ...rest } = before(meta, state) as Record<string, unknown>;
    return { ...entry, content: correctedFrom as string, embedding: undefined, ...(state?.category ? { category: state.category } : {}), metadata: { ...rest, proof: proofWas, howKnown: howKnownWas, corrections: Array.isArray(corrections) ? corrections.slice(0, -1) : undefined } };
}

/** 接在後面的那句怎麼寫：收成一行，括號換半形 */
export const laterText = (by: string): string => by.replace(/\s+/g, " ").trim().replace(/[。\s]+$/, "").replace(/（/g, "(").replace(/）/g, ")");

/** 她寫的、分不開的那條照原樣送，後面接現在怎樣了；模型寫的那條內容已經是新的，不用接。by：說它變了的那一條現在寫什麼 */
export function stateNote(entry: MemoryEntry, by = ""): string {
    const state = entry.metadata?.state as Partial<MemoryState> | undefined, own = state?.is, said = laterText(by);
    if (!own || own === "open") return "";
    if (state.partly) return said ? `（裡面有一部分後來變了：${said}。其他的照舊）` : "";
    if (!isUserMemory(entry)) return "";
    if (said) return `（後來：${said}${own === "cancelled" ? "；禁止再催、再約、再提醒" : ""}）`;
    return own === "done" ? "（這件事後來做完了）" : own === "cancelled" ? "（這件事後來取消了：禁止再催、再約、再提醒）" : "（後來有新的說法，以比較新的那條為準）";
}
