// 弄壞測試：整理途中關掉、斷網、壞格式、空間滿、兩個分頁、時間被調過。
// 每次都用重說一遍的假模型（第二次寫法跟第一次不同），所以多存一份一定看得出來，不會剛好被文字去重遮掉。
import { newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { getLastSummarizedTimestamp, incrementEventCounter, loadMemoryEntries, setLastCoreSummarizedTimestamp } from "../../lib/memory-storage";
import { maybeRunSummarization, runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { loadCognitionState, rewriteCognition, saveCognitionBlock } from "../../lib/memory-cognition";
import { SUMMARY_BACKOFF_KEY, clearBackoff, inBackoff } from "../../lib/memory-backoff";
import { loadTextMergeRecords } from "../../lib/memory-text-dedupe";
import { runMemoryImport } from "../../lib/memory-import";
import { kvGet, kvSet } from "../../lib/kv-db";
import { lateMessageIds } from "../../lib/late-messages";

const T = Date.now() - 3_600_000;
const FACTS = ["搬到高雄", "買了薄荷", "弄丟鑰匙", "學會游泳", "養了烏龜", "考到駕照", "剪了短髮", "換了工作"];
const chat = (sid: string, texts: string[], start: number, step = 1000) => texts.forEach((content, i) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(start + i * step).toISOString() } as never));
let wording = 0;
/** 照事件原文寫，每次呼叫換一種講法 */
const summarize = (prompt: string): string => {
    const style = ++wording;
    const events = prompt.slice(prompt.indexOf("事件記錄：\n"), prompt.indexOf("\n要求："));
    return JSON.stringify(FACTS.filter(fact => events.includes(fact)).map(fact => ({ content: `${"甲乙丙丁戊己庚辛壬癸"[style % 10]}寫法記得她${fact}這回事`, importance: 3 })));
};
const count = async (id: string) => {
    const all = (await loadMemoryEntries(id)).filter(entry => entry.type === "long_term");
    return FACTS.map(fact => all.filter(entry => entry.content.includes(fact)).length);
};
const run = (id: string) => runSummarizationPipeline(id, "阿澈").catch(error => ({ success: false, error: String(error) }));
const ONCE = FACTS.map(() => 1);

afterEach(() => { idbFaults.op = undefined; idbFaults.open = undefined; idbFaults.kv = undefined; });

for (const lostProgress of [false, true]) test(`整理到任何一步關掉，再開：不漏、不多一份${lostProgress ? "（進度也來不及存）" : ""}`, async () => {
    let steps = 0;
    for (let killAt = 1; ; killAt++) {
        const { id, sid } = newChar();
        await put(id, `${id}_old`, "她喜歡下雨");
        chat(sid, FACTS, T);
        let step = 0;
        const tickStep = () => { if (++step >= killAt) throw new DOMException("page closed", "AbortError"); };
        idbFaults.op = tickStep;
        setModel(prompt => { tickStep(); return summarize(prompt); });
        const before = kvGet(`ai_phone_mem_last_sum_${id}`);
        await run(id);
        const finished = step < killAt;
        idbFaults.op = undefined;
        if (lostProgress) kvSet(`ai_phone_mem_last_sum_${id}`, before ?? "");
        const mark = getLastSummarizedTimestamp(id);
        if (mark) assert.deepEqual(await count(id), ONCE, `第 ${killAt} 步：進度走了資料要在`);
        clearBackoff(SUMMARY_BACKOFF_KEY, id);
        setModel(summarize);
        chat(sid, ["一", "二", "三", "四"], T + 100_000);
        await run(id);
        assert.deepEqual(await count(id), ONCE, `第 ${killAt} 步關掉`);
        steps = killAt;
        if (finished) break;
        assert.ok(killAt < 200);
    }
    assert.ok(steps > 6, `試了 ${steps} 個中斷點`);
});

