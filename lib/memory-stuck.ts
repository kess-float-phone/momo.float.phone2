// lib/memory-stuck.ts
// 某一批整理一直失敗時怎麼往下走：不卡住後面，也不會一直扣呼叫，更不會默默丟掉。
// - 只算「內容的問題」（模型回空的、被截斷、讀不懂、說這段太長或不收）；斷網、限流、金鑰錯、存不進去都不算，照舊等下次
// - 同一批連續失敗 3 次 → 切成最多 38 則的小批；小批失敗 2 次 → 再切成最多 10 則；還是失敗 2 次 → 先試後面那一小段，
//   後面的成功了才確定是這一小段的問題，記成略過（記憶庫看得到、可以再整理一次）；後面的也失敗就停在原地，什麼都不略過
// - 切小批之後的自動呼叫一天最多 8 次
// 這裡只放規則與狀態讀寫，實際整理在 memory-summarizer。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const STUCK_KEY = "float_memory_stuck_v1";
export const SKIPPED_KEY = "float_memory_skipped_v1";
registerKvMigration(STUCK_KEY);
registerKvMigration(SKIPPED_KEY);

/** 每一級最多幾則、幾字、連續失敗幾次就往下一級 */
export const STUCK_LEVELS = [
    { events: Infinity, chars: Infinity, tries: 3 },
    { events: 38, chars: 6_000, tries: 2 },
    { events: 10, chars: 2_000, tries: 2 },
] as const;
export const RESCUE_CALLS_PER_DAY = 8;
const SKIPPED_KEEP = 100;

export type StuckState = {
    /** 從哪個進度開始的那批（空字串＝從頭） */
    from: string;
    level: number;
    fails: number;
};
type Stored = { stuck?: StuckState; day?: string; used?: number };

/** 沒整理成功、先略過的一小段 */
export type SkippedSpan = {
    id: string; from: string; to: string; count: number; at: string; reason: string;
    /** 整段讀得懂、也存好了，只有幾條寫壞：下次整理有空位時可以順便再讀。整段都讀不懂的沒有這個 */
    partly?: true;
    /** 已經順便再讀過一次，還是沒讀完：留給她手動 */
    retried?: true;
};
/** 以前記的沒有 partly，看原因 */
export const canRideAgain = (span: SkippedSpan): boolean => !span.retried && (span.partly === true || /條讀不出內容/.test(span.reason));

function read<T>(key: string): Record<string, T> {
    try {
        const data: unknown = JSON.parse(kvGet(key) ?? "{}");
        return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, T> : {};
    } catch {
        return {};
    }
}

function dayKey(now: number): string {
    const d = new Date(now);
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** 進度已經不在那裡（整理過去了、手動推過了）就當成沒卡住。 */
export function loadStuck(characterId: string, from: string): StuckState | null {
    const state = read<Stored>(STUCK_KEY)[characterId]?.stuck;
    return state && state.from === from && state.level >= 0 && state.level < STUCK_LEVELS.length ? state : null;
}

function save(characterId: string, patch: (stored: Stored) => Stored): void {
    const all = read<Stored>(STUCK_KEY);
    all[characterId] = patch(all[characterId] ?? {});
    kvSet(STUCK_KEY, JSON.stringify(all));
}

export function saveStuck(characterId: string, stuck: StuckState | null): void {
    if (!stuck && !read<Stored>(STUCK_KEY)[characterId]?.stuck) return;
    save(characterId, ({ stuck: _old, ...rest }) => stuck ? { ...rest, stuck } : rest);
}

/** 又失敗一次：這一級試滿了就切更小（最小那級停在試滿的次數，由呼叫端決定要不要略過）。 */
export function nextStuck(current: StuckState | null, from: string, level: number): StuckState {
    const fails = (current && current.level === level ? current.fails : 0) + 1;
    if (fails >= STUCK_LEVELS[level].tries && level < STUCK_LEVELS.length - 1) return { from, level: level + 1, fails: 0 };
    return { from, level, fails };
}

export function rescueCallsLeft(characterId: string, now = Date.now()): number {
    const stored = read<Stored>(STUCK_KEY)[characterId];
    return Math.max(0, RESCUE_CALLS_PER_DAY - (stored?.day === dayKey(now) ? stored.used ?? 0 : 0));
}

export function countRescueCall(characterId: string, now = Date.now()): void {
    const day = dayKey(now);
    save(characterId, stored => ({ ...stored, day, used: (stored.day === day ? stored.used ?? 0 : 0) + 1 }));
}

export function loadSkipped(characterId: string): SkippedSpan[] {
    const list = read<SkippedSpan[]>(SKIPPED_KEY)[characterId];
    return Array.isArray(list) ? list : [];
}

export function addSkipped(characterId: string, span: Omit<SkippedSpan, "id" | "at">, now = Date.now()): string {
    const all = read<SkippedSpan[]>(SKIPPED_KEY);
    const rest = loadSkipped(characterId).filter(item => item.from !== span.from || item.to !== span.to);
    const id = `skip_${now}_${Math.random().toString(36).slice(2, 7)}`;
    all[characterId] = [...rest, { ...span, id, at: new Date(now).toISOString() }].slice(-SKIPPED_KEEP);
    kvSet(SKIPPED_KEY, JSON.stringify(all));
    return id;
}

export function removeSkipped(characterId: string, id: string): void {
    updateSkipped(characterId, id, null);
}

/** 改其中一段；null 就是拿掉 */
export function updateSkipped(characterId: string, id: string, patch: Partial<SkippedSpan> | null): void {
    const all = read<SkippedSpan[]>(SKIPPED_KEY);
    const next = loadSkipped(characterId).flatMap(item => item.id !== id ? [item] : patch ? [{ ...item, ...patch }] : []);
    if (next.length) all[characterId] = next; else delete all[characterId];
    kvSet(SKIPPED_KEY, JSON.stringify(all));
}
