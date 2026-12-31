// components/strategy/strategy-app.tsx — 攻略本：他反過來攻略你。打開就是最近的那局（照設計圖），
// 其他局、開新的一局、重寫、提前結束收在右上選單。
"use client";

import { saveAppStyle, savedAppStyle } from "@/lib/app-styles";
import { StyleChoice } from "@/components/ui/style-choice";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight, Cloud, MoreHorizontal, Pencil, Plus, Trash2, Undo2, X } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadCharacters } from "@/lib/character-storage";
import { hiddenIdsIn, visibleCharacters } from "@/lib/character-view";
import { useCharacterView } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import {
    STRATEGY_MODES, STRATEGY_UPDATED_EVENT, STRATEGY_WORLDS,
    answerStrategyQuiz, answerStrategyScene, answeredRounds, deleteStrategyGame, draftStrategyQuiz, dropAgreedGames,
    MAX_STRATEGY_GAMES, finishStrategyGame, gamesToDropForNew, loadStrategyGames, quizTallyText, rerollStrategyScene, retryStrategyOptions, sceneCutMidway, sceneUnfinished, startStrategyGame,
    type QuizOption, type StrategyGame, type StrategyMode, type StrategyRound, continueStrategyGame, currentBelief, restStrategyGame,
} from "@/lib/strategy-book";
import { LLM_CUT_MESSAGES } from "@/lib/llm-cut";
import { splitProse } from "@/lib/prose-segments";
import { ErrorText } from "@/components/ui/error-text";
import { getGenerationNote, isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";

type CharLite = { id: string; name: string; avatar: string | null };
/**
 * main＝那一局本身（一局都沒有就是還沒開始）；從「所有的局」點進來的，返回要回到清單。
 * new 沒有 from＝攻略本的首頁：從一局返回會到這裡，再返回才離開。
 */
type ListView = { kind: "list"; from: View };
type View = { kind: "main"; id?: string; list?: ListView } | ListView | { kind: "new"; from?: View };
type MenuItem = { label: string; onSelect: () => void; disabled?: boolean };

const SCENE = "/art/strategy/mist.webp";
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

const sameQuiz = (a: Work, b: Work): boolean => a.quizQ === b.quizQ && a.quizOpts.every((o, i) => o.text === b.quizOpts[i]?.text && o.delta === b.quizOpts[i]?.delta);

function modeLabel(game: StrategyGame): string {
    const base = STRATEGY_MODES.find(m => m.id === game.mode)?.label ?? "";
    return game.mode === "world" && game.world ? `${base}・${game.world}` : base;
}

function fmtDate(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 依序浮現的順序；段落很多時後面的一起出來，不拖慢閱讀 */
const step = (i: number) => ({ "--i": Math.min(i, 5) } as React.CSSProperties);
/** 看過的段落：重進頁面、切回來不再播一次 */
const seenBeats = new Set<string>();

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 整頁的外框：底圖、標題列、右上選單、捲動區、底部兩顆（圖上的「自己回答」「回顧」） */
function StrategyPage({ title, onBack, menu, foot, status, dialog, scrollKey, keepTop, quiet, children }: {
    title: string;
    /** 字會疊在玫瑰上的內頁：深色時把底圖調淡 */
    quiet?: boolean;
    onBack: () => void;
    menu?: MenuItem[];
    foot?: ReactNode;
    status?: ReactNode;
    /** 彈窗放在捲動區外面，才不會被上下緣的淡出切到 */
    dialog?: ReactNode;
    /** 換一段就從頭看起 */
    scrollKey?: string;
    /** 記住捲到哪：點進去再退回來停在原處 */
    keepTop?: { current: number };
    children: ReactNode;
}) {
    const scrollRef = useRef<HTMLDivElement>(null);
    useEffect(() => { scrollRef.current?.scrollTo({ top: keepTop?.current ?? 0 }); }, [scrollKey, keepTop]);
    return (
        <PageShell title={title} onBack={onBack} className="strategy-app" rightAction={menu && <PageMenu items={menu} />}>
            <ArtBackdrop className={quiet ? "strategy-quiet" : ""} src={SCENE} darkSrc="/art/strategy/mist-dark.webp" tone="#f8e8ec" />
            <div
                ref={scrollRef}
                className="strategy-scroll"
                data-foot={!!foot || undefined}
                onScroll={keepTop && (e => { keepTop.current = e.currentTarget.scrollTop; })}
            >
                {children}
            </div>
            {status}
            {foot && <div className="strategy-foot">{foot}</div>}
            {dialog}
        </PageShell>
    );
}

function PageMenu({ items }: { items: MenuItem[] }) {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);
    return (
        <>
            <button type="button" className="strategy-more" aria-label="更多" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
                <MoreHorizontal size={24} strokeWidth={1.6} aria-hidden="true" />
            </button>
            {open && (
                <>
                    <div className="strategy-menu-mask" onClick={() => setOpen(false)} />
                    <div className="strategy-menu" role="menu">
                        {items.map(item => (
                            <button key={item.label} type="button" role="menuitem" disabled={item.disabled} onClick={() => { setOpen(false); item.onSelect(); }}>{item.label}</button>
                        ))}
                    </div>
                </>
            )}
        </>
    );
}

/** 攤開的書，照設計圖的寬扁比例 */
function BookIcon() {
    return (
        <svg width="21" height="15.3" viewBox="0 0 26 19" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" aria-hidden="true">
            <path d="M13 3.6C10.6 1.6 6.2 1.1 1.2 1.7v14.4c5-.6 9.4-.1 11.8 1.7 2.4-1.8 6.8-2.3 11.8-1.7V1.7C19.8 1.1 15.4 1.6 13 3.6Zm0 0v14.2" />
        </svg>
    );
}

function FootButton({ icon, label, onClick, disabled, end }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; end?: boolean }) {
    return <button type="button" className="strategy-foot-btn" data-end={end || undefined} disabled={disabled} onClick={onClick}>{icon}{label}</button>;
}

