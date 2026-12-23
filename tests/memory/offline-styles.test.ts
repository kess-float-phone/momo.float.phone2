import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
  adaptGroupOfflineFormatRules,
  adaptOfflineFormatRules,
  DEFAULT_OFFLINE_STYLE,
  GROUP_OFFLINE_STYLE_RULES,
  LEGACY_GROUP_OFFLINE_CONTENT_RULE,
  normalizeOfflineStyle,
  OFFLINE_CONTENT_RULE,
  OFFLINE_NOVEL_MARKER,
  OFFLINE_STYLE_RULES,
  resolveSessionOfflineStyle,
} from "../../lib/chat-offline-bridge";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { STORY_DEFAULT_PROSE_STYLE_SCHEMES, STORY_NOVEL_PROSE_STYLE_SCHEMES } from "../../lib/story-storage";
import { GROUP_OFFLINE_WORLD_SETTING_LINE } from "../../lib/world-setting-priority";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;

test("線下寫法：預設是內心，只認得 inner／action", () => {
  assert.equal(DEFAULT_OFFLINE_STYLE, "inner");
  assert.equal(normalizeOfflineStyle(undefined), "inner");
  assert.equal(normalizeOfflineStyle("weird"), "inner");
  assert.equal(normalizeOfflineStyle("action"), "action");
  assert.equal(resolveSessionOfflineStyle({ id: "not-stored" }), "inner");
  assert.equal(resolveSessionOfflineStyle({ id: "not-stored", offlineStyle: "action" }), "action");
});

test("私聊線下：依寫法換上內心或動作那一行，篇幅以 1000 字為準", () => {
  const raw = factory("chat_offline_format");
  const inner = adaptOfflineFormatRules("chat_offline_format", raw, undefined, false);
  const innerExplicit = adaptOfflineFormatRules("chat_offline_format", raw, undefined, false, "inner");
  const action = adaptOfflineFormatRules("chat_offline_format", raw, undefined, false, "action");
  assert.equal(inner, innerExplicit, "沒指定就是內心");
  assert.ok(inner.includes(OFFLINE_STYLE_RULES.inner) && !inner.includes(OFFLINE_STYLE_RULES.action));
  assert.ok(action.includes(OFFLINE_STYLE_RULES.action) && !action.includes(OFFLINE_STYLE_RULES.inner));
  for (const out of [inner, action]) {
    assert.ok(out.includes(OFFLINE_NOVEL_MARKER));
    assert.match(out, /1000 字左右為準/);
    assert.ok(!/600–1000|1500 字/.test(out));
    assert.match(out, /必須只輸出兩個 XML 欄位：<content> 和 <\{\{offlineSummaryTag\}\}>/);
  }
});

