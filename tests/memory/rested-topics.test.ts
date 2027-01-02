// 她說不要再提的事立刻停、他一直重複的事這次不提；凌晨睡醒還是今天、約好的事附日期（假 API，看實際送出的內容）
process.env.TZ = "Asia/Taipei";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createOrGetSession, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { askedToStop, overusedTopics, updateRestedTopics } from "../../lib/rested-topics";
import { countdown, dayNote, todayLines } from "../../lib/date-anchors";
import { pinTextForPrompt } from "../../lib/memory-service";
import { formatLongTermMemories } from "../../lib/memory-injector";

const T = "Asia/Taipei", MIN = 60_000;
let clock = Date.now() - 20 * 60 * MIN;
const say = (sid: string, role: "user" | "assistant", content: string, extra: object = {}) => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(clock += MIN).toISOString(), ...extra } as never);
const prompt = async (id: string, over: object = {}) => {
  const session = createOrGetSession(id);
  return (await buildChatPromptMessages(session as never, loadChatMessages(session.id) as never, { appTags: ["chat", "text"], noLiveLocation: true, ...over } as never)).llmMessages.map(m => typeof m.content === "string" ? m.content : "").join("\n\n");
};
const VEIL = ["明天等妳，我要親手猜燈謎", "先去吃飯，猜燈謎的事晚點再說", "早點睡，養好精神猜燈謎"];

test("約好猜燈謎：他連三輪都帶到，這次就不提；她自己在聊時不擋；名字、綽號、常用詞不誤判", async () => {
  const { id, sid } = newChar();
  for (const line of VEIL) { say(sid, "user", "嗯嗯"); say(sid, "assistant", `小笨蛋，${line}，記得睡覺`); }
  const text = await prompt(id);
  assert.match(text, /「猜燈謎」你最近已經講過好幾次了，這次禁止再提，也禁止換個說法或相關的詞帶到/);
  assert.doesNotMatch(text, /「(?:小笨蛋|睡覺|記得睡覺|阿澈)」你最近/);
  assert.match(text, /約好的事、期待的事，知道就好[^\n]*禁止每次開口都帶到，禁止當成每段話的結尾/);
  say(sid, "user", "猜燈謎那天我要穿紅色的");
  assert.doesNotMatch(await prompt(id), /「猜燈謎」你最近/);
});

test("她說不要一直說猜燈謎：立刻停，通話、掛斷後、主動訊息、線下、隔天都還有效；她自己再提起才解除", async () => {
  const { id, sid } = newChar();
  for (const line of VEIL) { say(sid, "user", "嗯嗯"); say(sid, "assistant", line); }
  say(sid, "user", "不要一直說猜燈謎");
  const rule = /說過不想再聽到「猜燈謎」：立刻停，禁止再提「猜燈謎」，禁止換個說法、換個相關的詞講同一件事，也禁止嘴上答應不說、接著又繼續/;
  assert.match(await prompt(id), rule);
  say(sid, "assistant", "好好好，不說了，那說划船");
  say(sid, "user", "[我向阿澈發起了語音通話]");
  assert.match(await prompt(id, { appTags: ["chat", "voice"] }), rule);
  say(sid, "user", "[我結束通話了語音通話]");
  assert.match(await prompt(id), rule);
  assert.match(await prompt(id, { followUpCount: 1, appTags: ["chat", "text", "followup"] }), rule);
  assert.match(await prompt(id, { appTags: ["chat", "offline"] }), rule);
  // 隔天、歷史只剩最後幾則（前面整理掉了）：照記下的還有效
  clock += 24 * 60 * MIN;
  say(sid, "assistant", "早"); say(sid, "user", "早安");
  assert.deepEqual(updateRestedTopics([id], loadChatMessages(sid).slice(-2)).map(item => item.word), ["猜燈謎"]);
  assert.equal((await prompt(id)).split("### 先不要提的事").length, 2, "只放一份");
  say(sid, "user", "好啦，猜燈謎那天幾點");
  assert.doesNotMatch(await prompt(id), /先不要提的事/);
});

test("上一輪內心、接續提到那件事的就不帶", async () => {
  const { id, sid } = newChar();
  say(sid, "assistant", "等妳", { innerMonologue: "好想快點猜燈謎。" });
  say(sid, "user", "不要再提猜燈謎了");
  const text = await prompt(id);
  assert.doesNotMatch(text, /好想快點猜燈謎/);
});

test("分得出是不是叫他別再說", () => {
  const recent = ["妳很胖", "猜燈謎", "猜燈謎啊", "等猜燈謎"];
  const cases: Array<[string, string | null]> = [
    ["不要一直說猜燈謎", "猜燈謎"], ["可以不要再提划船了嗎", "划船"], ["猜燈謎不要再說了啦", "猜燈謎"], ["別再講那個前女友的事了", "前女友"],
    ["不要再說了", "猜燈謎"], ["別說妳很胖", "妳很胖"],
    ["不要說謊", null], ["別說話", null], ["不要跟別人說", null], ["我不想說", null], ["別說了，我去洗澡", null], ["不用說謝謝", null], ["我們聊聊猜燈謎", null],
  ];
  for (const [text, word] of cases) assert.equal(askedToStop(text, recent), word, text);
});

