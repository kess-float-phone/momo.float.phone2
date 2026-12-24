// lib/char-wallet.ts — 角色自己的錢包（每個角色各自開，預設關）。
// 收入支出跟著行程走：做完的行程用輔助 API 估一次花了／賺了多少（批次、有節流）；
// 聊天裡他收下妳的紅包、轉帳就進帳，妳收下他的、他替妳代付就扣錢。
// 只記他的錢，跟妳自己的錢包（wallet-storage）分開。跟備份走（聊天設定與待處理狀態）。
import { kvGet, kvSet } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { simpleLLMCall } from "./api-helpers";
import { resolveSummaryFirstApiConfig } from "./summary-api-first";
import { isAiSelfCharacter } from "./real-world/prompt";
import { itemEndsAt, loadTodayItems, scheduleTimeZoneOf } from "./char-routine";
import { canSendRealMoney } from "./real-world/money";
import { resolveUserIdentity } from "./settings-storage";
import { cardPersonaText } from "./user-macro";

export const CHAR_WALLET_KEY = "float_char_wallet_v1";
export const CHAR_WALLET_EVENT = "float-char-wallet-changed";
const ENTRY_MAX = 60;
const SETTLE_GAP_MS = 30 * 60_000;

export type CharWalletEntry = { id: string; at: number; title: string; amount: number; source: "schedule" | "chat" | "manual" };
export type CharWallet = {
  enabled: boolean;
  /** null＝還沒填起始金額，先不記帳 */
  balance: number | null;
  entries: CharWalletEntry[];
  /** 已估過金額的行程 id（只留最近的） */
  settledItemIds: string[];
  lastSettleAt?: number;
};

const EMPTY: CharWallet = { enabled: false, balance: null, entries: [], settledItemIds: [] };

function readAll(): Record<string, CharWallet> {
  try {
    const raw = kvGet(CHAR_WALLET_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, CharWallet>) : {};
  } catch {
    return {};
  }
}

export function loadCharWallet(characterId: string): CharWallet {
  const w = readAll()[characterId];
  if (!w) return EMPTY;
  return {
    enabled: w.enabled === true,
    balance: typeof w.balance === "number" && Number.isFinite(w.balance) ? w.balance : null,
    entries: Array.isArray(w.entries) ? w.entries.filter(e => e && typeof e.amount === "number") : [],
    settledItemIds: Array.isArray(w.settledItemIds) ? w.settledItemIds : [],
    lastSettleAt: typeof w.lastSettleAt === "number" ? w.lastSettleAt : undefined,
  };
}

function writeOne(characterId: string, next: CharWallet): void {
  const all = readAll();
  all[characterId] = next;
  kvSet(CHAR_WALLET_KEY, JSON.stringify(all));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHAR_WALLET_EVENT, { detail: { characterId } }));
}

