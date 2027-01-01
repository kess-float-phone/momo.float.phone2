// 記憶待決定表核准後的修正：想起、分數、收回的短句、群聊私下找的那一段
import { newChar, put, setModel, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { changedMessages } from "../../lib/changed-messages";
import { loadReviseRecords, scrubRetracted } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { buildEventRecallQuery, buildRecallQuery, entityHits, parseDateRanges, splitSegments } from "../../lib/memory-recall-query";
import { eventAtForDateKey, memoryEventDateKey, resolveItemDate } from "../../lib/memory-event-time";
import { memoryDateKey, memoryShortDateRange } from "../../lib/memory-date-edit";
import { clipTail } from "../../lib/clip-text";
import { currentUserBurst, extractEntitySignals } from "../../lib/memory-entity-recall";
import { formatLongTermMemories, memoryDateLabel } from "../../lib/memory-injector";
import { parseRerankResponse, takeWithinBudget } from "../../lib/memory-rerank";
import { keywordSearch } from "../../lib/memory-embedding";
import { parseSummaryItems, pickRelatedForSummary, rankLongTermMemories } from "../../lib/memory-scoring";
import { planConsolidation } from "../../lib/memory-consolidation";
import { parseRescore } from "../../lib/memory-rescore";
import { loadRecallStats, recordRecall } from "../../lib/memory-dynamics";
import { addLinks, linkKey, loadLinks } from "../../lib/memory-links";
import { recordMemoryUsage } from "../../lib/memory-usage-log";
import { LIFELIKE } from "../../lib/memory-lifelike";
import { traceOf } from "../../lib/memory-recall-trace";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("寫了沒有的日期");

const NOW = +new Date(2026, 11, 28, 12), DAY = 86_400_000;
const iso = (at: number) => new Date(at).toISOString();
/** 幾則不相干的話：湊滿整理要的則數 */
const chatter = (sid: string, start: number) => { for (let i = 0; i < 4; i++) pushChatMessage({ sessionId: sid, role: "user", content: `今天第${i}件小事`, createdAt: iso(Date.now() + start * 1000 + i * 1000) } as never); };
const ranges = (text: string) => parseDateRanges(text, NOW);
const covers = (text: string, at: Date) => ranges(text).some(range => range.start <= +at && range.end > +at);
const entry = (id: string, content = id, over: object = {}) => ({ id, characterId: "c", type: "long_term", content, importance: 0.5, createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY), ...over }) as never;

test("日期：沒有的那天不改查整個月；小數、負數不套；千分位、全形、國字讀對；別的年份不當今年", () => {
  for (const text of ["2025年2月29日", "2月30日", "1.5天前", "1.5年前", "-2天前", "2030年12月5日"]) assert.deepEqual(ranges(text), [], text);
  assert.ok(covers("1,234天前", new Date(2026, 11, 28 - 1234, 12)));
  assert.deepEqual(ranges("１２／２５"), ranges("12/25"));
  assert.deepEqual(ranges("2024年三月四日"), ranges("2024年3月4日"));
  assert.ok(covers("1980年12月5日", new Date(1980, 11, 5)) && !covers("1980年12月5日", new Date(2026, 11, 5)));
  // 原本就對的不變
  assert.ok(covers("3-5天前", new Date(2026, 11, 23, 12)));
  assert.ok(covers("2024年3月", new Date(2024, 2, 20)) && covers("三月四日", new Date(2026, 2, 4)) && covers("2月29日", new Date(2024, 1, 29)));
});

test("換夏令時間那天的中午是 12 點；平常的日子不變", () => {
  const at = resolveItemDate("2026-03-08", "2026-03-09T12:00:00Z", "2026-03-09T13:00:00Z", "America/New_York")!.eventAt;
  assert.equal(at, "2026-03-08T16:00:00.000Z");
  assert.equal(eventAtForDateKey("2026-12-05"), iso(+new Date(2026, 11, 5, 12)));
});

test("寫了沒有的日期：每個地方都用建立那天", () => {
  const bad = entry("a", "a", { createdAt: "2026-12-27T12:00:00+08:00", metadata: { timeSpan: "2025-02-29 ~ 2025-02-29" } });
  const zone = "Asia/Taipei";
  assert.equal(memoryEventDateKey(bad, zone), "2026-12-27"); assert.equal(memoryDateKey(bad, zone), "2026-12-27");
  assert.equal(memoryShortDateRange(bad), "12/27"); assert.match(memoryDateLabel(bad, Date.parse("2026-12-28T12:00:00+08:00"), zone), /昨天（12\/27）/);
});

