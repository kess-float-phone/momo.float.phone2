import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
    TOPIC_BATCH_MAX, TOPIC_STORE_MAX, capTopicBoxes, formatGroupTopics, loadGroupTopics, planTopicBatch, removeGroupTopics,
    runGroupTopicBatch, topicBackoffMs, type TopicBox, type TopicLine,
} from "../../lib/group-topic-boxes";
import { kvGet, kvSet } from "../../lib/kv-db";
import { listImportBatches, planImportRemoval, selectForCoreRun } from "../../lib/memory-import";
import { mergeDuplicateInto } from "../../lib/memory-scoring";
import { isRerankReady, orderAfterRerank, takeWithinBudget } from "../../lib/memory-rerank";
import { memoryDateLabel } from "../../lib/memory-injector";
import { memoryTimeRange } from "../../lib/memory-recall-query";
import type { ApiConfig } from "../../lib/settings-types";
import { DAY, NOW, mem } from "./helpers/factory";

const line = (i: number): TopicLine => ({ id: `t${i}`, at: new Date(Date.UTC(2026, 2, 1, 0, i)).toISOString(), text: `[阿明]: 第${i}句` });
const reply = async () => ({ content: '[{"title":"話題","summary":"大家聊了很多"}]' });

// ── 1. 話題盒：舊群不回頭整理全部、失敗冷卻、正在整理 ──

test("話題盒：舊群第一次只整理最靠近最近 40 則的那批，更早的由手動一批批補", () => {
    const lines = Array.from({ length: 500 }, (_, i) => line(i));
    const first = planTopicBatch(lines, { boxes: [] })!;
    assert.equal(first.batch.length, TOPIC_BATCH_MAX);
    assert.equal(first.batch[first.batch.length - 1].id, "t459");
    const afterFirst = first.apply({ boxes: [] });
    assert.equal(afterFirst.through, lines[459].at);
    assert.equal(afterFirst.olderUntil, lines[309].at);
    assert.equal(planTopicBatch(lines, afterFirst), null);
    const back1 = planTopicBatch(lines, afterFirst, true)!;
    assert.deepEqual([back1.batch[0].id, back1.batch.length], ["t0", 150]);
    const s2 = back1.apply(afterFirst);
    const back2 = planTopicBatch(lines, s2, true)!;
    assert.deepEqual([back2.batch[0].id, back2.batch.length], ["t150", 160 - 10]);
    const s3 = back2.apply(s2);
    const back3 = planTopicBatch(lines, s3, true)!;
    assert.equal(back3.batch.length, 10);
    assert.equal(back3.apply(s3).olderUntil, undefined);
    // 新群照常：不到一批的不跳過
    assert.equal(planTopicBatch(Array.from({ length: 160 }, (_, i) => line(i)), { boxes: [] })!.batch[0].id, "t0");
});

test("話題盒：自動失敗後越隔越久才再試，手動不受限；同時整理回傳正在整理", async () => {
    assert.equal(topicBackoffMs(0), 0);
    assert.equal(topicBackoffMs(1), 5 * 60_000);
    assert.equal(topicBackoffMs(3), 20 * 60_000);
    assert.equal(topicBackoffMs(20), 6 * 3_600_000);
    const lines = Array.from({ length: 150 }, (_, i) => line(i));
    await runGroupTopicBatch("gb", "群", lines, async () => ({ content: null, error: "x" }), { now: () => NOW });
    assert.equal(loadGroupTopics("gb").failures, 1);
    let called = 0;
    const counting = async () => { called++; return reply(); };
    await runGroupTopicBatch("gb", "群", lines, counting, { now: () => NOW + 60_000 });
    assert.equal(called, 0);
    let release!: () => void;
    const slow = () => new Promise<{ content: string }>(resolve => { release = () => resolve({ content: '[{"title":"a","summary":"b"}]' }); });
    const pending = runGroupTopicBatch("gb", "群", lines, slow, { manual: true, now: () => NOW + 60_000 });
    assert.deepEqual(await runGroupTopicBatch("gb", "群", lines, counting, { manual: true }), { added: 0, running: true });
    release();
    assert.equal((await pending).added, 1);
    assert.equal(loadGroupTopics("gb").failures, 0);
});

test("話題盒：每群最多存 60 盒丟最舊；刪群一起刪並清掉孤兒；日期用本機日", () => {
    const box = (i: number): TopicBox => ({ id: `b${i}`, title: "t", summary: "s", tags: [], from: line(i).at, to: line(i).at, count: 1, createdAt: line(i).at });
    const many = Array.from({ length: TOPIC_STORE_MAX + 5 }, (_, i) => box(i));
    const capped = capTopicBoxes(many);
    assert.equal(capped.length, TOPIC_STORE_MAX);
    assert.equal(capped[0].id, "b5");
    kvSet("float_group_topics_v1", JSON.stringify({ g1: { boxes: [] }, g2: { boxes: [] }, gone: { boxes: [] } }));
    removeGroupTopics("g1", ["g2"]);
    assert.deepEqual(Object.keys(JSON.parse(kvGet("float_group_topics_v1")!)), ["g2"]);
    const late = new Date(2026, 2, 1, 23, 30).toISOString();
    assert.ok(formatGroupTopics([{ ...box(1), from: late }]).includes("2026-03-01｜"));
});

