// lib/peek-phone.ts — 他查你的手機：角色翻看使用者在 Float 內「勾選過」的生活片段並反應。
// 只在使用者手動按下時執行一次模型呼叫；只讀既有本機資料的短摘要，不含其他角色的聊天、記憶、金鑰。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { localDateString } from "./future-letters";
import { loadLedger, monthKey, summarizeMonth } from "./ledger";
import { dueWords, loadVocab } from "./vocab";
import { loadCalendarWeekPlan } from "./calendar-storage";
import { getWeekStartIso } from "./calendar-utils";
import { fillCardNames } from "./user-macro";

export const PEEK_PREFS_KEY = "float_peek_prefs_v1";
export const PEEK_HISTORY_KEY = "float_peek_history_v1";
export const PEEK_UPDATED_EVENT = "float-peek-updated";
registerKvMigration(PEEK_PREFS_KEY);
registerKvMigration(PEEK_HISTORY_KEY);

export const PEEK_HISTORY_MAX = 20;
export const PEEK_STEPS_MIN = 2;
export const PEEK_STEPS_MAX = 5;
export const PEEK_SAW_MAX = 30;
export const PEEK_SAYS_MAX = 50;
export const PEEK_CLOSING_MAX = 60;
export const PEEK_FAIL_LINE = "他拿起手機又放下了（這次沒連上）";

// 與 threads-client.ts / cross-app-timeline.ts 相同的 kv 鍵（只讀）。
const THREADS_POSTS_KEY = "float_threads_posts_v1";
const MUSIC_RECENT_KEY = "float_music_recent_v1";

export const PEEK_SOURCE_IDS = ["music", "threads", "calendar", "ledger", "vocab"] as const;
export type PeekSourceId = (typeof PEEK_SOURCE_IDS)[number];
export const PEEK_SOURCE_LABELS: Record<PeekSourceId, string> = {
  music: "音樂",
  threads: "脆",
  calendar: "行事曆",
  ledger: "記帳本",
  vocab: "背單字",
};
export const PEEK_SOURCE_DESCS: Record<PeekSourceId, string> = {
  music: "最近聽的歌",
  threads: "你發的脆",
  calendar: "接下來的行程",
  ledger: "本月總數與分類，不含備註",
  vocab: "學了幾個、待複習幾個",
};

export type PeekPrefs = { enabled: boolean; sources: PeekSourceId[] };
export type PeekStep = { app: PeekSourceId; saw: string; says: string };
export type PeekRecord = {
  id: string;
  at: string; // ISO
  grabbed: boolean;
  steps: PeekStep[];
  closing: string;
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = kvGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function emit(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PEEK_UPDATED_EVENT));
}

function isSourceId(v: unknown): v is PeekSourceId {
  return typeof v === "string" && (PEEK_SOURCE_IDS as readonly string[]).includes(v);
}

export function getPeekPrefs(characterId: string): PeekPrefs {
  const all = readJson<Record<string, Partial<PeekPrefs>>>(PEEK_PREFS_KEY, {});
  const p = all && typeof all === "object" ? all[characterId] : undefined;
  return {
    enabled: p?.enabled === true,
    sources: Array.isArray(p?.sources) ? p.sources.filter(isSourceId) : [],
  };
}

export function setPeekPrefs(characterId: string, prefs: PeekPrefs): void {
  const all = readJson<Record<string, PeekPrefs>>(PEEK_PREFS_KEY, {});
  const base = all && typeof all === "object" && !Array.isArray(all) ? all : {};
  kvSet(PEEK_PREFS_KEY, JSON.stringify({ ...base, [characterId]: { enabled: prefs.enabled, sources: prefs.sources.filter(isSourceId) } }));
  emit();
}

/** 沒綁私聊 API 無法生成；本體角色不開放。 */
export function canPeek(characterId: string): boolean {
  if (!characterId || isAiSelfCharacter(characterId)) return false;
  if (!loadCharacters().some(c => c.id === characterId)) return false;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  return !!(slot.apiConfigId && loadApiConfigs().some(c => c.id === slot.apiConfigId));
}

