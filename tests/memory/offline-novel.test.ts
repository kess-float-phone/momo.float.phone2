import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
  adaptGroupOfflineFormatRules,
  adaptOfflineFormatRules,
  appendOfflineOptin,
  buildOfflineTurnReminder,
  buildStoryTurnReminder,
  LEGACY_GROUP_OFFLINE_CONTENT_RULE,
  OFFLINE_CONTENT_RULE,
  OFFLINE_WRITING_RULES,
  offlineOptinBlock,
  removeOfflineOptin,
  userPronouns,
  type OfflineStyle,
} from "../../lib/chat-offline-bridge";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { parseStoryResponse } from "../../lib/story-parser";
import { isBlankStoryTail, stripStorySummary } from "../../lib/story-tail";
import { splitProse, splitProseLines } from "../../lib/prose-segments";
import { storyRules } from "../../lib/strategy-book";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
const THIRD = /整段用第三人稱敘事/;
const LENGTH = /1000 字/;
const STYLES: OfflineStyle[] = ["inner", "action"];

const textOf = (messages: Array<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : "").join("\n");

test("私聊線下（出廠）：組好的提示詞兩種寫法都有第三人稱、稱呼、篇幅與共同寫法", () => {
  for (const style of STYLES) {
    const out = textOf(assemblePromptPayload({
      character: { id: "c1", name: "陸聞川", persona: "人設" } as never,
      history: [{ id: "u1", sessionId: "s", role: "user", content: "我先去圖書館了", status: "sent", createdAt: new Date(2026, 0, 1).toISOString() }] as never,
      preset: createBuiltinPreset(),
      regexes: [],
      userName: "小美",
      appTags: ["chat", "offline"],
      offlineStyle: style,
    } as unknown as Parameters<typeof assemblePromptPayload>[0]));
    assert.match(out, THIRD, style);
    assert.match(out, LENGTH, style);
    assert.match(out, /陸聞川用名字或他／她，不寫成「我」/);
    assert.match(out, /不用「你」「妳」/);
    assert.match(out, /每一千字約 4–7 句/);
    assert.match(out, /只寫發生過的/);
    assert.ok(!out.includes(OFFLINE_WRITING_RULES[0].replace(/\{\{(char|user)\}\}/g, "")), "出廠的舊人稱行換掉了");
    assert.equal(/也可以寫出他們的心思/.test(out), style === "inner", "配角的心思只有內心寫法才寫");
  }
});

test("群聊線下（出廠）：組好的提示詞兩種寫法都有第三人稱與篇幅", () => {
  for (const style of STYLES) {
    const out = textOf(assembleGroupPromptPayload({
      members: [],
      history: [],
      preset: createBuiltinPreset(),
      regexes: [],
      userName: "小美",
      groupName: "群",
      appTags: ["group_chat", "offline"],
      offlineStyle: style,
    } as unknown as Parameters<typeof assembleGroupPromptPayload>[0]));
    assert.match(out, /每個角色用名字或他／她，不寫成「我」/, style);
    assert.match(out, LENGTH, style);
    assert.match(out, /每一千字約 4–7 句/);
  }
});

test("加進去：按過的人經由佔位自動拿到第三人稱與共同寫法；加的那段原文沒變，復原照常", () => {
  const customPrivate = factory("chat_offline_format").replace(OFFLINE_CONTENT_RULE, "- <content> 我自己寫的。").replace(OFFLINE_WRITING_RULES[0], "- 我自己的人稱規則。");
  const customGroup = factory("group_chat_offline_format").replace(LEGACY_GROUP_OFFLINE_CONTENT_RULE, "- <content> 群聊我自己寫。");
  for (const style of STYLES) {
    const p = adaptOfflineFormatRules("chat_offline_format", appendOfflineOptin("chat_offline_format", customPrivate), undefined, false, style);
    assert.match(p, THIRD);
    assert.match(p, LENGTH);
    assert.match(p, /只寫發生過的/);
    assert.ok(p.includes("- 我自己的人稱規則。"), "使用者自己的字不動");
    const g = adaptGroupOfflineFormatRules("group_chat_offline_format", appendOfflineOptin("group_chat_offline_format", customGroup), style);
    assert.match(g, /每個角色用名字或他／她/);
    assert.match(g, LENGTH);
  }
  // 按鈕加的那段文字不變（舊版按過的人一樣能復原）
  const added = appendOfflineOptin("chat_offline_format", customPrivate);
  assert.ok(added.includes(offlineOptinBlock("chat_offline_format")));
  assert.equal(removeOfflineOptin("chat_offline_format", added), customPrivate);
  // 沒按過、改過格式的：格式本身不動
  const untouched = adaptOfflineFormatRules("chat_offline_format", customPrivate, undefined, false, "inner");
  assert.ok(!THIRD.test(untouched) && !LENGTH.test(untouched));
});

