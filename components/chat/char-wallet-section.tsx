"use client";

import { SettingRow } from "@/components/ui/setting-row";
// 聊天資訊 →「他的每一天」→ 他的錢包：開關（預設關）、他現在大約有多少錢、最近的收支。
// 收支跟著行程走（做完的行程估一次），他收下或給妳的紅包、轉帳、代付也會記。
import { MONEY_HINT, MONEY_MAX, MONEY_TOO_BIG, readNumber } from "@/lib/number-draft";
import { useEffect, useState, type CSSProperties } from "react";
import { WalletCards } from "lucide-react";
import { Input, Toggle } from "@/components/ui/form";
import {
  CHAR_WALLET_EVENT,
  formatCharMoney,
  loadCharWallet,
  setCharWalletBalance,
  setCharWalletEnabled,
  type CharWallet,
} from "@/lib/char-wallet";

function fmtWhen(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function CharWalletSection({ characterId, accent }: { characterId: string; accent: string }) {
  const [w, setW] = useState<CharWallet>(() => loadCharWallet(characterId));
  // 正在打的字和說明，記著是哪一位的；沒在打就顯示存著的，他剛好進帳也不會蓋掉打到一半的
  const [editing, setEditing] = useState<{ id: string; text: string; problem?: string } | null>(null);
  const typing = editing?.id === characterId ? editing : null;
  const draft = typing?.text ?? (w.balance == null ? "" : String(w.balance));
  const problem = typing?.problem ?? "";

  useEffect(() => {
    const refresh = () => setW(loadCharWallet(characterId));
    refresh();
    window.addEventListener(CHAR_WALLET_EVENT, refresh);
    return () => window.removeEventListener(CHAR_WALLET_EVENT, refresh);
  }, [characterId]);

  const saveBalance = () => {
    if (!typing) return;
    const n = readNumber(draft);
    const problem = n !== null && Math.abs(n) > MONEY_MAX ? MONEY_TOO_BIG : draft.trim() && n === null ? MONEY_HINT : "";
    if (problem) { setEditing({ ...typing, problem }); return; }
    if (n !== null) setCharWalletBalance(characterId, n);
    // 存好、或清空不改：欄位回到真的存著的數字
    setW(loadCharWallet(characterId));
    setEditing(null);
  };

  const desc = problem ? problem : !w.enabled
    ? "他自己的錢：收支跟著行程走，紅包和轉帳也會記；每天會多呼叫幾次 AI（用輔助 API）"
    : w.balance == null
      ? "先填他現在大約有多少錢，才會開始記"
      : `現在大約 ${formatCharMoney(w.balance)} 元`;

  return (
    <div className="menu-group-part char-wallet">
      <SettingRow icon={<span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
          <WalletCards size={22} strokeWidth={1.75} />
        </span>} label="他的錢包" desc={desc} checked={w.enabled} onChange={next => setCharWalletEnabled(characterId, next)} />
      {w.enabled && (
        <div className="char-goals-body">
          <div className="char-goals-row">
            <span className="char-wallet-label">現在有</span>
            <Input
              inputMode="decimal"
              value={draft}
              placeholder="例如 30000"
              aria-label="他現在大約有多少錢"
              onChange={e => setEditing({ id: characterId, text: e.target.value })}
              onBlur={saveBalance}
              onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur(); }}
            />
            <span className="char-wallet-label">元</span>
          </div>
          {w.entries.length > 0 && (
            <div className="char-goals-term">
              <div className="char-goals-term-title">最近的收支</div>
              {w.entries.slice(0, 15).map(e => (
                <div key={e.id} className="char-goals-row char-wallet-entry">
                  <span className="char-goals-achieved-text">{e.title}</span>
                  <span className="ts-12 opacity-55">{fmtWhen(e.at)}</span>
                  <span className={`char-wallet-amount${e.amount > 0 ? " is-in" : ""}`}>{e.amount > 0 ? "+" : ""}{formatCharMoney(e.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
