// 每個角色自己的筆跡。加一套只要在 HANDWRITINGS 補一行（字型檔與 @font-face 另外放進 styles）。
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";

export type Handwriting = { id: string; name: string; family: string };

export const HANDWRITINGS: readonly Handwriting[] = [
  { id: "luoyan", name: "落雁體", family: '"Float Hand TC"' },
];

/** 沒設定、或讀到不認得的 id（例：從較新版本還原）一律用第一套。 */
export function resolveHandwriting(id?: string | null): Handwriting {
  return HANDWRITINGS.find(item => item.id === id) ?? HANDWRITINGS[0];
}

/** 給 CSS font-family 用。不給 id 就是預設筆跡（使用者自己寫的便籤用這個）。 */
export function handwritingFontFamily(id?: string | null): string {
  return `${resolveHandwriting(id).family}, var(--float-heading, serif)`;
}

/** 某個角色的筆跡字族；角色不在了用預設。 */
export function characterHandwritingFamily(character?: string | Pick<Character, "handwriting"> | null): string {
  const found = typeof character === "string" ? loadCharacters().find(item => item.id === character) : character;
  return handwritingFontFamily(found?.handwriting);
}
