import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildDreamStoryMessages, dreamProseReminder, newDreamStory, type DreamStory, type DreamStoryAction, type DreamStoryTurn } from "../../lib/dream-story";

const ctx = { name: "角色甲", userName: "使用者乙", realWorld: "" };
const turn = (role: DreamStoryTurn["role"], extra: Partial<DreamStoryTurn> = {}): DreamStoryTurn => ({ role, text: "一段夢。", at: 1, ...extra });
const last = (turns: DreamStoryTurn[], action: DreamStoryAction) => {
  const story: DreamStory = { ...newDreamStory("c", "主題"), turns };
  const messages = buildDreamStoryMessages(ctx, story, action);
  assert.equal(messages[messages.length - 1].role, "user");
  assert.equal(messages.filter(m => m.content.includes("文筆提醒")).length, 1, "只在最後一則出現一次");
  return messages[messages.length - 1].content;
};

test("寫一場夢：開場、她寫一步、繼續、接著寫，最後都帶文筆提醒", () => {
  for (const [turns, action] of [
    [[], { kind: "start" }],
    [[turn("char")], { kind: "user", text: "我走過去" }],
    [[turn("char")], { kind: "continue" }],
    [[turn("char", { cut: "length" })], { kind: "resume" }],
  ] as Array<[DreamStoryTurn[], DreamStoryAction]>) {
    const text = last(turns, action);
    assert.ok(text.endsWith(dreamProseReminder({ char: "角色甲", user: "使用者乙" })), action.kind);
    assert.match(text, /使用者乙說停或明顯抗拒時就停下來/);
    assert.match(text, /以世界設定為準/);
  }
});

test("醒來那段：只留文筆，不提夢裡進行中的事；醒來寫到一半接著寫也一樣", () => {
  for (const text of [last([turn("char")], { kind: "wake" }), last([turn("char"), turn("wake", { cut: "length" })], { kind: "resume" })]) {
    assert.match(text, /文筆提醒/);
    assert.doesNotMatch(text, /不反覆徵詢/);
  }
});

test("提醒本身：通用、簡短、不放可以照抄的例句，自己也不用破折號", () => {
  const text = dreamProseReminder({ char: "角色甲", user: "使用者乙" });
  assert.ok(text.split("\n").length <= 6);
  assert.ok(text.length < 320, String(text.length));
  assert.doesNotMatch(text, /[「『—]/);
  assert.doesNotMatch(text, /夏以晝/);
});
