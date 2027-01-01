import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quotesRecentChat, dreamNoQuoteRule } from "../../lib/dream-theatre";

const recent = "小美：今天的公車是不是全部都睡過頭了？\n陸聞川：那就慢慢走，麵店門口的傘架旁邊還有一把傘";

test("夢裡照抄聊天原句會被認出；變形過的不算", () => {
  assert.equal(quotesRecentChat("那就慢慢走，麵店門口的傘架旁邊還有一把傘", recent), true);
  assert.equal(quotesRecentChat("陸聞川：今天的公車是不是全部都睡過頭了", recent), true);
  assert.equal(quotesRecentChat("站牌長出葉子，末班車開進了海裡", recent), false);
  assert.equal(quotesRecentChat("公車", recent), false);
});

test("偷看與寫夢都帶不照抄規則；偷看要 12～18 個片段", () => {
  assert.match(dreamNoQuoteRule("小晴"), /禁止照抄/);
  assert.match(dreamNoQuoteRule("小晴"), /禁止拿你們聊過的事、記憶裡的事當整場的主題或情節/);
  const theatre = readFileSync("lib/dream-theatre.ts", "utf8");
  assert.match(theatre, /12 到 18 個片段/);
  assert.match(theatre, /MAX_FRAGMENTS = 20/);
  assert.match(readFileSync("lib/dream-story.ts", "utf8"), /dreamNoQuoteRule/);
});

test("自動日程：最近 7 天聊過的都排，不再一天只排 3 個；聊完一輪就排", () => {
  const src = readFileSync("lib/auto-schedule.ts", "utf8");
  assert.doesNotMatch(src, /MAX_PER_DAY/);
  assert.match(src, /export function requestAutoScheduleSoon/);
  assert.match(readFileSync("components/chat/chat-room.tsx", "utf8"), /requestAutoScheduleSoon\(\)/);
});
