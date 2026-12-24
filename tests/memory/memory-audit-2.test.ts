import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { publicMomentsOnly } from "../../lib/moments-engine";
import { buildSummaryAppendix } from "../../lib/memory-summarizer";
import { DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { applyRescore, planRescoreUndo } from "../../lib/memory-rescore";
import { buildTextMergeRecord, planTextMergeUndo } from "../../lib/memory-text-dedupe";
import { mergeDuplicateInto } from "../../lib/memory-scoring";
import { deleteWithBackup, lastDeleteRecord } from "../../lib/memory-delete-backup";
import { recordCoCreateProjectionEvent } from "../../lib/cocreate-memory";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { NOW, mem } from "./helpers/factory";

test("朋友圈路人只看得到朋友圈，看不到私聊", () => {
    const event = (sourceApp: string, text: string) => ({ kind: "event" as const, timestamp: "2026-12-01T00:00:00Z", sourceApp, sourceTag: sourceApp, text });
    const out = publicMomentsOnly({
        recentBlocks: [{ tag: "recent_moments", content: "發文" }, { tag: "recent_chat", content: "只跟你說的祕密" }],
        unifiedRecentItems: [event("chat", "只跟你說的祕密"), event("moments", "發文")] as never,
    });
    assert.ok(!JSON.stringify(out).includes("祕密"));
    assert.equal(out.wbActivationContext, "發文");
});

test("有故事標記時總結提示詞才多一條，預設提示詞也有", () => {
    assert.doesNotMatch(buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, "（沒有）"), /故事情節/);
    assert.match(buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, "（沒有）", { fiction: true }), /不要當成現實發生過的事/);
});

test("共創寫進時間軸時標明是故事", () => {
    const { id } = newChar();
    const entry = recordCoCreateProjectionEvent({ characterId: id, sessionId: "s", memory: "公主被綁走", title: "t", partnerName: "阿澈", userName: "我" } as never);
    assert.match(entry!.content, /故事情節，不是真的發生/);
});

test("復原重新評分：之後手動改過的重要度不退", () => {
    const a = mem({ id: "a", importance: 0.5 }), b = mem({ id: "b", importance: 0.5 });
    const { updates, backup } = applyRescore([a, b], new Map([["a", 0.25], ["b", 0.25]]), {}, NOW);
    const run = { id: "r", at: "", checked: ["a", "b"], items: backup };
    const back = planRescoreUndo(run, [{ ...updates[0], importance: 1 }, updates[1]]);
    assert.deepEqual(back.map(entry => entry.importance), [1, 0.5]);
});

test("分開文字合併：之後歸進的事件盒留著", () => {
    const target = mem({ id: "t" });
    const item = { content: "一起看電影", importance: 0.5, tags: [] };
    const merged = mergeDuplicateInto(target, item, NOW);
    const record = buildTextMergeRecord({ target, mergedTarget: merged, item, timeSpan: "a ~ b", sourceApp: "chat", now: NOW });
    const undo = planTextMergeUndo(record, { ...merged, metadata: { ...merged.metadata, boxId: "box1" } }, "c", NOW + 1);
    assert.equal(undo.restoredTarget?.metadata?.boxId, "box1");
});

test("刪除前備份寫不進去：不刪，也不留下假的復原紀錄", async () => {
    const removed: string[] = [];
    await assert.rejects(deleteWithBackup("dx", [mem({ id: "a" })], { remove: async id => { removed.push(id); }, save: async () => true, write: async () => { throw new Error("滿了"); } }));
    assert.equal(removed.length, 0);
    assert.equal(lastDeleteRecord("dx"), undefined);
});

test("記憶相關的鍵都在備份清單裡", () => {
    const json = JSON.stringify(DATA_MODULES.find(module => module.id === "memory"));
    for (const key of ["ai_phone_notewall_events_", "ai_phone_checkphone_events_", "float_char_mood_v1", "float_memory_usage_log_v1", "float_late_messages_v1", "ai_phone_mem_cog_behind_"]) assert.ok(json.includes(key), key);
});
