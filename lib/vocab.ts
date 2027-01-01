// lib/vocab.ts — 背單字：Leitner 間隔複習、錯題本與結束時的陪伴一句。
import { isRealIsoDate } from "./calendar-utils";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { localDateString } from "./future-letters";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { generateCompanionText, maySayByModel } from "./companion-line";
import { buildCompanionContext } from "./companion-context";
import { maskPhonetic } from "./vocab-speech";
import { isCharacterGone } from "./gone";
import { loadCharacters } from "./character-storage";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";

export const VOCAB_KEY = "float_vocab_v1";
registerKvMigration(VOCAB_KEY);

export const VOCAB_CAP = 5000;
export const VOCAB_SESSION_SIZE = 20;
export const VOCAB_CHEER_MAX = 40;
/** 第 1～6 格複習間隔（天） */
export const LEITNER_DAYS = [1, 2, 4, 7, 15, 30] as const;

export type VocabWord = {
  id: string;
  word: string;
  meaning: string;
  example?: string;
  /** 1～6 */
  box: number;
  /** 下次複習日 YYYY-MM-DD */
  due: string;
  /** 忘記次數（錯題本以此 > 0 為準） */
  wrong: number;
  wrongAt?: string;
  /** 書籤；沒加的字沒有這個欄位 */
  mark?: boolean;
};

const isWordRow = (w: unknown): w is VocabWord => Boolean(w) && typeof (w as VocabWord).word === "string" && typeof (w as VocabWord).meaning === "string";

/** 上一次根本沒讀到存檔：在讀得到之前不存，免得拿空的清單蓋掉原本的 */
let readFailed = false;

export function loadVocab(): VocabWord[] {
  if (typeof window === "undefined") return [];
  let raw: string | null;
  try {
    raw = kvGet(VOCAB_KEY);
    readFailed = false;
  } catch {
    readFailed = true;
    return [];
  }
  try {
    const p = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(p)) { keepUnreadableSave(VOCAB_KEY); return []; }
    const today = localDateString();
    const ids = new Set((p as VocabWord[]).map(w => w?.id));
    const freshId = (i: number) => { let n = i; while (ids.has(`vw_fix_${n}`)) n += 1; ids.add(`vw_fix_${n}`); return `vw_fix_${n}`; };
    // 少了複習日、格數（或日期讀不懂）的補上，不然那個字永遠輪不到
    return p.filter(isWordRow).map((w, i) => ({
      ...w,
      id: typeof w.id === "string" && w.id ? w.id : freshId(i),
      box: Number.isFinite(w.box) ? Math.max(1, Math.min(LEITNER_DAYS.length, Math.round(w.box))) : 1,
      due: typeof w.due === "string" && isRealIsoDate(w.due) ? w.due : today,
      wrong: Number.isFinite(w.wrong) ? w.wrong : 0,
    }));
  } catch {
    keepUnreadableSave(VOCAB_KEY);
    return [];
  }
}

/** 整份存回去；比上限多的舊資料（還原來的）照樣留著，讀不懂的那幾筆原樣接在後面。回 false：存檔剛才沒讀到，這次沒有存。 */
export function saveVocab(words: VocabWord[]): boolean {
  if (readFailed) return false;
  kvSet(VOCAB_KEY, JSON.stringify([...words, ...unreadableRows(kvGet(VOCAB_KEY), p => p, isWordRow)]));
  return true;
}

/** 加新字：滿了就不加，不能為了塞新的把最早背的擠掉。回傳加進去的整份清單與放不下的那幾個。 */
export function addWords<T extends { word: string; meaning: string; example?: string }>(words: VocabWord[], rows: T[], cap = VOCAB_CAP): { words: VocabWord[]; left: T[] } {
  const room = Math.max(0, cap - words.length);
  return {
    words: [...words, ...rows.slice(0, room).map(r => newWord(r.word, r.meaning, r.example))],
    left: rows.slice(room),
  };
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return localDateString(new Date(y, m - 1, d + days));
}

