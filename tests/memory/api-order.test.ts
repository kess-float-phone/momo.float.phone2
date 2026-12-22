import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { resolveBinding } from "../../lib/settings-storage";

// 只測順序：用最小的設定物件，型別放寬
const make = (over: Record<string, unknown> = {}) => ({
    globalDefaults: { apiConfigId: "global", presetId: "gp" },
    appDefaults: {},
    characterBindings: [],
    ...over,
}) as unknown as Parameters<typeof resolveBinding>[0];

test("文字 API：App 設定高於角色預設", () => {
    const cfg = make({
        appDefaults: { diary: { apiConfigId: "app-cheap" } },
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "char-main", presetId: "cp" }, appOverrides: {} }],
    });
    const slot = resolveBinding(cfg, "c1", "diary");
    assert.equal(slot.apiConfigId, "app-cheap");
    // 其他項目照舊：角色預設優先
    assert.equal(slot.presetId, "cp");
});

test("文字 API：App 沒設時用角色預設，再沒有就全域", () => {
    const cfg = make({ characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "char-main" }, appOverrides: {} }] });
    assert.equal(resolveBinding(cfg, "c1", "diary").apiConfigId, "char-main");
    assert.equal(resolveBinding(cfg, "c2", "diary").apiConfigId, "global");
});

test("文字 API：角色在這個 App 的專屬設定最優先", () => {
    const cfg = make({
        appDefaults: { diary: { apiConfigId: "app-cheap" } },
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "char-main" }, appOverrides: { diary: { apiConfigId: "char-diary" } } }],
    });
    assert.equal(resolveBinding(cfg, "c1", "diary").apiConfigId, "char-diary");
});

test("沒有角色的整場生成只看 App 與全域", () => {
    const cfg = make({ appDefaults: { group_chat: { apiConfigId: "app-group" } } });
    assert.equal(resolveBinding(cfg, undefined, "group_chat").apiConfigId, "app-group");
});
