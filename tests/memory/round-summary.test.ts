// 線下（私聊、群聊）和劇情每輪的摘要寫細一點：舊預設送出前換新、自訂的不動、進記憶最多 800 字停在句尾、次數不變。假模型。
import test from "node:test";
import assert from "node:assert/strict";
import { fakeModel, setupLongStory } from "./helpers/long-story";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText } from "../../lib/preset-factory-compat";
import { appendChatOfflineTurn, loadChatOfflineProjectionEntries, parseOfflineResponse } from "../../lib/chat-offline-storage";
import { clipAtSentence, LEGACY_ROUND_SUMMARY_RULES, missingSummaryRequest, ROUND_SUMMARY_MAX, roundSummaryDetail } from "../../lib/round-summary";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
const LONG = "他們在河堤走了一段，約好星期六早上九點在車站碰面，她說怕黑，他答應以後都走外側。".repeat(10);

test("出廠三個地方都用同一套要求，正文篇幅不縮；存著的舊預設逐字換新，改過的不動", () => {
  for (const id of ["chat_offline_format", "group_chat_offline_format", "story_output_format"]) {
    const text = factory(id);
    assert.match(text, /有事的約 150～400 字/, id);
    assert.match(text, /禁止替\{\{user\}\}補想法或感受/, id);
    assert.match(text, /正文的篇幅不因此縮短/, id);
    assert.doesNotMatch(text, /必須簡潔、事實化|保持簡潔，概括/, id);
    assert.equal(adaptPresetFactoryText(text), adaptPresetFactoryText(adaptPresetFactoryText(text)), "重跑不會再變");
  }
  for (const [legacy, fresh] of LEGACY_ROUND_SUMMARY_RULES) {
    assert.equal(adaptPresetFactoryText(`開頭\n${legacy}\n結尾`), `開頭\n${fresh}\n結尾`);
    assert.equal(adaptPresetFactoryText(`${legacy.slice(0, -3)}我改過`), `${legacy.slice(0, -3)}我改過`);
  }
  assert.match(factory("chat_offline_format"), /正文照寫法不寫出來的感受，只寫在這裡/);
  assert.doesNotMatch(factory("group_chat_offline_format"), /只寫在這裡/, "群聊每個成員都會讀到，不寫別人看不出來的");
});

test("超過 800 字：最後一句寫完再停，放寬到 1200；那句太長就退前一個句尾；整段沒有句尾才照字數切", () => {
  const a = `${"甲".repeat(358)}。`, b = `${"乙".repeat(482)}。`;
  assert.equal(clipAtSentence(a + b), a + b, "842 字的那份整段都在");
  assert.equal(clipAtSentence(a + b + "後來更正了。"), a + b);
  assert.equal(clipAtSentence(`${a}${"丙".repeat(900)}。`), a, "跨過去的那句要到 1200 以後才完");
  assert.equal(clipAtSentence(`${"丁".repeat(810)}。」她說。`), `${"丁".repeat(810)}。」`);
  assert.equal(clipAtSentence("戊".repeat(2000)), `${"戊".repeat(800)}…`);
});

test("進記憶：800 字以內整段，超過停在句尾；沒有摘要不進記憶", async () => {
  const [c] = await setupLongStory();
  const { createOrGetSession } = await import("../../lib/chat-storage");
  const session = createOrGetSession(c.id);
  const save = (summary: string) => appendChatOfflineTurn({ sessionId: session.id, userContent: "走吧", assistantContent: "正文", summary, summaryTag: "summary" });
  const mid = `${LONG.repeat(2).slice(0, 640)}她最後笑了`, over = LONG.repeat(4);
  save(mid); save(over); save("");
  const entries = loadChatOfflineProjectionEntries(c.id).map(entry => entry.content);
  assert.equal(entries.length, 2);
  assert.ok(entries.some(text => text.endsWith(mid)), "500 字以後的也留著");
  const clipped = entries.find(text => !text.endsWith(mid))!;
  assert.ok(clipped.endsWith("。") && clipped.length > 700 && clipped.length < ROUND_SUMMARY_MAX + 40);
  assert.equal(clipAtSentence("沒有句尾".repeat(300)).length, ROUND_SUMMARY_MAX + 1);
});

test("私聊線下、劇情：從送出、解析、存檔到讀進長期整理都完整；自訂標籤照用；次數一樣", async t => {
  const [c] = await setupLongStory();
  const { createOrGetSession } = await import("../../lib/chat-storage");
  const { generateOfflineChatCompletion } = await import("../../lib/chat-engine");
  const { buildOfflinePromptHistory } = await import("../../lib/offline-prompt-builder");
  const { loadNativeTimeline } = await import("../../lib/short-term-assembler");
  const session = createOrGetSession(c.id);
  const log = fakeModel(t, () => `<content>他沒說什麼。</content>\n<summary>${LONG.slice(0, 380)}</summary>`);
  const result = await generateOfflineChatCompletion(session, buildOfflinePromptHistory(session, [], "走吧"));
  assert.equal(log.calls, 1);
  assert.equal(result.content, "他沒說什麼。", "摘要不會跑到正文");
  assert.equal(result.summary, LONG.slice(0, 380));
  assert.ok(log.sent.some(m => m.content.includes("有事的約 150～400 字")));
  appendChatOfflineTurn({ sessionId: session.id, userContent: "走吧", assistantContent: result.content, summary: result.summary, summaryTag: result.summaryTag });
  assert.ok(loadNativeTimeline(c.id).some(entry => entry.content.includes(LONG.slice(0, 380))));
  assert.equal(parseOfflineResponse(`<content>正文</content><回顧>${LONG}</回顧>`, "回顧").summary, LONG);
});

test("漏寫摘要的補提用同一套要求，沒有留下巨集", () => {
  const text = missingSummaryRequest("回顧", "阿澈", "小滿");
  assert.ok(text.includes(roundSummaryDetail("阿澈當下的感受", "小滿")) && text.includes("<回顧>"));
  assert.doesNotMatch(text + missingSummaryRequest("summary", null, "使用者"), /\{\{/);
});
