// 整理記憶：等模型的時候收回、改字、刪掉舊記憶；同一瞬間的訊息分批；短答、日期、數量撐不撐得起一條記憶
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { newChar, put, setModel, kind } from "./helpers/memory-kit";
import * as chat from "../../lib/chat-storage";
import * as db from "../../lib/memory-storage";
import * as stuck from "../../lib/memory-stuck";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { countPendingEvents } from "../../lib/memory-pending";
import { answerOf, conflictWith } from "../../lib/memory-stance";
import { detailsClash, factsConflict, saysDifferentThing } from "../../lib/memory-same-thing";
import { addUnproven, asStory, checkProof, loadUnproven } from "../../lib/memory-proof";
import { howKnownNote, settleHowKnown } from "../../lib/memory-how-known";
import { onlyFrom, withSources } from "../../lib/memory-revise";
import { parseTemperament } from "../../lib/memory-temperament";

const MOVED = "我從青草街搬到火車站旁邊";
const base = Date.parse("2024-03-01T12:00:00+08:00");
function prepare(texts = [MOVED, "早安", "先去吃飯吧", "晚點說"], same = false) {
  const { id, sid } = newChar({}, { vectorRecallEnabled: false });
  const at = (i: number) => new Date(base + (same ? 0 : i * 60_000)).toISOString();
  const ms = texts.map((content, i) => chat.pushChatMessage({ sessionId: sid, role: i % 2 ? "user" : "assistant", content, createdAt: at(i) }));
  return { id, sid, ms, at, run: (options = {}) => runSummarizationPipeline(id, "阿澈", options), load: async () => (await db.loadMemoryEntriesByType(id, "long_term")).map(entry => entry.content) };
}
const reply = (...items: object[]) => JSON.stringify(items.map(item => ({ importance: 3, about_user: false, ...item })));

test("等摘要時收回：不存進記憶", async () => {
  const x = prepare();
  setModel(() => { chat.retractChatMessage(x.ms[0].id); return reply({ content: MOVED }); });
  await x.run();
  assert.deepEqual(await x.load(), []);
});

for (const [name, edit] of [["編輯", chat.editChatMessage], ["其他地方更新", (id: string, content: string) => chat.updateChatMessage(id, { content })]] as const) {
  test(`等摘要時改字（${name}）：舊的不存，這次不多打一次，下次照新的再讀`, async () => {
    const x = prepare();
    let calls = 0;
    setModel(prompt => { if (kind(prompt) === "sum") calls += 1; edit(x.ms[0].id, "我沒有搬家"); return reply({ content: MOVED }); });
    assert.equal((await x.run()).success, true);
    assert.deepEqual(await x.load(), []);
    assert.equal(calls, 1);
    assert.equal(countPendingEvents(x.id), 1);
    for (let i = 0; i < 4; i += 1) chat.pushChatMessage({ sessionId: x.sid, role: "assistant", content: `後來聊了第${i}件事`, createdAt: x.at(10 + i) });
    let seen = "";
    setModel(prompt => { if (kind(prompt) === "sum") seen = prompt; return "[]"; });
    await x.run();
    assert.match(seen, /我沒有搬家/);
    assert.equal(countPendingEvents(x.id), 0);
  });
}

test("等摘要時收回其中一則：只來自別則的照存，混在一起的只留沒收回的那句", async () => {
  const x = prepare(["我今天去花店買了一束向日葵", "早安", MOVED, "晚點說"]);
  setModel(() => { chat.retractChatMessage(x.ms[2].id); return reply({ content: `我今天去花店買了一束向日葵。${MOVED}` }); });
  await x.run();
  const saved = await x.load();
  assert.equal(saved.length, 1);
  assert.match(saved[0], /向日葵/);
  assert.doesNotMatch(saved[0], /青草街/);
});