test("本體：線下格式照原本（不換人稱行、不套小說筆法）", () => {
  const raw = factory("chat_offline_format");
  assert.equal(adaptOfflineFormatRules("chat_offline_format", raw, undefined, true, "action"), raw);
});

test("每輪提醒：人稱與只寫發生過的永遠帶；小說筆法在時才帶篇幅與切入點；稱呼照性別", () => {
  const novel = buildOfflineTurnReminder({ charName: "陸聞川", userName: "小美", userGender: "女", novel: true, rand: () => 0 });
  assert.match(novel, /第三人稱敘事/);
  assert.match(novel, /陸聞川用名字或他／她，不寫成「我」/);
  assert.match(novel, /小美用名字或「她」/);
  assert.match(novel, /一律寫「妳」/);
  assert.match(novel, LENGTH);
  assert.match(novel, /4–7 句/);
  assert.match(novel, /切入點/);
  assert.match(novel, /禁止編小美沒說、沒做、沒遇到的事/);
  const plain = buildOfflineTurnReminder({ charName: "陸聞川", userName: "阿哲", userGender: "男", novel: false });
  assert.match(plain, /第三人稱敘事/);
  assert.match(plain, /一律寫「你」/);
  assert.ok(!LENGTH.test(plain) && !/切入點/.test(plain));
  const group = buildOfflineTurnReminder({ charName: "角色們", userName: "小美", novel: true, group: true, rand: () => 0 });
  assert.match(group, /每個角色用名字或他／她/);
  assert.match(group, LENGTH);
  assert.deepEqual(userPronouns("女性"), { third: "她", second: "妳" });
  assert.deepEqual(userPronouns("male"), { third: "他", second: "你" });
  assert.deepEqual(userPronouns("保密"), { third: "", second: "你" });
});

test("劇情 App 每輪提醒：第三人稱、照視角稱呼、配角心思跟著文風", () => {
  const second = buildStoryTurnReminder({ length: { minChars: 800, maxChars: 1500 }, charName: "陸聞川", userName: "小美", userGender: "女", perspective: "second", allowInner: true });
  assert.match(second, /第三人稱寫陸聞川/);
  assert.match(second, /一律寫「妳」/);
  assert.match(second, /也可以寫出他們的心思/);
  assert.match(second, /不編小美沒說、沒做、沒遇到的事/);
  assert.match(second, /<content> 裡的正文禁止少於 800 字，最多 1500 字[^\n]*$/);
  assert.ok(!/4–7 句/.test(second), "劇情篇幅照設定字數，不再寫死句數");
  const named = buildStoryTurnReminder({ length: { minChars: 800, maxChars: 1500 }, charName: "陸聞川", userName: "小美", userGender: "女", perspective: "username", allowInner: false });
  assert.match(named, /小美用名字或「她」稱呼/);
  assert.match(named, /同樣只寫看得見的/);
  assert.match(named, /禁止用「你」「妳」.*前文如果用「你」「妳」寫小美，這一段直接改過來，禁止跟著前文寫/);
  assert.doesNotMatch(second, /直接改過來/);
});

