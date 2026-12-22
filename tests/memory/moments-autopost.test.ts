import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
    describeFrequencyInterval,
    filterAutoPostCharacters,
    GENERATED_NPC_TAG,
    frequencyIntervalHours,
    getAutoPostFrequency,
    hasAnyAutoPost,
    isAutoPostEnabled,
    lastPostTimesFromPosts,
    MOMENTS_REFRESH_MIN_GAP_MS,
    normalizeAutoPostFields,
    pickRefreshPostCandidates,
    resolveAutoPostDefaultOn,
    setAutoPostEnabledPatch,
} from "../../lib/moments-autopost";
import { DEFAULT_MOMENTS_CONFIG, loadMomentsConfig, saveMomentsConfig } from "../../lib/moments-storage";
import { kvGet, kvSet } from "../../lib/kv-db";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";

const HOUR = 60 * 60 * 1000;
const base = { autoPostDefaultOn: false, autoPostEnabledCharacterIds: [] as string[], autoPostDisabledCharacterIds: [] as string[] };

test("遷移：沒存過設定、或只改過與發帖無關的項目 → 新預設（關）", () => {
    assert.equal(resolveAutoPostDefaultOn(null), false);
    assert.equal(resolveAutoPostDefaultOn({}), false);
    assert.equal(resolveAutoPostDefaultOn({ commentProb: 0.2, likeProb: 1, autoPostDisabledCharacterIds: [] }), false);
    assert.equal(resolveAutoPostDefaultOn({ postIntervalMinHours: 24, postIntervalMaxHours: 48 }), false);
});

test("遷移：有停用名單或改過發帖間隔 → 保留舊行為（沒停用的都自動發）", () => {
    assert.equal(resolveAutoPostDefaultOn({ autoPostDisabledCharacterIds: ["a"] }), true);
    assert.equal(resolveAutoPostDefaultOn({ postIntervalMinHours: 6 }), true);
    assert.equal(resolveAutoPostDefaultOn({ postIntervalMaxHours: 72 }), true);
});

test("遷移：存過 autoPostDefaultOn 就照存的值，不再推斷", () => {
    assert.equal(resolveAutoPostDefaultOn({ autoPostDefaultOn: false, autoPostDisabledCharacterIds: ["a"] }), false);
    assert.equal(resolveAutoPostDefaultOn({ autoPostDefaultOn: true }), true);
});

test("遷移：讀取時補齊欄位、丟掉壞掉的頻率值，其他欄位原樣保留", () => {
    const raw = { autoPostDisabledCharacterIds: ["b"], commentProb: 0.3, autoPostFrequency: { a: "high", b: "turbo" } };
    const out = normalizeAutoPostFields({ ...DEFAULT_MOMENTS_CONFIG, ...raw } as typeof DEFAULT_MOMENTS_CONFIG, raw);
    assert.equal(out.autoPostDefaultOn, true);
    assert.deepEqual(out.autoPostEnabledCharacterIds, []);
    assert.deepEqual(out.autoPostDisabledCharacterIds, ["b"]);
    assert.deepEqual(out.autoPostFrequency, { a: "high" });
    assert.equal(out.commentProb, 0.3);
});

