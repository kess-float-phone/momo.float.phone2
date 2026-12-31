// 上線前的五點：日期連坐、復原失敗當成功、重試時收回、漏標舊說法、改訊息跟口頭更正走同一套
process.env.TZ = "Asia/Taipei";
import { kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { attachPastNotes } from "../../lib/her-corrections";
import { sentNoteOf } from "../../lib/memory-sent-notes";
import { isPinned } from "../../lib/memory-rooms";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { correctedText } from "../../lib/memory-correct";
import { idbFaults } from "./helpers/fake-idb";
import { lastDigestRun, runDigest, undoLastDigest } from "../../lib/memory-digest";
import { editChatMessage, loadChatMessages } from "../../lib/chat-storage";
import { loadMemoryEntries, saveMemoryEntry, loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { calls } from "./helpers/memory-kit";
import { loadReviseRecords } from "../../lib/memory-revise";
import { retrieveCoreMemoriesForPrompt } from "../../lib/memory-service";
import { retractChatMessage } from "../../lib/chat-storage";
import { addUnproven, loadUnproven } from "../../lib/memory-proof";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import { saveCognitionBlock } from "../../lib/memory-cognition";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
let clock = 0;
function person() {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar();
}
const talk = (sid: string, lines: Line[]) => { for (const [who, content] of lines) pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - 90 * 60_000 + (clock += 1000)).toISOString() } as never); };
const item = (content: string, proof: string[][], over: object = {}) => ({ content, about_user: true, importance: 3, without_user: "", proof, ...over });
const summarize = async (id: string, items: object[]) => {
  setModel(p => kind(p) === "sum" ? JSON.stringify(items).replace("看牙那條", /\[(M\d+)\][^\n]*看牙醫/.exec(p)?.[1] ?? "") : "[]");
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  return loadMemoryEntriesByType(id, "long_term");
};
const plain = (list: MemoryEntry[]) => list.map(entry => entry.content.replace(/（[^）]*）/g, "")).sort();
/** 送給模型時這條後面接的說明 */
const note = (id: string, entry: MemoryEntry, all: MemoryEntry[]) => { attachPastNotes(id, [entry], all); return sentNoteOf(entry)?.text ?? ""; };
/** 她說一句，模型照 content 寫；old 有給就指著它更正 */
const say = async (words: string, content: string, { old, more = [], meta, ...over }: { old?: string; more?: Line[]; meta?: Partial<MemoryEntry> } & Record<string, unknown> = {}) => {
  const { id, sid } = person();
  if (old) await put(id, "m1", old, meta);
  talk(sid, [["她", words], ...more, ...PAD]);
  const all = await summarize(id, [item(content, [["T1", words]], { ...(old ? { correct: "M1" } : {}), ...over })]);
  return { id, sid, all, m1: all.find(entry => entry.id === "m1")! };
};


const NAMES = ["小滿", "阿澈"];
test("1 只改那件事的日期：別件事同一天的不動，同一件事的跟著改，分不出就不動", () => {
  for (const [old, next, said, want] of [
    ["小滿週六去南港看展，週六要看牙醫", "小滿週日去南港看展", "南港看展改到週日了", "小滿週日去南港看展，週六要看牙醫"],
    ["小滿週六去南港看展。週六要看牙醫", "小滿週日去南港看展", "南港看展改到週日了", "小滿週日去南港看展，週六要看牙醫"],
    ["小滿週六去南港看展週六要看牙醫", "小滿週日去南港看展", "南港看展改到週日了", "小滿週日去南港看展，週六要看牙醫"],
    ["小滿週六要看牙醫，週六去南港看展", "小滿週日去南港看展", "南港看展改到週日了", "小滿週六要看牙醫，小滿週日去南港看展"],
    ["小滿週六去南港看展，週六要看牙醫，週六晚上跟媽媽吃飯", "小滿週日去南港看展", "南港看展改到週日了", "小滿週日去南港看展，週六要看牙醫，週六晚上跟媽媽吃飯"],
    ["小滿週六去南港看展，週六要看牙醫", "小滿週日要看牙醫", "牙醫改到週日了", "小滿週六去南港看展，小滿週日要看牙醫"],
    ["小滿明天要去南港看展，明天要看牙醫", "小滿後天要去南港看展", "南港看展改到後天", "小滿後天要去南港看展，明天要看牙醫"],
    ["小滿下週三去南港看展，下週三要看牙醫", "小滿下週四去南港看展", "南港看展改到下週四", "小滿下週四去南港看展，下週三要看牙醫"],
    ["小滿週五要跟佩佩去看牙醫，週五看完要買蛋糕", "小滿週六要去看牙醫", "牙醫改到週六了", "小滿週六要跟佩佩去看牙醫，週六看完要買蛋糕"],
    ["小滿明天要跟佩佩去看牙醫，明天看完要買蛋糕", "小滿後天要去看牙醫", "牙醫改到後天了", "小滿後天要跟佩佩去看牙醫，後天看完要買蛋糕"],
    ["小滿週五要去看牙醫，看完要買蛋糕，週五晚上要加班", "小滿週六要去看牙醫", "牙醫改到週六了", "小滿週六要去看牙醫，看完要買蛋糕，週五晚上要加班"],
  ]) assert.equal(correctedText(old, next, [said], NAMES), want, `${old}＋${said}`);
});
test("1 走整理流程也一樣", async () => {
  const { all } = await say("南港看展改到週日了", "小滿週日去南港看展", { old: "小滿週六去南港看展，週六要看牙醫" });
  assert.deepEqual(plain(all), ["小滿週日去南港看展，週六要看牙醫"]);
});

