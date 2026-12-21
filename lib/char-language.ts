// lib/char-language.ts — 角色「他說的語言」：每個角色一個設定，空值＝跟著聊天（維持原行為）。
// 只在組提示詞時讀；存本機小型 KV，隨備份走。
import { kvGet, kvSet } from "./kv-db";

export const CHAR_LANGUAGE_KEY = "float_char_language_v1";

export const CHAR_LANGUAGE_PRESETS = ["繁體中文", "English", "日本語", "한국어"] as const;

function readAll(): Record<string, string> {
  try {
    const raw = kvGet(CHAR_LANGUAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** 空字串＝跟著聊天。 */
export function loadCharLanguage(characterId: string): string {
  const v = readAll()[characterId];
  return typeof v === "string" ? v.trim().slice(0, 40) : "";
}

export function saveCharLanguage(characterId: string, language: string): void {
  const all = readAll();
  const v = language.trim().slice(0, 40);
  if (v) all[characterId] = v;
  else delete all[characterId];
  kvSet(CHAR_LANGUAGE_KEY, JSON.stringify(all));
}

function isChineseLanguage(language: string): boolean {
  return /中文|繁體|繁体|國語|华语|華語|chinese|mandarin/i.test(language);
}

/** 私聊提示詞用的一行；沒設定回空字串。非中文時補一句「對方用中文寫，你看得懂」。 */
export function buildCharLanguageLine(characterId: string): string {
  const lang = loadCharLanguage(characterId);
  if (!lang) return "";
  if (isChineseLanguage(lang)) return `你用${lang}傳訊息。`;
  return `你用${lang}傳訊息。對方用中文寫，你看得懂，照常用${lang}回。`;
}

/** 群聊：只列有設定的成員。 */
export function buildGroupCharLanguageLine(members: Array<{ id: string; name: string }>): string {
  const parts = members
    .map(m => ({ name: m.name, lang: loadCharLanguage(m.id) }))
    .filter(m => m.lang)
    .map(m => `${m.name}用${m.lang}傳訊息`);
  return parts.length ? `${parts.join("；")}。` : "";
}