test("斷網、限流、回空的、回一半、壞格式：不記、不推進度、下次照樣整理到", async () => {
    const replies = [{ status: 503 }, { status: 429 }, "", { truncated: '[{"content":"寫到一半' }, "整理好了：[{content: 壞}]", '[{"text":"欄位不對"}]', '[{"content":"寫到一半","importance":3},{"content":"沒收'];
    for (const reply of replies) {
        const { id, sid } = newChar();
        chat(sid, FACTS, T);
        setModel(() => reply);
        assert.equal((await run(id)).success, false, JSON.stringify(reply));
        assert.equal(getLastSummarizedTimestamp(id), null);
        assert.equal((await loadMemoryEntries(id)).length, 0);
        setModel(summarize);
        await run(id);
        assert.deepEqual(await count(id), ONCE);
    }
});

test("空間滿：存到第幾條滿的都一樣，整批退回、進度不動，清出空間後補得回來", async () => {
    for (let at = 1; at <= FACTS.length; at++) {
        const { id, sid } = newChar();
        chat(sid, FACTS, T);
        setModel(summarize);
        let puts = 0;
        idbFaults.op = kind => { if (kind === "put" && ++puts >= at) throw new DOMException("full", "QuotaExceededError"); };
        const result = await run(id);
        assert.equal(result.success, false);
        assert.match(result.error!, /寫入失敗/);
        idbFaults.op = undefined;
        assert.equal((await loadMemoryEntries(id)).length, 0, "不留半批");
        assert.equal(getLastSummarizedTimestamp(id), null);
        await run(id);
        assert.deepEqual(await count(id), ONCE);
    }
});

test("記憶庫一時打不開：不當成沒有記憶，不推進度；手動寫的常駐認知不會被洗掉", async () => {
    const { id, sid } = newChar();
    chat(sid, FACTS, T);
    await saveCognitionBlock(id, "promises", [{ text: "我自己寫的約定", manual: true }]);
    // 讀出來之後才壞：等模型回來時打不開
    setModel(() => { idbFaults.open = () => true; return '{"promises":["模型寫的"]}'; });
    await assert.rejects(rewriteCognition(id, "阿澈", "- 新的事"));
    idbFaults.open = undefined;
    assert.deepEqual((await loadCognitionState(id)).promises.map(item => item.text), ["我自己寫的約定"]);
    idbFaults.open = () => true;
    let asked = 0;
    setModel(prompt => { asked++; return summarize(prompt); });
    assert.equal((await run(id)).success, false);
    assert.equal(asked, 0, "讀不到舊記憶就不花這次呼叫");
    idbFaults.open = undefined;
    assert.equal(getLastSummarizedTimestamp(id), null);
    await run(id);
    assert.deepEqual(await count(id), ONCE);
});

test("兩個分頁同時整理：只有一個真的跑；另一個分頁拿著舊進度再跑也不會重記", async () => {
    const held = new Set<string>();
    const nav = globalThis.navigator as unknown as Record<string, unknown>;
    const original = Object.getOwnPropertyDescriptor(nav, "locks");
    Object.defineProperty(nav, "locks", { configurable: true, value: {
        request: async (name: string, _options: unknown, fn: (lock: unknown) => unknown) => {
            if (held.has(name)) return fn(null);
            held.add(name);
            try { return await fn({ name }); } finally { held.delete(name); }
        },
    } });
    try {
        const { id, sid } = newChar();
        chat(sid, FACTS, T);
        let asked = 0;
        setModel(prompt => { asked++; return summarize(prompt); });
        held.add(`float_memory_summary_${id}`); // 別的分頁正在跑
        assert.equal((await run(id)).success, false);
        assert.equal(asked, 0);
        held.clear();
        const stale = kvGet(`ai_phone_mem_last_sum_${id}`) ?? "";
        await run(id);
        kvSet(`ai_phone_mem_last_sum_${id}`, stale); // 這個分頁的進度還是舊的
        await run(id);
        assert.equal(asked, 1);
        assert.deepEqual(await count(id), ONCE);
    } finally {
        if (original) Object.defineProperty(nav, "locks", original); else delete nav.locks;
    }
});

