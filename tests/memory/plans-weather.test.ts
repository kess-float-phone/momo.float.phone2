// 她說過晚點要做的事，她沒說就是還沒發生；線下看得到現在幾點；天氣不像播報
process.env.TZ = "Asia/Taipei";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { buildRealWorldGroupBlock, buildRealWorldPromptBlock } from "../../lib/real-world/prompt";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { kvSet } from "../../lib/kv-db";

const NOW = new Date("2026-12-31T18:57:00+08:00");
const at = (time: string) => new Date(`2026-12-31T${time}:00+08:00`).toISOString();
const RULE = /說過晚點、晚上或哪一天要做的事，[^。]*沒說出門、到了、開始了，就是還沒發生：禁止寫成[^。]*已經在那裡、正在做或做完了，可以問幾點去、準備了沒；時間到了[^。]*沒說，也禁止替[^。]*決定去了，用問的/;
const count = (text: string, re: RegExp) => text.match(new RegExp(re.source, "g"))?.length ?? 0;
const say = (sid: string, rows: Array<[string, string, string]>, extra: object = {}) => { for (const [time, role, content] of rows) pushChatMessage({ sessionId: sid, role, content, createdAt: at(time), ...(role === "assistant" ? extra : {}) } as never); };
const PLAN: Array<[string, string, string]> = [["14:10", "user", "晚上跨年要跟同事去河邊烤肉"], ["14:11", "assistant", "多穿一點"], ["18:50", "user", "我還在家"]];
const send = async (tags: string[], rows = PLAN, over: object = {}) => {
  const { sid } = newChar(); say(sid, rows);
  const out = await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: tags, noLiveLocation: true, now: NOW.getTime(), ...over } as never);
  return out.llmMessages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
};

test("聊天、語音、主動、線下：她的安排還沒到，同一句各送一次；線下也知道現在幾點、那句是幾點說的", async () => {
  for (const [tags, over] of [[["chat", "text"], {}], [["chat", "voice"], {}], [["chat", "text", "followup"], { followUpCount: 1 }], [["chat", "offline"], {}]] as const) {
    const text = await send([...tags], PLAN, over);
    assert.equal(count(text, RULE), 1, tags.join("/")); assert.match(text, /18:57/, tags.join("/")); assert.match(text, /說改期、取消的，照最新的說法/);
  }
  const offline = await send(["chat", "offline"]);
  assert.match(offline, /14:10\)\][^\n]*烤肉/); assert.match(offline, /現實時間：[^\n]*18:57[^\n]*12 月 31 日[^\n]*說的晚點、晚上，照說的那個時間跟現在對[^\n]*這場戲裡另外寫了日期、時間就照戲裡的/);
  assert.equal(offline.split("現實時間：").length, 2); assert.match(offline, /使用者要求跳，或這一場真的結束了才跳/);
});

test("她說出門了、到了、開始吃了：這幾句送得到，規則也說照她說的；改期、取消、時間過了沒說都有寫", async () => {
  for (const said of ["我出門了", "我到了", "開始吃了", "烤肉改到明天", "烤肉取消了"]) for (const tags of [["chat", "text"], ["chat", "offline"]]) {
    const text = await send(tags, [...PLAN, ["18:55", "user", said]]);
    assert.ok(text.includes(said)); assert.match(text, /說了出門、到了、開始了，就照說的/);
  }
});

test("群聊、群聊線下、慢信回信也是同一句", async () => {
  const { id } = newChar(), gid = "g_plan";
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  say(gid, PLAN, { senderCharacterId: id });
  for (const tags of [["group_chat"], ["group_chat", "offline"]]) {
    const text = (await previewGroupPromptRequestSnapshot(loadChatSessions().find(s => s.id === gid) as never, loadChatMessages(gid) as never, { appTags: tags } as never)).messages.map((m: { content: unknown }) => String(m.content)).join("\n");
    assert.equal(count(text, RULE), 1, tags.join("/"));
    if (tags.includes("offline")) assert.equal(text.split("現實時間：").length, 2);
  }
  const { previewLetterPrompt } = await import("../../lib/future-letters");
  setModel(() => "好");
  const letter = { id: "l1", characterId: id, from: "user", body: "晚上要去烤肉", title: "", writtenAt: at("14:00"), deliverOn: "2026-12-31" };
  assert.equal(count(JSON.stringify(await previewLetterPrompt(id, { replyTo: letter as never })), RULE), 1);
});

test("劇情照樣跳得過去；改過文風但那行沒動的也換新，動過的照她的", () => {
  assert.match(houseProse("story"), /約好的時間還沒到，禁止自己跳過去；使用者要求跳，或這一場真的結束了才跳。使用者說過晚點/);
  const old = PROSE_DEFAULTS.fiction.replace(/(或這一場真的結束了才跳。)使用者說過晚點.*/, "$1");
  assert.notEqual(old, PROSE_DEFAULTS.fiction);
  saveProse("fiction", `${old}\n- 我自己加的。`); assert.equal(count(houseProse("story"), RULE), 1);
  saveProse("fiction", old.replace("才跳。", "才跳喔。")); assert.equal(count(houseProse("story"), RULE), 0);
  saveProse("fiction", null);
});

test("天氣：資料照給（她問幾度答得出來），平常不提、不像播報；群聊同一句", () => {
  const base = loadRealWorldSettings();
  saveRealWorldSettings({ ...base, weatherEnabled: true, user: { ...base.user, city: "臺中" }, characters: { c1: { worldView: "same", city: "基隆", virtualName: "" } } } as never);
  const entry = { text: "多雲", tempC: 23, feelsC: 24, minC: 18, maxC: 25, humidity: 60, rainChance: 10, fetchedAt: Date.now(), timezone: "Asia/Taipei" };
  kvSet("float_real_world_weather_cache_v1", JSON.stringify({ "臺中": entry, "基隆": entry, "臺中市": entry, "基隆市": entry }));
  const solo = buildRealWorldPromptBlock({ characterId: "c1", characterName: "阿澈", userName: "小滿" });
  const group = buildRealWorldGroupBlock([{ id: "c1", name: "阿澈" }], "小滿", { readWeather: () => entry as never });
  for (const text of [solo, group]) {
    assert.match(text, /23°C/); assert.equal(text.split("天氣怎麼提").length, 2);
    assert.match(text, /天氣是給你判斷用的[^\n]*天氣明顯特別（下雨、驟冷、酷熱）時才自然帶一句，特別的天氣提過一次就好；沒什麼變化時禁止提，也禁止寫成特地打開天氣來看[^\n]*禁止照念城市名加度數、降雨機率；[^\n]*問幾度才講數字/);
  }
  assert.doesNotMatch(buildRealWorldGroupBlock([{ id: "c1", name: "阿澈" }], "小滿", { readWeather: () => null }), /天氣怎麼提/);
  void calls;
});