const round = (n: number) => Math.round(n * 100) / 100;
const newId = () => `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export function isCharWalletActive(characterId: string): boolean {
  const w = loadCharWallet(characterId);
  return w.enabled && w.balance != null;
}

export function setCharWalletEnabled(characterId: string, enabled: boolean): void {
  const cur = loadCharWallet(characterId);
  // 開啟時把今天已經過去的行程記成已處理，不倒算開錢包以前的事
  const settledItemIds = enabled && !cur.enabled
    ? Array.from(new Set([...cur.settledItemIds, ...loadTodayItems(characterId, new Date()).filter(i => itemEndsAt(i, new Date(), scheduleTimeZoneOf(characterId)).getTime() <= Date.now()).map(i => i.id)])).slice(-80)
    : cur.settledItemIds;
  writeOne(characterId, { ...cur, enabled, settledItemIds });
}

/** 妳手動設定他現在有多少錢（記一筆調整）。 */
export function setCharWalletBalance(characterId: string, balance: number): void {
  if (!Number.isFinite(balance)) return;
  const cur = loadCharWallet(characterId);
  const next = round(balance);
  const entries = cur.balance == null || cur.balance === next
    ? cur.entries
    : [{ id: newId(), at: Date.now(), title: "調整金額", amount: round(next - cur.balance), source: "manual" as const }, ...cur.entries].slice(0, ENTRY_MAX);
  writeOne(characterId, { ...cur, balance: next, entries });
}

/** 記一筆（正＝收入，負＝支出）。錢包沒開或沒起始金額就不記。 */
export function recordCharMoney(characterId: string, amount: number, title: string, source: CharWalletEntry["source"] = "chat"): void {
  if (!characterId || !Number.isFinite(amount) || amount === 0) return;
  const cur = loadCharWallet(characterId);
  if (!cur.enabled || cur.balance == null) return;
  const amt = round(amount);
  writeOne(characterId, {
    ...cur,
    balance: round(cur.balance + amt),
    entries: [{ id: newId(), at: Date.now(), title: title.slice(0, 30), amount: amt, source }, ...cur.entries].slice(0, ENTRY_MAX),
  });
}

const fmtMoney = (n: number) => `${n < 0 ? "-" : ""}${Math.abs(n).toLocaleString("zh-TW", { maximumFractionDigits: 2 })}`;
export const formatCharMoney = fmtMoney;

/** 私聊提示詞：餘額與最近幾筆；沒開回空字串。 */
export function buildWalletPromptLine(characterId: string): string {
  const w = loadCharWallet(characterId);
  if (!w.enabled || w.balance == null) return "";
  const recent = w.entries.slice(0, 5).map(e => `${e.title} ${e.amount > 0 ? "+" : ""}${fmtMoney(e.amount)}`).join("、");
  // 隔著世界時「現實世界」段寫了不能轉帳、發紅包，這裡不再提，免得互相打架
  const spend = canSendRealMoney(characterId) ? "花錢、送禮、發紅包或轉帳" : "在你那邊花錢、買東西";
  return `【你的錢包】現在大約有 ${fmtMoney(w.balance)} 元${recent ? `；最近：${recent}` : ""}。${spend}要合你的經濟狀況，餘額不夠就做不到；不必主動報帳。`;
}

/** 日程生成：讓安排合他的手頭狀況。 */
export function buildWalletScheduleLine(characterId: string, ownerName: string): string {
  const w = loadCharWallet(characterId);
  if (!w.enabled || w.balance == null) return "";
  return `${ownerName}現在大約有 ${fmtMoney(w.balance)} 元，安排要合他的手頭狀況（手頭緊就省一點，寬裕可以偶爾享受）。`;
}

/**
 * 把今天已經結束、還沒估過的行程，用輔助 API 一次估出花了／賺了多少，記進錢包。
 * 錢包沒開、沒結束的行程、或 30 分鐘內估過就不做。失敗靜默，下次再試。
 */
const settling = new Set<string>();
export async function settleCharWalletSchedule(characterId: string, now: Date = new Date()): Promise<void> {
  if (!characterId || settling.has(characterId) || isAiSelfCharacter(characterId)) return;
  const w = loadCharWallet(characterId);
  if (!w.enabled || w.balance == null) return;
  if (w.lastSettleAt && now.getTime() - w.lastSettleAt < SETTLE_GAP_MS) return;
  const tz = scheduleTimeZoneOf(characterId);
  const done = loadTodayItems(characterId, now, tz).filter(i => !w.settledItemIds.includes(i.id) && itemEndsAt(i, now, tz).getTime() <= now.getTime());
  if (!done.length) return;
  const character = loadCharacters().find(c => c.id === characterId);
  const apiConfig = resolveSummaryFirstApiConfig(characterId);
  if (!character || !apiConfig) return;
  settling.add(characterId);
  try {
    const persona = cardPersonaText(character, resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方");
    const list = done.slice(0, 12).map((it, idx) => `${idx + 1}. ${it.startTime}-${it.endTime} ${it.title}${it.location ? ` @${it.location}` : ""}${it.detail ? `（${it.detail}）` : ""}`);
    const system = [
      `估算「${character.name}」做下面這些事各花了或賺了多少錢（新台幣，照他所在世界合理的物價；他的世界觀貨幣不同時照比例換算成元）。`,
      "沒花錢的事（睡覺、在家、走路）寫 0；上班、打工、接案等當天沒拿到錢也寫 0，只有真的發薪、收到款項那天才寫正數。",
      `他現在大約有 ${fmtMoney(w.balance)} 元。`,
      "每行一條，格式「編號|金額|一句很短的說明」，支出寫負數，收入寫正數，例如「2|-120|午餐便當」。只輸出這些行。",
      persona ? `【人設】\n${persona}` : "",
    ].filter(Boolean).join("\n");
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: system },
      { role: "user", content: list.join("\n") },
    ], { temperature: 0.4, max_tokens: 400, label: `${character.name}・錢包` });
    const entries: CharWalletEntry[] = [];
    for (const line of (result.content ?? "").split(/\r?\n/)) {
      const m = line.match(/^\s*(\d+)\s*[|｜]\s*([+-]?\d+(?:\.\d+)?)\s*(?:[|｜]\s*(.*))?$/);
      if (!m) continue;
      const it = done[Number(m[1]) - 1];
      const amount = round(Number(m[2]));
      if (!it || !Number.isFinite(amount) || amount === 0) continue;
      // 單筆上限：避免模型亂寫天文數字
      if (Math.abs(amount) > Math.max(50_000, Math.abs(w.balance) * 2)) continue;
      entries.push({ id: newId(), at: itemEndsAt(it, now, tz).getTime(), title: (m[3]?.trim() || it.title).slice(0, 30), amount, source: "schedule" });
    }
    const cur = loadCharWallet(characterId);
    if (!cur.enabled || cur.balance == null) return;
    const delta = entries.reduce((s, e) => s + e.amount, 0);
    writeOne(characterId, {
      ...cur,
      balance: round(cur.balance + delta),
      entries: [...entries.sort((a, b) => b.at - a.at), ...cur.entries].slice(0, ENTRY_MAX),
      settledItemIds: [...cur.settledItemIds, ...done.slice(0, 12).map(i => i.id)].slice(-80),
      lastSettleAt: now.getTime(),
    });
  } catch {
    const cur = loadCharWallet(characterId);
    writeOne(characterId, { ...cur, lastSettleAt: now.getTime() });
  } finally {
    settling.delete(characterId);
  }
}

/** 他處理妳傳的紅包／轉帳／代付請求時記帳：收下＝進帳，替妳代付＝扣錢。 */
export function recordCharMoneyAction(characterId: string, actionType: string, mediaData: { amount?: unknown } | undefined): void {
  const amount = Number(mediaData?.amount ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) return;
  if (actionType === "accept_red_packet") recordCharMoney(characterId, amount, "收下妳的紅包");
  else if (actionType === "accept_transfer") recordCharMoney(characterId, amount, "收下妳的轉帳");
  else if (actionType === "accept_payment_request") recordCharMoney(characterId, -amount, "替妳代付");
}
