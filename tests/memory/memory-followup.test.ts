// 壓測後的修補：過期的事結案、群聊漏寫、近況和約定清掉過了的、我是怎樣的人、有別人在的場合不帶私下親密的事
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { loadMemoryEntries, loadMemoryEntriesByType, loadMemoryConfig } from "../../lib/memory-storage";
import { buildSummaryAppendix, runSummarizationPipeline } from "../../lib/memory-summarizer";
import { closing, daysPassed } from "../../lib/memory-closure";
import { cognitionEntriesForPrompt, loadCognitionState, rewriteCognition, saveCognitionBlock, type CognitionItem } from "../../lib/memory-cognition";
import { buildDigestPrompt, planDigest } from "../../lib/memory-digest";
import { shareTopicsToMembers } from "../../lib/group-topic-share-runner";
import { GROUP_TOPICS_KEY, loadGroupTopics, missedTopics } from "../../lib/group-topic-boxes";
import { kvSet } from "../../lib/kv-db";
import { markMemoryBusy, unmarkMemoryBusy } from "../../lib/memory-busy";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { forSharedScene, withoutIntimate } from "../../lib/memory-private-scale";
import { installClock } from "./helpers/memory-sim";

installClock(Date.parse("2026-12-26T14:00:00Z"));
const ago = (days: number) => new Date(Date.parse("2026-12-26T12:00:00Z") - days * 86_400_000).toISOString();
const PLAN = "12/24 阿澈在群裡說要賠罪，小滿說等週末宰他一頓";
const hope = { category: "promise", createdAt: ago(2), metadata: { room: "hopes", hopeState: "active" } } as const;
let n = 0;
function group() {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女", bio: "個性慢熱" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  const me = newChar().id, other = `mate${++n}`, gid = `grp${n}`;
  const make = (name: string, id: string) => ({ ...createCharacter({ name, persona: "沉穩，不輕易承諾", avatar: null, tags: [] } as never), id });
  saveCharacters([make("林曳", me), make("阿澈", other)] as never);
  chat.saveChatSessions([{ id: gid, contactId: gid, isGroup: true, groupName: "飯團", participantIds: [me, other], unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
  return { me, other, gid };
}
function dinner({ me, other, gid }: ReturnType<typeof group>) {
  const says: Array<[string | null, string]> = [[null, "牛排來了，我先開動"], [other, "今天這頓賠罪大餐算我的"], [me, "那我不客氣了"], [null, "吃超飽，原諒你了"], [other, "謝謝大家賞臉"], [me, "甜點也吃完了"]];
  says.forEach(([who, content], i) => chat.pushChatMessage({ sessionId: gid, role: who ? "assistant" : "user", content, ...(who ? { senderCharacterId: who } : {}), createdAt: new Date(Date.parse("2026-12-26T12:00:00Z") + i * 60_000).toISOString() } as never));
}
const DONE = { content: "12/26 阿澈請大家吃了賠罪大餐，小滿說原諒他了", about_user: true, proof: [["T4", "吃超飽，原諒你了"]], importance: 3, category: "experience", room: "recent", date: "2026-12-26" };
const waitingFor = (entries: Array<{ content: string; metadata?: Record<string, unknown> }>) => entries.filter(entry => entry.content.includes("等週末宰他") && !entry.metadata?.closedBy);

test("後續結案：模型標 correct、標同一件事、標記過了、什麼都沒標，舊的期待都不再並存；一次請求", async () => {
  for (const mark of [{ correct: "M1" }, { same_event: "M1", event: "賠罪大餐" }, { repeat_of: "M1", new_fact: "" }, {}]) {
    const g = group(); dinner(g); await put(g.me, `${g.me}_old`, PLAN, hope);
    setModel(p => kind(p) === "sum" ? JSON.stringify([{ ...DONE, ...mark }]) : "[]");
    assert.equal((await runSummarizationPipeline(g.me, "林曳")).success, true);
    const all = await loadMemoryEntriesByType(g.me, "long_term"), label = JSON.stringify(mark);
    assert.equal(waitingFor(all).length, 0, label); assert.ok(all.some(entry => entry.content.includes("吃了賠罪大餐")), label);
    assert.equal(calls.length, 1, label);
    const sent = await retrieveMemoriesForPrompt(g.me, "賠罪大餐", loadMemoryConfig());
    assert.ok(!sent.some(entry => entry.content.includes("等週末宰他")), label);
  }
});

test("後續結案：糾正條數滿了也換得到；她自己寫的原樣留著", async () => {
  const g = group(); dinner(g);
  for (const [i, text] of ["等週末去看燈展", "打算週末去買聖誕樹", "約好週末去爬山"].entries()) await put(g.me, `${g.me}_${i}`, text, hope);
  await put(g.me, `${g.me}_manual_1`, PLAN, { ...hope, metadata: { ...hope.metadata, origin: "user_manual" } });
  setModel(p => kind(p) !== "sum" ? "[]" : JSON.stringify(["去看了燈展", "買了聖誕樹", "去爬了山"].map((text, i) => ({ content: `我 12/26 ${text}`, importance: 3, category: "experience", date: "2026-12-26", correct: [...p.matchAll(/^\[(M\d+)\].*$/gm)].find(hit => hit[0].includes(["燈展", "聖誕樹", "爬山"][i]))![1] }))));
  await runSummarizationPipeline(g.me, "林曳");
  const all = await loadMemoryEntriesByType(g.me, "long_term");
  assert.equal(all.filter(entry => /等週末去看燈展|打算週末|約好週末/.test(entry.content) && !entry.metadata?.closedBy).length, 0, all.map(entry => entry.content).join("\n"));
  const mine = all.find(entry => entry.id.includes("_manual_"))!; assert.equal(mine.content, PLAN); assert.equal(mine.metadata?.closedBy, undefined);
});

test("後續結案：到期的舊期待擠不進最相關那幾條也會列出來給模型看", async () => {
  const g = group(); dinner(g); await put(g.me, `${g.me}_old`, "約好 12/25 去還書", hope);
  for (let i = 0; i < 16; i += 1) await put(g.me, `${g.me}_f${i}`, `牛排甜點賞臉開動第${i}次的心得`, { importance: 0.9, createdAt: ago(1) });
  setModel(() => "[]"); await runSummarizationPipeline(g.me, "林曳");
  assert.match(calls[0], /^\[M\d+\].*約好 12\/25 去還書/m);
});

test("結案只認真的做完：還沒做、約改期、訂位、聊到、別的日子、別人的事都不動；別件約定、過敏、不要提的留著", () => {
  const names = ["小滿", "阿澈", "林曳"], end = (old: string, text: string, marked = true, day = "2026-12-26") => closing(old, "2026-12-24", { text, day, names, marked });
  for (const text of ["大家又說好週末吃賠罪大餐", "阿澈訂了賠罪大餐的位子", "賠罪大餐改到下週了", "賠罪大餐還沒吃到", "大家聊了賠罪大餐的菜單"]) assert.equal(end(PLAN, text, false), null, text);
  assert.equal(end("約好 1/3 跟小滿去看燈展", "12/26 跟小滿去看了燈展"), null);
  assert.equal(end("約好跟小滿去看燈展", "我陪媽媽去看了燈展", false), null);
  assert.equal(end("約好每週跟小滿去爬山", "12/26 跟小滿去爬了山"), null);
  assert.equal(end("等週末跟小滿去看燈展，約好 1/3 去還書，小滿對花生過敏，小滿說不要提前公司", "12/26 跟小滿去看了燈展")!.text, "12/26 跟小滿去看了燈展。約好 1/3 去還書，小滿對花生過敏，小滿說不要提前公司");
});

const topic = (id: string, extra = {}) => ({ id, title: "賠罪大餐", summary: "12/26 阿澈請大家吃了賠罪大餐，小滿吃得很飽，說原諒他了。", tags: ["大餐"], from: ago(0), to: ago(0), count: 100, createdAt: ago(0), ...extra });
test("群聊話題：整理那一刻正在忙的成員，下一輪補給他，舊的期待一起結案；收過的不重複", async () => {
  const g = group(), box = topic("t1"); await put(g.me, `${g.me}_old`, PLAN, hope);
  kvSet(GROUP_TOPICS_KEY, JSON.stringify({ [g.gid]: { boxes: [box] } }));
  const room = { id: g.gid, name: "飯團" }, members = [g.me, g.other];
  markMemoryBusy(g.me); await shareTopicsToMembers(room, members, [box]); unmarkMemoryBusy(g.me);
  const got = async (id: string) => (await loadMemoryEntriesByType(id, "long_term")).filter(entry => entry.metadata?.topicId === "t1").length;
  assert.deepEqual([await got(g.me), await got(g.other)], [0, 1]);
  const missed = missedTopics(g.gid, members); assert.equal(missed.length, 1);
  await shareTopicsToMembers(room, members, [], missed);
  assert.deepEqual([await got(g.me), await got(g.other)], [1, 1]);
  assert.equal(waitingFor(await loadMemoryEntriesByType(g.me, "long_term")).length, 0);
  assert.equal(missedTopics(g.gid, members).length, 0); assert.equal(loadGroupTopics(g.gid).boxes[0].sharedTo?.length, 2);
  kvSet(GROUP_TOPICS_KEY, JSON.stringify({ [g.gid]: { boxes: [topic("t2", { to: ago(20) })] } })); assert.equal(missedTopics(g.gid, members).length, 0);
});

test("群聊線下：一輪寫好也看要不要整理每位成員的記憶", () => {
  const text = readFileSync("lib/group-chat-engine.ts", "utf8"), from = text.indexOf("export async function generateGroupOfflineChatCompletion");
  assert.match(text.slice(from), /scheduleGroupMemorySummarization\(session\.participantIds/);
});

test("長期整理的要求：後續結案、平常小事合成一條，原本的規則都在", () => {
  const text = buildSummaryAppendix("json", "");
  for (const want of [/後續結案/, /不算在 2 條裡/, /早安、晚安、要語音、一頓普通的飯，禁止單獨寫一條/, /同一天、彼此相關的小事合成一條/, /約定、過敏、身體狀況、不要提的事/, /有填 correct 的那條/]) assert.match(text, want);
});

const items = async (id: string, block: "user_now" | "promises" | "self_view") => (await loadCognitionState(id))[block].map(item => item.text);
test("常駐認知：帶今天日期、角色設定和使用者資料；過了、兌現、取消的移出；她寫的不動", async () => {
  const g = group(), since = ago(5);
  const promises: CognitionItem[] = [{ text: "12/24 一起去看燈展", since }, { text: "1/3 一起去還書", since }, { text: "等週末吃賠罪大餐", since }, { text: "一起去爬山", since }, { text: "每年 12/24 一起吃蛋糕", since }, { text: "12/23 一起打掃", since, manual: true }];
  await saveCognitionBlock(g.me, "promises", promises);
  const batch = [await put(g.me, `${g.me}_a`, "12/26 阿澈請大家吃了賠罪大餐", { createdAt: ago(0), metadata: { eventAt: ago(0) } }), await put(g.me, `${g.me}_b`, "小滿說爬山取消了", { createdAt: ago(0), metadata: { eventAt: ago(0) } })];
  const text = batch.map(entry => `- ${entry.content}`).join("\n");
  setModel(() => JSON.stringify({ promises: promises.filter(item => !item.manual).map(item => item.text) }));
  assert.equal((await rewriteCognition(g.me, "林曳", text, "", undefined, undefined, { batch, all: batch })).success, true);
  for (const want of [/今天是 2026-12-26（週六）/, /沉穩，不輕易承諾/, /個性慢熱/, /一兩次的撒嬌、測試、玩梗、角色扮演，禁止拿來推翻/, /別人之間的關係，也禁止寫進去/, /禁止寫「折騰」「挺」加形容詞、「這會兒」「一會兒」「覆盤」/]) assert.match(calls[0], want);
  assert.deepEqual(await items(g.me, "promises"), ["12/23 一起打掃", "1/3 一起去還書", "每年 12/24 一起吃蛋糕"]);
});

test("近況：最多 3 條，超過 3 天沒有後續的不送；又提到的、還沒到的日子、過敏留著；存著的不動", async () => {
  const g = group();
  await saveCognitionBlock(g.me, "user_now", [{ text: "小滿在學游泳", since: ago(9) }, { text: "小滿在趕報告", since: ago(9), last: "2026-12-25" }, { text: "小滿準備 1/5 考試", since: ago(9) }, { text: "小滿剛換手機", since: ago(1) }, { text: "小滿在找房子", since: ago(2) }, { text: "小滿對花生過敏", since: ago(30) }]);
  const entries = await loadMemoryEntries(g.me), sent = cognitionEntriesForPrompt(entries.filter(entry => entry.type === "cognition"), new Date("2026-12-26T14:00:00Z"))[0].content;
  assert.ok(!sent.includes("游泳") && sent.includes("趕報告") && sent.includes("過敏") && sent.includes("換手機"), sent);
  assert.equal((await items(g.me, "user_now")).length, 6);
});

test("認知消化：寫今天日期；日子過了、模型沒處理的盼著和便利貼收掉；還沒到、每年的、她寫的不動", () => {
  const mem = (id: string, content: string, metadata = {}) => ({ id, characterId: "c", sourceApp: "chat", type: "long_term", content, importance: 0.5, createdAt: ago(5), updatedAt: ago(5), metadata }) as never;
  const hopes = [mem("h1", "等 12/24 一起看燈展"), mem("h2", "等 1/3 一起還書"), mem("h3", "每年 12/24 一起吃蛋糕"), mem("h4", "等 12/24 一起打掃", { origin: "user_manual" })], pins = [mem("p1", "12/23 要交報告"), mem("p2", "1/5 要考試")];
  const material = { episodes: [], unresolved: [], hopes, pins };
  assert.match(buildDigestPrompt("林曳", material, { today: "2026-12-26" }), /今天是 2026-12-26（週六）/);
  const output = { unresolved: [], hopes: [{ id: "H1", action: "keep", note: "" }], pins: [], worry: [], aspire: [], distill: [], causes: [], insight: "" } as never;
  const plan = planDigest("c", material, output, "r", Date.parse("2026-12-26T14:00:00Z"), { today: "2026-12-26", dayOf: () => "2026-12-21" });
  assert.deepEqual(plan.updates.map(entry => [entry.id, entry.metadata?.hopeState ?? Boolean(entry.metadata?.pinDone)]), [["h1", "fulfilled"], ["p1", true]]);
  assert.equal(daysPassed("12/24 之後不要再提前公司", "2026-12-20", "2026-12-26"), false);
});

test("有別人在的場合：常駐記憶拿掉私下親密的那句，過敏、不要提的、其他照帶；私聊不受影響", async () => {
  assert.equal(withoutIntimate("【關係現況】在一起三個月；喜歡在她脖子留吻痕；會互相等門"), "【關係現況】在一起三個月；會互相等門");
  assert.equal(withoutIntimate("【喜好與雷點】喜歡被愛撫"), "");
  for (const text of ["她有乳糖不耐", "她對乳膠過敏", "她說不要提她內衣的尺寸", "她躺在床上看書"]) assert.equal(withoutIntimate(text), text);
  const g = group(); await saveCognitionBlock(g.me, "relationship", [{ text: "昨晚和小滿親熱", since: ago(1) }, { text: "和小滿在一起", since: ago(1) }]);
  const core = await retrieveCoreMemoriesForPrompt(g.me, loadMemoryConfig()), text = (list: typeof core) => list.map(entry => entry.content).join("\n");
  assert.match(text(core), /親熱/); assert.doesNotMatch(text(forSharedScene(core)), /親熱/); assert.match(text(forSharedScene(core)), /在一起/);
  for (const [file, times] of [["lib/group-chat-engine.ts", 2], ["lib/interview-magazine-engine.ts", 2]] as const) assert.equal(readFileSync(file, "utf8").split(".then(forSharedScene)").length - 1, times, file);
  assert.equal(loadCharacters().length, 2);
});

test("記憶寫法：言情套話和居高臨下的說法禁止，真的失火照實記", async () => {
  const { MEMORY_WRITING_RULES } = await import("../../lib/plain-talk");
  for (const word of ["點火", "惹火", "撩起火", "玩火", "滅火", "膽子大了", "膽子肥了", "膽子不小", "膽子見長", "還敢……", "看你還有沒有那個膽子"]) assert.match(MEMORY_WRITING_RULES, new RegExp(`禁止寫[^\\n]*「${word}」`), word);
  assert.match(MEMORY_WRITING_RULES, /真的失火、滅火照實記/);
});
