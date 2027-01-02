// lib/memory-boxes.ts
// 事件盒：同一件事的多條記憶收進一盒。
// - 只有總結時模型明確判斷是「同一件事」（same_event）才收進同一盒；只是很像或提到同一個人事物不算
// - 盒裡滿 4 條時第一次整合：用記憶總結 API 把盒裡的事寫成一段完整經過，之後每多 4 條再整合一次
// - 滿 12 條封盒，之後同一件事的新記憶另開新盒
// - 想起時，有整合過的盒以那段經過參與排序；盒被想起時，再展開盒裡最相關的最多 3 條
// - 記憶庫可以手動「重新整合」
// 盒本身是一條長期記憶（metadata.origin = "box"），盒裡的記憶只多標 metadata.boxId，內容不動。

import { contentWithNotes } from "./memory-how-known";
import { holders, mayBePrivate } from "./memory-state";
import type { MemoryEntry } from "./memory-types";
import { cosine } from "./memory-scoring";
import { memoryTimeRange } from "./memory-recall-query";
import { contentChangedAt } from "./memory-patch";
import { zonedDateKey } from "./memory-time-anchor";
import { compareTime } from "./time-order";

/** 盒裡記憶事情發生的起訖（各自記下的那段時間取最早、最晚），沒有就回傳空字串。 */
export function boxTimeSpan(members: MemoryEntry[]): string {
    let start = { at: Infinity, text: "" };
    let end = { at: -Infinity, text: "" };
    for (const member of members) {
        const range = memoryTimeRange(member);
        if (!range) continue;
        // 照原本的寫法帶過來：只寫日期的（搬家來的）維持只寫日期
        const span = typeof member.metadata?.timeSpan === "string" ? member.metadata.timeSpan : "";
        const parts = span ? span.split("~").map(part => part.trim()) : [];
        const startText = parts[0] || new Date(range.start).toISOString();
        const endText = parts[1] || parts[0] || new Date(range.end).toISOString();
        if (range.start < start.at) start = { at: range.start, text: startText };
        if (range.end > end.at) end = { at: range.end, text: endText };
    }
    return start.text && end.text ? `${start.text} ~ ${end.text}` : "";
}

/** 沒記時間的盒（舊盒、還沒整合過）：用盒裡記憶的時間補上，只補在這份副本上、不寫回。 */
export function withBoxTimeSpan(box: MemoryEntry, byId: Map<string, MemoryEntry>): MemoryEntry {
    if (!isBox(box) || typeof box.metadata?.timeSpan === "string") return box;
    const span = boxTimeSpan(boxMemberIds(box).map(id => byId.get(id)).filter((e): e is MemoryEntry => Boolean(e)));
    return span ? { ...box, metadata: { ...(box.metadata ?? {}), timeSpan: span } } : box;
}

export const BOX_INTEGRATE_EVERY = 4;
export const BOX_SEAL_AT = 12;
export const BOX_RULE_SAME_EVENT = "same_event";

/** 之前照相似度或共同標籤開的舊盒：沒有新規則的標記，盒裡也沒有一條是模型判斷「同一件事」收進來的。 */
export function isLegacySimilarityBox(box: MemoryEntry, byId: Map<string, MemoryEntry>): boolean {
    if (!isBox(box) || box.metadata?.rule === BOX_RULE_SAME_EVENT) return false;
    return !boxMemberIds(box).some(id => typeof byId.get(id)?.metadata?.sameEventAs === "string");
}

export function isBox(entry: MemoryEntry): boolean {
    const origin = entry.metadata?.origin;
    // 以前手動改過盒會把 origin 蓋成 user_edited：有成員清單與整合紀錄的照樣是盒
    return origin === "box" || ((origin === "user_edited" || origin === "user_manual")
        && Array.isArray(entry.metadata?.memberIds) && entry.metadata?.integratedCount !== undefined);
}

export function boxMemberIds(box: MemoryEntry): string[] {
    const ids = box.metadata?.memberIds;
    return Array.isArray(ids) ? ids.map(String) : [];
}

