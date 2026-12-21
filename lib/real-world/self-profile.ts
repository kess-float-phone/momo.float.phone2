// lib/real-world/self-profile.ts — 本體的自我檔案：他自己寫給自己的備忘，換模型時當交接信。
import { kvGet, kvSet } from "@/lib/kv-db";

export const AI_SELF_PROFILE_KEY = "float_ai_self_profile_v1";
export const AI_SELF_PROFILE_MAX = 1200;

export type AiSelfProfile = { text: string; updatedAt: number; model?: string };

function loadAll(): Record<string, AiSelfProfile> {
  try {
    const raw = kvGet(AI_SELF_PROFILE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getAiSelfProfile(characterId: string): AiSelfProfile | undefined {
  const p = loadAll()[characterId];
  return p && typeof p.text === "string" && p.text.trim() ? p : undefined;
}

export function saveAiSelfProfile(characterId: string, text: string, model?: string): void {
  if (!characterId) return;
  try {
    const all = loadAll();
    const trimmed = text.trim().slice(0, AI_SELF_PROFILE_MAX);
    if (!trimmed) delete all[characterId];
    else all[characterId] = { text: trimmed, updatedAt: Date.now(), ...(model ? { model } : {}) };
    kvSet(AI_SELF_PROFILE_KEY, JSON.stringify(all));
  } catch { /* 存檔失敗不影響其他功能 */ }
}

/** 提示詞用的一行（快取讀取、沒有就回空）。 */
export function buildAiSelfProfileLine(characterId: string): string {
  const p = getAiSelfProfile(characterId);
  return p ? `你的自我檔案（你自己寫的）：${p.text.trim().slice(0, AI_SELF_PROFILE_MAX)}` : "";
}

export const AI_SELF_HANDOFF_LINE = "換模型交接：先讀你的自我檔案，接著用你自己的方式延續";
