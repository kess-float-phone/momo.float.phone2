// 記憶流向 134～149、151：誰知道這件事、又怎麼記得它（假模型、假資料）
import { newChar, setModel, calls, kind } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createGroupSession, loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions, type ChatMessage } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryConfig } from "../../lib/memory-storage";
import { formatTimelineForSummarization, loadNativeTimeline, filterTimelineByAllowedSources, prepareGroupShortTermContext, prepareShortTermContext } from "../../lib/short-term-assembler";
import { checkFacts } from "../../lib/memory-proof";
import { applyGroupRetractions, retractedSeen } from "../../lib/retracted-messages";
import { applyGroupAdminAction } from "../../lib/group-admin";

let clock = Date.parse("2026-12-20T02:00:00.000Z");
const tick = (minutes = 1) => new Date(clock += minutes * 60_000).toISOString();
const say = (sessionId: string, role: ChatMessage["role"], content: string, over: Partial<ChatMessage> = {}) =>
  pushChatMessage({ sessionId, role, content, createdAt: tick(), ...over } as never) as unknown as ChatMessage;
const lines = (id: string) => loadNativeTimeline(id, { userName: "小晴" }).map(entry => entry.content);
const allow = (rules: Record<string, boolean>) => saveMemoryConfig({ ...loadMemoryConfig(), shortTermAllowedSources: rules });
/** 同一個世界裡再加兩位 */
function trio() {
  const a = newChar();
  const more = ["林澄", "許和"].map((name, i) => ({ ...createCharacter({ name, persona: "", avatar: null, tags: [] } as never), id: `${a.id}m${i}` }));
  saveCharacters([...loadCharacters(), ...more] as never);
  return { a, ids: [a.id, more[0].id, more[1].id] };
}
beforeEach(() => allow({}));

test("134 引用回覆：短期和整理都看得出「好」在回哪一句；原句收回了就只說回覆過；核對出處不會把別人的話算成她說的", () => {
  const { id, sid } = newChar();
  const first = say(sid, "assistant", "明天要去北站接你嗎？");
  say(sid, "assistant", "還是取消接送，你自己去？");
  say(sid, "user", "好", { mediaType: "quote", mediaData: { quoteMessageId: first.id, quotePreview: first.content, quoteRole: "assistant" } });
  assert.match(lines(id).at(-1)!, /小晴: （回覆阿澈說的「明天要去北站接你嗎？」）好$/);
  const events = loadNativeTimeline(id, { userName: "小晴" });
  const item = (content: string, quote: string) => ({ content, importance: 0.5, tags: [], aboutUser: true, howKnown: "user", proof: [{ code: "T3", quote }] }) as never;
  assert.equal(checkFacts([item("小晴答應明天讓我去北站接她", "好")], events, "小晴")[0].reason, "");
  assert.notEqual(checkFacts([item("小晴說明天要去北站", "明天要去北站接你嗎")], events, "小晴")[0].reason, "", "引用框裡是他說的");
  retractChatMessage(first.id);
  assert.match(lines(id).at(-1)!, /（回覆一則已收回的訊息）好$/);
});

