// components/strategy/strategy-app.tsx — 攻略本：他反過來攻略你。首頁列進行中／已結束的局，開局選角色與玩法。
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CircleCheck, Compass, Heart, ListChecks, Plus, Trash2 } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import {
    STRATEGY_MODES, STRATEGY_UPDATED_EVENT, STRATEGY_WORLDS,
    answerStrategyQuiz, answerStrategyScene, answeredRounds, deleteStrategyGame, draftStrategyQuiz,
    MAX_STRATEGY_GAMES, finishStrategyGame, gamesToDropForNew, loadStrategyGames, quizHits, rerollStrategyScene, startStrategyGame,
    type QuizOption, type StrategyGame, type StrategyMode,
} from "@/lib/strategy-book";
import { splitProse } from "@/lib/prose-segments";
import { ErrorText } from "@/components/ui/error-text";
import { getGenerationNote, isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";

type CharLite = { id: string; name: string };
type View = { kind: "home" } | { kind: "new" } | { kind: "game"; id: string };

const ROUND_CHOICES = [5, 8, 12];
const LETTERS = ["A", "B", "C"];
const DEFAULT_QUIZ: QuizOption[] = [{ text: "", delta: 10 }, { text: "", delta: 0 }, { text: "", delta: -5 }];

const NEW_GAME_RUN_KEY = "strategy:new";
/** 剛開好的那局：開場寫完時人可能已經離開「開新的一局」，回來時接得上 */
let lastStartedId: string | null = null;

/** 還沒送出的字（自己寫的反應、出到一半的題目）：放在畫面外面，離開再回來還在 */
type Work = { draft: string; quizQ: string; quizOpts: QuizOption[]; guess?: number };
const EMPTY_WORK: Work = { draft: "", quizQ: "", quizOpts: DEFAULT_QUIZ };
const workByGame = new Map<string, Work>();
const patchWork = (gameId: string, patch: Partial<Work>): Work => {
    const next = { ...(workByGame.get(gameId) ?? EMPTY_WORK), ...patch };
    workByGame.set(gameId, next);
    return next;
};

function modeLabel(game: StrategyGame): string {
    const base = STRATEGY_MODES.find(m => m.id === game.mode)?.label ?? "";
    return game.mode === "world" && game.world ? `${base}・${game.world}` : base;
}

function fmtDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}/${d.getDate()}`;
}

function ModeIcon({ mode }: { mode: StrategyMode }) {
    const Icon = mode === "novel" ? BookOpen : mode === "world" ? Compass : ListChecks;
    return <Icon size={21} strokeWidth={1.7} aria-hidden="true" />;
}

function RoundTrack({ game }: { game: StrategyGame }) {
    const done = answeredRounds(game);
    return (
        <span className="strategy-track" aria-hidden="true">
            {Array.from({ length: game.totalRounds }, (_, i) => (
                <i key={i} data-state={i < done ? "done" : i === done && game.status === "playing" ? "current" : undefined} />
            ))}
        </span>
    );
}

function Meter({ value }: { value: number }) {
    return (
        <div className="strategy-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label="心動值">
            <span className="strategy-meter-label">心動</span>
            <span className="strategy-meter-track"><span className="strategy-meter-fill" style={{ transform: `scaleX(${value / 100})` }} /></span>
            <span className="strategy-meter-value">{value}</span>
        </div>
    );
}

/** 小說體正文：一行一段，旁白灰字、對白「」正文色 */
function NovelText({ text, className }: { text: string; className: string }) {
    const paragraphs = useMemo(() => splitProse(text), [text]);
    return (
        <div className={className}>
            {paragraphs.map((runs, i) => (
                <p key={i}>
                    {runs.map((run, k) => run.dialogue ? <span key={k} className="strategy-dialogue">{run.text}</span> : run.text)}
                </p>
            ))}
        </div>
    );
}

function DeltaTag({ delta }: { delta?: number }) {
    if (delta === undefined) return null;
    return <span className="strategy-delta" data-sign={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>{delta > 0 ? `+${delta}` : delta}</span>;
}

export function StrategyApp({ onClose }: { onClose: () => void }) {
    const [chars, setChars] = useState<CharLite[]>([]);
    const [games, setGames] = useState<StrategyGame[]>([]);
    const [view, setView] = useState<View>({ kind: "home" });
    const [deleteTarget, setDeleteTarget] = useState<StrategyGame | null>(null);

    useEffect(() => {
        setChars(loadCharacters().map(c => ({ id: c.id, name: c.name })));
        const refresh = () => setGames(loadStrategyGames());
        refresh();
        window.addEventListener(STRATEGY_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(STRATEGY_UPDATED_EVENT, refresh);
    }, []);

    const nameOf = (id: string) => chars.find(c => c.id === id)?.name ?? "已刪除的角色";
    const current = view.kind === "game" ? games.find(g => g.id === view.id) : undefined;

    if (view.kind === "new") {
        return <NewGame chars={chars} onBack={() => setView({ kind: "home" })} onStarted={id => setView({ kind: "game", id })} />;
    }
    if (view.kind === "game" && current) {
        return <GameView game={current} name={nameOf(current.characterId)} onBack={() => setView({ kind: "home" })} />;
    }

    const playing = games.filter(g => g.status === "playing");
    const ended = games.filter(g => g.status === "ended");
    const row = (g: StrategyGame) => (
        <div key={g.id} className="menu-item strategy-game-row">
            <button type="button" className="strategy-game-open" onClick={() => setView({ kind: "game", id: g.id })}>
                <span className="menu-label-group">
                    <span className="strategy-entry-title">
                        <ModeIcon mode={g.mode} />
                        <span className="menu-label">{nameOf(g.characterId)}・{modeLabel(g)}</span>
                    </span>
                    <span className="menu-desc">
                        <strong>{g.status === "ended" ? (g.ending?.title || "已結束") : `第 ${Math.min(answeredRounds(g) + 1, g.totalRounds)}/${g.totalRounds} 回`}</strong>
                        <span className="strategy-score"><Heart size={14} fill="currentColor" aria-hidden="true" />心動 {g.affection}</span>
                        <time dateTime={g.updatedAt}>{fmtDate(g.updatedAt)}</time>
                    </span>
                    <RoundTrack game={g} />
                </span>
            </button>
            <button type="button" className="strategy-icon-btn" aria-label="刪除這局" onClick={() => setDeleteTarget(g)}>
                <Trash2 size={18} />
            </button>
        </div>
    );

    return (
        <PageShell title="攻略本" onBack={onClose} className="strategy-app">
            <div className="strategy-body">
                <div className="strategy-cover">
                    <p className="strategy-intro">這次換他來攻略你。</p>
                    <div className="strategy-totals">
                        <span><strong>{playing.length}</strong> 進行中</span>
                        <span><strong>{ended.length}</strong> 已結束</span>
                    </div>
                </div>
                <button type="button" className="ui-btn ui-btn-primary strategy-new-btn" disabled={chars.length === 0} onClick={() => setView({ kind: "new" })}>
                    <Plus size={18} aria-hidden="true" />開新的一局
                </button>
                {chars.length === 0 && <p className="strategy-empty">還沒有角色，先到「角色」建一個</p>}
                {playing.length > 0 && (
                    <section className="strategy-section">
                        <p className="settings-menu-section-title">進行中</p>
                        <div className="menu-group">{playing.map(row)}</div>
                    </section>
                )}
                {ended.length > 0 && (
                    <section className="strategy-section">
                        <p className="settings-menu-section-title">回看</p>
                        <div className="menu-group">{ended.map(row)}</div>
                    </section>
                )}
            </div>
            {deleteTarget && (
                <ConfirmDialog
                    title="要刪掉這局嗎？"
                    message="刪掉就不能回看，無法復原。"
                    variant="danger"
                    confirmLabel="刪除"
                    onConfirm={() => { deleteStrategyGame(deleteTarget.id); setDeleteTarget(null); }}
                    onCancel={() => setDeleteTarget(null)}
                />
            )}
        </PageShell>
    );
}

function NewGame({ chars, onBack, onStarted }: { chars: CharLite[]; onBack: () => void; onStarted: (id: string) => void }) {
    const [charId, setCharId] = useState(() => pickDefaultCharacterId(chars));
    const [mode, setMode] = useState<StrategyMode>("novel");
    const [world, setWorld] = useState(STRATEGY_WORLDS[0]);
    const [rounds, setRounds] = useState(8);
    const busy = useGenerationRunning(NEW_GAME_RUN_KEY);
    const [error, setError] = useState("");
    useGenerationFailure(NEW_GAME_RUN_KEY, setError);
    // 開場寫完就進那一局（離開過又回來、還停在這一頁也一樣）
    const startedRef = useRef(onStarted);
    startedRef.current = onStarted;
    useEffect(() => {
        if (busy) return;
        const id = lastStartedId;
        lastStartedId = null;
        if (id) startedRef.current(id);
    }, [busy]);

    /** 滿了：等她答應刪最舊的才開始 */
    const [askDrop, setAskDrop] = useState<StrategyGame[]>([]);

    const start = async (agreedToDrop: StrategyGame[] = []) => {
        if (busy || isGenerationRunning(NEW_GAME_RUN_KEY) || !charId) return;
        const agreed = new Set(agreedToDrop.map(g => g.id));
        const mustDrop = gamesToDropForNew(loadStrategyGames()).filter(g => !agreed.has(g.id));
        if (mustDrop.length > 0) {
            setAskDrop(gamesToDropForNew(loadStrategyGames()));
            return;
        }
        setAskDrop([]);
        setError("");
        lastStartedId = null;
        try {
            await runGenerationOnce(NEW_GAME_RUN_KEY, async () => {
                lastStartedId = (await startStrategyGame({ characterId: charId, mode, world, totalRounds: rounds })).id;
                // 新的一局開成了才刪，沒寫成就什麼都不動
                agreed.forEach(deleteStrategyGame);
            });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    return (
        <PageShell title="開新的一局" onBack={onBack} className="strategy-app">
            <div className="strategy-body">
                <section className="strategy-section">
                    <p className="settings-menu-section-title">誰來攻略你</p>
                    <div className="strategy-chips" role="radiogroup" aria-label="角色">
                        {chars.map(c => (
                            <button key={c.id} type="button" role="radio" aria-checked={c.id === charId} className="strategy-chip" onClick={() => setCharId(c.id)}>{c.name}</button>
                        ))}
                    </div>
                </section>
                <section className="strategy-section">
                    <p className="settings-menu-section-title">玩法</p>
                    <div className="strategy-modes" role="radiogroup" aria-label="玩法">
                        {STRATEGY_MODES.map(m => (
                            <button key={m.id} type="button" role="radio" aria-checked={m.id === mode} className="strategy-mode" onClick={() => setMode(m.id)}>
                                <ModeIcon mode={m.id} />
                                <span className="strategy-mode-label">{m.label}</span>
                                <span className="strategy-mode-desc">{m.desc}</span>
                                {mode === m.id && <CircleCheck className="strategy-selected" size={18} aria-hidden="true" />}
                            </button>
                        ))}
                    </div>
                </section>
                {mode === "world" && (
                    <section className="strategy-section">
                        <p className="settings-menu-section-title">世界觀</p>
                        <div className="strategy-chips" role="radiogroup" aria-label="世界觀">
                            {STRATEGY_WORLDS.map(w => (
                                <button key={w} type="button" role="radio" aria-checked={w === world} className="strategy-chip" onClick={() => setWorld(w)}>{w}</button>
                            ))}
                        </div>
                        <input className="strategy-input" value={STRATEGY_WORLDS.includes(world) ? "" : world} placeholder="或自己寫，例如：海邊小鎮的咖啡店" onChange={e => setWorld(e.target.value || STRATEGY_WORLDS[0])} />
                    </section>
                )}
                <section className="strategy-section">
                    <p className="settings-menu-section-title">{mode === "quiz" ? "幾題" : "幾回合"}</p>
                    <div className="strategy-chips" role="radiogroup" aria-label="回合數">
                        {ROUND_CHOICES.map(n => (
                            <button key={n} type="button" role="radio" aria-checked={n === rounds} className="strategy-chip" onClick={() => setRounds(n)}>{n}</button>
                        ))}
                    </div>
                </section>
                {error && <p className="strategy-error" role="alert"><ErrorText text={error} /></p>}
                {askDrop.length > 0 && (
                    <ConfirmDialog
                        title="攻略本滿了，要刪掉最舊的嗎？"
                        message={`最多留 ${MAX_STRATEGY_GAMES} 局。開新的一局會刪掉最久沒玩的${askDrop.map(g => `「${chars.find(c => c.id === g.characterId)?.name ?? "已刪除的角色"}・${modeLabel(g)}」（${g.status === "ended" ? "已結束" : "還沒玩完"}，${new Date(g.updatedAt).toLocaleDateString("zh-TW")}）`).join("、")}，刪掉無法復原。想留著就按取消，自己挑別局刪。`}
                        variant="danger"
                        confirmLabel="刪掉並開始"
                        cancelLabel="取消"
                        onConfirm={() => void start(askDrop)}
                        onCancel={() => setAskDrop([])}
                    />
                )}
                <button type="button" className="ui-btn ui-btn-primary strategy-new-btn" disabled={busy || !charId} onClick={() => void start()}>
                    {busy ? "他在想怎麼開場…" : "開始"}
                </button>
            </div>
        </PageShell>
    );
}

function GameView({ game, name, onBack }: { game: StrategyGame; name: string; onBack: () => void }) {
    // 進行中的記在畫面外面：離開再回來還看得到在寫，同一局不會同時送兩次
    const runKey = `strategy:${game.id}`;
    const running = useGenerationRunning(runKey);
    const busy = running ? getGenerationNote(runKey) || "answer" : "";
    const [error, setError] = useState("");
    useGenerationFailure(runKey, setError);
    const [work, setWork] = useState<Work>(() => workByGame.get(game.id) ?? EMPTY_WORK);
    const { draft, quizQ, quizOpts, guess } = work;
    const edit = (patch: Partial<Work>) => setWork(patchWork(game.id, patch));
    // 寫完、出好題之後，畫面外面那份換上來
    useEffect(() => { if (!running) setWork(workByGame.get(game.id) ?? EMPTY_WORK); }, [running, game.id]);
    const endRef = useRef<HTMLDivElement>(null);
    const ended = game.status === "ended";
    const cur = game.rounds[game.rounds.length - 1];
    const awaitingChoice = game.mode !== "quiz" && !ended && cur && cur.choice === undefined;

    useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [game.rounds.length, ended]);

    const run = async (label: string, fn: () => Promise<unknown>) => {
        if (isGenerationRunning(runKey)) return;
        setError("");
        try {
            await runGenerationOnce(runKey, fn, label);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    const progress = useMemo(() => Math.min(answeredRounds(game) + (ended ? 0 : 1), game.totalRounds), [game, ended]);

    return (
        <PageShell title={`${name}・${modeLabel(game)}`} onBack={onBack} className="strategy-app">
            <div className="strategy-play-head">
                <Meter value={game.affection} />
                <span className="strategy-round">{ended ? "已結束" : `第 ${progress}/${game.totalRounds} 回`}</span>
                <RoundTrack game={game} />
            </div>
            <div className="strategy-body strategy-play">
                {game.rounds.map((r, i) => (
                    <div key={i} className="strategy-round-card">
                        <div className="strategy-chapter">
                            <strong>第 {i + 1} 回</strong>
                            {r.delta !== undefined && <span>心動 {r.affectionAfter}</span>}
                        </div>
                        {game.mode === "quiz" ? (
                            <>
                                <p className="strategy-question">{r.question}</p>
                                <ol className="strategy-quiz-list">
                                    {r.quizOptions?.map((o, k) => (
                                        <li key={k} className="strategy-quiz-item" data-picked={k === r.picked || undefined} data-guessed={k === r.guess || undefined}>
                                            <span className="strategy-quiz-letter">{LETTERS[k]}</span>
                                            <span className="strategy-quiz-text">{o.text}</span>
                                            {k === r.picked && <DeltaTag delta={o.delta} />}
                                        </li>
                                    ))}
                                </ol>
                                {r.reason && <p className="strategy-reason"><b>線索</b>{name}：{r.reason}</p>}
                                {r.guess !== undefined && <p className="strategy-guess">{r.guess === r.picked ? "你猜中了" : `你猜 ${LETTERS[r.guess]}，沒猜中`}</p>}
                            </>
                        ) : (
                            <>
                                <NovelText className="strategy-scene" text={r.scene ?? ""} />
                                {r.choice !== undefined && (
                                    <div className="strategy-choice-row">
                                        <p className="strategy-choice">{r.choice}</p>
                                        <DeltaTag delta={r.delta} />
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                ))}

                {awaitingChoice && (
                    <div className="strategy-composer">
                        {(cur.options ?? []).map((o, k) => (
                            <button key={k} type="button" className="strategy-option motion-press" disabled={!!busy} onClick={() => run("answer", () => answerStrategyScene(game, o))}>
                                {o}
                            </button>
                        ))}
                        <div className="strategy-free">
                            <textarea className="strategy-input strategy-textarea" rows={2} value={draft} placeholder="或自己寫你的反應" onChange={e => edit({ draft: e.target.value })} />
                            <button type="button" className="ui-btn ui-btn-primary" disabled={!!busy || !draft.trim()} onClick={() => run("answer", async () => { await answerStrategyScene(game, draft); patchWork(game.id, { draft: "" }); })}>送出</button>
                        </div>
                        <div className="strategy-actions">
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={!!busy} onClick={() => run("reroll", () => rerollStrategyScene(game))}>重寫這段</button>
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={!!busy || answeredRounds(game) === 0} onClick={() => run("finish", () => finishStrategyGame(game))}>提前結束</button>
                        </div>
                    </div>
                )}

                {!ended && answeredRounds(game) >= game.totalRounds && (
                    <div className="strategy-actions">
                        <button type="button" className="ui-btn ui-btn-primary" disabled={!!busy} onClick={() => run("finish", () => finishStrategyGame(game))}>寫結局</button>
                    </div>
                )}

                {game.mode === "quiz" && !ended && answeredRounds(game) < game.totalRounds && (
                    <div className="strategy-composer">
                        <textarea className="strategy-input strategy-textarea" rows={2} value={quizQ} placeholder="出一個情境，例如：你生日那天他要加班" onChange={e => edit({ quizQ: e.target.value })} />
                        {quizOpts.map((o, k) => (
                            <div key={k} className="strategy-quiz-edit">
                                <span className="strategy-quiz-letter">{LETTERS[k]}</span>
                                <input className="strategy-input" value={o.text} placeholder={`選項 ${LETTERS[k]}`} onChange={e => edit({ quizOpts: quizOpts.map((p, i) => i === k ? { ...p, text: e.target.value } : p) })} />
                                <select className="strategy-input strategy-delta-select" aria-label={`選 ${LETTERS[k]} 的心動變化`} value={o.delta} onChange={e => edit({ quizOpts: quizOpts.map((p, i) => i === k ? { ...p, delta: Number(e.target.value) } : p) })}>
                                    {[20, 15, 10, 5, 0, -5, -10, -15, -20].map(n => <option key={n} value={n}>{n > 0 ? `+${n}` : n}</option>)}
                                </select>
                            </div>
                        ))}
                        <p className="strategy-hint">猜他會選哪個</p>
                        <div className="strategy-chips" role="radiogroup" aria-label="猜他選哪個">
                            {LETTERS.map((l, k) => (
                                <button key={l} type="button" role="radio" aria-checked={guess === k} className="strategy-chip" onClick={() => edit({ guess: k })}>{l}</button>
                            ))}
                            <button type="button" role="radio" aria-checked={guess === undefined} className="strategy-chip" onClick={() => edit({ guess: undefined })}>不猜</button>
                        </div>
                        <div className="strategy-actions">
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={!!busy} onClick={() => run("draft", async () => {
                                const d = await draftStrategyQuiz(game.characterId);
                                const now = workByGame.get(game.id) ?? EMPTY_WORK;
                                patchWork(game.id, { quizQ: d.question, quizOpts: now.quizOpts.map((p, i) => ({ ...p, text: d.options[i] ?? p.text })) });
                            })}>幫我出題</button>
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={!!busy || answeredRounds(game) === 0} onClick={() => run("finish", () => finishStrategyGame(game))}>提前結束</button>
                            <button type="button" className="ui-btn ui-btn-primary" disabled={!!busy || !quizQ.trim() || quizOpts.some(o => !o.text.trim())} onClick={() => run("quiz", async () => {
                                await answerStrategyQuiz(game, { question: quizQ, options: quizOpts, guess });
                                patchWork(game.id, { quizQ: "", quizOpts: DEFAULT_QUIZ, guess: undefined });
                            })}>
                                讓他選
                            </button>
                        </div>
                    </div>
                )}

                {busy && <p className="strategy-busy" role="status">{busy === "draft" ? "他在出題…" : busy === "finish" ? "他在寫結局…" : busy === "quiz" ? "他在想…" : "他在想怎麼出招…"}</p>}
                {error && <p className="strategy-error" role="alert"><ErrorText text={error} /></p>}

                {ended && game.ending && (
                    <div className="strategy-ending">
                        <p className="strategy-ending-kicker">結局{game.mode === "quiz" ? `・猜中 ${quizHits(game)}/${game.rounds.length}` : ""}</p>
                        <h3 className="strategy-ending-title">{game.ending.title}</h3>
                        <NovelText className="strategy-ending-text" text={game.ending.text} />
                        {game.ending.comment && <p className="strategy-ending-comment">{name}：{game.ending.comment}</p>}
                    </div>
                )}
                <div ref={endRef} />
            </div>
        </PageShell>
    );
}
