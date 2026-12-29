"use client";

// 獨家特調 · 槽位編輯：一格里疊了哪幾件、各自什麼時候出現。
//
// 兩層彈層：外層是這一格的清單（排序 / 移除 / 再加一件），
// 點某一件的「什麼時候出現」進內層條件編輯。
// 條件只有五種一句話說得清的形式，不做巢狀、不做表示式——
// 真要寫邏輯那是另一回事，不該在這裡開口子。

import { readNumber } from "@/lib/number-draft";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from "lucide-react";
import { describeMixCondition } from "@/lib/mixology/state";
import { isMixBuiltinId } from "@/lib/mixology/storage";
import {
    MIX_KIND_LABELS,
    MIX_SLOT_STACK,
    mixKindAllowsCondition,
    type MixCompareOp,
    type MixCondition,
    type MixMaterial,
    type MixMaterialKind,
    type MixSlotEntry,
} from "@/lib/mixology/types";
import { KindGlyph } from "./mixology-shared";

const COMPARE_OPS: { value: MixCompareOp; label: string }[] = [
    { value: ">", label: "大於" },
    { value: ">=", label: "不小於" },
    { value: "<", label: "小於" },
    { value: "<=", label: "不大於" },
    { value: "=", label: "等於" },
    { value: "!=", label: "不等於" },
];

type ConditionForm = "always" | "turn" | "var" | "keyword" | "chance";

function formOf(when: MixCondition | undefined): ConditionForm {
    return when?.type ?? "always";
}

