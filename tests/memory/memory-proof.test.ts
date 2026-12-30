// 整理記憶核對出處＋寫清楚誰是誰（假模型，看實際送出的提示詞和真的存進去的）
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { getLastSummarizedTimestamp, loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { loadCognitionState, loadProfile, rewriteCognition, saveCognitionBlock, saveProfile } from "../../lib/memory-cognition";
import { integrateBox } from "../../lib/memory-box-runner";
import { loadUnproven, checkProof } from "../../lib/memory-proof";
import { keepUnproven } from "../../lib/memory-proof-runner";
import { memoryPeopleSection } from "../../lib/memory-people";
import { MEMORY_USE_NOTE, GROUP_MEMORY_USE_NOTE } from "../../lib/memory-injector";
import { loadUserIdentities, saveUserIdentities, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";

type Line = ["她" | "他", string];
function talk(sid: string, lines: Line[]) {
  const ids: string[] = [];
  lines.forEach(([who, content], i) => { ids.push((pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() } as never) as unknown as { id: string }).id); });
  return ids;
}
function named(name = "小滿", over = {}) {
  saveUserIdentities([{ id: "u1", name, gender: "女", bio: "" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar({}, over);
}
const run = async (id: string, items: unknown[]) => { setModel(p => kind(p) === "sum" ? JSON.stringify(items.map(item => ({ importance: 3, ...(item as object) }))) : "[]"); return runSummarizationPipeline(id, "阿澈"); };
const saved = async (id: string) => (await loadMemoryEntriesByType(id, "long_term")).map(e => e.content);
const TALK: Line[] = [["他", "我在翻星雲圖冊，要不要唸兩段給你當助眠背景音"], ["她", "今天加班到九點"], ["他", "是不是又沒吃飯"], ["她", "晚餐吃了拉麵"], ["他", "週五下班我去接你"], ["她", "好"]];

test("他提議、他猜測她沒回：不存成她的事，留在清單，不重跑；她說過的照存", async () => {
  const { id, sid } = named(); const ids = talk(sid, TALK);
  const r = await run(id, [
    { content: "小滿喜歡聽我唸星雲圖冊當助眠背景音", about_user: true, proof: [["T1", "唸兩段給你當助眠背景音"]], without_user: "我想唸星雲圖冊當助眠背景音，問了還沒等到回答" },
    { content: "小滿又沒吃飯", about_user: true, proof: [["T3", "又沒吃飯"]], without_user: "" },
    { content: "小滿加班到九點，晚餐吃了拉麵", about_user: true, proof: [["T2", "加班到九點"], ["T4", "晚餐吃了拉麵"]], without_user: "" },
  ]);
  assert.equal(r.success, true);
  assert.deepEqual((await saved(id)).sort(), ["我想唸星雲圖冊當助眠背景音，問了還沒等到回答", "小滿加班到九點，晚餐吃了拉麵"].sort());
  assert.deepEqual(loadUnproven(id).map(item => [item.entry.content, item.reason]), [["小滿喜歡聽我唸星雲圖冊當助眠背景音", "那句不是你說的"], ["小滿又沒吃飯", "那句不是你說的"]]);
  assert.equal(calls.filter(p => kind(p) === "sum").length, 1); assert.ok(getLastSummarizedTimestamp(id));
  const kept = (await loadMemoryEntriesByType(id, "long_term")).find(e => e.content.includes("拉麵"))!;
  assert.deepEqual(kept.metadata?.proof, [{ id: ids[1], quote: "加班到九點" }, { id: ids[3], quote: "晚餐吃了拉麵" }]);
  assert.ok((kept.metadata?.sourceMessageIds as string[]).includes(ids[1]), "收回那則時跟得到");
});

test("只回了「好」：連同他那句一起附才算答應；單附「好」、或附的不是那件事都不算", async () => {
  const cases: Array<[unknown, boolean]> = [[[["T5", "週五下班我去接你"], ["T6", "好"]], true], [[["T6", "好"]], false], [[["T3", "是不是又沒吃飯"], ["T6", "好"]], false]];
  for (const [proof, ok] of cases) {
    const { id, sid } = named(); talk(sid, TALK);
    await run(id, [{ content: "小滿答應週五下班讓我去接", about_user: true, proof, without_user: "" }]);
    assert.equal((await saved(id)).length, ok ? 1 : 0, JSON.stringify(proof));
    assert.equal(loadUnproven(id).length, ok ? 0 : 1);
  }
});

test("亂填代號、捏造原話、寫到她卻沒附、說沒寫到她其實有寫：都不存", async () => {
  const { id, sid } = named(); talk(sid, TALK);
  await run(id, [
    { content: "小滿換了新手機", about_user: true, proof: [["T99", "換了新手機"]] },
    { content: "小滿搬去了北港", about_user: true, proof: [["T2", "我搬去北港了"]] },
    { content: "小滿今天很難過", about_user: true },
    { content: "我們約好下個月去看海", about_user: false },
    { content: "我翻了星雲圖冊", about_user: false },
  ]);
  assert.deepEqual(await saved(id), ["我翻了星雲圖冊"]);
  assert.deepEqual(loadUnproven(id).map(item => item.reason), ["附的代號不存在", "附的那句話在聊天裡找不到", "沒有附上你說的話", "沒有附上你說的話"]);
});

test("說沒寫到她、其實寫到了也要查；原話是真的但跟這件事無關，不算證明", async () => {
  const lines: Line[] = [["他", "聖誕節有沒有出去玩"], ["她", "我先去忙"], ["他", "好，忙完再說"], ["她", "晚餐吃了拉麵"]];
  const { id, sid } = named(); talk(sid, lines);
  await run(id, [
    { content: "小滿聖誕節跟朋友出去玩瘋了", about_user: false },
    { content: "小滿跟同事去唱歌唱到很晚", about_user: true, proof: [["T2", "我先去忙"]] },
    { content: "小滿聖誕節有出去玩", about_user: true, proof: [["T1", "聖誕節有沒有出去玩"], ["T2", "我先去忙"]] },
    { content: "小滿晚餐吃了拉麵", about_user: false },
    { content: "我把書桌整理乾淨了", about_user: false },
  ]);
  assert.deepEqual((await saved(id)).sort(), ["小滿晚餐吃了拉麵", "我把書桌整理乾淨了"].sort());
  assert.deepEqual(loadUnproven(id).map(item => item.reason), ["沒有附上你說的話，聊天裡也找不到", "附的那句話跟這件事無關", "附的那句話跟這件事無關"]);
  assert.equal(calls.filter(p => kind(p) === "sum").length, 1);
});

test("模型完全沒回出處欄位：不重跑，程式自己在聊天裡找；找不到的進清單", async () => {
  const { id, sid } = named(); talk(sid, TALK);
  const r = await run(id, [{ content: "小滿晚餐吃了拉麵" }, { content: "小滿喜歡聽我唸星雲圖冊" }, { content: "小滿答應週五下班我去接" }, { content: "我翻了一晚的圖冊" }]);
  assert.equal(r.success, true); assert.equal(calls.filter(p => kind(p) === "sum").length, 1);
  assert.deepEqual((await saved(id)).sort(), ["小滿晚餐吃了拉麵", "小滿答應週五下班我去接", "我翻了一晚的圖冊"].sort());
});

test("繁簡、標點、空白不同也對得上；後來改口附改口那句", async () => {
  const { id, sid } = named(); talk(sid, [["他", "想吃什麼"], ["她", "想吃火鍋"], ["他", "好啊"], ["她", "算了，還是改成吃壽司，不要火鍋了"]]);
  await run(id, [{ content: "小滿改成想吃壽司，不要火鍋", about_user: true, proof: [["T4", "还是改成 吃寿司"]] }]);
  assert.equal((await saved(id)).length, 1);
});

test("群聊：別的成員說的不能當成她說的", async () => {
  const { id } = named();
  saveChatSessions([...loadChatSessions(), { id: "g1", contactId: "group:g1", isGroup: true, groupName: "艦隊群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  ["我下週要出國", "這麼突然", "我先去煮麵", "慢走"].forEach((content, i) => pushChatMessage({ sessionId: "g1", role: i % 2 === 0 && i > 0 ? "user" : "assistant", senderName: "林澄", senderCharacterId: "x", content, createdAt: new Date(Date.now() - (50 - i) * 60_000).toISOString() } as never));
  await run(id, [{ content: "小滿下週要出國", about_user: true, proof: [["T1", "下週要出國"]] }, { content: "小滿去煮麵了", about_user: true, proof: [["T3", "我先去煮麵"]] }]);
  assert.deepEqual(await saved(id), ["小滿去煮麵了"]);
  assert.equal(loadUnproven(id)[0].reason, "那句不是你說的");
});

test("劇情和線下的紀錄：片段在那則裡就算；一起寫的故事照舊標明", () => {
  const event = (id: string, content: string, over: object) => ({ id, content, timestamp: "", ...over }) as never;
  const events = [event("a", "[事件] 小滿把外套披在阿澈肩上", { sourceApp: "chat", sourceDetail: "chat_offline" }), event("b", "[劇情（故事情節，不是真的發生）] 兩人在雪夜求婚", { sourceApp: "story", sourceDetail: "story" })];
  const item = (content: string, proof: Array<{ code: string; quote: string }> = []) => ({ content, importance: 0.5, tags: [], aboutUser: true, proof });
  assert.deepEqual(checkProof([item("小滿把外套披在我肩上", [{ code: "T1", quote: "把外套披在阿澈肩上" }]), item("我們一起寫了雪夜求婚的故事")], events, { user: "小滿", she: "她" }).map(r => r.ok), [true, true]);
});

test("加回去：變成她親手寫的，之後照留；清單拿掉", async () => {
  const { id, sid } = named(); talk(sid, TALK);
  await run(id, [{ content: "小滿喜歡聽我唸星雲圖冊", about_user: true }]);
  assert.equal(await keepUnproven(id, loadUnproven(id)[0].id), true);
  const [entry] = await loadMemoryEntriesByType(id, "long_term");
  assert.equal(entry.content, "小滿喜歡聽我唸星雲圖冊"); assert.equal(entry.metadata?.origin, "user_manual"); assert.equal(loadUnproven(id).length, 0);
});

test("五條寫記憶的路都寫明「我」是誰、她叫什麼；改過提示詞的也有；沒設名字寫使用者；聊天看得懂記憶裡的「我」", async () => {
  for (const [name, custom] of [["小滿", ""], ["小滿", "你是{{char}}，只記約定。只回 JSON 陣列，附 content 和 importance。"], ["", ""]] as const) {
    const who = name || "使用者";
    const { id, sid } = named(name, { summarizationPrompt: custom }); talk(sid, TALK);
    await run(id, []);
    const sum = calls.find(p => kind(p) === "sum")!;
    assert.ok(sum.includes(memoryPeopleSection("阿澈", who, "first")) && sum.includes("【核對出處】"));
    assert.match(sum, /\[T1\][^\n]*阿澈: 我在翻星雲圖冊/); assert.match(sum, new RegExp(`\\[T2\\][^\\n]*${name || "."}`));
  }
  const { id } = named();
  await put(id, `${id}_1`, "我幫小滿戴上戒指"); await put(id, `${id}_2`, "小滿送我一條圍巾", { metadata: {} });
  setModel(p => kind(p) === "core" ? "阿澈幫小滿戴上戒指。" : kind(p) === "cog" ? "{}" : "[]");
  await runCoreMemoryPipeline(id, "阿澈", { force: true });
  const core = calls.find(p => kind(p) === "core")!, cog = calls.find(p => kind(p) === "cog")!;
  assert.ok(core.includes(memoryPeopleSection("阿澈", "小滿", "core")) && core.includes("禁止新增關於使用者的事實"));
  assert.ok(cog.includes(memoryPeopleSection("阿澈", "小滿", "cognition")) && cog.includes("- [N1] ") && cog.includes("- [N2] "));
  await put(id, `${id}_box`, "", { metadata: { origin: "box", members: [`${id}_1`, `${id}_2`], memberIds: [`${id}_1`, `${id}_2`], boxTitle: "戒指" } });
  setModel(() => "經過"); await integrateBox(id, "阿澈", `${id}_box`);
  if (calls.length) assert.ok(calls[0].includes(memoryPeopleSection("阿澈", "小滿", "first")));
  for (const text of [memoryPeopleSection("阿澈", "小滿", "first"), memoryPeopleSection("阿澈", "小滿", "core")]) assert.match(text, /誰對誰做[\s\S]*禁止把兩個人對調[\s\S]*禁止自己猜或照習俗補[\s\S]*禁止用「對方」指第三個人/);
  assert.match(MEMORY_USE_NOTE, /裡面的「我」就是你自己/); assert.match(GROUP_MEMORY_USE_NOTE, /「我」是那位成員自己/);
});

test("常駐認知和側寫：關於她的新句子指不出來源就不收，舊的留著；他自己的也一樣", async () => {
  const { id } = named();
  await saveCognitionBlock(id, "user_likes", [{ text: "喜歡熱可可" }] as never); await saveProfile(id, { habits: "睡前看書" });
  const out = { user_likes: ["喜歡熱可可", "喜歡聽我唸星雲圖冊", { text: "不吃香菜", from: ["N1"] }, { text: "愛看海", from: ["N9"] }], self_view: ["我最近比較有耐心"], profile: { habits: "睡前會打電動", personality: { text: "挑食", from: ["N1"] } } };
  setModel(() => JSON.stringify(out)); await rewriteCognition(id, "阿澈", "- 小滿說她不吃香菜\n第二行\n- 我學會煮麵");
  const state = await loadCognitionState(id);
  assert.deepEqual(state.user_likes.map(item => item.text), ["喜歡熱可可", "不吃香菜"]);
  assert.deepEqual(state.self_view.map(item => item.text), [], "他自己的也要對得上來源");
  assert.deepEqual((await loadProfile(id)).profile, { habits: "睡前看書", personality: "挑食" });
  assert.match(calls[0], /- \[N1\] 小滿說她不吃香菜\n第二行\n- \[N2\] 我學會煮麵/);
  setModel(() => JSON.stringify({ user_likes: ["喜歡熱可可", "不吃香菜", "會煮麵給小滿吃的約定", "喜歡爬山"] })); await rewriteCognition(id, "阿澈", "- 小滿說喜歡去爬山");
  assert.ok((await loadCognitionState(id)).user_likes.some(item => item.text === "喜歡爬山"), "整份沒標來源時照字詞比對");
});
