// Even 的補充十二點：重試、糾正、收回、消化、凌晨、鎖、更正後馬上停用。都走真的整理流程，只有模型是假的
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { editChatMessage, loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { deleteMemoryEntry, getCognitionBehind, loadMemoryConfig, loadMemoryEntries, loadMemoryEntriesByType, patchMemoryEntry, saveMemoryConfig, saveMemoryEntry, setCognitionBehind } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { maybeRunCoreMemoryPipeline, runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { runDigest } from "../../lib/memory-digest";
import { flushPendingCognition, loadCognitionState, saveCognitionBlock, saveProfile, loadProfile } from "../../lib/memory-cognition";
import { loadBindingConfig, saveApiConfigs, loadApiConfigs, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { addUnproven, loadUnproven } from "../../lib/memory-proof";
import { loadReviseRecords } from "../../lib/memory-revise";
import { retrieveCoreMemoriesForPrompt } from "../../lib/memory-service";
import { dayNote } from "../../lib/date-anchors";
import { kvGet } from "../../lib/kv-db";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
function person(over: Record<string, unknown> = {}) {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar(over);
}
let clock = 0;
const talk = (sid: string, lines: Line[], at?: string) => lines.map(([who, content], i) => pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(at ? Date.parse(at) + i * 60_000 : Date.now() - 90 * 60_000 + (clock += 1000)).toISOString() } as never) as { id: string });
const long = (id: string) => loadMemoryEntriesByType(id, "long_term");
const model = (reply: Partial<Record<"sum" | "cog" | "core" | "digest", unknown>>, during: () => unknown = () => undefined) => setModel(async p => {
  const k = kind(p) as "sum"; if (k in reply) await during();
  const value = typeof reply[k] === "function" ? (reply[k] as (p: string) => unknown)(p) : reply[k];
  return value === undefined ? k === "core" as string ? "小滿和阿澈在一起" : "[]" : typeof value === "string" ? value : JSON.stringify(value);
});
const summarize = async (id: string, items: object[] | ((p: string) => object[]), during?: () => unknown) => {
  model({ sum: (p: string) => (typeof items === "function" ? items(p) : items).map(item => ({ importance: 3, without_user: "", ...item })) }, during);
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  assert.equal(calls.filter(p => kind(p) === "sum").length, 1, "只打一次");
  return long(id);
};
const texts = (list: Array<{ text: string }>) => list.map(item => item.text);
const contents = (list: MemoryEntry[]) => list.map(entry => entry.content);
const N = (text: string, from = "N1") => ({ text, from: [from] });
const cog = async (id: string, output: object, during?: () => unknown) => {
  model({ cog: output }, during);
  const result = await runCoreMemoryPipeline(id, "阿澈", { force: true });
  assert.equal(result.success, true, result.error);
  return loadCognitionState(id);
};
/** 「後來收回的訊息」那段本來就會列出收回的那句，請模型拿掉：不看那段 */
const cogPrompt = () => (calls.find(p => kind(p) === "cog") ?? "").split("【後來收回的訊息】")[0];
const about = (content: string, proof: string[][], over: object = {}) => ({ content, about_user: true, proof, ...over });
/** 上次沒存進去、這次要重試的那條 */
const waiting = (characterId: string, content: string, ids: string[], half?: string) => {
  const at = new Date().toISOString();
  addUnproven(characterId, [{ id: `u_${content}`, at, reason: "附的那句話在聊天裡找不到", ...(half ? { half } : {}), entry: { id: `x_${content}`, characterId, sourceApp: "chat", type: "long_term", content, importance: 0.3, createdAt: at, updatedAt: at, metadata: { sourceMessageIds: ids } } as MemoryEntry }]);
};
/** 重試那幾則在提示詞裡的代號 */
const codeOf = (prompt: string, words: string) => new RegExp(`\\[(T\\d+)\\][^\\n]*${words}`).exec(prompt.slice(prompt.indexOf("【上次沒存進去的】")))?.[1] ?? "T0";
/** 先聊過、整理過的那段：之後的整理不會再讀到，只有重試會附 */
const talkedBefore = async (id: string, sid: string, lines: Line[]) => { const sent = talk(sid, lines); await summarize(id, []); return sent.map(item => item.id); };
afterEach(() => { idbFaults.op = undefined; });

// ── 1、6 重試 ──
test("1 重試的那條沒有先存的半句：照樣存得進去，也標記試過", async () => {
  const { id, sid } = person(), [said] = await talkedBefore(id, sid, [["她", "我週六要去南港看展"], ...PAD]);
  waiting(id, "小滿週六要去看展", [said]); talk(sid, PAD);
  const saved = await summarize(id, p => [about("小滿週六要去南港看展", [[codeOf(p, "南港看展"), "我週六要去南港看展"]], { retry: "R1" })]);
  assert.deepEqual(contents(saved), ["小滿週六要去南港看展"]);
  assert.deepEqual(loadUnproven(id), []);
});

test("6 每條重試只能用自己那幾則當根據", async () => {
  const { id, sid } = person(), ids = await talkedBefore(id, sid, [["她", "我週六要去南港看展"], ...PAD, ...PAD, ["她", "我下禮拜要考駕照"], ...PAD]);
  waiting(id, "小滿要去看展", [ids[0]]); waiting(id, "小滿要考試", [ids[9]]); talk(sid, PAD);
  const saved = await summarize(id, p => [about("小滿下禮拜要考駕照", [[codeOf(p, "考駕照"), "我下禮拜要考駕照"]], { retry: "R1" })]);
  assert.deepEqual(contents(saved), []);
});

test("6 等模型的時候原話被收回、改掉：不存", async () => {
  for (const change of [retractChatMessage, (mid: string) => editChatMessage(mid, "我週日要去台中")]) {
    const { id, sid } = person(), [said] = await talkedBefore(id, sid, [["她", "我週六要去南港看展"], ...PAD]);
    waiting(id, "小滿週六要去看展", [said]); talk(sid, PAD);
    const saved = await summarize(id, p => [about("小滿週六要去南港看展", [[codeOf(p, "南港看展"), "我週六要去南港看展"]], { retry: "R1" })], () => change(said));
    assert.deepEqual(contents(saved), []);
  }
});

test("6 先存的半句被她刪掉、改過：不換也不另存", async () => {
  for (const [touch, left] of [
    [(half: string) => deleteMemoryEntry(half), []],
    [(half: string) => patchMemoryEntry(half, e => ({ ...e, content: "我想陪她去看展", metadata: { ...e.metadata, contentEditedAt: new Date().toISOString() } })), ["我想陪她去看展"]],
  ] as const) for (const when of ["前", "中"]) {
    const { id, sid } = person(), [said] = await talkedBefore(id, sid, [["她", "我週六要去南港看展"], ...PAD]);
    const half = `${id}_half`; await put(id, half, "我幫她查車票");
    waiting(id, "小滿週六要去看展", [said], half); talk(sid, PAD);
    if (when === "前") await touch(half);
    const saved = await summarize(id, p => [about("小滿週六要去南港看展，我幫她查車票", [[codeOf(p, "南港看展"), "我週六要去南港看展"]], { retry: "R1" })], when === "中" ? () => touch(half) : undefined);
    assert.deepEqual(contents(saved), [...left], when);
  }
});

// ── 2、11 更正要保守 ──
const correct = async (old: string, said: Line[], content: string, { quote, at = 1, ...over }: { quote?: string; at?: number } & Record<string, unknown> = {}) => {
  const { id, sid } = person(); await put(id, "m1", old); talk(sid, [...said, ...PAD]);
  const saved = await summarize(id, [about(content, [[`T${at}`, quote ?? said[at - 1][1]]], { correct: "M1", ...over })]);
  return { id, sid, saved: contents(saved), m1: saved.find(e => e.id === "m1")! };
};




test("11 真的在更正的照樣更新，同一條裡其他的事留著", async () => {
  const one = await correct("小滿週五要去看牙醫，要記得帶健保卡", [["她", "不是週五，是週六，我剛確認過了"]], "小滿週六要去看牙醫");
  assert.deepEqual(one.saved, ["小滿週六要去看牙醫，要記得帶健保卡"]);
  const two = await correct("小滿在咖啡店上班", [["她", "我換工作了"], ["他", "少騙我"], ["她", "我沒開玩笑，我真的換工作了，現在在書店"]], "小滿換工作了，現在在書店上班", { at: 3, quote: "我真的換工作了" });
  assert.ok(two.m1.content.includes("書店") && !two.m1.content.includes("咖啡店"), two.m1.content);
  assert.equal(two.saved.length, 1);
  // 明講「是 A 不是 B」，B 就在舊的那條裡
  for (const [words, content, left = content] of [["豆豆是貓啦 不是狗", "小滿養了一隻貓叫豆豆"], ["豆豆不是狗，是貓", "小滿養了一隻貓叫豆豆"], ["我養的是貓不是狗", "小滿養的是貓不是狗", "小滿養了一隻貓叫豆豆"], ["豆豆是貓啦 不是狗", "小滿養的豆豆是貓", "小滿養了一隻貓叫豆豆"]]) {
    const pet = await correct("小滿養了一隻狗叫豆豆", [["她", words]], content);
    assert.deepEqual(pet.saved, [left], words);
  }
});


// ── 3、9 原話 ──
test("3 收回旁邊那句：認知的提示詞裡沒有；改過的用新的", async () => {
  const { id, sid } = person(), ids = talk(sid, [["她", "欸我跟你說個秘密我偷吃布丁"], ["她", "我週六要去南港看展"], ["她", "跟阿青約十點"], ...PAD]).map(m => m.id);
  await summarize(id, [about("小滿週六要去南港看展", [["T2", "我週六要去南港看展"]])]);
  await cog(id, {}); assert.match(cogPrompt(), /偷吃布丁/);
  retractChatMessage(ids[0]); editChatMessage(ids[2], "跟阿青約十一點");
  await cog(id, {});
  assert.match(cogPrompt(), /南港看展/); assert.doesNotMatch(cogPrompt(), /偷吃布丁|約十點/); assert.match(cogPrompt(), /約十一點/);
});

test("3 收回的話改寫了記憶：said、proof 一起更新", async () => {
  const { id, sid } = person(), ids = talk(sid, [["她", "我週六要去南港看展"], ["她", "看完要去吃拉麵"], ...PAD]).map(m => m.id);
  const [entry] = await summarize(id, [about("小滿週六要去南港看展，看完要去吃拉麵", [["T1", "我週六要去南港看展"], ["T2", "看完要去吃拉麵"]])]);
  retractChatMessage(ids[1]); talk(sid, PAD);
  const [after] = (await summarize(id, [])).filter(e => e.id === entry.id);
  assert.doesNotMatch(after.content, /拉麵/);
  assert.doesNotMatch(JSON.stringify([after.metadata?.said, after.metadata?.proof]), /拉麵/);
  assert.match(JSON.stringify([after.metadata?.said, after.metadata?.proof]), /南港/);
});

test("9 前後兩句只取同一個聊天室；群聊用編號認是誰說的", async () => {
  const { id, sid } = person(), gid = `g_${id}`;
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: gid, isGroup: true, groupName: "晚餐", participantIds: [id, "npc1"], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  const say = (sessionId: string, role: string, content: string, more: object = {}) => pushChatMessage({ sessionId, role, content, createdAt: new Date(Date.now() - 90 * 60_000 + (clock += 1000)).toISOString(), ...more } as never);
  say(gid, "assistant", "群裡的悄悄話", { senderCharacterId: "npc1", senderName: "阿青" });
  say(sid, "user", "我週六要去南港看展");
  say(gid, "assistant", "轉貼 阿澈: 我把車賣了", { senderCharacterId: "npc1", senderName: "阿青" });
  say(gid, "user", "我也想去吃火鍋"); say(gid, "assistant", "我來訂位", { senderCharacterId: id, senderName: "阿澈" });
  talk(sid, PAD);
  const saved = await summarize(id, p => { const code = (words: string) => new RegExp(`\\[(T\\d+)\\][^\\n]*${words}`).exec(p)![1]; return [about("小滿週六要去南港看展", [[code("南港"), "我週六要去南港看展"]]), about("小滿想去吃火鍋", [[code("火鍋"), "我也想去吃火鍋"]])]; });
  const said = (words: string) => saved.find(e => e.content.includes(words))!.metadata!.said as Array<{ by: string; text: string }>;
  assert.doesNotMatch(JSON.stringify(said("南港")), /悄悄話|賣了|火鍋/);
  assert.equal(said("火鍋").find(line => line.text.includes("賣了"))?.by, "other");
  assert.equal(said("火鍋").find(line => line.text.includes("訂位"))?.by, "me");
});

// ── 4 消化 ──

// ── 5 凌晨 ──
test("5 凌晨的明天：看前面有沒有睡過，不看固定幾點", async () => {
  const day = new Date(Date.now() - 86400_000).toISOString().slice(0, 10), next = new Date(Date.parse(day) + 86400_000).toISOString().slice(0, 10);
  const md = (key: string) => `${Number(key.slice(5, 7))}/${Number(key.slice(8))}`;
  const run = async (before: Array<[string, string]>, at: string) => {
    const { id, sid } = person();
    for (const [when, text] of before) pushChatMessage({ sessionId: sid, role: "user", content: text, createdAt: new Date(when).toISOString() } as never);
    const T = before.length + 1;
    talk(sid, [["她", "明天我要去看牙醫"], ...PAD], at);
    return (await summarize(id, [about("小滿明天要去看牙醫", [[`T${T}`, "明天我要去看牙醫"]])]))[0]?.content;
  };
  const prev = new Date(Date.parse(day) - 86400_000).toISOString().slice(0, 10), unsure = `小滿明天（${md(day)} 凌晨說的）要去看牙醫`, sure = `小滿明天（${md(next)}）要去看牙醫`;
  const chain = (end: number): Array<[string, string]> => Array.from({ length: end + 2 }, (_, i) => [i < 1 ? `${prev}T23:30:00+08:00` : `${day}T0${i - 1}:40:00+08:00`, `還在聊${i}`]);
  assert.equal(await run(chain(4), `${day}T05:30:00+08:00`), unsure);
  assert.equal(await run(chain(5), `${day}T06:30:00+08:00`), unsure, "一路聊到 06:30，沒睡過");
  assert.equal(await run([[`${prev}T22:30:00+08:00`, "晚安"]], `${day}T06:30:00+08:00`), sure, "睡醒了");
  assert.equal(await run([[`${prev}T22:00:00+08:00`, "晚安"], [`${day}T05:10:00+08:00`, "剛睡醒"]], `${day}T05:30:00+08:00`), sure, "05:30 但睡過了");
  assert.equal(await run([], `${day}T14:00:00+08:00`), sure);
  // 分不出來的，不先給確定日期
  const note = dayNote("明天要去看牙醫", new Date("2026-12-31T06:30:00+08:00"), new Date("2026-12-31T07:00:00+08:00"), "Asia/Taipei");
  assert.match(note, /12\/31 凌晨說的/); assert.doesNotMatch(note, /1\/1/);
});

// ── 7 鎖 ──
test("7 補寫、整理核心、消化動到同一塊認知：一個一個來，都不會少", async () => {
  const { id } = person(); await put(id, "e1", "小滿說她很喜歡貓咪"); await put(id, "e2", "小滿這週在準備駕照考試");
  let release = () => {}; const gate = new Promise<void>(done => { release = done; });
  model({ cog: { user_now: [N("小滿這週在準備駕照考試", "N2")] }, digest: { insight: "", distill: [{ text: "小滿喜歡貓咪", block: "user_now", from: ["E1"] }] } }, () => gate);
  const both = [runCoreMemoryPipeline(id, "阿澈", { force: true }), runDigest(id, "阿澈", { force: true })];
  setTimeout(release, 30); await Promise.all(both);
  assert.deepEqual(texts((await loadCognitionState(id)).user_now).sort(), ["小滿喜歡貓咪", "小滿這週在準備駕照考試"].sort());
});

test("7 別的分頁正在整理核心：這邊不補寫；待補清單每個角色一份", async () => {
  const a = person(), first = loadCharacters(), b = person(); saveCharacters([...first, ...loadCharacters()]);
  for (const { id } of [a, b]) {
    await put(id, `${id}_1`, "小滿這週在準備駕照考試");
    idbFaults.op = (op, row) => { if (op === "put" && row?.type === "cognition") throw new Error("滿了"); };
    model({ cog: { user_now: [N("小滿這週在準備駕照考試")] } }); await runCoreMemoryPipeline(id, "阿澈", { force: true });
    idbFaults.op = undefined;
  }
  const keyOf = (id: string) => `float_cognition_pending_v1_${id}`;
  assert.ok(kvGet(keyOf(a.id)) && kvGet(keyOf(b.id)), "各自一份");
  saveMemoryConfig({ ...loadMemoryConfig(), autoBuildCoreEnabled: true, coreSummarizationInterval: 999 });
  await navigator.locks.request(`float_memory_core_${a.id}`, async () => { await maybeRunCoreMemoryPipeline(a.id, "阿澈"); });
  assert.deepEqual((await loadCognitionState(a.id)).user_now, [], "鎖在別人手上，不寫");
  await maybeRunCoreMemoryPipeline(a.id, "阿澈");
  assert.deepEqual(texts((await loadCognitionState(a.id)).user_now), ["小滿這週在準備駕照考試"]);
  assert.ok(kvGet(keyOf(b.id)), "補 a 不影響 b");
  await flushPendingCognition(b.id);
  assert.deepEqual(texts((await loadCognitionState(b.id)).user_now), ["小滿這週在準備駕照考試"]);
});

test("7 認知寫到一半關頁：下次只補認知", async () => {
  const { id } = person(); await put(id, "e1", "小滿這週在準備駕照考試");
  model({ cog: () => { throw new Error("關頁"); } }); await runCoreMemoryPipeline(id, "阿澈", { force: false }).catch(() => undefined);
  assert.notEqual(getCognitionBehind(id), null);
  await put(id, "e2", "小滿買了一把新傘", { createdAt: new Date().toISOString() });
  model({ cog: { user_now: [N("小滿這週在準備駕照考試")] } }); await runCoreMemoryPipeline(id, "阿澈");
  assert.match(cogPrompt(), /駕照考試/);
  assert.ok(texts((await loadCognitionState(id)).user_now).includes("小滿這週在準備駕照考試"));
  assert.equal(getCognitionBehind(id), null); void setCognitionBehind;
});

// ── 8 看不準的新句子 ──

// ── 10 向量 ──
test("10 更正後拿不到新向量：不留舊句的向量", async () => {
  const { id, sid } = person();
  saveApiConfigs([...loadApiConfigs(), { id: "emb", name: "e", baseUrl: "http://emb.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" } as never]);
  const b = loadBindingConfig(), config = loadMemoryConfig(); saveBindingConfig({ ...b, embeddingApiConfigId: "emb" } as never); saveMemoryConfig({ ...config, vectorRecallEnabled: true });
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: never) => String(url).includes("emb.test") ? new Response("err", { status: 500 }) : real(url, init)) as never;
  try {
    await put(id, "m1", "小滿住在北港", { embedding: [1, 0, 0] }); talk(sid, [["她", "我記錯了 是住南港 不是北港"], ...PAD]);
    const [m1] = await summarize(id, [about("小滿住在南港", [["T1", "是住南港 不是北港"]], { correct: "M1" })]);
    assert.equal(m1.content, "小滿住在南港"); assert.equal(m1.embedding, undefined);
  } finally { globalThis.fetch = real; saveBindingConfig(b); saveMemoryConfig(config); }
});

