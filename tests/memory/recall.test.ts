import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { PRIMING_MAX_BOOST, PRIMING_RADIUS, baselinePoint, moodPoint, primingMultiplier, recentEmotion, ruminationChance, pickRumination } from "../../lib/memory-rooms";
import { rankLongTermMemories } from "../../lib/memory-scoring";
import { recallPool } from "../../lib/memory-boxes";
import { buildEventRecallQuery, buildRecallQuery } from "../../lib/memory-recall-query";
import { NOW, mem } from "./helpers/factory";

const estimate = (text: string) => text.length;

test("情緒啟動：距離 0 乘 1.3，越遠線性變少，超過半徑不加", () => {
    const happy = mem({ meta: { mood: "happy" } });
    const point = moodPoint("happy")!;
    assert.ok(Math.abs(primingMultiplier(happy, point) - PRIMING_MAX_BOOST) < 1e-9);
    const half = { v: point.v + PRIMING_RADIUS / 2, a: point.a };
    assert.ok(Math.abs(primingMultiplier(happy, half) - (1 + (PRIMING_MAX_BOOST - 1) / 2)) < 1e-9);
    assert.equal(primingMultiplier(happy, { v: -0.7, a: -0.4 }), 1);
    assert.equal(primingMultiplier(happy, { v: 0, a: 0 }), 1);
    assert.equal(primingMultiplier(mem({}), point), 1);
});

test("沒開心情評估也有基本情緒：最近 3 天記下的心情", () => {
    const entries = [
        mem({ ageDays: 0.1, meta: { mood: "sad" } }),
        mem({ ageDays: 1, meta: { mood: "lonely" } }),
        mem({ ageDays: 10, meta: { mood: "excited" } }),
    ];
    const emotion = recentEmotion(entries, NOW)!;
    assert.ok(emotion.v < -0.5);
    assert.equal(recentEmotion([mem({ ageDays: 10, meta: { mood: "happy" } })], NOW), undefined);
    assert.deepEqual(baselinePoint(3), { v: 0.75, a: 0, valenceOnly: true });
});

test("排序時心情接近的記憶往前", () => {
    const sad = mem({ content: "下雨天一個人在家", importance: 0.5, meta: { room: "bond", mood: "sad" } });
    const happy = mem({ content: "一起去吃了蛋糕", importance: 0.5, meta: { room: "bond", mood: "happy" } });
    const ranked = rankLongTermMemories([happy, sad], {
        queryEmbedding: null, queryText: "家 蛋糕 雨天", now: NOW, limit: 2, tokenBudget: 1000, estimateTokens: estimate,
        boosts: { [happy.id]: 0.01, [sad.id]: 0.01 },
        emotion: moodPoint("sad"),
    });
    assert.equal(ranked[0].id, sad.id);
});

test("反芻機率＝傾向 × 0.2，預設約 6%", () => {
    assert.ok(Math.abs(ruminationChance(undefined) - 0.06) < 1e-9);
    assert.ok(Math.abs(ruminationChance(0.9) - 0.18) < 1e-9);
    assert.equal(ruminationChance(5), 0.2);
    const open = mem({ meta: { room: "unresolved" } });
    assert.equal(pickRumination([open], new Set(), () => 0.07, ruminationChance(0.3)), null);
    assert.equal(pickRumination([open], new Set(), () => 0.05, ruminationChance(0.3))?.id, open.id);
});

test("召回池：整合過的盒代表整盒，盒裡已整合的成員不各自參與", () => {
    const a = mem({ meta: { boxId: "b" } });
    const b = mem({ meta: { boxId: "b" } });
    const late = mem({ meta: { boxId: "b" } });
    const box = mem({ content: "整段經過", meta: { origin: "box", memberIds: [a.id, b.id, late.id], integratedCount: 1, integratedIds: [a.id, b.id] } });
    const emptyBox = mem({ content: "", meta: { origin: "box", memberIds: [], integratedCount: 0 } });
    const loose = mem({});
    const pool = recallPool([a, b, late, box, emptyBox, loose]).map(entry => entry.id);
    assert.deepEqual(new Set(pool), new Set([late.id, box.id, loose.id]));
});

test("對話查詢：角色上次回話之後使用者的每則各一路", () => {
    const query = buildRecallQuery([
        { role: "user", content: "早安" },
        { role: "assistant", content: "早安呀，今天要去哪？" },
        { role: "user", content: "我要去看牙醫" },
        { role: "user", content: "下午還要開會" },
    ])!;
    assert.deepEqual(query.routes.map(route => route.text), ["我要去看牙醫", "下午還要開會", "早安呀，今天要去哪？"]);
    assert.equal(query.routes[2].weight, 0.5);
});

test("沒有對話的 App：最近幾件事各一路，時間標籤拿掉", () => {
    const query = buildEventRecallQuery(["[私聊 12/01 10:00] 小明: 想去海邊", "[朋友圈 12/02 09:00] 發了一張貓的照片"])!;
    assert.deepEqual(query.routes.map(route => route.text), ["小明: 想去海邊", "發了一張貓的照片"]);
    assert.ok(!query.userText.includes("12/01"));
    assert.equal(buildEventRecallQuery([]), null);
});

test("心情評估的基調：只比愉快程度，±3 讓同一邊心情的記憶明顯加分", () => {
    const happy = mem({ meta: { mood: "happy" } });
    const sad = mem({ meta: { mood: "sad" } });
    assert.ok(primingMultiplier(happy, baselinePoint(3)) > 1.25);
    assert.ok(primingMultiplier(sad, baselinePoint(-3)) > 1.25);
    assert.equal(primingMultiplier(happy, baselinePoint(-3)), 1);
    assert.equal(primingMultiplier(sad, baselinePoint(3)), 1);
    assert.equal(primingMultiplier(happy, baselinePoint(0)), 1);
});
