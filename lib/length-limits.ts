// lib/length-limits.ts
// 各 App 正文的最低／最高字數（設定 › 生成字數）。沒填就什麼都不加，提示詞跟原本一字不差。
// 劇情 App 的字數照舊在劇情自己的設定裡（每個角色分開）。

import { kvGet, kvSet } from "./kv-db";

export type LengthApp = "offline" | "strategy" | "dream" | "blackmarket" | "diary" | "letters" | "cocreate" | "vn" | "interview";
export type LengthLimit = { minChars?: number; maxChars?: number };

export const LENGTH_MIN = 50;
export const LENGTH_MAX = 10000;
const KEY = "float_length_limits_v1";

/** 畫面用：名字、算的是哪一段字、原本的字數（沒填時就是這樣） */
export const LENGTH_APPS: { id: LengthApp; label: string; scope: string; min?: string; max?: string }[] = [
  { id: "offline", label: "聊天線下", scope: "每一輪", min: "1000" },
  { id: "strategy", label: "攻略本", scope: "每段劇情", min: "500", max: "800" },
  { id: "dream", label: "夢境", scope: "每一段夢", min: "1000", max: "1000" },
  { id: "blackmarket", label: "黑市", scope: "每輪小劇場", min: "600" },
  { id: "diary", label: "日記", scope: "每一篇" },
  { id: "letters", label: "時光信", scope: "每一封信", min: "100", max: "500" },
  { id: "cocreate", label: "共創", scope: "每輪正文" },
  { id: "vn", label: "漫卷", scope: "每一輪" },
  { id: "interview", label: "在場", scope: "整篇專欄", min: "270", max: "900" },
];

export function loadLengthLimits(): Partial<Record<LengthApp, LengthLimit>> {
  try {
    const parsed: unknown = JSON.parse(kvGet(KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Partial<Record<LengthApp, LengthLimit>> : {};
  } catch {
    return {};
  }
}

export function saveLengthLimit(app: LengthApp, limit: LengthLimit): void {
  const all = loadLengthLimits();
  const next: LengthLimit = {};
  if (Number.isFinite(limit.minChars)) next.minChars = limit.minChars;
  if (Number.isFinite(limit.maxChars)) next.maxChars = limit.maxChars;
  if (Object.keys(next).length) all[app] = next; else delete all[app];
  kvSet(KEY, JSON.stringify(all));
}

const clamp = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) ? Math.max(LENGTH_MIN, Math.min(LENGTH_MAX, Math.trunc(value))) : undefined;

/** 真的會用到的字數：收斂到 50～10000，最高不會低於最低（跟劇情 App 同一套）。沒填回 null。 */
export function effectiveLengthLimit(app: LengthApp): LengthLimit | null {
  const saved = loadLengthLimits()[app];
  const minChars = clamp(saved?.minChars);
  const max = clamp(saved?.maxChars);
  if (minChars === undefined && max === undefined) return null;
  return { minChars, maxChars: max !== undefined && minChars !== undefined ? Math.max(minChars, max) : max };
}

/** 「800～1500 字」「至少 800 字」「最多 1500 字」；沒填回空字串 */
export function lengthLimitText(app: LengthApp): string {
  const limit = effectiveLengthLimit(app);
  if (!limit) return "";
  if (limit.minChars !== undefined && limit.maxChars !== undefined) return limit.minChars === limit.maxChars ? `${limit.minChars} 字左右` : `${limit.minChars}～${limit.maxChars} 字`;
  return limit.minChars !== undefined ? `至少 ${limit.minChars} 字` : `最多 ${limit.maxChars} 字`;
}

/** 加在提示詞後面的一行；沒填回空字串。what：算的是哪一段（例：「這一輪的正文」） */
export function lengthLimitRule(app: LengthApp, what: string): string {
  const text = lengthLimitText(app);
  return text ? `- 篇幅：${what}寫${text}。前面別處寫的字數都改以這條為準；禁止為了湊字數重複內容。` : "";
}

/** 回覆上限跟著填的字數放寬，免得寫到一半被切；沒填就是原本的數字 */
export function lengthTokenCap(app: LengthApp, base: number): number {
  const limit = effectiveLengthLimit(app);
  const chars = limit?.maxChars ?? limit?.minChars ?? 0;
  return Math.max(base, chars ? Math.ceil(chars * 2) + 800 : 0);
}
