import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanWakeStory, parseDreamOutput } from "../../lib/dream-theatre";
import { dreamWakeRules } from "../../lib/dream-wake";
import { buildDreamStoryMessages, isDreamStoryEnded, newDreamStory, type DreamStory } from "../../lib/dream-story";

const wakeProse = "鬧鐘響第三次的時候，夏以晝才睜開眼睛。窗簾縫裡的光已經很亮了，他盯著天花板看了好一會兒，那片海和那盞燈還留在眼皮底下，像剛熄掉的菸。\n他坐起來，摸到床頭的手機，螢幕上只有排班表的提醒。原來是夢。他低聲笑了一下，去浴室洗了把冷水臉，鏡子裡的人眼睛還帶著一點沒散的霧。";

test("偷看一場夢：【醒來後】之後整段收成醒來段落，情緒標籤寫在前後都收", () => {
  const raw = ["【詩】海／燈／門", "【字幕】走吧", "【記憶】一扇打不開的門", "【醒來】惆悵｜什麼都記不清了", "【醒來後】", wakeProse].join("\n");
  const r = parseDreamOutput(raw);
  assert.equal(r.fragments.length, 3);
  assert.equal(r.wake.label, "惆悵");
  assert.match(r.wakeStory ?? "", /原來是夢/);
  assert.match(r.wakeStory ?? "", /\n/);

  const late = parseDreamOutput(["【詩】海", "【字幕】走吧", "【記憶】門", "【醒來後】", wakeProse, "【醒來】有點想你｜他還記得那盞燈"].join("\n"));
  assert.equal(late.wake.label, "有點想你");
  assert.doesNotMatch(late.wakeStory ?? "", /有點想你/);

  const none = parseDreamOutput(["【詩】海", "【字幕】走吧", "【記憶】門", "【醒來】惆悵｜嗯"].join("\n"));
  assert.equal(none.wakeStory, undefined);
});

test("醒來段落太短不算，太長截在句尾", () => {
  assert.equal(cleanWakeStory("醒了。"), "");
  const long = cleanWakeStory("他醒了。".repeat(400));
  assert.ok(long.length <= 800);
  assert.ok(long.endsWith("。"));
});

test("醒來規則：她不在身邊、不替她編事、照真實此刻、不引用聊天；以為是真的會寫出落差", () => {
  const rules = dreamWakeRules({ char: "夏以晝", user: "小美" }, false).join("\n");
  assert.match(rules, /300～500 字/);
  assert.match(rules, /小美不在身邊/);
  assert.match(rules, /不要寫小美出現/);
  assert.match(rules, /你醒來的此刻/);
  assert.match(rules, /不引用聊天原句/);
  assert.match(rules, /才發現原來是夢/);
  assert.match(dreamWakeRules({ char: "夏以晝", user: "小美" }, true).join("\n"), /果然是夢/);
});

test("寫一場夢：醒來這一輪帶真實此刻與醒來規則；醒了就算結束", () => {
  const story: DreamStory = { ...newDreamStory("c1", "海邊", "inner", false), turns: [{ role: "char", text: "海很安靜。", at: 1 }] };
  const msgs = buildDreamStoryMessages({ name: "夏以晝", userName: "小美", realWorld: "", wakeReality: "### 你醒來的此刻\n- 你醒來的時間：12月24日07:10" }, story, { kind: "wake" });
  const last = msgs[msgs.length - 1];
  assert.equal(last.role, "user");
  assert.match(last.content, /這場夢到這裡結束了/);
  assert.match(last.content, /07:10/);
  assert.match(last.content, /小美不在身邊/);
  assert.equal(isDreamStoryEnded(story), false);
  assert.equal(isDreamStoryEnded({ ...story, turns: [...story.turns, { role: "wake", text: wakeProse, at: 2 }] }), true);
});

test("介面：寫一場夢有「醒來」按鈕，醒了收起輸入列；偷看一場夢最後播醒來段落", () => {
  const writer = readFileSync("components/dreams/dream-writer.tsx", "utf8");
  assert.match(writer, /run\(\{ kind: "wake" \}\)/);
  assert.match(writer, /started && !ended/);
  const theatre = readFileSync("components/dreams/dream-theatre.tsx", "utf8");
  assert.match(theatre, /dream-wake-story/);
  assert.match(readFileSync("lib/dream-theatre.ts", "utf8"), /【醒來後】/);
});

