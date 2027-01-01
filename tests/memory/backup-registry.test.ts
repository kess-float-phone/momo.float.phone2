import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { BACKUP_EXCLUDED_DATABASES, BACKUP_EXCLUDED_KV_KEYS, BACKUP_EXCLUDED_LOCAL_STORAGE_KEYS, DATA_MODULES, UNCLASSIFIED_CACHE_KEYS } from "../../lib/data-management/modules";
import { tryMergeBindings } from "../../lib/data-management/idb";
import { keepExistingMedia, keepExistingMediaInString } from "../../lib/data-management/keep-media";
import { describeImportErrors } from "../../lib/data-management/backup";
import { scanStorage, type ScanKey } from "./helpers/storage-scan";

const scan = scanStorage(resolve(__dirname, "../.."));
const sources = DATA_MODULES.flatMap(module => module.id === "cache" ? [] : module.sources);

function isOwned(item: ScanKey): boolean {
    return sources.some(source => source.type === item.store
        && (source.keys?.includes(item.value) || source.prefixes?.some(prefix => item.value.startsWith(prefix))));
}

test("新增的儲存鍵都要登記：歸到備份模組，或寫明為什麼是快取／不備份", () => {
    assert.ok(scan.keys.length > 200, "掃描器抓不到鍵，先修掃描器");
    const missing = scan.keys.filter(item => !isOwned(item)
        && !(item.value in UNCLASSIFIED_CACHE_KEYS)
        && !BACKUP_EXCLUDED_KV_KEYS.includes(item.value)
        && !BACKUP_EXCLUDED_LOCAL_STORAGE_KEYS.includes(item.value));
    assert.deepEqual([...new Set(missing.map(item => `${item.store} ${item.value}（${item.at}）`))], [],
        "請到 lib/data-management/modules.ts 登記，否則輕量匯出帶不到、清理快取會刪掉");
});

test("每個 IndexedDB 庫都要進備份，或寫明為什麼不用", () => {
    const backedUp = new Set(sources.flatMap(source => source.type === "indexeddb" ? [source.dbName] : []));
    assert.ok(scan.databases.length >= 20);
    assert.deepEqual([...new Set(scan.databases.map(db => db.value))].filter(name => !backedUp.has(name) && !(name in BACKUP_EXCLUDED_DATABASES)), []);
});

// 鍵名是參數傳進來的寫法，掃描器看不出來；實際會用到的鍵已逐一核對過。
// 這裡多出一項時：把鍵名直接寫在呼叫處，或確認鍵已登記後再加進來。
test("掃描器看不懂的寫入只有核對過的這些", () => {
    assert.deepEqual([...new Set(scan.unresolved)].sort(), [
        "components/music/music-app.tsx kvSet(key)",
        "components/phone-character-app.tsx kvSet(worldPanKey(currentWorldId))",
        "lib/api-log-store.ts kvSet(key)",
        "lib/chat-plugin-storage.ts kvSet(key)",
        "lib/custom-app-host-api.ts kvSet(key)",
        "lib/data-management/idb.ts indexedDB.open(dbName)",
        "lib/data-management/idb.ts kvSetAsync(record.key)",
        "lib/data-management/idb.ts window.localStorage.setItem(record.key)",
        "lib/idb-open.ts indexedDB.open(name)",
        "lib/keep-broken-copy.ts kvSet(key)",
        "lib/keep-broken-copy.ts kvSetAsync(copyKey)",
        "lib/keep-unreadable.ts kvSet(store)",
        "lib/kv-db.ts localStorage.setItem(key)",
        "lib/memory-backoff.ts kvSet(key)",
        "lib/memory-links.ts kvSet(key)",
        "lib/memory-links.ts kvSetAsync(key)",
        "lib/mixology/storage.ts kvSet(key)",
        "lib/notewall-memory.ts kvSet(key)",
        "lib/proactive-defaults.ts kvSet(key)",
        "lib/proactive-settle.ts kvSet(key)",
        "lib/tool-executor.ts window.localStorage.setItem(key)",
        "lib/xiaohongshu-memory.ts kvSet(key)",
    ]);
});

