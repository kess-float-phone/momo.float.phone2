// 現實橋的執行與儲存：對象改了不外流、只說真的做到的事、壞資料不覆寫不丟
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { loadOwnerCalendarPlans } from "../../lib/calendar-storage";
import { loadChatMessages, loadChatSessions } from "../../lib/chat-storage";
import { loadMemoryEntries } from "../../lib/memory-storage";
import { applyServerBridgeEntry, processBridgeItem } from "../../lib/reality-bridge/engine";
import * as store from "../../lib/reality-bridge/storage";
import type { BridgeItem, BridgeRule, BridgeRuleActions } from "../../lib/reality-bridge/types";

let n = 0;
const rule = (actions: BridgeRuleActions, process: BridgeRule["process"] = { mode: "raw" }): BridgeRule =>
    ({ id: `r${++n}`, name: `聯動${n}`, matchType: "訊號", enabled: true, process, actions, createdAt: "2026-12-01T00:00:00.000Z" });
const item = (payload = "範例內容", createdAt = new Date().toISOString()): BridgeItem => ({ id: `i${++n}`, type: "訊號", payload, createdAt });
const mem = (characterId: string) => ({ memory: { characterId, type: "long_term" as const } });
const ai = { mode: "ai" as const, prompt: "摘要 {payload}" };
const count = async (id: string) => (await loadMemoryEntries(id)).length;
test.beforeEach(() => {
    setAutoApiPaused(false);
    store.clearBridgeFeed();
    store.saveBridgeSettings({ enabled: true, pollSeconds: 20, broadcastToApps: false });
    setModel(() => "摘要結果");
});

test("暫停時收下的：對象沒改照常補跑一筆；改了就不送給新對象", async () => {
    const a = newChar(), b = newChar();
    for (const [next, expected] of [[a.id, 1], [b.id, 0]] as const) {
        store.clearBridgeFeed();
        const r = rule(mem(a.id), ai);
        store.saveBridgeRules([r]);
        setAutoApiPaused(true);
        const before = await count(next);
        await processBridgeItem(item(), { auto: true });
        store.saveBridgeRules([{ ...r, actions: mem(next) }]);
        setAutoApiPaused(false);
        const waiting = store.takeBridgeWaiting()!;
        await processBridgeItem(waiting.item, { auto: true, only: waiting.ruleIds });
        assert.equal(await count(next) - before, expected);
        assert.equal(store.loadBridgeFeed().length, 1);
        assert.ok(!store.loadBridgeFeed()[0].actions.some(x => x.includes("暫停中")));
    }
});

test("雲端補賬：改人之後的舊事件擋下，改人之後才執行的照常；沒改過的舊事件照舊", async () => {
    const a = newChar(), b = newChar();
    const r = rule(mem(a.id));
    store.saveBridgeRules([r]);
    const meta = (ranAt: number) => ({ item: item(), executed: true, ruleId: r.id, ranAt: new Date(ranAt).toISOString() });
    await applyServerBridgeEntry(meta(Date.now() - 1000));
    assert.equal(await count(a.id), 1);
    store.saveBridgeRules([{ ...r, actions: mem(b.id) }]);
    await applyServerBridgeEntry(meta(Date.now() - 1000));
    assert.equal(await count(b.id), 0);
    await new Promise(resolve => setTimeout(resolve, 5));
    await applyServerBridgeEntry(meta(Date.now()));
    assert.equal(await count(b.id), 1);
});

test("空的句式和指令不把原文往下送；記成 TA 自己說的暫停時照寫", async () => {
    const { id } = newChar();
    for (const process of [{ mode: "template" as const, template: " " }, { mode: "ai" as const, prompt: "" }]) {
        store.saveBridgeRules([rule(mem(id), process)]);
        assert.ok((await processBridgeItem(item())).error);
    }
    assert.equal(await count(id), 0);
    store.saveBridgeRules([rule({ chat: { characterId: id, role: "user", historyRole: "assistant", requestReply: true } })]);
    setAutoApiPaused(true);
    await processBridgeItem(item("我到了"), { auto: true });
    assert.equal(store.loadBridgeWaiting().length, 0);
    const session = loadChatSessions().find(s => s.contactId === id)!;
    assert.ok(loadChatMessages(session.id).some(m => m.content === "我到了"));
});

test("午夜邊上的行程至少一分鐘", async () => {
    for (const [direction, at, range] of [["past", "2024-03-01T00:00:30", ["00:00", "00:01"]], ["future", "2024-03-02T23:59:30", ["23:58", "23:59"]]] as const) {
        store.saveBridgeRules([rule({ calendar: { direction, durationMinutes: 15 } })]);
        await processBridgeItem(item(`行程${direction}`, new Date(at).toISOString()));
        const plan = loadOwnerCalendarPlans("user", "self").flatMap(p => p.items).find(p => p.title === `行程${direction}`)!;
        assert.deepEqual([plan.startTime, plan.endTime], range);
    }
});

test("太長的清單和物件仍是讀得懂的 JSON", () => {
    const parse = (payload: unknown) => store.parseBridgeItem("a", JSON.stringify({ type: "t", payload }))!;
    for (const payload of [Array(5000).fill(7), Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`欄${i}`, i]))]) {
        const out = parse(payload).payload;
        assert.ok(out.length <= 8000);
        assert.doesNotThrow(() => JSON.parse(out));
    }
    assert.equal(parse("a".repeat(7999) + "🙂").payload, "a".repeat(7999));
});

test("接收開關改變才通知同步器", () => {
    let fired = 0;
    const on = () => { fired += 1; };
    window.addEventListener("reality-bridge-rules-updated", on);
    const settings = store.loadBridgeSettings();
    store.saveBridgeSettings({ ...settings, pollSeconds: 30 });
    store.saveBridgeSettings({ ...settings, enabled: false });
    window.removeEventListener("reality-bridge-rules-updated", on);
    assert.equal(fired, 1);
});
