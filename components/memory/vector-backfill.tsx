"use client";

// 「補上向量」：API 設定的向量記憶、記憶設定的向量 API 下面都放這一個。只有設好向量 API 才出現。
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { countMissingVectors, runVectorBackfill, stopVectorBackfill, vectorBackfillState, watchVectorBackfill } from "@/lib/memory-vector-backfill";

export function VectorBackfill() {
    const run = useSyncExternalStore(watchVectorBackfill, vectorBackfillState, vectorBackfillState);
    const [count, setCount] = useState<{ missing: number; total: number } | null>(null);
    const [stopping, setStopping] = useState(false);

    const refresh = useCallback(() => {
        void countMissingVectors().then(setCount).catch(() => setCount(null));
    }, []);
    // 補完、停下來、換了向量 API 都重數一次；補的時候不數
    useEffect(() => {
        if (run.running) return;
        setStopping(false);
        refresh();
        window.addEventListener("settings-bindings-updated", refresh);
        return () => window.removeEventListener("settings-bindings-updated", refresh);
    }, [refresh, run.running]);

    if (run.running) {
        return (
            <div className="mem-api-fill" role="status">
                <span className="menu-desc">{run.total ? `已補 ${run.done}／${run.total} 條` : "準備中…"}</span>
                <button type="button" className="settings-pill" disabled={stopping} onClick={() => { setStopping(true); stopVectorBackfill(); }}>{stopping ? "停止中…" : "停止"}</button>
            </div>
        );
    }
    if (!count?.total) return null;
    if (!count.missing) return <div className="mem-api-fill"><span className="menu-desc">舊記憶都有向量了</span></div>;
    return (
        <div className="mem-api-fill">
            <span className="menu-desc">{run.note ? `${run.note}，還差 ${count.missing} 條。再按一次接著補` : `還有 ${count.missing} 條舊記憶沒有向量`}</span>
            <button type="button" className="settings-pill" onClick={() => void runVectorBackfill()}>補上向量</button>
        </div>
    );
}
