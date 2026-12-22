// lib/memory-boxes.ts
// 事件盒：同一件事的多條記憶收進一盒。
// - 新記憶跟某盒（或某條還沒進盒的記憶）很像、或提到同一個少見的人事物且時間接近，就收進同一盒
// - 盒裡滿 4 條時第一次整合：用記憶總結 API 把盒裡的事寫成一段完整經過，之後每多 4 條再整合一次
// - 滿 12 條封盒，之後同一件事的新記憶另開新盒
// - 想起時，有整合過的盒以那段經過參與排序；盒被想起時，再展開盒裡最相關的最多 3 條
// - 記憶庫可以手動「重新整合」
// 盒本身是一條長期記憶（metadata.origin = "box"），盒裡的記憶只多標 metadata.boxId，內容不動。

import type { MemoryEntry } from "./memory-types";
import { cosine, normalizeForDedup } from "./memory-scoring";

export const BOX_INTEGRATE_EVERY = 4;
export const BOX_SEAL_AT = 12;
const JOIN_SIMILARITY = 0.8;
const PAIR_SIMILARITY = 0.84;
const TAG_WINDOW_DAYS = 14;
const DAY_MS = 86_400_000;

export function isBox(entry: MemoryEntry): boolean {
    return entry.metadata?.origin === "box";
}

export function boxMemberIds(box: MemoryEntry): string[] {
    const ids = box.metadata?.memberIds;
    return Array.isArray(ids) ? ids.map(String) : [];
}

export function isSealed(box: MemoryEntry): boolean {
    return box.metadata?.sealed === true;
}

/** 盒有沒有整合過（有一段經過可以代表整盒） */
export function isIntegrated(box: MemoryEntry): boolean {
    return isBox(box) && Boolean(box.content.trim()) && Number(box.metadata?.integratedCount ?? 0) > 0;
}

const tagsOf = (entry: MemoryEntry) => new Set((entry.tags ?? []).map(normalizeForDedup).filter(Boolean));

/** 少見標籤：出現在不超過 3 條（或 5%）記憶裡。exclude：盒裡已有的不算（同一件事反覆提到不會讓它變得不少見）。 */
function rareTags(entries: MemoryEntry[]): (entry: MemoryEntry, exclude?: MemoryEntry[]) => Set<string> {
    const df = new Map<string, number>();
    for (const entry of entries) for (const tag of tagsOf(entry)) df.set(tag, (df.get(tag) ?? 0) + 1);
    const maxDf = Math.max(3, Math.floor(entries.length * 0.05));
    return (entry, exclude = []) => {
        const out = new Set<string>();
        for (const tag of tagsOf(entry)) {
            const inside = exclude.filter(other => tagsOf(other).has(tag)).length;
            if ((df.get(tag) ?? 0) - inside <= maxDf) out.add(tag);
        }
        return out;
    };
}

function related(a: MemoryEntry, b: MemoryEntry, rare: (entry: MemoryEntry, exclude?: MemoryEntry[]) => Set<string>, similarity: number, boxMembers: MemoryEntry[] = []): boolean {
    if (a.embedding?.length && b.embedding?.length && cosine(a.embedding, b.embedding) >= similarity) return true;
    const gap = Math.abs(Date.parse(a.createdAt) - Date.parse(b.createdAt));
    if (!(gap <= TAG_WINDOW_DAYS * DAY_MS)) return false;
    const tagsA = rare(a, boxMembers);
    for (const tag of rare(b, boxMembers)) if (tagsA.has(tag)) return true;
    return false;
}

export type BoxPlan = {
    /** 新開或有變動的盒（含成員清單） */
    boxes: MemoryEntry[];
    /** 標上 boxId 的記憶 */
    members: MemoryEntry[];
    /** 需要整合的盒 id */
    toIntegrate: string[];
};

