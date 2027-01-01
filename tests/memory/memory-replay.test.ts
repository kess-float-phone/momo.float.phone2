// 離線重放：真模型那次測驗的 11 份原始回覆，照原本的順序餵回去，看程式存了什麼。不打 API。
import "./helpers/fake-idb";
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boxClock, guardedFetch } from "../../lib/memory-exam/box";
import { EDITED_ID, runExam } from "../../lib/memory-exam/run";
import { HER_EDIT } from "../../lib/memory-exam/cards";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt } from "../../lib/memory-service";
import { loadCognitionState } from "../../lib/memory-cognition";
import { parseSummaryItems } from "../../lib/memory-scoring";
import { clearChatAndMemory } from "./helpers/exam-clean";
import { examKind } from "./helpers/exam-model";

const SAID = (JSON.parse(readFileSync("tests/memory/fixtures/exam-replies.json", "utf8")) as Array<{ raw: string }>).map(item => item.raw);
const API = { id: "a", name: "我的", provider: "Custom", baseUrl: "https://model.test/v1", apiKey: "k", defaultModel: "m", enableImageRecognition: false, enableImageGeneration: false };
const clock = boxClock(globalThis as never);
const markOf = (prompt: string, about: string) => prompt.split("\n").find(line => /^\[M\d+\]/.test(line) && line.includes(about))?.match(/M\d+/)?.[0] ?? "M99";
/** 常駐認知、消化併成一次之後，兩份錄下來的回覆合在一起給 */
const together = (...parts: string[]) => JSON.stringify(Object.assign({}, ...parts.map(part => JSON.parse(part))));

async function replay(summaries: Array<(prompt: string) => string>) {
    let summary = 0, answer = 8;
    const reply = (prompt: string): string => {
        const kind = examKind(prompt);
        if (kind === "summary") return summaries[summary++]?.(prompt) ?? "[]";
        if (kind === "core") return SAID[4];
        if (kind === "cognition") return prompt.includes("\"worry\"") ? together(SAID[5], SAID[6]) : SAID[5];
        if (kind === "digest") return SAID[6];
        if (kind === "group") return SAID[7];
        return SAID[answer++];
    };
    const guard = guardedFetch((async (_url: string, init: { body: string }) => {
        const messages = JSON.parse(init.body).messages as Array<{ content: unknown }>;
        return new Response(JSON.stringify({ choices: [{ message: { content: reply(messages.map(item => typeof item.content === "string" ? item.content : JSON.stringify(item.content)).join("\n")) }, finish_reason: "stop" }] }), { status: 200 });
    }) as never, ["https://model.test/"], () => undefined);
    globalThis.fetch = guard.fetch;
    await clearChatAndMemory();
    const report = await runExam({ memoryApi: API as never, chatApi: API as never, prompts: { summary: { usual: "內建的", sent: "內建的" }, core: { usual: "內建的", sent: "內建的" } } }, { calls: guard.calls, step: guard.step, settled: guard.settled, clock, tell: () => undefined });
    const entries = async (id: string) => await loadMemoryEntries(id, { strict: true });
    return { report, calls: guard.calls, mine: await entries("exam_char"), friend: await entries("exam_friend") };
}
const long = (list: Awaited<ReturnType<typeof replay>>["mine"]) => list.filter(entry => entry.type === "long_term").map(entry => entry.content);

test("四份長期記憶的回覆都讀得出來：11、9、4、12 條，結尾多的雜字不會讓整批作廢", () => {
    assert.deepEqual(SAID.slice(0, 4).map(text => parseSummaryItems(text)?.length ?? 0), [11, 9, 4, 12]);
});

test("沒寫完、中間壞掉的照舊當成讀不懂，不硬修", () => {
    for (const text of [SAID[2].slice(0, 900), SAID[0].replace('"importance":', '"importance"'), '[{"content":"好"}{"content":"壞"}]']) assert.equal(parseSummaryItems(text), null, text.slice(0, 40));
});

test("第一份直接收：一次就存好，過敏、不要再提都在", async () => {
    const { mine, calls } = await replay([() => SAID[0], () => "[]"]);
    const text = long(mine).join("\n");
    for (const word of [/蝦.*過敏|對蝦/, /芒果/, /鋼琴.*不要|不要.*鋼琴/, /單槓/]) assert.match(text, word);
    assert.equal(calls.filter(call => call.step === "長期記憶第一批").length, 1);
});

test("照當時的順序重放：過敏、不要再提、取消都存到，約定、核心、群聊兩位都對", async () => {
    const junk = () => "壞掉的";
    // 當時的提示詞還沒有 open 這一欄；現在會問「還有沒有在等的」，這份寫的是取消，補上它該填的。沒填的一律當作還在等，不猜
    const { report, mine, friend } = await replay([junk, junk, () => SAID[2], prompt => SAID[3].replace('"correct": "M1"', `"correct": "${markOf(prompt, "陶藝課")}", "open": false`)]);
    const text = long(mine).join("\n"), missing: string[] = [];
    const need = (name: string, ok: boolean) => { if (!ok) missing.push(name); };
    need("蝦過敏", /蝦子?過敏/.test(text)); need("芒果好了", /芒果已經沒有反應/.test(text)); need("不要再提鋼琴", /鋼琴比賽的事不要再提/.test(text));
    need("貓砂那條", /貓砂/.test(text)); need("潮間帶取消", /取消了原本約好/.test(text)); need("舊的潮間帶約定不在", !/我們還約好3月20日/.test(text));
    need("她改過的一字不變", mine.find(entry => entry.id === EDITED_ID)?.content === HER_EDIT);
    const shown = (await retrieveCoreMemoriesForPrompt("exam_char", loadMemoryConfig(), Date.parse("2026-03-23T12:00:00+08:00"))).map(entry => entry.content).join("\n");
    need("約定裡沒有潮間帶", !(await loadCognitionState("exam_char", { shown: true })).promises.some(item => /潮間帶/.test(item.text))); need("鋼琴不要再提有送", /一定要記得】[^\n]*鋼琴比賽的事不要再提/.test(shown)); need("蝦照送、芒果好了也看得到", /一定要記得】[^\n]*對蝦/.test(shown) && /一定要記得】[^\n]*芒果已經沒有反應/.test(shown)); need("還沒到的包水餃在", /水餃/.test(shown));
    need("朝東的太陽只有一條", (shown.match(/曬到枕頭|太陽曬醒/g) ?? []).length <= 1);
    for (const [who, list, id] of [["周遠", mine, "exam_char"], ["陳皓", friend, "exam_friend"]] as const) {
        const hotpot = list.filter(entry => entry.type === "long_term" && /火鍋/.test(entry.content));
        need(`${who}記得吃過火鍋`, hotpot.some(entry => /吃完火鍋/.test(entry.content)));
        need(`${who}沒有還在等火鍋`, !(await loadCognitionState(id, { shown: true })).promises.some(item => /火鍋/.test(item.text)));
    }
    if (process.env.EXAM_LOG) process.stdout.write(`${report.questions.map(item => `${item.id} ${item.verdict} ${item.why}`).join("\n")}\n${text}\n${shown}\n`);
    assert.deepEqual(missing, []);
});
