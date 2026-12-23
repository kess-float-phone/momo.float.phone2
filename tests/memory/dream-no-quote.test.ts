import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quotesRecentChat, DREAM_NO_QUOTE_RULE } from "../../lib/dream-theatre";

const recent = "小美：原來對哥哥來說我只是一樁買賣嗎？\n夏以晝：哪有這麼賠本的買賣，連我自己都搭進去了";

test("夢裡照抄聊天原句會被認出；變形過的不算", () => {
  assert.equal(quotesRecentChat("哪有這麼賠本的買賣，連我自己都搭進去了", recent), true);
  assert.equal(quotesRecentChat("夏以晝：原來對哥哥來說我只是一樁買賣嗎", recent), true);
  assert.equal(quotesRecentChat("拍賣場的燈全亮了，他把自己標了價", recent), false);
  assert.equal(quotesRecentChat("買賣", recent), false);
});

test("偷看與寫夢都帶不照抄規則；偷看要 12～18 個片段", () => {
  assert.match(DREAM_NO_QUOTE_RULE, /不要照抄/);
  const theatre = readFileSync("lib/dream-theatre.ts", "utf8");
  assert.match(theatre, /12 到 18 個片段/);
  assert.match(theatre, /MAX_FRAGMENTS = 20/);
  assert.match(readFileSync("lib/dream-story.ts", "utf8"), /DREAM_NO_QUOTE_RULE/);
});

test("自動日程：最近 7 天聊過的都排，不再一天只排 3 個；聊完一輪就排", () => {
  const src = readFileSync("lib/auto-schedule.ts", "utf8");
  assert.doesNotMatch(src, /MAX_PER_DAY/);
  assert.match(src, /export function requestAutoScheduleSoon/);
  assert.match(readFileSync("components/chat/chat-room.tsx", "utf8"), /requestAutoScheduleSoon\(\)/);
});
