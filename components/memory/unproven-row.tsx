"use client";

// 記憶設定・手動操作：整理時寫到妳的事、卻找不到妳說過的話，沒有存進去的。可以加回去。沒有就不顯示。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { MessageCircleQuestion, Plus, X } from "lucide-react";
import { loadUnproven, type UnprovenMemory } from "@/lib/memory-proof";
import { keepUnproven } from "@/lib/memory-proof-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const day = (iso: string) => { const at = new Date(iso); return Number.isFinite(at.getTime()) ? `${at.getMonth() + 1}/${at.getDate()}` : ""; };

export function UnprovenRow({ characterId, onNotice, onChanged, refreshKey }: { characterId: string; onNotice: (message: string) => void; onChanged?: () => void; refreshKey?: unknown }) {
    const [items, setItems] = useState<UnprovenMemory[]>([]);
    const [open, setOpen] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const refresh = useCallback(() => setItems(loadUnproven(characterId)), [characterId]);
    useEffect(() => { refresh(); }, [refresh, refreshKey]);
    if (items.length === 0 && !open) return null;

    const keep = async (item: UnprovenMemory) => {
        setBusyId(item.id);
        try {
            const saved = await keepUnproven(characterId, item.id);
            onNotice(saved ? "加回去了" : "沒有成功，請再試一次");
            refresh();
            if (saved) onChanged?.();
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
                    <MessageCircleQuestion size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">沒存進去的</span>
                    <span className="menu-desc">{`有 ${items.length} 條寫到你的事，卻找不到你說過的話`}</span>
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
                            <h3 className="modal-title">沒存進去的</h3>
                            <span style={{ width: 28 }} />
                        </div>
                        <div className="modal-body modal-body-tight" data-ui="modal-body">
                            <p className="mem-sum-sheet-note">{items.length ? "如果真的是這樣，可以加回去。只留最近 30 條。" : "都加回去了"}</p>
                            {[...items].reverse().map(item => (
                                <div key={item.id} className="mem-merge-card">
                                    <span className="mem-merge-label">{`${day(item.at)} 整理・${item.reason}`}</span>
                                    <p className="mem-merge-text">{item.entry.content}</p>
                                    <button type="button" className="mem-sum-range mem-merge-split" disabled={busyId !== null} onClick={() => void keep(item)}>
                                        <Plus size={15} strokeWidth={1.8} />
                                        <span>{busyId === item.id ? "加回去…" : "加回去"}</span>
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
