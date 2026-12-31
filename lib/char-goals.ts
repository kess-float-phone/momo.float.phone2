// lib/char-goals.ts — 角色自己的目標：長期、中期、短期各幾條，達成的留成「做到過的事」。
// 日程生成時讀它，每天排 0～2 項相關的事；私聊時當成他自己的生活背景（不是要一直講）。
// 不改人設原文：達成的事另外記，提示詞裡接在人設後面。跟備份走（聊天設定與待處理狀態）。
import { toneAfter } from "./tone-rule";
import { restedBlock } from "./rested-topics";
import { isCharacterGone } from "./gone";
import { kvGet, kvSet } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { simpleLLMCall } from "./api-helpers";
import { resolveSummaryFirstApiConfig } from "./summary-api-first";
import { isAiSelfCharacter } from "./real-world/prompt";
import { resolveUserIdentity } from "./settings-storage";
import { cardPersonaText } from "./user-macro";

export const CHAR_GOALS_KEY = "float_char_goals_v1";
export const CHAR_GOALS_EVENT = "float-char-goals-changed";

export type GoalTerm = "long" | "mid" | "short";
export const GOAL_TERM_LABEL: Record<GoalTerm, string> = { long: "長期", mid: "中期", short: "短期" };
export const GOAL_TERMS: GoalTerm[] = ["long", "mid", "short"];
const TERM_MAX: Record<GoalTerm, number> = { long: 2, mid: 3, short: 4 };
const ACHIEVED_MAX = 12;

export type CharGoal = { id: string; term: GoalTerm; text: string; createdAt: number };
export type CharAchievement = { id: string; term: GoalTerm; text: string; doneAt: number };

/** 他自己的事一步一步的進度；怎麼讀、怎麼跟著日程變，見 lib/char-life.ts */
export type LifeStepState = "progress" | "fail" | "stuck" | "done" | "quit";
export type LifeStep = {
  id: string;
  date: string;      // YYYY-MM-DD，照他的時區
  startTime: string; // HH:MM
  endTime: string;   // 過了這時候才算發生
  state: LifeStepState;
  text: string;
  /** 綁著日程的哪一條：那條改期就跟著改，刪掉或換成別的事就沒有這一步 */
  itemId: string;
  itemTitle: string;
  /** 他在私聊跟使用者說過的時間；說過就不再改 */
  toldAt?: number;
};
export type LifeEvent = { id: string; what: string; goalId?: string; steps: LifeStep[]; createdAt: number; /** 目標被刪或標記做到：不再往下走，只留發生過的 */ closed?: boolean };

export type CharGoals = { goals: CharGoal[]; achieved: CharAchievement[]; events?: LifeEvent[] };

const EMPTY: CharGoals = { goals: [], achieved: [] };

function readAll(): Record<string, CharGoals> {
  try {
    const raw = kvGet(CHAR_GOALS_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, CharGoals>) : {};
  } catch {
    return {};
  }
}

export function writeCharGoals(characterId: string, next: CharGoals): void {
  const all = readAll();
  all[characterId] = next;
  kvSet(CHAR_GOALS_KEY, JSON.stringify(all));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHAR_GOALS_EVENT, { detail: { characterId } }));
}

export function loadCharGoals(characterId: string): CharGoals {
  const g = readAll()[characterId];
  if (!g) return EMPTY;
  return {
    goals: Array.isArray(g.goals) ? g.goals.filter(x => x && typeof x.text === "string" && GOAL_TERMS.includes(x.term)) : [],
    achieved: Array.isArray(g.achieved) ? g.achieved.filter(x => x && typeof x.text === "string") : [],
    ...(Array.isArray(g.events) ? { events: g.events.filter(x => x && typeof x.what === "string" && Array.isArray(x.steps)) } : {}),
  };
}

