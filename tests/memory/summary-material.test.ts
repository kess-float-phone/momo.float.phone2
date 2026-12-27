// 自訂提示詞漏放材料時照樣送得到；真的沒帶到就不送、不推進度；預設提示詞送的跟以前一樣（假模型）
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { getLastCoreSummarizedTimestamp, getLastSummarizedTimestamp } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { DEFAULT_CORE_MEMORY_PROMPT, DEFAULT_SUMMARIZATION_PROMPT, NO_MATERIAL_MESSAGE } from "../../lib/memory-types";

const talk = (sid: string) => ["北港那班船改到週五", "藍風車還在嗎", "在，我收著", "那週五見", "好", "記得帶票"].forEach((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(Date.now() - (60 - i) * 60_000).toISOString() } as never));
const count = (text: string, word: string) => text.split(word).length - 1;

for (const [name, prompt] of [
  ["沒放 {{events}}", "【渡輪簿】你是{{char}}，只記約定。只回 JSON 陣列，附 content 和 importance。"],
  ["放了 {{events}}", "【渡輪簿】你是{{char}}。\n{{events}}\n只回 JSON 陣列，附 content 和 importance。"],
  ["預設", ""],
] as const) test(`長期整理（${name}）：聊天只送一份，整理完才推進度`, async () => {
  const { id, sid } = newChar({}, { summarizationPrompt: prompt, summarizationEventInterval: 100 });
  talk(sid);
  setModel(() => JSON.stringify([{ content: "週五搭北港那班船", importance: 4 }]));
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  const sent = calls.filter(text => kind(text) === "sum");
  assert.equal(sent.length, 1);
  assert.equal(count(sent[0], "北港那班船改到週五"), 1);
  assert.equal(count(sent[0], "這次要整理的事件記錄"), name === "沒放 {{events}}" ? 1 : 0);
  assert.ok(getLastSummarizedTimestamp(id));
});

for (const [name, prompt] of [
  ["都沒放", "【核心記憶整理助手】你是{{char}}。寫成一段長久不變的回憶。"],
  ["只放 {{previousCore}}", "【核心記憶整理助手】你是{{char}}。原本的：{{previousCore}}。寫成一段回憶。"],
  ["放舊的 {{longTermMemories}}", "【核心記憶整理助手】你是{{char}}。{{longTermMemories}}"],
  ["預設", ""],
] as const) test(`核心提煉（${name}）：新增的長期記憶只送一份`, async () => {
  const { id } = newChar({}, { coreMemoryPrompt: prompt });
  await put(id, `${id}_a`, "她怕打雷，雷雨夜要留燈"); await put(id, `${id}_b`, "約好每年五月去看海");
  setModel(text => kind(text) === "cog" ? "[]" : "我記得她怕打雷。");
  assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
  const sent = calls.filter(text => kind(text) !== "cog");
  assert.equal(sent.length, 1);
  assert.equal(count(sent[0], "雷雨夜要留燈"), 1);
  assert.ok(getLastCoreSummarizedTimestamp(id));
});

test("預設提示詞本身就有放材料的位置；沒帶到材料時的說明看得懂", () => {
  assert.match(DEFAULT_SUMMARIZATION_PROMPT, /\{\{events\}\}/); assert.match(DEFAULT_CORE_MEMORY_PROMPT, /\{\{events\}\}/);
  assert.match(NO_MATERIAL_MESSAGE, /先沒有送出[^]*恢復預設/);
});
