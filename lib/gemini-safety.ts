// lib/gemini-safety.ts — Gemini 官方 safetySettings（HarmBlockThreshold）。只用官方參數，不加任何提示詞。
// 官方文件：https://ai.google.dev/gemini-api/docs/safety-settings
// 只在服務商選 Google（Gemini 原生協議）時送出；OpenAI 相容的中轉不認得這個欄位。

export type GeminiSafetyThreshold = "OFF" | "BLOCK_NONE" | "BLOCK_ONLY_HIGH" | "BLOCK_MEDIUM_AND_ABOVE" | "BLOCK_LOW_AND_ABOVE";

/** 官方可調的四個類別（兒童安全等核心保護一律擋，無法調整） */
export const GEMINI_HARM_CATEGORIES = [
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
] as const;

/** 選單：由寬到嚴；名稱照 Google AI Studio 的說法翻成繁中，後面附官方參數 */
export const GEMINI_SAFETY_OPTIONS: ReadonlyArray<{ value: GeminiSafetyThreshold; label: string }> = [
  { value: "OFF", label: "關閉過濾（OFF）" },
  { value: "BLOCK_NONE", label: "不封鎖（BLOCK_NONE）" },
  { value: "BLOCK_ONLY_HIGH", label: "封鎖少數：只擋高機率（BLOCK_ONLY_HIGH）" },
  { value: "BLOCK_MEDIUM_AND_ABOVE", label: "封鎖部分：擋中、高機率（BLOCK_MEDIUM_AND_ABOVE）" },
  { value: "BLOCK_LOW_AND_ABOVE", label: "封鎖大部分：擋低、中、高機率（BLOCK_LOW_AND_ABOVE）" },
];

export function normalizeGeminiSafetyThreshold(value: unknown): GeminiSafetyThreshold | undefined {
  return GEMINI_SAFETY_OPTIONS.some(o => o.value === value) ? (value as GeminiSafetyThreshold) : undefined;
}

/**
 * 這組 API 要送的 safetySettings。沒選（undefined）就回 fallback：
 * 主聊天路徑原本送 BLOCK_NONE，其他簡單呼叫原本不送，各自維持現狀。
 */
export function geminiSafetySettings(
  config: { geminiSafetyThreshold?: unknown },
  fallback: GeminiSafetyThreshold | undefined,
): Array<{ category: string; threshold: GeminiSafetyThreshold }> | undefined {
  const threshold = normalizeGeminiSafetyThreshold(config.geminiSafetyThreshold) ?? fallback;
  if (!threshold) return undefined;
  return GEMINI_HARM_CATEGORIES.map(category => ({ category, threshold }));
}

/** Gemini 自己的安全攔截結束原因（大寫；OpenAI 相容中轉多半改成 content_filter） */
export function isGeminiSafetyReason(reason: unknown): boolean {
  return typeof reason === "string" && /^(SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|IMAGE_SAFETY|IMAGE_PROHIBITED_CONTENT)$/.test(reason.trim());
}

/** 給使用者看的那一句：清楚說是 Gemini 的安全過濾 */
export function geminiBlockedMessage(reason: string): string {
  return `Gemini 的安全過濾擋下了這次回覆（${reason}）。可以到「API 設定 → Gemini 安全過濾門檻」調整，或換個說法再試。`;
}
