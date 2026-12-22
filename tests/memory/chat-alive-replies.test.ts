import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildRhythmHint } from "../../lib/chat-rhythm";
import {
  adaptOfflineFormatRules,
  OFFLINE_CONTENT_RULE,
  OFFLINE_FOCUS_HINTS,
  OFFLINE_NOVEL_MARKER,
  OFFLINE_WRITING_RULES,
  pickOfflineFocusHint,
} from "../../lib/chat-offline-bridge";
import {
  adaptChatOutputRules,
  adaptFactoryTone,
  CHAT_IMMERSION_LINE,
  CHAT_RESPOND_RULE,
  LEGACY_CHAT_FLEXIBLE_RULE,
  LEGACY_CHAT_FULL_EXAMPLE,
  LEGACY_CHAT_IMMERSION_LINE,
  LEGACY_CHAT_NO_REPETITION_RULE,
  LEGACY_CHAT_TIMING_RULE,
  missingChatRules,
} from "../../lib/chat-alive";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const u = (content: string) => ({ role: "user", content });
const a = (content: string) => ({ role: "assistant", content });

// ── 此刻的節奏 ──

test("節奏：對方這輪突然變短、語氣平下來，最多給兩點", () => {
  const history = [
    u("今天超開心！！主管請我們吃了一頓超好吃的燒肉哈哈哈"), a("好"),
    u("而且下午還提早下班～我去逛了好久的書店，買了兩本新書！"), a("嗯"),
    u("晚上想說要不要一起看電影！你最近有想看的嗎～"), a("有"),
    u("喔"),
  ];
  const hint = buildRhythmHint(history, "沈星回");
  assert.match(hint, /^### 此刻的節奏/);
  assert.match(hint, /回得明顯比前面短/);
  assert.match(hint, /語氣明顯平下來/);
  assert.equal(hint.split("\n").filter(l => l.startsWith("- ")).length, 2);
  assert.match(hint, /照沈星回自己的性格/);
});

test("節奏：連發好幾則、長很多時提醒；最多兩點", () => {
  const history = [
    u("在幹嘛"), a("剛到家"),
    u("好喔"), a("你呢"),
    u("我也剛到"), a("嗯"),
    u("跟你說今天公司發生一件超扯的事情"), u("我們組長把整份報告的檔案都刪掉了然後說是實習生弄的"), u("結果監視器拍到是他自己"), u("全辦公室都安靜了"),
  ];
  const hint = buildRhythmHint(history);
  const points = hint.split("\n").filter(l => l.startsWith("- "));
  assert.equal(points.length, 2);
  assert.ok(points.some(p => p.includes("長很多")));
  assert.ok(points.some(p => p.includes("連發")));
});

test("節奏：沒有明顯變化、前面輪數不夠、最新一則是助手時都不給", () => {
  const steady = [u("今天好冷"), a("嗯"), u("外面在下雨"), a("帶傘"), u("有帶啦"), a("好"), u("等等要去超市")];
  assert.equal(buildRhythmHint(steady), "");
  assert.equal(buildRhythmHint([u("hi"), a("嗯"), u("喔")]), "");
  assert.equal(buildRhythmHint([...steady, a("去吧")]), "");
});

// ── 線下描寫切入點 ──

test("線下切入點：依亂數挑一條，名字代入，不留佔位符", () => {
  const seen = new Set<string>();
  OFFLINE_FOCUS_HINTS.forEach((_, i) => {
    const r = (i + 0.5) / OFFLINE_FOCUS_HINTS.length;
    const line = pickOfflineFocusHint("沈星回", "小安", () => r);
    assert.match(line, /^這一輪的描寫切入點/);
    assert.ok(!/\{char\}|\{user\}/.test(line));
    seen.add(line);
  });
  assert.equal(seen.size, OFFLINE_FOCUS_HINTS.length);
  // 邊界：亂數回 0 與接近 1 都落在清單內
  assert.ok(pickOfflineFocusHint("A", "B", () => 0).length > 0);
  assert.ok(pickOfflineFocusHint("A", "B", () => 0.9999999).length > 0);
});

// ── 出廠內容換新、改過的保留 ──

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;

test("線下：出廠內容換成小說筆法，寫作規則不再重複兩份", () => {
  const out = adaptOfflineFormatRules("chat_offline_format", factory("chat_offline_format"), undefined, false);
  assert.ok(out.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(!out.includes(OFFLINE_CONTENT_RULE));
  assert.ok(!out.includes(OFFLINE_WRITING_RULES[2]), "少套話改成正面寫法");
  assert.equal(out.split("**不代寫{{user}}**").length - 1, 1);
  assert.match(out, /600–1000 字/);
  // <content>／摘要格式不變
  assert.match(out, /必須只輸出兩個 XML 欄位：<content> 和 <\{\{offlineSummaryTag\}\}>/);
});

test("線下：本體照原本的規則，不套小說筆法", () => {
  const raw = factory("chat_offline_format");
  const out = adaptOfflineFormatRules("chat_offline_format", raw, undefined, true);
  assert.ok(!out.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(out.includes(OFFLINE_CONTENT_RULE));
  assert.ok(out.includes(OFFLINE_WRITING_RULES[2]));
  assert.equal(out, raw);
});

test("線下：使用者改過字數行就整段不動", () => {
  const custom = factory("chat_offline_format").replace(OFFLINE_CONTENT_RULE, "- <content> 每輪 100 字以內，簡短就好。");
  const out = adaptOfflineFormatRules("chat_offline_format", custom, undefined, false);
  assert.ok(!out.includes(OFFLINE_NOVEL_MARKER));
  assert.ok(out.includes("- <content> 每輪 100 字以內，簡短就好。"));
  assert.ok(out.includes(OFFLINE_WRITING_RULES[2]));
});

test("私聊：出廠與舊版原文換新，改過的行原樣保留", () => {
  const legacy = [
    "<chat_output_format>",
    LEGACY_CHAT_FLEXIBLE_RULE,
    LEGACY_CHAT_NO_REPETITION_RULE,
    LEGACY_CHAT_TIMING_RULE,
    "</chat_output_format>",
  ].join("\n");
  const upgraded = adaptChatOutputRules("chat_output_format", legacy, false);
  assert.ok(upgraded.includes(CHAT_RESPOND_RULE));
  assert.ok(!/Flexible Response|No Repetition|\*\*Timing\*\*/.test(upgraded));

  const customFlexible = "- **Flexible Response**: 我自己寫的版本，不要動。";
  const custom = legacy.replace(LEGACY_CHAT_FLEXIBLE_RULE, customFlexible);
  const kept = adaptChatOutputRules("chat_output_format", custom, false);
  assert.ok(kept.includes(customFlexible));
  assert.ok(!kept.includes(CHAT_RESPOND_RULE));
  // 改過的預設可以自己按「加進去」補上接話
  assert.ok(missingChatRules(custom).includes(CHAT_RESPOND_RULE));

  assert.equal(adaptFactoryTone(LEGACY_CHAT_IMMERSION_LINE), CHAT_IMMERSION_LINE);
  const customImmersion = LEGACY_CHAT_IMMERSION_LINE.replace("大部分1-4句話", "大部分1-2句話");
  assert.equal(adaptFactoryTone(customImmersion), customImmersion);
  assert.ok(!adaptFactoryTone(LEGACY_CHAT_FULL_EXAMPLE).includes("怎麼才回我"));
});

test("出廠預設不再含舊版原文（新使用者直接拿到新版）", () => {
  const all = createBuiltinPreset().prompts.map(p => p.content).join("\n");
  for (const old of [LEGACY_CHAT_IMMERSION_LINE, LEGACY_CHAT_FLEXIBLE_RULE, LEGACY_CHAT_NO_REPETITION_RULE, LEGACY_CHAT_TIMING_RULE, LEGACY_CHAT_FULL_EXAMPLE, "線上下談起"]) {
    assert.ok(!all.includes(old), old.slice(0, 20));
  }
  assert.deepEqual(missingChatRules(factory("chat_output_format")), []);
});

test("完整示例：有沒有表情包，每則訊息都用空行分開", async () => {
  const { MacroEngine, postProcessTrim } = await import("../../lib/macro-engine");
  const { CHAT_FULL_EXAMPLE } = await import("../../lib/chat-alive");
  const render = (sticker: string) => {
    const engine = new MacroEngine("沈星回", "小安");
    engine.customStickerExample = sticker;
    return postProcessTrim(engine.expand(`${CHAT_FULL_EXAMPLE}\n</chat_output_format>`)).trim();
  };
  const bubbles = (text: string) => text.split("\n</chat_output_format>")[0].split("\n").slice(2).join("\n").split(/\n\n+/);

  const without = render("");
  assert.ok(!without.includes("\x00"));
  assert.deepEqual(bubbles(without), ["剛把手上的事弄完", "😮‍💨", "樓下那家麵店今天居然沒開"]);

  const withSticker = render("[表情包:小貓疑惑]");
  assert.deepEqual(bubbles(withSticker), ["剛把手上的事弄完", "😮‍💨", "[表情包:小貓疑惑]", "樓下那家麵店今天居然沒開"]);

  // 間隔巨集在開頭或結尾時整個拿掉，不留多餘空行
  const edge = new MacroEngine("A", "B");
  assert.equal(postProcessTrim(edge.expand("{{stickerExample}}\n\n甲\n\n{{stickerExample}}")), "甲");
});
