import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { findTopicOverlap } from "../../lib/group-topic-share";
import { DAY, NOW, mem } from "./helpers/factory";

const iso = (offsetDays: number) => new Date(NOW + offsetDays * DAY).toISOString();
const SUMMARY = "阿明提議週末去露營，小美說要帶烤肉架";

/** 一條群聊話題記憶：話題發生在 fromDays～toDays（相對 NOW 的天數） */
function topicMemory(fromDays: number, toDays: number, summary = SUMMARY) {
    return mem({
        content: `在群「好友群」裡聊過週末露營：${summary}`,
        createdAt: iso(toDays),
        meta: { origin: "group_topic", groupId: "g1", timeSpan: `${iso(fromDays)} ~ ${iso(toDays)}` },
    });
}

const batchAt = (earliestDays: number, latestDays: number, hasGroupChat = true) => ({
    earliest: iso(earliestDays),
    latest: iso(latestDays),
    groupSessionIds: hasGroupChat ? ["g1"] : [],
});

test("群聊話題去重：同時期、真的有群聊、兩邊內容一樣才併進話題", () => {
    const topic = topicMemory(-1, 0);
    assert.equal(findTopicOverlap(SUMMARY, [mem({ content: SUMMARY }), topic], batchAt(0, 1)), 1);
});

test("群聊話題去重：話題在這批時間範圍外就不併（前後各一天以外）", () => {
    // 話題在 30 天前，這批是今天的私聊
    assert.equal(findTopicOverlap(SUMMARY, [topicMemory(-31, -30)], batchAt(0, 0)), -1);
    // 話題在這批之後超過一天（以前放寬到一週，會把之後才聊的同名話題併掉）
    assert.equal(findTopicOverlap(SUMMARY, [topicMemory(3, 4)], batchAt(0, 1)), -1);
    assert.equal(findTopicOverlap(SUMMARY, [topicMemory(-4, -2)], batchAt(0, 0)), -1);
    // 邊界內：話題結束在這批最早時間前不到一天、或開始在最晚時間後不到一天
    assert.equal(findTopicOverlap(SUMMARY, [topicMemory(-3, -0.5)], batchAt(0, 0)), 0);
    assert.equal(findTopicOverlap(SUMMARY, [topicMemory(1.5, 2)], batchAt(0, 1)), 0);
});

test("群聊話題去重：話題記的群要是這批裡的群；舊話題沒有群 id 就不併", () => {
    const otherGroup = mem({
        content: `在群「另一群」裡聊過週末露營：${SUMMARY}`,
        createdAt: iso(0),
        meta: { origin: "group_topic", groupId: "g2", timeSpan: `${iso(0)} ~ ${iso(0)}` },
    });
    assert.equal(findTopicOverlap(SUMMARY, [otherGroup], batchAt(0, 0)), -1);
    const noGroup = mem({ content: `在群「好友群」裡聊過週末露營：${SUMMARY}`, createdAt: iso(0), meta: { origin: "group_topic" } });
    assert.equal(findTopicOverlap(SUMMARY, [noGroup], batchAt(0, 0)), -1);
});

test("群聊話題去重：新記憶多了話題裡沒有的內容就不併（併進去只留話題原文，會丟掉新的）", () => {
    const topic = topicMemory(0, 0);
    const extra = `${SUMMARY}，還說要找阿哲一起`;
    assert.equal(findTopicOverlap(extra, [topic], batchAt(0, 0)), -1);
});

test("群聊話題去重：標題裡有「：」也能正確比到內容", () => {
    const topic = mem({
        content: `在群「好友群」裡聊過計畫：週末露營：${SUMMARY}`,
        createdAt: iso(0),
        meta: { origin: "group_topic", groupId: "g1", timeSpan: `${iso(0)} ~ ${iso(0)}` },
    });
    assert.equal(findTopicOverlap(SUMMARY, [topic], batchAt(0, 0)), 0);
});

test("群聊話題去重：只有一邊包含另一邊不算同一件", () => {
    const topic = topicMemory(0, 0);
    // 新記憶很短，字詞全在話題裡，但話題大部分內容新記憶沒提到
    assert.equal(findTopicOverlap("阿明提議週末去露營", [topic], batchAt(0, 0)), -1);
    // 新記憶包含整個話題，又多講了很多別的事
    const longer = `${SUMMARY}。後來我跟他私下聊到工作很累，想換部門，他說下個月要搬家，還問我借車`;
    assert.equal(findTopicOverlap(longer, [topic], batchAt(0, 0)), -1);
});

test("群聊話題去重：這批沒有群聊素材就不比（純私聊的新記憶照常存）", () => {
    assert.equal(findTopicOverlap(SUMMARY, [topicMemory(0, 0)], batchAt(0, 0, false)), -1);
});

test("群聊話題去重：沒有 timeSpan 的舊話題用 createdAt 判斷時間", () => {
    const legacy = mem({ content: `在群「好友群」裡聊過週末露營：${SUMMARY}`, createdAt: iso(0), meta: { origin: "group_topic" } });
    assert.equal(findTopicOverlap(SUMMARY, [legacy], batchAt(0, 0)), -1);
    const legacyWithGroup = mem({ content: `在群「好友群」裡聊過週末露營：${SUMMARY}`, createdAt: iso(0), meta: { origin: "group_topic", groupId: "g1" } });
    assert.equal(findTopicOverlap(SUMMARY, [legacyWithGroup], batchAt(0, 0)), 0);
    assert.equal(findTopicOverlap(SUMMARY, [legacyWithGroup], batchAt(30, 30)), -1);
});