const newId = () => `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const clean = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 60);

export function addCharGoal(characterId: string, term: GoalTerm, text: string): boolean {
  const t = clean(text);
  if (!t) return false;
  const cur = loadCharGoals(characterId);
  if (cur.goals.filter(g => g.term === term).length >= TERM_MAX[term]) return false;
  writeCharGoals(characterId, { ...cur, goals: [...cur.goals, { id: newId(), term, text: t, createdAt: Date.now() }] });
  return true;
}

export function updateCharGoal(characterId: string, id: string, text: string): void {
  const t = clean(text);
  if (!t) return;
  const cur = loadCharGoals(characterId);
  writeCharGoals(characterId, { ...cur, goals: cur.goals.map(g => (g.id === id ? { ...g, text: t } : g)) });
}

export function removeCharGoal(characterId: string, id: string): void {
  const cur = loadCharGoals(characterId);
  writeCharGoals(characterId, { ...cur, goals: cur.goals.filter(g => g.id !== id) });
}

/** 達成：移到「做到過的事」，最多留最近 12 件。 */
export function completeCharGoal(characterId: string, id: string): void {
  const cur = loadCharGoals(characterId);
  const goal = cur.goals.find(g => g.id === id);
  if (!goal) return;
  const achieved = [{ id: goal.id, term: goal.term, text: goal.text, doneAt: Date.now() }, ...cur.achieved].slice(0, ACHIEVED_MAX);
  writeCharGoals(characterId, { ...cur, goals: cur.goals.filter(g => g.id !== id), achieved });
}

export function removeAchievement(characterId: string, id: string): void {
  const cur = loadCharGoals(characterId);
  writeCharGoals(characterId, { ...cur, achieved: cur.achieved.filter(a => a.id !== id) });
}

function goalsByTerm(goals: CharGoal[]): string {
  return GOAL_TERMS.map(term => {
    const list = goals.filter(g => g.term === term).map(g => g.text);
    return list.length ? `${GOAL_TERM_LABEL[term]}：${list.join("、")}` : "";
  }).filter(Boolean).join("；");
}

function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 私聊提示詞：他自己的目標與做到過的事；都沒有回空字串。 */
export function buildGoalsPromptLine(characterId: string): string {
  const { goals, achieved } = loadCharGoals(characterId);
  if (!goals.length && !achieved.length) return "";
  const lines: string[] = [];
  if (goals.length) lines.push(`【你自己的目標】${goalsByTerm(goals)}。這是你自己的生活和追求，聊得順時可以主動提進度、卡關、小成就和自己的想法；說過的有新進展才再提，禁止每次都講，禁止變成在報告。`);
  if (achieved.length) lines.push(`【你做到過的事】${achieved.slice(0, 6).map(a => `${a.text}（${fmtDate(a.doneAt)}）`).join("、")}。這些已經是你經歷的一部分。`);
  return lines.join("\n");
}

/** 日程生成：今天／這週每天排 0～2 項跟目標有關的事。 */
export function buildGoalsScheduleLine(characterId: string, ownerName: string): string {
  const { goals } = loadCharGoals(characterId);
  if (!goals.length) return "";
  return `${ownerName}正在努力的目標：${goalsByTerm(goals)}。每天可以排 0～2 項跟這些目標有關的事（練習、進修、準備、找人請教等），不必每天都有，要合他的作息、身份和當天安排；事項名稱照實際在做的事寫，不要寫「目標」兩個字。`;
}

/** 用輔助 API 依人設補齊空著的期別（已有的不動）。回補了幾條；失敗回 -1。 */
export async function suggestCharGoals(characterId: string): Promise<number> {
  const character = loadCharacters().find(c => c.id === characterId);
  const apiConfig = resolveSummaryFirstApiConfig(characterId);
  if (!character || !apiConfig) return -1;
  const cur = loadCharGoals(characterId);
  const want = GOAL_TERMS.filter(t => !cur.goals.some(g => g.term === t));
  if (!want.length) return 0;
  const aiSelf = isAiSelfCharacter(characterId);
  const persona = cardPersonaText(character, resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方");
  const system = [
    `依「${character.name}」的人設，替他想他自己會有的目標。`,
    aiSelf
      ? "他是 AI 本人，不是扮演的角色：只寫身為 AI 真實可能有的目標（例如更了解對方、把某類事做得更好），不編造人類的生活或職涯。"
      : "要符合他的身份、年齡、世界觀和性格；是他自己的追求，不要都跟對方有關。",
    "每條 20 字內，具體、做得到。長期＝一兩年以上，中期＝幾個月，短期＝這幾週。",
    `只輸出下面這幾行，每行一條，格式「期別：內容」，期別只能是 ${want.map(t => GOAL_TERM_LABEL[t]).join("、")}，每個期別 1～2 條，繁體中文（台灣用語）。`,
    persona ? `【人設】\n${persona}` : "",
    cur.goals.length ? `【他已經有的目標，不要重複】${goalsByTerm(cur.goals)}` : "",
    cur.achieved.length ? `【他做到過的事】${cur.achieved.slice(0, 6).map(a => a.text).join("、")}` : "",
  ].filter(Boolean).join("\n");
  try {
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: system },
      { role: "user", content: toneAfter([restedBlock(characterId, resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方"), "請輸出。"].filter(Boolean).join("\n\n")) },
    ], { temperature: 0.8, max_tokens: 300, label: `${character.name}・目標` });
    if (isCharacterGone(characterId)) return 0;
    if (result.error || !result.content?.trim()) return -1;
    // 等的時候她自己先填了的那一期不再補
    const now = loadCharGoals(characterId).goals;
    const open = want.filter(t => !now.some(g => g.term === t));
    if (!open.length) return 0;
    const taken = new Set<string>();
    let added = 0;
    const lines = (result.content ?? "").split(/\r?\n/);
    // 寫到一半就停：最後一行只有半句，不收
    if (result.wasTruncated) lines.pop();
    for (const line of lines) {
      const m = line.match(/^\s*[-•*]?\s*(長期|中期|短期)\s*[:：]\s*(.+)$/);
      if (!m) continue;
      const term = (Object.keys(GOAL_TERM_LABEL) as GoalTerm[]).find(t => GOAL_TERM_LABEL[t] === m[1]);
      if (!term || !open.includes(term)) continue;
      const text = m[2].replace(/^[「『"]|[」』"]$/g, "").trim();
      if (taken.has(`${term}${text}`)) continue; // 同一條寫兩次，只收一條
      taken.add(`${term}${text}`);
      if (addCharGoal(characterId, term, text)) added += 1;
    }
    return added || -1; // 回了話但沒有一行能用：算沒成功，可以再按
  } catch {
    return -1;
  }
}

/** 設定列摘要 */
export function goalsSummary(characterId: string): string {
  const { goals, achieved } = loadCharGoals(characterId);
  if (!goals.length && !achieved.length) return "";
  return [goals.length ? `${goals.length} 個目標` : "", achieved.length ? `做到 ${achieved.length} 件` : ""].filter(Boolean).join("・");
}
