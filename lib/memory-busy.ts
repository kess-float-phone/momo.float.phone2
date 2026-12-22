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

export function isMemoryBusy(characterId: string): boolean {
    return (busy.get(characterId) ?? 0) > 0;
}
