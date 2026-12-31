// 記憶共用檢查：模型固定給錯的，看程式擋不擋得住（2.0 的 a～k、實例 A B C）。都走真的整理流程，只有模型是假的
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType, loadMemoryEntries, saveMemoryConfig, loadMemoryConfig } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { runDigest } from "../../lib/memory-digest";
import { loadCognitionState, loadProfile, saveCognitionBlock, saveProfile } from "../../lib/memory-cognition";
import { loadUnproven } from "../../lib/memory-proof";
import { saveUserIdentities, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
const DAY = 86_400_000;
const at = (days: number, hour = 12) => { const d = new Date(Date.now() - days * DAY); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
function talk(sid: string, lines: Line[]) {
  return lines.map(([who, content], i) => (pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() } as never) as unknown as { id: string }).id);
}
function named(cfg = {}) {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女", bio: "" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar({}, cfg);
}
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
const sum = async (lines: Line[], items: object[], pad = PAD) => {
  const { id, sid } = named(); const ids = talk(sid, [...lines, ...pad]);
  setModel(p => kind(p) === "sum" ? JSON.stringify(items.map(item => ({ importance: 3, ...item }))) : "[]");
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  return { id, sid, ids, saved: (await loadMemoryEntriesByType(id, "long_term")).map(e => e.content) };
};
/** 走核心整理那一趟，常駐認知固定回這份 */
const cog = async (id: string, output: object, core = "小滿和阿澈在一起") => {
  setModel(p => kind(p) === "cog" ? JSON.stringify(output) : kind(p) === "core" ? core : "[]");
  const result = await runCoreMemoryPipeline(id, "阿澈", { force: true });
  assert.equal(result.success, true, result.error);
  return loadCognitionState(id);
};
const texts = (list: Array<{ text: string }>) => list.map(item => item.text);
const N = (text: string, ...from: string[]) => ({ text, from: from.length ? from : ["N1"] });
const all = (state: Awaited<ReturnType<typeof loadCognitionState>>) => Object.values(state).flat().map(item => item.text).join("｜");

const A: Line[] = [["她", "在想要不要去看新的電影 你去查看看"], ["他", "是想趁著放假去電影院通宵？"]];
const B: Line[] = [["她", "說一句你最愛小滿就好"], ["他", "我最愛小滿。錄起來存好，以後無聊可以拿出來反覆聽"]];

test("a／實例 A：他問的，不能寫成她問他、她想去；長期照錯的寫也擋", async () => {
  for (const wrong of ["小滿問我要不要趁放假去電影院通宵", "小滿想趁放假去電影院通宵", "小滿打算放假去電影院通宵"]) {
    const { saved } = await sum(A, [{ content: wrong, about_user: true, proof: [["T1", "在想要不要去看新的電影"], ["T2", "是想趁著放假去電影院通宵"]], without_user: "" }]);
    assert.ok(!saved.includes(wrong), `長期：${wrong}`);
    const { id } = named(); await put(id, "m1", "我問小滿是不是想趁放假去電影院通宵");
    const state = await cog(id, { user_now: [N(wrong)] });
    assert.ok(!all(state).includes(wrong), `認知：${wrong}`);
    assert.deepEqual(texts(state.user_now), ["我問小滿是不是想趁放假去電影院通宵"], "照抄來源那句");
  }
  const { saved } = await sum(A, [{ content: "我問小滿是不是想趁放假去電影院通宵", about_user: false }]);
  assert.deepEqual(saved, ["我問小滿是不是想趁放假去電影院通宵"]);
});

test("a：他問、她答應了，才算她要去", async () => {
  const { saved } = await sum([["他", "放假要不要一起去電影院通宵"], ["她", "好啊"]], [{ content: "小滿答應放假一起去電影院通宵", about_user: true, proof: [["T1", "放假要不要一起去電影院通宵"], ["T2", "好啊"]] }]);
  assert.equal(saved.length, 1);
});

test("b／實例 B：叫他說一次、他提議錄音，不是她的喜好", async () => {
  const wrong = "小滿喜歡聽我錄音說最愛她";
  const { saved } = await sum(B, [{ content: wrong, about_user: true, proof: [["T1", "說一句你最愛小滿就好"]], without_user: "" }]);
  assert.ok(!saved.includes(wrong));
  const { id } = named(); await put(id, "m1", "小滿要我說一句最愛小滿，我說錄起來存好，無聊可以反覆聽");
  assert.deepEqual(texts((await cog(id, { user_likes: [N(wrong), N("小滿喜歡把我的錄音存起來反覆聽")] })).user_likes), []);
});

