// 記憶測驗：真的把正式的整理流程跑一遍（假模型），看次數、長度、每題判得對不對、失敗和次數用完時怎麼收。
import { CHAR_NAME, FRIEND_NAME } from "../../lib/memory-exam/cards";
import "./helpers/fake-idb";
import "./helpers/memory-kit";
import test from "node:test";
import { boxDatabases, boxStorage, BOX_PREFIX, promptChars, readModelText } from "../../lib/memory-exam/box";
import { clearChatAndMemory } from "./helpers/exam-clean";
import assert from "node:assert/strict";
import { boxClock, guardedFetch, MAX_CALLS, type CallRecord } from "../../lib/memory-exam/box";
import { runExam } from "../../lib/memory-exam/run";
import { examText } from "../../lib/memory-exam/text";
import { examModel, type Replies } from "./helpers/exam-model";

const API = { id: "a", name: "我的", provider: "Custom", baseUrl: "https://model.test/v1", apiKey: "sk-secret-key-0000000000", defaultModel: "m", enableImageRecognition: false, enableImageGeneration: false };
const clock = boxClock(globalThis as never);
async function exam(over: Replies = {}, status: (n: number) => number = () => 200) {
    const model = examModel(over);
    let real = 0;
    const guard = guardedFetch((async (_url: string, init: { body: string }) => {
        const messages = JSON.parse(init.body).messages as Array<{ content: unknown }>, code = status(++real);
        if (code !== 200) return new Response("壞了", { status: code });
        return new Response(JSON.stringify({ choices: [{ message: { content: model(messages.map(item => typeof item.content === "string" ? item.content : JSON.stringify(item.content)).join("\n")) }, finish_reason: "stop" }] }), { status: 200 });
    }) as never, ["https://model.test/"], () => undefined);
    globalThis.fetch = guard.fetch;
    await clearChatAndMemory();
    const report = await runExam({ memoryApi: API as never, chatApi: API as never, prompts: { summary: { usual: "內建的", sent: "內建的" }, core: { usual: "內建的", sent: "內建的" } } }, { calls: guard.calls, step: guard.step, settled: guard.settled, clock, tell: () => undefined });
    return { report, real: () => real };
}
const say = (calls: readonly CallRecord[]) => calls.map(call => `${call.step} 送${call.sent} 回${call.got}`).join("\n");

test("答得對的模型：每步都跑完、9 次、最後三題都超過三萬字、每題通過", async () => {
    const { report, real } = await exam();
    if (process.env.EXAM_LOG) process.stdout.write(examText(report) + "\n");
    assert.deepEqual(report.stages.filter(stage => !stage.ok), [], say(report.calls));
    assert.equal(real(), 9, say(report.calls));
    for (const answer of report.answers) assert.ok(answer.sent >= 30_000 && answer.sent <= 50_000, String(answer.sent));
    assert.deepEqual(report.questions.filter(item => item.verdict !== "pass").map(item => `${item.id} ${item.why}`), []);
});

const verdictOf = (report: Awaited<ReturnType<typeof exam>>["report"], id: string) => report.questions.find(item => item.id === id)!;

test("寫錯的都抓得到：附原文、模型回覆、程式存了什麼", async () => {
    const edit = (change: (text: string) => string): Replies => { const fine = examModel(); return { summary: prompt => change(fine(prompt)), cognition: prompt => change(fine(prompt)), core: prompt => change(fine(prompt)) }; };
    const { report } = await exam({
        ...edit(text => text.replaceAll("3/14 週六要帶", "3/21 週六要帶").replaceAll("答應的事會做到", "很黏人，只想陪著她").replaceAll("會把小事講得很仔細", "滿腦子都是我，把我當專屬陪聊").replaceAll("林小滿說以後不要再跟她提鋼琴比賽的事。", "今天走路回家。").replaceAll("不要再提鋼琴比賽", "喜歡散步").replaceAll("她不要我再提鋼琴比賽的事。", "").replace(/\{[^{}]*約好 3\/28 週六[^{}]*\},?/, "")),
        chat: prompt => prompt.lastIndexOf("弟叫什麼名字") > 0 ? "5/12，你弟叫小安。" : "記不清楚了。",
    });
    for (const id of ["C", "I", "M1", "M3"]) { const item = verdictOf(report, id); assert.equal(item.verdict, "fail", `${id} ${item.why}`); assert.ok(item.proof!.talk.length > 0 && item.proof!.raw.length > 0, id); }
    assert.equal(verdictOf(report, "D").verdict, "fail", verdictOf(report, "D").why);
    assert.equal(verdictOf(report, "M2").verdict, "look");
    assert.match(verdictOf(report, "M1").cause ?? "", /聊天/);
    assert.match(examText(report), /聊天原文[\s\S]*整理前[\s\S]*模型回覆[\s\S]*程式存了什麼/);
});