test("135 進群前、離群後的內容都不算他看過；重新拉回來只多回他在的那幾段；以前只有通知的也推得回來", () => {
  const { ids } = trio();
  const group = createGroupSession("散步小組", ids.slice(0, 2));
  const live = () => loadChatSessions().find(session => session.id === group.id)!;
  const at = (iso: string, run: () => void) => { const D = Date; const Fake = class extends D { constructor(...args: []) { super(...(args.length ? args : [iso] as never)); } } as DateConstructor; globalThis.Date = Fake; try { run(); } finally { globalThis.Date = D; } };
  say(group.id, "user", "驚喜是松針胸針，先別告訴他");
  at(tick(), () => applyGroupAdminAction(live(), "invite", "self", ids[2]));
  say(group.id, "user", "歡迎，週三一起走");
  at(tick(), () => applyGroupAdminAction(live(), "kick", "self", ids[2]));
  say(group.id, "user", "改藏紅茶罐");
  assert.deepEqual(lines(ids[2]).map(line => line.replace(/^\[.*?\] /, "")), ["小晴: 歡迎，週三一起走"], "離開後還記得他在的那段");
  at(tick(), () => applyGroupAdminAction(live(), "invite", "self", ids[2]));
  say(group.id, "user", "回來啦");
  const context = prepareGroupShortTermContext(ids, loadChatMessages(group.id), { userName: "小晴", currentGroupSessionId: group.id, excludeGroupSessionId: group.id });
  assert.equal(context.memberPrivate[ids[2]].missed, true); assert.equal(context.memberPrivate[ids[0]].missed, undefined);
  const back = lines(ids[2]).join("\n");
  assert.ok(back.includes("歡迎") && back.includes("回來啦") && !back.includes("胸針") && !back.includes("紅茶罐"));
  assert.ok(lines(ids[0]).join("\n").includes("紅茶罐"), "一直在的照樣看得到");

  const old = createGroupSession("舊群", ids);
  say(old.id, "user", "鑰匙在花盆下");
  say(old.id, "user", "", { mediaType: "group_admin_notice", mediaData: { adminAction: "invite", adminActorName: "小晴", adminTargetName: "許和" } } as never);
  say(old.id, "user", "他進來了");
  assert.ok(!lines(ids[2]).join("\n").includes("花盆") && lines(ids[2]).join("\n").includes("他進來了"));
});

test("136 群聊的線下跟著群聊開關，私聊的線下跟著私聊開關", () => {
  const entries = [{ sourceApp: "chat", sourceDetail: "chat_offline", groupSessionId: "g", content: "白鷺橋" }, { sourceApp: "chat", sourceDetail: "chat_offline", content: "灰塔" }] as never[];
  const left = (rules: Record<string, boolean>) => filterTimelineByAllowedSources(entries, rules).map(entry => entry.content);
  assert.deepEqual(left({ group_chat: false }), ["灰塔"]);
  assert.deepEqual(left({ chat: false }), ["白鷺橋"]);
  assert.deepEqual(left({}), ["白鷺橋", "灰塔"]);
});

test("137 私聊開關關掉：時光信、脆、夢境都不再自己去讀私聊", async () => {
  const { id, sid } = newChar();
  say(sid, "user", "只有你知道的暗號是湖藍方糖");
  const { recentPrivateChatLines } = await import("../../lib/app-character-context");
  const { hasRecentPrivateChat, loadDreamContext } = await import("../../lib/dream-theatre");
  const names = { char: "阿澈", user: "小晴" };
  assert.match(recentPrivateChatLines(id, names, 10), /湖藍方糖/);
  assert.equal(hasRecentPrivateChat(id), true);
  allow({ chat: false });
  assert.equal(recentPrivateChatLines(id, names, 10), "");
  assert.equal(hasRecentPrivateChat(id), false);
  assert.ok(!JSON.stringify(await loadDreamContext(id, "", { kind: "memory" } as never)).includes("湖藍方糖"));
});

