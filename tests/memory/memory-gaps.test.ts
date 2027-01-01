// 17 點再查一次補上的：別的 App 誰說的、當場記住的、群聊話題、最近的變化的日期、沒有向量的去重、籠統的「過敏好了」。只有模型是假的
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryConfig } from "../../lib/memory-storage";
import { integrateBox } from "../../lib/memory-box-runner";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { runDigest } from "../../lib/memory-digest";
import { checkFacts, loadUnproven } from "../../lib/memory-proof";
import { cognitionEntriesForPrompt, loadCognitionState, loadProfile, saveCognitionBlock, saveProfile } from "../../lib/memory-cognition";
import { zonedDateKey } from "../../lib/memory-time-anchor";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { recordXiaohongshuReplyEvent } from "../../lib/xiaohongshu-memory";
import { loadApiConfigs, saveApiConfigs, saveUserIdentities, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
function named() {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女", bio: "" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar();
}
const say = (sid: string, lines: Array<["她" | "他", string]>) => lines.map(([who, content], i) => (pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() } as never) as unknown as { id: string }).id);
const PAD: Array<["她" | "他", string]> = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
const cog = async (id: string, output: object) => {
  setModel(p => kind(p) === "cog" ? JSON.stringify(output) : kind(p) === "core" ? "小滿和阿澈在一起" : "[]");
  const result = await runCoreMemoryPipeline(id, "阿澈", { force: true });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(calls.map(kind), ["core", "cog"], "還是原本那兩次");
};
const sent = async (id: string) => cognitionEntriesForPrompt(await loadMemoryEntriesByType(id, "cognition")).map(entry => entry.content).join("\n");

test("6、14 別的 App 的紀錄：整段寫的分不出誰說的，不算她親口說的", () => {
  const check = (sourceApp: string, content: string, _claim: string, quote: string, detail?: string) => checkFacts([{ howKnown: "user", proof: [{ code: "T1", quote }] } as never],
    [{ id: "e", sourceApp, ...(detail ? { sourceDetail: detail } : {}), content, timestamp: ago(0) }] as never, "小滿")[0].proof.some(ref => ref.hers);
  const like = "小滿最喜歡抹茶拿鐵";
  for (const [app, content, detail] of [["interview_magazine", "[訪談 1/1] 主持人問起飲料，阿澈說：「我最喜歡抹茶拿鐵」。"], ["chat", "[事件 1/1] 兩人到了咖啡店。阿澈坦言，最喜歡抹茶拿鐵。", "chat_offline"], ["checkphone", "[查手機] 阿澈：我最喜歡抹茶拿鐵"]] as string[][])
    assert.equal(check(app, content, like, "最喜歡抹茶拿鐵", detail), false, content);
  for (const [content, claim, quote] of [
    ["[事件 1/1] 小滿和阿澈到了咖啡店，小滿說她最喜歡抹茶拿鐵。", like, "最喜歡抹茶拿鐵"], ["[事件 1/1] 阿澈陪小滿去看海，傍晚才回家。", "小滿傍晚才回家", "傍晚才回家"],
    ["[事件 1/1] 小滿說想去看海，阿澈答應了，週六出發。", "小滿週六出發去看海", "週六出發"], ["[事件 1/1] 阿澈和小滿一起去看海，撿了貝殼。", "小滿去看海撿了貝殼", "撿了貝殼"],
  ]) assert.equal(check("chat", content, claim, quote, "chat_offline"), false, content);
  // 整段寫的看不出誰說的：照存，但不標成她親口說的
  assert.equal(checkFacts([{ howKnown: "user", proof: [{ code: "T1", quote: "傍晚才回家" }] } as never], [{ id: "e", sourceApp: "chat", sourceDetail: "chat_offline", content: "[事件 1/1] 阿澈陪小滿去看海，傍晚才回家。", timestamp: ago(0) }] as never, "小滿")[0].reason, "");
});

test("14 小紅書：角色自己寫的不算她的話", () => {
  const { id } = named();
  recordXiaohongshuReplyEvent({ characterId: id, characterName: "阿澈", note: { id: "n1", title: "咖啡", body: "", source: "character" } as never, comment: { id: "c2", noteId: "n1", text: "我最喜歡抹茶拿鐵", createdAt: ago(0) } as never, targetComment: { authorType: "npc", authorName: "路人", text: "推薦什麼" } as never });
  const entry = loadNativeTimeline(id).find(item => item.sourceApp === "xiaohongshu")!;
  assert.deepEqual(entry.herWords, []);
});



test("11 最近的變化：送出時寫明哪一天；她改過的、沒記日期的，一次性的事也會過期；存著的不動", async () => {
  const text = "換了新手機後第一時間加我", dated = named();
  await saveProfile(dated.id, { changes: text }, { dates: { changes: ago(3).slice(0, 10) } });
  assert.match(await sent(dated.id), /第一時間加我（\d+\/\d+ 的事，\d 天前）/);
  await saveProfile(dated.id, { changes: "換了新手機後第一時間就加我" }, { by: "changes" });
  assert.match(await sent(dated.id), /就加我（\d+\/\d+ 的事/, "她只改了幾個字：日期還在");
  const old = named(); await saveProfile(old.id, { changes: text }); await saveProfile(old.id, { changes: `${text}，很積極` }, { by: "changes" });
  assert.match(await sent(old.id), /哪一天的事不確定，禁止說成剛發生/);
  const rows = await loadMemoryEntriesByType(old.id, "cognition");
  assert.equal(cognitionEntriesForPrompt(rows, new Date(Date.now() + 9 * DAY)).length, 0);
  assert.equal((await loadProfile(old.id)).profile.changes, `${text}，很積極`);
});

