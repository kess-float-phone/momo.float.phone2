"use client";

// 記憶設定・手動操作：重新評分舊記憶（舊版把「1 瑣碎」當成最重要），只改重要度與房間，可復原上次。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { RotateCcw, Scale } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadMemoryEntriesByType } from "@/lib/memory-storage";
import { loadRescoreRuns, rescoreCandidates } from "@/lib/memory-rescore";
import { rescoreOldMemories, undoLastRescore } from "@/lib/memory-rescore-runner";
import { MEMORY_BUSY_MESSAGE } from "@/lib/memory-unbox-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function RescoreRow({
    characterId,
    characterName,
    onNotice,
    onChanged,
    refreshKey,
}: {
    characterId: string;
    characterName: string;
    onNotice: (message: string) => void;
    onChanged?: () => void;
    refreshKey?: unknown;
}) {
    const [count, setCount] = useState(0);
    const [canUndo, setCanUndo] = useState(false);
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<"run" | "undo" | null>(null);

    const refresh = useCallback(() => {
        const runs = loadRescoreRuns(characterId);
        setCanUndo(runs.length > 0);
        loadMemoryEntriesByType(characterId, "long_term")
            .then(entries => setCount(rescoreCandidates(entries, runs).length))
            .catch(() => setCount(0));
    }, [characterId]);

    useEffect(() => { refresh(); }, [refresh, refreshKey]);

    const run = async (kind: "run" | "undo") => {
        setConfirm(null);
        setBusy(true);
        try {
            if (kind === "run") {
                const result = await rescoreOldMemories(characterId, characterName);
                if (result.status !== "done") onNotice(result.status === "busy" ? MEMORY_BUSY_MESSAGE : "還沒有設定記憶總結 API");
                else onNotice(result.checked
                    ? `已檢查 ${result.checked} 條，調整 ${result.changed} 條${result.failedBatches ? `；${result.failedBatches} 批沒成功，那些維持原樣` : ""}${result.failed ? `；${result.failed} 條沒存進去，可以再評一次` : ""}`
                    : "沒有評分成功，記憶都維持原樣");
            } else {
                const result = await undoLastRescore(characterId);
                onNotice(result.status === "busy" ? MEMORY_BUSY_MESSAGE : result.status === "failed" ? `有 ${result.failed} 條沒存進去，請再按一次復原` : result.status === "done" ? `已復原 ${result.restored} 條` : "沒有可以復原的評分");
            }
            refresh();
            onChanged?.();
        } catch {
            onNotice("沒有成功，記憶都沒改，請再試一次");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <div className="menu-item">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                    <Scale size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">重新評分舊記憶</span>
                    <span className="menu-desc">
                        {busy ? "評分中…" : count ? `有 ${count} 條舊記憶的重要度可能打錯了` : "沒有需要重新評分的舊記憶"}
                    </span>
                </div>
                <div className="menu-right memory-digest-actions">
                    {canUndo ? (
                        <button className="ui-btn ui-btn-small ui-btn-outline mem-touch-btn" disabled={busy} onClick={() => setConfirm("undo")}>
                            <RotateCcw size={12} className="mr-1" />復原
                        </button>
                    ) : null}
                    {count ? (
                        <button className="ui-btn ui-btn-small ui-btn-outline mem-touch-btn mem-rescore-btn" disabled={busy} onClick={() => setConfirm("run")}>
                            <Scale size={12} className="mr-1" />{busy ? "處理中..." : "評分"}
                        </button>
                    ) : null}
                </div>
            </div>

            {confirm === "run" ? (
                <ConfirmDialog
                    title="重新評分舊記憶？"
                    message={`會檢查 ${count} 條舊記憶，用記憶總結 API 重新打重要度，不夠重要的搬回近況。內容不會改，改之前先備份，可以復原。`}
                    icon={Scale}
                    confirmLabel="開始"
                    onConfirm={() => void run("run")}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}
            {confirm === "undo" ? (
                <ConfirmDialog
                    title="復原上次重新評分？"
                    message="把上次調整過的記憶放回原本的重要度與房間（只保留最近 3 次）。"
                    icon={RotateCcw}
                    confirmLabel="復原"
                    onConfirm={() => void run("undo")}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}
        </>
    );
}
