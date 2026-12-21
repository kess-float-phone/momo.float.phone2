// lib/real-world/era.ts — 平行、架空世界觀角色的虛擬曆：紀年名稱＋年份，月日與流逝跟現實同步。
import { loadRealWorldSettings } from "./types";

export type CharacterEra = {
  name: string;
  /** 顯示年 = 現實西元年 + offset（年份錨定在設定當下的西元年，隔年自動加一） */
  offset: number;
  ancientHours: boolean;
};

const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

/** 24 小時制的小時 → 古代時辰（子時 23–1 點，前半「初」、後半「正」）。 */
export function ancientHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${BRANCHES[Math.floor(((h + 1) % 24) / 2)]}時${h % 2 === 1 ? "初" : "正"}`;
}

/** 只對平行、架空世界觀生效；沒設紀年名稱和年份、或其他世界觀（含預設、本體）一律回 null，照現實時間。 */
export function resolveCharacterEra(characterId: string): CharacterEra | null {
  try {
    const ch = loadRealWorldSettings().characters[characterId];
    if (!ch || (ch.worldView !== "parallel" && ch.worldView !== "aware_fiction")) return null;
    const hasEra = !!ch.eraName && ch.eraYear > 0 && ch.eraAnchor > 0;
    if (!hasEra && !ch.ancientHours) return null;
    return { name: hasEra ? ch.eraName : "", offset: hasEra ? ch.eraYear - ch.eraAnchor : 0, ancientHours: ch.ancientHours };
  } catch {
    return null;
  }
}
