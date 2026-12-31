// 收回的內容不再露出來；模型想的事、心裡的話不跑進對話和卡片；串流出錯不當成說完了
import { newChar } from "./helpers/memory-kit";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as storage from "../../lib/chat-storage";
import { retractMessage } from "../../lib/chat-money";
import { sendLLMStreamRequest, sendLLMToolStreamRequest } from "../../lib/chat-engine";
import { buildRhythmHint } from "../../lib/chat-rhythm";
import { isChatHeated } from "../../lib/char-routine";
import { parseProviderResponse, parseProviderStreamDelta } from "../../lib/llm-provider-adapter";
import { readLlmJson, streamErrorOf } from "../../lib/llm-stream-collect";
import { withoutUnseenRetractions } from "../../lib/retracted-messages";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { extractLLMContent } from "../../lib/api-helpers";
import { localFn } from "./helpers/local-fn";

const ROOM = "components/chat/chat-room.tsx";
const say = (sessionId: string, content: string, over: Partial<storage.ChatMessage> = {}) => storage.pushChatMessage({ sessionId, role: "user", content, ...over });
const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });
const jsxEnv = { exports: {}, require: () => ({ jsx, jsxs: jsx, Fragment: "fragment" }) };
/** 畫面上會讀到的字：文字節點，加上雙語文字元件拿到的字 */
const shown = (node: any): string => Array.isArray(node) ? node.map(shown).join("|") : typeof node === "string" ? node : node?.props ? `${node.props.text ?? ""}${shown(node.props.children)}` : "";

test("收回語音：展開過的逐字稿一起收起來；沒收回的照樣看得到", () => {
    const { sid } = newChar();
    const voice = say(sid, "", { mediaType: "audio", mediaData: { label: "不想再看到" } });
    const draw = (msg: storage.ChatMessage) => shown(localFn(ROOM, { expr: 'renderMsg.mediaType === "audio" && voiceTextIds.has(' }, {
        ...jsxEnv, msg, renderMsg: msg, voiceTextIds: new Set([voice.id]), uiRole: () => "user", session: {}, BilingualTextBlock: "text", renderDisplayText: (text: string) => text,
    })());
    assert.match(draw(voice), /不想再看到/);
    retractMessage(voice);
    assert.equal(draw(storage.loadChatMessages(sid)[0]).includes("不想再看到"), false);
});

test("通話紀錄展開：收回的只寫收回了，其他照舊", () => {
    const { sid } = newChar();
    const gone = say(sid, "不想再看到"), kept = say(sid, "這句還在");
    retractMessage(gone);
    const row = localFn(ROOM, { has: "data-call-line={gMsg.role}", inner: true }, {
        ...jsxEnv, uiRole: (m: storage.ChatMessage) => m.role, callLineOf: () => "bubble", session: {}, character: { name: "阿澈" }, activeMessageId: null, handleMessagePointerCancel() {},
        BilingualTextBlock: "text", renderDisplayText: (text: string) => text, formatSysMsgForUI: (text: string) => text,
    });
    const [first, second] = storage.loadChatMessages(sid).map(m => shown(row(m)));
    assert.match(first, /^你收回了一則訊息/);
    assert.equal(first.includes("不想再看到"), false);
    assert.match(second, /這句還在/);
    assert.equal(kept.isRetracted, undefined);
});

test("引用框：原訊息收回、編輯後畫面要重畫；其他都沒變就不重畫", () => {
    const same = localFn("components/chat/message-bubble.tsx", { has: "prev.msg.mediaData?.quotePreview", inner: true });
    const { sid } = newChar();
    const first = say(sid, "不想再看到");
    say(sid, "回覆", { mediaType: "quote", mediaData: { quoteMessageId: first.id, quotePreview: first.content } });
    const at = () => storage.loadChatMessages(sid)[1], before = at();
    assert.equal(same({ msg: before }, { msg: { ...before } }), true);
    retractMessage(first);
    assert.equal(at().mediaData?.quotePreview, "已撤回的訊息");
    assert.equal(same({ msg: before }, { msg: at() }), false);
});

