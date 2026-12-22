import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { resolveAppBinding, resolveBinding } from "../../lib/settings-storage";
import { planXiaohongshuCommentIds, toGeneratedCommentRef } from "../../lib/xiaohongshu-comment-ids";
import { normalizeProviderErrorText } from "../../lib/provider-error-text";
import { mergeDwellingItems, regenerateDwellingSafely } from "../../lib/dwelling-regenerate";
import { decideMixPanelSay, createMixPanelSayState } from "../../lib/mixology/panel-say-guard";
import { createCallLimiter } from "../../lib/app-call-limiter";
import { createAppReplyChainGuard } from "../../lib/custom-app-reply-chain";
import type { DwellingLayout } from "../../lib/dwelling-storage";

type Cfg = Parameters<typeof resolveBinding>[0];
const make = (over: Record<string, unknown> = {}) => ({
    globalDefaults: { apiConfigId: "global" },
    appDefaults: {},
    characterBindings: [],
    ...over,
}) as unknown as Cfg;

// ── 各 App 的 API：新拆出的 App 沒設定時沿用原本的 App ──

test("脆／時光信／攻略本沒設定時，沿用角色的聊天設定", () => {
    const cfg = make({
        appDefaults: { chat: { apiConfigId: "app-chat" } },
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "char-main" }, appOverrides: { chat: { apiConfigId: "char-chat" } } }],
    });
    for (const appId of ["threads", "letters", "strategy"]) {
        assert.equal(resolveAppBinding(cfg, "c1", appId).apiConfigId, "char-chat", appId);
    }
    // 沒有角色層設定時，跟原本讀聊天一樣
    assert.equal(resolveAppBinding(cfg, "c2", "threads").apiConfigId, "app-chat");
});

test("新 App 自己有設定就用自己的；角色在此 App 的設定最優先", () => {
    const cfg = make({
        appDefaults: { threads: { apiConfigId: "app-threads" } },
        characterBindings: [{ characterId: "c1", defaults: {}, appOverrides: { chat: { apiConfigId: "char-chat" }, letters: { apiConfigId: "char-letters" } } }],
    });
    assert.equal(resolveAppBinding(cfg, "c1", "threads").apiConfigId, "app-threads");
    assert.equal(resolveAppBinding(cfg, "c1", "letters").apiConfigId, "char-letters");
});

test("回退是逐欄位：只設了世界書時，API 仍沿用聊天", () => {
    const cfg = make({
        appDefaults: { strategy: { worldBookIds: ["wb-s"] } },
        characterBindings: [{ characterId: "c1", defaults: {}, appOverrides: { chat: { apiConfigId: "char-chat", worldBookIds: ["wb-c"] } } }],
    });
    const slot = resolveAppBinding(cfg, "c1", "strategy");
    assert.equal(slot.apiConfigId, "char-chat");
    assert.deepEqual(slot.worldBookIds, ["wb-s"]);
});

test("沒登記回退的 App 與 resolveBinding 完全相同", () => {
    const cfg = make({
        appDefaults: { diary: { apiConfigId: "app-diary" } },
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "char-main", presetId: "p" }, appOverrides: {} }],
    });
    assert.deepEqual(resolveAppBinding(cfg, "c1", "diary"), resolveBinding(cfg, "c1", "diary"));
    assert.deepEqual(resolveAppBinding(cfg, undefined, "mixology"), resolveBinding(cfg, undefined, "mixology"));
});

// ── 黑市：設過購物、沒設黑市時，照舊讀購物 ──

test("黑市沒有自己的設定時讀購物（讀取時回退，不改存檔）", () => {
    const cfg = make({
        appDefaults: { shopping: { apiConfigId: "app-shop", presetId: "shop-preset" } },
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "char-main" }, appOverrides: { shopping: { apiConfigId: "char-shop" } } }],
    });
    const before = JSON.stringify(cfg);
    assert.equal(resolveAppBinding(cfg, "c1", "black_market").apiConfigId, "char-shop");
    assert.equal(resolveAppBinding(cfg, "c2", "black_market").apiConfigId, "app-shop");
    assert.equal(resolveAppBinding(cfg, "c2", "black_market").presetId, "shop-preset");
    assert.equal(JSON.stringify(cfg), before, "不能寫回設定");
});

