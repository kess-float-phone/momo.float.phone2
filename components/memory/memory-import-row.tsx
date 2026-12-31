"use client";

// 記憶設定・手動操作：搬家（貼上別處的記憶文字，整理成這個角色的記憶；只新增，可整批移除）。
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { PackageOpen, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadMemoryEntries } from "@/lib/memory-storage";
import { IMPORT_MAX_CHARS, chunkImportText, cleanImportText, listImportBatches, type ImportBatch, type ImportProgress } from "@/lib/memory-import";
import { removeMemoryImport, resolveImportApiConfig, startMemoryImport } from "@/lib/memory-import-runner";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

function formatDay(iso: string): string {
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}` : "";
}

export function MemoryImportRow({
    characterId,
    characterName,
    onNotice,
    onChanged,
}: {
    characterId: string;
    characterName: string;
    onNotice: (message: string) => void;
    onChanged?: () => void;
}) {
    const [open, setOpen] = useState(false);
    // 草稿分角色放：同一個畫面換人時，不把上一位的原文帶過去
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const text = drafts[characterId] ?? "";
    const setText = (next: string) => setDrafts(prev => ({ ...prev, [characterId]: next }));
    const [confirming, setConfirming] = useState(false);
    const [progress, setProgress] = useState<ImportProgress | null>(null);
    const [running, setRunning] = useState(false);
    const [batches, setBatches] = useState<ImportBatch[]>([]);
    const [removing, setRemoving] = useState<ImportBatch | null>(null);

    const refreshBatches = useCallback(() => {
        loadMemoryEntries(characterId).then(entries => setBatches(listImportBatches(entries))).catch(() => setBatches([]));
    }, [characterId]);

    useEffect(() => { if (open) refreshBatches(); }, [open, refreshBatches]);

    const cleaned = useMemo(() => cleanImportText(text), [text]);
    const parts = useMemo(() => (cleaned ? chunkImportText(cleaned).length : 0), [cleaned]);

    const run = async () => {
        setConfirming(false);
        setRunning(true);
        setProgress({ done: 0, total: parts, added: 0 });
        try {
            const result = await startMemoryImport(characterId, characterName, text, setProgress);
            if (!result.success) onNotice(`搬家失敗：${result.error ?? "請稍後再試"}`);
            else if (result.failedParts > 0) onNotice(`新增 ${result.added} 條，${result.failedParts} 批沒整理成功，留在框裡可以再試`);
            else onNotice(`搬好了，新增 ${result.added} 條記憶`);
            // 有幾批沒成功：只留那幾批，再按一次就能補
            if (result.success) setText(result.failedParts > 0 ? result.failedText ?? text : "");
            refreshBatches();
            onChanged?.();
        } catch (error) {
            onNotice(`搬家失敗：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setRunning(false);
            setProgress(null);
        }
    };

    const remove = async (batch: ImportBatch) => {
        setRemoving(null);
        try {
            const { removed, kept } = await removeMemoryImport(characterId, batch.importId);
            onNotice(kept ? `已移除 ${removed} 條，保留 ${kept} 條` : `已移除 ${removed} 條`);
            refreshBatches();
            onChanged?.();
        } catch {
            onNotice("移除失敗，請再試一次");
        }
    };

    const apiReady = Boolean(resolveImportApiConfig(characterId));

    return (
        <>
            <div className="menu-item">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                    <PackageOpen size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">搬家</span>
                    <span className="menu-desc">
                        {running && progress ? `整理中 ${progress.done}/${progress.total}・已新增 ${progress.added} 條` : "把別處的記憶貼進來，整理成新的記憶"}
                    </span>
                </div>
                <div className="menu-right">
                    <button className="ui-btn ui-btn-outline py-1 px-3 ts-12 mem-touch-btn" onClick={() => setOpen(true)}>
                        <PackageOpen size={12} className="mr-1" />
                        {running ? "處理中..." : "貼上"}
                    </button>
                </div>
            </div>

            {open ? (
                <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setOpen(false)}>
                    <div className="modal-sheet mem-import-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setOpen(false)}><X size={18} /></button>
                            <h3 className="modal-title">搬家</h3>
                            <span style={{ width: 28 }} />
                        </div>
                        <div className="modal-body modal-body-tight" data-ui="modal-body">
                            <textarea
                                className="ui-textarea w-full mem-import-text ts-14 leading-relaxed"
                                value={text}
                                maxLength={IMPORT_MAX_CHARS}
                                disabled={running}
                                placeholder="貼上要搬進來的記憶文字"
                                onChange={event => setText(event.target.value)}
                            />
                            <div className="mem-import-meta ts-12 text-secondary">
                                <span>{text.length.toLocaleString()} / {IMPORT_MAX_CHARS.toLocaleString()} 字{parts > 1 ? `・分 ${parts} 批` : ""}</span>
                                {running && progress ? <span>整理中 {progress.done}/{progress.total}・已新增 {progress.added} 條</span> : null}
                            </div>
                            {running && progress ? (
                                <div className="mem-import-bar" aria-hidden="true">
                                    <span style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
                                </div>
                            ) : null}
                            {!apiReady ? <p className="ts-12 text-secondary">還沒有可用的 API，請先在設定裡綁定。</p> : null}
                            <button
                                className="ui-btn ui-btn-primary w-full mem-import-start"
                                disabled={running || !cleaned || !apiReady}
                                onClick={() => setConfirming(true)}
                            >
                                {running ? "整理中..." : "開始整理"}
                            </button>

                            {batches.length > 0 ? (
                                <>
                                    <p className="menu-group-desc mx-2 mt-4">之前搬來的</p>
                                    <div className="menu-group">
                                        {batches.map(batch => (
                                            <div key={batch.importId} className="menu-item">
                                                <div className="menu-label-group">
                                                    <span className="menu-label">{formatDay(batch.at)}</span>
                                                    <span className="menu-desc">{batch.count} 條{batch.kept ? `・${batch.kept} 條已印證會保留` : ""}</span>
                                                </div>
                                                <div className="menu-right">
                                                    <button
                                                        className="ui-btn ui-btn-soft-danger py-1 px-3 ts-12 mem-touch-btn"
                                                        disabled={running || batch.count === 0}
                                                        onClick={() => setRemoving(batch)}
                                                    >
                                                        <Trash2 size={12} className="mr-1" />移除
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}

            {confirming ? (
                <ConfirmDialog
                    title="開始搬家？"
                    message={`會分 ${parts} 批整理，只新增記憶，不會改動現有的記憶。之後可以在這裡整批移除。`}
                    icon={PackageOpen}
                    confirmLabel="開始"
                    onConfirm={() => void run()}
                    onCancel={() => setConfirming(false)}
                />
            ) : null}

            {removing ? (
                <ConfirmDialog
                    title="移除這次搬來的記憶？"
                    message={`會刪掉 ${formatDay(removing.at)} 搬來的 ${removing.count} 條記憶${removing.kept ? `；其中 ${removing.kept} 條後來在聊天裡印證過，會保留` : ""}，其他記憶不受影響。`}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="移除"
                    onConfirm={() => void remove(removing)}
                    onCancel={() => setRemoving(null)}
                />
            ) : null}
        </>
    );
}
