// lib/proactive-settle.ts — 打開 Float 時，把現有角色在「主動功能」的開關寫成明確的值。
// 寫入前後各照畫面讀一次，有一項不一樣就整份放回去，下次再試。
import { listAutoApiFeatures } from "./auto-api";
import { loadCharacters } from "./character-storage";
import { kvGet, kvRemove, kvSet } from "./kv-db";
import { PROACTIVE_SWITCH_KEYS, settleSwitches } from "./proactive-defaults";

const shown = (): string => JSON.stringify(listAutoApiFeatures().map(item => [item.id, item.on, item.people?.map(person => [person.id, person.value])]));

export function settleProactiveSwitches(): boolean {
  const keys = Object.values(PROACTIVE_SWITCH_KEYS), saved = keys.map(key => [key, kvGet(key)] as const), before = shown();
  const putBack = () => { for (const [key, value] of saved) if (value === null) kvRemove(key); else kvSet(key, value); };
  try {
    settleSwitches(loadCharacters());
    if (shown() === before) return true;
  } catch (error) { console.warn("[Proactive] settle failed:", error); }
  putBack();
  console.warn("[Proactive] 開關寫入前後不一樣，已放回原本的");
  return false;
}
