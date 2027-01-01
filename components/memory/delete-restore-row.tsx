"use client";

// 記憶設定・手動操作：復原最近一次多選刪除（刪之前自動備份的那份）。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { RotateCcw } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { deleteMemoryEntry, saveMemoryEntry } from "@/lib/memory-storage";
import { lastDeleteRecord, restoreDeleted, type DeleteRecord } from "@/lib/memory-delete-backup";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function DeleteRestoreRow({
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
    const [record, setRecord] = useState<DeleteRecord | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState(false);

    const refresh = useCallback(() => setRecord(lastDeleteRecord(characterId) ?? null), [characterId]);
    useEffect(() => { refresh(); }, [refresh, refreshKey]);

    const run = async () => {
        setConfirm(false);
        if (!record) return;
        setBusy(true);
        try {
            const result = await restoreDeleted(characterId, { remove: deleteMemoryEntry, save: saveMemoryEntry }, record.id);
            onNotice(result.restored ? `已復原 ${result.restored} 條` : "沒有可以復原的刪除");
            refresh();
            if (result.restored) onChanged?.();
        } catch {
            onNotice("沒有成功，請再試一次");
            refresh();
        } finally {
            setBusy(false);
        }
    };

    const when = record ? new Date(record.at) : null;
    return (
        <>
            <div className="menu-item">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                    <RotateCcw size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">復原刪除</span>
                    <span className="menu-desc">
                        {record && when ? `${when.getMonth() + 1}/${when.getDate()} 多選刪了 ${record.entries.length} 條，可以放回去` : "多選刪除前會自動備份，可以在這裡復原"}
                    </span>
                </div>
                {record ? (
                    <div className="menu-right memory-digest-actions">
                        <button className="ui-btn ui-btn-small ui-btn-outline mem-touch-btn" disabled={busy} onClick={() => setConfirm(true)}>
                            <RotateCcw size={12} className="mr-1" />{busy ? "處理中..." : "復原"}
                        </button>
                    </div>
                ) : null}
            </div>
            {confirm && record ? (
                <ConfirmDialog
                    title="復原刪除？"
                    message={`把上次多選刪掉的 ${record.entries.length} 條記憶照原樣放回去。`}
                    icon={RotateCcw}
                    confirmLabel="復原"
                    onConfirm={() => void run()}
                    onCancel={() => setConfirm(false)}
                />
            ) : null}
        </>
    );
}
