// lib/real-world/tone-samples.ts — 語氣範本：使用者挑的、角色說話的樣子（每角色最多 5 則）。
import { kvGet, kvSet } from "@/lib/kv-db";

export const TONE_SAMPLES_KEY = "float_tone_samples_v1";
export const TONE_SAMPLES_MAX = 5;
export const TONE_SAMPLE_CHARS = 200;

function loadAll(): Record<string, string[]> {
  try {
    const raw = kvGet(TONE_SAMPLES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getToneSamples(characterId: string): string[] {
  const list = loadAll()[characterId];
  return Array.isArray(list) ? list.filter(t => typeof t === "string" && t) : [];
}

function write(all: Record<string, string[]>) {
  kvSet(TONE_SAMPLES_KEY, JSON.stringify(all));
}

const EXCERPT_MARK = "…（節錄）";

/** 太長的只留前面並標明是節錄（免得後面的否定被截掉、意思反過來）；不把表情切一半 */
function excerpt(text: string): string {
  if (text.length <= TONE_SAMPLE_CHARS) return text;
  return text.slice(0, TONE_SAMPLE_CHARS - EXCERPT_MARK.length).replace(/[\uD800-\uDBFF]$/, "") + EXCERPT_MARK;
}

/** 提示詞裡一則一行；判斷重複也照這個樣子比 */
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");

/** 回傳 true＝新加入；false＝空白或重複。 */
export function addToneSample(characterId: string, text: string): boolean {
  const full = text.trim();
  const t = excerpt(full);
  if (!characterId || !t) return false;
  try {
    const all = loadAll();
    const cur = getToneSamples(characterId);
    // 以前存的長訊息是直接截 200 字，也認得
    const seen = [oneLine(t), oneLine(full.slice(0, TONE_SAMPLE_CHARS))];
    if (cur.some(x => seen.includes(oneLine(x)))) return false;
    all[characterId] = [t, ...cur].slice(0, TONE_SAMPLES_MAX);
    write(all);
    return true;
  } catch {
    return false;
  }
}

export function removeToneSample(characterId: string, index: number): void {
  try {
    const all = loadAll();
    const cur = getToneSamples(characterId);
    cur.splice(index, 1);
    if (cur.length) all[characterId] = cur;
    else delete all[characterId];
    write(all);
  } catch { /* ignore */ }
}

/** 私聊提示詞用的段落（快取讀取、沒有就回空）。 */
export function buildToneSamplesBlock(characterId: string): string {
  const list = getToneSamples(characterId);
  if (!list.length) return "";
  return `語氣參考（對方挑的你說話的樣子，學語氣不要照抄內容）：\n${list.map(t => `- ${oneLine(t)}`).join("\n")}`;
}
