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


test("a：他問、她答應了，才算她要去", async () => {
  const { saved } = await sum([["他", "放假要不要一起去電影院通宵"], ["她", "好啊"]], [{ content: "小滿答應放假一起去電影院通宵", about_user: true, proof: [["T1", "放假要不要一起去電影院通宵"], ["T2", "好啊"]] }]);
  assert.equal(saved.length, 1);
});







test("g：糾正後只留正確的，舊格式送給模型也只給正確的；認知裡照舊寫的下次換掉", async () => {
  const { id, sid } = named();
  await put(id, "m1", "小滿週五下班後要去北港", { createdAt: at(2) });
  await saveCognitionBlock(id, "user_now", [{ text: "小滿週五下班後要去北港", since: at(2), seen: 1 }]);
  talk(sid, [["她", "我記錯了 是週六要去南港 不是週五去北港"], ...PAD]);
  setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "小滿週六要去南港", importance: 3, about_user: true, proof: [["T1", "是週六要去南港"]], old: "M1", act: "update", was: "週五下班後要去北港", rest: [] }]) : "[]");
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
  idbFaults.op = (action, row) => { if (action === "put" && row?.id === `mem_cog_${id}_relationship`) throw new Error("壞了"); };
  await cog(id, { user_likes: [N("小滿喜歡奶茶")], relationship: [N("小滿和我約好週六去看海", "N2")] }).catch(() => undefined);
  idbFaults.op = undefined;
  let state = await loadCognitionState(id);
  assert.deepEqual([texts(state.user_likes), texts(state.relationship)], [["小滿喜歡奶茶"], []]);
  const { flushPendingCognition } = await import("../../lib/memory-cognition");
  setModel(() => "[]");
  await (flushPendingCognition as (id: string) => Promise<unknown>)(id);
  state = await loadCognitionState(id);
  assert.deepEqual([texts(state.user_likes), texts(state.relationship)], [["小滿喜歡奶茶"], ["小滿和我約好週六去看海"]]);
  assert.equal(calls.length, 0);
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





test("近況附日期：送給模型寫幾天前；超過 3 天沒有後續的不再送", async () => {
  const { id } = named();
  await put(id, "m1", "小滿換了新手機", { createdAt: at(1), metadata: { eventAt: at(10) } }); await put(id, "m2", "小滿出差中，還沒回來", { createdAt: at(1), metadata: { eventAt: at(3) } }); await put(id, "m3", "小滿搬家了", { createdAt: at(1), metadata: { eventAt: at(2) } });
  await cog(id, { user_now: [N("小滿剛換了新手機"), N("小滿正在出差", "N2"), N("小滿搬家了", "N3")], profile: { changes: N("小滿換了新手機後很積極") } });
  const { cognitionEntriesForPrompt } = await import("../../lib/memory-cognition");
  const sent = cognitionEntriesForPrompt(await loadMemoryEntriesByType(id, "cognition")).map(e => e.content).join("\n");
  assert.ok(!sent.includes("新手機"), sent); assert.match(sent, /正在出差[^；]*3 天前/); assert.match(sent, /搬家了[^；]*2 天前/);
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
