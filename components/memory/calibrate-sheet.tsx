"use client";

// 記憶庫：對話校準。用一句話說哪裡記錯了，用記憶總結 API 改寫這一條，看過原本和改寫後的再存。
import { useState } from "react";
import { X } from "lucide-react";
import type { MemoryEntry } from "@/lib/memory-types";
import { simpleLLMCall } from "@/lib/api-helpers";
import { resolveAuxiliaryApiConfig } from "@/lib/settings-storage";
import { patchMemoryEntry } from "@/lib/memory-storage";
import { CALIBRATION_NOTE_MAX_CHARS, applyCalibration, buildCalibrationPrompt, parseCalibrationResult } from "@/lib/memory-calibration";

type Props = {
    entry: MemoryEntry;
    characterName: string;
    dateLabel: string;
    /** 新內容的向量（沒設向量 API 時回傳 undefined） */
    buildEmbedding: (content: string) => Promise<number[] | undefined>;
    onClose: () => void;
    onSaved: (before: MemoryEntry, after: MemoryEntry) => void;
    onNotice: (message: string) => void;
};

export function CalibrateSheet({ entry, characterName, dateLabel, buildEmbedding, onClose, onSaved, onNotice }: Props) {
    const [note, setNote] = useState("");
    const [proposal, setProposal] = useState<string | null>(null);
    const [busy, setBusy] = useState<"rewrite" | "save" | null>(null);

    const rewrite = async () => {
        const text = note.trim();
        if (!text || busy) return;
        // 跟整理記憶同一個設定：輔助 API 的「記憶總結」
        const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
        if (!apiConfig) {
            onNotice("還沒設定記憶總結 API");
            return;
        }
        setBusy("rewrite");
        try {
            const result = await simpleLLMCall(
                apiConfig,
                [{ role: "user", content: buildCalibrationPrompt({ characterName, content: entry.content, dateLabel, note: text }) }],
                { temperature: 0.3, label: `記憶校準·${characterName}` },
            );
            const next = result.wasTruncated ? null : parseCalibrationResult(result.content);
            if (!next) {
                onNotice(result.error ? `沒有改寫成功：${result.error}` : "沒有改寫成功，請再試一次");
                return;
            }
            setProposal(next);
        } catch (error) {
            onNotice(`沒有改寫成功：${String(error)}`);
        } finally {
            setBusy(null);
        }
    };

    const save = async () => {
        if (!proposal || busy) return;
        setBusy("save");
        try {
            const embedding = await buildEmbedding(proposal);
            const now = new Date().toISOString();
            // 套在最新那份上：打開這個視窗後，背景可能剛把它收進事件盒或搬了房間
            let before: MemoryEntry = entry;
            let changed = false;
            const after = await patchMemoryEntry(entry.id, current => {
                changed = current.content !== entry.content;
                before = current;
                return changed ? null : applyCalibration(current, proposal, note.trim(), now, embedding);
            });
            if (!after) throw new Error(changed ? "這條剛被改過，請關掉重開再校準" : "這條已經不在了");
            onSaved(before, after);
        } catch (error) {
            onNotice(`沒有存起來：${String(error)}`);
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => busy ? undefined : onClose()}>
            <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header">
                    <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" disabled={busy !== null} onClick={onClose}><X size={18} /></button>
                    <h3 className="modal-title">校準這條記憶</h3>
                    <span style={{ width: 44 }} />
                </div>
                <div className="modal-body mem-cal-body" data-ui="modal-body">
                    <span className="mem-merge-label">{proposal ? "原本" : `原本${dateLabel ? `・${dateLabel}` : ""}`}</span>
                    <p className="mem-merge-text">{entry.content}</p>
                    {proposal ? (
                        <>
                            <span className="mem-merge-label">改成</span>
                            <p className="mem-merge-text mem-cal-new">{proposal}</p>
                            <div className="mem-sum-actions">
                                <button type="button" className="mem-sum-range" disabled={busy !== null} onClick={() => setProposal(null)}>重寫</button>
                                <button type="button" className="mem-sum-run" disabled={busy !== null} onClick={() => void save()}>
                                    {busy === "save" ? "儲存中…" : "存起來"}
                                </button>
                            </div>
                        </>
                    ) : (
                        <>
                            <textarea
                                className="ui-textarea mem-cal-input"
                                value={note}
                                maxLength={CALIBRATION_NOTE_MAX_CHARS}
                                placeholder="這條記錯了，其實是…"
                                disabled={busy !== null}
                                onChange={event => setNote(event.target.value)}
                            />
                            <div className="mem-sum-actions">
                                <button type="button" className="mem-sum-run" disabled={busy !== null || !note.trim()} onClick={() => void rewrite()}>
                                    {busy === "rewrite" ? "改寫中…" : "改寫"}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
