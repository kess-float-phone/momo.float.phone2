// lib/character-worldbook-transfer.ts
// 角色卡連同掛載的世界書一起匯出／匯入。
// 匯出：把這個角色自己綁的世界書（角色預設＋各 App 專屬）整本放進卡的 worldBooks 欄位，記下綁在哪裡。
// 匯入：逐本建立世界書再綁回角色；同名且內容一樣就沿用既有那本，同名但內容不同另存「名稱（2）」，
// 既有的世界書與綁定一律不覆蓋、不刪除。沒有 worldBooks 欄位的舊卡照舊匯入。

import { uniqueCopyName, normalizeImportName } from "./batch-import";
import {
    loadBindingConfig,
    loadWorldBooks,
    parseWorldBookFromJson,
    saveBindingConfig,
    saveWorldBooks,
} from "./settings-storage";
import type { BindingConfig, BindingSlot, CharacterBinding, WorldBookConfig, WorldBookEntry } from "./settings-types";

/** 卡裡的一本世界書：Float 自家格式的書＋綁定位置。 */
export type CardWorldBook = {
    name: string;
    description?: string;
    enabled?: boolean;
    entries: WorldBookEntry[];
    /** appendApps：這幾個 App 的專屬世界書是「加掛」（角色預設照讀）；沒有就是取代。 */
    bind: { defaults: boolean; apps: string[]; appendApps?: string[] };
};

const MAX_CARD_BOOKS = 30;
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** 這個角色自己綁的世界書（不含全域與 App 共用預設），供匯出角色卡用。 */
export function collectCharacterWorldBooks(
    characterId: string,
    config: BindingConfig = loadBindingConfig(),
    allBooks: WorldBookConfig[] = loadWorldBooks(),
): CardWorldBook[] {
    const binding = config.characterBindings.find(b => b.characterId === characterId);
    if (!binding) return [];
    const bindMap = new Map<string, CardWorldBook["bind"]>();
    const mark = (id: string) => {
        let bind = bindMap.get(id);
        if (!bind) { bind = { defaults: false, apps: [] }; bindMap.set(id, bind); }
        return bind;
    };
    for (const id of binding.defaults?.worldBookIds ?? []) mark(id).defaults = true;
    for (const [appId, slot] of Object.entries(binding.appOverrides ?? {})) {
        for (const id of slot?.worldBookIds ?? []) {
            const bind = mark(id);
            if (!bind.apps.includes(appId)) bind.apps.push(appId);
            if (slot?.worldBookMode === "append" && !bind.appendApps?.includes(appId)) bind.appendApps = [...(bind.appendApps ?? []), appId];
        }
    }
    const out: CardWorldBook[] = [];
    for (const [id, bind] of bindMap) {
        const book = allBooks.find(b => b.id === id);
        if (!book) continue;
        out.push({
            name: book.name,
            ...(book.description ? { description: book.description } : {}),
            ...(book.enabled === false ? { enabled: false } : {}),
            entries: (book.entries || []).map(entry => ({ ...entry })),
            bind,
        });
    }
    return out;
}

/** 從角色卡 JSON 讀出世界書；沒有或格式不對回傳空陣列（不影響角色本身匯入）。 */
export function readCardWorldBooks(cardJson: string | null): CardWorldBook[] {
    if (!cardJson) return [];
    let obj: unknown;
    try { obj = JSON.parse(cardJson); } catch { return []; }
    if (!isRec(obj)) return [];
    const src = isRec(obj.data) && Array.isArray(obj.data.worldBooks) ? obj.data : obj;
    if (!Array.isArray(src.worldBooks)) return [];
    const out: CardWorldBook[] = [];
    for (const raw of src.worldBooks.slice(0, MAX_CARD_BOOKS)) {
        if (!isRec(raw) || !Array.isArray(raw.entries)) continue;
        // 條目沿用世界書匯入的同一套解析（含進階欄位與使用場合）
        let parsed: WorldBookConfig | null = null;
        try {
            parsed = parseWorldBookFromJson(JSON.stringify({
                name: typeof raw.name === "string" ? raw.name : "",
                description: raw.description,
                enabled: raw.enabled,
                entries: raw.entries,
            }), "角色卡世界書");
        } catch { parsed = null; }
        if (!parsed) continue;
        const bindRaw = isRec(raw.bind) ? raw.bind : {};
        const apps = Array.isArray(bindRaw.apps)
            ? [...new Set(bindRaw.apps.filter((a): a is string => typeof a === "string" && a.length > 0 && a.length <= 80))]
            : [];
        const defaults = bindRaw.defaults === true || (bindRaw.defaults === undefined && apps.length === 0);
        const appendApps = Array.isArray(bindRaw.appendApps)
            ? [...new Set(bindRaw.appendApps.filter((a): a is string => typeof a === "string" && apps.includes(a)))]
            : [];
        out.push({
            name: parsed.name,
            ...(parsed.description ? { description: parsed.description } : {}),
            ...(parsed.enabled === false ? { enabled: false } : {}),
            entries: parsed.entries,
            bind: { defaults, apps, ...(appendApps.length > 0 ? { appendApps } : {}) },
        });
    }
    return out;
}

/** 實際生效的觸發機率：沒開機率或填 100 以上都算一定觸發，免得同一本書因預設值寫法不同被當成不一樣。 */
function effectiveProbability(e: WorldBookEntry): number {
    return e.useProbability && typeof e.probability === "number" && e.probability < 100 ? Math.max(0, e.probability) : 100;
}

