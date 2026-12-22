import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MEMORY_CONFIG, matchSummaryTier } from "../../lib/memory-types";
import { summarizedRawSkip } from "../../lib/short-term-assembler";
import { setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { chunkImportText, cleanImportText, importItemToEntry, listImportBatches, parseImportItems, runMemoryImport, IMPORT_MAX_CHARS } from "../../lib/memory-import";
import { cognitionEntriesForPrompt, coverage, mergeCognitionBlock, parseImpressionProfile, profilePromptLine } from "../../lib/memory-cognition";
import { mergeDuplicateInto } from "../../lib/memory-scoring";
import { applyRerank, parseRerankResponse, rerankUrl, takeWithinBudget } from "../../lib/memory-rerank";
import { pickMoodMemories } from "../../lib/memory-mood-context";
import { formatGroupTopics, loadGroupTopics, nextTopicBatch, parseTopicBoxes, pickTopicBoxes, runGroupTopicBatch, type TopicBox, type TopicLine } from "../../lib/group-topic-boxes";
import type { MemoryEntry } from "../../lib/memory-types";
import { DAY, NOW, mem } from "./helpers/factory";

// ── 1. 整理節奏三檔 ──

test("整理節奏：兩個數字都對上才算那一檔，原本的設定顯示自訂", () => {
    assert.equal(matchSummaryTier(DEFAULT_MEMORY_CONFIG), null);
    assert.equal(matchSummaryTier({ summarizationEventInterval: 100, summarizedRawTail: 200 }), "relaxed");
    assert.equal(matchSummaryTier({ summarizationEventInterval: 50, summarizedRawTail: 100 }), "standard");
    assert.equal(matchSummaryTier({ summarizationEventInterval: 20, summarizedRawTail: 50 }), "tight");
    assert.equal(matchSummaryTier({ summarizationEventInterval: 20, summarizedRawTail: 100 }), null);
    assert.equal(matchSummaryTier({ summarizationEventInterval: 20 }), null);
});

test("整理節奏：保留的原文則數照設定", () => {
    const ts = (i: number) => new Date(Date.UTC(2026, 1, 1, 0, i)).toISOString();
    setLastSummarizedTimestamp("tier", ts(200));
    const pool = Array.from({ length: 150 }, (_, i) => ({ kind: "history", timestamp: ts(i) }));
    assert.equal(summarizedRawSkip(pool, { summarizedRawTail: 100 }, "tier", () => true).size, 50);
    assert.equal(summarizedRawSkip(pool, { summarizedRawTail: 50 }, "tier", () => true).size, 100);
});

// ── 2. 搬家 ──

test("搬家：清理文字並按段落分批，最多 5 萬字", () => {
    assert.equal(cleanImportText("a\u200B b  \r\n\r\n\r\n\r\nc"), "a b\n\nc");
    assert.equal(cleanImportText("字".repeat(IMPORT_MAX_CHARS + 10)).length, IMPORT_MAX_CHARS);
    const text = Array.from({ length: 10 }, (_, i) => `第${i}段`.padEnd(900, "。")).join("\n\n");
    const chunks = chunkImportText(text, 2000);
    assert.ok(chunks.length >= 5);
    assert.ok(chunks.every(chunk => chunk.length <= 2000));
    assert.equal(chunks.join("\n\n"), text);
    assert.ok(chunkImportText("長".repeat(5000), 2000).every(chunk => chunk.length <= 2000));
});

test("搬家：解析日期、不帶便利貼與糾正；重複的不新增，標上搬家來源", () => {
    const items = parseImportItems('[{"content":"去年一起看海","importance":4,"room":"bond","mood":"happy","date":"2025-07-01","pin_days":5,"correct":"M1"},{"content":"養了貓","date":"不知道"}]')!;
    assert.equal(items.length, 2);
    assert.equal(items[0].date, "2025-07-01");
    assert.equal(items[0].pinDays, undefined);
    assert.equal(items[0].correct, undefined);
    assert.equal(items[1].date, undefined);
    const entry = importItemToEntry(items[0], { characterId: "c1", importId: "imp1", now: NOW, index: 0, existing: [] })!;
    assert.equal(entry.metadata?.origin, "import");
    assert.equal(entry.metadata?.importId, "imp1");
    assert.equal(entry.metadata?.room, "bond");
    assert.equal(entry.metadata?.timeSpan, "2025-07-01 ~ 2025-07-01");
    assert.equal(importItemToEntry(items[0], { characterId: "c1", importId: "imp1", now: NOW, index: 1, existing: [{ content: "去年一起看海！" }] }), null);
    assert.equal(parseImportItems("不是 JSON"), null);
});

test("搬家：只新增、不動既有記憶，分批回報進度，失敗的批次不影響已存的", async () => {
    const existing = mem({ content: "原本就記得的事" });
    const saved: MemoryEntry[] = [];
    const progress: number[] = [];
    let call = 0;
    const text = ["第一段：一起去了動物園", "第二段：壞掉的回覆", "第三段：原本就記得的事"].map(part => part.padEnd(2500, "。")).join("\n\n");
    const replies = [
        '[{"content":"我們一起去了動物園","room":"bond"},{"content":"他很怕長頸鹿"}]',
        "壞掉了",
        '[{"content":"原本就記得的事"}]',
    ];
    const result = await runMemoryImport("c1", "小克", text, {
        call: async () => ({ content: replies[call++] }),
        loadExisting: async () => [existing],
        save: async entry => { saved.push(entry); return true; },
    }, p => progress.push(p.done), () => NOW);
    assert.equal(result.success, true);
    assert.equal(result.added, 2);
    assert.equal(result.failedParts, 1);
    assert.deepEqual(progress, [0, 1, 2, 3]);
    assert.ok(saved.every(entry => entry.metadata?.origin === "import" && entry.metadata?.importId === result.importId));
    assert.ok(!saved.some(entry => entry.id === existing.id));
    assert.deepEqual(listImportBatches([...saved, existing]).map(batch => [batch.importId, batch.count]), [[result.importId, 2]]);
});

// ── 3. 常駐認知的得知時間與印證次數 ──

test("常駐認知：同一條沿用得知時間，新記憶又提到就多算一次；新條目從 1 次算起", () => {
    const current = [
        { text: "他在準備研究所考試", since: "2026-05-01T00:00:00.000Z", seen: 2 },
        { text: "喜歡無糖綠茶", since: "2026-04-01T00:00:00.000Z" },
        { text: "怕打雷", manual: true },
    ];
    const merged = mergeCognitionBlock(current, ["他在準備研究所考試", "喜歡喝無糖綠茶", "最近開始跑步"], 6, {
        now: "2026-06-15T00:00:00.000Z",
        evidence: ["他說研究所考試下個月就要考了", "今天又怕打雷了"],
    });
    assert.deepEqual(merged[0], { text: "怕打雷", manual: true, seen: 2 });
    assert.deepEqual(merged[1], { text: "他在準備研究所考試", since: "2026-05-01T00:00:00.000Z", seen: 3 });
    assert.deepEqual(merged[2], { text: "喜歡喝無糖綠茶", since: "2026-04-01T00:00:00.000Z" });
    assert.deepEqual(merged[3], { text: "最近開始跑步", since: "2026-06-15T00:00:00.000Z", seen: 1 });
    // 沒給 evidence 的舊呼叫方式照舊
    assert.deepEqual(mergeCognitionBlock([], ["a 條"], 3).map(item => item.text), ["a 條"]);
    assert.ok(coverage("研究所考試", "他說研究所考試下個月") > 0.9);
});

test("總結合併重複記憶時記下印證次數", () => {
    const base = mem({ content: "喜歡貓" });
    const once = mergeDuplicateInto(base, { content: "喜歡貓", importance: 0.5, tags: [] }, NOW);
    const twice = mergeDuplicateInto(once, { content: "喜歡貓", importance: 0.5, tags: [] }, NOW + 1000);
    assert.equal(once.metadata?.confirmed, 2);
    assert.equal(twice.metadata?.confirmed, 3);
    assert.equal(twice.metadata?.confirmedAt, new Date(NOW + 1000).toISOString());
});

// ── 4. 印象側寫 ──

test("印象側寫：從整理輸出讀出，注入時精簡且不重複長期印象", () => {
    const profile = parseImpressionProfile('{"user_now":[],"profile":{"values":"很看重家人","habits":"晚上才回訊息","emotions":"","personality":"嘴硬心軟","changes":"最近比較常笑","extra":"不要"}}')!;
    assert.deepEqual(Object.keys(profile), ["values", "habits", "personality", "changes"]);
    assert.equal(parseImpressionProfile('{"profile":{}}'), null);
    const line = profilePromptLine(profile, ["嘴硬心軟"]);
    assert.ok(line.startsWith("【我對你的了解】"));
    assert.ok(line.includes("價值觀：很看重家人"));
    assert.ok(!line.includes("嘴硬心軟"));
    assert.equal(profilePromptLine({ values: "長".repeat(80) }).length, "【我對你的了解】價值觀：".length + 60);
    const entries: MemoryEntry[] = [
        mem({ type: "cognition", meta: { block: "impression", items: [{ text: "嘴硬心軟" }] } }),
        mem({ type: "cognition", meta: { block: "profile", profile } }),
    ];
    const prompt = cognitionEntriesForPrompt(entries).map(entry => entry.content);
    assert.equal(prompt.length, 2);
    assert.ok(prompt[1].includes("很看重家人"));
});

// ── 5. 重排序 ──

test("重排序：讀分數、依分數排、沒分數的照原順序在後，再依預算取用", () => {
    assert.equal(rerankUrl("https://x.test/v1/"), "https://x.test/v1/rerank");
    assert.equal(rerankUrl("https://x.test/v1/rerank"), "https://x.test/v1/rerank");
    const scores = parseRerankResponse({ results: [{ index: 2, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }, { index: 9, relevance_score: 1 }] }, 4)!;
    assert.deepEqual([...scores.entries()], [[2, 0.9], [0, 0.1]]);
    assert.equal(parseRerankResponse({ error: "bad" }, 4), null);
    assert.deepEqual(parseRerankResponse({ data: [{ index: 1, score: 0.5 }] }, 2), new Map([[1, 0.5]]));
    const docs = ["a", "b", "c", "d"].map(content => ({ content }));
    assert.deepEqual(applyRerank(docs, scores).map(doc => doc.content), ["c", "a", "b", "d"]);
    const long = [{ content: "x".repeat(50) }, { content: "y" }, { content: "z" }];
    assert.deepEqual(takeWithinBudget(long, 2, 20, text => text.length).map(doc => doc.content), ["y", "z"]);
});

// ── 6. 心情評估讀記憶 ──

test("心情評估帶的記憶：聊到的先，不夠補情緒重的，合計不超過上限", () => {
    const entries = [
        mem({ content: "上次他放我鴿子，說好去看展沒來", importance: 0.8, meta: { room: "unresolved", unresolvedState: "open", mood: "hurt" } }),
        mem({ content: "第一次一起看展，很開心", importance: 0.6, meta: { mood: "happy" } }),
        mem({ content: "今天吃了麵", importance: 0.2, meta: { mood: "calm" } }),
        mem({ content: "他送我一束花", importance: 0.9, meta: { room: "bond", mood: "tender" } }),
    ];
    const picked = pickMoodMemories(entries, "週末要不要一起去看展？");
    assert.ok(picked[0].includes("看展"));
    assert.ok(picked.some(text => text.includes("送我一束花")));
    assert.ok(!picked.some(text => text.includes("吃了麵")));
    assert.ok(pickMoodMemories(entries, "看展", { maxChars: 20 }).join("").length <= 20);
    assert.deepEqual(pickMoodMemories([], "看展"), []);
});

// ── 7. 群聊公共話題盒 ──

const line = (i: number): TopicLine => ({ id: `g${i}`, at: new Date(Date.UTC(2026, 2, 1, 0, i)).toISOString(), text: `[阿明]: 第${i}句` });

test("話題盒：最近 40 則不整理，累積 100 則才整理，一次最多 150 則", () => {
    const lines = Array.from({ length: 139 }, (_, i) => line(i));
    assert.equal(nextTopicBatch(lines, undefined).length, 0);
    assert.equal(nextTopicBatch([...lines, line(139)], undefined).length, 100);
    const many = Array.from({ length: 300 }, (_, i) => line(i));
    const batch = nextTopicBatch(many, undefined);
    assert.equal(batch.length, 150);
    assert.equal(nextTopicBatch(many, batch[batch.length - 1].at).length, 110);
    assert.equal(nextTopicBatch(lines.slice(0, 55), undefined, { manual: true }).length, 15);
});

test("話題盒：解析、挑相關的放進提示詞、限制字數", () => {
    const batch = [line(1), line(2)];
    const boxes = parseTopicBoxes('[{"title":"週末露營","summary":"阿明提議去露營，小美說要帶烤肉架","tags":["露營"]},{"title":"空的","summary":""}]', batch, NOW, () => "b1")!;
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].from, batch[0].at);
    assert.equal(boxes[0].count, 2);
    assert.equal(parseTopicBoxes("亂碼", batch, NOW, () => "x"), null);
    const other: TopicBox = { ...boxes[0], id: "b2", title: "期末考", summary: "大家在抱怨期末考", tags: ["考試"], to: "2026-03-02T00:00:00.000Z" };
    assert.deepEqual(pickTopicBoxes([boxes[0], other], "露營要帶什麼").map(box => box.id), ["b1"]);
    assert.deepEqual(pickTopicBoxes([boxes[0], other], "沒有關係的話").map(box => box.id), ["b2"]);
    assert.deepEqual(pickTopicBoxes([boxes[0], other], "露營 期末考", 2, 10), []);
    assert.ok(formatGroupTopics([boxes[0]]).includes("週末露營"));
    assert.equal(formatGroupTopics([]), "");
});

test("話題盒：整理後存進群的資料、推進水位；失敗時水位不動", async () => {
    const lines = Array.from({ length: 150 }, (_, i) => line(i));
    const failed = await runGroupTopicBatch("grp1", "測試群", lines, async () => ({ content: "壞掉" }), { now: () => NOW });
    assert.equal(failed.added, 0);
    assert.equal(loadGroupTopics("grp1").through, undefined);
    // 失敗後的冷卻期間自動整理不再試；過了冷卻才再試
    const ok = await runGroupTopicBatch("grp1", "測試群", lines, async () => ({ content: '[{"title":"話題","summary":"大家聊了很多"}]' }), { now: () => NOW + DAY });
    assert.equal(ok.added, 1);
    const state = loadGroupTopics("grp1");
    assert.equal(state.boxes.length, 1);
    assert.equal(state.through, lines[109].at);
    assert.equal(loadGroupTopics("grp-other").boxes.length, 0);
});
