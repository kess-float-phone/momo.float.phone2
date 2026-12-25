"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Ellipsis, Feather, Trash2 } from "lucide-react";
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
    const fragmentRef = useRef<HTMLDivElement>(null);
    const fragCount = dream.fragments.length;
    const wake = wakeCards(dream.wakeStory);
    const total = fragCount + wake.length;
    const done = index >= total;
    const inWake = !done && index >= fragCount;

    useEffect(() => {
        if (done || inWake) return;
        // 長段落留給讀者捲完再點，不讓定時換頁切斷閱讀。
        const el = fragmentRef.current;
        if (el && el.scrollHeight > el.clientHeight + 1) return;
        const t = window.setTimeout(() => setIndex(i => i + 1), dreamFragmentDuration(dream.fragments[index]));
        return () => window.clearTimeout(t);
    }, [index, done, inWake, dream]);

    const frag = done || inWake ? null : dream.fragments[index];
    const monologue = frag?.type === "subtitle" && /^[（(]/.test(frag.lines[0]?.trim() || "");
    return (
        <div className="dream-stage" data-wake={done || inWake} role="dialog" aria-modal="true" aria-label="夢境"
            onClick={() => { if (!done) setIndex(i => i + 1); }}>
            <div className="dream-clouds" aria-hidden="true" />
            {index === 0 && !done && !inWake && <div className="dream-descent" aria-hidden="true" />}
            {(done || inWake) && <div className="dream-dawn" aria-hidden="true" />}
            {!done && (
                <>
                    <span className="dream-position">{inWake ? "醒來之後" : "夢境"} · {index + 1} / {total}</span>
                    <button className="dream-skip-btn" onClick={e => { e.stopPropagation(); setIndex(i => (i < fragCount && wake.length ? fragCount : total)); }}>跳過</button>
                </>
            )}
            {frag && (
                <div key={index} ref={fragmentRef} className="dream-fragment" data-first={index === 0}
                    data-type={monologue ? "monologue" : frag.type}>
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
    const [expanded, setExpanded] = useState<string | null>(null);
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
            <div className="dream-body" aria-busy={busy}>
                <header className="dream-night">
                    <h2>{characterName}</h2>
                    <p className="dream-intro">偷看他一場已經忘掉的夢</p>
                    <button className="dream-btn dream-enter dream-generate-btn" onClick={handleGenerate}
                        aria-label={busy ? "夢正在浮現…" : "偷看一場夢"} disabled={busy}>
                        {busy ? "入夢中" : "入夢"}
                    </button>
                    {busy && <div className="dream-loading" role="status">正在捕捉殘存的片段</div>}
                    {error && <div className="dream-error" role="alert"><ErrorText text={error} /></div>}
                    <div className="dream-seg dream-style-seg" role="radiogroup" aria-label="寫法">
                        {(["inner", "action"] as const).map(s => (
                            <button key={s} role="radio" aria-checked={style === s} className="dream-seg-btn" data-active={style === s}
                                onClick={() => changeStyle(s)} disabled={busy}>
                                {OFFLINE_STYLE_LABELS[s]}
                            </button>
                        ))}
                    </div>
                    <button className="dream-btn dream-write dream-generate-btn" onClick={() => setWriting("new")} disabled={busy}>
                        <Feather size={15} strokeWidth={1.4} />寫一場夢
                    </button>
                </header>

                <h3 className="dream-list-title">做過的夢 <span>{dreams.length}</span></h3>
                {dreams.length === 0 ? (
                    <div className="dream-empty">他今晚還沒有做夢</div>
                ) : (
                    <ul className="dream-list">
                        {dreams.map(d => (
                            <li key={d.id} className="dream-item">
                                <button className="dream-item-play" onClick={() => setPlaying(d)}>
                                    <span className="dream-item-main">
                                        <span className="dream-item-label">{d.wake.label}</span>
                                        {d.wake.line && <span className="dream-line">{d.wake.line}</span>}
                                        <span className="dream-item-meta">{formatTime(d.createdAt)}</span>
                                    </span>
                                </button>
                                <button className="dream-more" aria-label="更多夢境操作" aria-expanded={expanded === d.id}
                                    onClick={() => setExpanded(expanded === d.id ? null : d.id)}><Ellipsis size={18} /></button>
                                {expanded === d.id && <div className="dream-details">
                                    <span>{d.fragments.length} 個片段</span>
                                    <button className="dream-item-delete" onClick={() => setPendingDelete({ kind: "peek", id: d.id, label: d.wake.label })} aria-label="刪除這場夢">
                                        <Trash2 size={15} />
                                    </button>
                                </div>}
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
                                    <span className="dream-item-main">
                                        <span className="dream-item-label">{isDreamStoryEnded(s) ? "已醒來" : "續寫"}</span>
                                        <span className="dream-line">{dreamStoryTitle(s)}</span>
                                        <span className="dream-item-meta">{formatTime(s.updatedAt)}</span>
                                    </span>
                                </button>
                                <button className="dream-more" aria-label="更多夢境操作" aria-expanded={expanded === s.id}
                                    onClick={() => setExpanded(expanded === s.id ? null : s.id)}><Ellipsis size={18} /></button>
                                {expanded === s.id && <div className="dream-details">
                                    <span>{s.turns.filter(t => t.role === "char").length} 段</span>
                                    <button className="dream-item-delete" onClick={() => setPendingDelete({ kind: "story", id: s.id, label: dreamStoryTitle(s) })} aria-label="刪除這場夢">
                                        <Trash2 size={15} />
                                    </button>
                                </div>}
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

