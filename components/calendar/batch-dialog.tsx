"use client";

// 一起排多個角色：勾選、先寫出會呼叫幾次、看得到每個人的進度，沒成功的可以只重排那幾位。
import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import { Avatar } from "../ui/primitives";
import { CalendarDialog } from "./calendar-dialog";
import { generateScheduleBatches, listBatchCandidates, planScheduleBatches, type BatchProgress, type BatchStatus } from "@/lib/calendar-batch";
import { ErrorText } from "@/components/ui/error-text";
import { NO_API_MESSAGE, settingsPageForMessage } from "@/lib/provider-error-text";
import { loadCharacters } from "@/lib/character-storage";

const STATUS_TEXT: Record<BatchStatus, string> = { waiting: "排隊中", running: "排程中…", done: "排好了", partial: "有幾天沒排完", failed: "沒排成" };

export function CalendarBatchDialog({ weekStart, isCurrentWeek, onClose, onSaved, onNotice }: {
  weekStart: string;
  isCurrentWeek: boolean;
  onClose: () => void;
  /** 每排好一批就通知，畫面跟著更新 */
  onSaved: () => void;
  onNotice?: (text: string) => void;
}) {
  const candidates = useMemo(() => listBatchCandidates(), []);
  const [picked, setPicked] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const calls = useMemo(() => planScheduleBatches(picked, weekStart).length, [picked, weekStart]);
  const all = picked.length === candidates.length && candidates.length > 0;
  const unfinished = progress && !running ? Object.keys(progress).filter(id => progress[id].status === "failed" || progress[id].status === "partial") : [];

  const toggle = (id: string) => setPicked(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  const run = async (ids: string[]) => {
    if (running || ids.length === 0) return;
    setRunning(true);
    try {
      const result = await generateScheduleBatches(ids, weekStart, next => {
        setProgress(prev => ({ ...prev, ...next }));
        onSaved();
      });
      const states = Object.values(result.progress);
      const ok = states.filter(state => state.status === "done").length;
      onNotice?.(ok === states.length ? `${ok} 位的日程都排好了，用了 ${result.calls} 次呼叫` : `排好 ${ok} 位，${states.length - ok} 位沒排完`);
    } finally {
      setRunning(false);
    }
  };

  // 要去設定才能解決的原因：整個視窗說一次，旁邊接按鈕
  const settingsNote = running ? undefined : unfinished.map(id => progress?.[id]?.note ?? "").find(note => settingsPageForMessage(note));

  return (
    <CalendarDialog label="一起排多個角色" className="calendar-edit-modal calendar-batch-modal" onClose={onClose}>
      <div className="calendar-theme-modal-head">
        <strong>一起排多個角色</strong>
        <button type="button" onClick={onClose} className="calendar-icon-btn" aria-label="關閉"><X size={16} /></button>
      </div>
      {candidates.length === 0 ? (
        <p className="calendar-confirm-desc"><ErrorText text={loadCharacters().length === 0 ? "還沒有角色，先到「角色」建一個" : NO_API_MESSAGE} /></p>
      ) : (
        <>
          <div className="calendar-batch-list hide-scrollbar">
            {!progress && (
              <button type="button" className="calendar-batch-row" aria-pressed={all} onClick={() => setPicked(all ? [] : candidates.map(character => character.id))}>
                <span className="calendar-batch-name">全選</span>
                <i className="calendar-batch-check" data-on={all ? "true" : undefined} aria-hidden="true">{all ? <Check size={14} /> : null}</i>
              </button>
            )}
            {candidates.filter(character => !progress || progress[character.id]).map(character => {
              const state = progress?.[character.id];
              const on = picked.includes(character.id);
              return (
                <button key={character.id} type="button" className="calendar-batch-row" aria-pressed={on} disabled={Boolean(progress)} onClick={() => toggle(character.id)}>
                  <Avatar src={character.avatar || undefined} name={character.name} size="md" />
                  <span className="calendar-batch-name">
                    {character.name}
                    {state?.note && state.note !== settingsNote ? <small>{state.note}</small> : null}
                  </span>
                  {state
                    ? <span className="calendar-batch-state" data-status={state.status}>{STATUS_TEXT[state.status]}</span>
                    : <i className="calendar-batch-check" data-on={on ? "true" : undefined} aria-hidden="true">{on ? <Check size={14} /> : null}</i>}
                </button>
              );
            })}
          </div>
          <p className="calendar-confirm-desc">
            {progress
              ? running ? "可以先關掉這個視窗去做別的；排好一批就存一批。" : unfinished.length > 0 ? settingsNote ? <ErrorText text={settingsNote} /> : "沒排完的可以只重排那幾位。" : "都排好了。"
              : picked.length === 0
                ? `${isCurrentWeek ? "今天到週日" : "這一週"}每天都排細。手動新增的、約好的、已經過完的都不動。`
                : <>這次會呼叫 <strong>{calls} 次</strong>（{picked.length} 位）；有人漏掉或寫到一半斷掉時，每批最多再補 1 次。一起排不會帶私聊和記憶，免得寫進別人的日程；聊天裡剛約好、還沒寫進日曆的事請用單獨排。</>}
          </p>
          <div className="calendar-confirm-footer">
            <button type="button" className="calendar-block-btn" data-variant="ghost" onClick={onClose}>{progress ? "關閉" : "取消"}</button>
            {progress ? (
              unfinished.length > 0 ? <button type="button" className="calendar-block-btn" data-variant="primary" onClick={() => void run(unfinished)}>重排沒成功的</button> : null
            ) : (
              <button type="button" className="calendar-block-btn" data-variant="primary" disabled={calls === 0} onClick={() => void run(picked)}>開始排</button>
            )}
          </div>
        </>
      )}
    </CalendarDialog>
  );
}
