"use client";

// 記憶庫：每個角色的「立即整理」卡片與整理範圍選單。
// 讓手動總結擺在看得到的地方，並說清楚還有幾則沒整理、這次會整理到哪。
import { useMemo, useState } from "react";
import { ChevronRight, Gem, ListFilter, MessageSquareText, Sparkles, X } from "lucide-react";
import { backoffUntil, type BackoffState } from "@/lib/memory-backoff";
import {
    MIN_SUMMARY_EVENTS,
    canAdvanceWatermark,
    countInPickedRange,
    pickedRangeBounds,
    type PickedRange,
    rangeAfterTimestamp,
    type SummarizeRange,
    type SummaryStatus,
} from "@/lib/memory-summary-status";

export const SUMMARIZE_RANGE_OPTIONS: Array<{ value: SummarizeRange; label: string }> = [
    { value: "auto", label: "接著上次整理" },
    { value: 1, label: "最近 1 天" },
    { value: 3, label: "最近 3 天" },
    { value: 7, label: "最近 7 天" },
    { value: 14, label: "最近 14 天" },
    { value: 30, label: "最近 30 天" },
    { value: "all", label: "全部歷史" },
];

function shortDate(iso: string | null | undefined): string {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getMonth() + 1}/${date.getDate()}`;
}

function sinceText(iso: string | null): string {
    if (!iso) return "";
    const diff = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diff)) return "";
    const minutes = Math.floor(diff / 60_000);
    if (minutes < 1) return "剛剛";
    if (minutes < 60) return `${minutes} 分鐘前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} 小時前`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days} 天前`;
    return shortDate(iso);
}