test("他沒看到就收回的氣話、長文，不算在吵架和節奏裡；看過才收回的照算", () => {
    const { sid } = newChar();
    say(sid, "嗨"); say(sid, "嗨", { role: "assistant" });
    retractMessage(say(sid, `生氣！失望！分手！${"好長的內容".repeat(12)}`));
    const unseen = storage.loadChatMessages(sid);
    assert.equal(isChatHeated(unseen), false);
    assert.deepEqual(withoutUnseenRetractions(unseen).map(m => m.content), ["嗨", "嗨"]);
    say(sid, "嗯", { role: "assistant" }); say(sid, "嗨");
    assert.equal(isChatHeated(storage.loadChatMessages(sid)), false, "之後他回過別的話，也還是沒看到那則");
    assert.equal(buildRhythmHint(withoutUnseenRetractions(storage.loadChatMessages(sid))), "");
    const other = newChar().sid, angry = say(other, "生氣！失望！分手！");
    say(other, "怎麼了", { role: "assistant" });
    retractMessage(angry);
    assert.equal(isChatHeated(storage.loadChatMessages(other)), true);
});

test("模型分段回覆裡「想」的那段不進對話，每一條讀法都一樣；想的內容留在思考過程", async () => {
    const gemini = (part: object) => ({ candidates: [{ content: { parts: [part, { text: "晚安" }] }, finishReason: "STOP" }] });
    const openai = (part: object) => ({ choices: [{ message: { role: "assistant", content: [part, { type: "text", text: "晚安" }] }, finish_reason: "stop" }] });
    for (const [kind, data] of [
        ["gemini", gemini({ thought: true, text: "內部" })], ["gemini", gemini({ type: "thinking", text: "內部" })],
        ["openai-compatible", openai({ type: "reasoning", text: "內部" })], ["openai-compatible", openai({ type: "thinking", thinking: [{ type: "text", text: "內部" }] })],
    ] as const) {
        const { content, reasoning } = parseProviderResponse(kind, data);
        assert.deepEqual([content, reasoning], ["晚安", "內部"]);
        assert.equal(extractLLMContent(data as never), "晚安");
    }
    const delta = parseProviderStreamDelta("openai-compatible", { choices: [{ delta: { content: [{ type: "thinking", thinking: [{ type: "text", text: "內部" }] }, { type: "text", text: "晚" }, { type: "text", text: "安 " }] } }] });
    assert.deepEqual([delta.content, delta.reasoning], ["晚安 ", "內部"]);
    // 一段一段收再拼回一整份：想的那段不能跟說的黏在一起
    const body = [[{ type: "thinking", text: "內部" }], [{ text: "晚" }], [{ text: "安" }]].map((parts, i) => `data: ${JSON.stringify({ candidates: [{ content: { parts }, ...(i === 2 ? { finishReason: "STOP" } : {}) }] })}\n\n`).join("");
    assert.equal(parseProviderResponse("gemini", await readLlmJson(new Response(body), "gemini", "k")).content, "晚安");
    // 一般分段照舊
    assert.equal(parseProviderResponse("openai-compatible", openai({ type: "text", text: "嗨" })).content, "嗨\n晚安");
});

const cfg = { provider: "Custom", baseUrl: "https://private.test/v1", apiKey: "test-fixture", defaultModel: "test", id: "api1" } as never;
const ask = [{ role: "user" as const, content: "早" }];
const chunk = (delta: object, finish?: string) => ({ choices: [{ delta, ...(finish ? { finish_reason: finish } : {}) }] });
const reply = (t: TestContext, ...items: object[]) => t.mock.method(globalThis, "fetch", async () => new Response(`${items.map(item => `data: ${JSON.stringify(item)}\n\n`).join("")}data: [DONE]\n\n`));
const tools = [{ name: "stub", description: "測試", parameters: { type: "object" } }];
const call = { tool_calls: [{ index: 0, id: "t", function: { name: "stub", arguments: "{}" } }] };

