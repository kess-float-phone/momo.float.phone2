// lib/llm-cut.ts — 模型寫到一半停了（長度上限、安全過濾、其他）：夢境與劇情共用的判斷與提示文字。
import { isSafetyFinishReason, isTruncationFinishReason } from "./api-helpers";
import { isGeminiSafetyReason } from "./gemini-safety";

export type LlmCut = "length" | "safety" | "gemini_safety" | "other";

/** 這次的結束原因算不算「沒寫完就停了」：正常結束（stop／end_turn 等）或沒給原因都不算 */
export function llmCutReason(finishReason: string | undefined): LlmCut | undefined {
  if (!finishReason) return undefined;
  if (isTruncationFinishReason(finishReason)) return "length";
  if (isGeminiSafetyReason(finishReason)) return "gemini_safety";
  if (isSafetyFinishReason(finishReason)) return "safety";
  const r = finishReason.trim().toLowerCase();
  if (r === "recitation" || r === "other" || r === "malformed_function_call" || r === "spii") return "other";
  return undefined;
}

export const LLM_CUT_MESSAGES: Record<LlmCut, string> = {
  length: "模型寫到長度上限，在這裡停了",
  safety: "模型的安全過濾在這裡停了",
  gemini_safety: "Gemini 的安全過濾在這裡擋下了",
  other: "模型在這裡停了",
};

/** 接著寫的指示：從斷點直接接下去，不重複 */
export function llmResumeInstruction(previousText: string): string {
  const tail = previousText.replace(/<[^>]+>/g, "").replace(/\s+$/, "").slice(-30);
  return `上一段寫到「${tail}」就斷了。從斷掉的地方直接接下去，第一個字緊接著最後一個字，不要重複已經寫過的內容，把這一段寫完。`;
}
