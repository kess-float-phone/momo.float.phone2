import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { BOX_INTEGRATE_EVERY, BOX_SEAL_AT, boxTitle, planBoxes } from "../../lib/memory-boxes";
import { parseSummaryItems } from "../../lib/memory-scoring";
import { buildSummaryAppendix, sameEventMeta } from "../../lib/memory-summarizer";
import { DEFAULT_MEMORY_CONFIG, DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { formatLongTermMemories, formatOtherCharacterMemories, memoryDateLabel, otherMemoryConfig } from "../../lib/memory-injector";
import { memberTopicLines, type TopicBox } from "../../lib/group-topic-boxes";
import { DAY, NOW, mem } from "./helpers/factory";

const makeId = (() => { let n = 0; return () => `box${++n}`; })();

// ── 1. 事件盒只收模型判斷為同一件事的 ──

test("事件盒：很像、同少見標籤都不再收；模型說同一件事才開盒並帶標題", () => {
    const old = mem({ content: "週末去露營", tags: ["露營"], embedding: [1, 0] });
    const similar = mem({ content: "週末去露營了", tags: ["露營"], embedding: [1, 0] });
    assert.equal(planBoxes([similar], [old, similar], NOW, makeId).boxes.length, 0);
    const same = mem({ content: "露營那天下雨", meta: { sameEventAs: old.id, eventTitle: "週末露營" } });
    const plan = planBoxes([same], [old, same], NOW, makeId);
    assert.equal(plan.boxes.length, 1);
    assert.deepEqual(plan.boxes[0].metadata?.memberIds, [old.id, same.id]);
    assert.equal(boxTitle(plan.boxes[0]), "週末露營");
    assert.deepEqual(plan.members.map(entry => entry.metadata?.boxId), [plan.boxes[0].id, plan.boxes[0].id]);
});

test("事件盒：收進沒封的盒，滿 4 條整合；封好的盒另開新盒接著記；舊盒不動", () => {
    const members = [mem(), mem(), mem()];
    const box = mem({ content: "", meta: { origin: "box", memberIds: members.map(entry => entry.id), title: "吵架" } });
    members.forEach(entry => { entry.metadata = { ...entry.metadata, boxId: box.id }; });
    const fourth = mem({ meta: { sameEventAs: members[1].id } });
    const plan = planBoxes([fourth], [box, ...members, fourth], NOW, makeId);
    assert.equal(plan.boxes[0].id, box.id);
    assert.equal(BOX_INTEGRATE_EVERY, 4);
    assert.deepEqual(plan.toIntegrate, [box.id]);
    const sealed = { ...box, metadata: { ...box.metadata, sealed: true, memberIds: Array.from({ length: BOX_SEAL_AT }, (_, i) => `x${i}`) } };
    const after = mem({ meta: { sameEventAs: members[0].id } });
    const next = planBoxes([after], [sealed, ...members, after], NOW, makeId);
    assert.equal(next.boxes.length, 1);
    assert.notEqual(next.boxes[0].id, box.id);
    assert.equal(next.boxes[0].metadata?.continues, box.id);
    assert.equal(next.boxes[0].metadata?.title, "吵架");
    // 沒有 sameEventAs 的不會被動到
    assert.equal(planBoxes([mem()], [box, ...members], NOW, makeId).boxes.length, 0);
});

test("事件盒：封盒後的新記憶順著接續鏈收進還沒封的接續盒，不每次另開", () => {
    const members = [mem(), mem()];
    const full = Array.from({ length: BOX_SEAL_AT }, (_, i) => `y${i}`);
    const sealed = mem({ content: "", meta: { origin: "box", memberIds: [...full, ...members.map(e => e.id)], sealed: true, title: "搬家" } });
    members.forEach(entry => { entry.metadata = { ...entry.metadata, boxId: sealed.id }; });
    const first = mem({ meta: { sameEventAs: members[0].id } });
    const p1 = planBoxes([first], [sealed, ...members, first], NOW, makeId);
    const cont = p1.boxes[0];
    assert.equal(cont.metadata?.continues, sealed.id);
    const firstTagged = p1.members[0];
    const second = mem({ meta: { sameEventAs: members[1].id } });
    const p2 = planBoxes([second], [sealed, ...members, cont, firstTagged, second], NOW, makeId);
    assert.equal(p2.boxes.length, 1);
    assert.equal(p2.boxes[0].id, cont.id);
    assert.deepEqual(p2.boxes[0].metadata?.memberIds, [first.id, second.id]);
    // 接續盒也封了：再往下開一盒，接在接續盒後面
    const contSealed = { ...cont, metadata: { ...cont.metadata, sealed: true } };
    const third = mem({ meta: { sameEventAs: members[0].id } });
    const p3 = planBoxes([third], [sealed, ...members, contSealed, third], NOW, makeId);
    assert.equal(p3.boxes[0].metadata?.continues, cont.id);
    assert.equal(p3.boxes[0].metadata?.title, "搬家");
});

test("總結輸出的 same_event 欄位：解析、對到舊記憶；附加要求讓自訂提示詞也有這欄", () => {
    const items = parseSummaryItems('[{"content":"又吵了","same_event":"m2","event":"冷戰"},{"content":"x","same_event":"不知道","event":"y"}]')!;
    assert.deepEqual([items[0].olds, items[0].act], [["M2"], "related"]);
    assert.equal(items[0].eventTitle, "冷戰");
    assert.equal(items[1].act, undefined);
    assert.equal(items[1].eventTitle, undefined);
    const related = [mem(), mem({ content: "上週冷戰" })];
    assert.deepEqual(sameEventMeta(items[0], related), { sameEventAs: related[1].id, eventTitle: "冷戰" });
    assert.deepEqual(sameEventMeta({ ...items[0], olds: ["M9"] }, related), {});
    assert.ok(buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, "x").includes("same_event"));
    assert.ok(buildSummaryAppendix("整理 {{events}}", "x").includes("same_event"));
});