test("查詢文字：表情不切半；一般的 metadata: 照查；圖片資料照樣不查；她用方括號寫的字留著", () => {
  assert.equal(splitSegments("字".repeat(199) + "😀")[0], "字".repeat(199));
  assert.deepEqual([clipTail("😀" + "字".repeat(3), 4), clipTail("ab", 4)], ["字字字", "ab"]);
  assert.match(buildRecallQuery([{ role: "user", content: "metadata:蘭花教室" }])!.routes[0].text, /蘭花教室/);
  assert.equal(splitSegments("看 data:image/png;base64,AAAA 這張")[0], "看  這張");
  assert.equal(buildEventRecallQuery(["[私聊 12/01 10:00] 今天\n[給小滿的信]\n[群聊 12/02 11:00] 早"])!.userText, "今天\n[給小滿的信]\n早");
});

test("英文名字要整個字才算；中間有空白、接著中文的照樣認得", () => {
  const tagged = (tag: string) => [entry("a", "a", { tags: [tag] })];
  const named = (text: string, tag: string) => extractEntitySignals(text, tagged(tag)).length > 0;
  assert.deepEqual([named("這是abcsyx", "csy"), entityHits("這是abcsyx", tagged("csy")).size], [false, 0]);
  for (const [text, tag] of [["昨天csy來了", "csy"], ["call csy now", "csy"], ["Mary Ann 來了", "Mary Ann"], ["聽 j-hope 的歌", "j-hope"], ["小澄來了", "小澄"], ["聽C++課", "c++"]]) assert.ok(named(text, tag), text);
  assert.equal(entityHits("昨天csy來了", tagged("csy")).get("a"), 1);
});

test("他回了貼圖就算回過，不再重算點名；工具紀錄夾在中間的不影響", () => {
  const asked = { role: "user", content: "小澄呢" };
  assert.equal(currentUserBurst([asked, { role: "assistant", mediaType: "sticker", content: "貼圖" }]), "");
  assert.equal(currentUserBurst([asked, { role: "assistant", mediaType: "tool_call", content: "{}" }]), "小澄呢");
  assert.equal(currentUserBurst([asked, { role: "assistant", content: "" }]), "小澄呢");
});

test("重排：空的編號、空白分數不算；同一條只占一格；要 0 條就給 0 條", () => {
  assert.equal(parseRerankResponse({ results: [{ index: null, score: 1 }, { index: 1, score: " " }] }, 2), null);
  assert.deepEqual([...parseRerankResponse({ results: [{ index: "1", score: "0.5" }] }, 2)!], [[1, 0.5]]);
  assert.equal(takeWithinBudget([{ id: "a", content: "雨" }, { id: "a", content: "雨" }], 2, 100, text => text.length).length, 1);
  assert.equal(keywordSearch(" ", [entry("a")], 0).length, 0);
});

test("忽然想起的事放不下：原本選好的留著；放得下照樣換", () => {
  const rank = (long: number) => rankLongTermMemories([entry("a", "早"), entry("b", "甲".repeat(long), { createdAt: iso(NOW - 9 * DAY), metadata: { room: "unresolved" } })],
    { limit: 1, tokenBudget: 10, estimateTokens: text => text.length, queryText: "", now: NOW, rng: () => 0, ruminationChance: 1 }).map(item => item.id);
  assert.deepEqual([rank(200), rank(3)], [["a"], ["b"]]);
});

test("寫在未來的想起時間不擠掉相關的；剛剛用過的照算", () => {
  const list = [entry("a", "觀星旅行"), entry("b", "下雨")];
  const first = (last: number) => pickRelatedForSummary(list, "觀星旅行", { now: NOW, limit: 1, recall: { b: { days: 1, last } } }).map(item => item.id);
  assert.deepEqual([first(NOW + DAY), first(NOW - 1000)], [["a"], ["b"]]);
});

