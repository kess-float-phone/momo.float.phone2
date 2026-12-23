// components/dreams/dreams-app.tsx — 夢境劇場（獨立 App）：上方切換角色，下方偷看一場夢、寫一場夢。
// 夢只存在這裡（float_dreams_v1／float_dream_stories_v1），不寫回聊天與記憶。
"use client";

import { useEffect, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { DreamTheatre } from "./dream-theatre";

type CharLite = { id: string; name: string };

export function DreamsApp({ onClose }: { onClose: () => void }) {
    const [chars, setChars] = useState<CharLite[]>([]);
    const [charId, setCharId] = useState("");

    useEffect(() => {
        const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
        setChars(list);
        setCharId(pickDefaultCharacterId(list));
    }, []);

    const current = chars.find(c => c.id === charId);

    return (
        <PageShell title="夢境劇場" onBack={onClose} className="dreams-app">
            {chars.length === 0 ? (
                <p className="dreams-empty">還沒有角色</p>
            ) : (
                <>
                    <div className="dreams-chars" role="tablist" aria-label="誰的夢">
                        {chars.map(c => (
                            <button key={c.id} type="button" role="tab" className="dreams-char"
                                aria-selected={c.id === charId} onClick={() => setCharId(c.id)}>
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
