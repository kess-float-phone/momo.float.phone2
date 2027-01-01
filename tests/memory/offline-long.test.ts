// 線下長局（30 輪）：私聊線下與圍觀群線下，走真正的歷史組法。假模型，只驗送出去的內容。
import test from "node:test";
import assert from "node:assert/strict";
import { dumpSent, fakeModel, setupLongStory, storyEnd, storyProse, storySummary } from "./helpers/long-story";
import { estimateTokens } from "../../lib/token-counter";
import type { ChatOfflineTurn } from "../../lib/chat-offline-storage";

const stamp = (n: number) => new Date(Date.now() - (60 - n) * 60_000).toISOString();
const raw = (i: number) => `<content>\n${storyProse(i, "阿澈", 24)}\n</content>\n<summary>\n${storySummary(i)}\n</summary>`;

test("私聊線下 30 輪：結尾完整、第 1 輪的事還在、用過的描述列出來、不超過範圍", async t => {
  const [c] = await setupLongStory();
  const { createOrGetSession } = await import("../../lib/chat-storage");
  const { generateOfflineChatCompletion } = await import("../../lib/chat-engine");
  const { buildOfflinePromptHistory } = await import("../../lib/offline-prompt-builder");
  const { loadMemoryConfig } = await import("../../lib/memory-storage");
  const budget = loadMemoryConfig().shortTermTokenBudget;
  const session = createOrGetSession(c.id);
  let round = 0;
  const log = fakeModel(t, () => raw(round));
  const turns: ChatOfflineTurn[] = [];
  for (round = 1; round <= 30; round += 1) {
    const words = round % 7 === 0 ? "繼續" : `「第${round}輪，走這邊」我拉著他換了方向`;
    const result = await generateOfflineChatCompletion(session, buildOfflinePromptHistory(session, turns, words));
    assert.equal(log.calls, round, "一輪只送一次");
    turns.push({ id: `t${round}`, sessionId: session.id, userContent: words, assistantContent: result.content, summary: result.summary, rawText: result.rawText, createdAt: stamp(round) } as never);
    if ([3, 15, 30].includes(round)) dumpSent(`線下-第${String(round).padStart(2, "0")}輪`, log.sent);
    if (round === 1) continue;
    const bodies = log.sent.filter(m => m.role === "assistant").map(m => m.content);
    bodies.forEach(body => assert.ok(turns.some(x => body.includes(x.assistantContent)), "前文原樣，結尾沒被切"));
    assert.ok(bodies.reduce((sum, body) => sum + estimateTokens(body), 0) <= budget);
    assert.ok(log.sent.some(m => m.content.includes("黃銅鑰匙")), `第 ${round} 輪還看得到第 1 輪的事`);
    const notes = log.sent.find(m => m.content.includes("【從這裡接】"))!.content;
    assert.ok(notes.includes(storyEnd(round - 1)));
    if (round > 5) { assert.match(notes, /禁止再用】[\s\S]*(?:把額頭抵在|一手撐住門框|左手還握著)/); assert.match(notes, /特徵[^\n]*右臂/); }
    if (words === "繼續") assert.match(notes, /由阿澈推進/); else assert.match(notes, /剛寫的這一步為準/);
    assert.match(log.sent[log.sent.length - 1].content, /這一輪的寫法（線下）/, "寫法提醒還是最後一則");
  }
  assert.ok(log.sent.some(m => m.content.includes("這次線下更早發生過的事")));
});

test("圍觀群線下：沒人打字時由成員推進，不提使用者", async t => {
  const members = await setupLongStory(["林澄"]);
  const { saveChatSessions, loadChatSessions } = await import("../../lib/chat-storage");
  const { generateGroupOfflineChatCompletion } = await import("../../lib/group-chat-engine");
  const { buildOfflinePromptHistory } = await import("../../lib/offline-prompt-builder");
  const session = { id: "lg", contactId: "group:lg", isGroup: true, groupName: "燈塔群", participantIds: members.map(m => m.id), isSpectator: true, unreadCount: 0, isPinned: false, updatedAt: "" };
  saveChatSessions([...loadChatSessions(), session as never]);
  const log = fakeModel(t, () => raw(7));
  const turns = Array.from({ length: 6 }, (_, i) => ({ id: `g${i}`, sessionId: "lg", userContent: "", assistantContent: storyProse(i + 1), summary: "", rawText: raw(i + 1), createdAt: stamp(i) }) as never);
  await generateGroupOfflineChatCompletion(session as never, buildOfflinePromptHistory(session as never, turns, ""));
  assert.equal(log.calls, 1);
  dumpSent("線下-圍觀群-第07輪", log.sent);
  const notes = log.sent.find(m => m.content.includes("【從這裡接】"))!.content;
  assert.match(notes, /由在場的成員推進】在場的成員照自己的心意帶著走/);
  assert.match(notes, /已經連續 6 次/);
  assert.doesNotMatch(notes, /小滿|兩人此刻/);
});