test("黑市自己設定後就不再讀購物", () => {
    const cfg = make({
        appDefaults: { shopping: { apiConfigId: "app-shop" }, black_market: { apiConfigId: "app-bm" } },
        characterBindings: [{ characterId: "c1", defaults: {}, appOverrides: { shopping: { apiConfigId: "char-shop" } } }],
    });
    assert.equal(resolveAppBinding(cfg, "c1", "black_market").apiConfigId, "app-bm");
    const charLevel = make({
        appDefaults: { shopping: { apiConfigId: "app-shop" } },
        characterBindings: [{ characterId: "c1", defaults: {}, appOverrides: { black_market: { apiConfigId: "char-bm" } } }],
    });
    assert.equal(resolveAppBinding(charLevel, "c1", "black_market").apiConfigId, "char-bm");
});

// ── 小紅書評論編號 ──

test("新評論的 ID 不會撞到現有評論（刪過評論也一樣）", () => {
    // 原本有 _1、_3（_2 被刪了），舊做法用「現有數量 + 序號」會產生 _3 撞號
    const plan = planXiaohongshuCommentIds("n1", ["n1_comment_1", "n1_comment_3", "xhs_comment_random"], [{}, {}]);
    assert.deepEqual(plan.map(p => p.id), ["n1_comment_4", "n1_comment_5"]);
});

test("「回覆評論N」對到本次第 N 條，不是筆記原本的第 N 條", () => {
    const plan = planXiaohongshuCommentIds("n1", ["n1_comment_1", "n1_comment_2"], [
        { localNumber: 1 },
        { localNumber: 2, replyToCommentId: toGeneratedCommentRef(1) },
    ]);
    assert.equal(plan[0].id, "n1_comment_3");
    assert.equal(plan[1].replyToCommentId, "n1_comment_3");
});

test("對不上的本次編號改掛 fallback；真實 ID 原樣保留", () => {
    const plan = planXiaohongshuCommentIds("n1", [], [
        // 第 1 條被剪掉了，第 2 條仍寫「回覆評論1」
        { localNumber: 2, replyToCommentId: toGeneratedCommentRef(1) },
        { localNumber: 3, replyToCommentId: "xhs_comment_real" },
    ], "user-comment");
    assert.equal(plan[0].replyToCommentId, "user-comment");
    assert.equal(plan[1].replyToCommentId, "xhs_comment_real");
    const noFallback = planXiaohongshuCommentIds("n1", [], [{ localNumber: 2, replyToCommentId: toGeneratedCommentRef(9) }]);
    assert.equal(noFallback[0].replyToCommentId, undefined);
});

test("廠商錯誤訊息的簡繁寫法都能比對", () => {
    assert.match(normalizeProviderErrorText("参数非法：当前模型不支持图片"), /參數非法/);
    assert.match(normalizeProviderErrorText("当前模型不支持图片"), /當前模型不支援圖片/);
    assert.match(normalizeProviderErrorText("引數非法"), /參數非法/);
});

// ── 棲所 ──

const layout = (rooms: DwellingLayout["rooms"]): DwellingLayout => ({ rooms });
const room = (id: string, name: string, furniture: DwellingLayout["rooms"][number]["furniture"]) => ({ id, name, description: "", furniture });
const furniture = (id: string, label: string, items: { id: string; name: string; preview: string }[]) => (
    { id, icon: "", label, position: "center" as const, items }
);

test("整間重新生成：先呼叫模型，成功才替換", async () => {
    const order: string[] = [];
    const ok = await regenerateDwellingSafely({
        generate: async () => { order.push("generate"); return { layout: layout([]) }; },
        commit: async () => { order.push("commit"); },
    });
    assert.equal(ok.ok, true);
    assert.deepEqual(order, ["generate", "commit"]);
});

