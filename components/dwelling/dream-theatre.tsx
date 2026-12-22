"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, Moon, Play, Trash2 } from "lucide-react";
import {
    DREAMS_UPDATED_EVENT,
    deleteDream,
    dreamFragmentDuration,
    generateDream,
    loadDreams,
    type Dream,
} from "@/lib/dream-theatre";

type Props = {
    characterId: string;
    characterName: string;
    onClose: () => void;
};


function formatTime(ts: number): string {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 全螢幕播放：一次一個片段，淡入淡出（CSS），點一下換下一個，最後是醒來卡。 */
function DreamStage({ dream, onExit }: { dream: Dream; onExit: () => void }) {
    const [index, setIndex] = useState(0);
    const total = dream.fragments.length;
    const done = index >= total;

    useEffect(() => {
        if (done) return;
        const t = window.setTimeout(() => setIndex(i => i + 1), dreamFragmentDuration(dream.fragments[index]));
        return () => window.clearTimeout(t);
    }, [index, done, dream]);

    const frag = done ? null : dream.fragments[index];
    return (
        <div className="dream-stage" role="dialog" aria-modal="true" aria-label="夢境"
            onClick={() => { if (!done) setIndex(i => i + 1); }}>
            {!done && (
                <button className="dream-skip-btn" onClick={e => { e.stopPropagation(); setIndex(total); }}>跳過</button>
            )}
            {frag && (
                <div key={index} className="dream-fragment" data-type={frag.type}
                    style={{ ["--dream-dur" as string]: `${dreamFragmentDuration(frag)}ms` }}>
                    {frag.type === "blank" ? null : frag.type === "poem" ? (
                        frag.lines.map((l, i) => <p key={i} className="dream-poem-line">{l}</p>)
                    ) : (
                        <>
                            {frag.speaker && <span className="dream-speaker">{frag.speaker}</span>}
                            <p className="dream-fragment-text">{frag.lines[0]}</p>
                        </>
                    )}
                </div>
            )}
            {done && (
                <div className="dream-wake-card" onClick={e => e.stopPropagation()}>
                    <div className="dream-wake-hint">醒來時的心情</div>
                    <div className="dream-wake-label">{dream.wake.label}</div>
                    <div className="dream-wake-line">{dream.wake.line}</div>
                    <div className="dream-wake-actions">
                        <button className="dream-btn" onClick={() => setIndex(0)}>再看一次</button>
                        <button className="dream-btn dream-btn-primary" onClick={onExit}>回去</button>
                    </div>
                </div>
            )}
        </div>
    );
}

export function DreamTheatre({ characterId, characterName, onClose }: Props) {
    const [dreams, setDreams] = useState<Dream[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [playing, setPlaying] = useState<Dream | null>(null);
    const [pendingDelete, setPendingDelete] = useState<Dream | null>(null);

    const refresh = useCallback(() => {
        setDreams(loadDreams().filter(d => d.characterId === characterId));
    }, [characterId]);

    useEffect(() => {
        refresh();
        window.addEventListener(DREAMS_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(DREAMS_UPDATED_EVENT, refresh);
    }, [refresh]);

    async function handleGenerate() {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            const dream = await generateDream(characterId);
            refresh();
            setPlaying(dream);
        } catch (e) {
            setError(e instanceof Error ? e.message : "這場夢沒抓住，再試一次");
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="dream-theatre">
            <div className="dream-header">
                <button className="dream-back-btn" onClick={onClose} aria-label="返回"><ChevronLeft size={20} /></button>
                <h2 className="dream-title">夢境劇場</h2>
            </div>
            <div className="dream-body">
                <p className="dream-intro">偷看{characterName}一場已經忘掉的夢</p>
                <button className="dream-btn dream-btn-primary dream-generate-btn" onClick={handleGenerate} disabled={busy}>
                    <Moon size={16} />{busy ? "夢正在浮現…" : "偷看一場夢"}
                </button>
                {busy && <div className="dream-loading" role="status"><span className="dream-loading-dot" />正在捕捉殘存的片段</div>}
                {error && <div className="dream-error" role="alert">{error}</div>}

                <h3 className="dream-list-title">做過的夢</h3>
                {dreams.length === 0 ? (
                    <div className="dream-empty">還沒有夢，偷看一場吧</div>
                ) : (
                    <ul className="dream-list">
                        {dreams.map(d => (
                            <li key={d.id} className="dream-item">
                                <button className="dream-item-play" onClick={() => setPlaying(d)}>
                                    <Play size={14} />
                                    <span className="dream-item-main">
                                        <span className="dream-item-label">{d.wake.label}</span>
                                        <span className="dream-item-meta">{formatTime(d.createdAt)} · {d.fragments.length} 個片段</span>
                                    </span>
                                </button>
                                <button className="dream-item-delete" onClick={() => setPendingDelete(d)} aria-label="刪除這場夢">
                                    <Trash2 size={15} />
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {playing && <DreamStage dream={playing} onExit={() => setPlaying(null)} />}

            {pendingDelete && (
                <div className="dream-confirm-overlay">
                    <div className="dream-confirm-shade" onClick={() => setPendingDelete(null)} />
                    <div className="dream-confirm-card" role="dialog" aria-modal="true">
                        <div className="dream-confirm-title">忘掉這場夢？</div>
                        <div className="dream-confirm-msg">「{pendingDelete.wake.label}」這場夢刪除後找不回來</div>
                        <div className="dream-confirm-actions">
                            <button className="dream-btn" onClick={() => setPendingDelete(null)}>再想想</button>
                            <button className="dream-btn dream-btn-danger" onClick={() => { deleteDream(pendingDelete.id); setPendingDelete(null); }}>刪除</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