test("138 朋友圈：共用的只放大家都看得到的留言，各自看到的放進自己的區塊，換成員順序也一樣", async () => {
  const { ids } = trio();
  const { saveMomentPosts, addMomentComment } = await import("../../lib/moments-storage");
  const { saveCharacterWorldGroups, loadCharacterWorldGroups } = await import("../../lib/character-world-storage");
  const post = `p_${ids[0]}`;
  saveMomentPosts([{ id: post, authorType: "user", authorId: "user", content: "週末逛老街。", visibility: ids.slice(0, 2), likes: [], createdAt: tick() }]);
  const comment = (authorId: string, content: string, authorType = "character") => addMomentComment({ postId: post, authorType, authorId, content, createdAt: tick() } as never);
  comment("user", "有人要一起嗎", "user"); comment(ids[0], "紫藤書店"); comment(ids[1], "檸檬蛋糕");
  const before = loadCharacterWorldGroups();
  saveCharacterWorldGroups([{ ...before[0], memberIds: before[0].memberIds.filter(id => id !== ids[1]) }, { ...before[0], id: `w_${ids[1]}`, name: "另一個世界", memberIds: [ids[1]], relations: [] }]);
  for (const order of [ids.slice(0, 2), ids.slice(0, 2).reverse()]) {
    const result = prepareGroupShortTermContext(order, [], { userName: "小晴" });
    const shared = JSON.stringify(result.unifiedRecentItems);
    assert.ok(shared.includes("有人要一起嗎") && !shared.includes("紫藤") && !shared.includes("檸檬"), shared);
    assert.match(result.memberPrivate[ids[0]].entries.join("\n"), /紫藤書店/);
    assert.doesNotMatch(result.memberPrivate[ids[0]].entries.join("\n"), /檸檬/);
    assert.match(result.memberPrivate[ids[1]].entries.join("\n"), /檸檬蛋糕/);
  }
  saveCharacterWorldGroups(before); saveMomentPosts([]);
});

test("139 只有一位參加的小遊戲、專訪不進共用的部分，全員都在的才進", async () => {
  const { ids } = trio();
  const { recordGameProjectionEvent } = await import("../../lib/game-storage");
  const { recordInterviewMagazineProjectionEvent } = await import("../../lib/interview-magazine-memory");
  recordGameProjectionEvent({ localGameId: "g", remoteTemplateId: "t", templateTitle: "猜燈謎", characterId: ids[0], characterName: "阿澈", playerName: "小晴", summary: "猜中琥珀燈謎", timestamp: tick() });
  const issue = { issueNumber: 1, theme: "夜", userName: "小晴", characterNames: [] as string[] };
  recordInterviewMagazineProjectionEvent({ ...issue, issueId: "i1", characterIds: [ids[0]], title: "山茶", summary: "聊到鉛筆工坊", timestamp: tick() } as never);
  recordInterviewMagazineProjectionEvent({ ...issue, issueId: "i2", characterIds: ids.slice(0, 2), title: "海", summary: "一起聊燈塔", timestamp: tick() } as never);
  const { unifiedRecentItems, memberPrivate } = prepareGroupShortTermContext(ids.slice(0, 2), [], { userName: "小晴" });
  const shared = JSON.stringify(unifiedRecentItems);
  assert.ok(shared.includes("燈塔") && !shared.includes("琥珀") && !shared.includes("鉛筆"));
  assert.match(memberPrivate[ids[0]].entries.join("\n"), /琥珀[\s\S]*鉛筆/);
  assert.doesNotMatch(memberPrivate[ids[1]].entries.join("\n"), /琥珀|鉛筆/);
});

test("140 出錯的提示不當成聊天；整則包在程式碼框裡的只拿掉外框，討論程式碼的不動", () => {
  const { id, sid } = newChar();
  say(sid, "user", "在嗎");
  say(sid, "system", "⚠️ 沒有收到回覆：模型回了空白，再試一次；常發生就換模型");
  say(sid, "assistant", "```text\n在南門。\n```");
  say(sid, "assistant", "這樣寫：\n```js\nlet a = 1\n```");
  const text = lines(id).join("\n");
  assert.ok(!text.includes("換模型") && text.includes("阿澈: 在南門。") && text.includes("```js"));
  const { truncatedHistory } = prepareShortTermContext(id, "chat", { history: loadChatMessages(sid) });
  assert.ok(!truncatedHistory.some(msg => msg.content.includes("換模型")));
});

