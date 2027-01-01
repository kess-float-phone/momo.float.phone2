import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildInnerThoughtCarryLine, isRepeatedInnerThought } from "../../lib/chat-alive";
import type { ChatMessage } from "../../lib/chat-storage";

const msg = (id: string, role: "user" | "assistant", content: string, innerMonologue?: string): ChatMessage => ({
  id, sessionId: "s1", role, content, createdAt: `2026-12-23T15:${id.padStart(2, "0")}:00.000Z`, innerMonologue,
} as ChatMessage);

const prev = "外套才穿到一半就被問熱水壺在哪，明明就放在流理臺上。等一下先去買檸檬，再把上次提過的攝影集一起帶回去，下午應該來得及。";
const history = [msg("1", "user", "熱水壺不見了"), msg("2", "assistant", "好好好", prev), msg("3", "user", "找到了，被鍋蓋擋住")];

test("內心跟上一輪一字不差（含空白、標點差異）視為照抄", () => {
  assert.equal(isRepeatedInnerThought(prev, history), true);
  assert.equal(isRepeatedInnerThought(prev.replace(/，/g, ", ") + " ", history), true);
});

test("內心有重寫就不算照抄；沒有舊內心也不算", () => {
  assert.equal(isRepeatedInnerThought("原來是鍋蓋擋住的。檸檬還是要買，晚一點再出門。", history), false);
  assert.equal(isRepeatedInnerThought(prev, [msg("1", "user", "嗨")]), false);
  assert.equal(isRepeatedInnerThought("", history), false);
});

test("延續線索明講這輪要重寫、不照抄", () => {
  const line = buildInnerThoughtCarryLine(history);
  assert.match(line, /上一輪心裡想的是/);
  assert.match(line, /重新寫/);
  assert.match(line, /不要照抄/);
});
