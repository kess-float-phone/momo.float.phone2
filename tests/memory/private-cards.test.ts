// 角色卡、世界書匯入匯出：不丟資料、關著的不會自己打開；舊檔照樣讀得到
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exportCharacterAsPng, loadCharacters, parseCharacterFromJson, saveCharacters } from "../../lib/character-storage";
import { collectCharacterWorldBooks, planRestoreCharacterWorldBooks, readCardWorldBooks, type CardWorldBook } from "../../lib/character-worldbook-transfer";
import { createWorldBook, loadBindingConfig, parseWorldBookFromJson, removeApiConfigReferences, resolveBinding, saveBindingConfig } from "../../lib/settings-storage";
import type { BindingConfig, WorldBookConfig } from "../../lib/settings-types";
import { filterActiveWorldBooks } from "../../lib/worldbook-groups";
import { normalizeEntryImport, toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";
import { isWorldBookEntryActivated } from "../../lib/llm-prompt-assembler";

const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const parse = (value: unknown) => parseWorldBookFromJson(JSON.stringify(value))!;
const port = (over: Partial<WorldBookConfig> = {}, entry = {}): WorldBookConfig =>
    ({ ...parse({ name: "港口", entries: [{ uid: "one", key: "碼頭", content: "碼頭在東邊", position: 1, ...entry }] }), ...over });

test("P143、P144 補舊卡欄位時剛好刪除或改人設：以最後一次為準", async () => {
    newChar({ wechatID: "" });
    assert.ok(loadCharacters()[0].wechatID);
    saveCharacters([]);
    await tick();
    assert.equal(loadCharacters().length, 0);

    newChar({ wechatID: "" });
    saveCharacters([{ ...loadCharacters()[0], persona: "副站長" }]);
    await tick();
    assert.equal(loadCharacters()[0].persona, "副站長");
});

test("舊資料：缺帳號的舊卡沒人動時照樣補好並存起來", async () => {
    newChar({ wechatID: "" });
    const id = loadCharacters()[0].wechatID;
    await tick();
    saveCharacters(loadCharacters());
    assert.ok(id); assert.equal(loadCharacters()[0].wechatID, id);
});

test("P145 一張卡的頭像壞掉，其他角色和這張卡都還在", () => {
    newChar();
    const good = { ...loadCharacters()[0], avatar: "https://example.com/a.png" };
    saveCharacters([good, { ...good, id: "bad", avatar: {} as never }]);
    assert.deepEqual(loadCharacters().map(c => [c.id, c.avatar]), [[good.id, good.avatar], ["bad", null]]);
});

test("P146、P147 人設取有字的那一欄；物件不當名字。舊卡的寫法照樣讀", () => {
    const read = (card: unknown) => parseCharacterFromJson(JSON.stringify(card));
    assert.equal(read({ name: "阿青", description: " \n ", persona: "醫師" })?.persona, "醫師");
    assert.equal(read({ name: {} }), null);
    assert.equal(read({ name: "阿青", description: "船員", persona: "醫師" })?.persona, "船員");
    assert.equal(read({ name: "阿青", persona: "醫師" })?.persona, "醫師");
    assert.equal(read({ name: 7 })?.name, "7");
    assert.equal(read({ persona: "醫師" })?.name, "");
    assert.equal(read({ spec: "chara_card_v2", data: { name: "小北", description: " 船員 " } })?.persona, " 船員 ");
});

test("P148 沒頭像的 PNG 首字：表情整個一起畫", async () => {
    const drawn: string[] = [];
    const ctx = { fillRect() {}, beginPath() {}, arc() {}, fill() {}, fillText: (s: string) => drawn.push(s) };
    const g = globalThis as { document?: { createElement?: unknown } };
    g.document ??= {};
    const original = g.document.createElement;
    g.document.createElement = () => ({ getContext: () => ctx, toBlob: (done: (b: null) => void) => done(null) });
    try {
        for (const name of ["🌻晴", "👩‍🚀小北", "阿青", ""]) await exportCharacterAsPng({ name, persona: "", avatar: null } as never).catch(() => {});
    } finally { g.document.createElement = original; }
    assert.deepEqual(drawn, ["🌻", "👩‍🚀", "阿", "?"]);
});

test("P149 角色卡帶超過 30 本世界書，一本都不少", () => {
    const books = Array.from({ length: 45 }, (_, i) => port({ id: `b${i}`, name: `港口${i}` }));
    const config: BindingConfig = { globalDefaults: {}, characterBindings: [{ characterId: "a", defaults: {}, appOverrides: { chat: { worldBookIds: books.map(b => b.id) } } }] };
    const back = readCardWorldBooks(JSON.stringify({ worldBooks: collectCharacterWorldBooks("a", config, books, []) }));
    assert.deepEqual(back.map(b => b.name), books.map(b => b.name));
});

const card = (enabled: boolean, over: Partial<CardWorldBook> = {}): CardWorldBook[] =>
    readCardWorldBooks(JSON.stringify({ worldBooks: [{ name: "港口", enabled, entries: port().entries, bind: { apps: ["chat"] }, ...over }] }));
const readable = (plan: { books: WorldBookConfig[]; config: BindingConfig }, id: string) => {
    const ids = resolveBinding(plan.config, id, "chat").worldBookIds ?? [];
    return filterActiveWorldBooks(plan.books.filter(b => ids.includes(b.id)), []).length;
};

test("P150、P151 卡上和手機上開關不同：另存一本，手機上原本的書和舊角色不動", () => {
    for (const [cardOn, localOn] of [[false, true], [true, false]]) {
        const local = port({ enabled: localOn });
        const before = structuredClone(local);
        const config: BindingConfig = { globalDefaults: {}, characterBindings: [{ characterId: "old", defaults: {}, appOverrides: { chat: { worldBookIds: [local.id] } } }] };
        const plan = planRestoreCharacterWorldBooks("new", card(cardOn), [local], config, createWorldBook, []);
        assert.equal(readable(plan, "new"), cardOn ? 1 : 0);
        assert.equal(readable(plan, "old"), localOn ? 1 : 0);
        assert.deepEqual(plan.books.find(b => b.id === local.id), before);
        // 同一張卡再匯入給下一位：認得剛才另存的那本，不會越存越多
        const again = planRestoreCharacterWorldBooks("next", card(cardOn), plan.books, plan.config, createWorldBook, []);
        assert.equal(again.result.created, 0);
        assert.equal(readable(again, "next"), cardOn ? 1 : 0);
    }
});

test("P150 覆蓋匯入：角色已經掛著、使用者後來關掉的書，不會被舊卡打開；開關一樣就沿用", () => {
    const off = port({ enabled: false });
    const config: BindingConfig = { globalDefaults: {}, characterBindings: [{ characterId: "a", defaults: {}, appOverrides: { chat: { worldBookIds: [off.id] } } }] };
    const plan = planRestoreCharacterWorldBooks("a", card(true), [off], config, createWorldBook, []);
    assert.equal(plan.result.created, 0); assert.equal(readable(plan, "a"), 0);
    // 沒有 enabled 欄位的舊卡＝開著，跟開著的書沿用同一本
    const on = port();
    const old = planRestoreCharacterWorldBooks("b", card(undefined as never), [on], { globalDefaults: {}, characterBindings: [] }, createWorldBook, []);
    assert.deepEqual(old.result, { created: 0, reused: 1, bookIds: [on.id], replaced: [] });
});

test("P150 整組關掉的書放進角色卡時記成關閉", () => {
    const book = port({ groupId: "g" });
    const config: BindingConfig = { globalDefaults: {}, characterBindings: [{ characterId: "a", defaults: { worldBookIds: [book.id] }, appOverrides: {} }] };
    const group = { id: "g", name: "分組", createdAt: 0 };
    assert.equal(collectCharacterWorldBooks("a", config, [book], [{ ...group, enabled: false }])[0].enabled, false);
    assert.equal(collectCharacterWorldBooks("a", config, [book], [{ ...group, enabled: true }])[0].enabled, undefined);
});

test("P152 酒館格式來回保留整本開關；沒有這一欄的舊檔照舊開著", () => {
    assert.equal(parse(toSillyTavernWorldBook(port({ enabled: false }))).enabled, false);
    const out = toSillyTavernWorldBook(port());
    assert.equal("enabled" in out, false);
    assert.equal(filterActiveWorldBooks([parse(out)], []).length, 1);
});

test("P155、P156、P157 酒館單條匯入和整本匯入結果一樣", () => {
    const { uid: _uid, ...whole } = parse({ entries: [{ key: ["天"], keysecondary: ["雨"], selective: true, enabled: false, content: "測試" }] }).entries[0];
    const { uid, ...single } = normalizeEntryImport({ key: ["天"], keysecondary: ["雨"], selective: true, enabled: false, content: "測試" }, "u") as WorldBookConfig["entries"][number];
    assert.equal(uid, "u"); assert.deepEqual(single, whole);
    assert.equal(single.disable, true);
    const on = { ...single, uid, disable: false };
    assert.equal(isWorldBookEntryActivated(on, "天"), false);
    assert.equal(isWorldBookEntryActivated(on, "天，下雨"), true);

    const hidden = (toSillyTavernWorldBook(port({}, { hiddenFromChar: true })) as { entries: Record<string, unknown> }).entries["0"];
    assert.equal(filterActiveWorldBooks([{ ...port(), entries: [normalizeEntryImport(hidden, "u") as never] }], []).length, 0);
    // 匯入畫面的兩個入口（新增、替換）都有走這一步
    assert.equal(readFileSync("components/settings/worldbook-manager.tsx", "utf8").split("sanitizeEntryImport(normalizeEntryImport(").length - 1, 2);
});

test("舊資料：自家格式的單條檔原樣交給原本的讀法；看不出內容的不硬收", () => {
    const own = { ...port().entries[0], keySecondary: "雨", keyLogic: 3 };
    assert.equal(normalizeEntryImport(own, "u"), own);
    const junk = { extensions: {} };
    assert.equal(normalizeEntryImport(junk, "u"), junk);
});

test("P158 檔案裡編號重複的條目各給各的編號；沒重複的照原本編號", () => {
    const own = parse({ entries: [{ uid: "x", content: "甲" }, { uid: "x", content: "乙" }, { uid: "y", content: "丙" }] }).entries;
    assert.equal(new Set(own.map(e => e.uid)).size, 3);
    assert.deepEqual([own[0].uid, own[2].uid], ["x", "y"]);
    assert.deepEqual(own.filter(e => e.uid !== own[0].uid).map(e => e.content), ["乙", "丙"]);
    const tavern = parse({ entries: { 0: { uid: 0, key: ["a"], content: "甲" }, 1: { uid: 0, key: ["b"], content: "乙" } } }).entries;
    assert.equal(tavern[0].uid, "0"); assert.notEqual(tavern[1].uid, "0");
});

test("P159 刪掉 API 時重排序的綁定一起清掉，綁別的不動", () => {
    newChar();
    saveBindingConfig({ ...loadBindingConfig(), rerankApiConfigId: "old", embeddingApiConfigId: "keep" });
    removeApiConfigReferences("old");
    assert.equal(loadBindingConfig().rerankApiConfigId, undefined);
    assert.equal(loadBindingConfig().embeddingApiConfigId, "keep");
});
