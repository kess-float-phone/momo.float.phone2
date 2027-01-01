// 聊天三條：主動聊、不急著收尾；存著上一版的換新，自己改過的不動；本體不編人類生活。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as alive from "../../lib/chat-alive";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { assembleGroupPromptPayload } from "../../lib/llm-prompt-assembler";
import { buildPaceHint } from "../../lib/chat-rhythm";
import { PRIVATE_TURN_LINES, PRIVATE_TURN_LINES_AI_SELF } from "../../lib/private-talk";
import { houseProse } from "../../lib/house-prose";
import { AI_SELF_TURN_LINES, CHAT_TALK_RULES, CHAT_TURN_LINES } from "../../lib/writing-habits";

const swap = (text: string, self = false) => alive.adaptChatOutputRules("chat_output_format", text, self);
const pairs = [[alive.PREV_CHAT_HUMAN_FEEL_RULE, alive.PRIVATE_HUMAN_FEEL_RULE], [alive.PREV_CHAT_OWN_PACE_RULE, alive.CHAT_OWN_PACE_RULE], [alive.PREV4_CHAT_RESPOND_RULE, alive.PRIVATE_RESPOND_RULE]] as const;

test("新字：原本叫他少說、早收的都拿掉，急著收尾和趕去睡都禁止", () => {
  const rules = createBuiltinPreset().prompts.find((p: { identifier: string }) => p.identifier === "chat_output_format")!.content as string;
  for (const [, fresh] of pairs) assert.ok(rules.includes(fresh));
  assert.doesNotMatch(rules, /不必刻意延伸話題|不必每句都接話題|對方在收尾就順著停下/);
  for (const part of ["禁止急著收尾", "禁止趕對方去睡", "不必事事迎合", "話少的人照樣話少"]) assert.ok(rules.includes(part), part);
  assert.match(PRIVATE_TURN_LINES.join("\n"), /禁止照抄對方的話/);
});

test("存著上一版整行一樣的換新，加過字的不動；換過再跑一次不會變", () => {
  for (const [old, fresh] of pairs) {
    assert.equal(swap(old), fresh); assert.equal(swap(`${old}我加的`), `${old}我加的`); assert.equal(swap(fresh), fresh);
  }
});

test("本體：主動說的是真實想法，仍禁止編造人類生活", () => {
  const text = swap(pairs.map(([old]) => old).join("\n"), true);
  assert.equal(text.split("不編造人類生活").length - 1, 2); assert.doesNotMatch(text, /自己遇到的事|有自己的生活/);
});

test("跟主動聊相反的舊句子拿掉；短句為主、有長有短和各條禁止都在，連續幾次都長照樣提醒收短", () => {
  for (const text of [CHAT_TALK_RULES, CHAT_TURN_LINES.join("\n"), AI_SELF_TURN_LINES.join("\n"), alive.CHAT_STYLE_RULE]) assert.doesNotMatch(text, /不必每一輪都有新東西|平常照樣短|偶爾(?:才|可以)傳一則長的/);
  for (const lines of [CHAT_TURN_LINES, AI_SELF_TURN_LINES]) for (const part of ["短句為主，有長有短，禁止每次長篇", "長短、則數、快慢跟著當下的心情", "禁止直接報告自己的心情"]) assert.ok(lines.join("\n").includes(part), part);
  assert.ok(alive.CHAT_STYLE_RULE.includes("禁止每次長篇")); assert.equal(swap(`前\n${alive.PREV3_CHAT_STYLE_RULE}`), "前", "私聊的長短每輪那句講");
  for (const old of [alive.PREV3_CHAT_STYLE_RULE, alive.PREV4_CHAT_STYLE_RULE]) assert.equal(alive.adaptChatOutputRules("chat_output_format", old, false, true), alive.CHAT_STYLE_RULE);
  // 以主動聊為準：不再叫他說完就停，禁止硬補問句
  for (const text of [PRIVATE_TURN_LINES.join("\n"), PRIVATE_TURN_LINES_AI_SELF.join("\n"), CHAT_TALK_RULES, alive.CHAT_STYLE_RULE, alive.CHAT_STYLE_RULE_AI_SELF]) { assert.doesNotMatch(text, /說完就停/); assert.match(text, /禁止為了等對方接話硬補一句問句；還有別的想說就接著說，真的沒話才停/); }
  for (const lines of [PRIVATE_TURN_LINES, PRIVATE_TURN_LINES_AI_SELF]) for (const part of ["禁止每次長篇", "快慢照個性跟著當下的心情", "直接報告自己的心情"]) assert.ok(lines.join("\n").includes(part), part);
  const long = Array.from({ length: 3 }, () => [{ role: "user", content: "嗯" }, { role: "assistant", content: "話".repeat(24) }]).flat();
  assert.match(buildPaceHint([...long, { role: "user", content: "好" }] as never), /各則長短自然錯開/);
  assert.ok(houseProse("story").includes("不必每一輪都有新東西"), "劇情的文風不變");
});

test("群聊也有這三條：打字群聊一份，通話、線下、私聊沒有", () => {
  const member = { character: { id: "a", name: "周遠", persona: "寡言", tags: [] }, worldBooks: [] };
  const group = (appTags: string[]) => assembleGroupPromptPayload({ members: [member], history: [], preset: createBuiltinPreset(), regexes: [], appTags } as never).map((m: { content: unknown }) => String(m.content)).join("\n");
  const count = (tags: string[]) => group(tags).split(alive.GROUP_OPEN_UP_RULES).length - 1;
  assert.deepEqual([["group_chat", "text"], ["group_chat", "voice"], ["group_chat", "offline"]].map(count), [1, 0, 0]);
});