test("手機時間調快過再調回來：之後的聊天照樣整理，冷卻與核心記憶不會卡到那個時間", async () => {
    const { id, sid } = newChar({}, { autoSummarizeEnabled: true, summarizationEventInterval: 1 });
    const year = 365 * 86_400_000;
    chat(sid, ["未來一", "未來二", "未來三", "未來四"], Date.now() + year);
    setModel(() => "[]");
    await run(id);
    // 調回來之後才聊的，時間比整理進度還早
    for (const fact of FACTS) pushChatMessage({ sessionId: sid, role: "user", content: fact } as never);
    assert.equal(lateMessageIds(id).size, FACTS.length);
    kvSet(SUMMARY_BACKOFF_KEY, JSON.stringify({ [id]: { failures: 3, lastAttemptAt: Date.now() + year } }));
    incrementEventCounter(id);
    setModel(summarize);
    await maybeRunSummarization(id, "阿澈");
    assert.deepEqual(await count(id), ONCE);
    assert.equal(inBackoff({ failures: 1, lastAttemptAt: Date.now() + year }, Date.now()), false);
    setLastCoreSummarizedTimestamp(id, new Date(Date.now() + year).toISOString());
    await put(id, `${id}_core`, "核心", { type: "core" });
    let seen = "";
    setModel(prompt => { seen ||= prompt; return "核心內容"; });
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.ok(seen.includes("搬到高雄"));
});

test("合併的留底寫不進去：整批不動，下次再來；重來一次不會留兩筆", async () => {
    const { id, sid } = newChar();
    await put(id, `${id}_old`, "和小花一起去看了恐怖電影，嚇哭", { createdAt: new Date(T).toISOString() });
    chat(sid, ["看電影", "嗯", "好", "哈"], T);
    setModel(() => JSON.stringify([{ content: "和小花一起去看了恐怖電影", importance: 5 }]));
    const full = () => { throw new DOMException("full", "QuotaExceededError"); };
    idbFaults.kv = key => { if (key.startsWith("float_memory_text_merge")) full(); };
    await run(id);
    assert.equal((await loadMemoryEntries(id))[0].importance, 0.25, "沒留底就不併");
    idbFaults.kv = undefined;
    // 換成留底寫好了、記憶寫不進去
    idbFaults.op = kind => { if (kind === "put") full(); };
    await run(id);
    assert.equal((await loadMemoryEntries(id))[0].importance, 0.25);
    idbFaults.op = undefined;
    await run(id);
    assert.equal((await loadMemoryEntries(id)).length, 1);
    assert.equal((await loadMemoryEntries(id))[0].importance, 1);
    assert.equal(loadTextMergeRecords(id).length, 1);
});

test("匯入之後再整理：同一件事不會多一份；匯入到一半空間滿了，已存的照留、不會說成全部成功", async () => {
    const { id, sid } = newChar();
    const { saveMemoryEntry } = await import("../../lib/memory-storage");
    const deps = { call: async () => ({ content: JSON.stringify([{ content: "她搬到高雄", importance: 3 }, { content: "她買了薄荷", importance: 3 }]) }), loadExisting: () => loadMemoryEntries(id), save: saveMemoryEntry };
    let puts = 0;
    idbFaults.op = kind => { if (kind === "put" && ++puts === 2) throw new DOMException("full", "QuotaExceededError"); };
    const partial = await runMemoryImport(id, "阿澈", "搬家紀錄", deps);
    idbFaults.op = undefined;
    assert.equal(partial.added, 1);
    assert.ok(partial.error);
    await runMemoryImport(id, "阿澈", "搬家紀錄", deps);
    chat(sid, ["搬到高雄", "買了薄荷", "三", "四"], T);
    setModel(() => JSON.stringify([{ content: "她搬到高雄。", importance: 3 }, { content: "她買了薄荷！", importance: 3 }]));
    await run(id);
    assert.equal((await loadMemoryEntries(id)).length, 2);
});
