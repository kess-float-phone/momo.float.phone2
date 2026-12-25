import type { Character } from "@/lib/character-types";

export type FriendSearchResult = { addable: Character[]; friends: Character[] };

/** 新增好友頁的搜尋：名字或帳號有包含就算，不分大小寫；完全一樣的排前面。沒打字時列出全部還能加的。 */
export function searchFriendCandidates(characters: Character[], contactIds: ReadonlySet<string>, rawQuery: string): FriendSearchResult {
    const query = rawQuery.trim().toLowerCase();
    if (!query) return { addable: characters.filter(c => !contactIds.has(c.id)), friends: [] };
    const exact = (c: Character) => [c.name, c.wechatID, c.id].some(value => value?.trim().toLowerCase() === query);
    // 角色 id 是內部編號，只在完全一樣時才算，免得打一個字母就全部中
    const matched = characters
        .filter(c => exact(c) || [c.name, c.wechatID].some(value => value?.toLowerCase().includes(query)))
        .sort((a, b) => Number(exact(b)) - Number(exact(a)));
    return {
        addable: matched.filter(c => !contactIds.has(c.id)),
        friends: matched.filter(c => contactIds.has(c.id)),
    };
}
