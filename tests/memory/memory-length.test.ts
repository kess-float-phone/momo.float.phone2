// 重要的事寫長：新預設的長度照重要度，還在用舊預設的自動換新，自訂的不動；長的存得進、讀得出全文、放得進每次讀取的預算。假模型。
import test from "node:test";
import assert from "node:assert/strict";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { DEFAULT_MEMORY_CONFIG, DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { PAST_PROMPTS } from "../../lib/memory-prompt-history";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { estimateTokens } from "../../lib/token-counter";
import { kvSet } from "../../lib/kv-db";

const LEGACY_SHORT_SUMMARIZATION_PROMPT = PAST_PROMPTS.filter(item => item.kind === "summary" && /每條 20-80 字/.test(item.text)).at(-1)!.text;
const chat = (sid: string) => ["我考上了", "真的嗎", "真的！第一個就跟你說", "我好高興"].forEach((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(Date.now() - 60_000 + i * 1000).toISOString() } as never));

test("舊預設換新、自訂的不動", () => {
  const save = (summarizationPrompt: string) => kvSet("ai_phone_memory_config_v1", JSON.stringify({ ...DEFAULT_MEMORY_CONFIG, promptsRound: undefined, summarizationPrompt }));
  save(LEGACY_SHORT_SUMMARIZATION_PROMPT);
  assert.equal(loadMemoryConfig().summarizationPrompt, DEFAULT_SUMMARIZATION_PROMPT);
  save(`${LEGACY_SHORT_SUMMARIZATION_PROMPT}\n- 我自己加的`);
  assert.match(loadMemoryConfig().summarizationPrompt!, /每條 20-80 字[\s\S]*我自己加的/);
  assert.match(DEFAULT_SUMMARIZATION_PROMPT, /1 到 3 寫 20-80 字[^\n]*4 寫 60-140 字[^\n]*5 寫 100-200 字/);
  assert.equal(DEFAULT_SUMMARIZATION_PROMPT.split("\n").filter(line => !LEGACY_SHORT_SUMMARIZATION_PROMPT.includes(line)).length, 2, "只改長度那條");
});

test("重要度 1、4、5：送出、解析、存檔都完整，次數一樣", async () => {
  const { id, sid } = newChar({}, { autoBuildCoreEnabled: false, summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT });
  chat(sid);
  const contents = ["她下午喝了一杯奶茶。", "她考試前一直說緊張，我陪她複習到很晚，她說有我在就不怕。".repeat(4).slice(0, 138), "她考上了，第一個就跟我說。我盯著那行字看了很久，心裡一直在笑，後來跟她約好週末去吃火鍋慶祝。".repeat(4).slice(0, 198)];
  setModel(() => JSON.stringify([1, 4, 5].map((importance, i) => ({ content: contents[i], importance, category: "daily", tags: [], room: "recent", mood: "calm", pin_days: 0 }))));
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /5 寫 100-200 字/);
  assert.deepEqual((await loadMemoryEntries(id)).map(entry => entry.content).sort(), [...contents].sort());
});

test("20 條都寫滿 200 字，還放得進每次讀取的預算", () => {
  const cost = estimateTokens("她考上了，第一個就跟我說。".repeat(20).slice(0, 200)) * DEFAULT_MEMORY_CONFIG.longTermRecallLimit!;
  assert.ok(cost <= DEFAULT_MEMORY_CONFIG.longTermTokenBudget, String(cost));
});
