import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mergeDuplicateInto, pickRelatedForSummary, type SummaryItem } from "../../lib/memory-scoring";
import { buildAutoLinks } from "../../lib/memory-links";
import { buildSummaryAppendix } from "../../lib/memory-summarizer";
import { DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { DAY, NOW, mem } from "./helpers/factory";

const item = (partial: Partial<SummaryItem>): SummaryItem => ({ content: "x", importance: 0.5, tags: [], ...partial });

test("重複合併：便利貼天數、房間、心情一起帶過去", () => {
    const base = mem({ importance: 0.25, tags: ["考試"] });
    const merged = mergeDuplicateInto(base, item({ importance: 0.75, tags: ["數學"], pinDays: 5, room: "hopes", mood: "anxious" }), NOW);
    assert.equal(merged.importance, 0.75);
    assert.deepEqual(merged.tags, ["考試", "數學"]);
    assert.equal(Date.parse(String(merged.metadata?.pinnedUntil)), NOW + 5 * DAY);
    assert.equal(merged.metadata?.room, "hopes");
    assert.equal(merged.metadata?.hopeState, "active");
    assert.equal(merged.metadata?.mood, "anxious");
});

test("重複合併：已經有的房間與心情不改，便利貼取比較晚的", () => {
    const base = mem({ meta: { room: "bond", mood: "happy", pinnedUntil: new Date(NOW + 10 * DAY).toISOString() } });
    const merged = mergeDuplicateInto(base, item({ room: "recent", mood: "sad", pinDays: 3 }), NOW);
    assert.equal(merged.metadata?.room, "bond");
    assert.equal(merged.metadata?.mood, "happy");
    assert.equal(Date.parse(String(merged.metadata?.pinnedUntil)), NOW + 10 * DAY);
});

test("整理時的相關舊記憶：向量＋關鍵字，便利貼與最近用到的一定帶上", () => {
    const vector = mem({ content: "週末一起看了電影", embedding: [1, 0, 0] });
    const keyword = mem({ content: "小花養的狗叫阿福", embedding: [0, 1, 0] });
    const pinned = mem({ content: "下週三考試", meta: { pinnedUntil: new Date(NOW + 3 * DAY).toISOString() } });
    const used = mem({ content: "喜歡喝無糖綠茶" });
    const noise = Array.from({ length: 20 }, (_, i) => mem({ content: `無關的事 ${i}`, embedding: [0, 0, 1] }));
    const picked = pickRelatedForSummary([...noise, vector, keyword, pinned, used], "今天阿福生病了", {
        now: NOW,
        queryEmbedding: [0.9, 0.1, 0],
        recall: { [used.id]: { days: 1, last: NOW - DAY } },
        limit: 6,
    });
    const ids = picked.map(entry => entry.id);
    for (const entry of [vector, keyword, pinned, used]) assert.ok(ids.includes(entry.id), entry.content);
    assert.equal(picked.length, 6);
});

test("自訂提示詞：缺的新欄位附在後面，預設提示詞只附跟舊記憶的關係", () => {
    // 預設提示詞只補同一件事的欄位，其他都不附
    const defaultAppendix = buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, "（沒有）");
    assert.ok(defaultAppendix.includes("- act："));
    assert.ok(!defaultAppendix.includes("- pin_days"));
    const custom = "把 {{events}} 寫成一段日記。";
    const appendix = buildSummaryAppendix(custom, "[M1] 2026-01-01：記得的事");
    assert.ok(appendix.includes("[M1] 2026-01-01：記得的事"));
    for (const key of ["room", "mood", "pin_days", "- old：", "JSON"]) assert.ok(appendix.includes(key), key);
    const jsonCustom = "整理 {{events}} {{related}}，輸出 JSON：[{\"content\":\"\",\"room\":\"\",\"mood\":\"\"}]";
    const partial = buildSummaryAppendix(jsonCustom, "x");
    assert.ok(partial.includes("pin_days"));
    assert.ok(!partial.includes("房間，只能"));
});

test("連結：還沒整合的空事件盒不占時間連結名額", () => {
    const fresh = mem({ ageDays: 0 });
    const emptyBoxes = Array.from({ length: 10 }, () => mem({ ageDays: 0, content: "", meta: { origin: "box" } }));
    const neighbor = mem({ ageDays: 0.5 });
    const links = buildAutoLinks([fresh], [...emptyBoxes, neighbor]);
    const keys = Object.keys(links);
    assert.ok(keys.some(key => key.includes(neighbor.id)));
    assert.ok(!keys.some(key => emptyBoxes.some(box => key.split("|").includes(box.id))));
});
