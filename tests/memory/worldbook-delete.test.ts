// 世界書多選刪除與復原
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { saveCharacters } from "../../lib/character-storage";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { loadBindingConfig, loadWorldBooks, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import { deleteWorldBooks, describeWorldBookBindings, loadWorldBookDeleteRecords, restoreWorldBooks, WORLD_BOOK_DELETE_KEY } from "../../lib/worldbook-delete-backup";

const write = async (key: string, value: string) => { kvSet(key, value); };
const book = (id: string, over = {}) => ({ id, name: `書${id}`, description: "", createdAt: 1, updatedAt: 1, entries: [{ uid: `${id}-1`, content: "內容" }], ...over });
const BINDINGS = {
    globalDefaults: { worldBookIds: ["b", "a"] },
    appDefaults: { dreams: { worldBookIds: ["c"], worldBookMode: "append" } },
    characterBindings: [{ characterId: "x", defaults: { worldBookIds: ["a"] }, appOverrides: { chat: { worldBookIds: ["b", "c"] } } }, { characterId: "gone", defaults: { worldBookIds: ["a"] }, appOverrides: {} }],
};
function setup() {
    kvRemove(WORLD_BOOK_DELETE_KEY);
    saveCharacters([{ id: "x", name: "夏以晝" }] as never);
    saveWorldBooks([book("a", { groupId: "g", enabled: false }), book("b"), book("c", { groupId: "g" }), book("d")] as never);
    saveBindingConfig(JSON.parse(JSON.stringify({ ...loadBindingConfig(), ...BINDINGS })), false);
}
/** 打開套用規則頁時的清理：已刪的書從綁定拿掉 */
function prune() {
    const alive = new Set(loadWorldBooks().map(item => item.id));
    const clean = (slot: { worldBookIds?: string[] }) => { const ids = slot.worldBookIds?.filter(id => alive.has(id)); if (ids?.length) slot.worldBookIds = ids; else delete slot.worldBookIds; };
    const config = JSON.parse(JSON.stringify(loadBindingConfig()));
    clean(config.globalDefaults); Object.values(config.appDefaults).forEach(slot => clean(slot as never));
    for (const item of config.characterBindings) { clean(item.defaults); Object.values(item.appOverrides).forEach(slot => clean(slot as never)); }
    saveBindingConfig(config, false);
}

test("刪多本再復原：內容、分組、開關、順序、綁定都回來，就算綁定已經被清過", async () => {
    setup();
    const before = JSON.stringify(loadWorldBooks());
    const { remaining, record } = await deleteWorldBooks(["a", "c"], write);
    assert.deepEqual(remaining.map(item => item.id), ["b", "d"]);
    prune();
    const { restored } = restoreWorldBooks(record!.id);
    assert.equal(restored, 2);
    assert.equal(JSON.stringify(loadWorldBooks()), before);
    const config = loadBindingConfig();
    assert.deepEqual(config.globalDefaults.worldBookIds, ["b", "a"]);
    assert.deepEqual(config.appDefaults?.dreams, { worldBookIds: ["c"], worldBookMode: "append" });
    const x = config.characterBindings.find(item => item.characterId === "x")!;
    assert.deepEqual([x.defaults.worldBookIds, x.appOverrides.chat?.worldBookIds], [["a"], ["b", "c"]]);
    assert.equal(loadWorldBookDeleteRecords().length, 0);
});

test("綁定沒被清過時復原不會重複；同一本已經在就不覆蓋", async () => {
    setup();
    const { record } = await deleteWorldBooks(["a"], write);
    saveWorldBooks([...loadWorldBooks(), book("a", { name: "匯回來的" })] as never);
    assert.equal(restoreWorldBooks(record!.id).restored, 0);
    assert.equal(loadWorldBooks().find(item => item.id === "a")?.name, "匯回來的");
    assert.deepEqual(loadBindingConfig().globalDefaults.worldBookIds, ["b", "a"]);
});

test("確認框看得到掛在哪裡；已刪的角色不列", () => {
    setup();
    assert.deepEqual(describeWorldBookBindings("a"), ["全域預設", "夏以晝"]);
    assert.deepEqual(describeWorldBookBindings("c"), ["所有角色的夢境劇場", "夏以晝的聊天"]);
    assert.deepEqual(describeWorldBookBindings("d"), []);
});

test("備份寫不進去：一本都不刪，也沒有假的復原紀錄", async () => {
    setup();
    await assert.rejects(deleteWorldBooks(["a"], async () => { throw new Error("滿了"); }));
    assert.equal(loadWorldBooks().length, 4);
    assert.equal(kvGet(WORLD_BOOK_DELETE_KEY), null);
});

test("只留最近 3 次", async () => {
    setup();
    for (const id of ["a", "b", "c", "d"]) await deleteWorldBooks([id], write);
    assert.deepEqual(loadWorldBookDeleteRecords().map(item => item.books[0].book.id), ["b", "c", "d"]);
});