// ── 12 更正後馬上停用 ──
const sent = async (id: string) => (await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())).map(entry => entry.content).join("\n");
test("12 糾正後、還沒整理前：送出的核心、認知、側寫裡沒有舊說法，其他不變，存著的不動", async () => {
  const { id, sid } = person(), at = new Date(Date.now() - 86400_000).toISOString();
  await put(id, "m1", "小滿對蝦子過敏，出門會帶藥");
  const core = { id: `mem_core_1_${id}`, characterId: id, sourceApp: "chat", type: "core", content: "小滿和阿澈在一起。小滿對蝦子過敏，養了一隻貓。\n兩個人每週看一場電影。", importance: 0.9, createdAt: at, updatedAt: at, metadata: { coreVersion: 1 } } as MemoryEntry;
  const hers = { ...core, id: `mem_manual_${id}`, content: "小滿對蝦子過敏是我自己寫的", metadata: { origin: "manual" } } as MemoryEntry;
  await saveMemoryEntry(core); await saveMemoryEntry(hers);
  await saveCognitionBlock(id, "user_now", [{ text: "小滿對蝦子過敏" }, { text: "小滿在準備考試" }]);
  await saveCognitionBlock(id, "user_likes", [{ text: "小滿對蝦子過敏，要記得", manual: true }]);
  await saveProfile(id, { habits: "小滿對蝦子過敏", personality: "小滿心很軟" } as never);
  const before = await sent(id); assert.match(before, /蝦子過敏，養了一隻貓/);
  talk(sid, [["她", "我不是對蝦子過敏啦 是對花生過敏"], ...PAD]);
  await summarize(id, [about("小滿對花生過敏", [["T1", "是對花生過敏"]], { correct: "M1" })]);
  const after = await sent(id);
  for (const keep of ["小滿和阿澈在一起。", "養了一隻貓", "兩個人每週看一場電影。", "小滿在準備考試", "小滿心很軟", "小滿對蝦子過敏是我自己寫的", "小滿對蝦子過敏，要記得"]) assert.ok(after.includes(keep), `${keep}\n${after}`);
  assert.equal(after.replace(/（[^）]*）/g, "").split("蝦子").length - 1, 2, `只剩她自己寫的那兩條：\n${after}`);
  const all = await loadMemoryEntries(id);
  assert.equal(all.find(e => e.id === core.id)!.content, core.content, "存著的不動");
  assert.equal((await loadCognitionState(id)).user_now.length, 2); assert.match(JSON.stringify((await loadProfile(id)).profile), /蝦子/);
  // 別的角色不受影響
  const other = person(); await saveCognitionBlock(other.id, "user_now", [{ text: "小滿對蝦子過敏" }]);
  assert.match(await sent(other.id), /蝦子過敏/);
});

// ── 分頁、中斷 ──
test("兩個分頁同時整理：另一邊在整理時不重做；寫到一半中斷，下次從頭補，不會多一份", async () => {
  const { id, sid } = person(); talk(sid, [["她", "我週六要去南港看展"], ["她", "我對花生過敏"], ...PAD]);
  const items = [about("小滿週六要去南港看展", [["T1", "我週六要去南港看展"]]), about("小滿對花生過敏", [["T2", "我對花生過敏"]])].map(item => ({ importance: 3, without_user: "", ...item }));
  model({ sum: items });
  await navigator.locks.request(`float_memory_summary_${id}`, async () => { assert.equal((await runSummarizationPipeline(id, "阿澈")).success, false); });
  assert.equal(calls.length, 0, "別的分頁在整理，不打模型"); assert.deepEqual(await long(id), []);
  let writes = 0; idbFaults.op = (op, row) => { if (op === "put" && row?.type === "long_term" && ++writes === 2) throw new Error("關頁"); };
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, false); assert.deepEqual(await long(id), [], "整批退回");
  idbFaults.op = undefined;
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.deepEqual(contents(await long(id)).sort(), ["小滿對花生過敏", "小滿週六要去南港看展"].sort());
  void loadChatMessages;
});
