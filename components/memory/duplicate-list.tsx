"use client";

// 記憶設定・整理舊記憶：重複的記憶。把講同一件事的幾條列在一起，看過併完的樣子、按了才併，當場可以復原。
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { CheckSquare, Layers, RotateCcw, Square } from "lucide-react";
import { planDuplicateMerge } from "@/lib/memory-duplicates";
import { duplicateContext, loadDuplicateGroups, markNotSame, mergeDuplicates, undoDuplicateMerge, unmarkNotSame, type DuplicateMerge } from "@/lib/memory-duplicates-runner";
import { memoryShortDateRange } from "@/lib/memory-date-edit";
import { isUserMemory } from "@/lib/memory-patch";
import { isPinned } from "@/lib/memory-rooms";
import { TEXT_MERGE_BACKUP_KEEP } from "@/lib/memory-text-dedupe";
import type { MemoryEntry } from "@/lib/memory-types";
import { MEMORY_BUSY_MESSAGE } from "@/lib/memory-unbox-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const RENDER_BATCH = 20;
const FAILED = "沒有成功，請再試一次";

export function DuplicateRow({ onOpen }: { onOpen: () => void }) {
    return (
        <div className="menu-item">
            <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                <Layers size={22} strokeWidth={1.75} />
            </span>
            <div className="menu-label-group">
                <span className="menu-label">重複的記憶</span>
                <span className="menu-desc">同一件事記了好幾條的，看過再合併</span>
            </div>
            <div className="menu-right memory-digest-actions">
                <button className="ui-btn ui-btn-small ui-btn-outline mem-touch-btn" onClick={onOpen}>查看</button>
            </div>
        </div>
    );
}

type Done = { kind: "merged"; count: number; done: DuplicateMerge } | { kind: "apart"; pairs: string[] };

