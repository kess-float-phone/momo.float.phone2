"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpen, Feather, Moon, Play, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import {
    DREAMS_UPDATED_EVENT,
    deleteDream,
    dreamFragmentDuration,
    generateDream,
    loadDreams,
    type Dream,
} from "@/lib/dream-theatre";
import { deleteDreamStory, dreamStoryTitle, isDreamStoryEnded, loadDreamStories, loadDreamStyle, saveDreamStyle, type DreamStory } from "@/lib/dream-story";
import { OFFLINE_STYLE_LABELS, type OfflineStyle } from "@/lib/chat-offline-bridge";
import { DreamWriter } from "./dream-writer";
import { ErrorText } from "@/components/ui/error-text";
import { isGenerationRunning, runGenerationOnce, takeGenerationFailure } from "@/lib/generation-runs";
import { useGenerationRunning } from "@/lib/use-generation-running";

type Props = {
    characterId: string;
    characterName: string;
};


function formatTime(ts: number): string {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 醒來段落切成卡片：每張一到兩段，約 160 字內 */
function wakeCards(text: string | undefined): string[][] {
    if (!text) return [];
    const cards: string[][] = [];
    for (const p of text.split(/\n+/).map(s => s.trim()).filter(Boolean)) {
        const last = cards[cards.length - 1];
        if (last && last.join("").length + p.length <= 160) last.push(p);
        else cards.push([p]);
    }
    return cards;
}

/** 全螢幕播放：一次一個片段，淡入淡出（CSS），點一下換下一個；接著是他醒來後那幾張（點一下換頁），最後是醒來卡。 */
function DreamStage({ dream, onExit }: { dream: Dream; onExit: () => void }) {
    const [index, setIndex] = useState(0);
    const fragCount = dream.fragments.length;
    const wake = wakeCards(dream.wakeStory);
    const total = fragCount + wake.length;
    const done = index >= total;
    const inWake = !done && index >= fragCount;

    useEffect(() => {
        if (done || inWake) return;
        const t = window.setTimeout(() => setIndex(i => i + 1), dreamFragmentDuration(dream.fragments[index]));
        return () => window.clearTimeout(t);
    }, [index, done, inWake, dream]);

    const frag = done || inWake ? null : dream.fragments[index];
    return (
        <div className="dream-stage" role="dialog" aria-modal="true" aria-label="夢境"
            onClick={() => { if (!done) setIndex(i => i + 1); }}>
            <div className="motion-curtain" data-way="lids" aria-hidden="true" />
            {!done && (
                <>
                    <span className="dream-position">{inWake ? "醒來之後" : "夢境"} · {index + 1} / {total}</span>
                    <button className="dream-skip-btn" onClick={e => { e.stopPropagation(); setIndex(i => (i < fragCount && wake.length ? fragCount : total)); }}>跳過</button>
                </>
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
            {inWake && (
                <div key={index} className="dream-wake-story">
                    {index === fragCount && <div className="dream-wake-hint">醒來之後</div>}
                    {wake[index - fragCount].map((p, i) => <p key={i}>{p}</p>)}
                    <div className="dream-wake-tap">點一下繼續</div>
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

/** 夢境劇場某位角色的那一頁：偷看一場夢、寫一場夢，以及兩種夢的清單。 */
export function DreamTheatre({ characterId, characterName }: Props) {
    const [dreams, setDreams] = useState<Dream[]>([]);
    // 離開夢境劇場也會寫完；回來照樣看得到正在浮現，不會再送一次
    const runKey = `dream-peek:${characterId}`;
    const busy = useGenerationRunning(runKey);
    const [error, setError] = useState<string | null>(null);
    const [playing, setPlaying] = useState<Dream | null>(null);
    const [stories, setStories] = useState<DreamStory[]>([]);
    /** 寫一場夢：null 關著；"new" 新的一場；或打開的那場 */
    const [writing, setWriting] = useState<DreamStory | "new" | null>(null);
    // 內心／動作：跟寫一場夢共用（記住上次選的）
    const [style, setStyle] = useState<OfflineStyle>("inner");
    useEffect(() => { setStyle(loadDreamStyle()); }, []);
    function changeStyle(next: OfflineStyle) { setStyle(next); saveDreamStyle(next); }
    const [pendingDelete, setPendingDelete] = useState<{ kind: "peek" | "story"; id: string; label: string } | null>(null);

    const refresh = useCallback(() => {
        setDreams(loadDreams().filter(d => d.characterId === characterId));
        setStories(loadDreamStories().filter(s => s.characterId === characterId));
    }, [characterId]);

    useEffect(() => {
        refresh();
        window.addEventListener(DREAMS_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(DREAMS_UPDATED_EVENT, refresh);
    }, [refresh]);

    // 離開期間沒寫成：回來說一聲
    useEffect(() => {
        const failure = busy ? null : takeGenerationFailure(runKey);
        if (failure) setError(failure);
    }, [busy, runKey]);

    async function handleGenerate() {
        if (isGenerationRunning(runKey)) return;
        setError(null);
        try {
            const dream = await runGenerationOnce(runKey, () => generateDream(characterId, style));
            refresh();
            setPlaying(dream);
        } catch (e) {
            setError(e instanceof Error ? e.message : "這場夢沒抓住，再試一次");
        }
    }

    return (
        <>
            <div className="dream-body">
                <header className="dream-night">
                    <div>
                        <h2>{characterName}的夢</h2>
                        <p className="dream-intro">偷看{characterName}一場已經忘掉的夢</p>
                    </div>
                    <svg viewBox="0 0 152 112" fill="var(--ui-iris)" aria-hidden="true">
                        <circle cx="83" cy="52" r="50" opacity=".15" />
                        <circle cx="83" cy="52" r="42" opacity=".18" />
                        <path fill="var(--ui-light)" d="M90 19a34 34 0 1 0 25 46A32 32 0 0 1 90 19" />
                        <path d="M1 78q5-12 17-10a16 16 0 0 1 31 3q14-3 18 7M91 84q7-17 19-12a17 17 0 0 1 31 3q9 0 11 9" fill="var(--ui-light)" opacity=".6"/>
                        <ellipse cx="76" cy="100" rx="39" ry="4" opacity=".28"/>
                        <path d="M37 73l32 4 17-19 27 17-16 19H55Z"/>
                        <path fill="var(--ui-light)" d="M47 82l39-24-5 26Z"/>
                        <path fill="var(--ui-sky)" d="M37 73l60 21H55Z"/>
                        <path fill="var(--ui-depth)" opacity=".3" d="M86 58l12 21-17 5Z"/>
                        <path d="M29 20q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10M130 38l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"/>
                        <path fill="var(--ui-apricot)" d="M101 28q2 13 12 14-10 2-12 14-2-12-12-14 10-1 12-14"/>
                    </svg>
                    <div className="dream-seg dream-style-seg" role="radiogroup" aria-label="寫法">
                        {(["inner", "action"] as const).map(s => (
                            <button key={s} role="radio" aria-checked={style === s} className="dream-seg-btn" data-active={style === s}
                                onClick={() => changeStyle(s)} disabled={busy}>
                                {OFFLINE_STYLE_LABELS[s]}
                            </button>
                        ))}
                    </div>
                </header>
                <div className="dream-actions">
                    <button className="dream-btn dream-btn-primary dream-generate-btn" onClick={handleGenerate} disabled={busy}>
                        <Moon size={16} />{busy ? "夢正在浮現…" : "偷看一場夢"}
                    </button>
                    <button className="dream-btn dream-generate-btn" onClick={() => setWriting("new")} disabled={busy}>
                        <Feather size={16} />寫一場夢
                    </button>
                </div>
                {busy && <div className="dream-loading" role="status"><span className="dream-loading-dot" />正在捕捉殘存的片段</div>}
                {error && <div className="dream-error" role="alert"><ErrorText text={error} /></div>}

                <h3 className="dream-list-title">做過的夢 <span>{dreams.length}</span></h3>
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
                                        {d.wake.line && <span className="dream-line">{d.wake.line}</span>}
                                        <span className="dream-item-meta">{formatTime(d.createdAt)} · {d.fragments.length} 個片段</span>
                                    </span>
                                </button>
                                <button className="dream-item-delete" onClick={() => setPendingDelete({ kind: "peek", id: d.id, label: d.wake.label })} aria-label="刪除這場夢">
                                    <Trash2 size={15} />
                                </button>
                            </li>
                        ))}
                    </ul>
                )}

                <h3 className="dream-list-title">寫過的夢 <span>{stories.length}</span></h3>
                {stories.length === 0 ? (
                    <div className="dream-empty">還沒有寫過的夢</div>
                ) : (
                    <ul className="dream-list">
                        {stories.map(s => (
                            <li key={s.id} className="dream-item">
                                <button className="dream-item-play" onClick={() => setWriting(s)}>
                                    <BookOpen size={14} />
                                    <span className="dream-item-main">
                                        <span className="dream-item-label">{dreamStoryTitle(s)}</span>
                                        <span className="dream-item-meta">{formatTime(s.updatedAt)} · {s.turns.filter(t => t.role === "char").length} 段</span>
                                    </span>
                                    <span className="dream-state">{isDreamStoryEnded(s) ? "已醒來" : "續寫"}</span>
                                </button>
                                <button className="dream-item-delete" onClick={() => setPendingDelete({ kind: "story", id: s.id, label: dreamStoryTitle(s) })} aria-label="刪除這場夢">
                                    <Trash2 size={15} />
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {writing && (
                <DreamWriter characterId={characterId} characterName={characterName}
                    story={writing === "new" ? null : writing} onClose={() => { setWriting(null); refresh(); }} />
            )}

            {playing && <DreamStage dream={playing} onExit={() => setPlaying(null)} />}

            {pendingDelete && (
                <ConfirmDialog
                    title="忘掉這場夢？"
                    message={`「${pendingDelete.label}」這場夢刪除後找不回來`}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="再想想"
                    onConfirm={() => { if (pendingDelete.kind === "story") deleteDreamStory(pendingDelete.id); else deleteDream(pendingDelete.id); setPendingDelete(null); }}
                    onCancel={() => setPendingDelete(null)}
                />
            )}
        </>
    );
}

