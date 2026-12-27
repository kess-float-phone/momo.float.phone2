// 生成字數：沒填時提示詞跟原本一樣，填了才換
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { effectiveLengthLimit, LENGTH_APPS, lengthLimitRule, lengthLimitText, lengthTokenCap, saveLengthLimit } from "../../lib/length-limits";
import { buildOfflineTurnReminder } from "../../lib/chat-offline-bridge";
import { dreamStoryWritingRules } from "../../lib/dream-story";
import { letterLengthRule } from "../../lib/future-letters";

beforeEach(() => { for (const app of LENGTH_APPS) saveLengthLimit(app.id, {}); });
const offline = () => buildOfflineTurnReminder({ charName: "角色", userName: "你", novel: true, rand: () => 0 });
const dream = () => dreamStoryWritingRules("inner", { char: "角色", user: "你" }).join("\n");

test("沒填：什麼都不加，照原本的字數", () => {
  for (const app of LENGTH_APPS) assert.equal(lengthLimitRule(app.id, "正文"), "");
  assert.match(offline(), /1000 字左右是起點/);
  assert.match(dream(), /1000 字左右為準/);
  assert.match(letterLengthRule("你", 100, 400), /100～400/);
  assert.equal(lengthTokenCap("letters", 1200), 1200);
});

test("填了：換成自己的字數，原本的不再出現在最後的提醒", () => {
  saveLengthLimit("offline", { minChars: 300, maxChars: 600 });
  saveLengthLimit("dream", { maxChars: 700 });
  saveLengthLimit("letters", { minChars: 800, maxChars: 1500 });
  assert.match(offline(), /300～600 字/);
  assert.doesNotMatch(offline(), /1000 字/);
  assert.match(dream(), /最多 700 字/);
  assert.match(letterLengthRule("你", 100, 400), /800～1500 字/);
  assert.ok(lengthTokenCap("letters", 1200) > 3000);
});

test("只填一格、超出範圍、最高比最低小", () => {
  saveLengthLimit("vn", { minChars: 200 });
  assert.equal(lengthLimitText("vn"), "至少 200 字");
  saveLengthLimit("vn", { minChars: 0, maxChars: 99999 });
  assert.deepEqual(effectiveLengthLimit("vn"), { minChars: 50, maxChars: 10000 });
  saveLengthLimit("vn", { minChars: 900, maxChars: 300 });
  assert.equal(lengthLimitText("vn"), "900 字左右");
});