test("私聊線下：本體與改過的格式都不套寫法", () => {
  const raw = factory("chat_offline_format");
  const aiSelf = adaptOfflineFormatRules("chat_offline_format", raw, undefined, true, "action");
  assert.equal(aiSelf, raw);
  assert.ok(aiSelf.includes(OFFLINE_CONTENT_RULE));
  const custom = raw.replace(OFFLINE_CONTENT_RULE, "- <content> 我自己的寫法。");
  const kept = adaptOfflineFormatRules("chat_offline_format", custom, undefined, false, "action");
  assert.ok(!kept.includes(OFFLINE_STYLE_RULES.action) && !kept.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(kept.includes("- <content> 我自己的寫法。"));
});

test("群聊線下：出廠格式換成小說筆法加寫法，改過的不動，其他條目不碰", () => {
  const raw = factory("group_chat_offline_format");
  assert.ok(raw.includes(LEGACY_GROUP_OFFLINE_CONTENT_RULE));
  const inner = adaptGroupOfflineFormatRules("group_chat_offline_format", raw);
  const action = adaptGroupOfflineFormatRules("group_chat_offline_format", raw, "action");
  assert.ok(inner.includes(GROUP_OFFLINE_STYLE_RULES.inner) && inner.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(action.includes(GROUP_OFFLINE_STYLE_RULES.action) && !action.includes(GROUP_OFFLINE_STYLE_RULES.inner));
  assert.match(action, /1000 字左右為準/);
  assert.equal(adaptGroupOfflineFormatRules("group_chat_offline_format", inner, "action"), inner, "已換過不重複");
  const custom = raw.replace(LEGACY_GROUP_OFFLINE_CONTENT_RULE, "- <content> 群聊我自己寫。");
  // 改過的寫法不動；只在結尾標籤前多一行「設定優先」（組裝時加，不改存檔）
  const kept = adaptGroupOfflineFormatRules("group_chat_offline_format", custom, "action");
  assert.ok(!kept.includes(OFFLINE_NOVEL_MARKER));
  assert.equal(kept.replace(`${GROUP_OFFLINE_WORLD_SETTING_LINE}\n`, ""), custom);
  const groupChat = factory("group_chat_format");
  assert.equal(adaptGroupOfflineFormatRules("group_chat_format", groupChat, "action"), groupChat);
});

test("線上聊天不帶小說筆法", () => {
  const online = ["chat_output_format", "chat_optional_actions", "chat_immersion_instruction", "group_chat_format"]
    .map(id => adaptGroupOfflineFormatRules(id, adaptOfflineFormatRules(id, factory(id), undefined, false, "action"), "action"))
    .join("\n");
  assert.ok(!online.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(!online.includes(OFFLINE_STYLE_RULES.action));
});

test("劇情 App：多兩個小說筆法文風方案，預設啟用的仍是第一個（自然文風）", () => {
  assert.equal(STORY_DEFAULT_PROSE_STYLE_SCHEMES[0].id, "style-natural");
  const ids = STORY_DEFAULT_PROSE_STYLE_SCHEMES.map(s => s.id);
  assert.ok(ids.includes("style-novel-inner") && ids.includes("style-novel-action"));
  const action = STORY_NOVEL_PROSE_STYLE_SCHEMES.find(s => s.id === "style-novel-action")!;
  // 內心／動作只是側重，不是禁令
  assert.match(action.prompt, /側重看得見的/);
  assert.match(action.prompt, /內心照常可以寫/);
  assert.doesNotMatch(action.prompt, /不寫角色心裡在想什麼/);
});

test("劇情 App：舊倉庫補上兩個方案只補一次，刪掉後不再加回，使用者的方案不動", async () => {
  const { kvSet, kvGet } = await import("../../lib/kv-db");
  const { loadStorySchemeRepository, saveStorySchemeRepository } = await import("../../lib/story-storage");
  kvSet("ai_phone_story_scheme_repo_v1", JSON.stringify({ proseStyleSchemes: [{ id: "mine", name: "我的", prompt: "我自己的文風" }] }));
  const repo = loadStorySchemeRepository();
  assert.deepEqual(repo.proseStyleSchemes.map(s => s.id), ["mine", "style-novel-inner", "style-novel-action"]);
  assert.equal(repo.proseStyleSchemes[0].prompt, "我自己的文風");
  assert.ok(kvGet("ai_phone_story_scheme_repo_v1")?.includes("style-novel-inner"));
  saveStorySchemeRepository({ ...repo, proseStyleSchemes: repo.proseStyleSchemes.filter(s => s.id !== "style-novel-action") });
  assert.deepEqual(loadStorySchemeRepository().proseStyleSchemes.map(s => s.id), ["mine", "style-novel-inner"]);
});

test("劇情 App：舊出廠「只拍外在、不寫內心」讀的時候換成側重寫法，自己改過的不動", async () => {
  const { upgradeStoryProsePrompt } = await import("../../lib/story-storage");
  const old = "細膩優美。像鏡頭一樣只拍外在：動作、表情、語氣、停頓和手邊的東西；不寫角色心裡在想什麼、感覺如何，不用 *心聲*，也不用「他覺得」「他心想」這類句子，情緒全讓人從細節裡看出來。";
  const up = upgradeStoryProsePrompt(old);
  assert.match(up, /^細膩優美。側重看得見的/);
  assert.doesNotMatch(up, /不用 \*心聲\*/);
  assert.equal(upgradeStoryProsePrompt("我自己的文風：不寫內心"), "我自己的文風：不寫內心");
});
