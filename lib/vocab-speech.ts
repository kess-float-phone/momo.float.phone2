// lib/vocab-speech.ts — 背單字的發音與音標：只用裝置內建語音，不呼叫任何 API；音標只在顯示時拆開，不改存檔。
import type { VocabWord } from "./vocab";

export type WordView = { word: string; phonetic: string; meaning: string };

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
/** 只會出現在音標裡的符號：[sb]、[c] 這類文法註記不能當成音標 */
const IPA_ONLY = /[\u0250-\u02ff\u0300-\u036f\u03b8\u03b2\u00e6\u00f0\u014b]/;

function isPhonetic(text: string): boolean {
  if (CJK.test(text)) return false;
  return text.startsWith("[") ? IPA_ONLY.test(text) : /\p{L}/u.test(text);
}

/** 找分隔符號用：把音標裡的字換成等長的空位，裡面的冒號、連字號就不會被當成分隔。
 *  斜線要前後都斷開（或裡面有音標符號）才算，and/or、a/b/c、只有一個斜線的行都原樣不動 */
export function maskPhonetic(line: string): string {
  return line.replace(/\/[^/[\]]{1,60}\/(?=$|[\s：:\-–—])|\[[^/[\]]{1,60}\]/g, (span, at: number) => {
    if (!isPhonetic(span)) return span;
    if (span.startsWith("/") && at > 0 && !/\s/.test(line[at - 1]) && !IPA_ONLY.test(span)) return span;
    return "\0".repeat(span.length);
  });
}

/** 貼進來時寫在單字後面或意思前面的音標（/…/ 或 […]）拆出來顯示；看不準就整串照舊 */
export function splitPhonetic({ word, meaning }: Pick<VocabWord, "word" | "meaning">): WordView {
  const tail = /^(.*[^\s/[\]])\s*(\/[^/[\]]{1,60}\/|\[[^/[\]]{1,60}\])$/.exec(word);
  if (tail && isPhonetic(tail[2])) return { word: tail[1], phonetic: tail[2], meaning };
  const lead = /^(\/[^/[\]]{1,60}\/|\[[^/[\]]{1,60}\])\s*(\S.*)$/s.exec(meaning);
  if (lead && isPhonetic(lead[1])) return { word, phonetic: lead[1], meaning: lead[2] };
  return { word, phonetic: "", meaning };
}

/** 英文單字或片語才給喇叭 */
export const isEnglishWord = (word: string) => /^[a-z][a-z\s'’.,!?&()-]*$/i.test(word.trim());

type VoiceLike = Pick<SpeechSynthesisVoice, "lang" | "default" | "localService">;
/** 裝置上的英文語音：先美式、再本機、再任何英文；沒有就 null */
export function pickEnglishVoice<T extends VoiceLike>(voices: readonly T[]): T | null {
  const score = (v: T) => (/^en[-_]us/i.test(v.lang) ? 4 : 0) + (v.localService ? 2 : 0) + (v.default ? 1 : 0);
  return voices.filter(v => /^en([-_]|$)/i.test(v.lang)).reduce<T | null>((best, v) => (!best || score(v) > score(best) ? v : best), null);
}
