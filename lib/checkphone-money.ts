// 查手機的金額：模型會照角色所在地寫 $、NT$、¥ 等，頁面自己算的合計要讀得懂、也要用同一種幣別。
// 角色的幣別看 lib/currency.ts；台幣只顯示 $（NT$ 視為同一種）。

const SYMBOL = /NT\$|HK\$|US\$|A\$|S\$|RM|[$＄¥￥€£₩฿]/i;

/** 金額字串帶的幣別符號；沒寫就回 null */
export function currencyOfLabel(label: string): string | null {
  const hit = SYMBOL.exec(label)?.[0].toUpperCase();
  if (!hit) return null;
  return hit === "￥" ? "¥" : hit === "＄" || hit === "NT$" ? "$" : hit;
}

/** 「- $32」「NT$ -1,200」「+NT$3.2 萬」都讀得懂；讀不出數字回 0 */
export function parseMoneyLabel(label: string): number {
  const match = /\d[\d,]*(?:\.\d+)?/.exec(label);
  if (!match) return 0;
  const unit = /^\s*[萬\u4e07]/.test(label.slice(match.index + match[0].length)) ? 10_000 : 1;
  const value = Number(match[0].replace(/,/g, "")) * unit;
  if (!Number.isFinite(value)) return 0;
  return /[-−－]/.test(label.slice(0, match.index)) ? -value : value;
}

/** 一組金額裡最常見的幣別；都沒寫就用 fallback */
export function mainCurrency(labels: string[], fallback: string): string {
  const count = new Map<string, number>();
  for (const label of labels) {
    const symbol = currencyOfLabel(label);
    if (symbol) count.set(symbol, (count.get(symbol) ?? 0) + 1);
  }
  let best = fallback;
  let top = 0;
  for (const [symbol, n] of count) if (n > top) { best = symbol; top = n; }
  return best;
}

/** 合計：不同幣別不能直接相加，只加跟 currency 同一種（或沒寫幣別）的 */
export function sumMoneyLabels(labels: string[], currency: string): number {
  return labels.reduce((sum, label) => ((currencyOfLabel(label) ?? currency) === currency ? sum + parseMoneyLabel(label) : sum), 0);
}

export function formatMoney(amount: number, currency: string): string {
  const absolute = Math.abs(amount);
  const text = absolute.toLocaleString("zh-TW", { minimumFractionDigits: Number.isInteger(absolute) ? 0 : 2, maximumFractionDigits: 2 });
  return `${amount < 0 ? "-" : ""}${currency}${text}`;
}