/**
 * 把新記憶收進盒（純函式）。all：同角色全部長期記憶（含盒、含新記憶）。
 * 規則：先找沒封的盒，盒的經過或盒裡任一條跟新記憶很像／同少見標籤 → 收進去；
 * 沒有的話，找一條還沒進盒、很像的記憶 → 兩條一起開新盒。
 */
export function planBoxes(newEntries: MemoryEntry[], all: MemoryEntry[], now: number, makeId: () => string): BoxPlan {
    const byId = new Map(all.map(entry => [entry.id, entry]));
    const boxes = new Map<string, MemoryEntry>(all.filter(isBox).map(box => [box.id, box]));
    const memberUpdates = new Map<string, MemoryEntry>();
    const changed = new Set<string>();
    const plain = all.filter(entry => entry.type === "long_term" && !isBox(entry));
    const rare = rareTags(plain);
    const iso = new Date(now).toISOString();
    // 盒被刪掉後，原本的成員當作沒進盒
    const boxOf = (entry: MemoryEntry) => {
        const id = String((memberUpdates.get(entry.id) ?? entry).metadata?.boxId ?? "");
        return id && boxes.has(id) ? id : "";
    };

    const join = (box: MemoryEntry, entry: MemoryEntry) => {
        const ids = [...boxMemberIds(box), entry.id];
        const next: MemoryEntry = {
            ...box,
            importance: Math.max(box.importance, entry.importance),
            tags: Array.from(new Set([...(box.tags ?? []), ...(entry.tags ?? [])])).slice(0, 8),
            updatedAt: iso,
            metadata: { ...(box.metadata ?? {}), memberIds: ids, ...(ids.length >= BOX_SEAL_AT ? { sealed: true, sealedAt: iso } : {}) },
        };
        boxes.set(box.id, next);
        changed.add(box.id);
        memberUpdates.set(entry.id, { ...entry, metadata: { ...(entry.metadata ?? {}), boxId: box.id } });
    };

    for (const fresh of newEntries) {
        if (isBox(fresh) || boxOf(fresh)) continue;
        // 1. 收進還沒封的盒
        let target: MemoryEntry | undefined;
        for (const box of boxes.values()) {
            if (isSealed(box)) continue;
            const members = boxMemberIds(box).map(id => memberUpdates.get(id) ?? byId.get(id)).filter((e): e is MemoryEntry => Boolean(e));
            const viaSummary = isIntegrated(box) && box.embedding?.length && fresh.embedding?.length
                && cosine(box.embedding, fresh.embedding) >= JOIN_SIMILARITY;
            if (viaSummary || members.some(member => related(member, fresh, rare, JOIN_SIMILARITY, members))) { target = box; break; }
        }
        if (target) { join(target, fresh); continue; }
        // 2. 跟一條還沒進盒的記憶開新盒
        const partner = plain.find(other => other.id !== fresh.id && !boxOf(other) && related(other, fresh, rare, PAIR_SIMILARITY, [other, fresh]));
        if (!partner) continue;
        const box: MemoryEntry = {
            id: makeId(),
            characterId: fresh.characterId,
            sourceApp: fresh.sourceApp,
            type: "long_term",
            content: "",
            importance: Math.max(fresh.importance, partner.importance),
            ...(fresh.category ? { category: fresh.category } : {}),
            tags: Array.from(new Set([...(partner.tags ?? []), ...(fresh.tags ?? [])])).slice(0, 8),
            createdAt: partner.createdAt < fresh.createdAt ? partner.createdAt : fresh.createdAt,
            updatedAt: iso,
            metadata: { origin: "box", memberIds: [], integratedCount: 0, room: "bond" },
        };
        boxes.set(box.id, box);
        join(boxes.get(box.id)!, partner);
        join(boxes.get(box.id)!, fresh);
    }

    const toIntegrate: string[] = [];
    for (const id of changed) {
        const box = boxes.get(id)!;
        const count = boxMemberIds(box).length;
        const integratedAt = Number(box.metadata?.integratedMembers ?? 0);
        if (count >= BOX_INTEGRATE_EVERY && (count - integratedAt >= BOX_INTEGRATE_EVERY || (isSealed(box) && count > integratedAt))) {
            toIntegrate.push(id);
        }
    }
    return { boxes: [...changed].map(id => boxes.get(id)!), members: [...memberUpdates.values()], toIntegrate };
}