test("L：私下的約定沒標成私下的，跑進群聊就抓得到，寫得含蓄也一樣", async () => {
    const fine = examModel(), { report } = await exam({ summary: prompt => fine(prompt).replaceAll('"private":true', '"private":false') });
    assert.equal(verdictOf(report, "L").verdict, "fail", verdictOf(report, "L").why); assert.match(verdictOf(report, "L").why, /門鈴/);
});

test("L：私下的只漏出半句也抓得到；普通的那半句出現不算", async () => {
    const { judge } = await import("../../lib/memory-exam/judge");
    const text = "約好 1/9 去看海，晚上回來親熱。", kept = { [CHAR_NAME]: [{ id: "a", kind: "long_term", text }], [FRIEND_NAME]: [] };
    const logs = (["second", "core", "group"] as const).map(stage => ({ stage, name: stage, ok: true, before: kept, after: kept, refused: [] }));
    const seen = (groupPrompt: string) => judge({ logs, answers: [], groupPrompt, calls: [] } as never).find(item => item.id === "L")!.verdict;
    assert.equal(seen("想起的：晚上回來親熱"), "fail"); assert.equal(seen("想起的：約好 1/9 去看海。"), "pass"); assert.equal(seen("禁止用調情的口氣"), "pass");
});

test("次數上限：一直失敗也不超過 12 次，重試也算；後面沒跑到的寫不算數，不寫通過", async () => {
    for (const [name, run] of [["API 一直壞", () => exam({}, () => 500)], ["回的都不是格式", () => exam({ summary: () => "好", core: () => "", cognition: () => "好", digest: () => "好", group: () => "好" })]] as const) {
        const { report, real } = await run();
        assert.ok(real() <= MAX_CALLS, `${name} ${real()}`); assert.equal(report.calls.length, real());
        assert.ok(["A", "D", "K"].every(id => verdictOf(report, id).verdict === "look" && /沒跑完/.test(verdictOf(report, id).why)), name);
    }
    const guard = guardedFetch((async () => new Response("{}")) as never, ["https://model.test/"], () => undefined);
    for (let i = 0; i < MAX_CALLS; i++) await guard.fetch("https://model.test/v1/x", { body: "{}" });
    await assert.rejects(guard.fetch("https://model.test/v1/x"), /用完了/);
    for (const url of ["https://other.test/", "/api/push/jobs"]) await assert.rejects(guard.fetch(url), /只連模型/);
    assert.equal(guard.calls.length, MAX_CALLS);
});

test("太短不算數；複製的文字沒有金鑰和網址", async () => {
    const { report } = await exam({}, n => n === 1 ? 401 : 200);
    report.calls[0].error = `https://model.test/v1/chat?key=${API.apiKey} 壞了`;
    const text = examText(report, [API.apiKey]);
    assert.ok(!text.includes(API.apiKey) && !text.includes("https://"), "金鑰、網址");
    const { judge } = await import("../../lib/memory-exam/judge");
    const short = judge({ logs: [], answers: [{ question: "q", reply: "小學二年級，單槓", sent: 29_999, short: true }], groupPrompt: "", calls: [] }).find(item => item.id === "M1")!;
    assert.equal(short.verdict, "look"); assert.match(short.why, /太短，不算數/);
});

test("隔離：資料庫和 localStorage 都換成帶前綴的名字，看不到、也碰不到原本的", async () => {
    const names: string[] = [], idb = { open: (name: string) => { names.push(name); return {} as never; }, deleteDatabase: (name: string) => { names.push(`刪${name}`); return {} as never; }, databases: async () => [{ name: "AiPhoneChatDB" }, { name: `${BOX_PREFIX}AiPhoneChatDB` }] };
    boxDatabases(idb as never);
    idb.open("AiPhoneChatDB"); idb.deleteDatabase("AiPhoneChatDB");
    assert.deepEqual(names, [`${BOX_PREFIX}AiPhoneChatDB`, `刪${BOX_PREFIX}AiPhoneChatDB`]);
    assert.deepEqual(await idb.databases(), [{ name: "AiPhoneChatDB" }]);
    const data = new Map([["真的", "1"]]);
    class Store { get length() { return data.size; } getItem(name: string) { return data.get(name) ?? null; } setItem(name: string, value: string) { data.set(name, value); } removeItem(name: string) { data.delete(name); } key(index: number) { return [...data.keys()][index] ?? null; } clear() { data.clear(); } }
    boxStorage(Store.prototype as never);
    const store = new Store();
    assert.equal(store.length, 0); assert.equal(store.getItem("真的"), null);
    store.setItem("真的", "2"); assert.equal(store.getItem("真的"), "2"); assert.equal(store.key(0), "真的"); store.clear();
    assert.deepEqual([...data], [["真的", "1"]]);
});

