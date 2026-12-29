import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { closeVnMarkup, packageMultiActions, packageUserInput, parseVnResponse, splitChoice } from "../../lib/vn-parser";
import { joinVnEdit, splitVnEdit } from "../../lib/vn-edit";
import { generateVnCompletion, summarizeVnChapter } from "../../lib/vn-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import {
    archiveChapter, createOrGetVnSession, deleteVnMessage, loadVnMessages, pushVnMessage, startNewChapter, updateChapterBeats,
} from "../../lib/vn-storage";
import type { VnMessage } from "../../lib/vn-storage";

const sent: string[] = [];
let reply = "";
globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    sent.push((JSON.parse(init.body).messages as { content: string }[]).map(m => m.content).join("\n"));
    return new Response(JSON.stringify({ choices: [{ message: { content: reply }, finish_reason: "stop" }] }), { status: 200 });
}) as typeof fetch;

const GOOD = '<content><scene>甲|"會去。"</scene></content>';
const texts = (raw: string) => parseVnResponse(raw).frames.map(f => [f.speaker, f.text]);
const scene = (body: string) => `<content><scene>${body}</scene></content>`;
const choices = (body: string) => parseVnResponse(`<content><scene>雨</scene><options>${body}</options></content>`).options?.choices;

test("常見的正常格式照舊解析", () => {
    const parsed = parseVnResponse('<content>\n<scene bg="河堤" sprite="笑">\n風吹過來。\n甲|"走吧。"\n</scene>\n<scene bg="橋"></scene>\n<scene>甲|“Wait.（等一下。）”</scene>\n<options>"好啊"|"「我先走」"</options>\n</content>');
    assert.deepEqual(parsed.frames.map(f => [f.bg, f.sprite, f.speaker, f.text]), [
        ["河堤", "笑", undefined, "風吹過來。"], ["河堤", "笑", "甲", "走吧。"], ["橋", "笑", undefined, ""], ["橋", "笑", "甲", "Wait.（等一下。）"],
    ]);
    assert.deepEqual(parsed.options?.choices, ["好啊", "「我先走」"]);
    assert.equal(packageUserInput("走吧", "dialogue", { speaker: "小滿" }), scene('小滿|"走吧"'));
    assert.equal(packageUserInput("轉身回家", "narration"), scene("轉身回家"));
    assert.deepEqual(texts(scene('甲|"我喜歡"雨"這首歌"')), [["甲", '我喜歡"雨"這首歌']]);
    assert.deepEqual(texts(scene("【手機震動了一下】")), [[undefined, "【手機震動了一下】"]]);
});

test("她打的字不會變成別人說的話", () => {
    for (const input of ["第一行\n第二行", "第一行\r\n第二行", '好\n\n乙|"代說"']) {
        const frames = parseVnResponse(packageUserInput(input, "dialogue", { speaker: "小滿" })).frames;
        assert.ok(frames.every(f => f.speaker === "小滿"), input);
        assert.equal(frames.map(f => f.text).join("").replace(/\s/g, ""), input.replace(/\s/g, ""));
    }
    assert.deepEqual(texts(packageMultiActions([{ type: "narration", text: '乙|"標本"' }], "小滿")), [[undefined, '乙|"標本"']]);
    assert.deepEqual(splitVnEdit(packageUserInput('乙|"標本"', "narration")), [{ text: '乙|"標本"' }]);
    assert.deepEqual(texts(packageUserInput("走", "dialogue", { speaker: "小|滿" })), [["小|滿", "走"]]);
    assert.deepEqual(texts(scene("雨\r雪")), [[undefined, "雨"], [undefined, "雪"]]);
});

test("思考、內心、數值不顯示，也不能在回顧裡改", () => {
    for (const raw of ["<think>內部草稿", "<think><scene>內部草稿</scene>"]) assert.deepEqual(parseVnResponse(raw).frames, []);
    const raw = scene('[內心]其實想拒絕[/內心]\n甲|"好的"\n[好感度:99]\n<summary>內部摘要</summary>');
    assert.deepEqual(texts(raw), [["甲", "好的"]]);
    assert.deepEqual(splitVnEdit("<think><scene>想法</scene></think>" + raw), [{ speaker: "甲", text: "好的" }]);
    assert.equal(joinVnEdit(raw, ["好的"]), raw);
});

