// 整理過之後，最近 200 則原文照樣直接給他讀：私聊、群聊；沒整理過的照樣全部送；舊檔位存下的則數只換一次
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { kvGet, kvSet } from "../../lib/kv-db";
import { DEFAULT_MEMORY_CONFIG, DEFAULT_SUMMARIZED_RAW_TAIL } from "../../lib/memory-types";
import { loadMemoryConfig, saveMemoryConfig, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { prepareGroupShortTermContext, prepareShortTermContext } from "../../lib/short-term-assembler";
import { estimateTokens } from "../../lib/token-counter";
import { SummaryTierRow } from "../../components/memory/summary-tier-row";
import { renderToStaticMarkup } from "react-dom/server";
import React, { createElement } from "react";
(globalThis as { React?: unknown }).React = React;

const KEY = "ai_phone_memory_config_v1", MIN = 60_000, START = Date.now() - 3 * 86_400_000;
const at = (i: number) => new Date(START + i * MIN).toISOString();
/** 有長有短，平均四十個字 */
const line = (i: number) => `第${i}句`.padEnd(8 + (i * 13) % 64, "今天河堤的風很大我走回家才想起雨傘還放在店裡");
function talk(sid: string, count: number, more: (i: number) => object = () => ({}), text = line) {
  for (let i = 0; i < count; i += 1) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: text(i), createdAt: at(i), ...more(i) } as never);
}
const has = (sent: string, i: number) => sent.includes(`第${i}句`);

test("私聊：剛整理完，真的送出去的有最近 200 則，再早的不送；沒整理過的照樣全部送", async () => {
  const { id, sid } = newChar(); talk(sid, 320);
  const prompt = async () => JSON.stringify((await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages);
  const all = await prompt(); assert.ok(has(all, 0) && has(all, 319), "還沒整理過");
  setLastSummarizedTimestamp(id, at(319));
  const sent = await prompt();
  assert.deepEqual([has(sent, 119), has(sent, 120), has(sent, 319)], [false, true, true]);
  // 整理到一半：後面還沒整理的 250 則一則都不能少
  setLastSummarizedTimestamp(id, at(69));
  assert.deepEqual(prepareShortTermContext(id, "chat", { history: loadChatMessages(sid) }).truncatedHistory.length, 250);
});

test("預設的短期預算裝得下 200 則，還留得下別的 App 的近況", () => {
  const { id, sid } = newChar(); talk(sid, 320); setLastSummarizedTimestamp(id, at(319));
  const kept = prepareShortTermContext(id, "chat", { history: loadChatMessages(sid) }).truncatedHistory;
  assert.equal(kept.length, 200);
  const used = kept.reduce((sum, item) => sum + estimateTokens(item.content) + 4, 0);
  assert.ok(used < DEFAULT_MEMORY_CONFIG.shortTermTokenBudget / 2, `用了 ${used}`);
  // 每則都寫到 150 字也裝得下
  const long = newChar(); talk(long.sid, 320, undefined, i => `第${i}句`.padEnd(150, "今天河堤的風很大我走回家才想起雨傘還放在店裡")); setLastSummarizedTimestamp(long.id, at(319));
  assert.equal(prepareShortTermContext(long.id, "chat", { history: loadChatMessages(long.sid) }).truncatedHistory.length, 200);
});

test("群聊：也留最近 200 則；每個成員只看得到自己跟她的私聊", () => {
  const a = newChar(), b = `${a.id}b`, bs = `${a.sid}b`, gid = `${a.sid}g`;
  saveCharacters([...loadCharacters(), { ...loadCharacters().find(item => item.id === a.id)!, id: b, name: "小北" }]);
  saveChatSessions([...loadChatSessions(), { id: bs, contactId: b, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }, { id: gid, contactId: gid, isGroup: true, groupName: "晚餐", participantIds: [a.id, b], unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
  pushChatMessage({ sessionId: a.sid, role: "user", content: "只跟阿澈說的事", createdAt: at(300) } as never);
  pushChatMessage({ sessionId: bs, role: "user", content: "只跟小北說的事", createdAt: at(301) } as never);
  talk(gid, 320, i => i % 2 ? { senderCharacterId: i % 4 === 1 ? a.id : b, senderName: i % 4 === 1 ? "阿澈" : "小北" } : {});
  for (const id of [a.id, b]) setLastSummarizedTimestamp(id, at(400));
  const context = prepareGroupShortTermContext([a.id, b], loadChatMessages(gid), { userName: "小滿", excludeGroupSessionId: gid, currentGroupSessionId: gid });
  assert.deepEqual([context.truncatedHistory.length, context.truncatedHistory[0].content.startsWith("第120句")], [200, true]);
  const own = (id: string) => context.memberPrivate[id].entries.join("\n");
  assert.ok(own(a.id).includes("只跟阿澈說的事") && !own(a.id).includes("只跟小北說的事"));
  assert.ok(own(b).includes("只跟小北說的事") && !own(b).includes("只跟阿澈說的事"));
  assert.doesNotMatch(JSON.stringify([context.unifiedRecentItems, context.truncatedHistory]), /只跟(?:阿澈|小北)說的事/);
});

test("舊檔位存下的則數換成新預設，只換一次；整理間隔、自訂範圍、改過的預算都不動", () => {
  for (const [summarizedRawTail, summarizationEventInterval] of [[200, 100], [100, 50], [50, 20], [30, 100]]) {
    kvSet(KEY, JSON.stringify({ configVersion: 2, contextRangeMigrated: true, recallLimitMigrated: true, summarizedRawTail, summarizationEventInterval, skipSummarizedRaw: false, contextMessageLimit: 80, shortTermTokenBudget: 9000 }));
    const config = loadMemoryConfig();
    assert.deepEqual([config.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL, config.summarizationEventInterval, config.skipSummarizedRaw, config.contextMessageLimit, config.shortTermTokenBudget], [200, summarizationEventInterval, false, 80, 9000]);
    assert.equal("summarizedRawTail" in JSON.parse(kvGet(KEY)!), false, "存回去了");
  }
  saveMemoryConfig({ ...loadMemoryConfig(), summarizedRawTail: 60 });
  assert.equal(loadMemoryConfig().summarizedRawTail, 60, "換過之後再設的不動");
  saveMemoryConfig({ ...DEFAULT_MEMORY_CONFIG });
  assert.match(renderToStaticMarkup(createElement(SummaryTierRow, { config: loadMemoryConfig(), onPick() {}, onCustom() {} })), /每累積 100 則.*最近 200 則原文/);
});
