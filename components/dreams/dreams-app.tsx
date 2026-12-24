// components/dreams/dreams-app.tsx — 夢境劇場（獨立 App）：上方切換角色，下方偷看一場夢、寫一場夢。
// 夢只存在這裡（float_dreams_v1／float_dream_stories_v1），不寫回聊天與記憶。
"use client";

import { useEffect, useRef, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { DreamTheatre } from "./dream-theatre";

type CharLite = { id: string; name: string };

/** 上次在夢境劇場選的角色（裝置狀態，不進備份） */
export const DREAMS_LAST_CHAR_KEY = "float_dreams_last_char";

/** 預設選角：上次在夢境劇場選的；沒有紀錄（或那個角色已刪）就選清單第一個。 */
export function pickDreamsCharacterId(list: readonly { id: string }[], last: string | null): string {
    if (list.length === 0) return "";
    return last && list.some(c => c.id === last) ? last : list[0].id;
}

function readLast(): string | null {
    try { return window.localStorage.getItem(DREAMS_LAST_CHAR_KEY); } catch { return null; }
}

export function DreamsApp({ onClose }: { onClose: () => void }) {
    const [chars, setChars] = useState<CharLite[]>([]);
    const [charId, setCharId] = useState("");
    const rowRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
        setChars(list);
        setCharId(pickDreamsCharacterId(list, readLast()));
    }, []);

    // 選中的那顆捲進可見範圍（只捲角色列，不動整頁）
    useEffect(() => {
        const row = rowRef.current;
        const el = row?.querySelector<HTMLElement>('[aria-selected="true"]');
        if (!row || !el) return;
        const left = row.scrollLeft + el.getBoundingClientRect().left - row.getBoundingClientRect().left;
        const target = left - (row.clientWidth - el.offsetWidth) / 2;
        row.scrollTo({ left: Math.max(0, target), behavior: "auto" });
    }, [charId, chars.length]);

    function choose(id: string) {
        setCharId(id);
        try { window.localStorage.setItem(DREAMS_LAST_CHAR_KEY, id); } catch { /* 存不了就算了 */ }
    }

    const current = chars.find(c => c.id === charId);

    return (
        <PageShell title="夢境劇場" onBack={onClose} className="dreams-app">
            {chars.length === 0 ? (
                <p className="dreams-empty">還沒有角色，先到「角色」建一個</p>
            ) : (
                <>
                    <div className="dreams-chars" role="tablist" aria-label="誰的夢" ref={rowRef}>
                        {chars.map(c => (
                            <button key={c.id} type="button" role="tab" className="dreams-char"
                                aria-selected={c.id === charId} onClick={() => choose(c.id)}>
                                {c.name}
                            </button>
                        ))}
                    </div>
                    {current && <DreamTheatre key={current.id} characterId={current.id} characterName={current.name || "ta"} />}
                </>
            )}
        </PageShell>
    );
}