/** 條件編輯：五選一，每種就一行填空 */
function ConditionSheet({
    kind,
    materialName,
    when,
    varNames,
    onSave,
    onClose,
}: {
    kind: MixMaterialKind;
    materialName: string;
    when: MixCondition | undefined;
    varNames: string[];
    onSave: (next: MixCondition | undefined) => void;
    onClose: () => void;
}) {
    const [form, setForm] = useState<ConditionForm>(() => formOf(when));
    const [turnAfter, setTurnAfter] = useState(() => (when?.type === "turn" ? String(when.after) : "10"));
    const [varName, setVarName] = useState(() => (when?.type === "var" ? when.name : varNames[0] ?? ""));
    const [varOp, setVarOp] = useState<MixCompareOp>(() => (when?.type === "var" ? when.op : ">"));
    const [varValue, setVarValue] = useState(() => (when?.type === "var" ? when.value : ""));
    const [words, setWords] = useState(() => (when?.type === "keyword" ? when.words.join("、") : ""));
    const [within, setWithin] = useState(() => (when?.type === "keyword" ? String(when.within ?? 1) : "1"));
    const [percent, setPercent] = useState(() => (when?.type === "chance" ? String(when.percent) : "30"));

    const keywords = words.split(/[、,，\s]+/).map((w) => w.trim()).filter(Boolean);
    /** 填得不能用時說哪裡不對；上限照上架和判定實際收的量 */
    const problem = (() => {
        if (form === "turn") {
            const after = readNumber(turnAfter);
            return after === null || after < 0 || after > 9999 ? "輪數請填 0～9999" : "";
        }
        if (form === "var") {
            if (!varNames.includes(varName)) return "原本的項目已經不在，請重新選";
            if (!varValue.trim()) return "請填要比較的值";
            return varValue.trim().length > 80 ? "值最多 80 個字" : "";
        }
        if (form === "keyword") {
            if (!keywords.length) return "請填至少一個詞";
            if (keywords.length > 12 || keywords.some((w) => w.length > 40)) return "最多 12 個詞，每個 40 字以內";
            return (readNumber(within) ?? 1) > 10 ? "最多回看 10 輪" : "";
        }
        if (form === "chance") return readNumber(percent) === null ? "請填 0～100 的數字" : "";
        return "";
    })();

    const commit = () => {
        if (problem) return;
        if (form === "always") { onSave(undefined); return; }
        if (form === "turn") {
            onSave({ type: "turn", after: Math.floor(readNumber(turnAfter) ?? 0) });
            return;
        }
        if (form === "var") {
            onSave({ type: "var", name: varName.trim(), op: varOp, value: varValue.trim() });
            return;
        }
        if (form === "keyword") {
            const scope = Math.max(1, Math.floor((readNumber(within) ?? 1) || 1));
            onSave({ type: "keyword", words: keywords, within: scope > 1 ? scope : undefined });
            return;
        }
        const p = Math.max(0, Math.min(100, Math.floor(readNumber(percent) ?? 0)));
        onSave({ type: "chance", percent: p });
    };

    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">什麼時候出現</div>
                    <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="關閉"><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    <div className="mix-cond-target">{MIX_KIND_LABELS[kind]} · {materialName}</div>

                    <label className="mix-cond-opt" data-on={form === "always" ? "true" : undefined}>
                        <input type="radio" checked={form === "always"} onChange={() => setForm("always")} />
                        <span>一直出現</span>
                    </label>

                    <label className="mix-cond-opt" data-on={form === "turn" ? "true" : undefined}>
                        <input type="radio" checked={form === "turn"} onChange={() => setForm("turn")} />
                        <span>
                            聊到第
                            <input
                                className="mix-cond-num num-field"
                                inputMode="numeric"
                                value={turnAfter}
                                onFocus={() => setForm("turn")}
                                onChange={(e) => setTurnAfter(e.target.value)}
                            />
                            輪之後
                        </span>
                    </label>

                    <label className="mix-cond-opt" data-on={form === "var" ? "true" : undefined}>
                        <input type="radio" checked={form === "var"} onChange={() => setForm("var")} disabled={!varNames.length} />
                        <span>
                            當
                            {varNames.length ? (
                                <select
                                    className="mix-cond-sel"
                                    value={varName}
                                    onFocus={() => setForm("var")}
                                    onChange={(e) => { setForm("var"); setVarName(e.target.value); }}
                                >
                                    {varName && !varNames.includes(varName) ? <option value={varName}>{varName}（已移除）</option> : null}
                                    {varNames.map((name) => <option value={name} key={name}>{name}</option>)}
                                </select>
                            ) : (
                                <em className="mix-cond-hint">（先在小票裡勾選要記住的項）</em>
                            )}
                            {varNames.length ? (
                                <>
                                    <select
                                        className="mix-cond-sel"
                                        value={varOp}
                                        onFocus={() => setForm("var")}
                                        onChange={(e) => { setForm("var"); setVarOp(e.target.value as MixCompareOp); }}
                                    >
                                        {COMPARE_OPS.map((op) => <option value={op.value} key={op.value}>{op.label}</option>)}
                                    </select>
                                    <input
                                        className="mix-cond-val"
                                        value={varValue}
                                        placeholder="值"
                                        onFocus={() => setForm("var")}
                                        onChange={(e) => setVarValue(e.target.value)}
                                    />
                                </>
                            ) : null}
                        </span>
                    </label>

                    <label className="mix-cond-opt" data-on={form === "keyword" ? "true" : undefined}>
                        <input type="radio" checked={form === "keyword"} onChange={() => setForm("keyword")} />
                        <span>
                            提到
                            <input
                                className="mix-cond-text"
                                value={words}
                                placeholder="雨、雪（頓號分隔）"
                                onFocus={() => setForm("keyword")}
                                onChange={(e) => setWords(e.target.value)}
                            />
                            的時候（看最近
                            <input
                                className="mix-cond-num num-field"
                                inputMode="numeric"
                                value={within}
                                onFocus={() => setForm("keyword")}
                                onChange={(e) => setWithin(e.target.value)}
                            />
                            輪）
                        </span>
                    </label>

                    <label className="mix-cond-opt" data-on={form === "chance" ? "true" : undefined}>
                        <input type="radio" checked={form === "chance"} onChange={() => setForm("chance")} />
                        <span>
                            隨機
                            <input
                                className="mix-cond-num num-field"
                                inputMode="numeric"
                                value={percent}
                                onFocus={() => setForm("chance")}
                                onChange={(e) => setPercent(e.target.value)}
                            />
                            % 的時候（0～100）
                        </span>
                    </label>

                    {problem ? <em className="mix-cond-hint">{problem}</em> : null}

                    <div className="mix-form-footer">
                        <button type="button" className="mix-ghost-btn" onClick={onClose}>取消</button>
                        <button type="button" className="mix-brew-btn" onClick={commit} disabled={Boolean(problem)}>確定</button>
                    </div>
                </div>
            </div>
        </div>
    );
}