test("寫一場夢：世界書關鍵字也比對夢裡正在寫的內容", () => {
  assert.match(readFileSync("lib/dream-theatre.ts", "utf8"), /longTermText, extraScan\]/);
  assert.match(readFileSync("lib/dream-story.ts", "utf8"), /loadDreamContext\(story\.characterId, dreamScan\)/);
});

test("寫一場夢：內心和動作給不同的比重與寫法，最後一則再提醒一次（世界書蓋不過）", () => {
  const base = { ...newDreamStory("c1", "海邊", "inner", false), turns: [{ role: "char" as const, text: "海很安靜。", at: 1 }] };
  const ctx = { name: "夏以晝", userName: "小美", realWorld: "" };
  for (const action of [{ kind: "start" as const }, { kind: "continue" as const }, { kind: "user" as const, text: "「你在想什麼？」" }]) {
    const inner = buildDreamStoryMessages(ctx, action.kind === "start" ? { ...base, turns: [] } : base, action);
    const sys = inner[0].content;
    assert.match(sys, /這場夢側重內心/);
    assert.match(sys, /心理活動要佔全文一半左右/);
    assert.doesNotMatch(sys, /這場夢側重看得見的/);
    const last = inner[inner.length - 1];
    assert.equal(last.role, "user");
    assert.match(last.content, /側重夏以晝的內心/);

    const action2 = buildDreamStoryMessages(ctx, { ...(action.kind === "start" ? { ...base, turns: [] } : base), style: "action" }, action);
    assert.match(action2[0].content, /這場夢側重看得見的/);
    assert.match(action2[action2.length - 1].content, /內心只用一兩句點到/);
  }
});

test("寫一場夢被切斷：認得長度／安全過濾，接著寫從斷點接回同一段", async () => {
  const { dreamCutReason, joinResume } = await import("../../lib/dream-story");
  assert.equal(dreamCutReason("MAX_TOKENS"), "length");
  assert.equal(dreamCutReason("length"), "length");
  assert.equal(dreamCutReason("SAFETY"), "gemini_safety");
  assert.equal(dreamCutReason("RECITATION"), "other");
  assert.equal(dreamCutReason("STOP"), undefined);
  assert.equal(dreamCutReason("end_turn"), undefined);
  assert.equal(dreamCutReason(undefined), undefined);
  assert.equal(joinResume("他伸手連同她那", "她那把傘一起收進懷裡。"), "他伸手連同她那把傘一起收進懷裡。");
  assert.equal(joinResume("海很安靜。", "他回頭。"), "海很安靜。\n他回頭。");

  const story: DreamStory = { ...newDreamStory("c1", "", "inner", false), turns: [{ role: "char", text: "他伸手連同她那", at: 1, cut: "length" }] };
  const msgs = buildDreamStoryMessages({ name: "夏以晝", userName: "小美", realWorld: "" }, story, { kind: "resume" });
  assert.equal(msgs[msgs.length - 2].role, "assistant");
  assert.match(msgs[msgs.length - 1].content, /從斷掉的地方直接接下去/);
  assert.match(msgs[msgs.length - 1].content, /連同她那/);
  const src = readFileSync("lib/dream-story.ts", "utf8");
  assert.doesNotMatch(src, /max_tokens: 4096/);
  assert.match(readFileSync("components/dreams/dream-writer.tsx", "utf8"), /run\(\{ kind: "resume" \}\)/);
});

test("偷看一場夢也有內心／動作，跟寫一場夢共用上次選的", async () => {
  const { DREAM_PEEK_STYLE_FOCUS } = await import("../../lib/dream-theatre");
  assert.match(DREAM_PEEK_STYLE_FOCUS.inner.join(""), /一半以上的片段是你心裡的東西/);
  assert.match(DREAM_PEEK_STYLE_FOCUS.action.join(""), /內心獨白只佔一兩個片段/);
  const theatre = readFileSync("lib/dream-theatre.ts", "utf8");
  assert.match(theatre, /\.\.\.DREAM_PEEK_STYLE_FOCUS\[style\]/);
  assert.match(theatre, /DREAM_PEEK_WAKE_FOCUS\[style\]/);
  const ui = readFileSync("components/dreams/dream-theatre.tsx", "utf8");
  assert.match(ui, /generateDream\(characterId, style\)/);
  assert.match(ui, /saveDreamStyle\(next\)/);
  assert.match(readFileSync("components/dreams/dream-writer.tsx", "utf8"), /initial\?\.style \?\? loadDreamStyle\(\)/);
});