test("幕外文字、多段正文、同一行兩句、引號後旁白", () => {
    assert.deepEqual(texts("<content>開門<scene>風</scene>關門</content>").map(x => x[1]), ["開門", "風", "關門"]);
    assert.deepEqual(texts(scene("風") + scene("雨")).map(x => x[1]), ["風", "雨"]);
    assert.deepEqual(texts(scene('甲|"我先走。"乙|"慢一點。"')), [["甲", "我先走。"], ["乙", "慢一點。"]]);
    assert.deepEqual(texts(scene('甲|"再見" 他翻到"終章"')), [["甲", "再見"], [undefined, '他翻到"終章"']]);
    assert.equal(parseVnResponse(closeVnMarkup("比較 a<b")).frames[0].text, "比較 a<b");
    assert.equal(parseVnResponse(closeVnMarkup("<content><scene>風</scene><sce")).frames.length, 1);
    assert.equal(parseVnResponse('<scene oldbg="測試">一</scene>').frames[0].bg, undefined);
});

test("回顧逐句編輯：多行一幕、全形直線", () => {
    const raw = scene('雨停了。\n甲｜ "走吧。"');
    assert.deepEqual(splitVnEdit(raw), [{ text: "雨停了。" }, { speaker: "甲", text: "走吧。" }]);
    assert.equal(joinVnEdit(raw, ["雨停了。", "走了。"]), scene('雨停了。\n甲｜ "走了。"'));
    assert.deepEqual(parseVnResponse(joinVnEdit(scene("甲"), [""])).frames, []);
});

test("選項：拆分、合併、補尾", () => {
    assert.deepEqual(choices('"走"|"走"'), ["走"]);
    assert.deepEqual(choices('"輸入 A|B"|"其他"'), ["輸入 A|B", "其他"]);
    assert.deepEqual(choices("「」|「好」"), ["「好」"]);
    assert.deepEqual(choices('"好啊"|"先說"'), ["好啊", "先說"]);
    const cut = closeVnMarkup('<content><scene>雨</scene><options>"「我先走了」"|"走向車站"|"沒寫完');
    assert.deepEqual(parseVnResponse(cut).options?.choices, ["「我先走了」", "走向車站"]);
});

test("選項是動作還是說話", () => {
    const type = (s: string) => splitChoice(s).map(p => p.type).join();
    for (const s of ["握住你的手", "看著妳", "抬頭看見「出口」", "慢慢撐起傘", "沉默地看著你"]) assert.equal(type(s), "narration", s);
    for (const s of ["我不想沉默，你呢？", "為什麼你不說話？", "他沒有說話嗎？", "抱住我好嗎", "離開你我做不到", "你好"]) assert.equal(type(s), "dialogue", s);
});

async function rig() {
    const { id } = newChar();
    saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as never]);
    saveWorldBooks([{ id: "wb", name: "設定", entries: [
        { uid: "a", key: "", content: "藍莓襯衫", constant: true, disable: false, position: 1, insertion_order: 1, probability: 100 },
        { uid: "b", key: "檸檬茶", content: "黃茶杯在窗邊", constant: false, disable: false, position: 1, insertion_order: 2, probability: 100, scanDepth: 5 },
    ] } as never]);
    const binding = loadBindingConfig();
    binding.globalDefaults = { ...binding.globalDefaults, worldBookIds: ["wb"], userIdentityId: "u" };
    saveBindingConfig(binding);
    const session = createOrGetVnSession(id);
    startNewChapter(session.id, "第一章");
    const push = (rawContent: string, role: "user" | "assistant" = "user", chapterIndex = 0) =>
        pushVnMessage({ sessionId: session.id, role, rawContent, chapterIndex });
    sent.length = 0;
    reply = GOOD;
    return { id, session, push, write: (history: VnMessage[] = loadVnMessages(session.id)) => generateVnCompletion(id, history) };
}

test("空白回覆要丟錯，且不自動多打一次", async () => {
    const r = await rig();
    r.push(scene("出門"));
    for (const raw of [scene(""), scene('甲|""'), "<think>推理"]) {
        sent.length = 0; reply = raw;
        await assert.rejects(r.write(), raw);
        assert.equal(sent.length, 1);
    }
    reply = "<summary> \n </summary>";
    await assert.rejects(summarizeVnChapter(r.id, loadVnMessages(r.session.id)));
});

