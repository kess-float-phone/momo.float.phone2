// lib/vocab.ts — 背單字：Leitner 間隔複習、錯題本與結束時的陪伴一句。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { localDateString } from "./future-letters";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { generateCompanionText } from "./companion-line";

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
};

export function loadVocab(): VocabWord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(VOCAB_KEY);
    const p = raw ? JSON.parse(raw) : [];
    return Array.isArray(p) ? (p as VocabWord[]).filter(w => w && typeof w.word === "string" && typeof w.meaning === "string") : [];
  } catch {
    return [];
  }
}

export function saveVocab(words: VocabWord[]): void {
  kvSet(VOCAB_KEY, JSON.stringify(words.slice(-VOCAB_CAP)));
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

/** 每行 `單字<Tab>、：、: 、空格-空格 或 -` 接意思，依此優先序找第一個分隔。 */
export function parseBulk(text: string): { word: string; meaning: string }[] {
  const seps = [/\t/, /[：:]/, /\s[-–—]\s/, /-/];
  const out: { word: string; meaning: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    for (const sep of seps) {
      const m = sep.exec(line);
      if (!m) continue;
      const word = line.slice(0, m.index).trim();
      const meaning = line.slice(m.index + m[0].length).trim();
      if (word && meaning) out.push({ word, meaning });
      break;
    }
  }
  return out;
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

/** 一次複習結束後的一句話：最多呼叫模型一次，失敗用內建句。 */
export async function sayVocabCheer(characterId: string, done: number, forgot: number): Promise<string> {
  const generated = await generateCompanionText(
    characterId,
    userName => `${userName}剛複習完 ${done} 個單字，其中忘了 ${forgot} 個。你說一句簡短的鼓勵。`,
    "請說這一句。",
    VOCAB_CHEER_MAX,
    120,
  );
  try {
    const chat = createOrGetSession(characterId);
    pushChatMessage({ sessionId: chat.id, role: "system", content: `一起複習了 ${done} 個單字` });
  } catch (err) {
    console.warn("[vocab] chat note failed", err);
  }
  return generated?.split("\n")[0].trim() || CHEER_FALLBACK[Math.floor(Math.random() * CHEER_FALLBACK.length)];
}