test("遷移：loadMomentsConfig 讀舊存檔時保留效果，且不改寫存檔", () => {
    const KEY = "ai_phone_moments_config_v1";
    const legacy = JSON.stringify({ ...DEFAULT_MOMENTS_CONFIG, autoPostDisabledCharacterIds: ["b"], autoPostDefaultOn: undefined, autoPostEnabledCharacterIds: undefined });
    kvSet(KEY, legacy);
    const cfg = loadMomentsConfig();
    assert.equal(isAutoPostEnabled(cfg, "a"), true);
    assert.equal(isAutoPostEnabled(cfg, "b"), false);
    assert.equal(getAutoPostFrequency(cfg, "a"), "medium");
    assert.equal(kvGet(KEY), legacy);

    kvSet(KEY, JSON.stringify({ commentProb: 0.1 }));
    const fresh = loadMomentsConfig();
    assert.equal(fresh.autoPostDefaultOn, false);
    assert.equal(isAutoPostEnabled(fresh, "a"), false);
    assert.equal(fresh.commentProb, 0.1);

    // 存回後明確記下模式，之後不再推斷
    saveMomentsConfig({ ...cfg, ...setAutoPostEnabledPatch(cfg, "b", true) });
    const saved = loadMomentsConfig();
    assert.equal(saved.autoPostDefaultOn, true);
    assert.equal(isAutoPostEnabled(saved, "b"), true);
});

test("篩選：新預設只有勾選的角色；舊模式是沒停用的全部", () => {
    const ids = ["a", "b", "c"];
    assert.deepEqual(filterAutoPostCharacters(base, ids), []);
    assert.equal(hasAnyAutoPost(base), false);
    assert.deepEqual(filterAutoPostCharacters({ ...base, autoPostEnabledCharacterIds: ["c", "a"] }, ids), ["a", "c"]);
    assert.deepEqual(filterAutoPostCharacters({ ...base, autoPostDefaultOn: true, autoPostDisabledCharacterIds: ["b"] }, ids), ["a", "c"]);
    // 新模式下停用名單裡殘留的（例如生成配角預置的）不影響已勾選的判斷
    assert.deepEqual(filterAutoPostCharacters({ ...base, autoPostEnabledCharacterIds: ["a"], autoPostDisabledCharacterIds: ["b"] }, ids), ["a"]);
});

test("切換：兩份名單同步，兩種模式結果一致", () => {
    for (const mode of [false, true]) {
        let cfg = { ...base, autoPostDefaultOn: mode };
        cfg = { ...cfg, ...setAutoPostEnabledPatch(cfg, "a", true) };
        assert.equal(isAutoPostEnabled(cfg, "a"), true);
        cfg = { ...cfg, ...setAutoPostEnabledPatch(cfg, "a", false) };
        assert.equal(isAutoPostEnabled(cfg, "a"), false);
        assert.deepEqual(cfg.autoPostEnabledCharacterIds, []);
        assert.deepEqual(cfg.autoPostDisabledCharacterIds, ["a"]);
    }
});

test("頻率：中＝原發帖間隔，高＝減半，低＝加倍", () => {
    const cfg = { postIntervalMinHours: 24, postIntervalMaxHours: 48 };
    assert.deepEqual(frequencyIntervalHours(cfg, "medium"), { min: 24, max: 48 });
    assert.deepEqual(frequencyIntervalHours(cfg, "high"), { min: 12, max: 24 });
    assert.deepEqual(frequencyIntervalHours(cfg, "low"), { min: 48, max: 96 });
    assert.equal(describeFrequencyInterval(frequencyIntervalHours(cfg, "medium")), "約 1–2 天一則");
    assert.equal(describeFrequencyInterval(frequencyIntervalHours(cfg, "high")), "約 12–24 小時一則");
    assert.equal(describeFrequencyInterval(frequencyIntervalHours(cfg, "low")), "約 2–4 天一則");
    assert.equal(getAutoPostFrequency({ autoPostFrequency: {} }, "x"), "medium");
    // 最長比最短小時不會倒過來
    assert.deepEqual(frequencyIntervalHours({ postIntervalMinHours: 10, postIntervalMaxHours: 5 }, "medium"), { min: 10, max: 10 });
});

