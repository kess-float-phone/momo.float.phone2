// 查錯 112、113、116～118、120～124、126～128、130（假模型）
import { newChar, setModel, calls, kind, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createGroupSession, pushChatMessage } from "../../lib/chat-storage";
import { getLastCoreSummarizedTimestamp, loadMemoryConfig, loadMemoryEntriesByType, saveMemoryConfig, saveMemoryEntry } from "../../lib/memory-storage";
import { currentSummary, foldDroppedTurns, keptWords } from "../../lib/story-continuity";
import type { MemoryEntry } from "../../lib/memory-types";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("126～128 便利貼");

const iso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
async function sent(run: () => Promise<unknown>): Promise<string[]> {
  const out: string[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => { out.push(JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n")); return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;
  try { await run(); } catch { /* 只看送了什麼 */ } finally { globalThis.fetch = real; }
  return out;
}

test("112 劇情：改掉的字摘要裡也有，就不再用舊摘要；只潤句子的照用；存檔裡的摘要不動", async () => {
  const st = await import("../../lib/story-storage");
  const { id } = newChar();
  const session = st.createOrGetStorySession(id);
  const push = (raw: string) => st.pushStoryMessage({ sessionId: session.id, role: "assistant", rawContent: raw, storySummary: "今晚換哨暗號是紅磚" } as never) as unknown as { id: string };
  const a = push("<content>他壓低聲音，今晚換哨暗號是紅磚。</content><summary>今晚換哨暗號是紅磚</summary>");
  const b = push("<content>他壓低聲音，今晚換哨暗號是紅磚。</content><summary>今晚換哨暗號是紅磚</summary>");
  st.editStoryMessage(a.id, "他壓低聲音，今晚換哨暗號是白榕。");
  st.editStoryMessage(b.id, "<content>他放低聲音說，今晚換哨暗號是紅磚。</content><summary>今晚換哨暗號是紅磚</summary>");
  const [first, second] = st.loadStoryMessages(session.id);
  assert.match(currentSummary(first), /白榕/); assert.doesNotMatch(currentSummary(first), /紅磚/);
  assert.equal(first.storySummary, "今晚換哨暗號是紅磚");
  assert.equal(currentSummary(second), "今晚換哨暗號是紅磚");
  const projected = st.loadStoryProjectionEntries(id).map(entry => entry.content).join("\n");
  assert.match(projected, /白榕/);
});

test("113 前文塞不下：她改口、作廢的原話先留，照發生順序排，總量不超過上限", () => {
  const history = [
    { id: "1", role: "assistant", content: "換哨報灰鯨。".repeat(30), createdAt: "1" },
    { id: "2", role: "user", content: "更正，灰鯨作廢。現在換哨報山雀。", createdAt: "2" },
    { id: "3", role: "assistant", content: "他在表上畫了個圈。".repeat(30), createdAt: "3" },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, role: i % 2 ? "assistant" : "user", content: "他核對號碼，在登記簿上打勾。".repeat(12), createdAt: `4${i}` })),
  ];
  const summaries: Record<string, string> = { 1: "換哨報灰鯨。", 3: "他在表上畫了個圈。" };
  const kept = history.slice(3), items = kept.map((message, i) => ({ kind: "history" as const, timestamp: message.createdAt, historyIndex: i }));
  const { block } = foldDroppedTurns({ history, kept, items, budget: 2600, summaryOf: message => summaries[message.id], quoteOf: message => keptWords(message, "小晴"), title: "【更早】" });
  const at = (word: string) => block.indexOf(word);
  assert.ok(at("換哨報灰鯨") > 0 && at("換哨報灰鯨") < at("小晴說：「更正，灰鯨作廢") && at("山雀") < at("畫了個圈"), block);
  assert.equal(keptWords({ role: "user", content: "嗯，然後呢" }, "小晴"), undefined);
  assert.equal(keptWords({ role: "user", content: "繼續" }, "小晴", true), undefined);
});

test("116、118 整理：寫錯欄位名的那條也收；真的讀不出的記進略過的一段，其他照存；太長的照句子拆開", async () => {
  const { id, sid } = newChar();
  for (const [i, text] of ["訂婚宴取消，我們分手了", "嗯", "我把白瓷杯還給你了", "好", "再見", "再見"].entries()) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: text, createdAt: iso(1 - i / 100) } as never);
  const long = `${"我把收據放好。".repeat(470)}信封在第四格。`;
  setModel(prompt => kind(prompt) === "sum" ? JSON.stringify([{ content: "使用者把白瓷杯還給我" }, { text: "訂婚宴取消，我們分手了" }, { note: 1 }, { content: long }]) : "[]");
  const { runSummarizationPipeline } = await import("../../lib/memory-summarizer");
  assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
  assert.equal(calls.filter(prompt => kind(prompt) === "sum").length, 1);
  const saved = (await loadMemoryEntriesByType(id, "long_term")).map(entry => entry.content);
  assert.ok(saved.some(text => text.includes("分手")) && saved.some(text => text.includes("白瓷杯")));
  assert.ok(saved.every(text => text.length <= 3000) && saved.some(text => text.includes("信封在第四格")));
  const { loadSkipped } = await import("../../lib/memory-stuck");
  assert.match(loadSkipped(id)[0].reason ?? "", /1 條讀不出內容/);
});