export function loadPeekHistory(characterId: string): PeekRecord[] {
  const all = readJson<Record<string, PeekRecord[]>>(PEEK_HISTORY_KEY, {});
  const list = all && typeof all === "object" ? all[characterId] : undefined;
  return Array.isArray(list) ? list : [];
}

function savePeekRecord(characterId: string, record: PeekRecord): void {
  const all = readJson<Record<string, PeekRecord[]>>(PEEK_HISTORY_KEY, {});
  const base = all && typeof all === "object" && !Array.isArray(all) ? all : {};
  const next = [record, ...(Array.isArray(base[characterId]) ? base[characterId] : [])].slice(0, PEEK_HISTORY_MAX);
  kvSet(PEEK_HISTORY_KEY, JSON.stringify({ ...base, [characterId]: next }));
  emit();
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 各來源的短摘要；沒資料的來源不回傳（也就不會出現在可選 app 內）。 */
export function collectPeekSummaries(sources: readonly PeekSourceId[], now: Date = new Date()): Partial<Record<PeekSourceId, string>> {
  const out: Partial<Record<PeekSourceId, string>> = {};
  for (const id of sources) {
    try {
      if (id === "music") {
        const list = readJson<{ title?: string; artist?: string }[]>(MUSIC_RECENT_KEY, []);
        const lines = (Array.isArray(list) ? list : []).filter(p => p?.title).slice(0, 5)
          .map(p => `《${clip(p.title ?? "", 24)}》${p.artist ? `－${clip(p.artist, 12)}` : ""}`);
        if (lines.length) out.music = `最近聽：${lines.join("、")}`;
      } else if (id === "threads") {
        const list = readJson<{ text?: string }[]>(THREADS_POSTS_KEY, []);
        const lines = (Array.isArray(list) ? list : []).slice(0, 25).filter(p => p?.text?.trim()).slice(0, 3)
          .map(p => `「${clip(p.text ?? "", 24)}」`);
        if (lines.length) out.threads = `最近發的脆：${lines.join("、")}`;
      } else if (id === "calendar") {
        const today = localDateString(now);
        const plans = [getWeekStartIso(now), getWeekStartIso(new Date(now.getTime() + 7 * 86400000))]
          .map(w => loadCalendarWeekPlan("user", "self", w));
        const items = plans.flatMap(p => p?.items ?? []).filter(i => i.date >= today).slice(0, 4)
          .map(i => `${i.date.slice(5)} ${i.startTime} ${clip(i.title, 16)}`);
        if (items.length) out.calendar = `接下來的行程：${items.join("；")}`;
      } else if (id === "ledger") {
        const s = summarizeMonth(loadLedger().entries, monthKey(now));
        if (s.spent || s.income) {
          const cats = s.byCategory.slice(0, 3).map(c => `${c.category}${Math.round(c.amount)}`).join("、");
          out.ledger = `本月支出 ${Math.round(s.spent)}、收入 ${Math.round(s.income)}${cats ? `；花最多：${cats}` : ""}`;
        }
      } else if (id === "vocab") {
        const words = loadVocab();
        if (words.length) out.vocab = `單字本共 ${words.length} 個，已背熟 ${words.filter(w => w.box >= 6).length} 個，待複習 ${dueWords(words).length} 個`;
      }
    } catch {
      /* 單一來源讀取失敗就略過 */
    }
  }
  return out;
}

/** 嚴格驗證模型輸出：app 必須在允許清單；步驟不足、缺結語就回 null。 */
export function parsePeekOutput(
  text: string,
  allowed: readonly PeekSourceId[],
): { steps: PeekStep[]; closing: string } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  if (!Array.isArray(o.steps)) return null;
  const steps: PeekStep[] = [];
  for (const raw of o.steps) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (!isSourceId(s.app) || !allowed.includes(s.app)) continue;
    const saw = typeof s.saw === "string" ? clip(s.saw, PEEK_SAW_MAX) : "";
    const says = typeof s.says === "string" ? clip(s.says, PEEK_SAYS_MAX) : "";
    if (!saw || !says) continue;
    steps.push({ app: s.app, saw, says });
    if (steps.length >= PEEK_STEPS_MAX) break;
  }
  const closing = typeof o.closing === "string" ? clip(o.closing, PEEK_CLOSING_MAX) : "";
  if (steps.length < PEEK_STEPS_MIN || !closing) return null;
  return { steps, closing };
}