function momentText(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** 上次沒成功的原因，和自動什麼時候再試；成功後就沒有 */
function failureText(failure: BackoffState | undefined, isLong: boolean, autoOn: boolean): string {
    if (!failure?.error) return "";
    const until = backoffUntil(failure);
    const again = !autoOn ? "" : until ? `・${momentText(new Date(until).toISOString())} 後自動再試` : "・下次回覆後自動再試";
    return `上次${isLong ? "整理" : "提煉"}沒成功：${failure.error.replace(/[。.\s]+$/, "")}${again}`;
}

type CardProps = {
    variant: "long" | "core";
    /** 還沒整理的數量；null＝還在算 */
    pending: number | null;
    oldestPending?: string;
    /** 整理到哪一則（那一則的時間） */
    lastAt: string | null;
    /** 真正整理完的時間；舊資料沒有 */
    doneAt: string | null;
    /** 上次沒成功的紀錄 */
    failure?: BackoffState;
    autoOn: boolean;
    every: number;
    busy: boolean;
    onRun: () => void;
    onPickRange?: () => void;
};

export function SummarizeCard({ variant, pending, oldestPending, lastAt, doneAt, failure, autoOn, every, busy, onRun, onPickRange }: CardProps) {
    const isLong = variant === "long";
    const unit = isLong ? "則" : "條";
    const minNeeded = isLong ? MIN_SUMMARY_EVENTS : 1;
    const ready = pending !== null && pending >= minNeeded;
    const headline = pending === null
        ? "計算中…"
        : pending === 0
            ? (isLong ? "都整理好了" : "沒有新的長期記憶")
            : ready
                ? (isLong ? `還有 ${pending} 則沒整理` : `有 ${pending} 條還沒提煉`)
                : `還有 ${pending} ${unit}，滿 ${minNeeded} ${unit}才能整理`;
    const sub = isLong && ready && oldestPending ? `從 ${shortDate(oldestPending)} 起` : "";
    const verb = isLong ? "整理" : "提煉";
    const lastText = doneAt ? `上次${verb} ${sinceText(doneAt)}`
        : lastAt ? `${verb}到 ${momentText(lastAt)} 的${isLong ? "訊息" : "記憶"}` : `還沒${verb}過`;
    const failed = failureText(failure, isLong, autoOn);
    const autoText = autoOn ? `自動：每 ${every} ${unit}` : `自動${isLong ? "整理" : "提煉"}已關`;
    return (
        <section className="mem-sum-card" data-ready={ready ? "" : undefined} aria-label={isLong ? "整理成長期記憶" : "提煉核心記憶"}>
            <div className="mem-sum-head">
                <span className="mem-sum-icon" aria-hidden>
                    {isLong ? <Sparkles size={18} strokeWidth={1.8} /> : <Gem size={18} strokeWidth={1.8} />}
                </span>
                <div className="mem-sum-text">
                    <span className="mem-sum-title">{isLong ? "整理成長期記憶" : "提煉核心記憶"}</span>
                    <span className="mem-sum-headline">
                        {headline}
                        {sub ? <span className="mem-sum-sub">{sub}</span> : null}
                    </span>
                    <span className="mem-sum-meta">{lastText}・{autoText}</span>
                    {failed ? <span className="mem-sum-meta mem-sum-failed">{failed}</span> : null}
                </div>
            </div>
            <div className="mem-sum-actions">
                <button type="button" className="mem-sum-run" onClick={onRun} disabled={busy || !ready}>
                    {busy ? (isLong ? "整理中…" : "提煉中…") : (isLong ? "立即整理" : "立即提煉")}
                </button>
                {onPickRange ? (
                    <button type="button" className="mem-sum-range" onClick={onPickRange} disabled={busy}>
                        <ListFilter size={15} strokeWidth={1.8} />
                        <span>選範圍</span>
                    </button>
                ) : null}
            </div>
        </section>
    );
}

type SheetProps = {
    status: SummaryStatus | null;
    onClose: () => void;
    onPick: (range: SummarizeRange) => void;
    /** 從聊天挑開頭與結尾那則 */
    onPickMessages?: () => void;
};

export function SummarizeRangeSheet({ status, onClose, onPick, onPickMessages }: SheetProps) {
    const watermark = status?.watermark ?? null;
    return (
        <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={onClose}>
            <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header">
                    <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={onClose}><X size={18} /></button>
                    <h3 className="modal-title">選擇整理範圍</h3>
                    <span style={{ width: 28 }} />
                </div>
                <div className="modal-body modal-body-tight" data-ui="modal-body">
                    <p className="mem-sum-sheet-note">
                        {watermark ? `目前整理到 ${shortDate(watermark)}。` : "還沒整理過。"}
                        重複整理同一段時，相同的事會盡量合併（設好向量 API 效果較好）。
                    </p>
                    <div className="menu-group">
                        {SUMMARIZE_RANGE_OPTIONS.map(option => {
                            const count = status?.rangeCounts[String(option.value)];
                            const enough = count === undefined || count >= MIN_SUMMARY_EVENTS;
                            // 涵蓋了全部沒整理的就會推進進度；中間留了缺口的只整理這段
                            const keepsProgress = status?.rangeKeepsProgress?.[String(option.value)]
                                ?? canAdvanceWatermark(rangeAfterTimestamp(option.value, watermark), watermark);
                            const desc = option.value === "auto"
                                ? "預設，從上次的進度繼續"
                                : keepsProgress ? "" : "只整理這段，不改自動進度";
                            return (
                                <button
                                    key={String(option.value)}
                                    type="button"
                                    className="menu-item w-full text-left mem-sum-option"
                                    disabled={!enough}
                                    onClick={() => onPick(option.value)}
                                >
                                    <div className="menu-label-group">
                                        <span className="menu-label">{option.label}</span>
                                        {desc ? <span className="menu-desc">{desc}</span> : null}
                                    </div>
                                    <div className="menu-right">
                                        {count !== undefined ? (
                                            <span className="menu-desc">{enough ? `${count} 則` : `${count} 則・不足 ${MIN_SUMMARY_EVENTS} 則`}</span>
                                        ) : null}
                                        <ChevronRight size={16} />
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                    {onPickMessages ? (
                        <div className="menu-group">
                            <button type="button" className="menu-item w-full text-left mem-sum-option" onClick={onPickMessages}>
                                <div className="menu-label-group">
                                    <span className="menu-label">從聊天挑起訖</span>
                                    <span className="menu-desc">點開頭和結尾那則</span>
                                </div>
                                <div className="menu-right">
                                    <MessageSquareText size={16} />
                                </div>
                            </button>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

/** 挑起訖時一次多顯示幾則 */
const PICK_PAGE = 120;

function pickTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 列表上只看內容：拿掉開頭的「[私聊 (時間)]」這類標記 */
function pickPreview(content: string): string {
    return content.replace(/^\s*\[[^\]]{0,60}\]\s*/, "").replace(/\s+/g, " ").trim();
}

type PickSheetProps = {
    /** 整理會讀到的事件（已套用記憶來源開關），照時間由舊到新 */
    entries: Array<{ id: string; timestamp: string; content: string }>;
    busy: boolean;
    onClose: () => void;
    onRun: (range: PickedRange) => void;
};

/** 從聊天挑起訖：先點開頭、再點結尾，顯示會整理幾則，再用原本的範圍整理 */
export function SummarizePickSheet({ entries, busy, onClose, onRun }: PickSheetProps) {
    const [limit, setLimit] = useState(PICK_PAGE);
    const [first, setFirst] = useState<string | null>(null);
    const [second, setSecond] = useState<string | null>(null);
    const shown = useMemo(() => entries.slice(-limit).reverse(), [entries, limit]);
    const byId = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
    const range = first && second ? pickedRangeBounds(byId.get(first)?.timestamp ?? "", byId.get(second)?.timestamp ?? "") : null;
    const count = range ? countInPickedRange(entries, range) : 0;
    const enough = count >= MIN_SUMMARY_EVENTS;
    const inRange = (timestamp: string) => {
        if (!range) return false;
        const t = Date.parse(timestamp);
        return t > Date.parse(range.since) && t <= Date.parse(range.until);
    };
    const tap = (id: string) => {
        if (!first || second) { setFirst(id); setSecond(null); return; }
        setSecond(id);
    };
    const hint = !first ? "點開頭那則" : !second ? "再點結尾那則" : enough ? `會整理 ${count} 則` : `只有 ${count} 則，滿 ${MIN_SUMMARY_EVENTS} 則才能整理`;
    return (
        <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={onClose}>
            <div className="modal-sheet mem-pick-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header">
                    <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={onClose}><X size={18} /></button>
                    <h3 className="modal-title">從聊天挑起訖</h3>
                    <span style={{ width: 28 }} />
                </div>
                <div className="modal-body modal-body-tight mem-pick-body" data-ui="modal-body">
                    {entries.length === 0 ? <p className="mem-sum-sheet-note">還沒有可以整理的內容</p> : null}
                    <div className="mem-pick-list" role="listbox" aria-label="聊天紀錄">
                        {shown.map(entry => {
                            const edge = entry.id === first || entry.id === second;
                            const inside = inRange(entry.timestamp);
                            return (
                                <button
                                    key={entry.id}
                                    type="button"
                                    role="option"
                                    aria-selected={edge || inside}
                                    className={`mem-pick-row${edge ? " is-edge" : inside ? " is-inside" : ""}`}
                                    onClick={() => tap(entry.id)}
                                >
                                    <span className="mem-pick-time">{pickTime(entry.timestamp)}</span>
                                    <span className="mem-pick-text">{pickPreview(entry.content) || "（沒有文字）"}</span>
                                </button>
                            );
                        })}
                        {entries.length > limit ? (
                            <button type="button" className="mem-sum-range mem-pick-more" onClick={() => setLimit(value => value + PICK_PAGE)}>
                                顯示更早的
                            </button>
                        ) : null}
                    </div>
                </div>
                <div className="mem-pick-footer">
                    <span className="mem-pick-hint">{hint}</span>
                    <button
                        type="button"
                        className="mem-sum-run"
                        disabled={busy || !range || !enough}
                        onClick={() => range && onRun(range)}
                    >
                        {busy ? "整理中…" : count && enough ? `整理這 ${count} 則` : "整理"}
                    </button>
                </div>
            </div>
        </div>
    );
}
