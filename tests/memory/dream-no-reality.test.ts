import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildDreamStoryMessages, dreamNoBreakRule, dreamTextureRule, newDreamStory, type DreamStory, type DreamStoryAction, type DreamStoryTurn } from "../../lib/dream-story";

const names = { char: "角色甲", user: "使用者乙" };
const turn = (role: DreamStoryTurn["role"], extra: Partial<DreamStoryTurn> = {}): DreamStoryTurn => ({ role, text: "一段。", at: 1, ...extra });
const build = (aware: boolean, turns: DreamStoryTurn[], action: DreamStoryAction, realWorld = "") => {
  const story: DreamStory = { ...newDreamStory("c", "", "inner", aware), turns };
  return buildDreamStoryMessages({ name: names.char, userName: names.user, realWorld, wakeReality: "### 你醒來的此刻" }, story, action);
};
const dreaming: Array<[DreamStoryTurn[], DreamStoryAction]> = [
  [[], { kind: "start" }], [[turn("char")], { kind: "continue" }], [[turn("char"), turn("user"), turn("char")], { kind: "user", text: "我走過去" }],
  [[turn("char", { cut: "length" })], { kind: "resume" }],
];

test("夢還在進行：除了「不說破」那條，提示詞不出現現實、醒來、虛幻、荒謬", () => {
  for (const aware of [false, true]) for (const [turns, action] of dreaming) {
    const text = build(aware, turns, action).map(m => m.content).join("\n").replace(dreamNoBreakRule(names), "");
    assert.doesNotMatch(text, /現實|醒來|虛幻|荒謬|反正是夢|這只是一場夢/, `${aware} ${action.kind}`);
  }
});

test("夢的質感還在：開場要有對不上的地方，兩種選項都有；之後不要每段重複", () => {
  for (const aware of [false, true]) {
    const opening = build(aware, [], { kind: "start" })[0].content;
    assert.ok(opening.includes(dreamTextureRule(names.char, true)));
    assert.match(opening, /時間地點錯開相接/);
    assert.match(opening, /物件或空間不合常理/);
    assert.match(opening, /身體的感覺或記憶對不起來/);
    assert.match(opening, /隱約覺得哪裡怪/);
    assert.match(opening, /不可能的事照樣會發生/);
    const later = build(aware, [turn("char")], { kind: "continue" })[0].content;
    assert.match(later, /不要每段重提/);
    assert.match(later, /不可能的事照樣可以發生/);
  }
  const unaware = build(false, [], { kind: "start" })[0].content;
  assert.match(unaware, /可以隱約覺得哪裡對不上/, "以為是真的時也留得住錯位感");
  assert.doesNotMatch(unaware, /右手|放學|中學|溫度，現在/, "說明用的例子不進提示詞");
});

test("前文寫過也不延續；背景說明標成不寫進正文；限制還在", () => {
  const messages = build(false, [turn("char")], { kind: "continue" }, "- 背景一句");
  assert.match(messages[0].content, /前文如果寫過，從這一段起不要延續/);
  assert.match(messages[0].content, /不要寫進正文）\n- 背景一句/);
  assert.match(messages[0].content, /不要編造使用者乙以前做過或說過的事/);
  assert.match(messages[messages.length - 1].content, /不說破/);
});

test("醒來那段照舊可以寫夢和現實，不帶「不說破」", () => {
  for (const messages of [build(false, [turn("char")], { kind: "wake" }), build(false, [turn("char"), turn("wake", { cut: "length" })], { kind: "resume" })]) {
    const text = messages.map(m => m.content).join("\n");
    assert.match(text, /剛做完一場夢/);
    assert.doesNotMatch(text, /不說破|夢的質感|眼前的一切正在發生/);
  }
});
