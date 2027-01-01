import "./helpers/env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDreamStoryMessages, editDreamStoryTurn, newDreamStory, saveDreamStory, type DreamStory } from "../../lib/dream-story";

const ctx = { name: "陸聞川", userName: "小美", realWorld: "" };

test("編輯夢的一段：之後的生成以改過的為準", () => {
  const story: DreamStory = { ...newDreamStory("c1", "海邊", "inner", false), turns: [
    { role: "char", text: "海很安靜。", at: 1 },
    { role: "user", text: "我牽起他的手。", at: 2 },
    { role: "char", text: "他愣了一下。", at: 3 },
  ] };
  saveDreamStory(story);
  const edited = editDreamStoryTurn(story, 0, "  浪聲很大，燈塔在遠處閃。  ");
  assert.equal(edited.turns[0].text, "浪聲很大，燈塔在遠處閃。");
  assert.equal(story.turns[0].text, "海很安靜。", "不改原物件");
  const msgs = buildDreamStoryMessages(ctx, edited, { kind: "continue" });
  const all = msgs.map(m => m.content).join("\n");
  assert.match(all, /浪聲很大，燈塔在遠處閃/);
  assert.doesNotMatch(all, /海很安靜/);
  assert.throws(() => editDreamStoryTurn(story, 0, "   "), /不能是空的/);
  assert.throws(() => editDreamStoryTurn(story, 9, "x"), /找不到/);
});

test("編輯被切斷的那段：斷點保留，接著寫從改過的結尾接", () => {
  const story: DreamStory = { ...newDreamStory("c1", "", "inner", false), turns: [{ role: "char", text: "他伸手連同她那", at: 1, cut: "length" }] };
  saveDreamStory(story);
  const edited = editDreamStoryTurn(story, 0, "他伸手，把她的傘也收了過來");
  assert.equal(edited.turns[0].cut, "length");
  const msgs = buildDreamStoryMessages(ctx, edited, { kind: "resume" });
  assert.match(msgs[msgs.length - 1].content, /把她的傘也收了過來」就斷了/);
});

test("介面：長按／右鍵開選單 → 編輯 → 儲存；按鈕 44px", () => {
  const ui = readFileSync("components/dreams/dream-writer.tsx", "utf8");
  assert.match(ui, /onContextMenu/);
  assert.match(ui, /setTimeout\(\(\) => \{ setMenuIndex\(i\); clearPress\(\); \}, 500\)/);
  assert.match(ui, />編輯</);
  assert.match(ui, />儲存</);
  assert.match(readFileSync("styles/dreams.css", "utf8"), /\.dream-turn-menu-btn \{ min-height: 44px/);
});
