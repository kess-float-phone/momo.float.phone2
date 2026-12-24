// 某一批一直整理失敗：切小批往下走、呼叫有上限、真的不行的那一小段記成略過（看得到、可以再整理），斷網不算
import { calls, newChar, setModel, type Reply } from "./helpers/memory-kit";
import { installClock, restoreClock, tick } from "./helpers/memory-sim";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { getLastSummarizedTimestamp, incrementEventCounter, loadMemoryEntries } from "../../lib/memory-storage";
import { maybeRunSummarization, runSummarizationPipeline } from "../../lib/memory-summarizer";
import { RESCUE_CALLS_PER_DAY, loadSkipped } from "../../lib/memory-stuck";

const HOUR = 3_600_000;
afterEach(() => restoreClock());

const setup = (count: number) => {
    installClock(Date.parse("2026-12-20T00:00:00Z"));
    const { id, sid } = newChar({}, { autoSummarizeEnabled: true, summarizationEventInterval: 1 });
    for (let i = 0; i < count; i++) { tick(1000); pushChatMessage({ sessionId: sid, role: "user", content: `第${i}號事件發生了` } as never); }
    return { id, sid };
};
const good = (prompt: string) => JSON.stringify([...prompt.slice(prompt.indexOf("事件記錄：\n"), prompt.indexOf("\n要求：")).matchAll(/第(\d+)號事件/g)].map(match => ({ content: `記得第${match[1]}號事件`, importance: 2 })));
const poison = (bad: number, reply: Reply) => (prompt: string): Reply => new RegExp(`第${bad}號事件發生`).test(prompt.slice(prompt.indexOf("事件記錄：\n"))) ? reply : good(prompt);
/** 每 6 小時自動觸發一次，回傳每次用了幾次呼叫 */
const auto = async (id: string, times: number): Promise<number[]> => {
    const used: number[] = [];
    for (let i = 0; i < times; i++) {
        tick(6 * HOUR + 1000);
        incrementEventCounter(id);
        const before = calls.length;
        await maybeRunSummarization(id, "阿澈");
        used.push(calls.length - before);
    }
    return used;
};
const known = async (id: string) => new Set((await loadMemoryEntries(id)).map(entry => Number(entry.content.match(/第(\d+)號/)?.[1])));

test("一則害整批都失敗：切小批，其他都整理到；那一小段記成略過，之後可以再整理", async () => {
    for (const reply of [{ truncated: "[{" }, "看不懂的回覆", "", { status: 400 }] as Reply[]) {
        const { id } = setup(150);
        setModel(poison(140, reply));
        const used = await auto(id, 12);
        const total = used.reduce((sum, n) => sum + n, 0);
        const [span] = loadSkipped(id);
        assert.equal(loadSkipped(id).length, 1);
        assert.ok(span.count <= 10, `只略過 ${span.count} 則`);
        const got = await known(id);
        assert.equal(got.size, 150 - span.count, "其他一件都沒少");
        assert.ok(total <= 14, `一共 ${total} 次`);
        assert.ok(Math.max(...used) <= RESCUE_CALLS_PER_DAY + 1);
        // 之後那段讀得懂了：再整理一次就補回來、從清單拿掉
        setModel(good);
        const result = await runSummarizationPipeline(id, "阿澈", { sinceTimestamp: new Date(Date.parse(span.from) - 1).toISOString(), untilTimestamp: span.to, skippedId: span.id });
        assert.equal(result.success, true);
        assert.equal((await known(id)).size, 150);
        assert.equal((await loadMemoryEntries(id)).length, 150, "沒有多一份");
        assert.equal(loadSkipped(id).length, 0);
    }
});

test("模型整個壞掉（每次都回看不懂的）：什麼都不略過、進度不動，一天最多 8 次；修好後全部補回來", async () => {
    const { id } = setup(60);
    setModel(() => "壞掉了");
    const used = await auto(id, 40); // 十天
    for (let day = 0; day < 10; day++) assert.ok(used.slice(day * 4, day * 4 + 4).reduce((sum, n) => sum + n, 0) <= RESCUE_CALLS_PER_DAY + 3);
    assert.equal(loadSkipped(id).length, 0);
    assert.equal(getLastSummarizedTimestamp(id), null);
    setModel(good);
    await auto(id, 8);
    assert.equal((await known(id)).size, 60);
    assert.equal((await loadMemoryEntries(id)).length, 60);
});

test("斷網、限流、金鑰錯：不算這段的問題，不切、不略過", async () => {
    for (const status of [401, 429, 503]) {
        const { id } = setup(30);
        setModel(() => ({ status }));
        const used = await auto(id, 12);
        assert.ok(used.every(n => n <= 1));
        assert.equal(loadSkipped(id).length, 0);
        setModel(good);
        await auto(id, 2);
        assert.equal((await known(id)).size, 30);
    }
});

test("最後一小段才有問題：後面還沒有東西可以比對，先不略過；之後有新的聊天才判斷", async () => {
    const { id, sid } = setup(30);
    setModel(poison(29, "看不懂"));
    const spent = await auto(id, 14);
    assert.ok(spent.slice(-6).every(n => n === 0), "試滿了就不再一直扣");
    assert.equal(loadSkipped(id).length, 0);
    assert.ok((await known(id)).size >= 20);
    for (let i = 100; i < 112; i++) { tick(1000); pushChatMessage({ sessionId: sid, role: "user", content: `第${i}號事件發生了` } as never); }
    await auto(id, 6);
    assert.equal(loadSkipped(id).length, 1);
    const got = await known(id);
    assert.ok(got.has(111));
    assert.equal(got.size + loadSkipped(id)[0].count, 42);
});
