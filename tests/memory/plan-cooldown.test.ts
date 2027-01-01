// 不用她喊停：約好的事他今天主動提過一次、她沒接，就先不再主動帶；相關的詞算同一件；到了那天、她問起時照常（假 API，看實際送出的內容）
process.env.TZ = "Asia/Taipei";
import { setClock } from "./helpers/clock";
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { coolingPlans, planWords, promisedPlans, PLAN_COOLDOWN_KEY } from "../../lib/plan-cooldown";
import { overusedTopics, RESTED_TOPICS_CHANGED_EVENT, updateRestedTopics } from "../../lib/rested-topics";
import { MEMORY_WRITING_RULES } from "../../lib/plain-talk";
import { GROUP_OFFLINE_SUMMARY_RULE, LEGACY_ROUND_SUMMARY_RULES, OFFLINE_SUMMARY_RULE, STORY_SUMMARY_RULE } from "../../lib/round-summary";
import { kvRemove } from "../../lib/kv-db";

const T = "Asia/Taipei", MIN = 60_000, DAY = 86_400_000;
const NOON = Date.parse("2026-12-26T12:00:00+08:00");
const PLAN = "29 號猜燈謎、划船，備好竹筏";
setClock(NOON); // 約定寫死在 29 號：真的到了 29 號那天，「還沒到」的測試會變成「就是今天」
let clock = NOON;
const say = (sid: string, role: "user" | "assistant", content: string, extra: object = {}) => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(clock += MIN).toISOString(), ...extra } as never);
async function pinned() {
  clock = NOON;
  const char = newChar();
  kvRemove(PLAN_COOLDOWN_KEY);
  await put(char.id, `${char.id}_pin`, PLAN, { metadata: { pinnedUntil: new Date(Date.now() + 30 * DAY).toISOString() }, createdAt: new Date(NOON - DAY).toISOString() } as never);
  return char;
}
const prompt = async (sid: string, over: object = {}) => {
  const session = loadChatSessions().find(s => s.id === sid)!;
  return (await buildChatPromptMessages(session as never, loadChatMessages(sid) as never, { appTags: ["chat", "text"], noLiveLocation: true, now: clock + MIN, ...over } as never)).llmMessages.map(m => typeof m.content === "string" ? m.content : "").join("\n\n");
};
const COOL = /「猜燈謎」[^\n]*「划船」[^\n]*說的是同一件事，你今天已經主動提過了。這次禁止再主動帶到/;

test("一條約定裡的關鍵詞：日期、常用詞、名字不算", () => {
  assert.deepEqual(planWords(PLAN).sort(), ["猜燈謎", "竹筏", "划船"].sort());
  assert.deepEqual(planWords("記得睡覺、吃飯，跟阿澈一起回家", ["阿澈"]), []);
  assert.ok(!planWords("陸聞川答應小美考完慶祝", ["陸聞川", "小美"]).some(word => /晝|美/.test(word)), "名字不會跟旁邊的字黏在一起");
});

test("想起的約定：前面記下的日子拿掉，過期的不算", () => {
  assert.deepEqual(promisedPlans("- [約定] 6 天前（12/22） 29 號去看流星雨\n- [日常] 今天（12/28） 吃麵\n- [約定] 今天（12/28） 週五見\n- [約定] 12 天前（12/16） 明天考試（說的「明天」是 12/17 週四，11 天前，已經過了）").map(plan => plan.text), ["29 號去看流星雨", "週五見"]);
});

test("合常理：線上聊天、群聊、通話都有短的一句；長文只有一份，夢境的不說破是夢", async () => {
  const { sid } = newChar(); clock = NOON;
  say(sid, "user", "嗯");
  for (const tags of [["chat", "text"], ["chat", "voice"]]) assert.equal((await prompt(sid, { appTags: tags })).split("說的話和理由要符合現實邏輯").length, 2);
  const { houseProse } = await import("../../lib/house-prose");
  for (const kind of ["story", "dream", "first", "interview"] as const) for (const books of [[], [{ id: "wb-float-20" }]]) {
    const text = houseProse(kind, books);
    assert.equal(text.split("【合常理】").length, 2, kind);
    assert.match(text, /禁止編不成立的因果，逗人、撩人時也一樣/);
  }
  assert.match(houseProse("story"), /一律照現實[\s\S]*禁止硬拗[\s\S]*禁止拿對方的配合當成對方認同[\s\S]*禁止把自己說過的話算到對方頭上/);
  assert.doesNotMatch(houseProse("dream"), /照現實|夢裡|荒謬/);
  assert.doesNotMatch(houseProse("story"), /墨鏡/);
});

