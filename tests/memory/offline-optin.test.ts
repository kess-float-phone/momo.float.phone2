import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
  adaptGroupOfflineFormatRules,
  adaptOfflineFormatRules,
  appendOfflineOptin,
  GROUP_OFFLINE_STYLE_RULES,
  LEGACY_GROUP_OFFLINE_CONTENT_RULE,
  needsOfflineOptin,
  OFFLINE_CONTENT_RULE,
  OFFLINE_NOVEL_MARKER,
  OFFLINE_STYLE_RULES,
  OFFLINE_STYLE_TOKEN,
  offlineOptinBlock,
  removeOfflineOptin,
} from "../../lib/chat-offline-bridge";
import { adaptChatOutputRules, adaptFactoryTone } from "../../lib/chat-alive";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
const customPrivate = factory("chat_offline_format").replace(OFFLINE_CONTENT_RULE, "- <content> 我自己寫的篇幅規則，不要動。");
const customGroup = factory("group_chat_offline_format").replace(LEGACY_GROUP_OFFLINE_CONTENT_RULE, "- <content> 群聊我自己寫。");

test("加進去：保留原文、只加一次、放在結尾標籤前，寫法切換有效", () => {
  assert.ok(needsOfflineOptin("chat_offline_format", customPrivate));
  const added = appendOfflineOptin("chat_offline_format", customPrivate);
  // 原本的字一個都不改：拿掉加的那段就回到原文
  assert.equal(added.replace(`${offlineOptinBlock("chat_offline_format")}\n`, ""), customPrivate);
  assert.ok(added.indexOf(OFFLINE_NOVEL_MARKER) < added.indexOf("</chat_offline_format>"));
  assert.equal(appendOfflineOptin("chat_offline_format", added), added, "按兩次不重複");
  assert.equal(needsOfflineOptin("chat_offline_format", added), false, "加過按鈕就消失");
  const inner = adaptOfflineFormatRules("chat_offline_format", added, undefined, false, "inner");
  const action = adaptOfflineFormatRules("chat_offline_format", added, undefined, false, "action");
  assert.ok(inner.includes(OFFLINE_STYLE_RULES.inner) && !inner.includes(OFFLINE_STYLE_RULES.action));
  assert.ok(action.includes(OFFLINE_STYLE_RULES.action) && !action.includes(OFFLINE_STYLE_RULES.inner));
  for (const out of [inner, action]) {
    assert.ok(!out.includes(OFFLINE_STYLE_TOKEN));
    assert.ok(out.includes("- <content> 我自己寫的篇幅規則，不要動。"));
    assert.equal(out.split(OFFLINE_NOVEL_MARKER).length - 1, 1);
  }
  assert.equal(removeOfflineOptin("chat_offline_format", added), customPrivate, "復原回到原文");
});

test("群聊線下也能加進去，寫法換成群聊版", () => {
  assert.ok(needsOfflineOptin("group_chat_offline_format", customGroup));
  const added = appendOfflineOptin("group_chat_offline_format", customGroup);
  assert.equal(needsOfflineOptin("group_chat_offline_format", added), false);
  assert.equal(removeOfflineOptin("group_chat_offline_format", added), customGroup);
  const action = adaptGroupOfflineFormatRules("group_chat_offline_format", added, "action");
  assert.ok(action.includes(GROUP_OFFLINE_STYLE_RULES.action) && !action.includes(OFFLINE_STYLE_TOKEN));
  assert.ok(action.includes("- <content> 群聊我自己寫。"));
});

test("沒改過的出廠線下格式不需要也不會被加", () => {
  for (const id of ["chat_offline_format", "group_chat_offline_format"]) {
    const raw = factory(id);
    assert.equal(needsOfflineOptin(id, raw), false);
    assert.equal(appendOfflineOptin(id, raw), raw);
  }
});

test("本體：加進去的整段在本體這裡拿掉，照原本規則", () => {
  const added = appendOfflineOptin("chat_offline_format", customPrivate);
  const aiSelf = adaptOfflineFormatRules("chat_offline_format", added, undefined, true, "action");
  assert.equal(aiSelf, adaptOfflineFormatRules("chat_offline_format", customPrivate, undefined, true, "action"));
  assert.ok(!aiSelf.includes(OFFLINE_NOVEL_MARKER) && !aiSelf.includes(OFFLINE_STYLE_TOKEN));
});

test("只限線下：線上聊天格式不能加，線上組裝也不會帶到小說筆法或寫法佔位", () => {
  for (const id of ["chat_output_format", "chat_optional_actions", "chat_immersion_instruction", "group_chat_format"]) {
    const raw = factory(id).replace(/- \*\*/, "- **改過 ");
    assert.equal(needsOfflineOptin(id, raw), false, id);
    assert.equal(appendOfflineOptin(id, raw), raw, id);
  }
  // 線下按過加進去之後，線上各條目照組裝管線處理仍然乾淨
  const presetPrompts = createBuiltinPreset().prompts.map(p => p.identifier === "chat_offline_format"
    ? { ...p, content: appendOfflineOptin(p.identifier, customPrivate) }
    : p);
  const online = presetPrompts
    .filter(p => (p.tags ?? []).includes("chat") && !(p.tags ?? []).includes("offline"))
    .map(p => adaptGroupOfflineFormatRules(p.identifier, adaptOfflineFormatRules(p.identifier, adaptChatOutputRules(p.identifier, adaptFactoryTone(p.content), false), undefined, false, "action"), "action"))
    .join("\n");
  assert.ok(online.length > 1000);
  assert.ok(!online.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(!online.includes(OFFLINE_STYLE_TOKEN));
  assert.ok(!online.includes(OFFLINE_STYLE_RULES.action) && !online.includes(OFFLINE_STYLE_RULES.inner));
});
