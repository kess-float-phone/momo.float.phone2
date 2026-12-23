import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildTextMergeRecord, findTextNearDuplicate, isNearDuplicateText, loadTextMergeRecords, planTextMergeUndo, removeTextMergeRecord, saveTextMergeRecords, textMergeBackupKey } from "../../lib/memory-text-dedupe";
import { mergeDuplicateInto, type SummaryItem } from "../../lib/memory-scoring";
import { kvSet } from "../../lib/kv-db";
import { DAY, NOW, mem } from "./helpers/factory";

const item = (content: string, partial: Partial<SummaryItem> = {}): SummaryItem => ({ content, importance: 0.5, tags: [], ...partial });
const memo = new Map<string, string>();
const write = async (key: string, value: string) => { memo.set(key, value); kvSet(key, value); };

test("幾乎一樣的要併：只差語助詞、語氣字，或新的被舊的包含", () => {
    assert.equal(isNearDuplicateText("今天和小花一起去看了電影，覺得很開心", "今天和小花一起去看了電影，很開心"), true);
    assert.equal(isNearDuplicateText("今天和小花一起去看電影很開心", "今天和小花一起去看了電影，很開心呢"), true);
    assert.equal(isNearDuplicateText("週末和小花一起去看了一部恐怖電影", "週末和小花一起去看了一部恐怖電影，嚇到尖叫"), true);
    // 一邊有「今天」一邊沒有：時間說法不同，不併
    assert.equal(isNearDuplicateText("和小花一起去看了恐怖電影", "今天和小花一起去看了恐怖電影"), false);
});

test("像但不一樣的不併：日期、人、事、否定、數字不同", () => {
    // 時間說法不同
    assert.equal(isNearDuplicateText("小花說她明天要去考數學", "小花說她昨天去考數學"), false);
    // 人不同（換人、多一個人）
    assert.equal(isNearDuplicateText("今天和小美一起去看了電影很開心", "今天和小花一起去看了電影很開心"), false);
    assert.equal(isNearDuplicateText("今天和小花小美一起去看了電影", "今天和小花一起去看了電影"), false);
    // 事不同（多出新的事）
    assert.equal(isNearDuplicateText("今天和小花去看電影後吵架了", "今天和小花去看電影"), false);
    assert.equal(isNearDuplicateText("答應她週六陪她去海邊看海", "答應她週六陪她去山上看山"), false);
    // 否定
    assert.equal(isNearDuplicateText("她喜歡吃草莓口味的蛋糕", "她不喜歡吃草莓口味的蛋糕"), false);
    // 數字
    assert.equal(isNearDuplicateText("約好晚上 7 點在車站見面", "約好晚上 8 點在車站見面"), false);
    // 太短
    assert.equal(isNearDuplicateText("喜歡貓", "很喜歡貓"), false);
});

test("時間差超過 3 天的舊記憶不併（同樣的話可能是另一次）", () => {
    const old = mem({ content: "今天和小花一起去看了電影，很開心", meta: { timeSpan: `${new Date(NOW - 10 * DAY).toISOString()} ~ ${new Date(NOW - 10 * DAY).toISOString()}` } });
    const recent = mem({ content: "今天和小花一起去看了電影，很開心", meta: { timeSpan: `${new Date(NOW - DAY).toISOString()} ~ ${new Date(NOW - DAY).toISOString()}` } });
    assert.equal(findTextNearDuplicate("今天和小花一起去看了電影，覺得很開心", [old], NOW), -1);
    assert.equal(findTextNearDuplicate("今天和小花一起去看了電影，覺得很開心", [old, recent], NOW), 1);
});

test("合併有備份，可以分開：被併掉的另存回來，被併進去的換回原樣", async () => {
    const target = mem({ content: "今天和小花一起去看了電影，很開心", importance: 0.25, tags: ["小花"], embedding: [1, 0] });
    const it = item("今天和小花一起去看了電影，覺得很開心", { importance: 0.75, tags: ["電影"], room: "bond" });
    const merged = mergeDuplicateInto(target, it, NOW);
    const record = buildTextMergeRecord({ target, mergedTarget: merged, item: it, timeSpan: "a ~ b", sourceApp: "chat", now: NOW });
    assert.equal(record.targetBefore.embedding, undefined);
    await saveTextMergeRecords("c9", [record], write);
    assert.equal(loadTextMergeRecords("c9").length, 1);
    assert.ok(memo.has(textMergeBackupKey("c9")));

    const plan = planTextMergeUndo(record, merged, "c9", NOW + 1000);
    assert.equal(plan.revived.content, it.content);
    assert.equal(plan.revived.importance, 0.75);
    assert.deepEqual(plan.revived.tags, ["電影"]);
    assert.equal(plan.revived.metadata?.room, "bond");
    assert.equal(plan.revived.metadata?.timeSpan, "a ~ b");
    assert.equal(plan.restoredTarget?.importance, 0.25);
    assert.deepEqual(plan.restoredTarget?.tags, ["小花"]);
    assert.deepEqual(plan.restoredTarget?.embedding, [1, 0]);

    // 合併後又被改過：不動它，只把被併掉的另存回來
    const later = planTextMergeUndo(record, { ...merged, updatedAt: new Date(NOW + 5000).toISOString() }, "c9", NOW + 6000);
    assert.equal(later.restoredTarget, null);
    assert.equal(later.revived.content, it.content);

    await removeTextMergeRecord("c9", record.id, write);
    assert.equal(loadTextMergeRecords("c9").length, 0);
});
