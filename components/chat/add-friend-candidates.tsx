"use client";

import type { ReactNode } from "react";
import type { Character } from "@/lib/character-types";
import { searchFriendCandidates } from "@/lib/friend-search";
import { NameInitial } from "./name-initial";

function Row({ character, desc, onClick }: { character: Character; desc: string; onClick: () => void }) {
    return (
        <button type="button" className="menu-item" onClick={onClick}>
            <div className="add-friend-avatar" style={{ width: 36, height: 36, borderRadius: 8, overflow: "hidden", flexShrink: 0 }}>
                {character.avatar ? <img src={character.avatar} className="w-full h-full object-cover" alt="" /> : <NameInitial name={character.name} />}
            </div>
            <div className="menu-label-group" style={{ minWidth: 0 }}>
                <span className="menu-label truncate">{character.name}</span>
                <span className="menu-desc truncate">{desc}</span>
            </div>
        </button>
    );
}

/** 新增好友頁的名單：沒打字列出還能加的角色，打字就即時篩；已經是好友的另外列，點了直接開聊天。 */
export function AddFriendCandidates({ characters, contactIds, query, assistant, onPick, onOpenFriend }: {
    characters: Character[];
    contactIds: ReadonlySet<string>;
    query: string;
    /** 內建助手那一列；沒打字時才放 */
    assistant?: ReactNode;
    onPick: (character: Character) => void;
    onOpenFriend: (character: Character) => void;
}) {
    const typed = query.trim().length > 0;
    const { addable, friends } = searchFriendCandidates(characters, contactIds, query);
    const helper = typed ? null : assistant;
    if (typed && addable.length === 0 && friends.length === 0) {
        return <div className="ui-empty"><span className="menu-desc">找不到這個人，換個名字或帳號</span></div>;
    }
    if (!typed && addable.length === 0 && !helper) {
        return <div className="ui-empty"><span className="menu-desc">角色都已經是好友了，先到「角色」建立新的再來加</span></div>;
    }
    return (
        <>
            {(addable.length > 0 || helper) && (
                <div className="menu-group" style={{ marginTop: 12 }}>
                    <div className="menu-item" style={{ pointerEvents: "none" }}>
                        <span className="menu-desc">還不是好友的角色</span>
                    </div>
                    {helper}
                    {addable.map(c => <Row key={c.id} character={c} desc={`帳號：${c.wechatID?.trim() || c.id}`} onClick={() => onPick(c)} />)}
                </div>
            )}
            {friends.length > 0 && (
                <div className="menu-group" style={{ marginTop: 12 }}>
                    <div className="menu-item" style={{ pointerEvents: "none" }}>
                        <span className="menu-desc">已經是好友</span>
                    </div>
                    {friends.map(c => <Row key={c.id} character={c} desc="點一下開始聊天" onClick={() => onOpenFriend(c)} />)}
                </div>
            )}
        </>
    );
}