const iso = (ago: number) => new Date(Date.now() - ago).toISOString(), DAY = 86_400_000;
const bare = async (id: string) => JSON.stringify((await loadMemoryEntries(id)).map(({ updatedAt: _u, embedding: _e, metadata, ...rest }) => ({ ...rest, metadata: Object.fromEntries(Object.entries(metadata ?? {}).sort()) })).sort((a, b) => a.id < b.id ? -1 : 1));
async function digested() {
  const { id } = newChar({}, { vectorRecallEnabled: false });
  await put(id, `${id}a`, "看月亮", { createdAt: iso(2 * DAY), metadata: { room: "recent" } } as never);
  for (const [n, text] of [["y", "擔心考試"], ["z", "擔心搬家"], ["w", "擔心下雨"]]) await put(id, `${id}${n}`, text, { createdAt: iso(3 * DAY), importance: 0.5, metadata: { room: "unresolved", unresolvedState: "open" } } as never);
  const before = await bare(id), reply = () => JSON.stringify({ unresolved: [{ id: "A1", action: "resolve" }, { id: "A2", action: "resolve" }, { id: "A3", action: "resolve" }] });
  return { id, before, reply };
}
test("2 復原寫到一半失敗：說沒成功、備份留著；再退一次成功，結果跟消化前一樣", async () => {
  const { id, before, reply } = await digested(); setModel(reply);
  assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
  assert.notEqual(await bare(id), before);
  for (const failAt of [1, 2, 3]) {
    let n = 0; idbFaults.op = kind => { if (kind === "put" && ++n === failAt) throw new Error("寫不進去"); };
    try { assert.equal((await undoLastDigest(id)).success, false); } finally { delete idbFaults.op; }
    assert.ok(lastDigestRun(id), "備份還在");
  }
  idbFaults.open = () => true;
  try { assert.equal((await undoLastDigest(id)).success, false, "資料庫打不開不算成功"); } finally { delete idbFaults.open; }
  assert.ok(lastDigestRun(id), "備份還在");
  assert.deepEqual(await undoLastDigest(id), { success: true });
  assert.equal(await bare(id), before);
  assert.equal(lastDigestRun(id), null);
});
test("2 自動退回也失敗：不說已退回，備份留著；下次消化先退完才往下，不多打 API", async () => {
  const { id, before, reply } = await digested(); setModel(reply);
  let n = 0; idbFaults.op = kind => { if (kind === "put" && ++n >= 2) throw new Error("寫不進去"); };
  let result; try { result = await runDigest(id, "阿澈", { force: true }); } finally { delete idbFaults.op; }
  assert.equal(result.success, false); assert.doesNotMatch(result.error!, /已退回/); assert.ok(lastDigestRun(id));
  // 還是寫不進去：不打 API
  calls.length = 0; idbFaults.op = kind => { if (kind === "put") throw new Error("寫不進去"); };
  try { result = await runDigest(id, "阿澈", { force: true }); } finally { delete idbFaults.op; }
  assert.equal(result.success, false); assert.equal(calls.length, 0); assert.ok(lastDigestRun(id));
  let seen = ""; setModel(async () => { seen = await bare(id); return "{}"; });
  await runDigest(id, "阿澈", { force: true });
  assert.equal(seen, before, "先退回去才開始這次");
});
test("2 自動退回成功：照舊說已退回，備份拿掉", async () => {
  const { id, before, reply } = await digested(); setModel(reply);
  let n = 0; idbFaults.op = kind => { if (kind === "put" && ++n === 2) throw new Error("寫不進去"); };
  let result; try { result = await runDigest(id, "阿澈", { force: true }); } finally { delete idbFaults.op; }
  assert.match(result.error!, /已退回/); assert.equal(lastDigestRun(id), null); assert.equal(await bare(id), before);
});