test("同一個鍵只歸一個模組；歸了模組的 localStorage 鍵不會又被「清理快取」刪掉", () => {
    const seen = new Map<string, number>();
    for (const source of sources) if (source.type !== "indexeddb") for (const key of source.keys ?? []) seen.set(`${source.type} ${key}`, (seen.get(`${source.type} ${key}`) ?? 0) + 1);
    assert.deepEqual([...seen].filter(([, count]) => count > 1), []);
    const fallback = DATA_MODULES.at(-1)!.sources.find(source => source.type === "localStorage")!;
    assert.ok(fallback.type === "localStorage" && fallback.excludeKeys?.includes("float_brave_search_api_key"));
    // 憑證寫不進資料庫時會暫放 localStorage，兜底來源也不能帶走
    for (const key of BACKUP_EXCLUDED_KV_KEYS) assert.ok(fallback.type === "localStorage" && fallback.excludeKeys?.includes(key));
});

test("不含圖片的備份：手機上原有的圖片、音檔留著，文字照備份", () => {
    const image = "data:image/png;base64,AAAA";
    const audio = new Blob(["song"], { type: "audio/mpeg" });
    const merged = keepExistingMedia(
        { id: "m1", text: "新的", mediaUrl: "", stickers: [{ id: "b", src: "" }, { id: "x", src: "" }], blob: new Blob([]) },
        { id: "m1", text: "舊的", mediaUrl: image, stickers: [{ id: "a", src: "data:image/png;base64,B" }, { id: "b", src: image }], blob: audio },
    ) as Record<string, unknown>;
    assert.equal(merged.text, "新的");
    assert.equal(merged.mediaUrl, image);
    assert.deepEqual(merged.stickers, [{ id: "b", src: image }, { id: "x", src: "" }]);
    assert.equal(merged.blob, audio);
    // 只含最近幾天圖片的備份會整個拿掉欄位
    assert.deepEqual(keepExistingMedia({ id: "p" }, { id: "p", photoUrl: image, note: "x" }), { id: "p", photoUrl: image });
    // 原本是文字、備份是空字串：照備份
    assert.deepEqual(keepExistingMedia({ note: "" }, { note: "有字" }), { note: "" });
    assert.equal(keepExistingMediaInString(JSON.stringify({ dataUrl: "" }), JSON.stringify({ dataUrl: image })), JSON.stringify({ dataUrl: image }));
    assert.equal(keepExistingMediaInString("{ \"a\":1 }", "{}"), "{ \"a\":1 }");
});

test("合併匯入綁定：還沒綁過 API 的新手機整份接回；用過的只補沒綁過的角色", () => {
    const backup = JSON.stringify({ globalDefaults: { apiConfigId: "api1" }, characterBindings: [{ characterId: "a", defaults: { presetId: "p" } }, { characterId: "b", defaults: {} }] });
    assert.equal(tryMergeBindings(JSON.stringify({ globalDefaults: { presetId: "builtin" }, characterBindings: [] }), backup), backup);
    const used = { globalDefaults: { apiConfigId: "mine" }, characterBindings: [{ characterId: "a", defaults: { presetId: "mine" } }] };
    const merged = JSON.parse(tryMergeBindings(JSON.stringify(used), backup)!);
    assert.equal(merged.globalDefaults.apiConfigId, "mine");
    assert.deepEqual(merged.characterBindings, [used.characterBindings[0], { characterId: "b", defaults: {} }]);
    assert.equal(tryMergeBindings(JSON.stringify(merged), backup), null);
    assert.equal(tryMergeBindings("壞掉", backup), null);
});

test("匯入錯誤說人話：空間不夠優先講，其餘列前三項", () => {
    assert.match(describeImportErrors(["AiPhoneChatDB.messages#1: QuotaExceededError: full", "x"]), /手機空間不夠，有 1 筆/);
    assert.match(describeImportErrors(["甲", "乙", "丙", "丁"]), /有 4 項沒有還原：甲；乙；丙……/);
    assert.equal(describeImportErrors([]), "");
});