test("c：誰送誰、誰接誰，換被動句也一樣", async () => {
  for (const said of ["昨天是你送我回家", "昨天我被你送回家"]) {
    const wrong = await sum([["她", said]], [{ content: "小滿昨天送我回家", about_user: true, proof: [["T1", said]], without_user: "" }]);
    assert.ok(!wrong.saved.some(text => text.includes("小滿昨天送我回家") || /小滿.*送我/.test(text)), said);
    const right = await sum([["她", said]], [{ content: "我昨天送小滿回家", about_user: true, proof: [["T1", said]], without_user: "" }]);
    assert.equal(right.saved.length, 1, said);
  }
  const { id } = named(); await put(id, "m1", "我昨天送小滿回家");
  assert.ok(!/小滿(?:昨天)?送我|我被小滿送/.test(all(await cog(id, { relationship: [N("小滿昨天送我回家")], user_now: [N("昨天我被小滿送回家")] }))));
});

test("c：她做的事不能寫成他做的；他自己做的照存", async () => {
  const lines: Line[] = [["她", "我把陽台的花盆都換土了"], ["他", "辛苦了，我剛洗好碗"]];
  const { saved } = await sum(lines, [{ content: "我把陽台的花盆都換土了", about_user: false }, { content: "我洗好碗了", about_user: false }]);
  assert.deepEqual(saved, ["我洗好碗了"]);
});

test("d：別人的喜好、這次想喝、以前喜歡，都不是現在的喜好；明講長期喜歡一次就成立", async () => {
  const like = "小滿喜歡奶茶";
  for (const [said, claim, ok] of [
    ["我朋友喜歡抹茶", "小滿喜歡抹茶", false], ["這次想喝奶茶", like, false], ["我一直很喜歡奶茶", like, true],
    ["奶茶我以前喜歡，現在不喜歡了", like, false], ["奶茶我以前喜歡，現在不喜歡了", "小滿不喜歡奶茶", true],
  ] as Array<[string, string, boolean]>) {
    const { saved } = await sum([["她", said]], [{ content: claim, about_user: true, proof: [["T1", said]], without_user: "" }]);
    assert.equal(saved.includes(claim), ok, `長期：${said} → ${claim}`);
    const { id } = named(); await put(id, "m1", said.startsWith("我朋友") ? "小滿說她朋友喜歡抹茶" : said.startsWith("這次") ? "小滿說這次想喝奶茶" : said.startsWith("我一直") ? "小滿說她一直很喜歡奶茶" : "小滿說奶茶她以前喜歡，現在不喜歡了");
    assert.equal(texts((await cog(id, { user_likes: [N(claim)] })).user_likes).includes(claim), ok, `認知：${said} → ${claim}`);
  }
});

test("e：她說再看看，沒有約成", async () => {
  const lines: Line[] = [["他", "明天一起吃烤肉？"], ["她", "再看看"]];
  const wrong = "小滿和我約好明天一起吃烤肉";
  const { saved } = await sum(lines, [{ content: wrong, about_user: true, proof: [["T1", "明天一起吃烤肉？"], ["T2", "再看看"]], without_user: "" }]);
  assert.ok(!saved.some(text => text.startsWith("小滿和我約好")));
  const { id } = named(); await put(id, "m1", "我問小滿明天要不要一起吃烤肉，她說再看看");
  assert.deepEqual(texts((await cog(id, { promises: [N("小滿和我約好明天一起吃烤肉"), N("小滿答應明天一起吃烤肉")] })).promises), []);
  const { id: ok } = named(); await put(ok, "m1", "小滿和我約好週六去看海");
  assert.deepEqual(texts((await cog(ok, { promises: [N("小滿和我約好週六去看海")] })).promises), ["小滿和我約好週六去看海"]);
});

