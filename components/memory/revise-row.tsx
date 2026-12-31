"use client";

// 記憶設定・手動操作：訊息收回或改過之後，跟著改掉的記憶，可以一筆一筆復原。沒有就不顯示。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { RotateCcw, X } from "lucide-react";
import { loadReviseRecords, type ReviseRecord } from "@/lib/memory-revise";
import { undoRevision } from "@/lib/memory-revise-runner";
import { MEMORY_BUSY_MESSAGE } from "@/lib/memory-unbox-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const COGNITION_WHY = { doubled: "重複了，從常駐認知拿掉了", updated: "有新的記憶，常駐認知改成", done: "約定已經結束，從常駐認知拿掉了", crowded: "放不下了，常駐認知換成新的", wrong: "跟原本的記憶對不上，從常駐認知拿掉了", past: "已經是以前的事，從近況拿掉了" } as const;
function changeLabel(record: ReviseRecord): string {
    if (record.from?.kind === "cognition" && record.from.why) return COGNITION_WHY[record.from.why];
    if (record.from) return `訊息收回了，從${record.from.kind === "core" ? "核心記憶" : "常駐認知"}拿掉了`;
    return record.content === null ? "訊息收回了，這條拿掉了" : "改成";
}

export function ReviseRow({
    characterId,
    onNotice,
    onChanged,
    refreshKey,
}: {
    characterId: string;
    onNotice: (message: string) => void;
    onChanged?: () => void;
    refreshKey?: unknown;
}) {
    const [records, setRecords] = useState<ReviseRecord[]>([]);
    const [open, setOpen] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);

    const refresh = useCallback(() => setRecords(loadReviseRecords(characterId)), [characterId]);
    useEffect(() => { refresh(); }, [refresh, refreshKey]);

    if (records.length === 0 && !open) return null;

    const undo = async (record: ReviseRecord) => {
        setBusyId(record.id);
        try {
            const result = await undoRevision(characterId, record.id);
            onNotice(result.busy ? MEMORY_BUSY_MESSAGE : result.success ? "已復原" : result.error || "沒有成功，請再試一次");
            refresh();
            if (result.success) onChanged?.();
        } catch {
            onNotice("沒有成功，請再試一次");
        } finally {
            setBusyId(null);
        }
    };

    return (
        <>
            <div className="menu-item">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                    <RotateCcw size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">跟著訊息改的記憶</span>
                    <span className="menu-desc">{records.some(record => record.from?.kind === "cognition" && record.from.why) ? `收回、改過訊息或整理之後，有 ${records.length} 條記憶改了，可以復原` : `妳收回或改過訊息之後，有 ${records.length} 條記憶跟著改了，可以復原`}</span>
                </div>
                <div className="menu-right memory-digest-actions">
                    <button className="ui-btn ui-btn-outline py-1 px-3 ts-12 mem-touch-btn" onClick={() => setOpen(true)}>查看</button>
                </div>
            </div>
            {open ? (
                <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setOpen(false)}>
                    <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setOpen(false)}><X size={18} /></button>
                            <h3 className="modal-title">跟著訊息改的記憶</h3>
                            <span style={{ width: 28 }} />
                        </div>
                        <div className="modal-body modal-body-tight" data-ui="modal-body">
                            {records.length === 0 ? <p className="mem-sum-sheet-note">都復原了</p> : null}
                            {[...records].reverse().map(record => (
                                <div key={record.id} className="mem-merge-card">
                                    <span className="mem-merge-label">原本</span>
                                    <p className="mem-merge-text">{record.entry.content}</p>
                                    <span className="mem-merge-label">{changeLabel(record)}</span>
                                    {record.content === null ? null : <p className="mem-merge-text">{record.content}</p>}
                                    <button type="button" className="mem-sum-range mem-merge-split" disabled={busyId !== null} onClick={() => void undo(record)}>
                                        <RotateCcw size={15} strokeWidth={1.8} />
                                        <span>{busyId === record.id ? "復原中…" : "復原"}</span>
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}
        </>
    );
}