test("同一瞬間的訊息分成兩批、後一批失敗：剩下的還算沒整理，下次讀得到、讀完就清掉", async () => {
  const x = prepare(Array.from({ length: 304 }, (_, i) => `聊天第${i}則`), true);
  let n = 0;
  setModel(() => ++n === 1 ? "[]" : { status: 503 });
  assert.equal((await x.run()).success, false);
  assert.equal(countPendingEvents(x.id), 4);
  let seen = "";
  setModel(prompt => { seen = prompt; return "[]"; });
  await x.run();
  assert.match(seen, /聊天第303則/);
  assert.doesNotMatch(seen, /聊天第299則/);
  assert.equal(countPendingEvents(x.id), 0);
});

test("要糾正的舊記憶剛被刪掉：新的事實另外存", async () => {
  const x = prepare();
  const old = await put(x.id, "prior", "我原來住在青草街");
  setModel(async () => { await db.deleteMemoryEntry(old.id); return reply({ content: MOVED, correct: "M1" }); });
  await x.run();
  assert.deepEqual(await x.load(), [MOVED]);
});

test("略過的那段聊天都刪掉了：從清單拿掉；只是來源關著就留著", async () => {
  const x = prepare();
  const gone = stuck.addSkipped(x.id, { from: x.at(-8), to: x.at(-1), count: 8, reason: "甲" });
  const kept = stuck.addSkipped(x.id, { from: x.at(0), to: x.at(3), count: 4, reason: "乙" });
  await x.run({ sinceTimestamp: x.at(-9), untilTimestamp: x.at(-1), skippedId: gone });
  assert.deepEqual(stuck.loadSkipped(x.id).map(item => item.id), [kept]);
  db.saveMemoryConfig({ ...db.loadMemoryConfig(), shortTermAllowedSources: { chat: false } } as never);
  await x.run({ sinceTimestamp: x.at(-1), untilTimestamp: x.at(3), skippedId: kept });
  assert.deepEqual(stuck.loadSkipped(x.id).map(item => item.id), [kept]);
  db.saveMemoryConfig({ ...db.loadMemoryConfig(), shortTermAllowedSources: { chat: true } } as never);
});

test("短答：反問看不出來、應一聲再拒絕算拒絕、真的答應照算", () => {
  for (const text of ["可以嗎？", "可以嗎", "是不是？", "OK嗎？", "好？", "要不要", "好累", "對不起"]) assert.equal(answerOf(text), "", text);
  for (const text of ["好啊，幾點？", "好啊你呢？", "要，幾點？", "行，那約幾點？", "好 幾點？", "嗯嗯，在哪？", "可以啊，要帶什麼嗎？", "沒問題！幾點？", "OK，哪裡見？"]) assert.equal(answerOf(text), "yes", text);
  for (const text of ["不要，為什麼？", "不行，改天好嗎？"]) assert.equal(answerOf(text), "no", text);
  for (const text of ["好不好", "好不好？", "可以...嗎？", "好啊？", "可以吧？", "要去哪？", "要幾點？", "好幾點？", "行不行？", "要我帶嗎？", "嗯？你說什麼", "好啊，算了吧？", "要去那邊，好嗎？"]) assert.equal(answerOf(text), "", text);
  for (const text of ["可以不要", "嗯不要", "好吧算了", "嗯不行", "不要", "好啊不要", "算了"]) assert.equal(answerOf(text), "no", text);
  for (const text of ["好", "好！", "好啊～", "嗯嗯", "可以", "OK", "沒問題", "嗯沒問題", "行", "要", "對啊", "當然", "好吧"]) assert.equal(answerOf(text), "yes", text);
});

const event = (text: string, i: number) => ({ id: `e${i}`, sourceApp: "chat", sourceDetail: "direct", content: `小滿：${text}`, byUser: true });
const check = (content: string, words: string[]) => checkProof([{ content, aboutUser: true, importance: 1, tags: [], proof: words.map((quote, i) => ({ code: `T${i + 1}`, quote })) }], words.map(event) as never, { user: "小滿", she: "她" })[0].ok;
test("出處的日期、數量要對得上；改口後照舊的寫不算，照新的寫算", () => {
  assert.equal(check("小滿買了十件藍色洋裝", ["我買了一件藍色洋裝"]), false);
  assert.equal(check("小滿買了一件藍色洋裝", ["我買了1件藍色洋裝"]), true);
  assert.equal(check("小滿答應週六去花蓮看海", ["我答應週五去花蓮看海"]), false);
  assert.equal(check("小滿答應週五去花蓮看海", ["我答應禮拜五去花蓮看海"]), true);
  assert.equal(check("小滿和我約好去新竹車站見面", ["我和你約好去新竹車站見面", "改去台北車站見面"]), false);
  assert.equal(check("小滿和我改約台北車站見面", ["我和你約好去新竹車站見面", "改去台北車站見面"]), true);
  assert.equal(conflictWith("小滿晚上八點去花店", { text: "我20:00去花店", speaker: "her" }, { user: "小滿", she: "她" }), "");
});