/** 比對內容用的指紋：只看會影響注入的欄位（含機率、插入角色、比對方式），不看 uid。 */
function entriesSignature(entries: WorldBookEntry[]): string {
    return JSON.stringify((entries || []).map(e => [
        e.key, e.content, e.comment, !!e.use_regex, !!e.disable, !!e.constant, e.position, e.depth ?? null,
        e.insertion_order, e.keySecondary ?? "", e.keyLogic ?? 0, e.scanDepth ?? 0, e.scenes ?? null,
        effectiveProbability(e), e.role ?? 0, !!e.keySecondaryRegex, !!e.caseSensitive, !!e.matchWholeWords,
        e.excludeRecursion ?? null, e.preventRecursion ?? null,
    ]));
}

export type RestoreWorldBooksResult = { created: number; reused: number; bookIds: string[] };

/**
 * 把卡裡的世界書建立起來並綁回角色。純資料版本：傳入現況，回傳新現況，不碰儲存。
 * makeId 由呼叫端提供（正式路徑用 createWorldBook 的 id）。
 */
export function planRestoreCharacterWorldBooks(
    characterId: string,
    cardBooks: CardWorldBook[],
    books: WorldBookConfig[],
    config: BindingConfig,
    makeBook: (name: string) => WorldBookConfig,
): { books: WorldBookConfig[]; config: BindingConfig; result: RestoreWorldBooksResult } {
    const nextBooks = [...books];
    const result: RestoreWorldBooksResult = { created: 0, reused: 0, bookIds: [] };
    const defaultsAdd: string[] = [];
    const appAdd = new Map<string, string[]>();
    const appendApps = new Set<string>();

    for (const card of cardBooks) {
        const key = normalizeImportName(card.name);
        const sig = entriesSignature(card.entries);
        const same = nextBooks.find(b => normalizeImportName(b.name) === key && entriesSignature(b.entries) === sig);
        let id: string;
        if (same) {
            id = same.id;
            result.reused++;
        } else {
            const taken = nextBooks.some(b => normalizeImportName(b.name) === key);
            const book = makeBook(taken ? uniqueCopyName(card.name, nextBooks.map(b => b.name)) : (card.name.trim() || "角色卡世界書"));
            book.description = card.description ?? "";
            if (card.enabled === false) book.enabled = false;
            book.entries = card.entries.map(entry => ({ ...entry }));
            nextBooks.unshift(book);
            id = book.id;
            result.created++;
        }
        result.bookIds.push(id);
        if (card.bind.defaults) defaultsAdd.push(id);
        for (const appId of card.bind.apps) appAdd.set(appId, [...(appAdd.get(appId) ?? []), id]);
        for (const appId of card.bind.appendApps ?? []) appendApps.add(appId);
    }

    if (result.bookIds.length === 0) return { books, config, result };

    const merge = (current: string[] | undefined, add: string[]): string[] | undefined => {
        const merged = [...new Set([...(current ?? []), ...add])];
        return merged.length > 0 ? merged : undefined;
    };
    const bindings = [...config.characterBindings];
    const idx = bindings.findIndex(b => b.characterId === characterId);
    const base: CharacterBinding = idx >= 0 ? bindings[idx] : { characterId, defaults: {}, appOverrides: {} };
    const defaults: BindingSlot = { ...base.defaults };
    if (defaultsAdd.length > 0) defaults.worldBookIds = merge(defaults.worldBookIds, defaultsAdd);
    const appOverrides = { ...(base.appOverrides ?? {}) };
    for (const [appId, add] of appAdd) {
        const slot = appOverrides[appId];
        // 既有角色（覆蓋匯入）的這個 App 原本沒有專屬世界書時，先帶上它原本的預設書，避免新綁的書把預設蓋掉；
        // 新角色照卡上的綁法還原。
        // 加掛的 App 本來就會讀角色預設，不必把預設書抄進來。
        const hadOwn = slot?.worldBookIds && slot.worldBookIds.length > 0;
        const append = appendApps.has(appId) && !(hadOwn && slot?.worldBookMode !== "append");
        const current = hadOwn ? slot!.worldBookIds : idx >= 0 && !append ? base.defaults?.worldBookIds : undefined;
        appOverrides[appId] = { ...(slot ?? {}), worldBookIds: merge(current, add), ...(append ? { worldBookMode: "append" as const } : {}) };
    }
    const nextBinding: CharacterBinding = { ...base, defaults, appOverrides };
    if (idx >= 0) bindings[idx] = nextBinding; else bindings.push(nextBinding);
    return { books: nextBooks, config: { ...config, characterBindings: bindings }, result };
}

/** 正式路徑：讀現況、建立世界書、綁回角色、各寫入一次。 */
export function restoreCharacterWorldBooks(
    characterId: string,
    cardBooks: CardWorldBook[],
    makeBook: (name: string) => WorldBookConfig,
): RestoreWorldBooksResult {
    if (cardBooks.length === 0) return { created: 0, reused: 0, bookIds: [] };
    const plan = planRestoreCharacterWorldBooks(characterId, cardBooks, loadWorldBooks(), loadBindingConfig(), makeBook);
    if (plan.result.created > 0) saveWorldBooks(plan.books);
    if (plan.result.bookIds.length > 0) saveBindingConfig(plan.config);
    return plan.result;
}
