/**
 * SillyTavern 世界書（lorebook）轉成 Float 世界書。純函式，不碰儲存。
 * 支援兩種形狀：
 *  1. 獨立匯出：{ entries: { "<uid>": { key[], keysecondary[], selectiveLogic, ... } } }
 *  2. 角色卡內嵌的 character_book：{ entries: [ { keys[], secondary_keys[], insertion_order, enabled, extensions{} } ] }
 * 角色卡本身不收（見 lib/mixology/transfer.ts 的拒收邏輯），這裡只處理世界書。
 */
import type { WorldBookConfig, WorldBookEntry } from "./settings-types";
import { sanitizeWorldBookScenes } from "./worldbook-scenes";

type Rec = Record<string, unknown>;

/** 酒館沒有「使用場合」欄位；Float 匯出酒館格式時把它放進條目的 extensions。 */
export const FLOAT_SCENES_EXT = "float_scenes";
const FLOAT_KEY_EXT = "float_key";
const FLOAT_USE_REGEX_EXT = "float_use_regex";
const FLOAT_POSITION_EXT = "float_position";
const FLOAT_POSITION_NAMES = new Set(["before_char", "after_char", "before_em", "after_em", "before_an", "after_an"]);
/** Float 文字位置 → 酒館數字位置（0 角色前、1 角色後、2/3 作者註前後、5/6 範例前後）。 */
const FLOAT_TO_ST_POSITION: Record<string, number> = { before_char: 0, after_char: 1, before_an: 2, after_an: 3, before_em: 5, after_em: 6 };

const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

/** 酒館專有、Float 自家匯出不會出現的條目欄位。 */
const ST_ENTRY_MARKERS = ["keysecondary", "secondary_keys", "selectiveLogic", "extensions", "vectorized", "characterFilter", "keys"];

/** 依形狀判斷是否為酒館世界書（字典式 entries 一定是酒館；陣列式要看條目欄位）。 */
export function isSillyTavernWorldBook(obj: unknown): boolean {
    if (!isRec(obj)) return false;
    const entries = obj.entries;
    if (isRec(entries)) return true;
    if (Array.isArray(entries)) {
        return entries.some((e) => isRec(e) && (Array.isArray(e.key) || ST_ENTRY_MARKERS.some((f) => f in e)));
    }
    return false;
}