/** 有向量服務：算到 word 那條的時候跑 during */
async function withVectors(word: string, during: () => void, run: () => Promise<void>) {
  const llm = globalThis.fetch, saved = loadBindingConfig();
  saveApiConfigs([...loadApiConfigs().filter(one => one.id !== "vec"), { id: "vec", name: "v", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as never);
  saveBindingConfig({ ...saved, embeddingApiConfigId: "vec" } as never); saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: true } as never);
  let done = false;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const input = JSON.parse(init.body).input as string | string[] | undefined;
    if (input === undefined) return llm(url, init as never);
    if (!done && [input].flat().some(text => text.includes(word))) { done = true; during(); }
    return new Response(JSON.stringify({ data: [input].flat().map((text, index) => ({ index, embedding: [text.length, index, 1] })) }), { status: 200 });
  }) as typeof fetch;
  try { await run(); assert.ok(done, "真的有算到那條的向量"); } finally { globalThis.fetch = llm; saveBindingConfig(saved); }
}
test("3 重試那條算向量的時候原話被收回、改掉：不寫、不算試過；先存的半句原樣留著", async () => {
  let n = 0; // 向量會留著用，每輪換個字
  for (const withHalf of [false, true]) for (const change of [(mid: string) => retractChatMessage(mid), (mid: string) => editChatMessage(mid, "我週日要去郊外"), null]) {
    const show = ["貓", "花", "書", "茶", "車", "畫"][n++], words = `我週六要去看${show}展`, full = `小滿週六要去看${show}展${withHalf ? "，我幫她查車票" : ""}`;
    const { id, sid } = person(), at = new Date().toISOString();
    talk(sid, [["她", words], ...PAD]); await summarize(id, []);
    const said = loadChatMessages(sid)[0].id, half = `${id}_half`;
    if (withHalf) await put(id, half, "我幫她查車票");
    addUnproven(id, [{ id: "u1", at, reason: "附的那句話在聊天裡找不到", ...(withHalf ? { half } : {}), entry: { id: "x1", characterId: id, sourceApp: "chat", type: "long_term", content: "小滿週六要去走走", importance: 0.3, createdAt: at, updatedAt: at, metadata: { sourceMessageIds: [said] } } as MemoryEntry }]);
    talk(sid, PAD);
    setModel(p => kind(p) === "sum" ? JSON.stringify([item(full, [[/\[(T\d+)\][^\n]*我週六要去看/.exec(p.slice(p.indexOf("【上次沒存進去的】")))![1], words]], { retry: "R1" })]) : "[]");
    await withVectors(`看${show}展`, () => change?.(said), async () => { assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true); });
    const all = (await loadMemoryEntriesByType(id, "long_term")).map(entry => entry.content);
    if (!change) { assert.deepEqual(all, [full]); assert.deepEqual(loadUnproven(id), []); continue; }
    assert.deepEqual(all, withHalf ? ["我幫她查車票"] : []);
    assert.equal(loadUnproven(id).length, 1, "還在等重試"); assert.equal((loadUnproven(id)[0] as { retried?: unknown }).retried, undefined);
    assert.equal(loadReviseRecords(id).length, 0, "沒換就不留換過的紀錄");
  }
});