export type PeekGenResult =
  | { ok: true; steps: PeekStep[]; closing: string; sources: PeekSourceId[] }
  | { ok: false; reason: "empty" | "failed" };

export async function generatePeek(characterId: string, now: Date = new Date()): Promise<PeekGenResult> {
  const prefs = getPeekPrefs(characterId);
  if (!prefs.enabled || !canPeek(characterId)) return { ok: false, reason: "failed" };
  const summaries = collectPeekSummaries(prefs.sources, now);
  const available = PEEK_SOURCE_IDS.filter(id => summaries[id]);
  if (!available.length) return { ok: false, reason: "empty" };

  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!character || !apiConfig) return { ok: false, reason: "failed" };

  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system = [
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    `${userName}讓你拿著 TA 的手機翻看。你只能看下面列出的 app，依序挑 ${PEEK_STEPS_MIN} 到 ${PEEK_STEPS_MAX} 個，每個 app 最多一步，不要編造沒給的內容。`,
    `每步：app 是下列代號之一（${available.join("、")}）；saw 是你注意到的重點（${PEEK_SAW_MAX} 字內）；says 是你用自己口吻說的反應（${PEEK_SAYS_MAX} 字內）。最後給一句收尾的話 closing（${PEEK_CLOSING_MAX} 字內）。`,
    "繁體中文（台灣用語）。只輸出 JSON，不要說明、不要程式碼框：",
    '{"steps":[{"app":"代號","saw":"…","says":"…"}],"closing":"…"}',
  ].filter(Boolean).join("\n");
  const user = available.map(id => `【${id}｜${PEEK_SOURCE_LABELS[id]}】${summaries[id]}`).join("\n");

  try {
    const result = await simpleLLMCall(
      apiConfig,
      [{ role: "system", content: system }, { role: "user", content: user }],
      { temperature: 0.9, max_tokens: 600, label: character.name },
    );
    const parsed = result.content ? parsePeekOutput(result.content, available) : null;
    if (!parsed) return { ok: false, reason: "failed" };
    return { ok: true, ...parsed, sources: [...new Set(parsed.steps.map(s => s.app))] };
  } catch (err) {
    console.warn("[peek-phone] generate failed", err);
    return { ok: false, reason: "failed" };
  }
}

function pushToChat(characterId: string, role: "system" | "assistant", content: string): void {
  try {
    const session = createOrGetSession(characterId);
    pushChatMessage({ sessionId: session.id, role, content });
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
  } catch (err) {
    console.warn("[peek-phone] chat push failed", err);
  }
}

/** 失敗時留一句平淡的話在聊天室。 */
export function pushPeekFailure(characterId: string): void {
  pushToChat(characterId, "system", PEEK_FAIL_LINE);
}

/** 播完或被搶回：存歷史、聊天室只留不含細節的一句，沒被搶回才送他的收尾話。 */
export function finishPeek(characterId: string, steps: PeekStep[], closing: string, grabbed: boolean): void {
  savePeekRecord(characterId, {
    id: `peek_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    grabbed,
    steps,
    closing,
  });
  if (grabbed) {
    pushToChat(characterId, "system", "你把手機搶回來了");
    return;
  }
  const apps = [...new Set(steps.map(s => PEEK_SOURCE_LABELS[s.app]))].join("、");
  pushToChat(characterId, "system", `他看了你的手機（${apps}）`);
  pushToChat(characterId, "assistant", closing);
}
