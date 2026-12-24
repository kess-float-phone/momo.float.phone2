// 獨立驗證補的：向量合併留底與分開、整條路上只差幾個字的事、出國換時區、刪角色與復原後不外漏
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, loadChatSessions } from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { deleteMemoryEntries, deleteMemoryEntry, loadMemoryEntries, saveMemoryEntry } from "../../lib/memory-storage";
import { loadBindingConfig, saveApiConfigs, loadApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadTextMergeRecords } from "../../lib/memory-text-dedupe";
import { undoTextMerge } from "../../lib/memory-text-merge-runner";
import { eventAtForDateKey, memoryEventDateKey } from "../../lib/memory-event-time";
import { memoryDateLabel } from "../../lib/memory-injector";
import { deleteWithBackup, restoreDeleted } from "../../lib/memory-delete-backup";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { findTopicOverlap, TOPIC_MEMORY_ORIGIN } from "../../lib/group-topic-share";
import { textOf } from "./helpers/her-setup";
import type { MemoryEntry } from "../../lib/memory-types";

const T = Date.now() - 3_600_000;
const chat = (sid: string, texts: string[], start = T) => texts.forEach((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(start + i * 1000).toISOString() } as never));

/** 向量服務：不管什麼文字都回同一個向量（最壞情況） */
async function withSameVector(run: () => Promise<void>): Promise<void> {
    const llm = globalThis.fetch;
    saveApiConfigs([...loadApiConfigs(), { id: "vec", name: "v", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as never);
    const binding = loadBindingConfig() as { embeddingApiConfigId?: string };
    binding.embeddingApiConfigId = "vec";
    saveBindingConfig(binding as never);
    globalThis.fetch = (async (url: string, init: { body: string }) => {
        const input = JSON.parse(init.body).input as string | string[] | undefined;
        return input === undefined ? llm(url, init as never) : new Response(JSON.stringify({ data: [input].flat().map((_, index) => ({ index, embedding: [1, 0, 0] })) }), { status: 200 });
    }) as typeof fetch;
    try { await run(); } finally {
        globalThis.fetch = llm;
        delete binding.embeddingApiConfigId;
        saveBindingConfig(binding as never);
    }
}

test("向量全部一樣的最壞情況：同一批、跟舊記憶比，只差幾個字的事每件都留著", async () => {
    const { id, sid } = newChar();
    await withSameVector(async () => {
        await put(id, `${id}_a`, "約好下午三點在車站見面", { embedding: [1, 0, 0] });
        const next = ["約好下午四點在車站見面", "她週三考試", "她週五考試", "夏以晝送她項鍊", "林曳送她項鍊", "她的貓叫糯米", "她的貓叫湯圓", "答應她去看海", "取消去看海"];
        chat(sid, ["一", "二", "三", "四"]);
        setModel(() => JSON.stringify(next.map(content => ({ content, importance: 3 }))));
        await runSummarizationPipeline(id, "阿澈");
        assert.deepEqual((await loadMemoryEntries(id)).map(entry => entry.content).sort(), ["約好下午三點在車站見面", ...next].sort());
        assert.equal(loadTextMergeRecords(id).length, 0);
    });
});

test("向量合併也留底：可以分開，被併掉的那條時間、向量、來源都回來，原本那條退回原樣", async () => {
    const { id, sid } = newChar();
    await withSameVector(async () => {
        await put(id, `${id}_a`, "她最喜歡喝無糖綠茶", { embedding: [1, 0, 0], importance: 0.25, tags: ["茶"] });
        chat(sid, ["一", "二", "三", "四"]);
        setModel(() => JSON.stringify([{ content: "她喜歡無糖的綠茶", importance: 5, tags: ["綠茶"], entities: ["綠茶"] }]));
        await runSummarizationPipeline(id, "阿澈");
        let all = await loadMemoryEntries(id);
        assert.equal(all.length, 1);
        assert.equal(all[0].importance, 1);
        const [record] = loadTextMergeRecords(id);
        assert.equal(record.merged.content, "她喜歡無糖的綠茶");
        assert.equal((record.targetBefore as MemoryEntry).embedding, undefined, "留底不帶向量，不佔空間");
        assert.deepEqual(await undoTextMerge(id, record.id), { success: true, restoredTarget: true });
        all = await loadMemoryEntries(id);
        const back = all.find(entry => entry.id !== `${id}_a`)!;
        assert.equal(back.content, "她喜歡無糖的綠茶");
        assert.deepEqual(back.embedding, [1, 0, 0]);
        assert.equal(memoryEventDateKey(back, "UTC"), new Date(T).toISOString().slice(0, 10));
        assert.deepEqual(back.metadata?.entities, ["綠茶"]);
        assert.ok(Array.isArray(back.metadata?.sourceSessionIds));
        const kept = all.find(entry => entry.id === `${id}_a`)!;
        assert.equal(kept.importance, 0.25);
        assert.deepEqual(kept.tags, ["茶"]);
        assert.equal(loadTextMergeRecords(id).length, 0);
    });
});

test("群聊話題：約的日子、人不一樣，成員自己整理的那條另外存", () => {
    const at = "2026-12-20T10:00:00.000Z";
    const topic = { id: "t", characterId: "c", sourceApp: "group_chat", type: "long_term", content: "在群「三人行」裡聊過聚餐：大家約好週三晚上在巷口的泰式餐廳聚餐，由阿凱負責訂位，每個人先付三百元訂金", importance: 0.25, createdAt: at, updatedAt: at, metadata: { origin: TOPIC_MEMORY_ORIGIN, groupId: "g", timeSpan: `${at} ~ ${at}` } } as MemoryEntry;
    const batch = { earliest: at, latest: at, groupSessionIds: ["g"] };
    const same = "大家約好週三晚上在巷口的泰式餐廳聚餐，由阿凱負責訂位，每個人先付三百元訂金";
    assert.equal(findTopicOverlap(same, [topic], batch), 0);
    assert.equal(findTopicOverlap(same.replace("週三", "週五"), [topic], batch), -1);
    assert.equal(findTopicOverlap(same.replace("阿凱", "小雨"), [topic], batch), -1);
});

test("出國換時區：只記日期的事還是那一天；在台北改的日期到紐約、東京看都一樣", async () => {
    const before = process.env.TZ;
    try {
        process.env.TZ = "Asia/Taipei";
        const eventAt = eventAtForDateKey("2026-12-10")!;
        const entry = { id: "d", characterId: "c", sourceApp: "chat", type: "long_term", content: "搬家", importance: 0.5, createdAt: eventAt, updatedAt: eventAt, metadata: { timeSpan: "2026-12-10 ~ 2026-12-10", eventAt } } as MemoryEntry;
        for (const zone of ["America/New_York", "Asia/Tokyo", "UTC", "America/Los_Angeles"]) {
            process.env.TZ = zone;
            assert.equal(memoryEventDateKey(entry, zone), "2026-12-10", zone);
            assert.match(memoryDateLabel(entry, Date.parse("2026-12-20T12:00:00Z"), zone), /12\/10/);
        }
        // 角色在紐約、她在台北：整理時列出的舊記憶日期也不能差一天
        process.env.TZ = "Asia/Taipei";
        const { id, sid } = newChar({ timeZone: "America/New_York" });
        await saveMemoryEntry({ ...entry, id: `${id}_d`, characterId: id });
        chat(sid, ["搬家的事", "嗯", "三", "四"]);
        setModel(() => "[]");
        await runSummarizationPipeline(id, "阿澈");
        assert.match(calls[0], /\[M1\] 2026-12-10：搬家/);
    } finally { process.env.TZ = before; }
});

test("刪角色連記憶一起刪、再復原：別的角色從頭到尾都看不到他的私聊", async () => {
    const gone = newChar();
    await put(gone.id, `${gone.id}_s`, "小美把日記藏在鞋盒裡");
    const chars = loadCharacters();
    const stay = newChar();
    saveCharacters([...chars, ...loadCharacters()] as never);
    const session = loadChatSessions().find(item => item.id === stay.sid)!;
    const ask = [{ id: "q", sessionId: stay.sid, role: "user", content: "我把日記藏在哪", status: "sent", createdAt: new Date().toISOString() }];
    const seen = async () => (await buildChatPromptMessages(session, ask as never, { noLiveLocation: true } as never)).llmMessages.map(message => textOf(message)).join("\n");
    const deps = { remove: deleteMemoryEntry, removeAll: deleteMemoryEntries, save: saveMemoryEntry };
    assert.ok(!(await seen()).includes("鞋盒"));
    const record = await deleteWithBackup(gone.id, await loadMemoryEntries(gone.id), deps, "阿澈");
    saveCharacters(loadCharacters().filter(item => item.id !== gone.id));
    assert.ok(!(await seen()).includes("鞋盒"));
    await restoreDeleted(gone.id, deps, record!.id);
    assert.equal((await loadMemoryEntries(gone.id)).length, 1);
    assert.ok(!(await seen()).includes("鞋盒"));
    assert.equal((await loadMemoryEntries(stay.id)).length, 0);
});

test("同樣的經歷隔 3 天以上再發生：另存一條、想起時兩次都看得到；喜好、習慣、同一次重提照舊合併", async () => {
    const { id, sid } = newChar({ timeZone: "Asia/Taipei" });
    const day = 86_400_000;
    const start = T - 20 * day;
    const round = async (at: number, list: object[]) => {
        chat(sid, ["一一一", "二二二", "三三三", "四四四"], at);
        setModel(() => JSON.stringify(list.map(item => ({ importance: 3, ...item }))));
        await runSummarizationPipeline(id, "阿澈");
        return (await loadMemoryEntries(id)).map(entry => entry.content);
    };
    const hotpot = { content: "她和佳穎去吃了麻辣鍋", category: "experience" }, likes = { content: "她討厭香菜", category: "preference" }, habit = { content: "她每天早上去跑步", category: "experience" }, fact = { content: "她住在三樓", category: "daily" };
    await round(start, [hotpot, likes, habit, fact]);
    assert.equal((await round(start + 2 * day, [hotpot, likes, habit, fact])).length, 4, "兩天內重提是同一次");
    const after = await round(start + 6 * day, [hotpot, likes, habit, fact]);
    assert.equal(after.length, 5);
    assert.equal(after.filter(text => text === hotpot.content).length, 2);
    assert.equal((await round(start + 7 * day, [hotpot])).length, 5, "併到最近那次，不是越存越多");
    assert.equal(loadTextMergeRecords(id).length, 0);
    const { formatLongTermMemories } = await import("../../lib/memory-injector");
    const block = formatLongTermMemories((await loadMemoryEntries(id)).filter(entry => entry.content === hotpot.content));
    assert.equal(block.split("\n").length, 2);
});

test("消化時放不下的事輪流看：30 件最多 4 次就每件都看過一輪；每次照樣最多 12 件、一次呼叫", async () => {
    const { installClock, restoreClock, tick } = await import("./helpers/memory-sim");
    const { runDigest } = await import("../../lib/memory-digest");
    installClock(Date.now());
    try {
        const { id } = newChar();
        for (let i = 0; i < 30; i++) await put(id, `${id}_w${i}`, `放不下的第${i}件`, { importance: (i % 10) / 10, metadata: { room: "unresolved", unresolvedState: "open" } });
        const lastSeen = new Map<number, number>();
        let widest = 0;
        for (let round = 1; round <= 16; round++) {
            tick(86_400_000);
            setModel(() => "{}");
            assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
            assert.equal(calls.length, 1);
            const shown = [...calls[0].matchAll(/放不下的第(\d+)件/g)].map(match => Number(match[1]));
            assert.equal(shown.length, 12);
            for (const i of shown) { widest = Math.max(widest, round - (lastSeen.get(i) ?? 0)); lastSeen.set(i, round); }
        }
        assert.equal(lastSeen.size, 30);
        assert.ok(widest <= 4, `最久隔 ${widest} 次`);
        // 最重要的幾件每次都在
        for (const i of [9, 19, 29]) assert.equal(lastSeen.get(i), 16);
        // 輪到的紀錄存不進去就整次不做，不會看過卻沒記
        assert.equal((await loadMemoryEntries(id)).length, 30);
    } finally { restoreClock(); }
});

test("核心記憶：每條附上角色那邊的日期，寫明不要照抄；認知那份不附；一樣兩次呼叫", async () => {
    const { runCoreMemoryPipeline } = await import("../../lib/core-memory-builder");
    const { formatCoreMemories } = await import("../../lib/memory-injector");
    const { retrieveCoreMemoriesForPrompt } = await import("../../lib/memory-service");
    const { loadMemoryConfig, saveMemoryConfig } = await import("../../lib/memory-storage");
    const { id } = newChar({ timeZone: "America/New_York" });
    // 台北 1/1 早上十一點，紐約還是 12/31
    await put(id, `${id}_a`, "兩人說好$&在一起", { metadata: { eventAt: "2026-01-01T03:00:00.000Z" } });
    await put(id, `${id}_b`, "一起搬家", { metadata: { timeSpan: "2026-02-03 ~ 2026-02-03", eventAt: "2026-02-03T04:00:00.000Z" } });
    await put(id, `${id}_c`, "很久以前的事", { metadata: { origin: "import", importId: "i" } });
    for (const prompt of [undefined, "整理核心記憶整理助手：{{events}}"]) {
        if (prompt) saveMemoryConfig({ ...loadMemoryConfig(), coreMemoryPrompt: prompt });
        setModel(p => p.includes("核心記憶整理助手") ? "兩人在一起了。" : '{"user_now":["剛搬家"]}');
        assert.equal((await runCoreMemoryPipeline(id, "阿澈", { force: true })).success, true);
        assert.equal(calls.length, 2);
        assert.match(calls[0], /- 2025-12-31：兩人說好\$&在一起/);
        assert.match(calls[0], /- 2026-02-03：一起搬家/);
        assert.match(calls[0], /- 以前（沒寫日期）：很久以前的事/);
        assert.match(calls[0], /禁止照抄日期或逐條列時間/);
        if (!prompt) assert.match(calls[0], /時間跨度：2025-12-31 至 2026-02-03/);
        assert.ok(!calls[1].includes("2026-02-03"), "認知清單照舊不附日期");
    }
    // 角色說話時看到的核心記憶沒有逐條日期
    assert.doesNotMatch(formatCoreMemories(await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())), /\d{4}-\d{2}-\d{2}/);
    const { DEFAULT_CORE_MEMORY_PROMPT } = await import("../../lib/memory-types");
    saveMemoryConfig({ ...loadMemoryConfig(), coreMemoryPrompt: DEFAULT_CORE_MEMORY_PROMPT });
});
