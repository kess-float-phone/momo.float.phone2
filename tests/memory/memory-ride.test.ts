// 搭平常整理那一次順便做的三件事：補向量、有幾條沒讀出來的片段再讀、過期的事件盒重寫。每一條都比對過：請求次數跟沒有這些時一樣
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntries, patchMemoryEntry } from "../../lib/memory-storage";
import { addSkipped, loadSkipped } from "../../lib/memory-stuck";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { generateEmbeddings, resetEmbeddingArraySupport } from "../../lib/memory-embedding";
import { isStaleBox } from "../../lib/memory-boxes";
import { loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";

type Any = any;
const HOUR = 3_600_000;
const llm = globalThis.fetch, sent: string[][] = [];
let refuse: (texts: string[]) => number = () => 0;
(globalThis as Any).fetch = async (url: string, init: { body: string }) => {
  if (!/embeddings/.test(url)) return llm(url, init as Any);
  const { input } = JSON.parse(init.body), texts: string[] = Array.isArray(input) ? input : [input]; sent.push(texts);
  const status = refuse(texts); if (status) return new Response("no", { status });
  return new Response(JSON.stringify({ data: texts.map((text, index) => ({ index, embedding: [text.length, index + 1, sent.length, 1] })) }), { status: 200 });
};
const say = (sid: string, from: number, count: number, hoursAgo: number) => { for (let i = 0; i < count; i++) pushChatMessage({ sessionId: sid, role: "user", content: `第${from + i}號事件發生了`, createdAt: new Date(Date.now() - hoursAgo * HOUR + i * 1000).toISOString() } as never); };
const events = (prompt: string) => [...prompt.slice(prompt.indexOf("事件記錄：\n"), prompt.indexOf("\n要求：")).matchAll(/第(\d+)號事件/g)].map(match => Number(match[1]));
const good = (prompt: string) => JSON.stringify(events(prompt).map(no => ({ content: `記得第${no}號事件`, importance: 2 })));
const run = (id: string) => runSummarizationPipeline(id, "阿澈", { auto: true });

let round = 0;
/** 向量那邊這一次用了幾個請求；old：有幾條沒向量的舊記憶 */
async function vectors(old: number, { warm = true, said = 4 } = {}): Promise<{ used: string[][]; missing: number; id: string }> {
  const { id, sid } = newChar({}, { vectorRecallEnabled: true }); resetEmbeddingArraySupport(); refuse = () => 0;
  const api = { id: "vec", name: "向量", provider: "Custom", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: `embed-r${++round}` } as Any;
  saveApiConfigs([...loadApiConfigs(), api]); saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: "vec" });
  for (let i = 0; i < old; i++) await put(id, `${id}v${i}`, `在河堤撿到第 ${i} 顆石頭`);
  if (warm) await generateEmbeddings(["暖身一", "暖身二"], api);
  say(sid, 1, said, 5); setModel(good); sent.length = 0; await run(id);
  return { used: [...sent], id, missing: (await loadMemoryEntries(id)).filter(entry => !entry.embedding?.length).length };
}

test("補向量：塞進本來就要送的那一批，請求次數一樣；每次最多到 10 條，一個字都沒改", async () => {
  const without = await vectors(0), withOld = await vectors(20);
  assert.equal(withOld.used.length, without.used.length);
  assert.ok(withOld.used.every(texts => texts.length <= 10)); assert.equal(Math.max(...withOld.used.map(texts => texts.length)), 10);
  assert.equal(withOld.missing, 14);
  const stone = (await loadMemoryEntries(withOld.id)).find(entry => entry.id.endsWith("v0"))!; assert.equal(stone.content, "在河堤撿到第 0 顆石頭");
});

test("補向量：不知道收不收整批的、收了卻失敗的，不為舊記憶多送一次", async () => {
  const cold = await vectors(20, { warm: false }); assert.ok(!cold.used.flat().some(text => text.includes("石頭"))); assert.equal(cold.missing, 20);
  const { id, sid } = { id: cold.id, sid: `s${cold.id.slice(1)}` };
  refuse = texts => texts.length > 1 ? 400 : 0; say(sid, 30, 4, 1); sent.length = 0; await run(id);
  assert.ok(!sent.filter(texts => texts.length === 1).flat().some(text => text.includes("石頭")), "不一條一條補送");
});

test("有幾條沒讀出來的片段：下次整理一起讀，只有一次呼叫；讀完從清單拿掉，沒寫日期的記成那天", async () => {
  const { id, sid } = newChar(); let bad = true;
  say(sid, 1, 8, 24 * 5);
  setModel(prompt => { const all = JSON.parse(good(prompt)); return JSON.stringify(bad ? [...all.slice(1), { importance: 2, note: { a: 1 } }] : all); });
  await run(id); assert.equal(loadSkipped(id).length, 1);
  bad = false; say(sid, 20, 6, 2); calls.length = 0; await run(id);
  assert.equal(calls.length, 1); assert.deepEqual(events(calls[0]), [1, 2, 3, 4, 5, 6, 7, 8, 20, 21, 22, 23, 24, 25]);
  assert.equal(loadSkipped(id).length, 0);
  const all = await loadMemoryEntries(id), first = all.find(entry => entry.content.includes("第1號"))!;
  assert.equal(all.length, 14, "沒有多一份"); assert.ok(Date.now() - Date.parse(String(first.metadata?.eventAt)) > 4 * 24 * HOUR);
});