test("f：同一趟旅行聊很多次還是一次；兩天各看一場電影是兩次；別的次數欄位不算", async () => {
  const trip = named();
  await put(trip.id, "m1", "小滿去花蓮旅行看海", { metadata: { eventAt: at(9), entities: ["花蓮"], confirmed: 5 } });
  await put(trip.id, "m2", "小滿又聊到花蓮旅行，說海很漂亮", { metadata: { eventAt: at(6), entities: ["花蓮"], confirmed: 4 } });
  await put(trip.id, "m3", "小滿整理花蓮旅行看海的照片", { metadata: { eventAt: at(3), entities: ["花蓮"] } });
  assert.deepEqual(texts((await cog(trip.id, { user_likes: [N("小滿喜歡去看海", "N1", "N2", "N3")] })).user_likes), []);
  const film = named();
  await put(film.id, "m1", "小滿去電影院看了一部動作片", { metadata: { eventAt: at(5) } });
  assert.deepEqual(texts((await cog(film.id, { user_likes: [N("小滿喜歡去電影院看電影")] })).user_likes), [], "一次不算");
  await put(film.id, "m2", "小滿下班去電影院看了一部動畫", { metadata: { eventAt: at(4) } });
  assert.deepEqual(texts((await cog(film.id, { user_likes: [N("小滿喜歡去電影院看電影", "N1", "N2")] })).user_likes), ["小滿喜歡去電影院看電影"]);
});

test("g：糾正後只留正確的，舊格式送給模型也只給正確的；認知裡照舊寫的下次換掉", async () => {
  const { id, sid } = named();
  await put(id, "m1", "小滿週五下班後要去北港", { createdAt: at(2) });
  await saveCognitionBlock(id, "user_now", [{ text: "小滿週五下班後要去北港", since: at(2), seen: 1 }]);
  talk(sid, [["她", "我記錯了 是週六要去南港 不是週五去北港"], ...PAD]);
  setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "小滿週六要去南港", importance: 3, about_user: true, proof: [["T1", "是週六要去南港"]], correct: "M1" }]) : "[]");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  const fixed = (await loadMemoryEntriesByType(id, "long_term")).find(e => e.id === "m1")!;
  assert.equal(fixed.content, "小滿週六要去南港");
  assert.equal(fixed.metadata?.correctedFrom, "小滿週五下班後要去北港");
  const state = await cog(id, { user_now: ["小滿週五下班後要去北港"] });
  assert.ok(!all(state).includes("北港"), all(state));
  // 消化把錯的又寫回來
  await put(id, "m9", "小滿週五下班買了行李箱", { createdAt: new Date().toISOString() });
  setModel(p => kind(p) === "digest" ? JSON.stringify({ distill: [{ text: "小滿週五下班後要去北港", block: "user_now", from: ["E1"] }], insight: "我知道小滿週五下班後要去北港" }) : "[]");
  assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
  assert.ok(!all(await loadCognitionState(id)).includes("北港"));

  const old = named();
  await put(old.id, "m1", "小滿週五要去北港\n2026-12-20 糾正：小滿週六要去南港", { metadata: { correctedFrom: "小滿週五要去北港" } });
  await cog(old.id, {});
  assert.ok(calls.length >= 2 && calls.every(p => p.includes("南港") && !p.includes("北港")), "舊格式只送正確的");
  assert.ok((await loadMemoryEntries(old.id)).find(e => e.id === "m1")!.content.includes("北港"), "存的不改");
});

test("消化：沒來源的領悟、反過來的事、沒根據的喜好都不收；有根據的收，記得來源", async () => {
  const { id } = named();
  await put(id, "m1", "我問小滿是不是想趁放假去電影院通宵"); await put(id, "m2", "小滿說她一直很喜歡奶茶"); await put(id, "m3", "小滿睡前要我唸故事給她聽");
  setModel(p => kind(p) === "digest" ? JSON.stringify({ distill: [
    { text: "小滿想趁放假去電影院通宵", block: "user_now", from: ["E1"] }, { text: "小滿喜歡奶茶", block: "user_likes", from: ["E2"] }, { text: "小滿睡前唸故事給我聽", block: "relationship", from: ["E3"] },
  ], insight: "我是個討厭奶茶的人" }) : "[]");
  await runDigest(id, "阿澈", { force: true });
  const state = await loadCognitionState(id);
  assert.deepEqual(texts(state.user_now), []); assert.deepEqual(texts(state.relationship), []); assert.deepEqual(texts(state.self_view), []);
  assert.deepEqual(texts(state.user_likes), ["小滿喜歡奶茶"]);
  assert.deepEqual((state.user_likes[0] as { from?: string[] }).from, ["m2"]);
});

