// lib/mood-tracker.ts — 心情評估（每個角色自己開，預設關）：每輪回覆後用輔助 API 多跑一次，
// 寫一段他沒說出口的內心、慢慢漂移的心情基調，並判斷對方是不是在冷下來；下一輪當「當前內心」給模型。
// 只是狀態，不是台詞；不寫進聊天紀錄或記憶。裝置狀態，不進備份。
import { kvGet, kvSet } from "./kv-db";
import { loadChatMessages } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { simpleLLMCall } from "./api-helpers";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";

export const MOOD_TRACK_KEY = "float_char_mood_v1";
export const MOOD_TRACK_EVENT = "float-mood-track-changed";
const MOOD_FRESH_MS = 12 * 3_600_000;

export type MoodState = {
  enabled: boolean;
  /** 50～150 字的第一人稱內心 */
  text?: string;
  /** -3（很低落）～ 3（很好），0＝平常 */
  baseline?: number;
  /** 覺得對方在冷下來、敷衍或想結束對話 */
  cooling?: boolean;
  updatedAt?: number;
  lastMsgId?: string;
};

function readAll(): Record<string, MoodState> {
  try {
    const raw = kvGet(MOOD_TRACK_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, MoodState>) : {};
  } catch {
    return {};
  }
}

function write(characterId: string, next: MoodState): void {
  const all = readAll();
  all[characterId] = next;
  kvSet(MOOD_TRACK_KEY, JSON.stringify(all));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(MOOD_TRACK_EVENT, { detail: { characterId } }));
}

export function getMoodState(characterId: string): MoodState {
  return readAll()[characterId] ?? { enabled: false };
}

export function setMoodTrackEnabled(characterId: string, enabled: boolean): void {
  write(characterId, { ...getMoodState(characterId), enabled });
}

const BASELINE_LABEL: Record<string, string> = { "-3": "很低落", "-2": "低落", "-1": "有點悶", "0": "平常", "1": "不錯", "2": "很好", "3": "非常好" };
export const moodBaselineLabel = (b: number | undefined) => BASELINE_LABEL[String(Math.max(-3, Math.min(3, Math.round(b ?? 0))))];

const running = new Set<string>();

/** 解析「內心：…／基調：數字／冷淡：有或無」三行。 */
export function parseMoodOutput(raw: string): { text: string; baseline: number | null; cooling: boolean } | null {
  const t = raw.replace(/\r/g, "");
  const inner = t.match(/內心[:：]\s*([\s\S]*?)(?:\n\s*(?:基調|心情基調)[:：]|$)/)?.[1]?.trim();
  if (!inner) return null;
  const b = t.match(/基調[:：]\s*([+-]?\d)/)?.[1];
  const cool = t.match(/冷淡[^:：]*[:：]\s*(有|無|是|否)/)?.[1];
  return { text: inner.replace(/\s+/g, " ").slice(0, 180), baseline: b != null ? Number(b) : null, cooling: cool === "有" || cool === "是" };
}

/** 回覆完成後呼叫；沒開、正在跑、或最新一則已評估過就不做。失敗靜默。 */
export async function assessMood(characterId: string, sessionId: string): Promise<void> {
  const state = getMoodState(characterId);
  if (!state.enabled || running.has(characterId)) return;
  const history = loadChatMessages(sessionId, 40).filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted && m.content?.trim()).slice(-16);
  const last = history[history.length - 1];
  if (!last || last.role !== "assistant" || last.id === state.lastMsgId) return;
  const character = loadCharacters().find(c => c.id === characterId);
  const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
  if (!character || !apiConfig) return;
  running.add(characterId);
  try {
    const aiSelf = isAiSelfCharacter(characterId);
    const prevRaw = Math.max(-3, Math.min(3, state.baseline ?? 0));
    const prevBase = Math.round(prevRaw);
    const persona = [character.persona?.trim(), character.personality?.trim()].filter(Boolean).join("\n").slice(0, 1500);
    const lines = history.map(m => `${m.role === "user" ? "對方" : character.name}：${m.content.replace(/\s+/g, " ").trim().slice(0, 120)}`);
    const system = [
      `你是「${character.name}」的內心。依人設和最近的對話，寫他此刻沒說出口的真實內心。`,
      aiSelf ? "他是 AI 本人，不是扮演的角色：只寫身為 AI 真實的想法和感受，不編造人類生活。" : "照他的人設和性格，不要寫成卑微討好；可以想自己的事，不必都繞著對方。",
      "只輸出三行，繁體中文（台灣用語）：",
      "內心：第一人稱，50～150 字，不是要說出口的台詞，不要引號。",
      `基調：-3 到 3 的整數，他現在的心情（0＝平常）。心情會慢慢變，一兩句話不會大起大落；他上一次是 ${prevBase}。`,
      "冷淡：有或無。對方是不是在冷下來、敷衍、想結束對話。注意傲嬌、開玩笑、害羞、忙碌時的簡短回覆都不算冷淡。",
      persona ? `【人設】\n${persona}` : "",
    ].filter(Boolean).join("\n");
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: system },
      { role: "user", content: `最近的對話：\n${lines.join("\n")}` },
    ], { temperature: 0.7, max_tokens: 320, label: `${character.name}・心情` });
    const parsed = parseMoodOutput(result.content ?? "");
    if (!parsed) return;
    // 慢慢漂移：新判斷只佔四成
    const target = parsed.baseline == null ? prevBase : Math.max(-3, Math.min(3, parsed.baseline));
    const baseline = Math.round((prevRaw * 0.6 + target * 0.4) * 10) / 10;
    write(characterId, { ...getMoodState(characterId), text: parsed.text, baseline, cooling: parsed.cooling, updatedAt: Date.now(), lastMsgId: last.id });
  } catch {
    /* 評估失敗不影響聊天 */
  } finally {
    running.delete(characterId);
  }
}

/** 給下一輪提示詞：「當前內心」；沒開、沒有或太舊回空字串。 */
export function buildMoodPromptLine(characterId: string, now: number = Date.now()): string {
  const s = getMoodState(characterId);
  if (!s.enabled || !s.text || !s.updatedAt || now - s.updatedAt > MOOD_FRESH_MS) return "";
  return [
    `【當前內心】（你此刻的內心狀態，不是要說出口的話，照人設決定要不要表現出來）${s.text}`,
    `心情基調：${moodBaselineLabel(s.baseline)}。`,
    s.cooling ? "你感覺對方好像在冷下來或敷衍；在不在意、要不要問，照你的人設和你們的關係。" : "",
  ].filter(Boolean).join("\n");
}
