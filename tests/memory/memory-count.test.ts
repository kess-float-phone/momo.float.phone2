// 自動整理照「還沒整理的則數」觸發、失敗原因與冷卻、核心照條數、寫記憶的共用規則、jina 模型名、錯誤不露金鑰。假模型。
import test from "node:test";
import assert from "node:assert/strict";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { pushChatMessage, loadChatSessions, saveChatSessions } from "../../lib/chat-storage";
import { getLastSummarizedTimestamp, getSummaryDoneAt, incrementEventCounter, loadMemoryConfig, loadMemoryEntries, saveMemoryConfig, setLastCoreSummarizedTimestamp, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { maybeRunSummarization, runSummarizationPipeline } from "../../lib/memory-summarizer";
import { maybeRunCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { countPendingEvents } from "../../lib/memory-pending";
import { CORE_BACKOFF_KEY, SUMMARY_BACKOFF_KEY, backoffUntil, clearBackoff, inBackoff, loadBackoff } from "../../lib/memory-backoff";
import { DEFAULT_MEMORY_CONFIG, SUMMARY_TIERS } from "../../lib/memory-types";
import { MEMORY_WRITING_RULES } from "../../lib/plain-talk";
import { withoutSecrets } from "../../lib/plain-error";
import { jinaModelName } from "../../lib/memory-embedding";
import { deleteMemoryEntries } from "../../lib/memory-storage";

const T = Date.now() - 10 * 86_400_000;
let clock = T;
const say = (sid: string, n: number, role = "assistant", tag = "話") => { for (let i = 0; i < n; i += 1) pushChatMessage({ sessionId: sid, role, content: `${tag}${clock}`, createdAt: new Date(clock += 1000).toISOString() } as never); };
/** 一次來回：她一則、他 bubbles 則，照聊天引擎加兩次計數 */
const round = async (id: string, sid: string, bubbles: number) => { say(sid, 1, "user"); say(sid, bubbles); incrementEventCounter(id); incrementEventCounter(id); await maybeRunSummarization(id, "阿澈"); };
const sums = () => calls.filter(p => kind(p) === "sum").length;
const memory = (content: string, importance = 3) => JSON.stringify([{ content, importance }]);

test("新預設 100；一次回 1 個或 8 個泡泡，都照實際則數滿了才整理，不早也不拖", async () => {
  assert.equal(DEFAULT_MEMORY_CONFIG.summarizationEventInterval, 100);
  for (const every of SUMMARY_TIERS.map(tier => tier.every)) for (const bubbles of [1, 8]) {
    const { id, sid } = newChar({}, { autoSummarizeEnabled: true, summarizationEventInterval: every });
    setModel(() => "[]");
    let rounds = 0, before = 0;
    while (sums() === 0 && rounds < 200) { before = countPendingEvents(id); await round(id, sid, bubbles); rounds += 1; }
    assert.ok(before < every, `${every}/${bubbles}：沒滿不跑（${before}）`);
    assert.equal(rounds, Math.ceil(every / (bubbles + 1)), `${every}/${bubbles}`);
    assert.equal(countPendingEvents(id), 0);
    assert.ok(getSummaryDoneAt(id, "long"));
  }
});

test("私聊加群聊一起算；已經積著 236 則的，下一次回覆就補上，照原本的分批", async () => {
  const { id, sid } = newChar({}, { autoSummarizeEnabled: true, summarizationEventInterval: 100 });
  const gid = `${sid}_g`;
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  say(sid, 4); setLastSummarizedTimestamp(id, new Date(clock).toISOString());
  say(sid, 120); say(gid, 114, "user");
  assert.equal(countPendingEvents(id), 234);
  setModel(() => "[]");
  await round(id, sid, 1);
  assert.equal(sums(), 2, "236 則分兩批");
  assert.equal(countPendingEvents(id), 0);
});

test("連續失敗：記下原因、冷卻中不自動重跑，手動照樣能跑；成功後消失", async () => {
  const { id, sid } = newChar({}, { autoSummarizeEnabled: true, summarizationEventInterval: 20 });
  say(sid, 30);
  setModel(() => ({ status: 402 }));
  await round(id, sid, 1);
  assert.equal(calls.length, 1);
  const state = loadBackoff(SUMMARY_BACKOFF_KEY, id)!;
  assert.match(state.error!, /額度用完/);
  assert.ok(backoffUntil(state)! > Date.now());
  await round(id, sid, 1); await round(id, sid, 1);
  assert.equal(calls.length, 1, "冷卻中不打");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, false);
  assert.equal(calls.length, 2, "手動照樣跑");
  assert.equal(loadBackoff(SUMMARY_BACKOFF_KEY, id)!.failures, 2);
  setModel(() => "[]");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.equal(loadBackoff(SUMMARY_BACKOFF_KEY, id), undefined);
});

test("回覆被截斷：原因看得到；只整理了一部分也先冷卻，不會每則回覆都再打", async () => {
  const { id, sid } = newChar({}, { autoSummarizeEnabled: true, summarizationEventInterval: 100 });
  say(sid, 300);
  let n = 0;
  setModel(() => (n += 1) === 1 ? "[]" : { truncated: "[{" });
  await round(id, sid, 1);
  const state = loadBackoff(SUMMARY_BACKOFF_KEY, id)!;
  assert.match(state.error!, /截斷/);
  assert.ok(inBackoff(state, Date.now()));
  const used = calls.length;
  await round(id, sid, 8); await round(id, sid, 8);
  assert.equal(calls.length, used);
});

test("核心：照還沒提煉的條數跑，3 條不跑、5 條和 6 條會跑；刪掉就不算；失敗有原因也會冷卻", async () => {
  const setup = async (n: number) => {
    const { id } = newChar({}, { autoBuildCoreEnabled: true, coreSummarizationInterval: 5 });
    await put(id, `${id}_core`, "核心", { type: "core" });
    setLastCoreSummarizedTimestamp(id, new Date(T).toISOString());
    for (let i = 0; i < n; i += 1) await put(id, `${id}_${i}`, `第${i}件事`);
    return id;
  };
  for (const [n, runs] of [[3, 0], [5, 1], [6, 1]]) {
    const id = await setup(n);
    setModel(() => "新的核心");
    await maybeRunCoreMemoryPipeline(id, "阿澈");
    assert.equal(calls.filter(p => kind(p) === "core").length, runs, `${n} 條`);
    if (runs) assert.ok(getSummaryDoneAt(id, "core"));
  }
  const id = await setup(5);
  await deleteMemoryEntries([`${id}_0`]);
  setModel(() => "新的核心");
  await maybeRunCoreMemoryPipeline(id, "阿澈");
  assert.equal(calls.length, 0, "刪掉一條剩 4 條，不跑");
  await put(id, `${id}_x`, "手動新增的");
  setModel(() => ({ status: 500 }));
  await maybeRunCoreMemoryPipeline(id, "阿澈"); await maybeRunCoreMemoryPipeline(id, "阿澈");
  assert.equal(calls.length, 1, "失敗後冷卻");
  assert.match(loadBackoff(CORE_BACKOFF_KEY, id)!.error!, /暫時出錯/);
  clearBackoff(CORE_BACKOFF_KEY, id);
});

test("寫記憶的共用規則：長期、核心、常駐認知各一次，自訂提示詞也有，材料沒被刪", async () => {
  const once = (text: string) => text.split(MEMORY_WRITING_RULES.trim()).length - 1;
  const { id, sid } = newChar({}, { autoBuildCoreEnabled: true, coreSummarizationInterval: 1, summarizationPrompt: "我自己寫的：把 {{events}} 寫成 JSON 陣列" });
  for (const [role, text] of [["user", "二手市集的攤位抽到了，記得幫我搬那張木桌"], ["assistant", "行，我開車過去。"], ["assistant", "她多半在倉庫忙到忘記看手機"], ["user", "我昨天都在刷油漆"], ["user", "剛剛轉給你 300 元，下次換你請我"], ["assistant", "攤位費算我的。"]])
    pushChatMessage({ sessionId: sid, role, content: text, createdAt: new Date(clock += 1000).toISOString() } as never);
  setModel(p => kind(p) === "core" ? "核心" : kind(p) === "cog" ? "{}" : memory("他說會開車過來"));
  await runSummarizationPipeline(id, "阿澈");
  assert.deepEqual([...new Set(calls.map(once))], [1]);
  assert.ok(calls.some(p => kind(p) === "core") && calls.some(p => kind(p) === "cog"));
  const sum = calls.find(p => p.includes("我自己寫的"))!;
  for (const text of ["那張木桌", "忙到忘記看手機", "都在刷油漆", "300 元", "攤位費算我的"]) assert.ok(sum.includes(text), text);
  saveMemoryConfig({ ...loadMemoryConfig(), summarizationPrompt: DEFAULT_MEMORY_CONFIG.summarizationPrompt });
  assert.ok(getLastSummarizedTimestamp(id));
  assert.ok((await loadMemoryEntries(id)).length > 0);
});

test("事件盒整合與消化送出的內容也接了同一段", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["lib/memory-box-runner.ts", "lib/memory-digest.ts", "lib/memory-summarizer.ts", "lib/memory-cognition.ts", "lib/core-memory-builder.ts"]) {
    assert.equal(readFileSync(file, "utf8").replace(/^import .*$/gm, "").split("MEMORY_WRITING_RULES").length - 1, 1, file);
  }
});