export function newWord(word: string, meaning: string, example?: string, today: string = localDateString()): VocabWord {
  return {
    id: `vw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    word: word.trim(),
    meaning: meaning.trim(),
    example: example?.trim() || undefined,
    box: 1,
    due: today,
    wrong: 0,
  };
}

/** 有沒有看得見的字：只有空白、零寬字、控制字元的不算 */
export const hasVisibleText = (text: string): boolean => /[^\s\p{Cf}\p{Cc}\u115f\u1160\u2800\u3164\uffa0]/u.test(text);

export type BulkRow = { word: string; meaning: string; /** 原本貼的那一行 */ line: string };

/** 每行 `單字<Tab>、：、: 、空格-空格 或 -` 接意思，依此優先序找第一個分隔，但「 - 」寫在冒號前面時用「 - 」（後面的冒號是意思裡的）；音標（/…/、[…]）裡的不算。看不懂的行 row 是 null；空行不列。 */
export function readBulk(text: string): { line: string; row: BulkRow | null }[] {
  const seps = [/\t/, /[：:]/, /\s[-–—]\s/, /-/];
  const out: { line: string; row: BulkRow | null }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row: BulkRow | null = null;
    const masked = maskPhonetic(line);
    for (const sep of seps) {
      let m = sep.exec(masked);
      if (!m) continue;
      if (sep === seps[1]) {
        const dash = seps[2].exec(masked);
        if (dash && dash.index < m.index && masked.slice(0, dash.index).trim()) m = dash;
      }
      const word = line.slice(0, m.index).trim();
      const meaning = line.slice(m.index + m[0].length).trim();
      if (hasVisibleText(word) && hasVisibleText(meaning)) row = { word, meaning, line };
      break;
    }
    out.push({ line, row });
  }
  return out;
}

export function parseBulk(text: string): { word: string; meaning: string }[] {
  return readBulk(text).flatMap(({ row }) => row ? [{ word: row.word, meaning: row.meaning }] : []);
}

export function dueWords(words: readonly VocabWord[], today: string = localDateString()): VocabWord[] {
  return words.filter(w => w.due <= today);
}

export function applyAnswer(w: VocabWord, remembered: boolean, today: string = localDateString()): VocabWord {
  if (remembered) {
    const box = Math.min(LEITNER_DAYS.length, w.box + 1);
    return { ...w, box, due: addDays(today, LEITNER_DAYS[box - 1]) };
  }
  return { ...w, box: 1, due: addDays(today, LEITNER_DAYS[0]), wrong: w.wrong + 1, wrongAt: today };
}

const CHEER_FALLBACK = ["今天的份完成了，很棒。", "一點一點記，會越來越穩。", "辛苦了，明天再見。"];

const cheerFallback = () => CHEER_FALLBACK[Math.floor(Math.random() * CHEER_FALLBACK.length)];

/** 一次複習結束後的一句話：最多呼叫模型一次，失敗用內建句。角色已經不在（或等的時候刪掉了）就不問、不記到私聊。 */
export async function sayVocabCheer(characterId: string, done: number, forgot: number): Promise<string> {
  if (isCharacterGone(characterId)) return cheerFallback();
  const generated = !maySayByModel() ? null : await generateCompanionText(
    characterId,
    userName => `${userName}剛複習完 ${done} 個單字，其中忘了 ${forgot} 個。你說一句簡短的鼓勵。`,
    "請說這一句。",
    VOCAB_CHEER_MAX,
    120,
    userName => buildCompanionContext(characterId, userName),
    true,
  );
  if (isCharacterGone(characterId) || !loadCharacters().some(c => c.id === characterId)) return cheerFallback();
  try {
    const chat = createOrGetSession(characterId);
    pushChatMessage({ sessionId: chat.id, role: "system", content: `一起複習了 ${done} 個單字` });
  } catch (err) {
    console.warn("[vocab] chat note failed", err);
  }
  return generated || cheerFallback();
}