test("整間重新生成失敗時不動舊資料", async () => {
    let committed = false;
    const result = await regenerateDwellingSafely({
        generate: async () => ({ layout: null, error: "429" }),
        commit: async () => { committed = true; },
    });
    assert.deepEqual(result, { ok: false, error: "429" });
    assert.equal(committed, false);
    await assert.rejects(regenerateDwellingSafely({
        generate: async () => { throw new Error("網路斷了"); },
        commit: async () => { committed = true; },
    }));
    assert.equal(committed, false);
});

test("物品重新整理按 ID 套回，對不上再按名稱；都對不上的保留原物品", () => {
    const old = layout([
        room("r1", "臥室", [furniture("f1", "書桌", [{ id: "i1", name: "舊筆", preview: "" }]), furniture("f2", "衣櫃", [{ id: "i2", name: "舊衣", preview: "" }])]),
        room("r2", "廚房", [furniture("f3", "冰箱", [{ id: "i3", name: "舊牛奶", preview: "" }])]),
    ]);
    const fresh = layout([
        room("r1", "臥室", [furniture("f1", "書桌", [{ id: "n1", name: "新筆", preview: "" }])]),
        room("x9", "廚房", [furniture("x8", "冰箱", [{ id: "", name: "新牛奶", preview: "" }])]),
    ]);
    const merged = mergeDwellingItems(old, fresh);
    assert.equal(merged.rooms[0].furniture[0].items[0].name, "新筆");
    assert.equal(merged.rooms[0].furniture[1].items[0].name, "舊衣");
    assert.equal(merged.rooms[1].furniture[0].items[0].name, "新牛奶");
    assert.equal(merged.rooms[1].furniture[0].items[0].id, "f3_item_1");
    assert.equal(merged.rooms[1].id, "r2", "房間結構沿用舊的");
    assert.equal(old.rooms[0].furniture[0].items[0].name, "舊筆", "不改到舊物件");
});

// ── 調酒面板代發言 ──

test("面板沒有使用者操作時，每輪最多自動發言一次", () => {
    let state = createMixPanelSayState();
    const first = decideMixPanelSay(state, { busy: false, userActivated: false });
    assert.equal(first.allow, true);
    state = first.next;
    const second = decideMixPanelSay(state, { busy: false, userActivated: false });
    assert.equal(second.allow, false);
    // 使用者點了面板：放行
    assert.equal(decideMixPanelSay(state, { busy: false, userActivated: true }).allow, true);
    // 生成中一律擋下
    assert.equal(decideMixPanelSay(createMixPanelSayState(), { busy: true, userActivated: true }).allow, false);
});

// ── 第三方呼叫上限 ──

test("呼叫上限：同時數與時間窗都會擋", () => {
    let now = 0;
    const limiter = createCallLimiter({ maxConcurrent: 1, maxPerWindow: 2, windowMs: 1000 }, () => now);
    const a = limiter.tryAcquire("g");
    assert.equal(a.ok, true);
    assert.deepEqual(limiter.tryAcquire("g"), { ok: false, reason: "busy" });
    assert.equal(limiter.tryAcquire("other").ok, true, "不同來源分開算");
    if (a.ok) a.release();
    const b = limiter.tryAcquire("g");
    assert.equal(b.ok, true);
    if (b.ok) b.release();
    assert.deepEqual(limiter.tryAcquire("g"), { ok: false, reason: "rate" });
    now = 1500;
    assert.equal(limiter.tryAcquire("g").ok, true, "時間窗過了就放行");
});

test("App 要求的回覆不再通知背景 App，使用者自己傳話後恢復", () => {
    const guard = createAppReplyChainGuard(1000);
    guard.markAppRequested("s1", 0);
    assert.equal(guard.shouldDispatch({ sessionId: "s1", role: "assistant" }, 10), false);
    assert.equal(guard.shouldDispatch({ sessionId: "s1", role: "user", origin: "custom_app" }, 10), false);
    assert.equal(guard.shouldDispatch({ sessionId: "s2", role: "assistant" }, 10), true);
    assert.equal(guard.shouldDispatch({ sessionId: "s1", role: "user" }, 20), true);
    assert.equal(guard.shouldDispatch({ sessionId: "s1", role: "assistant" }, 30), true);
});
