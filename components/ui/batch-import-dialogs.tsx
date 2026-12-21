"use client";

import { useCallback, useState } from "react";
import { ProgressBar } from "./feedback";
import {
  BATCH_OUTCOME_LABEL,
  summarizeBatch,
  type BatchOutcome,
  type BatchResultRow,
  type ConflictAnswer,
  type ConflictAsker,
  type ConflictChoice,
  type ConflictRequest,
} from "@/lib/batch-import";

type PendingConflict = {
  req: ConflictRequest;
  resolve: (a: ConflictAnswer) => void;
};

/** 批次匯入的進度、同名詢問與結果清單，世界書與角色卡共用。 */
export function useBatchImportUi(noun: string) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [conflict, setConflict] = useState<PendingConflict | null>(null);
  const [applyAll, setApplyAll] = useState(true);
  const [results, setResults] = useState<BatchResultRow[] | null>(null);

  const askConflict: ConflictAsker = useCallback(
    (req) => new Promise<ConflictAnswer>((resolve) => setConflict({ req, resolve })),
    [],
  );

  const answer = (choice: ConflictChoice) => {
    if (!conflict) return;
    conflict.resolve({ choice, applyAll });
    setConflict(null);
  };

  const dialogs = (
    <>
      {progress && (
        <div className="modal-overlay" data-ui="modal">
          <div className="modal-dialog" data-ui="modal-dialog">
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">匯入中 {progress.done}/{progress.total}</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ width: "100%" }}>
              <ProgressBar value={progress.done} max={Math.max(1, progress.total)} />
            </div>
          </div>
        </div>
      )}
      {conflict && (
        <div className="modal-overlay" data-ui="modal">
          <div className="modal-dialog" data-ui="modal-dialog">
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">已有同名{noun}</h3>
            </div>
            <div className="modal-body" data-ui="modal-body">
              <p style={{ wordBreak: "break-all" }}>「{conflict.req.itemName}」（{conflict.req.fileName}）</p>
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, justifyContent: "center" }}>
                <input
                  type="checkbox"
                  checked={applyAll}
                  onChange={(e) => setApplyAll(e.target.checked)}
                />
                <span>套用到全部</span>
              </label>
            </div>
            <div className="modal-footer" data-ui="modal-footer">
              <button className="ui-btn ui-btn-ghost" onClick={() => answer("skip")}>略過</button>
              <button className="ui-btn ui-btn-outline" onClick={() => answer("copy")}>另存一份</button>
              <button className="ui-btn ui-btn-danger" onClick={() => answer("overwrite")}>覆蓋</button>
            </div>
          </div>
        </div>
      )}
      {results && (
        <div className="modal-overlay" data-ui="modal" onClick={() => setResults(null)}>
          <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">匯入結果</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p style={{ marginBottom: 8 }}>{summarizeBatch(results)}</p>
              <ul style={{ maxHeight: "40vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                {results.map((r, i) => (
                  <li key={i} style={{ wordBreak: "break-all", fontSize: 13 }}>
                    <strong data-outcome={r.outcome satisfies BatchOutcome}>{BATCH_OUTCOME_LABEL[r.outcome]}</strong>
                    {"　"}{r.file}
                    {r.name && r.name !== r.file ? `（${r.name}）` : ""}
                    {r.reason ? `：${r.reason}` : ""}
                  </li>
                ))}
              </ul>
            </div>
            <div className="modal-footer" data-ui="modal-footer">
              <button className="ui-btn ui-btn-primary" onClick={() => setResults(null)}>知道了</button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  const begin = useCallback(() => setApplyAll(true), []);

  return { begin, setProgress, setResults, askConflict, dialogs };
}