// ── 2. 想起的記憶帶日期，事件盒帶標題 ──

test("日期標籤：相對＋絕對，照角色時區算日子", () => {
    assert.equal(memoryDateLabel(mem({ ageDays: 21 }), NOW, "Asia/Taipei").replace(/（.*/, ""), "3 週前");
    assert.match(memoryDateLabel(mem({ ageDays: 21 }), NOW), /^3 週前（\d+\/\d+）$/);
    assert.match(memoryDateLabel(mem({ ageDays: 1 }), NOW), /^昨天/);
    assert.match(memoryDateLabel(mem({ ageDays: 0 }), NOW), /^今天/);
    assert.match(memoryDateLabel(mem({ ageDays: 400 }), NOW), /^1 年前（\d{4}\/\d+\/\d+）$/);
    // 有記下那段時間就用結束日
    assert.equal(memoryDateLabel(mem({ meta: { timeSpan: "2026-06-01T12:00:00+08:00 ~ 2026-06-05T12:00:00+08:00" } }), Date.parse("2026-06-15T12:00:00+08:00"), "Asia/Taipei"), "1 週前（6/5）");
    // 台北已經是隔天、紐約還是同一天
    const late = Date.UTC(2026, 5, 15, 17, 0);
    const entry = mem({ createdAt: new Date(Date.UTC(2026, 5, 15, 2, 0)).toISOString() });
    assert.match(memoryDateLabel(entry, late, "Asia/Taipei"), /^昨天/);
    assert.match(memoryDateLabel(entry, late, "America/New_York"), /^昨天|^今天/);
});

test("注入格式：每條帶日期，事件盒帶標題，不重複", () => {
    const box = mem({ ageDays: 7, content: "那次吵架的經過", meta: { origin: "box", title: "冷戰" } });
    const plain = mem({ ageDays: 2, content: "喜歡綠茶", category: "preference" });
    const text = formatLongTermMemories([box, plain], { now: NOW, timeZone: null });
    const lines = text.split("\n");
    assert.match(lines[0], /^- \[事件：冷戰\] 1 週前（\d+\/\d+） 那次吵架的經過$/);
    assert.match(lines[1], /^- \[喜好\] 2 天前（\d+\/\d+） 喜歡綠茶$/);
    assert.equal(formatLongTermMemories([]), "");
});

// ── 3. 群聊話題也帶進成員的私聊 ──

test("私聊帶群聊話題：相關的先、再補兩週內最新的，最多 2 盒、300 字", () => {
    const box = (id: string, title: string, days: number): TopicBox => ({ id, title, summary: `${title}的經過`, tags: [], from: "", to: new Date(NOW - days * DAY).toISOString(), count: 100, createdAt: new Date(NOW - days * DAY).toISOString() });
    const groups = [
        { groupName: "家人群", boxes: [box("a", "過年回家", 30), box("b", "媽媽生日", 3)] },
        { groupName: "同事群", boxes: [box("c", "尾牙抽獎", 1)] },
    ];
    const text = memberTopicLines(groups, "過年要不要回家", NOW);
    const lines = text.split("\n");
    assert.equal(lines.length, 2);
    assert.ok(lines[0].includes("群「家人群」聊過：過年回家"));
    assert.ok(lines[1].includes("尾牙抽獎"));
    assert.equal(memberTopicLines(groups, "", NOW).split("\n").length, 2);
    assert.ok(!memberTopicLines(groups, "", NOW).includes("過年回家"));
    assert.equal(memberTopicLines([], "x", NOW), "");
    assert.ok(memberTopicLines(groups, "過年回家", NOW, 2, 30).length <= 30);
});

// ── 4. 多人劇情：其他在場角色也想起自己的事 ──

test("多人劇情：其他角色照記憶設定的條數（最多 15）、合計預算不超過主角色、每人一段", () => {
    const config = otherMemoryConfig({ ...DEFAULT_MEMORY_CONFIG, longTermTokenBudget: 3000, longTermRecallLimit: 12 }, 2);
    assert.equal(config.longTermRecallLimit, 12);
    assert.equal(config.longTermTokenBudget, 1500);
    assert.equal(otherMemoryConfig({ ...DEFAULT_MEMORY_CONFIG, longTermRecallLimit: 40, longTermTokenBudget: 800 }, 4).longTermRecallLimit, 15);
    assert.equal(otherMemoryConfig({ ...DEFAULT_MEMORY_CONFIG, longTermTokenBudget: 800 }, 4).longTermTokenBudget, 300);
    const text = formatOtherCharacterMemories([
        { name: "阿明", memories: [mem({ ageDays: 1, content: "借了傘給使用者" })] },
        { name: "小美", memories: [] },
    ], NOW);
    assert.ok(text.startsWith("# 其他在場角色記得的事"));
    assert.ok(text.includes("【阿明】"));
    assert.ok(!text.includes("小美"));
    assert.equal(formatOtherCharacterMemories([{ name: "x", memories: [] }]), "");
});