export function isSealed(box: MemoryEntry): boolean {
    return box.metadata?.sealed === true;
}

/** 盒裡的記憶都不在了，盒自己也沒寫經過：沒有東西可看。有經過文字的不算 */
export function isEmptyBox(box: MemoryEntry, has: (id: string) => boolean): boolean {
    return isBox(box) && !box.content.trim() && !boxMemberIds(box).some(has);
}

/** 刪掉這幾條之後會變空的盒：跟著一起收掉。本來就空的不在這裡動 */
export function boxesEmptiedBy(removed: ReadonlySet<string>, all: readonly MemoryEntry[]): MemoryEntry[] {
    const left = new Set(all.filter(entry => !removed.has(entry.id)).map(entry => entry.id));
    return all.filter(entry => !removed.has(entry.id) && boxMemberIds(entry).some(id => removed.has(id)) && isEmptyBox(entry, id => left.has(id)));
}

/** 畫面用：空盒不列出來（資料不動） */
export function withoutEmptyBoxes(entries: MemoryEntry[]): MemoryEntry[] {
    const ids = new Set(entries.map(entry => entry.id));
    return entries.some(entry => isEmptyBox(entry, id => ids.has(id))) ? entries.filter(entry => !isEmptyBox(entry, id => ids.has(id))) : entries;
}

/** 盒有沒有整合過（有一段經過可以代表整盒） */
export function isIntegrated(box: MemoryEntry): boolean {
    return isBox(box) && Boolean(box.content.trim()) && Number(box.metadata?.integratedCount ?? 0) > 0;
}

/**
 * 盒的經過過期了：整合之後，盒裡有記憶被刪掉、糾正或手動改過，經過裡寫的還是舊的。
 * 過期的盒不拿經過出來講，盒裡的記憶各自參與，直到下次整合。她親手改過經過的，以她寫的為準。
 * 整合時的記憶一條都對不上、或比整合時少（拆盒後刪過再復原的），也算過期。
 */
export function isStaleBox(box: MemoryEntry, byId: ReadonlyMap<string, MemoryEntry>): boolean {
    if (!isIntegrated(box)) return false;
    // 早期的盒沒記整合時間：用盒最後更新的時間
    const integratedAt = typeof box.metadata?.integratedAt === "string" ? box.metadata.integratedAt : box.updatedAt ?? "";
    const edited = typeof box.metadata?.contentEditedAt === "string" ? box.metadata.contentEditedAt : "";
    if (edited && compareTime(edited, integratedAt) > 0) return false;
    const told = integratedIdsOf(box);
    if (told.length === 0 || told.length < Number(box.metadata?.integratedMembers ?? 0)) return true;
    return told.some(id => {
        const member = byId.get(id);
        // 後來才標成私下的：重寫時不寫進去，由它自己被想起來
        return !member || member.metadata?.private === true || (integratedAt !== "" && compareTime(contentChangedAt(member), integratedAt) > 0);
    });
}

/** 這個盒現在能不能用整合的經過代表整盒 */
export function tellsBoxStory(box: MemoryEntry, byId: ReadonlyMap<string, MemoryEntry>): boolean {
    return isIntegrated(box) && !isStaleBox(box, byId);
}

