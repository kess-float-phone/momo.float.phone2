"use client";

// 記憶設定・手動操作：拆掉之前用相似度開的舊事件盒（先備份、記憶不刪），可復原上次拆盒。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { PackageX, RotateCcw } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadMemoryEntries } from "@/lib/memory-storage";
import { legacySimilarityBoxIds, loadUnboxRecords } from "@/lib/memory-unbox";
import { MEMORY_BUSY_MESSAGE, restoreLastUnbox, unboxLegacyBoxes } from "@/lib/memory-unbox-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function UnboxRow({
    characterId,
    onNotice,
    onChanged,
    refreshKey,
}: {
    characterId: string;
    onNotice: (message: string) => void;
    onChanged?: () => void;
    /** 記憶有變（例如在記憶列表拆了一盒）時換一個值，重新算 */
    refreshKey?: unknown;
}) {
    const [legacyCount, setLegacyCount] = useState(0);
    const [canRestore, setCanRestore] = useState(false);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<"unbox" | "restore" | null>(null);

    const refresh = useCallback(() => {
        setCanRestore(loadUnboxRecords(characterId).length > 0);
        loadMemoryEntries(characterId)
            .then(entries => setLegacyCount(legacySimilarityBoxIds(entries).length))
            .catch(() => setLegacyCount(0));
    }, [characterId]);

    useEffect(() => { refresh(); }, [refresh, refreshKey]);

    const run = async (kind: "unbox" | "restore") => {
        setConfirm(null);
        setBusy(true);
        try {
            if (kind === "unbox") {
                const result = await unboxLegacyBoxes(characterId);
                onNotice(result.busy ? MEMORY_BUSY_MESSAGE : result.boxes ? `拆了 ${result.boxes} 盒，${result.members} 條記憶回到原本的房間` : "沒有舊盒可拆");
            } else {
                const result = await restoreLastUnbox(characterId);
                onNotice(result.busy ? MEMORY_BUSY_MESSAGE : result.success ? "已復原上次拆盒" : "沒有可以復原的拆盒");
            }
            refresh();
            onChanged?.();
        } catch {
            onNotice("沒有成功，請再試一次");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <div className="menu-item">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                    <PackageX size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">拆舊事件盒</span>
                    <span className="menu-desc">
                        {legacyCount ? `之前照相似度收的盒有 ${legacyCount} 個，可以拆開，記憶不刪` : "沒有照相似度收的舊盒"}
                    </span>
                </div>
                <div className="menu-right memory-digest-actions">
                    {canRestore ? (
                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12 mem-touch-btn" disabled={busy} onClick={() => setConfirm("restore")}>
                            <RotateCcw size={12} className="mr-1" />復原
                        </button>
                    ) : null}
                    {legacyCount ? (
                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12 mem-touch-btn" disabled={busy} onClick={() => setConfirm("unbox")}>
                            <PackageX size={12} className="mr-1" />{busy ? "處理中..." : "拆盒"}
                        </button>
                    ) : null}
                </div>
            </div>

            {confirm === "unbox" ? (
                <ConfirmDialog
                    title="拆掉舊事件盒？"
                    message={`會拆開 ${legacyCount} 個之前照相似度收的盒，盒裡的記憶回到原本的房間，一條都不刪。拆之前會先備份，之後可以復原（只保留最近 20 次）。`}
                    icon={PackageX}
                    confirmLabel="拆盒"
                    onConfirm={() => void run("unbox")}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}
            {confirm === "restore" ? (
                <ConfirmDialog
                    title="復原上次拆盒？"
                    message="把上次拆掉的盒放回去，盒裡的記憶重新收進盒裡。"
                    icon={RotateCcw}
                    confirmLabel="復原"
                    onConfirm={() => void run("restore")}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}
        </>
    );
}