export function DuplicateList({ characterId, onNotice, onChanged }: { characterId: string; onNotice: (message: string) => void; onChanged?: () => void }) {
    const [groups, setGroups] = useState<MemoryEntry[][] | "loading" | "failed">("loading");
    /** 取消勾選的 */
    const [off, setOff] = useState<ReadonlySet<string>>(new Set());
    const [settled, setSettled] = useState<Record<string, Done>>({});
    const [busy, setBusy] = useState(false);
    const [limit, setLimit] = useState(RENDER_BATCH);
    const run = useRef(0);

    const load = useCallback(async () => {
        const mine = ++run.current, stopped = () => mine !== run.current;
        setGroups("loading");
        setOff(new Set());
        setSettled({});
        try {
            const found = await loadDuplicateGroups(characterId, stopped);
            if (!stopped()) setGroups(found);
        } catch {
            if (!stopped()) setGroups("failed");
        }
    }, [characterId]);
    useEffect(() => {
        void load();
        return () => { run.current += 1; };
    }, [load]);

    const act = async (work: () => Promise<void>) => {
        if (busy) return;
        setBusy(true);
        try { await work(); } catch { onNotice(FAILED); } finally { setBusy(false); }
    };
    const settle = (key: string, done: Done | null) => setSettled(prev => {
        const next = { ...prev };
        if (done) next[key] = done; else delete next[key];
        return next;
    });

    const merge = (key: string, group: MemoryEntry[]) => act(async () => {
        const chosen = group.filter(entry => !off.has(entry.id));
        const result = await mergeDuplicates(characterId, chosen, group.filter(entry => off.has(entry.id)));
        if (result.status === "ok") {
            settle(key, { kind: "merged", count: chosen.length, done: result.done });
            onChanged?.();
        } else if (result.status === "changed") {
            onNotice("這幾條剛才改過，重新找一次");
            void load();
        } else onNotice(result.status === "busy" ? MEMORY_BUSY_MESSAGE : "沒有合併，記憶都還在，請再試一次");
    });
    const undo = (key: string, state: Done) => act(async () => {
        if (state.kind === "apart") await unmarkNotSame(characterId, state.pairs);
        else {
            const result = await undoDuplicateMerge(characterId, state.done);
            onChanged?.();
            if (result !== "ok") { onNotice(result === "busy" ? MEMORY_BUSY_MESSAGE : FAILED); return; }
        }
        settle(key, null);
    });

    if (groups === "loading") return <p className="text-center ts-14 mt-10 text-secondary" role="status">正在找重複的記憶…</p>;
    if (groups === "failed") return (
        <div className="mem-dup-blank">
            <p className="ts-14 text-secondary">讀不到記憶，還不知道有沒有重複的</p>
            <button type="button" className="mem-sum-range" onClick={() => void load()}>再試一次</button>
        </div>
    );
    if (groups.length === 0) return <p className="text-center ts-14 mt-10 text-secondary">沒有重複的記憶</p>;

    const { names, now } = duplicateContext(characterId);
    return (
        <div className="mem-dup-list">
            <p className="menu-group-desc mx-2">找到 {groups.length} 組，按了才合併。最近 {TEXT_MERGE_BACKUP_KEEP} 筆都能分開。</p>
            {groups.slice(0, limit).map(group => {
                const key = group[0].id, state = settled[key];
                if (state) return (
                    <div key={key} className="mem-undo-bar" role="status">
                        <span className="mem-undo-text">{state.kind === "merged" ? `${state.count} 條已合併成一條` : "這組不會再列出來"}</span>
                        <button type="button" className="mem-select-btn" disabled={busy} onClick={() => void undo(key, state)}>
                            <RotateCcw size={14} strokeWidth={1.8} />
                            <span>復原</span>
                        </button>
                    </div>
                );
                const chosen = group.filter(entry => !off.has(entry.id));
                const plan = planDuplicateMerge(chosen, { names, now });
                return (
                    <section key={key} className="g-card mem-dup-card" aria-label={`${group.length} 條像是同一件事`}>
                        <span className="mem-dup-count">{group.length} 條像是同一件事</span>
                        {group.map(entry => {
                            const on = !off.has(entry.id);
                            return (
                                <button
                                    key={entry.id}
                                    type="button"
                                    className="mem-dup-item"
                                    aria-pressed={on}
                                    disabled={busy}
                                    onClick={() => setOff(prev => { const next = new Set(prev); if (on) next.add(entry.id); else next.delete(entry.id); return next; })}
                                >
                                    <span className="mem-select-mark" aria-hidden>{on ? <CheckSquare size={18} strokeWidth={1.6} /> : <Square size={18} strokeWidth={1.6} />}</span>
                                    <span className="mem-dup-body">
                                        <span className="mem-dup-meta">
                                            {memoryShortDateRange(entry)}
                                            {plan?.kept.id === entry.id ? "・留這條" : ""}
                                            {isUserMemory(entry) ? "・手動" : ""}
                                            {isPinned(entry, now) ? "・便利貼" : ""}
                                        </span>
                                        <span className="mem-dup-text">{entry.content}</span>
                                    </span>
                                </button>
                            );
                        })}
                        <div className="mem-dup-after">
                            <span className="mem-dup-meta">合併後</span>
                            {plan
                                ? <p className="mem-dup-text">{plan.kept.content}{plan.merged.map(({ entry, added }) => added ? <span key={entry.id} className="mem-dup-added">{added.trim()}</span> : null)}</p>
                                : <p className="mem-dup-meta">{chosen.length < 2 ? "勾兩條以上才能合併" : "這幾條合在一起會少掉內容，換幾條試試"}</p>}
                        </div>
                        <div className="mem-sum-actions">
                            <button type="button" className="mem-sum-range" disabled={busy} onClick={() => void act(async () => settle(key, { kind: "apart", pairs: await markNotSame(characterId, group.map(entry => entry.id)) }))}>不是同一件</button>
                            <button type="button" className="mem-sum-run" disabled={busy || !plan} onClick={() => void merge(key, group)}>合併成一條</button>
                        </div>
                    </section>
                );
            })}
            {groups.length > limit ? (
                <button type="button" className="mem-sum-range mem-dup-more" onClick={() => setLimit(value => value + RENDER_BATCH)}>顯示更多（還有 {groups.length - limit} 組）</button>
            ) : null}
        </div>
    );
}