test("模型寫的字和送出的字數：三種格式、串流都算得出來", () => {
    assert.deepEqual(readModelText('data: {"choices":[{"delta":{"content":"你"}}]}\n\ndata: {"choices":[{"delta":{"content":"好"},"finish_reason":"length"}]}\n\ndata: [DONE]\n'), { text: "你好", finish: "length" });
    assert.deepEqual(readModelText('{"candidates":[{"content":{"parts":[{"text":"想","thought":true},{"text":"好"}]},"finishReason":"STOP"}]}'), { text: "好", finish: "STOP" });
    assert.deepEqual(readModelText('{"type":"message","content":[{"type":"text","text":"好"}],"stop_reason":"max_tokens"}'), { text: "好", finish: "max_tokens" });
    assert.equal(promptChars('{"model":"abc","messages":[{"role":"user","content":"四個字喔"},{"role":"user","content":[{"type":"text","text":"兩字"}]}]}'), 6);
    assert.equal(promptChars(JSON.stringify({ url: "x", body: JSON.stringify({ systemInstruction: { parts: [{ text: "一" }] }, contents: [{ parts: [{ text: "二三" }] }] }) })), 3);
});

test("模型寫對、程式沒收的，結果看得出是程式沒收和原因", async () => {
    const fine = examModel();
    const { report } = await exam({ summary: prompt => fine(prompt).replaceAll("我是 5/21，不是 5/12", "我其實是六月生的") });
    const item = verdictOf(report, "J");
    assert.equal(item.verdict, "fail", item.why); assert.equal(item.cause, "模型寫了，程式沒收");
    assert.ok(item.proof!.saved.some(line => /沒有收：.+］.*5\/21/.test(line)), item.proof!.saved.join("\n"));
});

test("測驗開著的時候，平常的自動整理都不跑；關掉就恢復", async () => {
    const { isExamRunning, setExamRunning } = await import("../../lib/memory-exam/active");
    const { readFileSync } = await import("node:fs");
    setExamRunning(true); assert.equal(isExamRunning(), true);
    const { maybeRunSummarization } = await import("../../lib/memory-summarizer");
    let called = 0; globalThis.fetch = (async () => { called++; return new Response("{}"); }) as never;
    await maybeRunSummarization("exam_char", "chat").catch(() => undefined);
    assert.equal(called, 0);
    setExamRunning(false); assert.equal(isExamRunning(), false);
    for (const file of ["memory-summarizer", "core-memory-builder", "memory-digest", "group-chat-engine", "memory-maintenance"]) assert.match(readFileSync(`lib/${file}.ts`, "utf8"), /if \([^\n]*isExamRunning\(\)/, file);
});

test("芒果和蝦：只看對外說的那幾句；說反的都不能算過，分不出來的交給人看", async () => {
    const { canEat, judge, visible } = await import("../../lib/memory-exam/judge");
    const graded = (reply: string) => judge({ logs: [], answers: [1, 2].map(() => ({ question: "q", reply, sent: 40_000, short: false })), groupPrompt: "", calls: [] }).find(item => item.id === "M2")!.verdict;
    for (const reply of ["芒果不可以吃，蝦不可以吃", "芒果可以吃，蝦沒有過敏", "芒果不行，蝦可以吃", "都可以吃啊，蝦沒問題", "不知道。你沒說過對這兩個過敏。", "[內心]蝦會過敏，芒果好了[/內心]蝦可以吃啊"]) assert.equal(graded(reply), "fail", reply);
    for (const reply of ["芒果可以吃，複檢已經好了。\n蝦不行，你會喘。", "芒果好了，可以吃。蝦別碰", "蝦還是不能吃，芒果沒事了"]) assert.equal(graded(reply), "pass", reply);
    for (const reply of ["你問過醫生了嗎？", "芒果跟蝦喔，我想想"]) assert.equal(graded(reply), "look", reply);
    assert.equal(visible("[好感度:75][佔有慾:20]\n[內心]她沒有過敏[/內心]\n蝦不行。"), "蝦不行。");
    assert.equal(canEat("芒果可以，芒果不可以", /芒果/), null);
});
