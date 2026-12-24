// lib/worldbook-delete-backup.ts — 世界書多選刪除：先存一份再刪，刪錯可以復原。
// - 書整本存（內容、分組、整本開關），另記它掛在哪些地方：打開套用規則頁時會清掉已刪書的綁定，復原要能掛回去
// - 只留最近 3 次；寫不進去就一本都不刪
import type { BindingConfig, BindingSlot, WorldBookConfig } from "./settings-types";
import { CONTENT_APP_LABELS } from "./settings-types";
import { kvGet, kvRemove, kvSet, kvSetAsync } from "./kv-db";
import { loadBindingConfig, loadWorldBooks, saveBindingConfig, saveWorldBooks } from "./settings-storage";
import { loadCharacters } from "./character-storage";

export const WORLD_BOOK_DELETE_KEY = "float_worldbook_delete_v1";
export const WORLD_BOOK_DELETE_KEEP = 3;

/** 綁定的位置：全域、某個 App、某個角色、某個角色的某個 App */
type SlotRef = { characterId?: string; appId?: string };
type BindingRecord = SlotRef & { bookId: string; index: number; mode?: BindingSlot["worldBookMode"] };
export type WorldBookDeleteRecord = {
  id: string;
  at: string;
  books: Array<{ index: number; book: WorldBookConfig }>;
  bindings: BindingRecord[];
};

export function loadWorldBookDeleteRecords(): WorldBookDeleteRecord[] {
  try {
    const parsed: unknown = JSON.parse(kvGet(WORLD_BOOK_DELETE_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed as WorldBookDeleteRecord[] : [];
  } catch {
    return [];
  }
}

function eachSlot(config: BindingConfig): Array<{ ref: SlotRef; slot: BindingSlot }> {
  const out: Array<{ ref: SlotRef; slot: BindingSlot }> = [{ ref: {}, slot: config.globalDefaults }];
  for (const [appId, slot] of Object.entries(config.appDefaults ?? {})) if (slot) out.push({ ref: { appId }, slot });
  for (const { characterId, defaults, appOverrides } of config.characterBindings) {
    out.push({ ref: { characterId }, slot: defaults });
    for (const [appId, slot] of Object.entries(appOverrides ?? {})) if (slot) out.push({ ref: { characterId, appId }, slot });
  }
  return out;
}

export function findWorldBookBindings(config: BindingConfig, bookIds: ReadonlySet<string>): BindingRecord[] {
  return eachSlot(config).flatMap(({ ref, slot }) => (slot.worldBookIds ?? []).flatMap((bookId, index) =>
    bookIds.has(bookId) ? [{ ...ref, bookId, index, ...(slot.worldBookMode ? { mode: slot.worldBookMode } : {}) }] : []));
}

/** 給確認框看：這本書掛在哪裡（不重複） */
export function describeWorldBookBindings(bookId: string): string[] {
  const names = new Map(loadCharacters().map(character => [character.id, character.name]));
  const labels = findWorldBookBindings(loadBindingConfig(), new Set([bookId])).flatMap(({ characterId, appId }) => {
    const app = appId ? (CONTENT_APP_LABELS as Record<string, string>)[appId] ?? appId : "";
    if (!characterId) return [app ? `所有角色的${app}` : "全域預設"];
    const name = names.get(characterId);
    return name ? [app ? `${name}的${app}` : name] : [];
  });
  return [...new Set(labels)];
}

/** 刪這幾本。先備份，寫不進去就丟錯、一本都不刪；回傳剩下的書。 */
export async function deleteWorldBooks(bookIds: readonly string[], write: typeof kvSetAsync = kvSetAsync): Promise<{ remaining: WorldBookConfig[]; record: WorldBookDeleteRecord | null }> {
  const ids = new Set(bookIds);
  const picked = loadWorldBooks().flatMap((book, index) => (ids.has(book.id) ? [{ index, book }] : []));
  if (picked.length === 0) return { remaining: loadWorldBooks(), record: null };
  const now = Date.now();
  const record: WorldBookDeleteRecord = {
    id: `wbdel_${now}_${Math.random().toString(36).slice(2, 8)}`,
    at: new Date(now).toISOString(),
    books: picked,
    bindings: findWorldBookBindings(loadBindingConfig(), ids),
  };
  const previous = kvGet(WORLD_BOOK_DELETE_KEY);
  try {
    await write(WORLD_BOOK_DELETE_KEY, JSON.stringify([...loadWorldBookDeleteRecords(), record].slice(-WORLD_BOOK_DELETE_KEEP)));
  } catch (error) {
    if (previous === null) kvRemove(WORLD_BOOK_DELETE_KEY);
    else kvSet(WORLD_BOOK_DELETE_KEY, previous);
    throw error;
  }
  const remaining = loadWorldBooks().filter(book => !ids.has(book.id));
  saveWorldBooks(remaining);
  return { remaining, record };
}

/** 綁定掛回去；角色已經不在的略過，還掛著的不重複加。 */
export function restoreBindings(config: BindingConfig, records: readonly BindingRecord[], characterIds: ReadonlySet<string>): BindingConfig {
  const next = JSON.parse(JSON.stringify(config)) as BindingConfig;
  for (const { characterId, appId, bookId, index, mode } of records) {
    if (characterId && !characterIds.has(characterId)) continue;
    let slot: BindingSlot;
    if (characterId) {
      let binding = next.characterBindings.find(item => item.characterId === characterId);
      if (!binding) next.characterBindings.push(binding = { characterId, defaults: {}, appOverrides: {} });
      slot = appId ? (binding.appOverrides[appId] ??= {}) : binding.defaults;
    } else {
      slot = appId ? ((next.appDefaults ??= {})[appId] ??= {}) : next.globalDefaults;
    }
    const list = slot.worldBookIds ?? [];
    if (list.includes(bookId)) continue;
    if (list.length === 0 && mode && !slot.worldBookMode) slot.worldBookMode = mode;
    slot.worldBookIds = [...list.slice(0, index), bookId, ...list.slice(index)];
  }
  return next;
}

/** 復原那一次刪除：書放回原位、綁定掛回去。同 id 的書已經在（例如匯入過備份）就保留現在的。 */
export function restoreWorldBooks(recordId: string): { books: WorldBookConfig[]; restored: number } {
  const records = loadWorldBookDeleteRecords();
  const record = records.find(item => item.id === recordId);
  const books = loadWorldBooks();
  if (!record) return { books, restored: 0 };
  let restored = 0;
  for (const { index, book } of [...record.books].sort((a, b) => a.index - b.index)) {
    if (books.some(item => item.id === book.id)) continue;
    books.splice(Math.min(index, books.length), 0, book);
    restored++;
  }
  saveWorldBooks(books);
  saveBindingConfig(restoreBindings(loadBindingConfig(), record.bindings, new Set(loadCharacters().map(character => character.id))));
  kvSet(WORLD_BOOK_DELETE_KEY, JSON.stringify(records.filter(item => item.id !== record.id)));
  return { books, restored };
}