test("刷新：只挑沒開自動發帖的、最久沒發的一位；一小時內發過的不挑", () => {
    const now = 1_000 * HOUR;
    const ids = ["a", "b", "c", "d"];
    const cfg = { ...base, autoPostEnabledCharacterIds: ["a"] };
    const last = new Map([["a", 0], ["b", now - 5 * HOUR], ["c", now - 30 * 60 * 1000]]);
    // d 從沒發過 → 最優先；a 開了自動發帖不挑；c 半小時前才發過
    assert.deepEqual(pickRefreshPostCandidates(ids, cfg, last, now), ["d"]);
    assert.deepEqual(pickRefreshPostCandidates(ids, cfg, last, now, 2), ["d", "b"]);
    last.set("d", now - MOMENTS_REFRESH_MIN_GAP_MS + 1);
    assert.deepEqual(pickRefreshPostCandidates(ids, cfg, last, now), ["b"]);
    last.set("b", now);
    assert.deepEqual(pickRefreshPostCandidates(ids, cfg, last, now), []);
    // 同時間照好友順序
    assert.deepEqual(pickRefreshPostCandidates(["x", "y"], base, new Map(), now), ["x"]);
    assert.deepEqual(pickRefreshPostCandidates(ids, cfg, new Map(), now, 0), []);
});

test("刷新：從貼文算最後發帖時間，只算角色貼文", () => {
    const map = lastPostTimesFromPosts([
        { authorType: "character", authorId: "a", createdAt: "2026-01-01T00:00:00Z" },
        { authorType: "character", authorId: "a", createdAt: "2026-02-01T00:00:00Z" },
        { authorType: "user", authorId: "user", createdAt: "2026-03-01T00:00:00Z" },
        { authorType: "character", authorId: "b", createdAt: "not a date" },
    ]);
    assert.equal(map.get("a"), Date.parse("2026-02-01T00:00:00Z"));
    assert.equal(map.has("user"), false);
    assert.equal(map.has("b"), false);
});

test("遷移：停用名單只有生成配角自動放進去的 → 不算管理過（新預設：關）", () => {
    const npcs = new Set(["npc1", "npc2"]);
    const isNpc = (id: string) => npcs.has(id);
    assert.equal(resolveAutoPostDefaultOn({ autoPostDisabledCharacterIds: ["npc1", "npc2"] }, isNpc), false);
    // 混有使用者自己關掉的角色 → 管理過
    assert.equal(resolveAutoPostDefaultOn({ autoPostDisabledCharacterIds: ["npc1", "a"] }, isNpc), true);
    // 只有配角、但改過發帖間隔 → 仍算管理過
    assert.equal(resolveAutoPostDefaultOn({ autoPostDisabledCharacterIds: ["npc1"], postIntervalMinHours: 6 }, isNpc), true);
    // 認不得的 id（沒傳判斷）照算
    assert.equal(resolveAutoPostDefaultOn({ autoPostDisabledCharacterIds: ["npc1"] }), true);
});

test("遷移：loadMomentsConfig 依角色的「配角」標籤認出生成配角", () => {
    const KEY = "ai_phone_moments_config_v1";
    const npc = createCharacter({ name: "配角甲", persona: "x", tags: [GENERATED_NPC_TAG] } as never);
    const friend = createCharacter({ name: "朋友乙", persona: "y" } as never);
    saveCharacters([...loadCharacters(), npc, friend]);

    kvSet(KEY, JSON.stringify({ autoPostDisabledCharacterIds: [npc.id] }));
    const onlyNpc = loadMomentsConfig();
    assert.equal(onlyNpc.autoPostDefaultOn, false);
    assert.equal(isAutoPostEnabled(onlyNpc, friend.id), false);
    assert.deepEqual(onlyNpc.autoPostDisabledCharacterIds, [npc.id]); // 名單原樣保留

    kvSet(KEY, JSON.stringify({ autoPostDisabledCharacterIds: [npc.id, friend.id] }));
    const managed = loadMomentsConfig();
    assert.equal(managed.autoPostDefaultOn, true);
    assert.equal(isAutoPostEnabled(managed, friend.id), false);
    assert.equal(isAutoPostEnabled(managed, "someone_else"), true);
});