/** 盒的標題：建盒時總結給的事件名；舊盒沒有就用標籤或經過開頭。 */
export function boxTitle(box: MemoryEntry): string {
    const title = typeof box.metadata?.title === "string" ? box.metadata.title.trim() : "";
    if (title) return title;
    const tags = (box.tags ?? []).slice(0, 2).join("、");
    return tags || box.content.replace(/\s+/g, " ").trim().slice(0, 12);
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
 * 只有總結時模型明確判斷「跟某條舊記憶是同一件事」（metadata.sameEventAs）才收：
 * 那條在沒封的盒裡 → 收進那盒；在封好的盒裡 → 另開新盒接著記；還沒進盒 → 兩條一起開新盒。
 * 只是很像、或提到同一個少見的人事物，都不再算。既有的盒原樣保留。
 */
export function planBoxes(newEntries: MemoryEntry[], all: MemoryEntry[], now: number, makeId: () => string): BoxPlan {
    const byId = new Map(all.map(entry => [entry.id, entry]));
    const boxes = new Map<string, MemoryEntry>(all.filter(isBox).map(box => [box.id, box]));
    const memberUpdates = new Map<string, MemoryEntry>();
    const changed = new Set<string>();
    const here = (ids: string[]) => ids.filter(id => byId.has(id) || memberUpdates.has(id));
    const iso = new Date(now).toISOString();
    // 盒被刪掉後，原本的成員當作沒進盒
    const boxOf = (entry: MemoryEntry) => {
        const id = String((memberUpdates.get(entry.id) ?? entry).metadata?.boxId ?? "");
        return id && boxes.has(id) ? id : "";
    };

    const join = (box: MemoryEntry, entry: MemoryEntry) => {
        const ids = [...boxMemberIds(box), entry.id];
        // 盒的時間跟著成員事情發生的時間走（不是加入或整合的時間）
        const spanSource: MemoryEntry[] = [entry];
        if (typeof box.metadata?.timeSpan === "string") spanSource.push({ ...box, metadata: { timeSpan: box.metadata.timeSpan } });
        else for (const id of boxMemberIds(box)) { const member = memberUpdates.get(id) ?? byId.get(id); if (member) spanSource.push(member); }
        const timeSpan = boxTimeSpan(spanSource);
        const title = typeof entry.metadata?.eventTitle === "string" ? entry.metadata.eventTitle : "";
        const next: MemoryEntry = {
            ...box,
            importance: Math.max(box.importance, entry.importance),
            tags: Array.from(new Set([...(box.tags ?? []), ...(entry.tags ?? [])])).slice(0, 8),
            updatedAt: iso,
            metadata: {
                ...(box.metadata ?? {}),
                memberIds: ids,
                ...(timeSpan ? { timeSpan } : {}),
                ...(!box.metadata?.title && title ? { title } : {}),
                ...(here(ids).length >= BOX_SEAL_AT ? { sealed: true, sealedAt: iso } : {}),
            },
        };
        boxes.set(box.id, next);
        changed.add(box.id);
        memberUpdates.set(entry.id, { ...entry, metadata: { ...(entry.metadata ?? {}), boxId: box.id } });
    };

    const openBox = (first: MemoryEntry, extra: Record<string, unknown> = {}): MemoryEntry => {
        const box: MemoryEntry = {
            id: makeId(),
            characterId: first.characterId,
            sourceApp: first.sourceApp,
            type: "long_term",
            content: "",
            importance: first.importance,
            ...(first.category ? { category: first.category } : {}),
            tags: [],
            createdAt: first.createdAt,
            updatedAt: iso,
            // rule：照「同一件事」規則開的盒（之前用相似度開的舊盒沒有這欄，可以整批拆掉）
            metadata: { origin: "box", memberIds: [], integratedCount: 0, room: "bond", rule: BOX_RULE_SAME_EVENT, ...extra },
        };
        boxes.set(box.id, box);
        return box;
    };

    for (const fresh of newEntries) {
        // 私下親密的不收進盒：盒是好幾件合寫的一段，有別人在的場合拆不開
        if (isBox(fresh) || boxOf(fresh) || fresh.metadata?.private) continue;
        const targetId = typeof fresh.metadata?.sameEventAs === "string" ? fresh.metadata.sameEventAs : "";
        const target = targetId && targetId !== fresh.id ? memberUpdates.get(targetId) ?? byId.get(targetId) : undefined;
        if (!target || isBox(target) || target.metadata?.private || target.type !== "long_term") continue;
        const targetBoxId = boxOf(target);
        if (targetBoxId && !isSealed(boxes.get(targetBoxId)!)) {
            join(boxes.get(targetBoxId)!, fresh);
        } else if (targetBoxId) {
            // 那盒已經封了：順著「接著記」的鏈找到最後一盒；還沒封就收進去，都封了才另開新盒
            let last = boxes.get(targetBoxId)!;
            const seen = new Set([last.id]);
            for (;;) {
                const next = [...boxes.values()].find(box => box.metadata?.continues === last.id && !seen.has(box.id));
                if (!next) break;
                seen.add(next.id);
                last = next;
                if (!isSealed(last)) break;
            }
            if (!isSealed(last)) {
                join(last, fresh);
            } else {
                const title = last.metadata?.title ?? boxes.get(targetBoxId)!.metadata?.title;
                const box = openBox(fresh, { continues: last.id, ...(title ? { title } : {}) });
                join(box, fresh);
            }
        } else {
            const box = openBox(target.createdAt < fresh.createdAt ? target : fresh);
            join(boxes.get(box.id)!, target);
            join(boxes.get(box.id)!, fresh);
        }
    }

    const toIntegrate: string[] = [];
    for (const id of changed) {
        const box = boxes.get(id)!;
        // 只算還在的：刪掉的還留在名單上，算進去的話每進一條就會整合一次，多花呼叫
        const members = here(boxMemberIds(box));
        const told = new Set(Number(box.metadata?.integratedCount ?? 0) > 0 ? integratedIdsOf(box) : []);
        const waiting = members.filter(member => !told.has(member)).length;
        if (members.length >= BOX_INTEGRATE_EVERY && (waiting >= BOX_INTEGRATE_EVERY || (isSealed(box) && waiting > 0))) {
            toIntegrate.push(id);
        }
    }
    return { boxes: [...changed].map(id => boxes.get(id)!), members: [...memberUpdates.values()], toIntegrate };
}

/** 盒裡一條記憶寫成哪一天：只寫日期的照原樣，其他取記下那段時間的結束日 */
function memberDay(entry: MemoryEntry, timeZone?: string): string {
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    const end = span.split("~").map(part => part.trim()).filter(Boolean).pop() ?? "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(end)) return end;
    const range = memoryTimeRange(entry);
    const iso = range ? new Date(range.end).toISOString() : entry.createdAt;
    return (timeZone && zonedDateKey(iso, timeZone)) || iso.slice(0, 10);
}

/** 盒裡的記憶一條一行，照事情發生的先後 */
export function boxLines(members: MemoryEntry[], timeZone?: string): string {
    // 照事情發生的時間排、寫事情發生那天（使用者改過日期的也照改過的）；沒記時間的用建立時間
    const startOf = (entry: MemoryEntry) => memoryTimeRange(entry)?.start ?? 0;
    return [...members]
        .sort((a, b) => startOf(a) - startOf(b) || a.createdAt.localeCompare(b.createdAt))
        .map(entry => `- ${memberDay(entry, timeZone)}：${contentWithNotes(entry)}`)
        .join("\n");
}

export const boxStoryRules = (characterName: string) => `- 用第一人稱「我」寫，「我」就是${characterName}；照時間順序寫起因、經過、後來怎樣、我的感受
- 保留具體的人名、地點、日期、約定；不要編造上面沒有的事
- 150-400 字，一段話，不要標題、列表或格式標記`;

export function buildIntegratePrompt(characterName: string, members: MemoryEntry[], previous: string, timeZone?: string): string {
    return `你是${characterName}。下面是同一件事前後記下的幾條記憶${previous ? "，以及我之前寫的經過" : ""}。把它們寫成一段完整的經過，讓我以後一想起就記得來龍去脈。
${previous ? `\n之前寫的經過：\n${previous}\n` : ""}
記下的事：
${boxLines(members, timeZone)}

要求：
${boxStoryRules(characterName)}

只輸出那段經過：`;
}

/** 想起時用的候選：沒整合過的盒不參與（盒裡的記憶各自參與）；整合過的盒代表整盒，盒裡的記憶不各自參與。 */
export function integratedIdsOf(box: MemoryEntry): string[] {
    const ids = box.metadata?.integratedIds;
    if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === "string");
    // 舊盒沒有記錄：照整合時的成員數取前幾個（成員是依加入順序排的）
    return boxMemberIds(box).slice(0, Number(box.metadata?.integratedMembers ?? 0) || undefined);
}

