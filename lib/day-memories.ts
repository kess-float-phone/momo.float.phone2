// lib/day-memories.ts — 日曆「那天的回憶」：某一天的長期記憶照私聊、群聊、劇情、線下分開，和她標的「重要經歷」。
// 只讀現有記憶，不打 API。只給使用者自己看：每一筆都記著是哪個角色的，不寫進任何共享的地方。
// 「重要經歷」只記記憶編號，跟記憶分開存：不改記憶內容，召回和評分都讀不到它。
import { offlineEntryId } from "./chat-offline-storage";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { scheduleTimeZoneOf } from "./char-routine";
import { wasEverIn } from "./group-membership";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { memoriesFor } from "./memory-access";
import { isBox } from "./memory-boxes";
import { memoryEventDateKey, memoryEventTime } from "./memory-event-time";
import type { MemoryEntry } from "./memory-types";

export const DAY_MEMORY_SOURCES = [
    { id: "direct", label: "私聊" },
    { id: "group", label: "群聊" },
    { id: "story", label: "劇情" },
    { id: "offline", label: "線下" },
] as const;

export type DayMemorySource = (typeof DAY_MEMORY_SOURCES)[number]["id"];

export type DayMemory = {
    id: string;
    characterId: string;
    source: DayMemorySource;
    /** 事情發生那天（YYYY-MM-DD，照他的時區） */
    date: string;
    time: number;
    content: string;
};

/** 線下的紀錄在整理時用自己的編號開頭 */
const OFFLINE_PREFIX = offlineEntryId("");
const STORY_PREFIX = "story_projection_";

const sourceIds = (entry: MemoryEntry): string[] => {
    const ids = entry.metadata?.sourceMessageIds;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};

/** 別的 App、現實橋寫進來的也掛在 chat 底下：不算這四類 */
function fromOutside(entry: MemoryEntry): boolean {
    const origin = entry.metadata?.origin;
    return origin === "custom_app" || origin === "reality_bridge" || entry.id.startsWith("custom_app_") || entry.id.startsWith("bridge_");
}

/**
 * 這條記憶算哪一類；四類以外回 null。照存著的結構欄位分，不看內容的字。
 * 聊天的照它是哪幾則整理來的（多的那類）；對不上任何一則的（手動加的、原話已清掉）跟記憶庫一樣算私聊。
 */
export function dayMemorySource(entry: MemoryEntry, isGroupMessage: (id: string) => boolean): DayMemorySource | null {
    if (fromOutside(entry)) return null;
    if (entry.sourceApp === "story") return "story";
    if (entry.sourceApp === "group_chat") return sourceIds(entry).some(id => id.startsWith(OFFLINE_PREFIX)) ? "offline" : "group";
    if (entry.sourceApp !== "chat") return null;
    const counts = { offline: 0, group: 0, story: 0, direct: 0 };
    for (const id of sourceIds(entry)) {
        counts[id.startsWith(OFFLINE_PREFIX) ? "offline" : id.startsWith(STORY_PREFIX) ? "story" : isGroupMessage(id) ? "group" : "direct"] += 1;
    }
    const [top, count] = (Object.entries(counts) as Array<[DayMemorySource, number]>).sort((a, b) => b[1] - a[1])[0];
    return count ? top : "direct";
}

/** 他待過的群裡的訊息編號；用到才讀 */
function groupMessagesOf(characterId: string): (id: string) => boolean {
    let ids: Set<string> | undefined;
    return id => (ids ??= new Set(loadChatSessions()
        .filter(session => wasEverIn(session, characterId))
        .flatMap(session => loadChatMessages(session.id).map(message => message.id)))).has(id);
}

/** 這幾個角色現在還算數的長期記憶，分好類、記好日期，早的在前。展開時讀一次，換日期只要再挑 */
export async function loadDayMemories(characterIds: readonly string[]): Promise<DayMemory[]> {
    const reader = memoriesFor(false);
    const out: DayMemory[] = [];
    for (const characterId of characterIds) {
        const { longTerm } = await reader.list(characterId);
        const timeZone = scheduleTimeZoneOf(characterId);
        const inGroup = groupMessagesOf(characterId);
        for (const entry of longTerm) {
            // 事件盒是好幾條合起來的，原本那幾條都在
            if (entry.characterId !== characterId || isBox(entry)) continue;
            const source = dayMemorySource(entry, inGroup);
            if (!source) continue;
            out.push({ id: entry.id, characterId, source, date: memoryEventDateKey(entry, timeZone), time: memoryEventTime(entry), content: entry.content });
        }
    }
    return out.sort((a, b) => a.time - b.time);
}

/** 那一天的，照四類分好 */
export function dayMemoriesOn(all: readonly DayMemory[], date: string): Record<DayMemorySource, DayMemory[]> {
    const groups: Record<DayMemorySource, DayMemory[]> = { direct: [], group: [], story: [], offline: [] };
    for (const memory of all) if (memory.date === date) groups[memory.source].push(memory);
    return groups;
}

export const DAY_MEMORY_MILESTONES_KEY = "float_memory_milestones_v1";
registerKvMigration(DAY_MEMORY_MILESTONES_KEY);

/** 存成一筆一個 { id }：還原和雲端同步是照 id 合併清單的（data-management/idb），兩邊標的都留得住。純字串是早先的寫法 */
export function loadMilestones(): ReadonlySet<string> {
    try {
        const saved: unknown = JSON.parse(kvGet(DAY_MEMORY_MILESTONES_KEY) ?? "[]");
        return new Set(Array.isArray(saved) ? saved.flatMap(item => {
            const id: unknown = typeof item === "string" ? item : (item as { id?: unknown } | null)?.id;
            return typeof id === "string" ? [id] : [];
        }) : []);
    } catch { return new Set(); }
}

export function setMilestone(memoryId: string, on: boolean): ReadonlySet<string> {
    const next = new Set(loadMilestones());
    if (on) next.add(memoryId);
    else next.delete(memoryId);
    kvSet(DAY_MEMORY_MILESTONES_KEY, JSON.stringify([...next].map(id => ({ id }))));
    return next;
}
