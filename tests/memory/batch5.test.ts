import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { importanceFromLevel, parseSummaryItems } from "../../lib/memory-scoring";
import { unlinkSessionFromMemories } from "../../lib/cocreate-memory";
import { SUMMARY_BACKOFF_KEY, backoffMs, clearBackoff, inBackoff, loadBackoff, recordBackoffFailure } from "../../lib/memory-backoff";
import { BOX_RULE_SAME_EVENT, boxTimeSpan, isLegacySimilarityBox, planBoxes } from "../../lib/memory-boxes";
import { legacySimilarityBoxIds, loadUnboxRecords, planRestore, planUnbox, runUnbox, saveUnboxRecord, unboxBackupKey } from "../../lib/memory-unbox";
import { importanceScaleOf } from "../../lib/memory-scoring";
import { withBoxTimeSpan } from "../../lib/memory-boxes";
import { findTopicOverlap } from "../../lib/group-topic-share";
import { memoryDateLabel } from "../../lib/memory-injector";
import { buildSummaryAppendix } from "../../lib/memory-summarizer";
import { DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { topicToMemberMemory } from "../../lib/group-topic-share";
import { loadGroupTopics, markTopicsShared, type TopicBox } from "../../lib/group-topic-boxes";
import { kvSet } from "../../lib/kv-db";
import { DAY, NOW, mem } from "./helpers/factory";

// ── 1. 重要度方向 ──

test("重要度：1（瑣碎）是最低、5 是最高；小於 1 的小數照舊當分數", () => {
    assert.equal(importanceFromLevel(1), 0);
    assert.equal(importanceFromLevel(3), 0.5);
    assert.equal(importanceFromLevel(5), 1);
    assert.equal(importanceFromLevel(9), 1);
    assert.equal(importanceFromLevel(0.8), 0.8);
    assert.equal(importanceFromLevel("abc"), 0.5);
    const items = parseSummaryItems('[{"content":"今天吃了麵","importance":1},{"content":"說好下個月一起去日本","importance":5}]')!;
    assert.deepEqual(items.map(item => item.importance), [0, 1]);
});

// ── 2. 刪共創作品不刪記憶 ──

test("刪共創作品：記憶不刪，只解除跟作品的關聯", () => {
    const both = mem({ meta: { sourceSessionIds: ["work1", "chat1"] } });
    const other = mem({ meta: { sourceSessionIds: ["chat2"] } });
    const updated = unlinkSessionFromMemories([both, other], "work1");
    assert.equal(updated.length, 1);
    assert.equal(updated[0].id, both.id);
    assert.equal(updated[0].content, both.content);
    assert.deepEqual(updated[0].metadata?.sourceSessionIds, ["chat1"]);
    assert.deepEqual(updated[0].metadata?.unlinkedCoCreateSessionIds, ["work1"]);
});

// ── 3. 總結失敗冷卻 ──

test("總結失敗冷卻：5 分鐘起加倍、最長 6 小時；成功清掉", () => {
    assert.equal(backoffMs(0), 0);
    assert.equal(backoffMs(2), 10 * 60_000);
    assert.equal(backoffMs(30), 6 * 3_600_000);
    recordBackoffFailure(SUMMARY_BACKOFF_KEY, "c9", NOW);
    recordBackoffFailure(SUMMARY_BACKOFF_KEY, "c9", NOW);
    const state = loadBackoff(SUMMARY_BACKOFF_KEY, "c9");
    assert.equal(state?.failures, 2);
    assert.equal(inBackoff(state, NOW + 9 * 60_000), true);
    assert.equal(inBackoff(state, NOW + 11 * 60_000), false);
    clearBackoff(SUMMARY_BACKOFF_KEY, "c9");
    assert.equal(loadBackoff(SUMMARY_BACKOFF_KEY, "c9"), undefined);
});

// ── 4. 事件盒日期 ──

test("事件盒的時間跟著成員事情發生的時間，不是整合或加入的時間", () => {
    const old = mem({ ageDays: 40 });
    const fresh = mem({ ageDays: 2, meta: { sameEventAs: old.id, timeSpan: `${new Date(NOW - 3 * DAY).toISOString()} ~ ${new Date(NOW - 2 * DAY).toISOString()}` } });
    const plan = planBoxes([fresh], [old, fresh], NOW, () => "bx1");
    const span = String(plan.boxes[0].metadata?.timeSpan);
    assert.equal(span, `${old.createdAt} ~ ${new Date(NOW - 2 * DAY).toISOString()}`);
    assert.equal(plan.boxes[0].metadata?.rule, BOX_RULE_SAME_EVENT);
    assert.equal(boxTimeSpan([]), "");
});

// ── 5. 拆盒 ──

test("拆盒：先有備份、成員只拿掉 boxId、記憶不刪；可復原；認得出舊的相似度盒", async () => {
    const a = mem();
    const b = mem();
    const box = mem({ content: "經過", meta: { origin: "box", memberIds: [a.id, b.id] } });
    a.metadata = { boxId: box.id };
    b.metadata = { boxId: box.id };
    const keep = mem();
    const byId = new Map([a, b, box, keep].map(entry => [entry.id, entry]));
    assert.equal(isLegacySimilarityBox(box, byId), true);
    assert.deepEqual(legacySimilarityBoxIds([a, b, box, keep]), [box.id]);
    const newBox = mem({ meta: { origin: "box", memberIds: [], rule: BOX_RULE_SAME_EVENT } });
    assert.equal(isLegacySimilarityBox(newBox, byId), false);

    const plan = planUnbox([box.id], [a, b, box, keep], NOW, () => "rec1")!;
    assert.deepEqual(plan.deleteBoxIds, [box.id]);
    assert.equal(plan.record.boxes[0].content, "經過");
    assert.deepEqual(plan.record.members, [{ id: a.id, boxId: box.id }, { id: b.id, boxId: box.id }]);
    assert.ok(plan.memberUpdates.every(entry => entry.metadata?.boxId === undefined));
    assert.deepEqual(plan.memberUpdates.map(entry => entry.content), [a.content, b.content]);
    await saveUnboxRecord("c1", plan.record, async (key, value) => { kvSet(key, value); });
    assert.equal(loadUnboxRecords("c1").at(-1)?.id, "rec1");
    assert.equal(unboxBackupKey("c1"), "float_memory_unbox_v1_c1");

    const restored = planRestore(plan.record, [...plan.memberUpdates, keep]);
    assert.equal(restored.boxes[0].id, box.id);
    assert.deepEqual(restored.memberUpdates.map(entry => entry.metadata?.boxId), [box.id, box.id]);
    assert.equal(planUnbox(["nope"], [a], NOW, () => "x"), null);
});

// ── 6. 自訂提示詞沒寫人設也看得到 ──

test("總結補充要求：自訂提示詞沒放 {{persona}}／{{user}} 時補上人設與對方資料，有放就不補", () => {
    const custom = "整理以下事件：{{events}}，輸出 JSON";
    const appendix = buildSummaryAppendix(custom, "（沒有）", { persona: "我是阿明，怕冷", user: "她叫小美" });
    assert.ok(appendix.includes("我是阿明，怕冷"));
    assert.ok(appendix.includes("她叫小美"));
    const withPersona = buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, "（沒有）", { persona: "我是阿明，怕冷", user: "她叫小美" });
    assert.ok(!withPersona.includes("我是阿明"));
    assert.ok(!buildSummaryAppendix(custom, "（沒有）", {}).includes("人設摘要"));
});