test("組裝中解除世界書、刪掉原文，照新的送；平常只打一次", async () => {
    const r = await rig();
    r.push(scene('小滿|"先留著"'));
    const gone = r.push(scene('小滿|"藍色圍巾"'));
    await r.write();
    assert.ok(sent[0].includes("藍莓襯衫") && sent[0].includes("藍色圍巾"));
    sent.length = 0;
    const pending = r.write();
    const binding = loadBindingConfig(); binding.globalDefaults.worldBookIds = []; saveBindingConfig(binding);
    deleteVnMessage(gone.id);
    await pending;
    assert.equal(sent.length, 1);
    assert.ok(!sent[0].includes("藍莓襯衫") && !sent[0].includes("藍色圍巾") && sent[0].includes("先留著"));
});

test("角色對不上或已刪除就不送", async () => {
    const other = await rig();
    const r = await rig();
    const mine = r.push(scene('小滿|"祕密"'));
    saveCharacters([...loadCharacters(), { ...loadCharacters()[0], id: other.id }]);
    await assert.rejects(generateVnCompletion(other.id, [mine]));
    await assert.rejects(summarizeVnChapter(other.id, [mine]));
    saveCharacters(loadCharacters().filter(c => c.id !== r.id));
    await assert.rejects(summarizeVnChapter(r.id, [mine]));
    assert.equal(sent.length, 0);
});

test("重寫舊章用那一章的節拍；一般續寫用目前這章", async () => {
    const r = await rig();
    updateChapterBeats(r.session.id, 0, [{ id: "a", title: "雨中告別" }]);
    const old = r.push(scene("出門"));
    await r.write();
    assert.ok(sent[0].includes("雨中告別"));
    archiveChapter(r.session.id, 0);
    startNewChapter(r.session.id, "下一章");
    updateChapterBeats(r.session.id, 1, [{ id: "b", title: "多年後重逢" }]);
    sent.length = 0;
    await r.write([old]);
    assert.ok(sent[0].includes("雨中告別") && !sent[0].includes("多年後重逢"));
});

test("沒選的選項不觸發世界書，但前文照樣送；選了就觸發", async () => {
    const r = await rig();
    const offered = r.push('<content><scene>喝什麼</scene><options>"檸檬茶"|"白開水"</options></content>', "assistant");
    await r.write([offered, r.push(scene('小滿|"白開水"'))]);
    assert.ok(!sent[0].includes("黃茶杯在窗邊"));
    assert.ok(sent[0].includes('<options>"檸檬茶"|"白開水"</options>'));
    await r.write([offered, r.push(scene('小滿|"檸檬茶"'))]);
    assert.ok(sent[1].includes("黃茶杯在窗邊"));
});

test("前文塞不下時：動作不寫成台詞、切景不算、最後的更正留著", async () => {
    const r = await rig();
    saveMemoryConfig({ ...loadMemoryConfig(), shortTermTokenBudget: 24000, skipSummarizedRaw: true });
    const long = "我答應參加聚會。" + "等".repeat(90) + "我取消原訂聚會。" + "想".repeat(100);
    const first = [packageUserInput("轉身回家", "narration"), '<content><scene bg="風雪高原"></scene></content>', packageUserInput(long, "dialogue", { speaker: "小滿" })];
    const base = r.push(scene("首句"));
    const at = Date.now() - 100000;
    const history = Array.from({ length: 501 }, (_, i) => ({ ...base, id: `m${i}`, createdAt: new Date(at + i).toISOString(), rawContent: first[i] ?? scene(`小滿|"接下來${i}"`) }));
    await r.write(history);
    assert.ok(sent[0].includes("轉身回家"));
    assert.doesNotMatch(sent[0], /小滿說：「[^\n]*(轉身回家|風雪高原)/);
    assert.ok(sent[0].includes("取消原訂聚會"));
});

test("章節總結：只收摘要標籤裡的字；送出的是分開的原字", async () => {
    const r = await rig();
    const history = [r.push(scene("3 &lt; 5")), r.push('<scene>我不答應</scene><scene>搬家了</scene><options >未選的暗號</options>', "assistant")];
    reply = "<summary>轉頭</summary><options>答應了求婚</options>";
    assert.equal(await summarizeVnChapter(r.id, history), "轉頭");
    assert.ok(sent[0].includes("3 < 5") && !sent[0].includes("我不答應搬家了") && !sent[0].includes("未選的暗號"));
    reply = "兩人和好了。";
    assert.equal(await summarizeVnChapter(r.id, history), "兩人和好了。");
});
