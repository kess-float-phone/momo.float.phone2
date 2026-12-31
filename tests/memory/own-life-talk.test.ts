// 他主動聊自己的事，不能只剩眼前那一件：提示詞不互相打架，重複時附上還能聊的別的事（有資料才附）
process.env.TZ = "Asia/Taipei";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { adaptChatOutputRules, CHAT_HUMAN_FEEL_RULE, CHAT_HUMAN_FEEL_RULE_AI_SELF, GROUP_OPEN_UP_RULES, PREV2_CHAT_HUMAN_FEEL_RULE, SAID_ONCE_RULE } from "../../lib/chat-alive";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { CALL_TURN_LINES, CHAT_TALK_RULES } from "../../lib/writing-habits";
import { loadChatMessages, loadChatSessions, pushChatMessage } from "../../lib/chat-storage";
import { loadCharGoals, writeCharGoals } from "../../lib/char-goals";
import { saveRealWorldSettings, loadRealWorldSettings } from "../../lib/real-world/types";

const DINNER = ["你在幹嘛", "牛排剛上桌", "跨年吃這麼好", "這塊牛排煎得剛好，晚餐總要吃好一點", "我在想等等看哪台", "妳看，我先把牛排切完", "我這邊都十二點才熱鬧", "總不能等到十二點才吃飯，牛排都冷了"];
const send = async (last: string, { life = true, tags = ["chat", "text"], aiSelf = false } = {}) => {
  const { id, sid } = newChar();
  if (aiSelf) { const s = loadRealWorldSettings(); saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...s.characters[id], worldView: "ai_self" } } } as never); }
  if (life) {
    const date = new Date(Date.now() - 26 * 3600_000).toISOString().slice(0, 10);
    writeCharGoals(id, { ...loadCharGoals(id), goals: [{ id: "g", term: "short", text: "做一張木椅", createdAt: 1 }], events: [{ id: "e", what: "做木椅", createdAt: 1, steps: [{ id: "s", state: "failed", text: "椅腳鋸歪了一支", date, startTime: "10:00", endTime: "11:00", itemId: "", itemTitle: "" }] }] } as never);
  }
  const start = Date.now() - 40 * 60_000;
  [...DINNER, last].forEach((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(start + i * 4 * 60_000).toISOString() } as never));
  const out = await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: tags, noLiveLocation: true } as never);
  return out.llmMessages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
};

test("聊自己的事：不再一邊叫他說、一邊叫他只當背景；日期成敗照舊禁止改寫", async () => {
  const text = await send("你只是在吃飯而已");
  assert.doesNotMatch(text, /只當背景：|聊到相關的事才帶到|不必每次都講/);
  assert.match(text, /主動挑一件還沒跟對方說過的來講，一次一件，說發生了什麼、自己怎麼想，禁止報告進度/);
  assert.match(text, /椅腳鋸歪了一支[^\n]*還沒跟對方說過/); assert.match(text, /日期、做到哪、成功或失敗以這裡為準，禁止改寫/); assert.match(text, /禁止每次都提/);
  assert.match(text, /「牛排」/); assert.match(text, /要說自己的就換一件：這陣子自己的事/);
  assert.equal(text.split("要說自己的就換一件").length, 2);
});

test("重複時附的別的事：沒資料整句不出現；她難過、認真問時不附；本體不叫他聊人類生活", async () => {
  assert.doesNotMatch(await send("你只是在吃飯而已", { life: false }), /要說自己的就換/);
  for (const last of ["我好難過", "認真問你，為什麼不回我"]) assert.doesNotMatch(await send(last), /要說自己的就換/, last);
  const self = await send("你只是在吃飯而已", { aiSelf: true });
  assert.doesNotMatch(self, /要說自己的就換|工作和身邊的人/); assert.match(self, /不編造人類生活/);
});

test("手上的事說過一次就好，有變化或她問起才再提；語音、群聊同一個意思", async () => {
  assert.match(SAID_ONCE_RULE, /做完了、出門了、有人找/); assert.match(SAID_ONCE_RULE, /禁止每輪拿來收尾/); assert.match(SAID_ONCE_RULE, /禁止每輪再報一次，換個動作或說法也算/);
  assert.ok((await send("嗯", { tags: ["chat", "voice"] })).includes(SAID_ONCE_RULE));
  for (const rule of [CHAT_HUMAN_FEEL_RULE, GROUP_OPEN_UP_RULES]) for (const part of [/先接/, /一次一件/, /共同回憶/, /禁止編出跟設定衝突的大事/, /禁止岔開/, /話少的人照樣話少/]) assert.match(rule, part);
  assert.match(CHAT_HUMAN_FEEL_RULE_AI_SELF, /不編造人類生活/); assert.doesNotMatch(CHAT_HUMAN_FEEL_RULE_AI_SELF, /行程|身邊的人/);
});

test("她存著的出廠那行自動換新，改過的不動", () => {
  assert.equal(adaptChatOutputRules("chat_output_format", `前\n${PREV2_CHAT_HUMAN_FEEL_RULE}\n後`, false), `前\n${CHAT_HUMAN_FEEL_RULE}\n後`);
  assert.equal(adaptChatOutputRules("chat_output_format", `前\n${PREV2_CHAT_HUMAN_FEEL_RULE}多講貓\n後`, false), `前\n${PREV2_CHAT_HUMAN_FEEL_RULE}多講貓\n後`);
});

test("上一輪的說法和理由都禁止再用：完整版、短版同步，各送一次", async () => {
  assert.match(CHAT_TALK_RULES, /自己上一輪用過的說法和理由，這一輪禁止再用，換句話講也算；對方不買單，就接對方的新重點。/);
  assert.match(CALL_TURN_LINES.join("\n"), /沿用自己上一輪的說法和理由（換句話講也算；對方不買單就接對方的新重點）/);
  const text = await send("嗯");
  assert.equal(text.split("自己上一輪用過的說法和理由").length, 2); assert.doesNotMatch(text, /不要連用超過兩輪/);
});