test("同一種經歷在角色當地不同天：各寫一次；補寫舊信時便利貼只帶一次", async () => {
  const at = Date.parse("2026-12-31T16:00:00Z"), exp = { category: "experience" };
  const text = formatLongTermMemories([entry("a", "觀星", { ...exp, createdAt: iso(at - 1000) }), entry("b", "觀星", { ...exp, createdAt: iso(at + 1000) })], { timeZone: "Asia/Taipei", now: at + 2000 });
  assert.equal(text.match(/觀星/g)?.length, 2);
  const { id } = newChar({}, { vectorRecallEnabled: false }), asOf = Date.now() - 2 * DAY;
  await put(id, "pin", "星空便利貼", { metadata: { pinnedUntil: iso(asOf + DAY) } });
  const config = loadMemoryConfig();
  const all = [...await retrieveCoreMemoriesForPrompt(id, config, asOf), ...await retrieveMemoriesForPrompt(id, "", config, { asOf })];
  assert.equal(all.filter(item => item.content.includes("星空便利貼")).length, 1);
});

test("分數：空白重要度當中間；不存在的編號不影響刻度；時間壞掉的不變惦記", () => {
  assert.deepEqual(parseSummaryItems('[{"content":"甲","importance":1},{"content":"乙","importance":"  "}]')!.map(item => item.importance), [0, 0.5]);
  const batch = [entry("a"), entry("b")];
  assert.equal(parseRescore('[{"id":"R1","importance":1},{"id":"R9","importance":0}]', batch).get("a"), 0);
  assert.deepEqual([...parseRescore('[{"id":"R1","importance":1},{"id":"R2","importance":0.5}]', batch).values()], [1, 0.5]);
  const hope = (createdAt: string) => planConsolidation([entry("a", "想旅行", { createdAt, metadata: { room: "hopes" } })], {}, NOW).result.anchored;
  assert.deepEqual([hope(""), hope(iso(NOW - 8 * DAY)), hope(iso(NOW - 6 * DAY))], [0, 1, 0]);
});

test("沒設重排時，字數放不下的寫字數，不寫條數", async () => {
  const { id } = newChar({}, { vectorRecallEnabled: false, longTermRecallLimit: 1, longTermTokenBudget: 30 });
  await put(id, "long", "觀星".repeat(60), { importance: 1 }); await put(id, "short", "觀星");
  const got = await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history: [{ role: "user", content: "觀星" }] });
  assert.deepEqual(got.map(item => item.id), ["short"]);
  assert.deepEqual(traceOf(got)!.left.map(([left, , reason]) => [left, reason]), [["long", "budget"]]);
});

test("想起的天數：日期退回又調回只多那一天；日期被調到未來再改回來，之後照樣一天一天算", () => {
  for (const at of [NOW, NOW - DAY, NOW - DAY, NOW, NOW - DAY, NOW]) recordRecall("clock", ["a"], at);
  assert.deepEqual([loadRecallStats("clock").a.days, loadRecallStats("clock").a.last], [2, NOW]);
  for (const at of [NOW + 900 * DAY, NOW, NOW, NOW + DAY, NOW + 2 * DAY]) recordRecall("future", ["a"], at);
  assert.equal(loadRecallStats("future").a.days, 4);
});

test("同一天先各自想起、後來一起想起：加一次，不重複加；隔天照舊（「聊過才算」關掉時）", () => {
  LIFELIKE.talkedCounts = false;
  const key = linkKey("a", "b"); addLinks("pair", { [key]: { t: "time", s: 0.4 } });
  const use = (ids: string[], at = NOW) => { recordMemoryUsage("s", "pair", ids.map(id => entry(id)), [], at); return loadLinks("pair")[key].s; };
  assert.deepEqual([use(["a"]), use(["b"]), use(["a", "b"]), use(["a", "b"]), use(["a", "b"], NOW + DAY)], [0.4, 0.4, 0.45, 0.45, 0.5]);
  LIFELIKE.talkedCounts = true;
});

test("收回的短句：只拿掉逐字寫著它的那句；常見的短話、只是提到同一個詞的不動", () => {
  const left = (text: string, before: string, support: string[] = []) => scrubRetracted(text, [before], support).text;
  assert.equal(left("對方喜歡喝茶。對方住青草街。她養貓。", "我住青草街"), "對方喜歡喝茶。她養貓。");
  assert.equal(left("她懷孕了，很開心。", "我懷孕了"), "很開心。");
  for (const [text, before] of [["她說沒問題，會來。", "沒問題"], ["我愛你這件事她知道。", "我愛你"], ["她喜歡看電影和逛街。", "看電影"], ["她好，我也好。", "好"], ["她住在青草街旁邊的學校宿舍。", "我住青草街"]]) assert.equal(left(text, before), text, before);
  assert.equal(left("對方住青草街。", "我住青草街", ["她住青草街三樓"]), "對方住青草街。");
});

