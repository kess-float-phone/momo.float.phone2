// lib/memory-busy.ts
// 哪些角色的記憶正在整理（長期總結、認知消化）。背景的房間整理遇到正在整理的角色就先跳過，
// 免得兩邊同時改同一條記憶、後寫的蓋掉先寫的。用計數，巢狀呼叫也不會提早解除。

const busy = new Map<string, number>();

export function markMemoryBusy(characterId: string): void {
    busy.set(characterId, (busy.get(characterId) ?? 0) + 1);
}

export function unmarkMemoryBusy(characterId: string): void {
    const next = (busy.get(characterId) ?? 0) - 1;
    if (next > 0) busy.set(characterId, next);
    else busy.delete(characterId);
}

/**
 * 同一個角色同一種整理只讓一個分頁跑（瀏覽器的鎖跨分頁有效）。拿不到鎖回傳 busy，不等。
 * 沒有這個功能的環境照舊直接跑。
 */
export async function withTabLock<T>(kind: "summary" | "core" | "digest", characterId: string, run: () => Promise<T>, busyResult: T): Promise<T> {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks) return run();
    return locks.request(`float_memory_${kind}_${characterId}`, { ifAvailable: true }, async lock => lock ? run() : busyResult) as Promise<T>;
}

const waiting = new Map<string, Promise<unknown>>();
/**
 * 動同一個角色的常駐認知前先排隊：核心整理、消化、補寫都走這裡，讀最新的、合併、寫入一次做完，不會互相蓋掉。
 * 裡面只讀寫資料庫，不等模型。
 */
export async function withCognitionLock<T>(characterId: string, run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (locks) return locks.request(`float_memory_cognition_${characterId}`, run) as Promise<T>;
    const mine = (waiting.get(characterId) ?? Promise.resolve()).then(run, run);
    waiting.set(characterId, mine.catch(() => undefined));
    return mine;
}

export function isMemoryBusy(characterId: string): boolean {
    return (busy.get(characterId) ?? 0) > 0;
}