// ── 7. 群聊話題進成員記憶 ──

test("群聊話題收進成員記憶：第三人稱帶群名；重複或收過的不收；記下收過", () => {
    const box: TopicBox = {
        id: "tp1", title: "週末露營", summary: "阿明提議週末去露營，小美說要帶烤肉架，大家約好星期六早上出發",
        tags: ["露營"], from: new Date(NOW - DAY).toISOString(), to: new Date(NOW - DAY / 2).toISOString(), count: 20, createdAt: new Date(NOW).toISOString(),
    };
    const group = { id: "g1", name: "好友群" };
    const ctx = { now: NOW, makeId: () => "new1" };
    const entry = topicToMemberMemory(box, { id: "c1" }, group, [], ctx)!;
    assert.equal(entry.characterId, "c1");
    assert.ok(entry.content.startsWith("在群「好友群」裡聊過週末露營"));
    assert.equal(entry.metadata?.topicId, "tp1");
    assert.equal(entry.metadata?.room, "recent");
    assert.equal(topicToMemberMemory(box, { id: "c1" }, group, [entry], ctx), null);
    const ownSummary = mem({ ageDays: 0, content: "阿明提議週末去露營，小美說要帶烤肉架，大家約好星期六早上出發" });
    assert.equal(topicToMemberMemory(box, { id: "c1" }, group, [ownSummary], ctx), null);
    const unrelated = mem({ ageDays: 0, content: "今天下雨了" });
    assert.ok(topicToMemberMemory(box, { id: "c1" }, group, [unrelated], ctx));
    assert.equal(topicToMemberMemory({ ...box, sharedTo: ["c1"] }, { id: "c1" }, group, [], ctx), null);

    kvSet("float_group_topics_v1", JSON.stringify({ g1: { boxes: [box] } }));
    markTopicsShared("g1", { tp1: ["c1", "c2"] });
    assert.deepEqual(loadGroupTopics("g1").boxes[0].sharedTo, ["c1", "c2"]);
});

// ── 第三輪審查 ──