test("收回短句後整理核心：先留底，只少那一句，復原會放回去，呼叫次數不變", async () => {
  const { id, sid } = newChar();
  const said = pushChatMessage({ sessionId: sid, role: "user", content: "我住青草街", createdAt: iso(Date.now() - 3_600_000) } as never).id;
  chatter(sid, -3500); setModel(() => "[]"); await runSummarizationPipeline(id, "阿澈");
  await put(id, `${id}_core`, "對方喜歡喝茶。對方住青草街。", { type: "core", metadata: { coreVersion: 1, summarizedLongTermEntries: 1 } });
  await put(id, `${id}_new`, "她開始學游泳");
  retractChatMessage(said);
  setModel(prompt => prompt.includes("核心記憶整理助手") ? "對方喜歡喝茶。對方住青草街。她在學游泳。" : "{}");
  await runCoreMemoryPipeline(id, "阿澈", { force: true } as never);
  assert.equal(calls.filter(prompt => prompt.includes("核心記憶整理助手")).length, 1);
  const latest = async () => (await loadMemoryEntries(id)).filter(item => item.type === "core").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)!.content;
  assert.equal(await latest(), "對方喜歡喝茶。她在學游泳。");
  const [record] = loadReviseRecords(id);
  assert.equal(record.entry.content, "對方住青草街");
  assert.deepEqual(await undoRevision(id, record.id), { success: true });
  assert.match(await latest(), /她在學游泳。\n對方住青草街/);
});

test("收回「好」：靠它成立的承諾先不想起，模型沒改就再問一次，還是沒改才拿掉；別的不動；可以復原", async () => {
  const { id, sid } = newChar();
  const say = (role: string, content: string, at: number) => pushChatMessage({ sessionId: sid, role, content, createdAt: iso(Date.now() - 3_600_000 + at * 1000) } as never).id;
  const ask = say("assistant", "週六一起去看海好嗎", 1), yes = say("user", "好", 2);
  chatter(sid, -3500); setModel(() => "[]"); await runSummarizationPipeline(id, "阿澈");
  const sources = { sourceMessageIds: [ask, yes] };
  await put(id, "deal", "她答應週六一起去看海", { category: "promise", metadata: sources });
  await put(id, "fact", "我那天說想去看海", { category: "experience", metadata: sources });
  retractChatMessage(yes);
  const has = async () => (await loadMemoryEntries(id)).map(item => item.id).sort();
  const more = async (at: number) => { chatter(sid, at - 3000); setModel(() => "[]"); await runSummarizationPipeline(id, "阿澈"); return calls.length; };
  assert.equal(await more(100), 1); assert.deepEqual(await has(), ["deal", "fact"]); assert.equal(changedMessages(id).length, 1);
  assert.equal((await retrieveMemoriesForPrompt(id, "看海", loadMemoryConfig())).some(item => item.id === "deal"), false);
  assert.equal(await more(200), 1); assert.deepEqual(await has(), ["fact"]); assert.equal(changedMessages(id).length, 0);
  const [record] = loadReviseRecords(id);
  assert.equal(record.entry.content, "她答應週六一起去看海");
  assert.deepEqual(await undoRevision(id, record.id), { success: true });
  assert.deepEqual(await has(), ["deal", "fact"]);
  assert.equal(await more(300), 1); assert.deepEqual(await has(), ["deal", "fact"], "復原後不會又被拿掉");
});

test("收回「好」：模型有改就照它改的；說整條拿掉就拿掉", async () => {
  for (const [answer, want] of [["我約她週六去看海，她還沒回答", ["我約她週六去看海，她還沒回答"]], ["", []]] as const) {
    const { id, sid } = newChar();
    const yes = pushChatMessage({ sessionId: sid, role: "user", content: "好", createdAt: iso(Date.now() - 3_600_000) } as never).id;
    chatter(sid, -3500); setModel(() => "[]"); await runSummarizationPipeline(id, "阿澈");
    await put(id, `${id}_deal`, "她答應週六一起去看海", { category: "promise", metadata: { sourceMessageIds: ["q", yes] } });
    retractChatMessage(yes);
    chatter(sid, -1000);
    setModel(() => JSON.stringify([{ revise: "C1", content: answer }])); await runSummarizationPipeline(id, "阿澈");
    assert.deepEqual((await loadMemoryEntries(id)).map(item => item.content), want);
    assert.equal(loadReviseRecords(id).length, 1);
  }
});