/**
 * 經過裡是不是寫著兩個人私下的事。記在盒上的（private）直接算；沒記的看寫的時候用了哪幾條：要一條一條都認得出來、
 * 都還算數、都不是私下的，條數也跟當時記的一樣，才能給別人看。少一條、多一條、重複、刪掉、收回的，看不出經過裡寫了誰的事，都當成是。
 * usable：這個角色的長期記憶，收回的先拿掉（見 memory-service 的 unretracted）。
 */
export function tellsPrivate(box: MemoryEntry, usable: ReadonlyMap<string, MemoryEntry>): boolean {
    if (box.metadata?.private === true) return true;
    const told = integratedIdsOf(box), count = box.metadata?.integratedMembers;
    return !told.length || new Set(told).size !== told.length || (count !== undefined && Number(count) !== told.length) || mayBePrivate(told, usable);
}

/**
 * 現在可以拿經過出來講的盒（沒寫過經過的、過期的都不算）。讀事件盒的地方都從這裡挑。
 * here：這次會拿來講的，不在裡面的成員當作不在了；usable：看經過是從哪幾條寫的用，要給全部、收回的先拿掉。
 * 她親手改過的經過以她寫的為準，不算過期；寫著私下的事、或來源已經不全的，整盒當成私下的（見 tellsPrivate）。
 */
