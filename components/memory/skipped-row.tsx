"use client";

// 記憶設定・手動操作：試了好幾次都沒整理成功、先略過的小段，可以再整理一次。沒有就不顯示。
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { RotateCcw } from "lucide-react";
import { loadSkipped, type SkippedSpan } from "@/lib/memory-stuck";
import { runSummarizationPipeline } from "@/lib/memory-summarizer";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function SkippedRow({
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
    const [spans, setSpans] = useState<SkippedSpan[]>([]);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(() => setSpans(loadSkipped(characterId)), [characterId]);
    useEffect(() => { refresh(); }, [refresh, refreshKey]);

    const first = spans[0];
    if (!first) return null;
    const from = new Date(first.from);
    const total = spans.reduce((sum, span) => sum + span.count, 0);

    /** 一次整理一小段（一次呼叫） */
    const run = async () => {
        setBusy(true);
        try {
            const result = await runSummarizationPipeline(characterId, characterName, {
                sinceTimestamp: new Date(from.getTime() - 1).toISOString(),
                untilTimestamp: first.to,
                skippedId: first.id,
            });
            onNotice(result.success ? "這段整理好了" : result.error || "這段還是沒整理成功");
            refresh();
            onChanged?.();
        } catch {
            onNotice("這段還是沒整理成功");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="menu-item">
            <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
                <RotateCcw size={22} strokeWidth={1.75} />
            </span>
            <div className="menu-label-group">
                <span className="menu-label">沒整理到的片段</span>
                <span className="menu-desc">{`有 ${spans.length} 小段（共 ${total} 則）試了幾次都沒成功，先略過；最早是 ${from.getMonth() + 1}/${from.getDate()}`}</span>
            </div>
            <div className="menu-right memory-digest-actions">
                <button className="ui-btn ui-btn-outline py-1 px-3 ts-12 mem-touch-btn" disabled={busy} onClick={() => void run()}>
                    {busy ? "整理中…" : "再整理"}
                </button>
            </div>
        </div>
    );
}
