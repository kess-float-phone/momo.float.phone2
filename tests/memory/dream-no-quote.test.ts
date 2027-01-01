import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quotesRecentChat, dreamNoQuoteRule } from "../../lib/dream-theatre";

const recent = "小美：原來對店長來說我只是一張菜單嗎？\n陸聞川：哪有這麼難懂的菜單，連我自己都讀了三遍";

test("夢裡照抄聊天原句會被認出；變形過的不算", () => {
  assert.equal(quotesRecentChat("哪有這麼難懂的菜單，連我自己都讀了三遍", recent), true);
  assert.equal(quotesRecentChat("陸聞川：原來對店長來說我只是一張菜單嗎", recent), true);
  assert.equal(quotesRecentChat("廚房的燈全亮了，他把自己寫進湯裡", recent), false);
  assert.equal(quotesRecentChat("菜單", recent), false);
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