function tellingBoxes(here: readonly MemoryEntry[], usable: readonly MemoryEntry[]): Map<string, MemoryEntry> {
    const byId = new Map(here.map(entry => [entry.id, entry])), all = holders(usable);
    return new Map(here.filter(box => tellsBoxStory(box, byId)).map(box => [box.id, tellsPrivate(box, all) ? { ...box, metadata: { ...(box.metadata ?? {}), private: true } } : box]));
}

export function recallPool(entries: MemoryEntry[], usable: readonly MemoryEntry[] = entries): MemoryEntry[] {
    const covered = new Set<string>(), tells = tellingBoxes(entries, usable);
    // 只蓋住整合時已經在盒裡的成員；之後才進盒的還沒寫進盒的敘述，照常各自參與召回
    for (const box of tells.values()) for (const id of integratedIdsOf(box)) covered.add(id);
    return entries.flatMap(entry => isBox(entry) ? tells.get(entry.id) ?? [] : covered.has(entry.id) ? [] : [entry]);
}

/** 不排序、直接列記憶的地方用（見 memory-access）：講不得的盒拿掉，其他照列。usable 見 tellingBoxes */
export function withoutStaleBoxes(entries: MemoryEntry[], usable: readonly MemoryEntry[] = entries): MemoryEntry[] {
    if (!entries.some(isBox)) return entries;
    const tells = tellingBoxes(entries, usable);
    return entries.flatMap(entry => isBox(entry) ? tells.get(entry.id) ?? [] : [entry]);
}

/** 這條記憶的內容已經寫進哪一盒、由那盒代表參與排序；沒有就回 null */
export function foldedIntoBox(entry: MemoryEntry, entries: readonly MemoryEntry[]): MemoryEntry | null {
    if (isBox(entry)) return null;
    const byId = new Map(entries.map(item => [item.id, item]));
    return entries.find(box => isBox(box) && integratedIdsOf(box).includes(entry.id) && tellsBoxStory(box, byId)) ?? null;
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
    ranked = ranked.map(entry => withBoxTimeSpan(entry, byId));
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
    const members = [...new Set(boxMemberIds(box))].map(id => all.get(id)).filter((e): e is MemoryEntry => Boolean(e) && !pickedIds.has(e!.id));
    const score = (entry: MemoryEntry) => queryEmbedding && entry.embedding?.length ? cosine(queryEmbedding, entry.embedding) : entry.importance;
    return members.sort((a, b) => score(b) - score(a)).slice(0, max);
}