test("片段太長：放得下多少讀多少，剩下的下次接著；又讀不出來就不再自動試，只記新的那段", async () => {
  const { id, sid } = newChar(); say(sid, 1, 60, 48); setModel(good); await run(id);
  const at = (hours: number, i = 0) => new Date(Date.now() - hours * HOUR + i * 1000).toISOString();
  addSkipped(id, { from: at(48.1), to: at(47), count: 60, reason: "模型寫的有 1 條讀不出內容，其他的已經存好" });
  say(sid, 100, 120, 10); calls.length = 0; await run(id);
  assert.equal(calls.length, 1); assert.equal(events(calls[0]).length, 150); assert.equal(loadSkipped(id)[0].count, 30);
  say(sid, 300, 6, 1); setModel(prompt => JSON.stringify([...JSON.parse(good(prompt)), { importance: 2, note: { a: 1 } }])); await run(id);
  assert.deepEqual(loadSkipped(id).map(span => [span.count, Boolean(span.retried)]), [[30, true], [6, false]]);
});

test("整段都讀不懂的不搭：搭了會連這次的一起失敗、要多打一次", async () => {
  const { id, sid } = newChar(); say(sid, 1, 6, 48); setModel(good); await run(id);
  addSkipped(id, { from: new Date(Date.now() - 49 * HOUR).toISOString(), to: new Date(Date.now() - 47 * HOUR).toISOString(), count: 6, reason: "記憶總結結果無法解析" });
  say(sid, 20, 6, 1); calls.length = 0; await run(id);
  assert.deepEqual(events(calls[0]), [20, 21, 22, 23, 24, 25]); assert.equal(loadSkipped(id).length, 1);
});

async function staleBox(over: object = {}) {
  const { id, sid } = newChar(), old = new Date(Date.now() - 3 * 24 * HOUR).toISOString();
  for (const [i, text] of ["一起報名了陶藝課", "第一堂做了一個杯子", "杯子燒裂了", "又做了一個新杯子"].entries()) await put(id, `${id}m${i}`, text, { metadata: { boxId: `${id}box` }, createdAt: old });
  const ids = [0, 1, 2, 3].map(i => `${id}m${i}`);
  await put(id, `${id}box`, "我們去上陶藝課，杯子燒得很漂亮。", { createdAt: old, metadata: { origin: "box", memberIds: ids, integratedIds: ids, integratedMembers: 4, integratedCount: 1, integratedAt: old, ...over } });
  await patchMemoryEntry(ids[2], entry => ({ ...entry, content: "杯子燒裂了一道縫", metadata: { ...entry.metadata, contentEditedAt: new Date().toISOString() } }));
  say(sid, 1, 6, 2);
  const box = async () => { const all = await loadMemoryEntries(id), entry = all.find(item => item.id === `${id}box`)!; return { entry, stale: isStaleBox(entry, new Map(all.map(item => [item.id, item]))), count: all.length }; };
  return { id, sid, box };
}
const STORY = "我們一起報名了陶藝課，第一堂做了一個杯子，後來杯子燒裂了一道縫，又做了一個新杯子。";

test("過期的事件盒：寫在同一次整理裡，不多打一次；不會變成一條新記憶；她改過經過的不動", async () => {
  const { id, box } = await staleBox(); assert.equal((await box()).stale, true);
  setModel(prompt => JSON.stringify([...JSON.parse(good(prompt)), ...(prompt.includes("【要重寫的經過】") ? [{ box: "B1", content: STORY }] : [])])); await run(id);
  assert.equal(calls.length, 1); assert.match(calls[0], /\[B1\]\n- [^\n]*一起報名了陶藝課/); assert.equal(calls[0].split("【要重寫的經過】").length, 2);
  const now = await box(); assert.equal(now.entry.content, STORY); assert.equal(now.stale, false); assert.equal(now.count, 5 + 6); assert.equal(loadSkipped(id).length, 0);
  const hers = await staleBox({ contentEditedAt: new Date(Date.now() - 1000).toISOString() }); calls.length = 0; await run(hers.id);
  assert.ok(!calls[0].includes("【要重寫的經過】"));
});

test("過期的事件盒：這次沒有新的記憶也會寫；模型沒回就照舊，試兩次就不再附", async () => {
  const quiet = await staleBox(); setModel(() => JSON.stringify([{ box: "B1", content: STORY }])); await run(quiet.id); assert.equal((await quiet.box()).entry.content, STORY);
  const { id, sid, box } = await staleBox(), before = (await box()).entry; setModel(good);
  for (let i = 0; i < 3; i++) { await run(id); say(sid, 50 + i * 10, 6, 1 - i * 0.1); }
  assert.deepEqual(calls.map(prompt => prompt.includes("【要重寫的經過】")), [true, true, false]);
  assert.deepEqual((await box()).entry, before);
});