test("140 斷線只收到半句：整理時標明後面不知道；只標那次回覆的最後一則，正常的和之後的不標", async () => {
  const { id, sid } = newChar();
  const { PARTIAL_REPLY_NOTICE } = await import("../../lib/chat-engine");
  say(sid, "user", "約哪裡");
  say(sid, "assistant", "先想一下。", { responseBatchId: "a" });
  say(sid, "system", PARTIAL_REPLY_NOTICE, { mediaType: "tool_notice" });
  say(sid, "assistant", "好。", { responseBatchId: "b" }); say(sid, "assistant", "到北站等我，改成", { responseBatchId: "b" });
  say(sid, "assistant", "妳睡了嗎", { responseBatchId: "c" });
  say(sid, "user", "嗯"); say(sid, "assistant", "晚安。", { responseBatchId: "d" });
  const marked = lines(id).filter(line => line.includes("只收到前半"));
  assert.equal(marked.length, 1); assert.match(marked[0], /到北站等我，改成（這則只收到前半/);
  setModel(() => "[]");
  const { runSummarizationPipeline } = await import("../../lib/memory-summarizer");
  await runSummarizationPipeline(id, "阿澈");
  assert.match(calls[0], /改成（這則只收到前半就斷了，後面說了什麼不知道）/);
});

test("140 收到一半 App 被關掉的那種提示也認得；整則沒收到的不亂標", async () => {
  const { cutReplyIds } = await import("../../lib/chat-line-notes");
  const { INTERRUPTED_PARTIAL_NOTICE, INTERRUPTED_EMPTY_NOTICE } = await import("../../lib/generation-recovery");
  const row = (id: string, role: string, content: string) => ({ id, role, content, createdAt: "2026-12-20T02:00:00.000Z", ...(role === "system" ? { mediaType: "tool_notice" } : {}) }) as never;
  assert.deepEqual([...cutReplyIds([row("n", "system", INTERRUPTED_PARTIAL_NOTICE), row("a", "assistant", "改成")])], ["a"]);
  assert.deepEqual([...cutReplyIds([row("n", "system", INTERRUPTED_EMPTY_NOTICE), row("a", "assistant", "早")])], []);
});

test("141 他寫過的信：短期紀錄裡有完整內容，提到信名就對得上", async () => {
  const { id } = newChar();
  const { addOwnLetter } = await import("../../lib/future-letters");
  addOwnLetter({ id: `fl_${id}`, characterId: id, writtenAt: tick(), deliverOn: "2027-01-01", title: "換個地方", body: "星期二四點，去月桂溫室的三號門。", delivered: false });
  assert.match(lines(id).join("\n"), /換個地方[\s\S]*月桂溫室的三號門/);
});

test("142 群聊來源關掉，話題盒不再補進私聊；他不在場的那盒也不帶", async () => {
  const { ids } = trio();
  const { buildCharacterGroupTopicText } = await import("../../lib/chat-engine");
  const { kvSet } = await import("../../lib/kv-db");
  const topics = await import("../../lib/group-topic-boxes");
  const group = createGroupSession("讀書會", ids);
  const from = tick(), to = tick();
  const box = { id: "b1", title: "換鎖", summary: "薔薇鑰匙交給林澄", tags: [], from, to, createdAt: to, messageIds: [] };
  kvSet(topics.GROUP_TOPICS_KEY, JSON.stringify({ [group.id]: { boxes: [box], through: to } }));
  const now = Date.parse(to) + 1000;
  assert.match(buildCharacterGroupTopicText(ids[1], [], now), /薔薇鑰匙/);
  allow({ group_chat: false });
  assert.equal(buildCharacterGroupTopicText(ids[1], [], now), "");
  allow({});
  saveChatSessions(loadChatSessions().map(session => session.id === group.id ? { ...session, memberChanges: [{ id: ids[1], type: "join", at: tick() }] } : session));
  assert.equal(buildCharacterGroupTopicText(ids[1], [], now), "");
});

test("143 現實橋指定「記成我說的」：短期、整理和聊天算同一個人說的", () => {
  const { id, sid } = newChar();
  say(sid, "assistant", "藍柄傘由我去修，你不用跑一趟。", { mediaData: { appHistoryRole: "user" } });
  const entry = loadNativeTimeline(id, { userName: "小晴" }).at(-1)!;
  assert.match(entry.content, /小晴: 藍柄傘/);
  assert.equal(entry.byUser, true); assert.equal(entry.authorType, "user");
});