test("117、123 核心：改過內容的也算待提煉；從最舊的開始讀，放不下的留到下一次，一條都不跳過", async () => {
  const { countPendingForCore } = await import("../../lib/memory-summary-status");
  assert.equal(countPendingForCore([{ createdAt: iso(5), metadata: { contentEditedAt: iso(1) } }, { createdAt: iso(5) }] as never, iso(3)), 1);
  const { id } = newChar();
  await put(id, "kin", "我們從未交往，是親姊弟。她是姊姊，我是弟弟。", { createdAt: iso(20) });
  for (let i = 0; i < 10; i++) await put(id, `b${i}`, `第${i}箱零件${"，照單點清".repeat(590)}`, { createdAt: iso(19 - i) });
  const { runCoreMemoryPipeline } = await import("../../lib/core-memory-builder");
  const seen: string[] = [];
  setModel(prompt => { if (kind(prompt) === "core") { seen.push(prompt); return "他們是親姊弟。"; } return '{"relationship":[]}'; });
  await runCoreMemoryPipeline(id, "阿澈");
  assert.match(seen[0], /親姊弟/); assert.doesNotMatch(seen[0], /第9箱/);
  const pending = countPendingForCore(await loadMemoryEntriesByType(id, "long_term"), getLastCoreSummarizedTimestamp(id));
  assert.ok(pending > 0, "還剩幾條看得出來");
  await runCoreMemoryPipeline(id, "阿澈");
  for (let i = 0; i < 10; i++) assert.ok(seen.join("\n").includes(`第${i}箱`), `第${i}箱`);
  assert.equal(countPendingForCore(await loadMemoryEntriesByType(id, "long_term"), getLastCoreSummarizedTimestamp(id)), 0);
});

test("120、121 線下：補提的摘要接回原文，群聊線下塞不下的前文也換成摘要", async () => {
  const { formatOfflineTurnXml, buildOfflinePromptHistory } = await import("../../lib/offline-prompt-builder");
  const turn = { id: "t", sessionId: "s", userContent: "", assistantContent: "西廊的九號櫃", summary: "備用章在西廊九號櫃", summaryTag: "summary", createdAt: iso(1) };
  assert.match(formatOfflineTurnXml({ ...turn, rawText: "<content>西廊的九號櫃</content>" }), /<summary>\n備用章在西廊九號櫃/);
  const whole = "<content>西廊</content><summary>原本就有</summary>";
  assert.equal(formatOfflineTurnXml({ ...turn, rawText: whole }), whole);

  const a = newChar();
  const other = { ...createCharacter({ name: "林澄", persona: "", avatar: null, tags: [] } as never), id: `${a.id}m` };
  saveCharacters([...loadCharacters(), other] as never);
  const group = createGroupSession("散步", [a.id, other.id]);
  const turns = [{ ...turn, id: "t0", userContent: "封條放哪", rawText: "<content>唯一的藍封條鎖在松木盒。</content><summary>唯一的藍封條鎖在松木盒，林澄沒拿。</summary>", createdAt: iso(1) },
    ...Array.from({ length: 9 }, (_, i) => ({ ...turn, id: `t${i + 1}`, userContent: "接著呢", rawText: `<content>${"查過護欄，抄好號碼。".repeat(60)}</content><summary>查護欄第${i}次</summary>`, createdAt: iso(0.9 - i / 100) }))];
  const old = loadMemoryConfig();
  saveMemoryConfig({ ...old, shortTermTokenBudget: 2500 });
  const { generateGroupOfflineChatCompletion } = await import("../../lib/group-chat-engine");
  setModel(() => "<content>好</content><summary>好</summary>");
  const [prompt] = await sent(() => generateGroupOfflineChatCompletion(group, buildOfflinePromptHistory(group, turns, "封條在哪？")));
  saveMemoryConfig(old);
  assert.match(prompt, /【這次線下更早發生過的事（摘要，舊到新）】[\s\S]*松木盒/);
});

