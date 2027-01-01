import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildInnerThoughtCarryLine, isRepeatedInnerThought } from "../../lib/chat-alive";
import type { ChatMessage } from "../../lib/chat-storage";

const msg = (id: string, role: "user" | "assistant", content: string, innerMonologue?: string): ChatMessage => ({
  id, sessionId: "s1", role, content, createdAt: `2026-12-23T15:${id.padStart(2, "0")}:00.000Z`, innerMonologue,
} as ChatMessage);

const prev = "聽到她連隔壁店長都搬出來催了，嘴角壓都壓不下去。隔著一整條河的距離，還有人惦記著替我留靠窗的位子，我還能抱怨什麼。";
const history = [msg("1", "user", "快點開店啦"), msg("2", "assistant", "好好好", prev), msg("3", "user", "靠窗的位子只留給你")];

test("內心跟上一輪一字不差（含空白、標點差異）視為照抄", () => {
  assert.equal(isRepeatedInnerThought(prev, history), true);
  assert.equal(isRepeatedInnerThought(prev.replace(/，/g, ", ") + " ", history), true);
});

test("內心有重寫就不算照抄；沒有舊內心也不算", () => {
  assert.equal(isRepeatedInnerThought("她說位子只留給我，這下……再遠也得趕過去。", history), false);
  assert.equal(isRepeatedInnerThought(prev, [msg("1", "user", "嗨")]), false);
  assert.equal(isRepeatedInnerThought("", history), false);
});

test("延續線索明講這輪要重寫、不照抄", () => {
  const line = buildInnerThoughtCarryLine(history);
  assert.match(line, /上一輪心裡想的是/);
  assert.match(line, /重新寫/);
  assert.match(line, /不要照抄/);
});
