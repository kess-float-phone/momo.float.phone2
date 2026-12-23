// lib/group-action-target.ts
// [群訊息 "群名"] 要發到哪個群：只找這個角色在的群、只認完整群名。
// 以前找不到完整群名時會用「包含」比對，也不看角色在不在群裡：
// 角色寫了預設示例的「好友群」或半個群名，就可能發進他不在的群。

export type GroupSessionLike = {
    id: string;
    isGroup?: boolean;
    groupName?: string;
    participantIds?: string[];
};

const QUOTES = /^["'\u201C\u201D\u2018\u2019\u300C\u300D\u300E\u300F]+|["'\u201C\u201D\u2018\u2019\u300C\u300D\u300E\u300F]+$/g;

/** 群名比對用：全形轉半形、去頭尾引號與空白、連續空白收成一個 */
export function normalizeGroupName(name: string): string {
    return name.normalize("NFKC").trim().replace(QUOTES, "").replace(/\s+/g, " ").trim();
}

/** 角色在的群裡，群名（正規化後）完全相同的那一個；沒有就回 null。 */
export function findMemberGroupByName<T extends GroupSessionLike>(sessions: T[], characterId: string, target: string): T | null {
    const key = normalizeGroupName(target);
    if (!key || !characterId) return null;
    return sessions.find(s => (
        s.isGroup === true
        && (s.participantIds || []).includes(characterId)
        && !!s.groupName
        && normalizeGroupName(s.groupName) === key
    )) ?? null;
}