test("名字、形容詞裡的「夢」不是作夢", () => {
  assert.match(asStory("夢婷和我結婚了"), /不是真的發生/);
  assert.equal(asStory("我夢到我們結婚了"), "我夢到我們結婚了");
  assert.match(howKnownNote({ content: "小夢答應出席", metadata: { howKnown: "story" } } as never), /故事/);
  assert.equal(howKnownNote({ content: "我做夢去了海邊", metadata: { howKnown: "story" } } as never), "");
});

test("早晚、正負、明天昨天不是同一件事；寫法不同的同一件事照樣認得", () => {
  assert.equal(saysDifferentThing("我在 08:30 出門", "我在 20:30 出門"), true);
  assert.equal(saysDifferentThing("我晚上八點半出門", "我晚上 8:30 出門"), false);
  assert.equal(saysDifferentThing("帳戶餘額 -300 元", "帳戶餘額 300 元"), true);
  assert.equal(saysDifferentThing("帳戶餘額 300 元", "帳戶餘額 300 元。"), false);
  assert.equal(detailsClash("明天我去商店", "昨天我去商店", { strict: true }), true);
  assert.equal(factsConflict("買了三杯", "買了三本"), false);
});

test("待核對：同批重複只留一份，日期不同的兩件都留", () => {
  const { id } = newChar();
  const row = (key: string, content: string) => ({ id: key, reason: "", at: "2026-01-01", entry: { content } }) as never;
  addUnproven(id, [row("1", "小滿喜歡烏龍茶"), row("2", "小滿喜歡烏龍茶。"), row("3", "1/23 考試"), row("4", "12/3 考試")]);
  assert.deepEqual(loadUnproven(id).map(item => item.id), ["2", "3", "4"]);
});

test("來源超過 20 則：不能當成只來自記得住的那 20 則；對不上任何一則的不標親口說", () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `m${i}`);
  assert.equal(onlyFrom(withSources({ id: "a", metadata: { sourceMessageIds: ["早"] } } as never, twenty), new Set(twenty)), false);
  assert.equal(settleHowKnown({ said: "user", content: "她喜歡游泳", story: false, proof: [], sources: [], events: [], names: ["她"] }), undefined);
  assert.equal(parseTemperament({ rumination: " " }), undefined);
  const { id } = newChar();
  for (let i = 0; i < 9; i += 1) stuck.countRescueCall(id, base);
  assert.equal(stuck.rescueCallsLeft(id, base), 0);
});

test("群聊世界書只掃大家都知道的話：線下只有部分人知道的那段不觸發，其餘照常", async () => {
  const { assembleGroupPromptPayload } = await import("../../lib/llm-prompt-assembler");
  const send = (content: string) => JSON.stringify(assembleGroupPromptPayload({
    members: [{ character: { id: "a", name: "甲", persona: "" }, worldBooks: [{ id: "b", name: "書", enabled: true, entries: [{ uid: 1, key: "暗門", content: "獨立設定字樣", scanDepth: 3, position: 4, depth: 1 }, { uid: 2, key: "暗門", content: "獨立設定二號", position: 4, depth: 1 }] }] }],
    memberNames: "甲", userName: "我", groupName: "測試", regexes: [], history: [{ id: "m", role: "assistant", content, createdAt: "2026-01-01T00:00:00.000Z" }],
  } as never)).split("獨立設定").length - 1;
  assert.equal(send('[甲]: 走吧<summary_private who="甲">書房有暗門</summary_private>'), 0);
  assert.equal(send("[甲]: 這裡有暗門"), 2);
});
