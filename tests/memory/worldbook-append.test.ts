// App 專屬世界書的「取代／加掛」：沒填模式＝取代（舊資料照舊）；加掛＝角色預設照讀再接 App 的書。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { resolveBinding, resolveAppBinding } from "../../lib/settings-storage";
import { collectCharacterWorldBooks, planRestoreCharacterWorldBooks, readCardWorldBooks } from "../../lib/character-worldbook-transfer";
import type { BindingConfig, WorldBookConfig } from "../../lib/settings-types";

const config = (story: Record<string, unknown>, extra: Partial<BindingConfig> = {}): BindingConfig => ({
    globalDefaults: { worldBookIds: ["g"] },
    appDefaults: {},
    characterBindings: [{ characterId: "c", defaults: { worldBookIds: ["d1", "d2"] }, appOverrides: { story } }],
    ...extra,
});

test("沒填模式＝取代：App 的書蓋掉角色預設（跟以前一樣）", () => {
    assert.deepEqual(resolveBinding(config({ worldBookIds: ["s1"] }), "c", "story").worldBookIds, ["s1"]);
    assert.deepEqual(resolveBinding(config({ worldBookIds: ["s1"], worldBookMode: "replace" }), "c", "story").worldBookIds, ["s1"]);
    assert.deepEqual(resolveBinding(config({ worldBookIds: ["s1"] }), "c", "chat").worldBookIds, ["d1", "d2"], "其他 App 不受影響");
});

test("加掛：角色預設照讀，接上 App 的書，去重、順序固定", () => {
    const cfg = config({ worldBookIds: ["s1", "d2", "s2"], worldBookMode: "append" });
    assert.deepEqual(resolveBinding(cfg, "c", "story").worldBookIds, ["d1", "d2", "s1", "s2"]);
    // 角色沒有預設書時，加掛在 App／全域的書上
    const noDefaults = config({ worldBookIds: ["s1"], worldBookMode: "append" });
    noDefaults.characterBindings[0].defaults = {};
    assert.deepEqual(resolveBinding(noDefaults, "c", "story").worldBookIds, ["g", "s1"]);
    // 加掛但沒選任何書：等於沒設定，照讀上一層
    assert.deepEqual(resolveBinding(config({ worldBookMode: "append" }), "c", "story").worldBookIds, ["d1", "d2"]);
    // 有回退的 App（例：密語回退私聊）也走同一套
    const threads: BindingConfig = { ...cfg, characterBindings: [{ characterId: "c", defaults: { worldBookIds: ["d1"] }, appOverrides: { threads: { worldBookIds: ["t1"], worldBookMode: "append" } } }] };
    assert.deepEqual(resolveAppBinding(threads, "c", "threads").worldBookIds, ["d1", "t1"]);
});

test("角色卡匯出再匯入：加掛模式跟著走；取代的照舊", () => {
    const books: WorldBookConfig[] = ["d1", "s1", "r1"].map(id => ({ id, name: `書${id}`, entries: [{ uid: id, key: "", content: id, comment: "", use_regex: false, disable: false, constant: true, position: 1, depth: 4, probability: 100, useProbability: false, role: 0, insertion_order: 1 }], createdAt: 0, updatedAt: 0 })) as unknown as WorldBookConfig[];
    const cfg: BindingConfig = {
        globalDefaults: {}, appDefaults: {},
        characterBindings: [{ characterId: "c", defaults: { worldBookIds: ["d1"] }, appOverrides: { story: { worldBookIds: ["s1"], worldBookMode: "append" }, diary: { worldBookIds: ["r1"] } } }],
    };
    const card = JSON.stringify({ schema: "ai_phone_character", name: "x", description: "", worldBooks: collectCharacterWorldBooks("c", cfg, books) });
    const read = readCardWorldBooks(card);
    assert.deepEqual(read.find(b => b.name === "書s1")!.bind, { defaults: false, apps: ["story"], appendApps: ["story"] });
    assert.deepEqual(read.find(b => b.name === "書r1")!.bind, { defaults: false, apps: ["diary"] });
    let n = 0;
    const plan = planRestoreCharacterWorldBooks("new", read, [], { globalDefaults: {}, appDefaults: {}, characterBindings: [] },
        name => ({ id: `n${++n}`, name, entries: [], createdAt: 0, updatedAt: 0 }) as unknown as WorldBookConfig);
    const binding = plan.config.characterBindings.find(b => b.characterId === "new")!;
    const idOf = (name: string) => plan.books.find(b => b.name === name)!.id;
    assert.equal(binding.appOverrides.story!.worldBookMode, "append");
    assert.equal(binding.appOverrides.diary!.worldBookMode, undefined);
    assert.deepEqual(resolveBinding(plan.config, "new", "story").worldBookIds, [idOf("書d1"), idOf("書s1")]);
    assert.deepEqual(resolveBinding(plan.config, "new", "diary").worldBookIds, [idOf("書r1")]);
    // 舊卡（沒有 appendApps）照舊是取代
    const old = readCardWorldBooks(JSON.stringify({ worldBooks: [{ name: "舊", entries: [], bind: { defaults: false, apps: ["story"] } }] }));
    assert.equal(old[0].bind.appendApps, undefined);
});