/** 圖上的一列：編號、文字、箭頭，上下細線 */
function OptionRow({ index, children, onClick, disabled }: { index: number; children: ReactNode; onClick: () => void; disabled?: boolean }) {
    return (
        <button type="button" className="strategy-option" style={step(index - 1)} disabled={disabled} onClick={onClick}>
            <span className="strategy-num" aria-hidden="true">{pad2(index)}</span>
            <span className="strategy-option-text">{children}</span>
            <ChevronRight size={18} strokeWidth={1.2} aria-hidden="true" />
        </button>
    );
}

/** 名字裡最有代表性的一個字：中文取最後一個字，英文取字首 */
function nameInitial(name: string): string {
    const letters = Array.from(name.trim().replace(/[\s()（）・·.。,，!！?？~～\p{Extended_Pictographic}\uFE0F]+$/u, "") || name.trim());
    if (letters.length === 0) return "他";
    return /[a-z]/i.test(letters[letters.length - 1]) || letters.length > 4 ? letters[0].toUpperCase() : letters[letters.length - 1];
}

// 估算含字距的字寬（em），字型替換或超長時交給 CSS 完整換行。
function titleUnits(ch: string): number {
    if (/[ilI .']/.test(ch)) return 0.38;
    if (/[a-z]/.test(ch)) return 0.59;
    if (/[A-Z]/.test(ch)) return 0.82;
    return 1.1;
}

function NameTitle({ name }: { name: string }) {
    const text = name.trim() || "他";
    const letters = Array.from(text);
    const han = /^\p{Script=Han}+$/u.test(text);
    const units = han ? letters.length * 1.23 : letters.reduce((sum, ch) => sum + titleUnits(ch), 0);
    return (
        <h2
            className="strategy-name"
            data-han={han && letters.length <= 4 ? letters.length : undefined}
            data-latin={/[a-z]/i.test(text) || undefined}
            style={{ "--title-units": units } as React.CSSProperties}
        >
            <span>{text}</span>
        </h2>
    );
}

function CharFace({ char }: { char?: CharLite }) {
    const [broken, setBroken] = useState(false);
    return (
        <span className="strategy-face" aria-hidden="true">
            {char?.avatar && !broken ? <img src={char.avatar} alt="" onError={() => setBroken(true)} /> : nameInitial(char?.name ?? "")}
        </span>
    );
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
        <div className="strategy-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label="你的心動">
            <span className="strategy-meter-label">你的心動 {value}</span>
            <span className="strategy-meter-track" style={{ "--value": value / 100 } as React.CSSProperties}>
                <span className="strategy-meter-fill" />
                <span className="strategy-meter-dot" />
            </span>
        </div>
    );
}

/** 小說體正文：一行一段，旁白淡一點、對白「」正文色 */
function NovelText({ text, className }: { text: string; className: string }) {
    const paragraphs = useMemo(() => splitProse(text), [text]);
    return (
        <div
            className={className}
            data-prose={text.length > 18 || paragraphs.length > 1 || undefined}
            data-long={text.length > 72 || paragraphs.length > 3 || undefined}
        >
            {paragraphs.map((runs, i) => (
                <p key={i} style={step(i)}>
                    {runs.map((run, k) => run.dialogue ? <span key={k} className="strategy-dialogue">{run.text}</span> : run.text)}
                </p>
            ))}
        </div>
    );
}

/** 他那邊：她不在場時的片段，跟在正文後面 */
function HisSide({ text }: { text?: string }) {
    if (!text) return null;
    return (
        <section className="strategy-his-side" aria-label="他那邊">
            <h3><span>他那邊</span></h3>
            {text.split(/\n+/).map((line, i) => <p key={i}>{line}</p>)}
        </section>
    );
}

function DeltaTag({ delta }: { delta?: number }) {
    if (delta === undefined) return null;
    return <span className="strategy-delta" data-sign={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>{delta > 0 ? `+${delta}` : delta}</span>;
}

export function StrategyApp({ onClose }: { onClose: () => void }) {
    const [chars, setChars] = useState<CharLite[] | null>(null);
    const [allGames, setGames] = useState<StrategyGame[]>([]);
    // 開場還在寫就回到「開新的一局」等它
    const [view, setView] = useState<View>(() => isGenerationRunning(NEW_GAME_RUN_KEY) ? { kind: "new" } : { kind: "main" });
    const listTop = useRef(0);

    useEffect(() => {
        // 離開時寫好的那局就是最近的一局，直接看得到，不用再跳一次
        if (!isGenerationRunning(NEW_GAME_RUN_KEY)) lastStartedId = null;
        setChars(loadCharacters().map(c => ({ id: c.id, name: c.name, avatar: c.avatar?.trim() || null })));
        const refresh = () => setGames(loadStrategyGames());
        refresh();
        window.addEventListener(STRATEGY_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(STRATEGY_UPDATED_EVENT, refresh);
    }, []);

    // 隱藏的角色：不能選，他的局也先收起來（都還在，取消隱藏就回來）
    useCharacterView();
    const hidden = new Set(hiddenIdsIn("strategy"));
    const games = hidden.size ? allGames.filter(g => !hidden.has(g.characterId)) : allGames;
    const pickable = visibleCharacters("strategy", chars ?? []);

    // 資料讀到前只鋪底圖，不閃空白頁
    if (!chars) return <StrategyPage title="攻略本" onBack={onClose}>{null}</StrategyPage>;

    if (view.kind === "new") {
        return <NewGame chars={chars} pickable={pickable} onBack={() => view.from ? setView(view.from) : onClose()} onList={games.length ? () => setView({ kind: "list", from: view }) : undefined} onStarted={id => setView({ kind: "main", id })} />;
    }
    if (view.kind === "list") {
        return (
            <GameList
                games={games}
                chars={chars}
                canStart={pickable.length > 0}
                keepTop={listTop}
                onBack={() => { listTop.current = 0; setView(view.from); }}
                onOpen={id => setView({ kind: "main", id, list: view })}
                onNew={() => setView({ kind: "new", from: view })}
            />
        );
    }

    // 最近動過的那局排最前面
    const game = games.find(g => g.id === view.id) ?? games[0];
    if (!game) return <EmptyStage chars={pickable} allHidden={chars.length > 0} onBack={onClose} onNew={() => setView({ kind: "new", from: view })} />;
    return (
        <GameView
            key={game.id}
            game={game}
            char={chars.find(c => c.id === game.characterId)}
            onBack={() => setView(view.list ?? { kind: "new" })}
            onNew={() => setView({ kind: "new", from: { ...view, id: game.id } })}
            onList={() => setView(view.list ?? { kind: "list", from: { kind: "main", id: game.id } })}
        />
    );
}

/** 一局都沒有：人物、一句話、開始 */
function EmptyStage({ chars, allHidden, onBack, onNew }: { chars: CharLite[]; allHidden: boolean; onBack: () => void; onNew: () => void }) {
    const defaultId = pickDefaultCharacterId(chars);
    const char = chars.find(c => c.id === defaultId) ?? chars[0];
    if (!char) {
        return (
            <StrategyPage title="攻略本" onBack={onBack}>
                <p className="strategy-empty"><NoOneHere hidden={allHidden}>還沒有角色，先到「角色」建一個</NoOneHere></p>
            </StrategyPage>
        );
    }
    return (
        <StrategyPage title="攻略本" onBack={onBack}>
            <div className="strategy-stage">
                <p className="strategy-chapter">還沒開始</p>
                <NameTitle name={char.name} />
                <div className="strategy-lead">
                    <p className="strategy-line">這次換他來攻略你。</p>
                </div>
                <div className="strategy-options">
                    <OptionRow index={1} onClick={onNew}>開新的一局</OptionRow>
                </div>
            </div>
        </StrategyPage>
    );
}

function GameList({ games, chars, canStart, keepTop, onBack, onOpen, onNew }: {
    games: StrategyGame[];
    chars: CharLite[];
    canStart: boolean;
    keepTop: { current: number };
    onBack: () => void;
    onOpen: (id: string) => void;
    onNew: () => void;
}) {
    const [deleteTarget, setDeleteTarget] = useState<StrategyGame | null>(null);
    const playing = games.filter(g => g.status === "playing");
    const ended = games.filter(g => g.status === "ended");
    const row = (g: StrategyGame) => {
        const char = chars.find(c => c.id === g.characterId);
        return (
            <div key={g.id} className="strategy-game-row">
                <button type="button" className="strategy-game-open" onClick={() => onOpen(g.id)}>
                    <CharFace char={char} />
                    <span className="strategy-game-info">
                        <span className="strategy-game-title">{char?.name ?? "已刪除的角色"}・{modeLabel(g)}</span>
                        <span className="strategy-game-meta">
                            <span>{g.status === "ended" ? (g.ending?.title || "已結束") : g.afterFrom !== undefined ? `之後的日子・第 ${g.rounds.length - g.afterFrom} 段` : `第 ${Math.min(answeredRounds(g) + 1, g.totalRounds)}/${g.totalRounds} 回`}</span>
                            <span>你的心動 {g.affection}</span>
                            <time dateTime={g.updatedAt}>{fmtDate(g.updatedAt)}</time>
                        </span>
                        {g.status === "playing" && g.afterFrom === undefined && <RoundTrack game={g} />}
                    </span>
                </button>
                <button type="button" className="strategy-icon-btn" aria-label="刪除這局" onClick={() => setDeleteTarget(g)}>
                    <Trash2 size={17} strokeWidth={1.2} />
                </button>
            </div>
        );
    };
    return (
        <StrategyPage
            title="所有的局"
            quiet
            keepTop={keepTop}
            onBack={onBack}
            foot={<FootButton icon={<Plus size={18} strokeWidth={1.2} aria-hidden="true" />} label="開新的一局" disabled={!canStart} onClick={onNew} />}
            dialog={deleteTarget && (
                <ConfirmDialog
                    title="要刪掉這局嗎？"
                    message="刪掉就不能回看，無法復原。"
                    variant="danger"
                    confirmLabel="刪除"
                    onConfirm={() => { deleteStrategyGame(deleteTarget.id); setDeleteTarget(null); }}
                    onCancel={() => setDeleteTarget(null)}
                />
            )}
        >
            <div className="strategy-page">
                {games.length === 0 && <p className="strategy-empty">還沒有開過局</p>}
                {playing.length > 0 && (
                    <section className="strategy-section">
                        <h2 className="strategy-label">進行中 {playing.length}</h2>
                        <div className="strategy-options">{playing.map(row)}</div>
                    </section>
                )}
                {ended.length > 0 && (
                    <section className="strategy-section">
                        <h2 className="strategy-label">已結束 {ended.length}</h2>
                        <div className="strategy-options">{ended.map(row)}</div>
                    </section>
                )}
            </div>
        </StrategyPage>
    );
}

function NewGame({ chars, pickable, onBack, onList, onStarted }: { chars: CharLite[]; pickable: CharLite[]; onBack: () => void; onList?: () => void; onStarted: (id: string) => void }) {
    const [charId, setCharId] = useState(() => pickDefaultCharacterId(pickable));
    const [mode, setMode] = useState<StrategyMode>("novel");
    const [world, setWorld] = useState(STRATEGY_WORLDS[0]);
    /** 自己寫的那一格：打到一半剛好跟現成的同名也不清空 */
    const [ownWorld, setOwnWorld] = useState("");
    const [rounds, setRounds] = useState(8);
    // 每位角色記得上次選的
    const [picked, setPicked] = useState<Record<string, string>>({});
    const style = picked[charId] ?? savedAppStyle("strategy", charId).id;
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
                lastStartedId = (await startStrategyGame({ characterId: charId, mode, world, totalRounds: rounds, style })).id;
                // 新的一局開成了才刪，沒寫成就什麼都不動
                dropAgreedGames(agreedToDrop);
            });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    const char = chars.find(c => c.id === charId);
    return (
        <StrategyPage
            title="開新的一局"
            quiet
            onBack={onBack}
            menu={onList && [{ label: "所有的局", onSelect: onList }]}
            status={error ? <p className="strategy-status" role="alert"><ErrorText text={error} /></p> : undefined}
            foot={(
                <button type="button" className="strategy-primary" disabled={busy || !charId} onClick={() => void start()}>
                    {busy ? "他在想怎麼開場…" : "開始"}
                </button>
            )}
            dialog={askDrop.length > 0 && (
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
        >
            <div className="strategy-stage strategy-setup">
                {char && <NameTitle key={char.id} name={char.name} />}
                <section className="strategy-section">
                    <h2 className="strategy-label">誰來攻略你</h2>
                    <div className="strategy-chips" role="radiogroup" aria-label="角色">
                        {pickable.length === 0 && <NoOneHere hidden={chars.length > 0}>還沒有角色，先到「角色」建一個</NoOneHere>}
                        {pickable.map(c => (
                            <button key={c.id} type="button" role="radio" aria-checked={c.id === charId} className="strategy-chip strategy-chip-name" onClick={() => setCharId(c.id)}>{c.name}</button>
                        ))}
                    </div>
                </section>
                <section className="strategy-section">
                    <h2 className="strategy-label">玩法</h2>
                    <div className="strategy-options" role="radiogroup" aria-label="玩法">
                        {STRATEGY_MODES.map((m, i) => (
                            <button key={m.id} type="button" role="radio" aria-checked={m.id === mode} className="strategy-option" onClick={() => setMode(m.id)}>
                                <span className="strategy-num" aria-hidden="true">{pad2(i + 1)}</span>
                                <span className="strategy-option-text">{m.label}<small>{m.desc}</small></span>
                                {mode === m.id && <Check size={18} strokeWidth={1.6} aria-hidden="true" />}
                            </button>
                        ))}
                    </div>
                </section>
                {mode === "world" && (
                    <section className="strategy-section">
                        <h2 className="strategy-label">世界觀</h2>
                        <div className="strategy-chips" role="radiogroup" aria-label="世界觀">
                            {STRATEGY_WORLDS.map(w => (
                                <button key={w} type="button" role="radio" aria-checked={w === world} className="strategy-chip" onClick={() => { setWorld(w); setOwnWorld(""); }}>{w}</button>
                            ))}
                        </div>
                        <input className="strategy-input" value={ownWorld} placeholder="或自己寫，例如：海邊小鎮的咖啡店" onChange={e => { setOwnWorld(e.target.value); setWorld(e.target.value.trim() ? e.target.value : STRATEGY_WORLDS[0]); }} />
                    </section>
                )}
                {mode !== "quiz" && (
                    <section className="strategy-section">
                        <h2 className="strategy-label">寫法</h2>
                        <StyleChoice app="strategy" className="strategy-chips" buttonClass="strategy-chip" radio value={style} onChange={id => { saveAppStyle("strategy", charId, id); setPicked(all => ({ ...all, [charId]: id })); }} />
                    </section>
                )}
                <section className="strategy-section">
                    <h2 className="strategy-label">{mode === "quiz" ? "幾題" : "幾回合"}</h2>
                    <div className="strategy-chips" role="radiogroup" aria-label="回合數">
                        {ROUND_CHOICES.map(n => (
                            <button key={n} type="button" role="radio" aria-checked={n === rounds} className="strategy-chip" onClick={() => setRounds(n)}>{n}</button>
                        ))}
                    </div>
                </section>
            </div>
        </StrategyPage>
    );
}

function GameView({ game, char, onBack, onNew, onList }: {
    game: StrategyGame;
    char?: CharLite;
    onBack: () => void;
    onNew: () => void;
    onList: () => void;
}) {
    const name = char?.name ?? "已刪除的角色";
    // 進行中的記在畫面外面：離開再回來還看得到在寫，同一局不會同時送兩次
    const runKey = `strategy:${game.id}`;
    const running = useGenerationRunning(runKey);
    const busy = running ? getGenerationNote(runKey) || "answer" : "";
    /** 角色刪掉了：寫過的看得到，但接不下去 */
    const locked = !!busy || !char;
    const [error, setError] = useState("");
    useGenerationFailure(runKey, setError);
    const [work, setWork] = useState<Work>(() => workByGame.get(game.id) ?? EMPTY_WORK);
    const { draft, quizQ, quizOpts, guess } = work;
    const edit = (patch: Partial<Work>) => setWork(patchWork(game.id, patch));
    // 寫完、出好題之後，畫面外面那份換上來
    useEffect(() => { if (!running) setWork(workByGame.get(game.id) ?? EMPTY_WORK); }, [running, game.id]);
    /** 自己回答：打到一半的字還在就直接打開 */
    const [writing, setWriting] = useState(() => !!workByGame.get(game.id)?.draft);
    const [review, setReview] = useState(false);
    /** 「他以為的」打開著的那一段；換一段就自己收起來 */
    const [beliefAt, setBeliefAt] = useState<string | null>(null);

    const ended = game.status === "ended";
    const cur = game.rounds[game.rounds.length - 1] as StrategyRound | undefined;
    const total = answeredRounds(game);
    const quiz = game.mode === "quiz";
    const after = game.afterFrom !== undefined && !ended;
    const belief = useMemo(() => quiz || ended ? "" : currentBelief(game), [game, quiz, ended]);
    const awaitingChoice = !quiz && !ended && !!cur && cur.choice === undefined;
    // 選項沒寫齊：說一聲、正文留著，由她自己按重試（不自動再送）
    const unfinished = awaitingChoice && sceneUnfinished(cur);
    const quizOpen = quiz && !ended && total < game.totalRounds;
    const progress = Math.min(total + (ended ? 0 : 1), game.totalRounds);
    const unit = quiz ? "題" : "回";

    const run = async (label: string, fn: () => Promise<unknown>) => {
        if (isGenerationRunning(runKey)) return;
        setError("");
        try {
            await runGenerationOnce(runKey, fn, label);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    const beat = `${game.id}|${game.rounds.length}|${game.status}|${cur?.scene?.slice(0, 60) ?? ""}`;
    const fresh = useMemo(() => !seenBeats.has(beat), [beat]);
    useEffect(() => { seenBeats.add(beat); }, [beat]);

    if (review) return <Review game={game} name={name} onBack={() => setReview(false)} />;

    const menu: MenuItem[] = [
        { label: "開新的一局", onSelect: onNew },
        { label: "所有的局", onSelect: onList },
        ...(awaitingChoice ? [{ label: "重寫這段", disabled: locked, onSelect: () => void run("reroll", () => rerollStrategyScene(game)) }] : []),
        ...(after ? [{ label: "先寫到這裡", disabled: locked, onSelect: () => { restStrategyGame(game); } }] : []),
        ...(!after && (awaitingChoice || quizOpen) ? [{ label: "提前結束", disabled: locked || total === 0, onSelect: () => void run("finish", () => finishStrategyGame(game)) }] : []),
    ];

    // 剛結算的那一回，心動變了多少
    const settled = quiz ? cur : cur?.delta !== undefined ? cur : game.afterFrom === game.rounds.length - 1 ? undefined : game.rounds[game.rounds.length - 2];
    const lastDelta = quiz ? settled?.quizOptions?.[settled.picked ?? -1]?.delta : settled?.delta;

    const busyText = busy === "draft" ? "他在出題…" : busy === "finish" ? "他在寫結局…" : busy === "after" ? "他在寫後來的事…" : busy === "quiz" ? "他在想…" : busy === "options" ? "他在補完這段…" : "他在想怎麼出招…";

    return (
        <StrategyPage
            title="攻略本"
            onBack={onBack}
            menu={menu}
            status={!busy && error ? <p className="strategy-status" role="alert"><ErrorText text={error} /></p> : undefined}
            scrollKey={beat}
            dialog={belief && beliefAt === beat && !busy && (
                <div className="strategy-belief" role="dialog" aria-label="他以為的">
                    <h3>他以為的<button type="button" aria-label="關閉" onClick={() => setBeliefAt(null)}><X size={18} strokeWidth={1.2} aria-hidden="true" /></button></h3>
                    <p>{belief}</p>
                </div>
            )}
            foot={(
                <>
                    {/* 在寫的時候說一聲，放在左下原本那顆的位置，畫面不會跳 */}
                    {busy && <p className="strategy-busy" role="status">{busyText}</p>}
                    {!locked && awaitingChoice && (writing
                        ? <FootButton icon={<Undo2 size={19} strokeWidth={1.2} aria-hidden="true" />} label="看選項" onClick={() => setWriting(false)} />
                        : <FootButton icon={<Pencil size={19} strokeWidth={1.2} aria-hidden="true" />} label="自己回答" onClick={() => setWriting(true)} />)}
                    {!locked && awaitingChoice && belief && (
                        <button type="button" className="strategy-foot-btn" aria-expanded={beliefAt === beat} onClick={() => setBeliefAt(at => at === beat ? null : beat)}>
                            <Cloud size={19} strokeWidth={1.2} aria-hidden="true" />他以為的
                        </button>
                    )}
                    {!locked && quizOpen && (
                        <FootButton icon={<Pencil size={19} strokeWidth={1.2} aria-hidden="true" />} label="幫我出題" onClick={() => void run("draft", async () => {
                            const before = workByGame.get(game.id) ?? EMPTY_WORK;
                            const d = await draftStrategyQuiz(game.characterId);
                            const now = workByGame.get(game.id) ?? EMPTY_WORK;
                            // 等的時候她自己改了：留她的
                            if (!sameQuiz(now, before)) throw new Error("你剛才改過題目，出好的這題就沒有蓋上去");
                            // 換了一題，剛才猜的不算
                            patchWork(game.id, { guess: undefined, quizQ: d.question, quizOpts: now.quizOpts.map((p, i) => ({ ...p, text: d.options[i] ?? p.text })) });
                        })} />
                    )}
                    {ended && <FootButton icon={<Plus size={19} strokeWidth={1.2} aria-hidden="true" />} label="開新的一局" onClick={onNew} />}
                    {game.rounds.length > 0 && <FootButton icon={<BookIcon />} label="回顧" end onClick={() => setReview(true)} />}
                </>
            )}
        >
            <div className="strategy-stage" data-fresh={fresh || undefined} data-compact={quizOpen || writing || undefined}>
                <p className="strategy-chapter">
                    <span>{ended ? "結局" : after ? "之後的日子" : `第 ${pad2(progress)} ${unit}`}</span>
                    <span aria-hidden="true">·</span>
                    <span>{modeLabel(game)}</span>
                    <small>{ended ? (quiz ? quizTallyText(game) : `共 ${game.afterFrom ?? game.rounds.length} 回`) : after ? `第 ${game.rounds.length - (game.afterFrom ?? 0)} 段` : `共 ${game.totalRounds} ${unit}`}</small>
                </p>
                <NameTitle key={beat} name={name} />
                <div className="strategy-who">
                    <Meter value={game.affection} />
                    <DeltaTag key={game.rounds.length} delta={lastDelta} />
                </div>
                <div className="strategy-lead">
                    {ended ? game.ending && (
                        <>
                            <h3 className="strategy-ending-title">{game.ending.title}</h3>
                            <NovelText className="strategy-scene" text={game.ending.text} />
                            {game.ending.comment && <p className="strategy-comment">{name}：{game.ending.comment}</p>}
                        </>
                    ) : quiz ? (
                        cur?.picked !== undefined ? <QuizResult round={cur} /> : <p className="strategy-line">出一題，猜他會選哪個。</p>
                    ) : (
                        <>
                            <NovelText key={beat} className="strategy-scene" text={cur?.scene ?? ""} />
                            <HisSide text={cur?.hisSide} />
                        </>
                    )}
                </div>

                {unfinished && !writing && !busy && (
                    <p className="strategy-note" role="status" style={{ marginBottom: 8 }}>
                        {cur?.cut ? `${LLM_CUT_MESSAGES[cur.cut]}，` : ""}{sceneCutMidway(cur) ? "這段還沒寫完。" : "選項還沒寫完。"}
                    </p>
                )}

                {!char && !ended && <p className="strategy-note" role="status" style={{ marginBottom: 8 }}>這位角色已經刪掉了，只能看回顧。</p>}

                {awaitingChoice && !writing && (
                    <div className="strategy-options">
                        {(cur?.options ?? []).map((o, k) => (
                            <OptionRow key={`${beat}|${k}`} index={k + 1} disabled={locked} onClick={() => void run("answer", () => answerStrategyScene(game, o))}>{o}</OptionRow>
                        ))}
                        {unfinished && <OptionRow index={(cur?.options?.length ?? 0) + 1} disabled={locked} onClick={() => void run("options", () => retryStrategyOptions(game))}>重試</OptionRow>}
                    </div>
                )}

                {awaitingChoice && writing && (
                    <div className="strategy-write">
                        <textarea autoFocus={!draft} className="strategy-input strategy-textarea" rows={3} value={draft} placeholder="寫下你的反應" aria-label="你的反應" onChange={e => edit({ draft: e.target.value })} />
                        <button type="button" className="strategy-primary" disabled={locked || !draft.trim()} onClick={() => void run("answer", async () => {
                            await answerStrategyScene(game, draft);
                            // 只清送出的那份；等的時候又寫了別的就留著
                            if ((workByGame.get(game.id) ?? EMPTY_WORK).draft !== draft) return;
                            patchWork(game.id, { draft: "" });
                            setWriting(false);
                        })}>送出</button>
                    </div>
                )}

                {ended && !quiz && game.ending && (
                    <div className="strategy-options strategy-after">
                        <OptionRow index={1} disabled={locked} onClick={() => void run("after", () => continueStrategyGame(game))}>接著寫之後的日子</OptionRow>
                    </div>
                )}

                {!ended && !after && total >= game.totalRounds && (
                    <div className="strategy-options">
                        <OptionRow index={1} disabled={locked} onClick={() => void run("finish", () => finishStrategyGame(game))}>寫結局</OptionRow>
                    </div>
                )}

                {quizOpen && (
                    <div className="strategy-write">
                        <textarea className="strategy-input strategy-textarea" rows={2} value={quizQ} placeholder="出一個情境，例如：你生日那天他要加班" aria-label="題目" onChange={e => edit({ quizQ: e.target.value })} />
                        <div className="strategy-options">
                            {quizOpts.map((o, k) => (
                                <div key={k} className="strategy-quiz-edit">
                                    <span className="strategy-num" aria-hidden="true">{LETTERS[k]}</span>
                                    <input className="strategy-quiz-input" value={o.text} placeholder={`選項 ${LETTERS[k]}`} aria-label={`選項 ${LETTERS[k]}`} onChange={e => edit({ quizOpts: quizOpts.map((p, i) => i === k ? { ...p, text: e.target.value } : p) })} />
                                    <select className="strategy-delta-select" aria-label={`選 ${LETTERS[k]}，你的心動變化`} value={o.delta} onChange={e => edit({ quizOpts: quizOpts.map((p, i) => i === k ? { ...p, delta: Number(e.target.value) } : p) })}>
                                        {[20, 15, 10, 5, 0, -5, -10, -15, -20].map(n => <option key={n} value={n}>{n > 0 ? `+${n}` : n}</option>)}
                                    </select>
                                </div>
                            ))}
                        </div>
                        <p className="strategy-label">猜他會選哪個</p>
                        <div className="strategy-chips" role="radiogroup" aria-label="猜他選哪個">
                            {LETTERS.map((l, k) => (
                                <button key={l} type="button" role="radio" aria-checked={guess === k} className="strategy-chip" onClick={() => edit({ guess: k })}>{l}</button>
                            ))}
                            <button type="button" role="radio" aria-checked={guess === undefined} className="strategy-chip" onClick={() => edit({ guess: undefined })}>不猜</button>
                        </div>
                        <button type="button" className="strategy-primary" disabled={locked || !quizQ.trim() || quizOpts.some(o => !o.text.trim())} onClick={() => void run("quiz", async () => {
                            await answerStrategyQuiz(game, { question: quizQ, options: quizOpts, guess });
                            if (!sameQuiz(workByGame.get(game.id) ?? EMPTY_WORK, work)) return;
                            patchWork(game.id, { quizQ: "", quizOpts: DEFAULT_QUIZ, guess: undefined });
                        })}>讓他選</button>
                    </div>
                )}
            </div>
        </StrategyPage>
    );
}

const guessText = (r: StrategyRound) => r.guess === undefined ? "" : r.guess === r.picked ? "你猜中了" : `你猜 ${LETTERS[r.guess]}，沒猜中`;

/** 剛答完的那題：他說了什麼、選了哪個 */
function QuizResult({ round }: { round: StrategyRound }) {
    const picked = round.picked ?? 0;
    return (
        <>
            {round.reason && <p className="strategy-line">{round.reason}</p>}
            <p className="strategy-note">上一題：{round.question}</p>
            <p className="strategy-note">他選 {LETTERS[picked]}・{round.quizOptions?.[picked]?.text}{round.guess !== undefined && `（${guessText(round)}）`}</p>
        </>
    );
}

/** 回顧：這局從頭到現在的每一回 */
function Review({ game, name, onBack }: { game: StrategyGame; name: string; onBack: () => void }) {
    const quiz = game.mode === "quiz";
    const from = game.afterFrom ?? game.rounds.length;
    const ending = game.ending && (game.status === "ended" || game.afterFrom !== undefined) && (
        <section key="ending" className="strategy-review-round">
            <h2 className="strategy-label">結局{quiz && <span>{quizTallyText(game)}</span>}</h2>
            <h3 className="strategy-ending-title">{game.ending.title}</h3>
            <NovelText className="strategy-scene" text={game.ending.text} />
            {game.ending.comment && <p className="strategy-comment">{name}：{game.ending.comment}</p>}
        </section>
    );
    return (
        <StrategyPage title="回顧" quiet onBack={onBack}>
            <div className="strategy-page strategy-review">
                <p className="strategy-review-head">{name}・{modeLabel(game)}</p>
                {game.rounds.map((r, i) => (<Fragment key={i}>
                    {i === from && ending}
                    <section className="strategy-review-round">
                        <h2 className="strategy-label">
                            {i >= from ? `之後的日子・第 ${i - from + 1} 段` : `第 ${pad2(i + 1)} ${quiz ? "題" : "回"}`}
                            {(r.delta !== undefined || r.picked !== undefined) && <span>你的心動 {r.affectionAfter}</span>}
                        </h2>
                        {quiz ? (
                            <>
                                <p className="strategy-line">{r.question}</p>
                                <ol className="strategy-quiz-list">
                                    {r.quizOptions?.map((o, k) => (
                                        <li key={k} data-picked={k === r.picked || undefined}>
                                            <span className="strategy-num" aria-hidden="true">{LETTERS[k]}</span>
                                            <span className="strategy-option-text">{o.text}{k === r.picked && <small>他選這個</small>}</span>
                                            {k === r.picked && <DeltaTag delta={o.delta} />}
                                        </li>
                                    ))}
                                </ol>
                                {r.reason && <p className="strategy-comment">{name}：{r.reason}</p>}
                                {r.guess !== undefined && <p className="strategy-note">{guessText(r)}</p>}
                            </>
                        ) : (
                            <>
                                <NovelText className="strategy-scene" text={r.scene ?? ""} />
                                <HisSide text={r.hisSide} />
                                {r.choice !== undefined && (
                                    <div className="strategy-choice">
                                        <p><small>你的回答</small>{r.choice}</p>
                                        <DeltaTag delta={r.delta} />
                                    </div>
                                )}
                            </>
                        )}
                    </section>
                </Fragment>))}
                {from >= game.rounds.length && ending}
            </div>
        </StrategyPage>
    );
}