test("攻略本：每個世界與小說玩法都要第三人稱、篇幅變長、選項寫具體", () => {
  const brief = { character: { name: "陸聞川" } as never, userName: "小美", userGender: "女" };
  for (const game of [{ mode: "novel" as const }, ...["校園", "都市", "奇幻", "古風", "末日"].map(world => ({ mode: "world" as const, world }))]) {
    const rules = storyRules(brief, game);
    assert.match(rules, /第三人稱敘事/);
    assert.match(rules, /陸聞川用名字或他／她，不寫成「我」/);
    assert.match(rules, /一律寫「妳」/);
    assert.match(rules, /500～800 字/);
    assert.match(rules, /4–7 句/);
    assert.match(rules, /每個約 10～35 字/); assert.match(rules, /至少一個是普通、沒有曖昧的反應/); assert.match(rules, /禁止文藝腔、雙關和機智的回嘴/); assert.doesNotMatch(rules, /接受、試探、閃躲/);
    assert.ok(!/150～300/.test(rules));
  }
});

test("劇情正文：摘要不印在正文（沒摺疊 summary 的新會話也一樣），摘要照常取出", () => {
  const raw = "<content>陸聞川把茶杯擱在桌上。「早點回來。」</content>\n<summary>陸聞川在走廊上叮嚀了她。</summary>";
  const parsed = parseStoryResponse(raw, [], { summaryTag: "summary", foldTags: "think,thinking,story_status,story_theater" });
  assert.equal(parsed.summaryText, "陸聞川在走廊上叮嚀了她。");
  assert.ok(!parsed.renderedText.includes("調侃"));
  assert.ok(parsed.renderedText.includes("早點回來"));
  const custom = parseStoryResponse("正文。<recap>回顧</recap>", [], { summaryTag: "recap" });
  assert.equal(custom.summaryText, "回顧");
  assert.ok(!custom.renderedText.includes("回顧"));
  assert.equal(stripStorySummary("a<summary>x</summary>b"), "ab");
});

test("劇情正文：空的狀態列／小劇場不顯示，有內容才顯示", () => {
  assert.ok(isBlankStoryTail(""));
  assert.ok(isBlankStoryTail("時間｜\n地點｜"));
  assert.ok(isBlankStoryTail("  （無）  "));
  assert.ok(isBlankStoryTail("<div></div><!-- x -->"));
  assert.ok(!isBlankStoryTail("時間｜夜晚  地點｜窗邊"));
  assert.ok(!isBlankStoryTail("片尾彩蛋｜如果那一刻被拍成照片。"));
  const out = parseStoryResponse("<content>正文</content><story_status>時間｜\n地點｜</story_status><story_theater>無</story_theater>", []).renderedText;
  assert.ok(!out.includes("RHR-FOLD"), out);
  const kept = parseStoryResponse("<content>正文</content><story_status>時間｜夜晚</story_status>", []).renderedText;
  assert.ok(kept.includes("<!--RHR-FOLD:story_status-->"));
});

test("小說體上色：一行一段，引號裡是對白，其餘是旁白", () => {
  const paras = splitProse("窗外下著雨。\n\n他抬眼：「早點回來。」又低頭。\n“好。”");
  assert.equal(paras.length, 3);
  assert.deepEqual(paras[1], [
    { text: "他抬眼：", dialogue: false },
    { text: "「早點回來。」", dialogue: true },
    { text: "又低頭。", dialogue: false },
  ]);
  assert.deepEqual(paras[2], [{ text: "“好。”", dialogue: true }]);
});

test("線下分段：單換行也算分段（不再多出整行空白）；HTML、表格、清單、雙語區塊照原樣", () => {
  assert.deepEqual(splitProseLines("他把外套搭在椅背上。\n「回來了？」\n「嗯。」"), ["他把外套搭在椅背上。", "「回來了？」", "「嗯。」"]);
  for (const keep of ["<div>\n<b>x</b>\n</div>", "| a | b |\n|---|---|", "- 一\n- 二", "Hello|你好\nBye|再見"]) {
    assert.deepEqual(splitProseLines(keep), [keep]);
  }
});
