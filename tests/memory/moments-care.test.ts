// 朋友圈跟聊天共用同一套：約好的事不重提、合常理、誰對誰做不寫反（假 API，看實際送出的內容）
process.env.TZ = "Asia/Taipei";
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, loadChatMessages, loadChatSessions } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { momentsCareBlock, momentsRules, noteMomentsMention } from "../../lib/moments-care";
import { previewMomentsPostPrompt } from "../../lib/moments-engine";
import { PLAN_COOLDOWN_KEY } from "../../lib/plan-cooldown";
import { WHO_DOES_WHAT_RULE } from "../../lib/who-does-what";
import { houseProse } from "../../lib/house-prose";
import { kvRemove } from "../../lib/kv-db";

const DAY = 86_400_000;
const say = (sid: string, role: "user" | "assistant", content: string) => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date().toISOString() } as never);
async function pinned() {
  const char = newChar();
  kvRemove(PLAN_COOLDOWN_KEY);
  await put(char.id, `${char.id}_pin`, "下個月猜燈謎、划船，備好竹筏", { metadata: { pinnedUntil: new Date(Date.now() + 30 * DAY).toISOString() }, createdAt: new Date(Date.now() - DAY).toISOString() } as never);
  return char;
}
const joined = (messages: { content: unknown }[]) => messages.map(m => typeof m.content === "string" ? m.content : "").join("\n\n");
const post = async (id: string) => joined((await previewMomentsPostPrompt(id))!.messages);
const care = (id: string, hers: string[] = []) => ({ character: { id, name: "阿澈", persona: "站長", personality: "" }, userName: "小滿", memories: "【近期要記得】下個月猜燈謎、划船，備好竹筏", hers });
const COOLED = /說的是同一件事，你今天已經主動提過了。這次禁止再主動帶到/;

test("發朋友圈會帶共用的規則，聊天、群聊、日記、信也有同一條", async () => {
  const { id, sid } = await pinned();
  const text = await post(id);
  if (process.env.SHOW) process.stdout.write(`${text.slice(text.indexOf("### 寫之前"), text.indexOf("### 寫之前") + 900)}\n`);
  for (const part of ["### 寫之前", "約好的事、期待的事，知道就好", "說的話和理由要符合現實邏輯", WHO_DOES_WHAT_RULE]) assert.equal(text.split(part).length, 2, part);
  assert.doesNotMatch(text, COOLED);
  say(sid, "user", "嗯");
  const session = loadChatSessions().find(s => s.id === sid)!;
  const chat = joined((await buildChatPromptMessages(session as never, loadChatMessages(sid) as never, { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages);
  assert.equal(chat.split(WHO_DOES_WHAT_RULE).length, 2);
  for (const kind of ["story", "first"] as const) assert.equal(houseProse(kind).split(WHO_DOES_WHAT_RULE).length, 2, kind);
});

test("聊天今天提過，朋友圈就不再主動寫", async () => {
  const { id, sid } = await pinned();
  say(sid, "user", "剛下班"); say(sid, "assistant", "辛苦了，等著猜燈謎"); say(sid, "user", "晚餐吃麵");
  const text = await post(id);
  if (process.env.SHOW) process.stdout.write(`${text.match(/- [^\n]*你今天已經主動提過了[^\n]*/)?.[0]}\n`);
  assert.match(text, COOLED);
});

test("朋友圈提過也記進去：聊天和下一則朋友圈都先不再主動帶", async () => {
  const { id, sid } = await pinned();
  noteMomentsMention(care(id), "竹筏備好了，就等那天");
  assert.match(momentsCareBlock(care(id)), COOLED);
  say(sid, "user", "晚餐吃麵");
  const session = loadChatSessions().find(s => s.id === sid)!;
  assert.match(joined((await buildChatPromptMessages(session as never, loadChatMessages(sid) as never, { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages), COOLED);
});

test("她在動態或留言裡自己說到：照常回答，也不算他主動提", async () => {
  const { id } = await pinned();
  noteMomentsMention(care(id, ["竹筏什麼時候到？"]), "竹筏下個月到");
  assert.doesNotMatch(momentsCareBlock(care(id)), COOLED, "她問的，不記");
  noteMomentsMention(care(id), "竹筏備好了");
  assert.match(momentsCareBlock(care(id)), COOLED);
  assert.doesNotMatch(momentsCareBlock(care(id, ["竹筏什麼時候到？"])), COOLED);
});

test("她叫停的話題，朋友圈也停", async () => {
  const { id, sid } = await pinned();
  say(sid, "assistant", "記得算帳"); say(sid, "user", "不要再提算帳了");
  assert.match(momentsCareBlock(care(id)), /算帳/);
});

test("路人留言：只有合常理和誰對誰做，不帶你們的約定", () => {
  const text = momentsRules();
  assert.ok(text.includes(WHO_DOES_WHAT_RULE) && text.includes("現實邏輯"));
  assert.doesNotMatch(text, /約好的事|竹筏/);
});

test("排日程也帶誰對誰做；沒回答的提議不記成喜歡或約好，五條寫記憶的路都帶", async () => {
  const { buildUserPlanRules } = await import("../../lib/calendar-engine");
  assert.ok(buildUserPlanRules("小滿").includes(WHO_DOES_WHAT_RULE) && buildUserPlanRules("小滿", false).includes(WHO_DOES_WHAT_RULE));
  const { MEMORY_WRITING_RULES } = await import("../../lib/plain-talk");
  assert.match(MEMORY_WRITING_RULES, /我提議、我問、我邀請，對方沒回答的，禁止記成對方喜歡、對方答應或我們約好/);
  const { readFileSync } = await import("node:fs");
  for (const file of ["memory-summarizer", "core-memory-builder", "memory-cognition", "memory-box-runner", "memory-digest"]) assert.match(readFileSync(`lib/${file}.ts`, "utf8"), /\+ MEMORY_WRITING_RULES/, file);
});