test("串流中途報錯：留下收到的字、標成沒收完、不做動作，也不重送", async t => {
    const sent = reply(t, chunk({ content: "前半" }), chunk(call), { error: { message: "中斷", code: 502 } }, chunk({ content: "不該再收" }));
    const plain = await sendLLMStreamRequest(cfg, null, ask, [], undefined, { keepPartial: true });
    assert.deepEqual([plain.content, plain.interrupted], ["前半", true]);
    const withTools = await sendLLMToolStreamRequest(cfg, null, ask, tools, [], undefined, { keepPartial: true });
    assert.deepEqual([withTools.content, withTools.toolCalls, withTools.interrupted], ["前半", [], true]);
    assert.equal(sent.mock.callCount(), 2);
    // 沒說要留前半的頁面：跟斷線一樣報錯，不當成寫完了
    await assert.rejects(sendLLMStreamRequest(cfg, null, ask, []));
    await assert.rejects(sendLLMToolStreamRequest(cfg, null, ask, tools, []));
});

test("還沒寫就報錯：照實說原因；已經說完才報的錯不影響這則；空的 error 欄位不算錯", async t => {
    reply(t, { error: { message: "額度不足", code: 402 } });
    await assert.rejects(sendLLMStreamRequest(cfg, null, ask, [], undefined, { keepPartial: true }), /402/);
    t.mock.restoreAll();
    reply(t, { error: {}, ...chunk({ content: "說完了" }) }, chunk(call, "tool_calls"), { error: { message: "尾巴出錯" } });
    const done = await sendLLMToolStreamRequest(cfg, null, ask, tools, [], undefined, { keepPartial: true });
    assert.deepEqual([done.content, done.toolCalls.map(c => c.name), done.interrupted], ["說完了", ["stub"], undefined]);
    assert.deepEqual([{}, { error: null }, { error: {} }, { error: "" }].map(streamErrorOf), [null, null, null, null]);
    assert.equal(streamErrorOf({ type: "error", error: { type: "overloaded_error", message: "忙線" } }), "忙線");
});

const FIELDS = "邀請人=阿澈\n標題=散步\n說明=去河邊\n同意反應=好\n拒絕反應=下次";
const wrap = (body = FIELDS) => `[邀請見面]\n${body}\n[/邀請見面]`;
test("見面邀請：只有說出口的才變成卡片，心裡想的不會；說出口的各種寫法照舊", () => {
    const read = (text: string) => {
        const { parts, innerMonologue } = parseAIResponse(text, [], { splitLines: true });
        const invite = parts.find(p => p.mediaType === "meeting_invite");
        return { invite: invite?.mediaData?.meetingInviteTitle, said: parts.filter(p => !p.mediaType).map(p => p.content), innerMonologue };
    };
    assert.deepEqual(read("晚安\n[內心]還在想要不要[邀請見面]標題=散步[/邀請見面][/內心]"), { invite: undefined, said: ["晚安"], innerMonologue: "還在想要不要" });
    assert.deepEqual(read(`晚安\n[內心]想約\n${FIELDS}\n[/內心]`).invite, undefined);
    assert.deepEqual(read(`晚安\n${wrap()}\n[內心]希望會來[/內心]`), { invite: "散步", said: ["晚安"], innerMonologue: "希望會來" });
    assert.deepEqual(read(`晚安\n${FIELDS}`), { invite: "散步", said: ["晚安"], innerMonologue: "" });
    assert.deepEqual(read(`[內心]想約${wrap("標題=心裡的")}[/內心]\n晚安\n${wrap()}`), { invite: "散步", said: ["晚安"], innerMonologue: "想約" });
    // 內心、狀態列忘了收尾，後面真的邀請了：照樣出卡片
    assert.equal(read(`晚安\n[內心]有點緊張\n${wrap()}`).invite, "散步");
    assert.equal(read(`晚安\n[狀態列]\n地點：家裡\n${wrap()}`).invite, "散步");
});

test("改備註：只認說出口的；心裡想的不改", () => {
    assert.equal(parseAIResponse("晚安\n[內心]要不要改成[給使用者備註:小月][/內心]", []).characterRemarkForUser, undefined);
    assert.equal(parseAIResponse("好\n[給使用者備註:小月]\n[內心]開心[/內心]", []).characterRemarkForUser, "小月");
});