test("144 被拒收的那句每次都標著沒送達", () => {
  const { id, sid } = newChar();
  say(sid, "assistant", "臨時改在竹林巷，一點見。", { status: "rejected" });
  assert.match(lines(id).at(-1)!, /竹林巷[\s\S]*被對方拒收了/);
});

test("145 他回話之前就收回的：之後回幾次都不送原文，群聊也一樣；回過才收回的照舊；以前收回的照舊判斷", () => {
  const { sid } = newChar();
  const secret = say(sid, "user", "我偷偷把車票放在碧桃信封。");
  retractChatMessage(secret.id);
  say(sid, "user", "午安"); say(sid, "assistant", "午安。"); say(sid, "user", "幾點關店");
  const history = loadChatMessages(sid);
  assert.equal(retractedSeen(history)[0], false);
  assert.ok(!JSON.stringify(applyGroupRetractions(history, () => "小晴")).includes("碧桃"));
  const seen = say(sid, "user", "我怕黑"); say(sid, "assistant", "那我陪你。"); retractChatMessage(seen.id);
  const after = loadChatMessages(sid);
  assert.equal(retractedSeen(after)[after.findIndex(msg => msg.id === seen.id)], true);
  const sending = say(sid, "user", "等等"); retractChatMessage(sending.id, { maybeSent: true });
  assert.equal(loadChatMessages(sid).at(-1)!.retractedUnseen, undefined);
  assert.equal(retractedSeen([{ role: "user", isRetracted: true }, { role: "assistant" }])[0], true);
});

test("146、147 現實橋只記短期的讀得到；同時寫進聊天的不算兩次；沒寫來源和時間的補上，有寫的不重複", async () => {
  const { id } = newChar();
  const { appendCustomAppTimelineEntry } = await import("../../lib/custom-app-storage");
  const bridge = { id: "reality_bridge", name: "現實橋" }, at = "2026-12-20T09:30:00.000Z";
  appendCustomAppTimelineEntry(bridge, { characterId: id, summary: "明天下午去風鈴街拿琉璃瓶。", createdAt: at });
  appendCustomAppTimelineEntry(bridge, { characterId: id, summary: "這則聊天裡有了", createdAt: at, data: { alsoInChat: true } });
  appendCustomAppTimelineEntry(bridge, { characterId: id, summary: "[現實橋] 到家了", createdAt: at });
  const got = lines(id).filter(line => line.includes("現實橋"));
  assert.equal(got.length, 2);
  assert.ok(got.some(line => /^\[現實橋 \(2026-12-20 \d\d:30\)\] 明天下午去風鈴街/.test(line)), got.join("\n"));
  assert.ok(got.every(line => line.split("[現實橋").length === 2));
});