test("11 沒記日期的近況：來源還在就補上日期；超過 3 天沒有後續的不再當近況，近幾天的留著", async () => {
  const { id } = named();
  await put(id, "m1", "小滿在學游泳", { createdAt: ago(1), metadata: { eventAt: ago(2) } });
  await saveCognitionBlock(id, "user_now", [{ text: "小滿換了新手機", since: ago(30) }, { text: "小滿在台南出差", since: ago(2) }, { text: "小滿在學游泳", since: ago(1), from: ["m1"] }]);
  const before = await sent(id);
  assert.ok(!before.includes("新手機") && before.includes("出差"), before);
  await cog(id, { user_now: ["小滿換了新手機", "小滿在台南出差", "小滿在學游泳"] });
  const now = (await loadCognitionState(id)).user_now;
  assert.deepEqual(now.map(item => item.text), ["小滿在台南出差", "小滿在學游泳"]);
  assert.equal(now[1].at, zonedDateKey(ago(2), "Asia/Taipei")); assert.equal(now[0].at, undefined);
});

test("17 沒有向量：同一批寫兩次的也只留一條", async () => {
  const { id, sid } = named(); say(sid, [["她", "我把陽台的花盆都換土了"], ...PAD]);
  const item = (content: string) => ({ content, importance: 3, about_user: true, proof: [["T1", "我把陽台的花盆都換土了"]] });
  setModel(() => JSON.stringify([item("小滿把陽台的花盆都換土了"), item("小滿把陽台的花盆都換土了喔")]));
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.equal((await loadMemoryEntriesByType(id, "long_term")).length, 1);
});


test("g 收回之後再跑消化：收回的那句不會換個樣子回來", async () => {
  const { id } = named();
  await put(id, "m1", "小滿說她週六要去南港", { metadata: { correctedFrom: "小滿週五要去北港", room: "recent" } });
  setModel(() => JSON.stringify({ distill: [{ text: "小滿週五要去北港", block: "user_now", from: ["E1"] }] }));
  await runDigest(id, "阿澈", { force: true });
  assert.ok(!(await loadCognitionState(id)).user_now.some(item => item.text.includes("北港")));
});


test("17 舊的那條沒有向量、新的有：照樣用文字去重；事件盒重寫後拿不到新向量，不留舊的", async () => {
  const { id, sid } = named(), b = loadBindingConfig(), config = loadMemoryConfig(), real = globalThis.fetch;
  saveApiConfigs([...loadApiConfigs(), { id: "emb", name: "e", baseUrl: "http://emb.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" } as never]);
  saveBindingConfig({ ...b, embeddingApiConfigId: "emb" } as never); saveMemoryConfig({ ...config, vectorRecallEnabled: true });
  let broken = false;
  globalThis.fetch = (async (url: string, init: { body: string }) => !String(url).includes("emb.test") ? real(url, init as never) : broken ? new Response("err", { status: 500 })
    : new Response(JSON.stringify({ data: [JSON.parse(init.body).input].flat().map((_: string, index: number) => ({ index, embedding: [1, 0, 0] })) }), { status: 200 })) as never;
  try {
    const hour = new Date(Date.now() - 3600_000).toISOString();
    await put(id, "m1", "小滿下班後跟同事去吃了火鍋然後搭捷運回家", { createdAt: hour, metadata: { eventAt: hour } });
    say(sid, [["她", "我下班後跟同事去吃了火鍋 然後搭捷運回家了"], ...PAD]);
    setModel(() => JSON.stringify([{ content: "小滿下班後跟同事去吃火鍋，然後搭捷運回家", importance: 3, about_user: true, proof: [["T1", "下班後跟同事去吃了火鍋"]] }]));
    await runSummarizationPipeline(id, "阿澈");
    assert.equal((await loadMemoryEntriesByType(id, "long_term")).length, 1);
    broken = true;
    await put(id, "m2", "小滿到家後洗了澡");
    await put(id, "box", "小滿吃了火鍋", { embedding: [1, 0, 0], metadata: { origin: "box", memberIds: ["m1", "m2"], integratedCount: 0 } });
    setModel(() => "小滿下班後跟同事去吃火鍋，搭捷運回家後洗了澡。");
    const result = await integrateBox(id, "阿澈", "box");
    assert.equal(result.success, true, result.error);
    assert.equal((await loadMemoryEntriesByType(id, "long_term")).find(entry => entry.id === "box")!.embedding, undefined);
  } finally { globalThis.fetch = real; saveBindingConfig(b); saveMemoryConfig(config); }
});