test("記憶裡的長句：碰巧用到一個兩字詞不算同一件事", () => {
  const { id } = newChar();
  const history = [{ role: "user", content: "嗯", createdAt: new Date(NOON).toISOString() }, { role: "assistant", content: "下班去慶祝一下", createdAt: new Date(NOON + MIN).toISOString() }] as never;
  const at = (text: string) => coolingPlans({ characterId: id, plans: [{ text }], history, now: NOON + 2 * MIN, timeZone: T, skip: [] }).length;
  assert.equal(at("[約定] 考完帶她去慶祝，看電影"), 0);
});

test("他說一次、她沒接：下一輪就先不主動帶，便利貼那條也不貼在旁邊，但他仍然知道", async () => {
  const { sid } = await pinned();
  say(sid, "user", "剛下班"); 
  assert.match(await prompt(sid), /### 便利貼[^\n]*\n[^\n]*猜燈謎/, "還沒提過：照常放");
  say(sid, "assistant", "辛苦了，等著猜燈謎"); say(sid, "user", "晚餐吃麵");
  const text = await prompt(sid);
  assert.match(text, COOL);
  assert.match(text, /你知道的：29 號猜燈謎、划船，備好竹筏/);
  assert.doesNotMatch(text, /### 便利貼[^\n]*\n[^\n]*猜燈謎/);
  assert.match(text, /小滿|她|對方/); assert.match(text, /問起或自己說到時照常回答/);
});

test("她接了就不擋；她換話題之後才擋；她後來問起又不擋", async () => {
  const { sid } = await pinned();
  say(sid, "user", "剛下班"); say(sid, "assistant", "等著猜燈謎"); say(sid, "user", "猜燈謎要穿什麼");
  assert.doesNotMatch(await prompt(sid), /今天已經主動提過/);
  for (const line of ["好餓", "吃麵", "在排隊", "人好多", "輪到我了", "好吃"]) { say(sid, "user", line); say(sid, "assistant", "嗯"); }
  assert.match(await prompt(sid), COOL);
  say(sid, "user", "還記得划船那天幾點嗎");
  const asked = await prompt(sid);
  assert.doesNotMatch(asked, /今天已經主動提過/); assert.match(asked, /### 便利貼[^\n]*\n[^\n]*猜燈謎/, "他答得出來");
});

test("換相關的詞也算同一件；換成通話、主動訊息也算；掛斷後也是", async () => {
  const { sid } = await pinned();
  say(sid, "user", "嗯"); say(sid, "assistant", "竹筏的事我問好了"); say(sid, "user", "在忙");
  assert.match(await prompt(sid), COOL);
  assert.match(await prompt(sid, { appTags: ["chat", "voice"] }), COOL);
  assert.match(await prompt(sid, { followUpCount: 1, appTags: ["chat", "text", "followup"] }), COOL);
  say(sid, "user", "[我結束通話了語音通話]");
  assert.match(await prompt(sid), COOL);
});

test("隔天可以再提一次；熬夜到半夜還算同一天；事情當天可以提", () => {
  const { id } = newChar();
  const line = (role: string, content: string, at: number) => ({ role, content, createdAt: new Date(at).toISOString() }) as never;
  const history = [line("user", "嗯", NOON), line("assistant", "等著猜燈謎", NOON + MIN), line("user", "好累", NOON + 2 * MIN)];
  const at = (now: string, plans = [PLAN]) => coolingPlans({ characterId: id, plans: plans.map(text => ({ text, loose: true })), history, now: Date.parse(now), timeZone: T, skip: [] }).length;
  assert.equal(at("2026-12-26T20:00:00+08:00"), 1);
  assert.equal(at("2026-12-27T01:30:00+08:00"), 1, "半夜還沒睡");
  assert.equal(at("2026-12-27T09:00:00+08:00"), 0, "隔天");
  assert.equal(at("2026-12-26T20:00:00+08:00", ["12/26 猜燈謎"]), 0, "就是今天");
});

test("重開、歷史被整理掉：照記下的還算；線下正在演的可以連著寫，線下剛開始不主動帶", async () => {
  const { id, sid } = await pinned();
  say(sid, "user", "嗯"); say(sid, "assistant", "等著猜燈謎"); say(sid, "user", "在忙");
  await prompt(sid);
  const base = { characterId: id, plans: [{ text: PLAN, loose: true }], now: clock + MIN, timeZone: T, skip: [] };
  assert.equal(coolingPlans({ ...base, history: [] }).length, 1);
  assert.equal(coolingPlans({ ...base, history: [], offline: true }).length, 1);
  const scene = [{ role: "assistant", content: "他收起長篙，竹筏停在岸邊。", createdAt: new Date(clock).toISOString() }] as never;
  assert.equal(coolingPlans({ ...base, history: scene, offline: true }).length, 0);
});

test("沒寫在便利貼的期待也提早擋：第二輪就算；一般的事還是第三輪；日常用詞不擋", () => {
  const line = (role: string, content: string, i: number) => ({ role, content, createdAt: new Date(NOON + i * MIN).toISOString() }) as never;
  const chat = (...texts: string[]) => texts.flatMap((text, i) => [line("user", "嗯", i * 2), line("assistant", text, i * 2 + 1)]);
  assert.deepEqual(overusedTopics(chat("等著看流星雨", "說好的流星雨"), []), ["流星雨"]);
  assert.deepEqual(overusedTopics(chat("流星雨好亮", "剛看到流星雨"), []), []);
  assert.deepEqual(overusedTopics(chat("明天早點睡覺", "明天記得吃飯睡覺", "明天工作完早點睡覺"), []), []);
});

test("內心連著三輪繞著同一件事：這輪內心不准再寫；同一次回覆最多一則提到", async () => {
  const { sid } = newChar();
  clock = NOON;
  for (const inner of ["好想看流星雨。", "流星雨那天要帶毯子。", "她忘了流星雨嗎。"]) { say(sid, "user", "嗯"); say(sid, "assistant", "好", { innerMonologue: inner }); }
  say(sid, "user", "在忙");
  const text = await prompt(sid);
  assert.match(text, /最近幾輪的內心都繞著「流星雨」：這一輪的 \[內心\] 禁止再寫這件事/);
  assert.match(text, /同一次回覆裡，同一件事最多一則提到，禁止拆成好幾則反覆講/);
});

test("群聊兩個成員：誰提過就擋誰，不寫出約定內容", async () => {
  const { id, sid } = await pinned();
  clock = Date.now() - 10 * MIN;
  const gid = `${sid}_g`;
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  say(gid, "user", "大家好"); say(gid, "assistant", "等著猜燈謎", { senderCharacterId: id, senderName: "阿澈" }); say(gid, "user", "吃飯了");
  const text = JSON.stringify(await previewGroupPromptRequestSnapshot(loadChatSessions().find(s => s.id === gid) as never, loadChatMessages(gid) as never, { appTags: ["group_chat"], now: clock + MIN } as never));
  assert.match(text, /阿澈：「猜燈謎」[^\n]*今天已經主動提過了/);
  assert.doesNotMatch(text, /你知道的：/);
});

test("他自己約好要傳的訊息：她喊停過就不帶那件，照常找她；她又提起就照原本；使用者自己約的不動", async () => {
  const { sid, id } = newChar();
  clock = NOON;
  const wake = (tag: string) => prompt(sid, { appTags: ["chat", "text", tag], timedWakeElapsedMinutes: 30, timedWakeIntent: "提醒她猜燈謎" });
  say(sid, "user", "嗯");
  assert.match(await wake("timed_wake"), /你當時想著：“提醒她猜燈謎”/);
  let changed = 0;
  window.addEventListener(RESTED_TOPICS_CHANGED_EVENT, () => { changed += 1; });
  say(sid, "user", "不要再提猜燈謎了");
  const stopped = await wake("timed_wake");
  assert.match(stopped, /你當時想著：“想跟對方說說話，聊別的事”/); assert.doesNotMatch(stopped, /提醒她猜燈謎/);
  assert.equal(changed, 1, "喊停時通知雲端那份重新準備，只通知一次");
  say(sid, "user", "猜燈謎是幾點"); 
  assert.match(await wake("timed_wake"), /提醒她猜燈謎/);
  assert.deepEqual(updateRestedTopics([id], loadChatMessages(sid)), []);
});

test("記憶整理和每輪摘要：她不要的跟約定一起記；上一版出廠文字換得到新的、不會重複加", () => {
  assert.match(MEMORY_WRITING_RULES, /明確說過不要、不要再提、不喜歡的，要跟相關的約定記在同一條，禁止只記約定[^\n]*以最新說的為準/);
  for (const rule of [OFFLINE_SUMMARY_RULE, GROUP_OFFLINE_SUMMARY_RULE, STORY_SUMMARY_RULE]) {
    assert.match(rule, /對方說過不要或不要再提的事/);
    const pair = LEGACY_ROUND_SUMMARY_RULES.find(([old, next]) => next === rule && old !== rule && old.length > 100)!;
    assert.ok(!rule.includes(pair[0]) && !pair[0].includes("不要再提的事"));
  }
});