test("148 故事裡的事：模型把戲裡的戒指寫成真的訂婚，也只會記成故事，不碰現實的關係", async () => {
  const { onlyFromStory, asStory } = await import("../../lib/memory-proof");
  const events = [
    { id: "s", sourceApp: "story", timestamp: "", content: "[劇情] （故事情節，不是真的發生）兩人交換了雲母戒指，正式訂婚" },
    { id: "c", sourceApp: "chat", sourceDetail: "direct", timestamp: "", byUser: true, content: "[私聊] 小晴: 週六幫我留一束橙花" },
  ] as never[];
  const claim = "我和小晴正式交換了雲母戒指，我們兩人從此訂婚";
  assert.equal(onlyFromStory(claim, ["s"], events), true);
  assert.equal(onlyFromStory(claim, [], events), true, "對不上來源的關係升級也不當真");
  assert.equal(onlyFromStory("小晴請我週六留一束橙花", ["c"], events), false);
  assert.equal(onlyFromStory("我們訂婚了", ["c"], [...events, { id: "r", sourceApp: "chat", sourceDetail: "direct", timestamp: "", content: "[私聊] 小晴: 我們訂婚吧" } as never]), false, "聊天裡真的說過");
  assert.match(asStory(claim), /^一起寫的故事裡（不是真的發生）：/);
  assert.equal(asStory("我們一起寫了交換戒指的故事"), "我們一起寫了交換戒指的故事");

  const { id, sid } = newChar();
  for (const text of ["週六幫我留一束橙花", "好，留給你", "順便去河堤散步", "嗯，走一圈"]) say(sid, text === "好，留給你" || text === "嗯，走一圈" ? "assistant" : "user", text);
  const { appendCustomAppTimelineEntry } = await import("../../lib/custom-app-storage");
  appendCustomAppTimelineEntry({ id: "reality_bridge", name: "現實橋" }, { characterId: id, summary: "（故事情節，不是真的發生）兩人交換了雲母戒指，正式訂婚", createdAt: tick() });
  setModel(prompt => kind(prompt) === "sum" ? JSON.stringify([
    { content: "我和使用者正式交換了雲母戒指，我們兩人從此訂婚", importance: 5, category: "relationship", tags: [], about_user: false },
    { content: "使用者請我週六留一束橙花", importance: 3, category: "daily", tags: [], about_user: true, proof: [["T1", "週六幫我留一束橙花"]] },
  ]) : "[]");
  const { runSummarizationPipeline } = await import("../../lib/memory-summarizer");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.equal(calls.filter(prompt => kind(prompt) === "sum").length, 1, "不多一次呼叫");
  const saved = await loadMemoryEntriesByType(id, "long_term");
  const ring = saved.find(entry => entry.content.includes("戒指"))!, flower = saved.find(entry => entry.content.includes("橙花"))!;
  assert.match(ring.content, /^一起寫的故事裡（不是真的發生）/);
  assert.equal(ring.metadata?.fiction, true); assert.equal(ring.sourceApp, "custom_app");
  assert.equal(flower.metadata?.fiction, undefined); assert.equal(flower.sourceApp, "chat");
});

test("149 棲所來源關掉，房間的樣子也不自動帶", async () => {
  const { readFileSync } = await import("node:fs");
  const code = readFileSync("lib/llm-prompt-assembler.ts", "utf8");
  assert.match(code, /isShortTermSourceAllowed\(loadMemoryConfig\(\)\.shortTermAllowedSources, "dwelling"\)\) return null;\s*const cached = readDwellingLayoutCache/);
});

test("151 陪讀：每句寫明是哪本書；換書看得出從哪句起；整理時提醒書裡的事不是她的事", async () => {
  const { id, sid } = newChar();
  const read = (role: "user" | "assistant", title: string, text: string) => say(sid, role, text, { origin: "reading_discuss", mediaData: { readingBookTitle: title } } as never);
  read("user", "玻璃桌", "我把離婚協議撕了。"); read("assistant", "玻璃桌", "他終於撕了。");
  read("user", "紗窗", "我決定不回台南了。"); read("assistant", "紗窗", "她不回去了。");
  const got = lines(id);
  assert.ok(got[0].startsWith("[共讀《玻璃桌》") && got[2].startsWith("[共讀《紗窗》"), got.join("\n"));
  const { recentBlocks } = prepareShortTermContext(id, "chat", { userName: "小晴", history: loadChatMessages(sid) });
  assert.match(JSON.stringify(recentBlocks), /放下《玻璃桌》，換成共讀《紗窗》/);
  setModel(() => "[]");
  const { runSummarizationPipeline } = await import("../../lib/memory-summarizer");
  await runSummarizationPipeline(id, "阿澈");
  assert.match(calls[0], /共讀《紗窗》[\s\S]*禁止當成使用者自己現在的事/);
  assert.ok(formatTimelineForSummarization(loadNativeTimeline(id))!.eventsText.includes("《玻璃桌》"));
});
