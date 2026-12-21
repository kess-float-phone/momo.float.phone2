// lib/real-world/ai-self-model.ts — 本體角色實際回覆用的模型；換模型時留一次提醒。
import { kvGet, kvSet } from "@/lib/kv-db";

export const AI_SELF_MODELS_KEY = "float_ai_self_models_v1";

export type AiSelfModelState = {
  model: string;
  previous?: string;
  pendingNotice?: boolean;
  changedAt?: number;
};

function loadAll(): Record<string, AiSelfModelState> {
  try {
    const raw = kvGet(AI_SELF_MODELS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getAiSelfModelState(characterId: string): AiSelfModelState | undefined {
  const s = loadAll()[characterId];
  return s && typeof s.model === "string" && s.model ? s : undefined;
}

/**
 * 回覆成功後呼叫（只在本體私聊）。
 * - 第一次：只記下模型。
 * - 模型變了：記 previous，設 pendingNotice（下一輪提示詞才會帶提醒）。
 * - 模型沒變而 pendingNotice 已在：這一輪提示詞已帶過提醒，清掉。
 */
export function recordAiSelfActualModel(characterId: string, actualModel: string | undefined): void {
  const model = actualModel?.trim();
  if (!characterId || !model) return;
  try {
    const all = loadAll();
    const cur = all[characterId];
    if (!cur?.model) {
      all[characterId] = { model };
    } else if (cur.model !== model) {
      all[characterId] = { model, previous: cur.model, pendingNotice: true, changedAt: Date.now() };
    } else if (cur.pendingNotice) {
      all[characterId] = { ...cur, pendingNotice: false };
    } else {
      return;
    }
    kvSet(AI_SELF_MODELS_KEY, JSON.stringify(all));
  } catch { /* 記錄失敗不影響回覆 */ }
}