export function MixSlotEditor({
    kind,
    entries,
    resolve,
    varNames,
    onChange,
    onPickMore,
    onEdit,
    onCreate,
    onClose,
}: {
    kind: MixMaterialKind;
    entries: MixSlotEntry[];
    /** 按 id 取材料實體（取不到說明酒櫃裡已被刪） */
    resolve: (id: string) => MixMaterial | null;
    /** 可選的「記住」項，供變數條件用 */
    varNames: string[];
    onChange: (next: MixSlotEntry[]) => void;
    onPickMore: () => void;
    /** 傳了就在每條上出編輯入口（官方出廠件與別人上傳的匯入件除外，與酒櫃同一條准入線）：對局裡就地改材料用 */
    onEdit?: (material: MixMaterial) => void;
    /** 傳了就在右上出「+」：不離開彈窗直接新建一件這一格的材料 */
    onCreate?: () => void;
    onClose: () => void;
}) {
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const stackMode = MIX_SLOT_STACK[kind];

    // ── 長按拖動排序 ──────────────────────────────────
    // 按住一條不動約 0.25 秒進入拖動；手指一開始就滑動則當作在滾列表，不攔。
    // 拖動中被拖的那條跟著手指走，其餘的讓位；鬆手按落點重排。上下箭頭照舊保留。
    const listRef = useRef<HTMLDivElement | null>(null);
    const pressRef = useRef<{ timer: number; index: number; x: number; y: number; pointerId: number } | null>(null);
    const dragRef = useRef<{ from: number; over: number; grab: number; tops: number[]; heights: number[] } | null>(null);
    const [drag, setDrag] = useState<{ from: number; over: number; y: number } | null>(null);
    const entriesRef = useRef(entries);
    entriesRef.current = entries;
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const cancelPress = useCallback(() => {
        if (pressRef.current) window.clearTimeout(pressRef.current.timer);
        pressRef.current = null;
    }, []);

    const blockTouchScroll = useCallback((event: TouchEvent) => { if (dragRef.current) event.preventDefault(); }, []);

    const finishDrag = useCallback(() => {
        const state = dragRef.current;
        dragRef.current = null;
        document.removeEventListener("touchmove", blockTouchScroll);
        setDrag(null);
        if (!state || state.over === state.from) return;
        const next = [...entriesRef.current];
        const [item] = next.splice(state.from, 1);
        next.splice(state.over, 0, item);
        onChangeRef.current(next);
    }, [blockTouchScroll]);

    const updateDrag = useCallback((clientY: number) => {
        const state = dragRef.current;
        const list = listRef.current;
        if (!state || !list) return;
        const listTop = list.getBoundingClientRect().top;
        const rel = clientY - listTop;
        const y = rel - state.grab - state.tops[state.from];
        const center = rel - state.grab + state.heights[state.from] / 2;
        let over = state.tops.length - 1;
        for (let i = 0; i < state.tops.length; i += 1) {
            if (center < state.tops[i] + state.heights[i]) { over = i; break; }
        }
        over = Math.max(0, Math.min(state.tops.length - 1, over));
        state.over = over;
        setDrag({ from: state.from, over, y });
        // 貼近彈窗上下沿時替玩家滾一滾，長列表才拖得到頭
        const scroller = list.closest<HTMLElement>(".mix-sheet-body");
        if (scroller) {
            const rect = scroller.getBoundingClientRect();
            if (clientY < rect.top + 48) scroller.scrollTop -= 6;
            else if (clientY > rect.bottom - 48) scroller.scrollTop += 6;
        }
    }, []);

    useEffect(() => {
        const onMove = (event: PointerEvent) => {
            const press = pressRef.current;
            if (press && !dragRef.current) {
                // 長按還沒成立就滑開了：是在滾列表，取消
                if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) cancelPress();
                return;
            }
            if (dragRef.current) { event.preventDefault(); updateDrag(event.clientY); }
        };
        const onUp = () => { cancelPress(); if (dragRef.current) finishDrag(); };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        return () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            cancelPress();
            document.removeEventListener("touchmove", blockTouchScroll);
        };
    }, [cancelPress, finishDrag, updateDrag, blockTouchScroll]);

    const startDrag = useCallback((index: number, clientY: number) => {
        const list = listRef.current;
        if (!list) return;
        const rows = Array.from(list.children) as HTMLElement[];
        const tops = rows.map((row) => row.offsetTop);
        const heights = rows.map((row) => row.offsetHeight);
        const listTop = list.getBoundingClientRect().top;
        dragRef.current = { from: index, over: index, grab: clientY - listTop - tops[index], tops, heights };
        document.addEventListener("touchmove", blockTouchScroll, { passive: false });
        try { navigator.vibrate?.(8); } catch { /* 不支援就算了 */ }
        setDrag({ from: index, over: index, y: 0 });
    }, [blockTouchScroll]);

    const onRowPointerDown = (event: React.PointerEvent<HTMLDivElement>, index: number) => {
        if (event.button !== 0) return;
        // 按在按鈕上是要點按鈕，不算長按
        if ((event.target as HTMLElement).closest("button")) return;
        cancelPress();
        const { clientX, clientY, pointerId } = event;
        pressRef.current = {
            index, x: clientX, y: clientY, pointerId,
            timer: window.setTimeout(() => { pressRef.current = null; startDrag(index, clientY); }, 260),
        };
    };

    /** 拖動中每條的位移：被拖的跟手指，其餘按方向讓開一格 */
    const rowStyle = (index: number): CSSProperties | undefined => {
        const state = dragRef.current;
        if (!drag || !state) return undefined;
        if (index === drag.from) return { transform: `translateY(${drag.y}px)` };
        const step = state.heights[drag.from] + (state.tops.length > 1 ? Math.max(0, state.tops[1] - state.tops[0] - state.heights[0]) : 8);
        if (drag.from < drag.over && index > drag.from && index <= drag.over) return { transform: `translateY(${-step}px)` };
        if (drag.from > drag.over && index >= drag.over && index < drag.from) return { transform: `translateY(${step}px)` };
        return undefined;
    };

    const move = (index: number, delta: number) => {
        const target = index + delta;
        if (target < 0 || target >= entries.length) return;
        const next = [...entries];
        [next[index], next[target]] = [next[target], next[index]];
        onChange(next);
    };

    const remove = (index: number) => onChange(entries.filter((_, i) => i !== index));

    const setWhen = (index: number, when: MixCondition | undefined) => {
        onChange(entries.map((entry, i) => {
            if (i !== index) return entry;
            const { when: _drop, ...rest } = entry;
            return when ? { ...rest, when } : rest;
        }));
        setEditingIndex(null);
    };

    const editing = editingIndex !== null ? entries[editingIndex] : undefined;
    const editingName = editing ? resolve(editing.materialId)?.name ?? "已刪除的材料" : "";

    return (
        <>
            <div className="mix-sheet-mask" onClick={onClose}>
                <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                    <div className="mix-sheet-head">
                        <div className="mix-sheet-title">這一格的{MIX_KIND_LABELS[kind]}</div>
                        {onCreate ? (
                            <button type="button" className="mix-icon-btn" onClick={onCreate} aria-label={`自建一件${MIX_KIND_LABELS[kind]}`} title={`自建一件${MIX_KIND_LABELS[kind]}`}><Plus size={18} /></button>
                        ) : null}
                        <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="關閉"><X size={18} /></button>
                    </div>
                    <div className="mix-sheet-body">
                        <div className="mix-struct-note">
                            {kind === "ticket" || kind === "encore"
                                ? "這一格裡條件滿足的會全部上場，每件各自成塊——一輪可以同時帶多個狀態列/小劇場，按下面的順序排列。"
                                : stackMode === "concat"
                                    ? "這一格裡條件滿足的會全部生效，按下面的順序依次疊加。"
                                    : "這一格從上往下找，用第一件條件滿足的；其餘的這一輪不出場。"}
                            {entries.length > 1 ? "長按一條可以拖動排序。" : ""}
                        </div>

                        <div className="mix-stack-list" ref={listRef} data-dragging={drag ? "true" : undefined}>
                            {entries.map((entry, index) => {
                                const material = resolve(entry.materialId);
                                return (
                                    <div
                                        className="mix-stack-row"
                                        key={`${entry.materialId}-${index}`}
                                        data-dragging={drag?.from === index ? "true" : undefined}
                                        style={rowStyle(index)}
                                        onPointerDown={(event) => onRowPointerDown(event, index)}
                                        onContextMenu={(event) => { if (pressRef.current || dragRef.current) event.preventDefault(); }}
                                    >
                                        <div className="mix-stack-order">{index + 1}</div>
                                        <div className="mix-stack-glyph"><KindGlyph kind={kind} size={20} /></div>
                                        <div className="mix-stack-main">
                                            <div className="mix-stack-name" data-gone={material ? undefined : "true"}>
                                                {material?.name ?? "這件材料已不在酒櫃裡"}
                                            </div>
                                            {/* 角色卡、面具、序言一定上場，不給設條件 */}
                                            {mixKindAllowsCondition(kind) ? (
                                                <button
                                                    type="button"
                                                    className="mix-stack-when"
                                                    onClick={() => setEditingIndex(index)}
                                                >
                                                    {describeMixCondition(entry.when)}
                                                </button>
                                            ) : (
                                                <span className="mix-stack-when">{describeMixCondition(undefined)}</span>
                                            )}
                                        </div>
                                        <div className="mix-stack-ops">
                                            {onEdit && material && !isMixBuiltinId(material.id) && !material.imported ? (
                                                <button type="button" className="mix-icon-btn" onClick={() => onEdit(material)} aria-label="編輯"><Pencil size={15} /></button>
                                            ) : null}
                                            <button type="button" className="mix-icon-btn" onClick={() => move(index, -1)} disabled={index === 0} aria-label="上移"><ArrowUp size={15} /></button>
                                            <button type="button" className="mix-icon-btn" onClick={() => move(index, 1)} disabled={index === entries.length - 1} aria-label="下移"><ArrowDown size={15} /></button>
                                            <button type="button" className="mix-icon-btn" onClick={() => remove(index)} aria-label="移除"><Trash2 size={15} /></button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <button type="button" className="mix-stack-add" onClick={onPickMore}>
                            <Plus size={16} />
                            再加一件
                        </button>
                    </div>
                </div>
            </div>

            {editing ? (
                <ConditionSheet
                    kind={kind}
                    materialName={editingName}
                    when={editing.when}
                    varNames={varNames}
                    onSave={(next) => setWhen(editingIndex!, next)}
                    onClose={() => setEditingIndex(null)}
                />
            ) : null}
        </>
    );
}
