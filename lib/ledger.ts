// lib/ledger.ts — 記帳：收支紀錄、月預算、月底回顧（只用彙總數字，不送備註）。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { localDateString } from "./future-letters";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { generateCompanionText } from "./companion-line";

export const LEDGER_KEY = "float_ledger_v1";
export const LEDGER_RECAPS_KEY = "float_ledger_recaps_v1";
registerKvMigration(LEDGER_KEY);
registerKvMigration(LEDGER_RECAPS_KEY);

export const LEDGER_ENTRY_CAP = 20000;
export const LEDGER_RECAP_MAX = 150;
export const EXPENSE_CATEGORIES = ["餐飲", "交通", "購物", "娛樂", "生活", "其他"] as const;
export const INCOME_CATEGORY = "收入";

export type LedgerEntry = {
  id: string;
  type: "expense" | "income";
  amount: number;
  category: string;
  note: string;
  /** YYYY-MM-DD（本機日期） */
  date: string;
};

export type LedgerData = { entries: LedgerEntry[]; budget: number };
type RecapMap = Record<string, { text: string; at: string }>;

export function loadLedger(): LedgerData {
  if (typeof window === "undefined") return { entries: [], budget: 0 };
  try {
    const raw = kvGet(LEDGER_KEY);
    const p = raw ? JSON.parse(raw) : null;
    const entries = Array.isArray(p?.entries) ? (p.entries as LedgerEntry[]).filter(e => e && typeof e.amount === "number" && typeof e.date === "string") : [];
    return { entries, budget: typeof p?.budget === "number" && p.budget > 0 ? p.budget : 0 };
  } catch {
    return { entries: [], budget: 0 };
  }
}

export function saveLedger(data: LedgerData): void {
  kvSet(LEDGER_KEY, JSON.stringify({ entries: data.entries.slice(-LEDGER_ENTRY_CAP), budget: data.budget }));
}

export function monthKey(date: Date = new Date()): string {
  return localDateString(date).slice(0, 7);
}

export function shiftMonth(key: string, delta: number): string {
  const [y, m] = key.split("-").map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}

export type MonthSummary = {
  spent: number;
  income: number;
  byCategory: { category: string; amount: number }[];
  list: LedgerEntry[];
};

/** 只掃一次、只看該月；清單新到舊。 */
export function summarizeMonth(entries: readonly LedgerEntry[], key: string): MonthSummary {
  const list = entries.filter(e => e.date.startsWith(key));
  let spent = 0;
  let income = 0;
  const cat = new Map<string, number>();
  for (const e of list) {
    if (e.type === "income") {
      income += e.amount;
    } else {
      spent += e.amount;
      cat.set(e.category, (cat.get(e.category) ?? 0) + e.amount);
    }
  }
  list.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
  const byCategory = [...cat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  return { spent, income, byCategory, list };
}

export function loadLedgerRecaps(): RecapMap {
  try {
    const raw = kvGet(LEDGER_RECAPS_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as RecapMap) : {};
  } catch {
    return {};
  }
}

export function recapCacheKey(month: string, characterId: string): string {
  return `${month}|${characterId}`;
}

/** 月底回顧：命中快取直接回；否則呼叫一次模型並存起來。失敗回 null。 */
export async function getLedgerRecap(month: string, characterId: string, summary: MonthSummary, budget: number): Promise<{ text: string; cached: boolean } | null> {
  const recaps = loadLedgerRecaps();
  const hit = recaps[recapCacheKey(month, characterId)];
  if (hit?.text) return { text: hit.text, cached: true };
  const cats = summary.byCategory.map(c => `${c.category} ${c.amount}`).join("、") || "沒有支出";
  const facts = `${month} 本月支出 ${summary.spent}，收入 ${summary.income}，預算 ${budget > 0 ? budget : "未設定"}。各分類：${cats}。`;
  const text = await generateCompanionText(
    characterId,
    userName => `${userName}在記帳，這是他這個月的收支彙總：${facts}請你用角色的口吻對這個月的花費做簡短的回顧與提醒，不要編造沒給的細節。`,
    "請說月底回顧。",
    LEDGER_RECAP_MAX,
    400,
  );
  if (!text) return null;
  recaps[recapCacheKey(month, characterId)] = { text, at: new Date().toISOString() };
  kvSet(LEDGER_RECAPS_KEY, JSON.stringify(recaps));
  try {
    const chat = createOrGetSession(characterId);
    pushChatMessage({ sessionId: chat.id, role: "system", content: `一起回顧了 ${month} 的帳` });
  } catch (err) {
    console.warn("[ledger] chat note failed", err);
  }
  return { text, cached: false };
}
