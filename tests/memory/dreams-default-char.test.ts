import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pickDreamsCharacterId } from "../../components/dreams/dreams-app";

const list = [{ id: "a" }, { id: "b" }, { id: "linye" }];

test("夢境劇場預設選角：上次選的；沒有紀錄或已刪就選第一個（不再跟著最近聊天跑到最後一個）", () => {
  assert.equal(pickDreamsCharacterId(list, "b"), "b");
  assert.equal(pickDreamsCharacterId(list, null), "a");
  assert.equal(pickDreamsCharacterId(list, "gone"), "a");
  assert.equal(pickDreamsCharacterId([], "b"), "");
  const src = readFileSync("components/dreams/dreams-app.tsx", "utf8");
  assert.doesNotMatch(src, /pickDefaultCharacterId/);
  assert.match(src, /localStorage\.setItem\(DREAMS_LAST_CHAR_KEY/);
  assert.match(src, /row\.scrollTo/);
});