test("122 群聊線下：只有部分人知道的事，缺席的人短期紀錄裡沒有，也不印在正文", async () => {
  const a = newChar();
  const other = { ...createCharacter({ name: "林澄", persona: "", avatar: null, tags: [] } as never), id: `${a.id}n` };
  saveCharacters([...loadCharacters(), other] as never);
  const group = createGroupSession("渡口", [a.id, other.id]);
  const { appendChatOfflineTurn, loadChatOfflineProjectionEntries, parseOfflineResponse } = await import("../../lib/chat-offline-storage");
  const raw = '<content>林澄下樓了。門關上後她說了新地點。</content><summary>林澄先下樓，其他人留在房裡。</summary><summary_private 知道的人="阿澈">改到桐花渡口碰面</summary_private>';
  const parsed = parseOfflineResponse(raw, "summary");
  assert.doesNotMatch(parsed.content + parsed.summary, /桐花/);
  assert.doesNotMatch(parseOfflineResponse(raw.replace(/<\/?content>/g, ""), "summary").content, /桐花/);
  appendChatOfflineTurn({ sessionId: group.id, userContent: "走吧", assistantContent: parsed.content, summary: parsed.summary, summaryTag: "summary", rawText: raw } as never);
  assert.match(loadChatOfflineProjectionEntries(a.id).at(-1)!.content, /先下樓[\s\S]*只有阿澈知道[\s\S]*桐花渡口/);
  const absent = loadChatOfflineProjectionEntries(other.id).at(-1)!.content;
  assert.match(absent, /先下樓/); assert.doesNotMatch(absent, /桐花/);
});

test("126～128 便利貼：排第二的角色也帶自己的；擠不下的只少那幾張、還能被想起；改過日期的照新日期算明天", async () => {
  const { retrieveCoreMemoriesForPrompt, pinTextForPrompt } = await import("../../lib/memory-service");
  const { id } = newChar();
  const pin = (key: string, content: string, days: number) => put(id, `${id}${key}`, content, { createdAt: iso(0.1), metadata: { pinnedUntil: iso(-days) } });
  await pin("a", "我明天早上七點要到白塔碼頭接姊姊", 2);
  for (let i = 0; i < 6; i++) await pin(`p${i}`, `提醒第${i}件：把倉庫的燈泡換掉再寫進登記簿`, 9);
  const pins = async (budget: number) => (await retrieveCoreMemoriesForPrompt(id, { ...loadMemoryConfig(), coreMemoryTokenBudget: budget })).find(entry => entry.id.startsWith("mem_pins_"))?.content ?? "";
  assert.match(await pins(100), /白塔碼頭/); assert.doesNotMatch(await pins(100), /提醒第5件/);
  assert.match(await pins(100_000), /白塔碼頭[\s\S]*提醒第5件|提醒第5件[\s\S]*白塔碼頭/);
  await saveMemoryEntry({ id: `core_${id}`, characterId: id, sourceApp: "chat", type: "core", content: "跟小晴是老朋友", importance: 1, createdAt: iso(3), updatedAt: iso(3) } as MemoryEntry);
  const only = await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig(), undefined, true);
  assert.ok(only.length === 1 && only[0].content.includes("白塔碼頭"), "其他人只給便利貼和約定，不給整份核心");
  const { formatOtherCharacterMemories } = await import("../../lib/memory-injector");
  assert.match(formatOtherCharacterMemories([{ name: "阿澈", memories: [], promises: only }]), /【阿澈】[\s\S]*白塔碼頭/);
  const now = Date.parse("2026-12-27T04:00:00Z");
  const entry = { id: "x", characterId: id, content: "我明天早上七點要去接姊姊", createdAt: "2026-12-27T03:00:00Z", metadata: { dateEditedAt: "2026-12-27T03:30:00Z", eventAt: "2026-12-25T04:00:00Z" } } as never as MemoryEntry;
  assert.match(pinTextForPrompt(entry, now), /12\/25 記的/);
  assert.match(pinTextForPrompt(entry, now), /12\/26/);
});

test("130 常駐認知太長：留開頭和最後的結果，取消不會剛好被切掉", async () => {
  const { clipItem } = await import("../../lib/memory-cognition");
  const long = `星期六四點要交相機。${"我們把地點、時間和要帶的東西一樣一樣對過。".repeat(6)}說好了四點在後門見。後來她打來取消了，已經改請快遞來拿，我不用去後門等她。`;
  const text = clipItem(long);
  assert.ok(text.length <= 120 && text.startsWith("星期六四點") && text.endsWith("已經改請快遞來拿，我不用去後門等她。") && text.includes("取消了"), text);
  assert.equal(clipItem("短的照原樣"), "短的照原樣");
  assert.equal(clipItem(text), text);
});