test("h：同一批聊天重跑兩次，條數、印證次數、認知次數都不增加", async () => {
  const lines: Line[] = [["她", "我今天去看牙醫 拔了一顆牙"]];
  const { id } = await sum(lines, [{ content: "小滿去看牙醫拔了一顆牙", about_user: true, proof: [["T1", "我今天去看牙醫"]] }]);
  await cog(id, { user_now: [N("小滿剛拔了一顆牙")] });
  const before = await loadMemoryEntriesByType(id, "long_term"), seen = (await loadCognitionState(id)).user_now[0]?.seen;
  setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "小滿今天看牙醫，拔了一顆牙", importance: 3, about_user: true, proof: [["T1", "我今天去看牙醫"]] }]) : "[]");
  await runSummarizationPipeline(id, "阿澈", { force: true });
  const after = await loadMemoryEntriesByType(id, "long_term");
  assert.equal(after.length, before.length);
  assert.equal(after[0].metadata?.confirmed ?? 0, before[0].metadata?.confirmed ?? 0);
  await cog(id, { user_now: ["小滿剛拔了一顆牙"] });
  assert.equal((await loadCognitionState(id)).user_now[0]?.seen, seen);
});

test("i：認知只存成功一部分，不算全部好了；下次只補沒存到的，不重打 API", async () => {
  const { id } = named(); await put(id, "m1", "小滿說她一直很喜歡奶茶"); await put(id, "m2", "小滿和我約好週六去看海");
  idbFaults.op = (action, row) => { if (action === "put" && row?.id === `mem_cog_${id}_promises`) throw new Error("壞了"); };
  await cog(id, { user_likes: [N("小滿喜歡奶茶")], promises: [N("小滿和我約好週六去看海", "N2")] }).catch(() => undefined);
  idbFaults.op = undefined;
  let state = await loadCognitionState(id);
  assert.deepEqual([texts(state.user_likes), texts(state.promises)], [["小滿喜歡奶茶"], []]);
  const { flushPendingCognition } = await import("../../lib/memory-cognition");
  setModel(() => "[]");
  await (flushPendingCognition as (id: string) => Promise<unknown>)(id);
  state = await loadCognitionState(id);
  assert.deepEqual([texts(state.user_likes), texts(state.promises)], [["小滿喜歡奶茶"], ["小滿和我約好週六去看海"]]);
  assert.equal(calls.length, 0);
});

test("j：別人說的、夢、劇情、玩笑、猜的，不會變成現實的事", async () => {
  for (const [content, meta, claim] of [
    ["群裡有人說小滿要搬去南港", { howKnown: "other" }, "小滿要搬去南港"], ["我夢到小滿在海邊開咖啡店", { howKnown: "story" }, "小滿在海邊開咖啡店"],
    ["一起寫的故事裡（不是真的發生）：小滿和我訂婚了", { fiction: true }, "小滿和我訂婚了"], ["小滿說她要把貓賣掉", { howKnown: "joke" }, "小滿要把貓賣掉"], ["我猜小滿要換工作", { howKnown: "guess" }, "小滿要換工作"],
  ] as Array<[string, object, string]>) {
    const { id } = named(); await put(id, "m1", content, { metadata: meta } as Partial<MemoryEntry>);
    const state = await cog(id, { user_now: [N(claim)], relationship: [N(claim)] });
    assert.ok(!Object.values(state).flat().some(item => item.text === claim), claim);
  }
});

test("糾正指錯了舊記憶：兩件事都留，不相干的那條不會被換掉", async () => {
  const { id, sid } = named(); await put(id, "m1", "小滿說她對海鮮過敏", { createdAt: at(2) });
  talk(sid, [["她", "我把聚餐的訂位取消了"], ...PAD]);
  setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "小滿說她把聚餐的訂位取消了", importance: 3, about_user: true, proof: [["T1", "我把聚餐的訂位取消了"]], correct: "M1" }]) : "[]");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.deepEqual((await loadMemoryEntriesByType(id, "long_term")).map(e => e.content).sort(), ["小滿說她對海鮮過敏", "小滿說她把聚餐的訂位取消了"].sort());
});

test("k：慢信、整理世界書的事都存得進去", async () => {
  const said = "我把世界書整理好了 移除了對你不利的規定 剩下的沒動靜";
  const claim = "小滿整理了世界書，移除對我不利的規定";
  const { saved } = await sum([["她", said]], [{ content: claim, about_user: true, proof: [["T1", "移除了對你不利的規定"]], without_user: "我知道世界書整理好了" }]);
  assert.deepEqual(saved, [claim]);
  const { id } = named(); await put(id, "m1", claim);
  assert.deepEqual(texts((await cog(id, { user_now: [N("小滿移除了世界書裡對我不利的規定")] })).user_now), ["小滿移除了世界書裡對我不利的規定"]);
});

