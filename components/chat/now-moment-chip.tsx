"use client";

// 私聊標頭的「此刻」小按鈕：點開看他現在在做什麼。只讀快取，點開才請求，不寫進聊天或記憶。
import { useEffect, useMemo, useState } from "react";
import { Clock } from "lucide-react";
import { canShowNow, getNowMoment, type NowResult } from "@/lib/now-moment";

export function NowMomentChip({ characterId, characterName }: { characterId: string; characterName: string }) {
  const visible = useMemo(() => canShowNow(characterId), [characterId]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<NowResult | null>(null);

  const load = async (force: boolean) => {
    setLoading(true);
    const next = await getNowMoment(characterId, force);
    setResult(next);
    setLoading(false);
  };

  useEffect(() => {
    if (!open) return;
    setResult(null);
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, characterId]);

  if (!visible) return null;

  return (
    <>
      <button type="button" className="page-back-btn chat-now-chip" onClick={() => setOpen(true)} aria-label="他此刻在做什麼" title="他此刻在做什麼">
        <Clock size={20} strokeWidth={1.5} />
      </button>
      {open && (
        <div className="modal-overlay" data-ui="modal" role="dialog" aria-modal="true" aria-label="他此刻在做什麼" onClick={() => setOpen(false)}>
          <div className="modal-dialog chat-now-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">{characterName}此刻在…</h3>
            <p className="chat-now-line">
              {loading && !result ? "看一眼…" : result?.line || "看不清楚，晚點再看看"}
            </p>
            {result?.timeLabel && <p className="chat-now-time">他那邊 {result.timeLabel}</p>}
            <div className="chat-listen-actions">
              <button type="button" className="chat-listen-btn" disabled={loading} onClick={() => void load(true)}>
                {loading ? "看看中…" : "重新看看"}
              </button>
              <button type="button" className="chat-listen-btn" onClick={() => setOpen(false)}>關上</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
