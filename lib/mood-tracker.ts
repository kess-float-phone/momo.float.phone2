// lib/mood-tracker.ts — 心情評估（每個角色自己開，預設關）：每輪回覆後用輔助 API 多跑一次，
// 給一個慢慢漂移的心情基調，並判斷對方是不是在冷下來；下一輪給模型參考。
// 內心和好感度、焦慮值等狀態值由回覆本身的狀態列產生（內心獨白卡片），這裡只讀不另寫一份。
// 只是狀態，不是台詞；不寫進聊天紀錄或記憶。裝置狀態，不進備份。
// 評估時會帶幾條相關的舊記憶（見 memory-mood-context，最多 240 字），只讀不寫。
import { neutralCallEnd } from "./call-marker";
import { halfWidthDigits } from "./number-draft";
import { isToolFlowMessage } from "./tool-flow-message";
import { isAutoApiPaused } from "./auto-api-pause";
import { isCharacterGone } from "./gone";
import { kvGet, kvSet } from "./kv-db";
import { loadChatMessages } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { simpleLLMCall } from "./api-helpers";
import { resolveAuxiliaryApiConfig, resolveUserIdentity } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { formatStateValues, getLatestStateValues } from "./now-moment";
import { buildInnerThoughtCarryLine } from "./chat-alive";
import { loadMemoryEntriesByType } from "./memory-storage";
import { loadRecallStats } from "./memory-dynamics";
import { pickMoodMemories } from "./memory-mood-context";
import { cardPersonaText } from "./user-macro";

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

/** 解析「基調：數字／冷淡：有或無」兩行；兩行都沒有回 null。 */
export function parseMoodOutput(raw: string): { baseline: number | null; cooling: boolean } | null {
  const t = raw.replace(/\r/g, "");
  const b = halfWidthDigits(t).replace(/[−–]/g, "-").match(/基調[:：]\s*([+-]?\d+(?:\.\d+)?)/)?.[1];
  const cool = t.match(/冷淡[^:：]*[:：]\s*(有|無|是|否)/)?.[1];
  if (b == null && cool == null) return null;
  return { baseline: b != null ? Math.max(-3, Math.min(3, Number(b))) : null, cooling: cool === "有" || cool === "是" };
}

/** 回覆完成後呼叫；沒開、正在跑、或最新一則已評估過就不做。失敗靜默。 */
export async function assessMood(characterId: string, sessionId: string): Promise<void> {
  const state = getMoodState(characterId);
  if (!state.enabled || running.has(characterId) || isAutoApiPaused()) return;
  const history = loadChatMessages(sessionId, 40).filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted && !isToolFlowMessage(m) && m.content?.trim()).slice(-16);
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
    const persona = cardPersonaText(character, resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方");
    const inner = buildInnerThoughtCarryLine(history);
    const stateNow = formatStateValues(getLatestStateValues(characterId));
    const lines = history.map(m => `${m.role === "user" ? "對方" : character.name}：${neutralCallEnd(m, m.content).replace(/\s+/g, " ").trim().slice(0, 120)}`);
    // 相關的舊記憶（最多 4 條、240 字）：會想起舊帳或甜的時候
    let memories: string[] = [];
    try {
      memories = pickMoodMemories(await loadMemoryEntriesByType(characterId, "long_term"), history.slice(-6).map(m => m.content).join("\n"), { recall: loadRecallStats(characterId) });
    } catch { /* 讀不到記憶就照舊評估 */ }
    const system = [
      `你在判斷「${character.name}」現在的心情。依人設、他最近的內心和狀態值、最近的對話來判斷。`,
      aiSelf ? "他是 AI 本人，不是扮演的角色：照身為 AI 真實的感受判斷。" : "照他的人設和性格判斷，不要預設他會卑微討好。",
      "只輸出兩行：",
      `基調：-3 到 3 的整數，他現在的心情（0＝平常）。心情會慢慢變，一兩句話不會大起大落；他上一次是 ${prevBase}。`,
      "冷淡：有或無。對方是不是在冷下來、敷衍、想結束對話。注意傲嬌、開玩笑、害羞、忙碌時的簡短回覆都不算冷淡。",
      persona ? `【人設】\n${persona}` : "",
      inner ? `【他最近的內心】${inner}` : "",
      stateNow ? `【他現在的狀態值（0～100）】${stateNow}` : "",
      memories.length ? `【他記得的相關舊事】（可能讓他想起舊帳或甜的時候）\n${memories.map(text => `- ${text}`).join("\n")}` : "",
    ].filter(Boolean).join("\n");
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: system },
      { role: "user", content: `最近的對話：\n${lines.join("\n")}` },
    ], { temperature: 0.7, max_tokens: 60, label: `${character.name}・心情` });
    const parsed = parseMoodOutput(result.content ?? "");
    if (!parsed || isCharacterGone(characterId)) return;
    // 等評估的時候那則被刪掉或收回：這次的判斷不算數
    if (!loadChatMessages(sessionId, 40).some(m => m.id === last.id && !m.isRetracted)) return;
    // 慢慢漂移：新判斷只佔四成
    const target = parsed.baseline == null ? prevRaw : Math.max(-3, Math.min(3, parsed.baseline));
    const baseline = Math.round((prevRaw * 0.6 + target * 0.4) * 10) / 10;
    write(characterId, { ...getMoodState(characterId), text: undefined, baseline, cooling: parsed.cooling, updatedAt: Date.now(), lastMsgId: last.id });
  } catch {
    /* 評估失敗不影響聊天 */
  } finally {
    running.delete(characterId);
  }
}

/** 給下一輪提示詞：心情基調與冷淡感受；沒開、沒有或太舊回空字串。 */
export function buildMoodPromptLine(characterId: string, now: number = Date.now()): string {
  const s = getMoodState(characterId);
  // 時鐘調過、紀錄的時間在未來（留五分鐘的誤差）：不算數
  if (!s.enabled || !s.updatedAt || now - s.updatedAt > MOOD_FRESH_MS || s.updatedAt - now > 5 * 60_000) return "";
  return [
    `【心情基調】${moodBaselineLabel(s.baseline)}（這陣子累積下來的心情，不是要說出口的話；照人設決定要不要表現出來，更新狀態值時也可參考）。`,
    s.cooling ? "你感覺對方好像在冷下來或敷衍；在不在意、要不要問，照你的人設和你們的關係。" : "",
  ].filter(Boolean).join("\n");
}
