"use client";

import { rewritePicks, REWRITE_REASON_MAX, togglePick } from "@/lib/rewrite-note";

/** 重試的確認視窗裡那一格「哪裡不對」：可以不填。聊天、線下、劇情和各 App 共用 */
export function RewriteReason({ value, onChange, persona, lengths = true }: { value: string; onChange: (reason: string) => void; /** 被重試的角色的角色卡：看怎麼稱呼 */ persona?: string; /** 房間沒有長短可說：不放太長、太短 */ lengths?: boolean }) {
  const picked = value.split(/[、，,]/).map(part => part.trim());
  return (
    <div className="rewrite-reason">
      <label className="rewrite-reason-label" htmlFor="rewrite-reason">哪裡不對（可以不填）</label>
      <textarea
        id="rewrite-reason"
        className="ui-input rewrite-reason-input"
        rows={2}
        maxLength={REWRITE_REASON_MAX}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="寫了他會照著改"
      />
      <div className="rewrite-reason-picks">
        {rewritePicks(persona).slice(lengths ? 0 : 2).map(pick => (
          <button key={pick} type="button" className="ui-chip" aria-pressed={picked.includes(pick)} data-selected={picked.includes(pick) ? "" : undefined} onClick={() => onChange(togglePick(value, pick))}>{pick}</button>
        ))}
      </div>
    </div>
  );
}