test("4 「豆豆是貓啦 不是狗」：每一條說牠是狗的都標成以前的說法，別的狗、熱狗不動", async () => {
  const { id, sid } = person(), rest = ["小滿養過三隻狗", "豆豆很怕熱，小滿喜歡吃熱狗", "豆豆會跟隔壁的狗打架，小滿很頭痛", "小滿的豆豆不是狗", "毛毛是小滿的狗"];
  await put(id, "m1", "小滿養的豆豆是狗"); await put(id, "m2", "豆豆是小滿的狗，很愛撒嬌"); await put(id, "m3", "小滿養了一隻狗叫豆豆");
  for (const [i, text] of rest.entries()) await put(id, `r${i}`, text);
  talk(sid, [["她", "豆豆是貓啦 不是狗"], ...PAD]);
  let all = await loadMemoryEntriesByType(id, "long_term"); const at = (key: string) => all.find(entry => entry.id === key)!;
  assert.match(note(id, at("m2"), all), /以前的說法/, "還沒整理就有說明");
  all = await summarize(id, [item("小滿養的豆豆是貓", [["T1", "豆豆是貓啦 不是狗"]], { correct: "M1" })]);
  assert.ok(all.some(entry => entry.content === "小滿養的豆豆是貓"));
  for (const key of ["m1", "m2", "m3"]) if (/狗/.test(at(key).content)) assert.match(note(id, at(key), all), /以前的說法/, at(key).content);
  assert.equal(all.length, 8, "一條都沒少");
  for (const [i, text] of rest.entries()) { assert.equal(at(`r${i}`).content, text); assert.equal(note(id, at(`r${i}`), all), "", text); }
});

test("5 改了整理過的訊息：跟口頭更正一樣留 corrections，核心和常駐認知送出時不再講舊的；不多打 API", async () => {
  const { id, sid } = person();
  saveMemoryConfig({ ...loadMemoryConfig(), autoBuildCoreEnabled: false } as never);
  talk(sid, [["她", "我在銀行上班"], ...PAD]);
  await summarize(id, [item("小滿在銀行上班", [["T1", "我在銀行上班"]])]);
  await put(id, "mem_core_v1", "小滿在銀行上班。小滿養了一隻貓。", { type: "core", metadata: { coreVersion: 1 } } as never);
  await saveCognitionBlock(id, "user_now", [{ text: "小滿在銀行上班", since: iso(DAY), seen: 1 }, { text: "小滿養了一隻貓", since: iso(DAY), seen: 1 }]);
  const line = loadChatMessages(sid).find(one => one.content === "我在銀行上班")!; editChatMessage(line.id, "我在書店上班");
  talk(sid, PAD); setModel(() => '[{"revise":"C1","content":"小滿在書店上班"}]');
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.equal(calls.length, 1, "沒有新記憶時不多打");
  const [entry] = await loadMemoryEntriesByType(id, "long_term"), fixes = entry.metadata?.corrections as Array<{ was: string; saidAt: string; at: string }>;
  assert.equal(entry.content, "小滿在書店上班"); assert.equal(fixes?.at(-1)?.was, "小滿在銀行上班"); assert.ok(Date.parse(fixes.at(-1)!.saidAt) > 0);
  const sent = (await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())).map(one => one.content).join("\n");
  assert.doesNotMatch(sent, /銀行/); assert.match(sent, /一隻貓/);
  assert.ok((await loadMemoryEntries(id)).some(one => one.type === "core" && one.content.includes("銀行")), "存著的核心不動");
  assert.match(JSON.stringify(loadReviseRecords(id)), /小滿在銀行上班/, "舊的留底");
  // 下次有新記憶、輪到核心時：改過的那條會拿去重寫核心
  saveMemoryConfig({ ...loadMemoryConfig(), autoBuildCoreEnabled: true, coreSummarizationInterval: 2 } as never);
  await put(id, "mem_core_v1", "小滿在銀行上班。小滿養了一隻貓。", { type: "core", createdAt: iso(0), metadata: { coreVersion: 1 } } as never);
  talk(sid, [["她", "我怕打雷"], ...PAD]);
  let corePrompt = ""; setModel(p => { if (kind(p) === "core") corePrompt = p; return kind(p) === "sum" ? JSON.stringify([item("小滿怕打雷", [["T1", "我怕打雷"]])]) : kind(p) === "core" ? "小滿在書店上班，養了一隻貓，怕打雷。" : "[]"; });
  await runSummarizationPipeline(id, "阿澈");
  assert.match(corePrompt, /書店上班/); assert.doesNotMatch(corePrompt, /銀行/);
});
