import type { MemoryEntry } from "../../../lib/memory-types";

export const HOUR = 3_600_000;
export const DAY = 86_400_000;
/** 固定的「現在」：2026-06-15 12:00（本機時間） */
export const NOW = new Date(2026, 5, 15, 12, 0, 0).getTime();

let seq = 0;

export function mem(partial: Partial<MemoryEntry> & { ageDays?: number; meta?: Record<string, unknown> } = {}): MemoryEntry {
    const { ageDays = 0, meta, ...rest } = partial;
    const created = new Date(NOW - ageDays * DAY).toISOString();
    seq++;
    return {
        id: `m${seq}`,
        characterId: "c1",
        sourceApp: "chat",
        type: "long_term",
        content: `記憶 ${seq}`,
        importance: 0.5,
        createdAt: created,
        updatedAt: created,
        ...rest,
        metadata: { ...(rest.metadata ?? {}), ...(meta ?? {}) },
    };
}