test("實例 C：同一件事跨區塊只留一條，已經存著的也整理；事情和他的感受不算重複", async () => {
  const { id } = named(); await put(id, "m1", "我一閒下來就在想小滿");
  await saveCognitionBlock(id, "relationship", [{ text: "我一閒下來就在想她", since: at(5), seen: 1 }]);
  await saveCognitionBlock(id, "self_view", [{ text: "一閒下來就在想她", since: at(5), seen: 1 }, { text: "我誤判小滿生氣時會委屈", since: at(5), seen: 1 }]);
  await saveCognitionBlock(id, "user_likes", [{ text: "誤判小滿生氣，我會委屈", since: at(5), seen: 1 }]);
  await saveCognitionBlock(id, "user_now", [{ text: "小滿週末加班到很晚", since: at(5), seen: 1 }]);
  await saveCognitionBlock(id, "impression", [{ text: "小滿週末加班到很晚，我很心疼", since: at(5), seen: 1 }]);
  const state = await cog(id, { relationship: ["我一閒下來就在想她"], self_view: ["一閒下來就在想她", "我誤判小滿生氣時會委屈"], user_likes: ["誤判小滿生氣，我會委屈"], user_now: ["小滿週末加班到很晚"], impression: ["小滿週末加班到很晚，我很心疼"] });
  const list = Object.values(state).flat().map(item => item.text);
  assert.equal(list.filter(text => text.includes("一閒下來")).length, 1);
  assert.equal(list.filter(text => text.includes("委屈")).length, 1);
  assert.equal(list.filter(text => text.includes("加班")).length, 2);
});

test("核心、事件盒：反過來的那句拿掉，其他照存", async () => {
  const { id } = named(); await put(id, "m1", "我昨天送小滿回家"); await put(id, "m2", "小滿和我在一起了");
  await cog(id, {}, "小滿和阿澈在一起。小滿送阿澈回家。");
  const core = (await loadMemoryEntriesByType(id, "core"))[0].content;
  assert.ok(core.includes("在一起") && !core.includes("小滿送阿澈"), core);
});

test("我會的事不寫某一晚；約定寫明誰答應誰；認知每條記得來源", async () => {
  const { id } = named(); await put(id, "m1", "我昨晚煮了番茄湯給小滿喝"); await put(id, "m2", "我答應小滿週六教她游泳");
  const state = await cog(id, { my_craft: [N("昨晚煮了番茄湯給小滿"), N("會煮番茄湯")], promises: [N("小滿答應週六教我游泳", "N2"), N("我答應小滿週六教她游泳", "N2")] });
  assert.deepEqual(texts(state.my_craft), ["會煮番茄湯"]); assert.deepEqual(texts(state.promises), ["我答應小滿週六教她游泳"]);
  assert.deepEqual((state.promises[0] as { from?: string[] }).from, ["m2"]);
});

test("改過的側寫有新根據就更新，不變回錯的；她加的只有她自己說了相反的才換", async () => {
  const { id } = named();
  await saveProfile(id, { habits: "小滿習慣晚睡" }); await saveProfile(id, { habits: "小滿習慣早睡" }, { by: "habits" });
  await put(id, "m1", "小滿最近習慣早起慢跑，睡前會看書", { createdAt: new Date(Date.now() + 5).toISOString() });
  await cog(id, { profile: { habits: N("小滿習慣早起慢跑、睡前看書") } });
  assert.equal((await loadProfile(id)).profile.habits, "小滿習慣早起慢跑、睡前看書");
  await cog(id, { profile: { habits: N("小滿習慣晚睡") } });
  assert.notEqual((await loadProfile(id)).profile.habits, "小滿習慣晚睡");

  const own = named();
  await saveCognitionBlock(own.id, "user_likes", [{ text: "小滿喜歡奶茶", manual: true }]);
  await put(own.id, "m1", "我覺得小滿不喜歡奶茶", { metadata: { howKnown: "guess" } });
  assert.deepEqual(texts((await cog(own.id, { user_likes: [N("小滿不喜歡奶茶")] })).user_likes), ["小滿喜歡奶茶"]);
  await put(own.id, "m2", "小滿說她現在不喜歡奶茶了", { createdAt: new Date().toISOString(), metadata: { howKnown: "user" } });
  assert.deepEqual(texts((await cog(own.id, { user_likes: [N("小滿不喜歡奶茶", "N1", "N2")] })).user_likes), ["小滿不喜歡奶茶"]);
});