test("拆盒備份寫不進去就整個不動；備份不帶向量", async () => {
    const a = mem({ meta: { boxId: "bxA" } });
    const box = mem({ content: "經過", embedding: [1, 2, 3], meta: { origin: "box", memberIds: [a.id] } });
    box.id = "bxA";
    const saved: string[] = [];
    const removed: string[] = [];
    const deps = {
        load: async () => [a, box],
        save: async (entry: { id: string }) => { saved.push(entry.id); },
        remove: async (ids: string[]) => { removed.push(...ids); },
    };
    await assert.rejects(runUnbox(["bxA"], { ...deps, backup: async () => { throw new Error("quota"); } }));
    assert.deepEqual([saved, removed], [[], []]);
    let backedUp: { boxes: Array<{ embedding?: number[] }> } | undefined;
    const result = await runUnbox(["bxA"], { ...deps, backup: async record => { backedUp = record; } });
    assert.deepEqual(result, { boxes: 1, members: 1 });
    assert.equal(backedUp!.boxes[0].embedding, undefined);
    assert.deepEqual(removed, ["bxA"]);
});

test("復原時盒的成員只留真的放回去的和本來就在盒裡的", () => {
    const a = mem();
    const b = mem({ meta: { boxId: "other" } });
    const c = mem();
    const record = { id: "r", at: "", boxes: [mem({ meta: { origin: "box", memberIds: [a.id, b.id, c.id, "gone"], integratedIds: [a.id, b.id] } })], members: [] as Array<{ id: string; boxId: string }> };
    const boxId = record.boxes[0].id;
    record.members = [{ id: a.id, boxId }, { id: b.id, boxId }, { id: "gone", boxId }];
    c.metadata = { boxId };
    const { boxes, memberUpdates } = planRestore(record, [a, b, c]);
    assert.deepEqual(memberUpdates.map(entry => entry.id), [a.id]);
    assert.deepEqual(boxes[0].metadata?.memberIds, [a.id, c.id]);
    assert.deepEqual(boxes[0].metadata?.integratedIds, [a.id]);
});

test("總結輸出：陣列裡有東西卻一條都用不了算解析失敗；空陣列才是沒有可記的", () => {
    assert.deepEqual(parseSummaryItems("[]"), []);
    assert.equal(parseSummaryItems('[{"text":"欄位名不對"},{"memory":"也不對"}]'), null);
    assert.equal(parseSummaryItems('[{"content":""}]'), null);
    assert.equal(parseSummaryItems('[{"content":"有一條能用"},{"text":"x"}]')!.length, 1);
});

test("重要度刻度一整批判斷：有小數或 0 就是 0～1，全是 1～5 整數才是 1～5", () => {
    assert.equal(importanceScaleOf([1, 3, 5]), "level");
    assert.equal(importanceScaleOf([1, 0.4]), "unit");
    assert.equal(importanceScaleOf([0, 1]), "unit");
    const unit = parseSummaryItems('[{"content":"很重要","importance":1.0},{"content":"普通","importance":0.5}]')!;
    assert.deepEqual(unit.map(item => item.importance), [1, 0.5]);
    const level = parseSummaryItems('[{"content":"瑣碎","importance":1},{"content":"重要","importance":4}]')!;
    assert.deepEqual(level.map(item => item.importance), [0, 0.75]);
});

test("盒的時間：只寫日期的維持只寫日期；沒記時間的盒用成員補上，顯示最新那天", () => {
    const a = mem({ meta: { timeSpan: "2026-05-01 ~ 2026-05-01" } });
    const b = mem({ meta: { timeSpan: "2026-06-10 ~ 2026-06-10" } });
    assert.equal(boxTimeSpan([a, b]), "2026-05-01 ~ 2026-06-10");
    const box = mem({ ageDays: 60, meta: { origin: "box", memberIds: [a.id, b.id] } });
    const filled = withBoxTimeSpan(box, new Map([[a.id, a], [b.id, b]]));
    assert.equal(filled.metadata?.timeSpan, "2026-05-01 ~ 2026-06-10");
    assert.equal(box.metadata?.timeSpan, undefined);
    assert.ok(memoryDateLabel(filled, NOW).endsWith("（6/10）"));
});

test("成員自己再整理同一段群聊：跟已收進來的群聊話題重疊就算同一件", () => {
    const topic = mem({ content: "在群「好友群」裡聊過週末露營：阿明提議週末去露營，小美說要帶烤肉架", meta: { origin: "group_topic", groupId: "g1" } });
    const plain = mem({ content: "阿明提議週末去露營，小美說要帶烤肉架" });
    const batch = { earliest: topic.createdAt, latest: topic.createdAt, groupSessionIds: ["g1"] };
    assert.equal(findTopicOverlap("阿明提議週末去露營，小美說要帶烤肉架", [plain, topic], batch), 1);
    assert.equal(findTopicOverlap("今天下雨了", [topic], batch), -1);
});
