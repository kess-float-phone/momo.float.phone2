// lib/proactive-defaults.ts — 「主動功能」新角色預設全關。
// 存角色時認出新來的，把每一項寫成關；更新前就在的角色，照當時的樣子寫成明確的開或關。
// 存角色每次都會經過這裡，所以只靠 kv，不把各功能載進來；開關的意思仍由各功能自己讀。
// 打電話、隨機找你、群聊後私下找、經期關心、心情評估、錢包本來就是沒開過就關，不用寫。
// 完全沒有紀錄的只剩從舊備份還原的角色，照舊當作開，下次打開 Float 時寫明。
import { kvGet, kvSet } from "./kv-db";
import { GENERATED_NPC_TAG, isAutoPostEnabled, normalizeAutoPostFields, type MomentsAutoPostSettings } from "./moments-autopost";

type Who = { id: string; tags?: string[] };
type Rec = Record<string, unknown>;

export const PROACTIVE_SWITCH_KEYS = {
  invite: "float_invite_prefs_v1",
  letter: "float_his_letters_v1",
  said: "float_said_wake_v1",
  schedule: "float_auto_schedule_prefs_v1",
  voice: "float_voice_sometimes_v1",
  moments: "ai_phone_moments_config_v1",
  diary: "ai_phone_diary_entry_timer_settings_v1",
} as const;
const KEYS = PROACTIVE_SWITCH_KEYS;
/** 這幾項沒設過就是開，主動約你沒設過是 5 天 */
const INVITE_DAYS = 5;

/** 沒存過、讀不出來是 null */
function read(key: string): Rec | null {
  try {
    const saved: unknown = JSON.parse(kvGet(key) ?? "null");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Rec : null;
  } catch { return null; }
}
const save = (key: string, value: Rec): void => kvSet(key, JSON.stringify(value));
const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
const posts = (raw: Rec, people: readonly Who[]) => normalizeAutoPostFields({ ...raw }, raw, id => Boolean(people.find(item => item.id === id)?.tags?.includes(GENERATED_NPC_TAG))) as Rec & MomentsAutoPostSettings;
const isOpenDiary = (diary: Rec | null): diary is Rec => diary !== null && ids(diary.characterIds).length === 0;

/** 已經有明確的值：每一項都是一起寫的，看其中一項就好 */
const settled = (): (id: string) => boolean => { const own = read(KEYS.schedule) ?? {}; return id => typeof own[id] === "boolean"; };

/** 「自己傳語音」比其他項晚加，其他項寫明過的人也可能還沒有這一項，所以單獨看 */
const voiceUnset = (people: readonly string[]): string[] => { const own = read(KEYS.voice) ?? {}; return people.filter(id => typeof own[id] !== "boolean"); };
const writeVoice = (people: readonly string[], on: boolean): void => save(KEYS.voice, { ...read(KEYS.voice), ...Object.fromEntries(people.map(id => [id, on])) });

/** 沒有明確值的才寫；on：照現在的樣子，false：全部關 */
function writeSwitches(people: readonly string[], on: boolean): void {
  const invite = read(KEYS.invite) ?? {}, letter = read(KEYS.letter) ?? {}, said = read(KEYS.said) ?? {}, schedule = read(KEYS.schedule) ?? {};
  const off = ids(said.off), open = ids(said.on);
  for (const id of people) {
    if (!on || typeof invite[id] !== "number") invite[id] = on ? INVITE_DAYS : 0;
    const pref = (letter[id] ?? {}) as Rec;
    letter[id] = { ...pref, off: !on || pref.off === true };
    if (!on) { if (!off.includes(id)) off.push(id); } else if (!off.includes(id) && !open.includes(id)) open.push(id);
    if (!on || typeof schedule[id] !== "boolean") schedule[id] = on;
  }
  save(KEYS.invite, invite); save(KEYS.letter, letter); save(KEYS.said, { ...said, off, on: open });
  save(KEYS.schedule, schedule); // 放最後：有這一項就代表前面都寫好了
}

/** 存角色之後叫：這次才出現的都關。覆蓋匯入沿用原本的編號，不算新的 */
export function turnOffNewCharacters(before: readonly Who[], after: readonly Who[]): void {
  if (!Array.isArray(after)) return;
  const had = new Set(before.map(item => item.id)), known = settled();
  const fresh = after.map(item => item.id).filter(id => !had.has(id) && !known(id));
  if (!fresh.length) return;
  const moments = read(KEYS.moments), diary = read(KEYS.diary);
  // 舊設定是「沒停用的都自動發」「名單空白＝全部」時，也不能把他算進去
  if (moments) {
    const config = posts(moments, after);
    save(KEYS.moments, { ...config, autoPostDisabledCharacterIds: [...new Set([...config.autoPostDisabledCharacterIds, ...fresh])] });
  }
  if (isOpenDiary(diary)) save(KEYS.diary, { ...diary, skipIds: [...new Set([...ids(diary.skipIds), ...fresh])] });
  writeVoice(fresh, false);
  writeSwitches(fresh, false);
}

/** 還有沒寫明的：沒有就不用載入各功能來比對 */
export function needsSettling(people: readonly Who[]): boolean {
  if (!people.length) return false;
  const known = settled(), moments = read(KEYS.moments), diary = read(KEYS.diary);
  return people.some(item => !known(item.id)) || voiceUnset(people.map(item => item.id)).length > 0 || Boolean(moments && posts(moments, people).autoPostDefaultOn) || Boolean(diary?.enabled === true && isOpenDiary(diary));
}

/** 把現有角色現在的樣子寫成明確的開或關 */
export function settleSwitches(people: readonly Who[]): void {
  const known = settled(), moments = read(KEYS.moments), diary = read(KEYS.diary), all = people.map(item => item.id);
  if (moments) {
    const config = posts(moments, people);
    if (config.autoPostDefaultOn) save(KEYS.moments, { ...config, autoPostDefaultOn: false, autoPostEnabledCharacterIds: all.filter(id => isAutoPostEnabled(config, id)) });
  }
  if (diary?.enabled === true && isOpenDiary(diary)) {
    const skip = ids(diary.skipIds), writers = all.filter(id => !skip.includes(id));
    save(KEYS.diary, { ...diary, enabled: writers.length > 0, characterIds: writers });
  }
  const quiet = voiceUnset(all);
  if (quiet.length) writeVoice(quiet, true);
  const rest = all.filter(id => !known(id));
  if (rest.length) writeSwitches(rest, true);
}