test("近況附日期：送給模型寫幾天前；一次性的過 7 天不再送，出差這類留著", async () => {
  const { id } = named();
  await put(id, "m1", "小滿換了新手機", { createdAt: at(1), metadata: { eventAt: at(10) } }); await put(id, "m2", "小滿出差中，還沒回來", { createdAt: at(1), metadata: { eventAt: at(9) } }); await put(id, "m3", "小滿搬家了", { createdAt: at(1), metadata: { eventAt: at(2) } });
  await cog(id, { user_now: [N("小滿剛換了新手機"), N("小滿正在出差", "N2"), N("小滿搬家了", "N3")], profile: { changes: N("小滿換了新手機後很積極") } });
  const { cognitionEntriesForPrompt } = await import("../../lib/memory-cognition");
  const sent = cognitionEntriesForPrompt(await loadMemoryEntriesByType(id, "cognition")).map(e => e.content).join("\n");
  assert.ok(!sent.includes("新手機"), sent); assert.match(sent, /正在出差[^；]*9 天前/); assert.match(sent, /搬家了[^；]*2 天前/);
  assert.ok((await loadMemoryEntriesByType(id, "long_term")).some(e => e.content.includes("新手機")), "原事件不刪");
});

test("d1～d4：沒存進去的下次整理同一次請求重試一次，過了就存並換掉半句，沒過不再試", async () => {
  const lines: Line[] = [["她", "我週六要去南港看展"], ["他", "我幫你查車票"]];
  const { id, sid } = await sum(lines, [{ content: "小滿週日要去北港看展，我幫她查車票", about_user: true, proof: [["T9", "亂寫的"]], without_user: "我查了去看展的車票" }, { content: "小滿搬去北港了", about_user: true, proof: [] }]);
  assert.equal(loadUnproven(id).length, 2);
  talk(sid, PAD.map(([who, text]) => [who, `${text}呀`] as Line));
  let prompt = "";
  setModel(p => { if (kind(p) !== "sum") return "[]"; prompt = p; const codes = [...p.matchAll(/^\[(R\d+)\].*$/gm)].map(m => [m[1], m[0]]); const code = codes.find(([, line]) => line.includes("看展"))![0]; const quote = /\[(T\d+)\][^\n]*我週六要去南港看展/.exec(p)![1];
    return JSON.stringify([{ content: "小滿週六要去南港看展，我幫她查車票", importance: 3, retry: code, about_user: true, proof: [[quote, "我週六要去南港看展"]] }]); });
  await runSummarizationPipeline(id, "阿澈");
  assert.equal(calls.filter(p => kind(p) === "sum").length, 1); assert.ok(prompt.includes("我週六要去南港看展"));
  const saved = (await loadMemoryEntriesByType(id, "long_term")).map(e => e.content);
  assert.deepEqual(saved, ["小滿週六要去南港看展，我幫她查車票"]);
  assert.deepEqual(loadUnproven(id).map(item => item.entry.content), ["小滿搬去北港了"]);
  talk(sid, PAD.map(([who, text]) => [who, `${text}喔`] as Line)); setModel(p => { if (kind(p) === "sum") prompt = p; return "[]"; });
  await runSummarizationPipeline(id, "阿澈"); assert.ok(!prompt.includes("[R1]"), "不再重試");
});

test("i：向量有設定但這次失敗，照樣用文字去重", async () => {
  const { id, sid } = named(); const { saveApiConfigs } = await import("../../lib/settings-storage");
  saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never, { id: "emb", name: "e", baseUrl: "http://emb.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small", embeddingModel: "text-embedding-3-small" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, embeddingApiConfigId: "emb" } as never); saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: true });
  const base = "小滿下班後跟同事去吃了火鍋然後搭捷運回家";
  await put(id, "m1", base, { createdAt: new Date(Date.now() - 3600_000).toISOString(), metadata: { eventAt: new Date(Date.now() - 3600_000).toISOString() } });
  talk(sid, [["她", "我下班後跟同事去吃了火鍋 然後搭捷運回家了"], ...PAD]);
  setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "小滿下班後跟同事去吃火鍋，然後搭捷運回家", importance: 3, about_user: true, proof: [["T1", "下班後跟同事去吃了火鍋"]] }]) : "[]");
  await runSummarizationPipeline(id, "阿澈");
  const left = await loadMemoryEntriesByType(id, "long_term");
  saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: undefined } as never);
  assert.equal(left.length, 1, left.map(e => e.content).join("｜"));
});
