"use client";

// 記憶設定・手動操作：沒設向量 API 時「幾乎一樣」而併成一條的紀錄，可以一筆一筆分開。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Combine, Split, X } from "lucide-react";
import { loadTextMergeRecords, type TextMergeRecord } from "@/lib/memory-text-dedupe";
import { undoTextMerge } from "@/lib/memory-text-merge-runner";
import { MEMORY_BUSY_MESSAGE } from "@/lib/memory-unbox-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

function shortDate(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : `${date.getMonth() + 1}/${date.getDate()}`;
}

export function TextMergeRow({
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
    const [records, setRecords] = useState<TextMergeRecord[]>([]);
    const [open, setOpen] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);

    const refresh = useCallback(() => setRecords(loadTextMergeRecords(characterId)), [characterId]);
    useEffect(() => { refresh(); }, [refresh, refreshKey]);

    const split = async (record: TextMergeRecord) => {
        setBusyId(record.id);
        try {
            const result = await undoTextMerge(characterId, record.id);
            onNotice(result.busy ? MEMORY_BUSY_MESSAGE : result.success ? "已分開成兩條" : "沒有成功，請再試一次");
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
                    <Combine size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">合併紀錄</span>
                    <span className="menu-desc">
                        {records.length ? `沒設向量時，幾乎一樣的記憶併成一條；有 ${records.length} 筆可以分開` : "沒設向量時，幾乎一樣的記憶會併成一條，可在這裡分開"}
                    </span>
                </div>
                {records.length ? (
                    <div className="menu-right memory-digest-actions">
                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12 mem-touch-btn" onClick={() => setOpen(true)}>查看</button>
                    </div>
                ) : null}
            </div>

            {open ? (
                <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setOpen(false)}>
                    <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setOpen(false)}><X size={18} /></button>
                            <h3 className="modal-title">合併紀錄</h3>
                            <span style={{ width: 44 }} />
                        </div>
                        <div className="modal-body modal-body-tight" data-ui="modal-body">
                            {records.length === 0 ? <p className="mem-sum-sheet-note">沒有合併紀錄</p> : null}
                            {[...records].reverse().map(record => (
                                <div key={record.id} className="mem-merge-card">
                                    <span className="mem-merge-label">{shortDate(record.at)} 併掉的</span>
                                    <p className="mem-merge-text">{record.merged.content}</p>
                                    <span className="mem-merge-label">併進這條</span>
                                    <p className="mem-merge-text">{record.targetBefore.content}</p>
                                    <button
                                        type="button"
                                        className="mem-sum-range mem-merge-split"
                                        disabled={busyId !== null}
                                        onClick={() => void split(record)}
                                    >
                                        <Split size={15} strokeWidth={1.8} />
                                        <span>{busyId === record.id ? "分開中…" : "分開"}</span>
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