test("重複的詞：只看最近幾輪，一輪裡講很多次不算；兩個字的要更多輪才算", () => {
  const line = (role: string, content: string, i: number) => ({ role, content, createdAt: new Date(i * 1000).toISOString() }) as never;
  const chat = (...texts: string[]) => texts.flatMap((text, i) => [line("user", "嗯", i * 2), line("assistant", text, i * 2 + 1)]);
  assert.deepEqual(overusedTopics(chat("猜燈謎猜燈謎猜燈謎", "今天好冷"), []), []);
  assert.deepEqual(overusedTopics(chat("等著划船", "划船的車", "說好划船"), []), []);
  assert.deepEqual(overusedTopics(chat("等著划船", "划船的車", "說好划船", "划船那天"), []), ["划船"]);
  assert.deepEqual(overusedTopics(chat("是不是餓了", "妳是不是冷", "是不是想我", "知不知道", "妳知不知道", "知不知道啊"), []), []);
  assert.deepEqual(overusedTopics(chat("燈室的燈亮著", "我在燈室的燈下", "燈室的燈關了"), ["他是站長，守著燈室的燈"]), [], "人設本來就有的不算");
});

test("群聊、群聊線下：全群都帶，不寫出她私下怎麼說的", async () => {
  const { id, sid } = newChar();
  const gid = `${sid}_g`;
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  say(sid, "user", "不要再提猜燈謎");
  await prompt(id);
  say(gid, "user", "大家早");
  for (const offline of [false, true]) {
    const text = JSON.stringify(await previewGroupPromptRequestSnapshot(loadChatSessions().find(s => s.id === gid) as never, loadChatMessages(gid) as never, { appTags: offline ? ["group_chat", "offline"] : ["group_chat"] } as never));
    assert.match(text, /群裡所有成員都禁止再提「猜燈謎」/, String(offline));
    assert.doesNotMatch(text, /說過「不要再提/);
  }
});

test("今天幾號由程式算：23:59、00:30、05:00、跨月、有時差", () => {
  const lines = (iso: string, characterTimeZone?: string) => todayLines({ now: new Date(iso), userTimeZone: T, characterTimeZone, userName: "小滿" }).join("\n");
  assert.match(lines("2026-12-27T23:59:00+08:00"), /^今天是 12 月 27 日（週日），明天是 12 月 28 日（週一）。\n約好/);
  for (const at of ["2026-12-28T00:30:00+08:00", "2026-12-28T05:00:00+08:00"]) {
    assert.match(lines(at), /今天是 12 月 28 日（週一），明天是 12 月 29 日（週二）。\n已經過了半夜，現在算 12 月 28 日（週一）：你或小滿睡一覺醒來還是 12 月 28 日（週一），不是隔天/);
  }
  assert.doesNotMatch(lines("2026-12-28T06:00:00+08:00"), /半夜/);
  assert.match(lines("2027-01-01T00:10:00+08:00"), /今天是 1 月 1 日（週五），明天是 1 月 2 日/);
  const apart = lines("2026-12-28T00:30:00+08:00", "America/New_York");
  assert.match(apart, /你那邊今天是 12 月 27 日（週日）/); assert.match(apart, /小滿那邊今天是 12 月 28 日（週一）/);
  assert.match(apart, /小滿那邊已經過了半夜[^\n]*小滿睡一覺醒來還是 12 月 28 日/); assert.doesNotMatch(apart, /你那邊已經過了半夜/);
});

test("便利貼、記憶裡的明天照說的那天換成日期和還有幾天，不會每天都是明天", () => {
  const { id } = newChar();
  const pin = (content: string, createdAt: string) => ({ id: "p", characterId: id, content, createdAt, updatedAt: createdAt }) as never;
  const night = Date.parse("2026-12-28T00:30:00+08:00");
  assert.equal(pinTextForPrompt(pin("29 號早上十點開池，後天叫她起床", "2026-12-27T20:00:00+08:00"), night), "29 號早上十點開池，後天叫她起床（12/27 記的；說的「後天」是 12/29 週二，明天，還有 1 天；說的「29 號」是 12/29 週二，明天，還有 1 天）");
  assert.match(pinTextForPrompt(pin("12/29 早上十點開池", "2026-12-20T20:00:00+08:00"), night), /說的「12\/29」是 12\/29 週二，明天，還有 1 天/);
  assert.equal(pinTextForPrompt(pin("她怕冷", "2026-12-20T20:00:00+08:00"), night), "她怕冷");
  assert.equal(countdown("2026-12-28", "2026-12-28"), "就是今天");
  assert.match(dayNote("明天考試", new Date("2026-12-20T12:00:00+08:00"), new Date(night), T), /12\/21 週一，7 天前，已經過了/);
  assert.match(dayNote("1/2 回家", new Date("2026-12-28T12:00:00+08:00"), new Date(night), T), /2027\/1\/2 週六，還有 5 天/);
  assert.match(dayNote("5 號繳房租", new Date("2026-12-28T12:00:00+08:00"), new Date(night), T), /說的「5 號」是 2027\/1\/5/);
  assert.equal(dayNote("住 5 號房，搭 3 號線", new Date("2026-12-28T12:00:00+08:00"), new Date(night), T), "");
  const memory = formatLongTermMemories([{ id: "m", characterId: id, type: "long_term", content: "她說明天要開池", createdAt: "2026-12-26T12:00:00+08:00", updatedAt: "", importance: 0.5 } as never], { now: night, timeZone: T });
  assert.match(memory, /她說明天要開池（說的「明天」是 12\/27 週日，是昨天，已經過了）/);
});