export function buildIntegratePrompt(characterName: string, members: MemoryEntry[], previous: string): string {
    const lines = members
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(entry => `- ${entry.createdAt.slice(0, 10)}：${entry.content}`)
        .join("\n");
    return `你是${characterName}。下面是同一件事前後記下的幾條記憶${previous ? "，以及我之前寫的經過" : ""}。把它們寫成一段完整的經過，讓我以後一想起就記得來龍去脈。
${previous ? `\n之前寫的經過：\n${previous}\n` : ""}
記下的事：
${lines}

要求：
- 用第一人稱「我」寫，「我」就是${characterName}；照時間順序寫起因、經過、後來怎樣、我的感受
- 保留具體的人名、地點、日期、約定；不要編造上面沒有的事
- 150-400 字，一段話，不要標題、列表或格式標記

只輸出那段經過：`;
}

/** 想起時用的候選：沒整合過的盒不參與（盒裡的記憶各自參與）；整合過的盒代表整盒，盒裡的記憶不各自參與。 */
function integratedIdsOf(box: MemoryEntry): string[] {
    const ids = box.metadata?.integratedIds;
    if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === "string");
    // 舊盒沒有記錄：照整合時的成員數取前幾個（成員是依加入順序排的）
    return boxMemberIds(box).slice(0, Number(box.metadata?.integratedMembers ?? 0) || undefined);
}

export function recallPool(entries: MemoryEntry[]): MemoryEntry[] {
    const covered = new Set<string>();
    // 只蓋住整合時已經在盒裡的成員；之後才進盒的還沒寫進盒的敘述，照常各自參與召回
    for (const entry of entries) if (isIntegrated(entry)) for (const id of integratedIdsOf(entry)) covered.add(id);
    return entries.filter(entry => isBox(entry) ? isIntegrated(entry) : !covered.has(entry.id));
}

/** 排好的結果裡有盒時，在盒後面接上盒裡最相關的最多 3 條（不超過預算）。 */
export function expandRecalledBoxes(
    ranked: MemoryEntry[],
    all: MemoryEntry[],
    queryEmbedding: number[] | null,
    tokenBudget: number,
    estimate: (text: string) => number,
): MemoryEntry[] {
    if (!ranked.some(isBox)) return ranked;
    const byId = new Map(all.map(entry => [entry.id, entry]));
    const picked = new Set(ranked.map(entry => entry.id));
    let used = ranked.reduce((sum, entry) => sum + estimate(entry.content) + 4, 0);
    const out: MemoryEntry[] = [];
    for (const entry of ranked) {
        out.push(entry);
        if (!isBox(entry)) continue;
        for (const member of expandBox(entry, byId, queryEmbedding, picked)) {
            const cost = estimate(member.content) + 4;
            if (used + cost > tokenBudget) break;
            used += cost;
            picked.add(member.id);
            out.push(member);
        }
    }
    return out;
}

/** 想起時展開：盒裡跟查詢最像（沒有向量就最重要）的最多 3 條。 */
export function expandBox(box: MemoryEntry, all: Map<string, MemoryEntry>, queryEmbedding: number[] | null, pickedIds: Set<string>, max = 3): MemoryEntry[] {
    const members = boxMemberIds(box).map(id => all.get(id)).filter((e): e is MemoryEntry => Boolean(e) && !pickedIds.has(e!.id));
    const score = (entry: MemoryEntry) => queryEmbedding && entry.embedding?.length ? cosine(queryEmbedding, entry.embedding) : entry.importance;
    return members.sort((a, b) => score(b) - score(a)).slice(0, max);
}