// ── 3. 搬家移除保留聊天印證過的 ──

test("搬家移除：聊天裡印證或糾正過的保留；事件盒成員一起拿掉", () => {
    const a = mem({ meta: { origin: "import", importId: "imp1" } });
    const b = mem({ meta: { origin: "import", importId: "imp1" } });
    const other = mem({ meta: { origin: "import", importId: "imp2" } });
    const confirmed = mergeDuplicateInto(b, { content: "x", importance: 0.5, tags: [] } as never, NOW);
    assert.ok(confirmed.metadata?.confirmedOutsideImport);
    assert.equal(confirmed.metadata?.origin, "import");
    assert.equal(mergeDuplicateInto(mem(), { content: "x", importance: 0.5, tags: [] } as never, NOW).metadata?.confirmedOutsideImport, undefined);
    const box = mem({ meta: { origin: "box", memberIds: [a.id, confirmed.id], integratedIds: [a.id] } });
    const plan = planImportRemoval([a, confirmed, other, box], "imp1");
    assert.deepEqual(plan.deleteIds, [a.id]);
    assert.equal(plan.kept, 1);
    assert.deepEqual(plan.boxUpdates[0].metadata?.memberIds, [confirmed.id]);
    assert.deepEqual(plan.boxUpdates[0].metadata?.integratedIds, [a.id], "留著才認得出整合的經過已經過期");
    const batch = listImportBatches([a, confirmed, other]).find(item => item.importId === "imp1")!;
    assert.deepEqual([batch.count, batch.kept], [1, 1]);
});

// ── 5. 重排序 ──

test("重排序：明確提到的釘在前面；每類最多先拿一半；沒金鑰也能用", () => {
    const docs = [
        { id: "a", content: "a", category: "x" }, { id: "b", content: "b", category: "x" },
        { id: "c", content: "c", category: "x" }, { id: "d", content: "d", category: "y" },
    ];
    const scores = new Map([[0, 0.1], [1, 0.9], [2, 0.8], [3, 0.2]]);
    assert.deepEqual(orderAfterRerank(docs, scores).map(d => d.id), ["b", "c", "d", "a"]);
    assert.deepEqual(orderAfterRerank(docs, scores, { a: 0.25 }).map(d => d.id), ["a", "b", "c", "d"]);
    assert.deepEqual(takeWithinBudget(orderAfterRerank(docs, scores), 2, 999, t => t.length).map(d => d.id), ["b", "d"]);
    const base = { id: "r", name: "r", provider: "OpenAI", baseUrl: "http://127.0.0.1:8080/v1", defaultModel: "bge" } as unknown as ApiConfig;
    assert.equal(isRerankReady({ ...base, apiKey: "" }), true);
    assert.equal(isRerankReady({ ...base, apiKey: "", defaultModel: "" }), false);
});

// ── 6、9. 日期 ──

test("日期：搬家的只寫日期當那一天；沒日期的不說今天；事件盒用事情發生的時間，不看整合時間", () => {
    const dated = mem({ meta: { origin: "import", importId: "i", timeSpan: "2026-06-10 ~ 2026-06-10" } });
    assert.equal(memoryDateLabel(dated, Date.parse("2026-06-15T12:00:00+14:00"), "Pacific/Kiritimati"), "5 天前（6/10）");
    assert.equal(new Date(memoryTimeRange(dated)!.start).getDate(), 10);
    assert.equal(memoryDateLabel(mem({ meta: { origin: "import", importId: "i" } }), NOW), "搬來的舊事");
    const box = mem({ ageDays: 30, meta: { origin: "box", timeSpan: `${new Date(NOW - 30 * DAY).toISOString()} ~ ${new Date(NOW - 30 * DAY).toISOString()}` } });
    box.updatedAt = new Date(NOW - DAY).toISOString();
    // 整合或加入會改 updatedAt，但盒的日期照事情發生的時間
    assert.ok(memoryDateLabel(box, NOW).startsWith("1 個月前"));
});

// ── 9. 核心記憶整理 ──

test("核心記憶整理：搬來的最多取 20 條、整體有字數上限只留最新", () => {
    const imports = Array.from({ length: 30 }, (_, i) => mem({ importance: i / 30, meta: { origin: "import", importId: "i" } }));
    const normal = [mem({ ageDays: 1 }), mem()];
    const picked = selectForCoreRun([...imports, ...normal]);
    assert.equal(picked.filter(e => e.metadata?.origin === "import").length, 20);
    assert.ok(normal.every(e => picked.includes(e)));
    const big = Array.from({ length: 10 }, (_, i) => mem({ ageDays: 10 - i, content: "字".repeat(3000) }));
    const capped = selectForCoreRun(big);
    assert.equal(capped.length, 3);
    assert.equal(capped[capped.length - 1].id, big[9].id);
});
