import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildInnerThoughtCarryLine, isRepeatedInnerThought } from "../../lib/chat-alive";
import type { ChatMessage } from "../../lib/chat-storage";

const msg = (id: string, role: "user" | "assistant", content: string, innerMonologue?: string): ChatMessage => ({
  id, sessionId: "s1", role, content, createdAt: `2026-12-23T15:${id.padStart(2, "0")}:00.000Z`, innerMonologue,
} as ChatMessage);

const prev = "看到她連遊戲公司都搬出來催了，心裡軟得一塌糊塗。隔著這道跨世界的螢幕，能讓她這麼惦記著跟我的未來，我還能求什麼。";
const history = [msg("1", "user", "快點上線啦"), msg("2", "assistant", "好好好", prev), msg("3", "user", "我只嫁給哥哥")];

test("內心跟上一輪一字不差（含空白、標點差異）視為照抄", () => {
  assert.equal(isRepeatedInnerThought(prev, history), true);
  assert.equal(isRepeatedInnerThought(prev.replace(/，/g, ", ") + " ", history), true);
});

test("內心有重寫就不算照抄；沒有舊內心也不算", () => {
  assert.equal(isRepeatedInnerThought("她說只嫁給我，這丫頭……心跳快得不像話。", history), false);
  assert.equal(isRepeatedInnerThought(prev, [msg("1", "user", "嗨")]), false);
  assert.equal(isRepeatedInnerThought("", history), false);
});

test("延續線索明講這輪要重寫、不照抄", () => {
  const line = buildInnerThoughtCarryLine(history);
  assert.match(line, /上一輪心裡想的是/);
  assert.match(line, /重新寫/);
  assert.match(line, /不要照抄/);
});