function toKeyList(v: unknown): string[] {
    if (Array.isArray(v)) return v.map((k) => String(k ?? "").trim()).filter(Boolean);
    if (typeof v === "string") return v.split(/[,，、]/).map((k) => k.trim()).filter(Boolean);
    return [];
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SLASH_REGEX = /^\/(.+)\/([a-z]*)$/;

/** 酒館的 /pattern/flags 鍵：任一把是正規式就整條改用正規式，其餘關鍵字跳脫成字面。 */
function joinKeys(keys: string[]): { key: string; useRegex: boolean } {
    const anyRegex = keys.some((k) => SLASH_REGEX.test(k));
    if (!anyRegex) return { key: keys.join(","), useRegex: false };
    return {
        key: keys.map((k) => { const m = SLASH_REGEX.exec(k); return m ? m[1] : escapeRegExp(k); }).join(","),
        useRegex: true,
    };
}

const POSITION_NAMES: Record<string, number> = { before_char: 0, after_char: 1 };

function num(v: unknown): number | undefined {
    if (v === null || v === undefined || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
}

function convertEntry(raw: Rec, fallbackUid: string): WorldBookEntry {
    const ext: Rec = isRec(raw.extensions) ? raw.extensions : {};
    const pick = (...names: string[]): unknown => {
        for (const n of names) { if (raw[n] !== undefined && raw[n] !== null) return raw[n]; }
        for (const n of names) { if (ext[n] !== undefined && ext[n] !== null) return ext[n]; }
        return undefined;
    };

    const primary = joinKeys(toKeyList(raw.key ?? raw.keys));
    const secondary = toKeyList(raw.keysecondary ?? raw.secondary_keys);
    const selective = raw.selective !== undefined ? !!raw.selective : secondary.length > 0;

    let position: number = 0;
    const rawPos = pick("position");
    if (typeof rawPos === "string") position = POSITION_NAMES[rawPos] ?? num(rawPos) ?? 0;
    else if (typeof rawPos === "number") position = rawPos;

    const useProbability = pick("useProbability");
    const probability = num(pick("probability"));
    const disabled = raw.disable !== undefined ? !!raw.disable : raw.enabled === false;

    const entry: WorldBookEntry = {
        uid: raw.uid !== undefined ? String(raw.uid) : raw.id !== undefined ? String(raw.id) : fallbackUid,
        key: primary.key,
        content: String(raw.content ?? ""),
        comment: String(raw.comment ?? raw.name ?? ""),
        // Float 自家格式的 use_regex 欄位（關鍵字本身就是正規式、沒有 /…/ 包起來）也認
        use_regex: primary.useRegex || raw.use_regex === true,
        disable: disabled,
        constant: !!raw.constant,
        position,
        depth: num(pick("depth")) ?? 4,
        probability: probability ?? 100,
        useProbability: useProbability !== undefined ? !!useProbability : (probability !== undefined && probability < 100),
        role: num(pick("role")) ?? 0,
        insertion_order: num(raw.order ?? raw.insertion_order) ?? 100,
    };

    if (selective && secondary.length > 0) {
        const sec = joinKeys(secondary);
        entry.keySecondary = sec.key;
        entry.keySecondaryRegex = sec.useRegex;
        const logic = num(pick("selectiveLogic"));
        entry.keyLogic = logic !== undefined && logic >= 0 && logic <= 3 ? logic : 0;
    }
    const scanDepth = num(pick("scanDepth", "scan_depth"));
    if (scanDepth !== undefined && scanDepth > 0) entry.scanDepth = Math.floor(scanDepth);
    const caseSensitive = pick("caseSensitive", "case_sensitive");
    if (caseSensitive === true) entry.caseSensitive = true;
    const wholeWords = pick("matchWholeWords", "match_whole_words");
    if (wholeWords === true) entry.matchWholeWords = true;
    const excludeRecursion = pick("excludeRecursion", "exclude_recursion");
    if (typeof excludeRecursion === "boolean") entry.excludeRecursion = excludeRecursion;
    const preventRecursion = pick("preventRecursion", "prevent_recursion");
    if (typeof preventRecursion === "boolean") entry.preventRecursion = preventRecursion;
    // Float 的使用場合：酒館沒有對應欄位，匯出時放在 extensions.float_scenes
    const scenes = sanitizeWorldBookScenes(raw.scenes ?? ext[FLOAT_SCENES_EXT]);
    if (scenes) entry.scenes = scenes;
    // Float 匯出時另存的原樣欄位（正則關鍵字的旗標、文字型位置）優先，來回不走樣
    if (typeof ext[FLOAT_KEY_EXT] === "string") {
        entry.key = ext[FLOAT_KEY_EXT] as string;
        entry.use_regex = ext[FLOAT_USE_REGEX_EXT] === true;
    }
    if (typeof ext[FLOAT_POSITION_EXT] === "string" && FLOAT_POSITION_NAMES.has(ext[FLOAT_POSITION_EXT] as string)) {
        entry.position = ext[FLOAT_POSITION_EXT] as WorldBookEntry["position"];
    }
    return entry;
}

/** 轉換；形狀不符回傳 null。fallbackName：檔案沒有 name 時用（通常是檔名）。 */
export function convertSillyTavernWorldBook(
    obj: unknown,
    fallbackName: string,
    makeBook: (name: string) => WorldBookConfig,
    makeUid: () => string,
): WorldBookConfig | null {
    if (!isSillyTavernWorldBook(obj)) return null;
    const root = obj as Rec;
    const rawEntries = Array.isArray(root.entries) ? root.entries : Object.values(root.entries as Rec);
    const name = typeof root.name === "string" && root.name.trim() ? root.name.trim() : fallbackName;
    const book = makeBook(name);
    if (typeof root.description === "string") book.description = root.description;
    book.entries = rawEntries.filter(isRec).map((e) => convertEntry(e, makeUid()));
    return book;
}

/** 正規式關鍵字只認半形逗號；一般關鍵字的全形逗號、頓號也算分隔（和觸發比對一致）。 */
const splitKeys = (s: string | undefined, regex = false): string[] => (s ?? "").split(regex ? "," : /[,，、]/).map(k => k.trim()).filter(Boolean);
const toStKeys = (keys: string[], regex: boolean): string[] =>
    regex ? keys.map(k => (SLASH_REGEX.test(k) ? k : `/${k}/`)) : keys;

/**
 * Float 世界書 → 酒館獨立世界書（{ entries: { "<uid>": {...} } }）。純函式。
 * 酒館沒有的欄位（使用場合、文字型位置、正則關鍵字原文）放進每條的 extensions，
 * 再用 convertSillyTavernWorldBook 匯回 Float 時會還原。
 */
export function toSillyTavernWorldBook(book: WorldBookConfig): Rec {
    const entries: Rec = {};
    (book.entries || []).forEach((entry, index) => {
        const secondary = splitKeys(entry.keySecondary, !!entry.keySecondaryRegex);
        const position = typeof entry.position === "string" ? (FLOAT_TO_ST_POSITION[entry.position] ?? 0) : entry.position;
        const extensions: Rec = {
            position,
            depth: entry.depth ?? 4,
            role: entry.role ?? 0,
            probability: entry.probability ?? 100,
            useProbability: !!entry.useProbability,
            selectiveLogic: entry.keyLogic ?? 0,
            ...(entry.scanDepth ? { scan_depth: entry.scanDepth } : {}),
            ...(entry.caseSensitive ? { case_sensitive: true } : {}),
            ...(entry.matchWholeWords ? { match_whole_words: true } : {}),
            ...(entry.excludeRecursion !== undefined ? { exclude_recursion: entry.excludeRecursion } : {}),
            ...(entry.preventRecursion !== undefined ? { prevent_recursion: entry.preventRecursion } : {}),
        };
        if (entry.scenes && entry.scenes.length > 0) extensions[FLOAT_SCENES_EXT] = [...entry.scenes];
        if (entry.use_regex) { extensions[FLOAT_KEY_EXT] = entry.key; extensions[FLOAT_USE_REGEX_EXT] = true; }
        if (typeof entry.position === "string") extensions[FLOAT_POSITION_EXT] = entry.position;
        entries[String(index)] = {
            uid: index,
            key: toStKeys(splitKeys(entry.key, entry.use_regex), entry.use_regex),
            keysecondary: toStKeys(secondary, !!entry.keySecondaryRegex),
            selective: secondary.length > 0,
            selectiveLogic: entry.keyLogic ?? 0,
            comment: entry.comment ?? "",
            content: entry.content ?? "",
            constant: !!entry.constant,
            disable: !!entry.disable,
            order: entry.insertion_order ?? 100,
            position,
            depth: entry.depth ?? 4,
            role: entry.role ?? 0,
            probability: entry.probability ?? 100,
            useProbability: !!entry.useProbability,
            scanDepth: entry.scanDepth ?? null,
            caseSensitive: entry.caseSensitive ? true : null,
            matchWholeWords: entry.matchWholeWords ? true : null,
            ...(entry.excludeRecursion !== undefined ? { excludeRecursion: entry.excludeRecursion } : {}),
            ...(entry.preventRecursion !== undefined ? { preventRecursion: entry.preventRecursion } : {}),
            extensions,
        };
    });
    return { name: book.name, description: book.description ?? "", entries };
}