test("jina：只有打 api.jina.ai 才拿掉「jina-ai/」", () => {
  assert.equal(jinaModelName("jina-ai/jina-embeddings-v3", "https://api.jina.ai/v1"), "jina-embeddings-v3");
  assert.equal(jinaModelName("jina-embeddings-v3", "https://api.jina.ai/v1"), "jina-embeddings-v3");
  assert.equal(jinaModelName("jina-ai/jina-embeddings-v3", "https://api.siliconflow.cn/v1"), "jina-ai/jina-embeddings-v3");
  assert.equal(jinaModelName("jina-ai/x", "https://api.jina.ai.example.com/v1"), "jina-ai/x");
});

test("顯示的錯誤：完整但沒有金鑰和完整網址", () => {
  const text = withoutSecrets(`服務商拒絕：https://api.example.com/v1/embeddings?key=AIzaSyA1234567890abcdefghij Bearer sk-abcdefghijklmnop1234 my-secret-key 模型不收`, "my-secret-key");
  assert.doesNotMatch(text, /AIza|sk-abc|my-secret-key|\/v1\//);
  assert.match(text, /api\.example\.com/); assert.match(text, /模型不收/);
  assert.equal(withoutSecrets("要用 jina-embeddings-v2-base-en"), "要用 jina-embeddings-v2-base-en", "模型名不是金鑰");
});
