// 每個角色自己的筆跡。加一套：在 scripts/split-handwriting.cjs 切好字型，再到 HANDWRITINGS 補一行。
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { ensureOwnHandFont, isOwnHandFontReady, loadOwnHandFonts, ownHandFontFamily } from "./hand-fonts";

/** sheet：這套的 @font-face 檔，選到才載；沒有就是已經在全站樣式裡 */
export type Handwriting = { id: string; name: string; family: string; style?: string; sheet?: string; own?: boolean };

export const HANDWRITINGS: readonly Handwriting[] = [
  { id: "luoyan", name: "落雁體", style: "瘦長", family: '"Float Hand TC"' },
  { id: "iansui", name: "芫荽", style: "工整", family: '"Float Hand Iansui"', sheet: "iansui" },
  { id: "naikai", name: "內海體", style: "圓胖", family: '"Float Hand Round"', sheet: "naikai" },
  { id: "jason5", name: "清松行楷", style: "行筆", family: '"Float Hand Flow"', sheet: "jason5" },
  { id: "jason6", name: "清松俏皮", style: "活潑", family: '"Float Hand Curl"', sheet: "jason6" },
];

/** 選單示範句。每套另外切了一小片只有這些字的（"… Sample"），改字要重跑切字腳本 */
export const HANDWRITING_SAMPLE = "今天的雨下得很慢，我把窗邊留給你。";

/** 內建的加上使用者自己匯入的 */
export function listHandwritings(): Handwriting[] {
  return [...HANDWRITINGS, ...loadOwnHandFonts().map(font => ({ id: font.id, name: font.name, family: ownHandFontFamily(font.id), own: true }))];
}

/** 沒設定、匯入的字型被移除、或讀到不認得的 id（例：從較新版本還原）一律用第一套。 */
export function resolveHandwriting(id?: string | null): Handwriting {
  if (!id) return HANDWRITINGS[0];
  return HANDWRITINGS.find(item => item.id === id) ?? listHandwritings().find(item => item.id === id) ?? HANDWRITINGS[0];
}

const sheets = new Map<string, { job: Promise<void>; done: boolean }>();

function loadSheet(name: string): Promise<void> {
  const known = sheets.get(name);
  if (known) return known.job;
  const entry = { done: false, job: Promise.resolve() };
  entry.job = new Promise<void>(resolve => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `/fonts/handwriting/sets/${name}.css`;
    link.onload = () => { entry.done = true; resolve(); };
    // 沒網路：先用落雁體，下次再試
    link.onerror = () => { sheets.delete(name); link.remove(); resolve(); };
    document.head.appendChild(link);
  });
  sheets.set(name, entry);
  return entry.job;
}

/** 選單示範句用的小片 */
export function loadHandwritingSamples(): Promise<void> {
  return loadSheet("samples");
}

/** 讓這套筆跡可以用；字的分片仍由瀏覽器看到字才下載。 */
export async function ensureHandwriting(id?: string | null): Promise<void> {
  if (typeof document === "undefined") return;
  const hand = resolveHandwriting(id);
  if (hand.sheet) await loadSheet(hand.sheet);
  const own = hand.own && loadOwnHandFonts().find(font => font.id === hand.id);
  if (own) await ensureOwnHandFont(own);
}

/** ensureHandwriting 做完了沒 */
export function isHandwritingReady(id?: string | null): boolean {
  const hand = resolveHandwriting(id);
  if (hand.own) return isOwnHandFontReady(hand.id);
  return !hand.sheet || Boolean(sheets.get(hand.sheet)?.done);
}

/** 給 CSS font-family 用。不給 id 就是預設筆跡（使用者自己寫的便籤用這個）。
 *  其他筆跡在第一次被用到時才載入；載好前、和它沒有的字，用落雁體。 */
export function handwritingFontFamily(id?: string | null): string {
  const hand = resolveHandwriting(id);
  const base = HANDWRITINGS[0].family;
  if (hand === HANDWRITINGS[0]) return `${base}, var(--float-heading, serif)`;
  void ensureHandwriting(hand.id);
  return `${hand.family}, ${base}, var(--float-heading, serif)`;
}

/** 某個角色的筆跡字族；角色不在了用預設。 */
export function characterHandwritingFamily(character?: string | Pick<Character, "handwriting"> | null): string {
  const found = typeof character === "string" ? loadCharacters().find(item => item.id === character) : character;
  return handwritingFontFamily(found?.handwriting);
}
