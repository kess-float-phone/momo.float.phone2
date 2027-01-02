// 偷看手記的八道防線：群聊零外洩、送出前最後一刻再確認、綁定送出的那一份、刪除蓋過晚到的結果、只連線一次、
// 沒有 Web Locks 也只佔一次且讀不到就停、多分頁各改各的、備份合併不倒退。資料庫照規格排隊（helpers/dexie-db），連線全是假的。
import { ago, broken, edited, enable, idbFaults, onFetch, openTab, pair, reset, sent, setModel, storedNote, write } from "./helpers/note-peek-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { createGroupSession, pushChatMessage, loadChatMessages } from "../../lib/chat-storage";
import { getChatPluginHookBus } from "../../lib/chat-plugin-hooks";
import { exportSource, importSource } from "../../lib/data-management/idb";
import { generateGroupChatCompletion, previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { resolveDiaryVoice } from "../../lib/diary-entry-engine";
import { kvGet, kvTransaction } from "../../lib/kv-db";
import { memoriesFor } from "../../lib/memory-access";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryConfig, saveMemoryEntry } from "../../lib/memory-storage";
import { loadMyNotes, loadPeekRecords, loadPeekSettings, MY_NOTES_KEY, peekRecordKey, PEEK_RECORD_PREFIX, PEEK_SETTINGS_KEY, readPeekState, saveMyNote, updatePeekSettings, type MyNote, type PeekRecord } from "../../lib/my-notes-storage";
import { buildPeekRequest, deleteMyNote, runNotePeekCheck } from "../../lib/note-peek";
import { loadApiConfigs, loadBindingConfig, loadPresets, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { findDuplicateGroups } from "../../lib/memory-duplicates";
import { countPendingForCore } from "../../lib/memory-summary-status";
import { mountFile } from "./helpers/mount-file";
import * as notesModule from "../../lib/my-notes-storage";

beforeEach(reset);
const memoriesOf = async (id: string) => (await loadMemoryEntries(id)).filter(entry => entry.id.startsWith("mem_notepeek_")).map(entry => entry.content);
const everything = (entries: { longTerm: { content: string }[]; core: { content: string }[] }) => [...entries.longTerm, ...entries.core].map(entry => entry.content).join("\n");
const chats = () => sent.filter(one => /chat\/completions|\/v1\/messages/.test(one.url));

// ── 1 ──
test("1 花生、蝦過敏寫在手記和感想裡：群聊和沒勾選的那位都看不到；平常聊天說的過敏照帶", async () => {
  const { a, b } = await pair();
  await enable([a]);
  setModel(() => "我對蝦過敏，所以懂。");
  await write(300, "我對花生過敏，吃了會喘");
  await runNotePeekCheck();
  assert.match((await memoriesOf(a)).join(), /花生[\s\S]*蝦/, "看的那位自己記得");
  // 陽性對照：私下聊天說的過敏，群聊照樣要知道
  await saveMemoryEntry({ id: `${a}_mango`, characterId: a, sourceApp: "chat", type: "long_term", category: "preference", content: "小滿說她對芒果過敏", importance: 0.9, createdAt: new Date(ago(60)).toISOString(), updatedAt: new Date(ago(60)).toISOString(), metadata: { private: true } });
  const config = loadMemoryConfig(), ask = { history: [{ role: "user", content: "晚餐有花生和蝦，還有芒果，有誰過敏嗎" }] };
  const all = async (others: boolean, id: string) => [...await memoriesFor(others).core(id, config), ...await memoriesFor(others).recall(id, "花生 蝦 芒果 過敏", config, ask)].map(entry => entry.content).join("\n");
  assert.match(await all(false, a), /花生/);
  for (const text of [await all(true, a), everything(await memoriesFor(true).list(a)), await all(true, b), await all(false, b), everything(await memoriesFor(false).list(b))]) assert.doesNotMatch(text, /花生|蝦/);
  assert.match(await all(true, a), /芒果/);

  const group = createGroupSession("小群", [a, b]);
  pushChatMessage({ sessionId: group.id, role: "user", content: "晚餐吃什麼，有誰過敏嗎" } as never);
  const shown = JSON.stringify((await previewGroupPromptRequestSnapshot(group, loadChatMessages(group.id), { appTags: ["group_chat", "text"] } as never)).messages);
  assert.doesNotMatch(shown, /花生|蝦/);
  assert.match(shown, /芒果/);
});

test("1 開著重排序真的送一次群聊：送出去的每一個請求都沒有手記和感想，平常的記憶照送", async t => {
  const { a, b } = await pair();
  await enable([a]);
  // 過敏的走常駐清單、平常的才會進重排序：兩種都要有
  setModel(() => "我也想看水獺。");
  await write(300, "河邊散步時看到一隻水獺");
  await write(290, "我對花生過敏，還沒跟大家說");
  await runNotePeekCheck();
  t.after(await manyApis(a));
  saveApiConfigs(loadApiConfigs().map(one => one.id === "api1" ? { ...one, provider: "openai", baseUrl: "http://llm.test/v1" } : one) as never);
  await saveMemoryEntry({ id: `${a}_mango`, characterId: a, sourceApp: "chat", type: "long_term", category: "preference", content: "小滿說她對芒果過敏", importance: 0.9, createdAt: new Date(ago(60)).toISOString(), updatedAt: new Date(ago(60)).toISOString(), metadata: { private: true } });
  onFetch(url => url.includes("/rerank") ? new Response(JSON.stringify({ results: [0, 1, 2, 3].map(index => ({ index, relevance_score: 1 - index / 10 })) }), { status: 200 })
    : url.includes("vec.test") ? new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }), { status: 200 }) : undefined);
  setModel(() => "[阿澈]: 好");
  const ask = async (content: string) => {
    const group = createGroupSession("小群", [a, b]);
    pushChatMessage({ sessionId: group.id, role: "user", content } as never);
    sent.length = 0;
    await generateGroupChatCompletion(group, loadChatMessages(group.id), undefined, { skipMemorySummarization: true });
  };
  await ask("上次河邊散步帶了什麼，有誰過敏嗎");
  const rerank = sent.filter(one => one.url.includes("/rerank")), chat = chats();
  assert.ok(rerank.length && chat.length, "兩種請求都真的送了");
  for (const one of sent) assert.doesNotMatch(one.text, /花生|水獺|偷看了/, one.url);
  assert.match(rerank.map(one => one.text).join(), /河邊散步，帶了三明治/, "對照：平常的記憶有進重排序");
  assert.match(chat.map(one => one.text).join(), /芒果/, "對照：私下聊天說的過敏照帶");
  // 對照：只有他和她時，同一份設定真的會把這條送去重排序
  sent.length = 0;
  await memoriesFor(false).recall(a, "河邊散步", loadMemoryConfig(), { history: [{ role: "user", content: "上次河邊散步想到什麼" }] });
  assert.match(sent.filter(one => one.url.includes("/rerank")).map(one => one.text).join(), /看到一隻水獺[\s\S]*我也想看水獺/);
});

test("1 偷看來的不寫進核心、不跟別條併，衍生的記憶帶不出去", async () => {
  const at = new Date(ago(60)).toISOString(), one = (id: string, metadata?: Record<string, unknown>) => ({ id, characterId: "c", sourceApp: "chat" as const, type: "long_term" as const, content: "小滿對花生過敏，吃了會喘", importance: 0.5, createdAt: at, updatedAt: at, ...(metadata ? { metadata } : {}) });
  assert.equal(countPendingForCore([one("m1"), one("m2", { private: true, myNoteId: "n" })], null), 1);
  const { a } = await pair();
  for (const [id, metadata] of [["d1", undefined], ["d2", { private: true, myNoteId: "n" }]] as const) await saveMemoryEntry({ ...one(`${a}${id}`, metadata), characterId: a });
  const { loadDuplicateGroups } = await import("../../lib/memory-duplicates-runner");
  assert.equal((await findDuplicateGroups([one("m1"), one("m2")], { names: { user: "小滿", she: "她", character: "阿澈" }, timeZone: "Asia/Taipei", now: Date.now() } as never, new Set())).length, 1, "內容一樣本來會併");
  assert.equal((await loadDuplicateGroups(a)).length, 0);
});

// ── 2 ──
const interruptions: Array<[string, (note: MyNote, a: string) => unknown]> = [
  ["全部暫停", () => setAutoApiPaused(true)],
  ["取消勾選", (_, a) => updatePeekSettings({ character: { id: a, on: false } })],
  ["關掉偷看", () => updatePeekSettings({ enabled: false })],
  ["改了字", note => saveMyNote(edited(note, { body: "改成別的" }), ago(200))],
  ["刪掉", note => deleteMyNote(note.id)],
];
for (const [name, interrupt] of interruptions) for (const where of ["這一頁", "別的分頁"]) test(`2 等外掛的時候${name}（${where}）：一次都不送`, async t => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  const other = where === "別的分頁" ? await openTab() : null;
  t.after(getChatPluginHookBus().registerTransform("slow", "llm.request", async () => {
    if (!other) { await interrupt(note, a); return; }
    if (name === "全部暫停") await other.kvSetAsync("float_auto_api_paused_v1", "1");
    else if (name === "取消勾選") await other.updatePeekSettings({ character: { id: a, on: false } });
    else if (name === "關掉偷看") await other.updatePeekSettings({ enabled: false });
    else if (name === "改了字") await other.saveMyNote(edited(note, { body: "改成別的" }), ago(200));
    else await other.deleteMyNote(note.id);
  }));
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  // 刪掉的留著「用過了」，其他的放掉這一格、不算用過
  assert.deepEqual(loadPeekRecords().map(record => record.state), name === "刪掉" ? ["removed"] : []);
  assert.deepEqual(await memoriesOf(a), []);
});

// ── 3 ──
test("3 等回覆時取消勾選、再改寫：舊感想不留、新舊的字都不進記憶", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300, "舊的內容寫著薄荷");
  onFetch(async () => {
    await updatePeekSettings({ character: { id: a, on: false } });
    await saveMyNote(edited(note, { body: "取消以後才寫的秘密" }));
    return undefined;
  });
  await runNotePeekCheck();
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.deepEqual(await memoriesOf(a), []);
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.memory]), [["failed", undefined, undefined]]);
});

test("3 等回覆時只改了字（還勾著）：舊稿的感想不寫回、舊稿不進記憶，也不再送一次", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300, "送出時寫著薄荷");
  onFetch(async () => { await saveMyNote(edited(note, { body: "後來才寫的" }), ago(200)); return undefined; });
  await runNotePeekCheck();
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.memory]), [["failed", undefined, undefined]]);
  assert.match(loadPeekRecords()[0].reason!, /手記改過/);
  assert.deepEqual(await memoriesOf(a), []);
});

test("3 感想寫好了、記憶還沒補寫就改了字：不補寫，紀錄裡也不留舊稿", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300, "送出時寫著薄荷");
  idbFaults.op = kind => { if (kind === "put") throw new DOMException("滿了", "QuotaExceededError"); };
  await runNotePeekCheck();
  let puts = 0;
  idbFaults.op = kind => { if (kind === "put") puts += 1; };
  await saveMyNote(edited(note, { title: "只改標題" }));
  await runNotePeekCheck();
  assert.equal(puts, 0, "連寫都沒寫，不是寫了再拿掉");
  assert.deepEqual(await memoriesOf(a), []);
  assert.doesNotMatch(JSON.stringify(loadPeekRecords()), /送出時寫著薄荷/);
  assert.equal(sent.length, 1);
});

const halfway: Array<[string, (note: MyNote, a: string) => Promise<unknown>]> = [
  ["改了字", note => saveMyNote(edited(note, { body: "寫到一半改的" }))],
  ["取消勾選", (_, a) => updatePeekSettings({ character: { id: a, on: false } })],
];
for (const [name, interrupt] of halfway) test(`3 正在寫記憶時${name}：寫進去的那條馬上拿掉`, async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  let doing: Promise<unknown> | undefined;
  idbFaults.op = (kind, row) => { if (kind === "put" && String(row?.id).startsWith("mem_notepeek_")) doing ??= interrupt(note, a); };
  await runNotePeekCheck();
  await doing;
  await runNotePeekCheck();
  assert.ok(doing);
  assert.deepEqual(await memoriesOf(a), []);
  assert.equal(loadPeekRecords()[0].cleared, true);
});

test("3 同一毫秒裡改字也算新的一版", async t => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(note.updatedAt) });
  const next = (await saveMyNote(edited(note, { body: "同一刻改的" })))!;
  assert.ok(next.updatedAt > note.updatedAt);
  await assert.rejects(buildPeekRequest(note, a), /不能看/);
});

// 機器快的時候兩次補寫會落在同一毫秒：認是不是自己不能靠時間，所以時鐘停住也要對
for (const clock of ["照常走", "停在同一毫秒"]) test(`3 記憶還沒補寫就取消勾選：不再寫進去（時鐘${clock}）`, async t => {
  const { a } = await pair();
  await enable([a]);
  await write(300);
  if (clock !== "照常走") t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  idbFaults.op = kind => { if (kind === "put") throw new DOMException("滿了", "QuotaExceededError"); };
  await runNotePeekCheck();
  assert.deepEqual(loadPeekRecords().map(record => [record.state, Boolean(record.memory), Boolean(record.memoryAt)]), [["done", true, true]], "試過一次、還沒寫進去");
  idbFaults.op = undefined;
  await updatePeekSettings({ character: { id: a, on: false } });
  await runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
});

// ── 4 ──
test("4 等回覆時刪掉：晚到的感想不會把它帶回來", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  onFetch(async () => { await deleteMyNote(note.id); return undefined; });
  await runNotePeekCheck();
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought]), [["removed", undefined]]);
  assert.deepEqual(await memoriesOf(a), []);
});

test("4 正在寫記憶時刪掉：寫進去的那條馬上清掉，紀錄停在刪掉了", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  let deleting: Promise<unknown> | undefined;
  idbFaults.op = (kind, row) => { if (kind === "put" && String(row?.id).startsWith("mem_notepeek_")) deleting ??= deleteMyNote(note.id); };
  await runNotePeekCheck();
  await deleting;
  await runNotePeekCheck();
  assert.ok(deleting);
  assert.deepEqual(await memoriesOf(a), []);
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.cleared]), [["removed", undefined, true]]);
});

test("4 別的分頁看過的，這一頁的舊快取不知道：刪掉一樣清乾淨", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  const other = await openTab();
  await other.runNotePeekCheck();
  assert.equal((await memoriesOf(a)).length, 1);
  assert.equal(loadPeekRecords().length, 0, "這一頁的快取還是舊的");
  assert.equal(await deleteMyNote(note.id), true);
  assert.deepEqual(await memoriesOf(a), []);
  // 那一頁拿舊畫面再存，也救不回來
  assert.equal(await other.saveMyNote(edited(note, { body: "舊畫面存回來" })), null);
});

test("4 記憶刪不掉：手記照樣刪了，留著待清，下次檢查清掉；重開也接得上", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  await runNotePeekCheck();
  idbFaults.op = kind => { if (kind === "delete") throw new DOMException("壞了", "UnknownError"); };
  assert.equal(await deleteMyNote(note.id), false);
  await runNotePeekCheck();
  assert.equal((await memoriesOf(a)).length, 1);
  assert.equal((await storedNote(note.id))?.body, "");
  idbFaults.op = undefined;
  const reopened = await openTab();
  await reopened.runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
  assert.deepEqual(reopened.loadPeekRecords().map(record => [record.state, record.cleared]), [["removed", true]]);
});

// ── 5 ──
async function manyApis(a: string) {
  saveApiConfigs([
    { id: "api1", name: "a", provider: "Anthropic", apiKey: "k", defaultModel: "claude-opus-4-5" },
    { id: "vec", name: "v", provider: "openai", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" },
    { id: "rank", name: "r", provider: "openai", baseUrl: "http://rank.test/v1", apiKey: "k", defaultModel: "bge-reranker" },
  ] as never);
  const before = loadBindingConfig();
  saveBindingConfig({ ...before, embeddingApiConfigId: "vec", rerankApiConfigId: "rank" });
  saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: true });
  for (let i = 0; i < 4; i += 1) await saveMemoryEntry({ id: `${a}r${i}`, characterId: a, sourceApp: "chat", type: "long_term", content: `第${i}次去河邊散步，帶了三明治`, importance: 0.5, createdAt: new Date(ago(3000 + i)).toISOString(), updatedAt: new Date(ago(3000 + i)).toISOString() });
  const { id: sid } = (await import("../../lib/chat-storage")).loadChatSessions().find(session => session.contactId === a) ?? { id: "" };
  if (sid) pushChatMessage({ sessionId: sid, role: "user", content: "想再去河邊散步吃三明治" } as never);
  return () => { saveBindingConfig(before); saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: false }); };
}

test("5 開著向量和重排序、Anthropic 又退回取樣參數：整趟只連線一次", async t => {
  const { a } = await pair();
  // 這支要用他的私聊當線索，會先有聊天室
  const { createOrGetSession } = await import("../../lib/chat-storage"); createOrGetSession(a);
  t.after(await manyApis(a));
  assert.ok(loadPresets().some(preset => preset.temperature !== undefined), "內建預設有帶溫度，才會被退回");
  onFetch(url => url.includes("api.anthropic.com") ? new Response(JSON.stringify({ error: { message: "temperature is not supported for this model" } }), { status: 400 })
    : url.includes("/rerank") ? new Response(JSON.stringify({ results: [0, 1, 2, 3].map(index => ({ index, relevance_score: 1 - index / 10 })) }), { status: 200 })
      : new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }), { status: 200 }));
  // 對照：平常寫日記的路，這份設定真的會另外連線、也會換參數重送
  const voice = await resolveDiaryVoice(a);
  assert.ok(sent.some(one => one.url.includes("/rerank")) && sent.some(one => one.url.includes("vec.test")));
  const { sendLLMRequest } = await import("../../lib/chat-engine");
  await assert.rejects(sendLLMRequest(voice.apiConfig, { ...loadPresets()[0], temperature: 0.7 } as never, [{ role: "user", content: "嗨" }], []));
  assert.equal(chats().length, 2);

  // 換一句新的線索：剛才查過的向量和重排序有快取，不換就看不出這一路會不會連線
  pushChatMessage({ sessionId: createOrGetSession(a).id, role: "user", content: "河邊那家三明治店關了嗎" } as never);
  sent.length = 0;
  await enable([a]);
  await write(300);
  await runNotePeekCheck();
  await runNotePeekCheck();
  assert.equal(sent.length, 1, sent.map(one => one.url).join());
  assert.match(sent[0].url, /anthropic/);
  assert.match(sent[0].text, /"temperature"/, "送的時候真的帶著會被退回的參數");
  assert.equal(loadPeekRecords()[0].state, "failed");
});

// ── 6 ──
test("6 沒有 Web Locks、兩個分頁各自的快取同時檢查：只送一次", async () => {
  const { a } = await pair();
  await enable([a]);
  await write(300);
  const [one, two] = [await openTab(), await openTab()];
  assert.equal((globalThis.navigator as { locks?: unknown }).locks, undefined);
  await Promise.all([one.runNotePeekCheck(), two.runNotePeekCheck(), runNotePeekCheck()]);
  assert.equal(sent.length, 1);
  // 已經佔過的，快取還是舊的那一頁也不會再送
  for (const tab of [one, two]) await tab.runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("6 資料庫讀不到：不送、不佔、原本存的不動；讀得到之後才看", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  const before = [kvGet(MY_NOTES_KEY), kvGet(PEEK_SETTINGS_KEY)];
  broken.kv = true;
  await runNotePeekCheck();
  await assert.rejects(saveMyNote(edited(note, { body: "壞掉時存的" })));
  await assert.rejects(updatePeekSettings({ enabled: false }));
  await assert.rejects(deleteMyNote(note.id));
  broken.kv = false;
  assert.equal(sent.length, 0);
  const now = await kvTransaction(async tx => [await tx.get(MY_NOTES_KEY), await tx.get(PEEK_SETTINGS_KEY), await tx.get(peekRecordKey(note.id, a))]);
  assert.deepEqual(now, [...before, null]);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("6 佔住之後、送出之前讀不到：不送；那一格不會再被送第二次以上", async t => {
  const { a } = await pair();
  await enable([a]);
  await write(300);
  const stop = getChatPluginHookBus().registerTransform("down", "llm.request", async () => { broken.kv = true; });
  t.after(stop);
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  broken.kv = false; stop();
  await runNotePeekCheck();
  assert.ok(sent.length <= 1);
});

test("6 組提示詞自己也擋：沒勾選的、沒開、取消、改過、刪掉的都組不出來", async () => {
  const { a, b } = await pair();
  await enable([a]);
  const note = await write(300);
  const text = JSON.stringify((await buildPeekRequest(note, a)).messages);
  assert.match(text, /窗台那盆薄荷又活過來了/, "對照：勾選的那位組得出來");
  await assert.rejects(buildPeekRequest(note, b), /不能看/);
  await assert.rejects(buildPeekRequest({ ...note, peekers: [b] } as MyNote, b), /不能看/, "自己說有勾選不算");
  await updatePeekSettings({ character: { id: b, on: true } });
  await assert.rejects(buildPeekRequest(note, b), /不能看/, "寫完才勾選的");
  const next = (await saveMyNote(edited(note, { body: "新的一版" }), ago(200)))!;
  await assert.rejects(buildPeekRequest(note, a), /不能看/, "舊的那一版");
  assert.ok(await buildPeekRequest(next, a));
  await updatePeekSettings({ enabled: false });
  await assert.rejects(buildPeekRequest(next, a), /不能看/);
  await deleteMyNote(note.id);
  await assert.rejects(buildPeekRequest(next, a), /不能看/);
  assert.equal(sent.length, 0);
});

// ── 7 ──
test("7 兩個分頁各寫一篇、各改一篇：都留著", async () => {
  await pair();
  const first = await write(500, "原本就有的");
  const [one, two] = [await openTab(), await openTab()];
  await Promise.all([one.saveMyNote({ title: "", body: "甲頁寫的" }), two.saveMyNote({ title: "", body: "乙頁寫的" })]);
  await one.saveMyNote(edited(first, { body: "甲頁改過" }));
  await two.saveMyNote({ title: "", body: "乙頁又寫" });
  await (await import("../../lib/my-notes-storage")).refreshMyNotes();
  assert.deepEqual(loadMyNotes().map(note => note.body).sort(), ["乙頁又寫", "乙頁寫的", "甲頁寫的", "甲頁改過"].sort());
});

test("7 舊的設定頁只調時間、只切一位：別的分頁取消過的不會回來", async () => {
  const { a, b } = await pair();
  await enable([a]);
  const other = await openTab();
  // 這一頁的設定面板開著（畫面上還是舊的）
  const el = { target: { value: "15" } }, noop = () => null;
  const sheet = mountFile("components/diary/my-notes.tsx", "PeekSettingsSheet", {
    "@/lib/my-notes-storage": notesModule, "@/lib/character-storage": { loadCharacters: () => [{ id: a, name: "阿澈" }, { id: b, name: "小禾" }] }, "@/lib/character-view": { orderCharacters: (list: unknown) => list },
    "@/components/ui/setting-row": { SettingRow: noop }, "@/components/ui/modal": { BottomSheet: noop, ConfirmDialog: noop }, "@/components/ui/no-one-here": { NoOneHere: noop },
  });
  sheet.render({ onClose() {} });
  await other.updatePeekSettings({ character: { id: a, on: false } });
  const input = () => sheet.render({ onClose() {} }).find(item => item.type === "input")!;
  input().props.onChange(el); input().props.onBlur();
  for (let i = 0; i < 50 && loadPeekSettings().delayMinutes !== 15; i += 1) await new Promise(r => setTimeout(r, 10));
  const { characterIds, delayMinutes, enabled } = loadPeekSettings();
  assert.deepEqual({ characterIds, delayMinutes, enabled }, { characterIds: [], delayMinutes: 15, enabled: true });
  await updatePeekSettings({ character: { id: b, on: true } });
  assert.deepEqual(loadPeekSettings().characterIds, [b]);
  sheet.leave();
});

const realSheet = (people: Array<{ id: string; name: string }>) => {
  const noop = () => null;
  return mountFile("components/diary/my-notes.tsx", "PeekSettingsSheet", {
    "@/lib/my-notes-storage": notesModule, "@/lib/character-storage": { loadCharacters: () => people }, "@/lib/character-view": { orderCharacters: (list: unknown) => list },
    "@/components/ui/setting-row": { SettingRow: noop }, "@/components/ui/modal": { BottomSheet: noop, ConfirmDialog: noop }, "@/components/ui/no-one-here": { NoOneHere: noop },
  });
};
const storedDelay = async () => (await readPeekState()).settings.delayMinutes;
const settled = () => new Promise(resolve => setTimeout(resolve, 60));

test("7 設定面板：別的分頁把時間改成 1440，這頁沒碰那一格就關掉，不會寫回 60", async () => {
  const { a } = await pair();
  await enable([a]);
  const other = await openTab();
  const open = () => {
    const sheet = realSheet([{ id: a, name: "阿澈" }]), show = () => sheet.render({ onClose() {} });
    show();
    return { input: () => show().find(item => item.type === "input")!, leave: () => sheet.leave(), close: async () => { show().find(item => item.props.title === "偷看手記")!.props.onClose(); await settled(); } };
  };
  // 打開後才重讀：畫面跟著換，沒碰就關掉
  const reread = open();
  await other.updatePeekSettings({ delayMinutes: 1440 });
  await notesModule.refreshMyNotes();
  await reread.close(); reread.leave();
  assert.equal(await storedDelay(), 1440);
  // 還沒重讀，點進那一格又離開、關掉
  const stale = open();
  await other.updatePeekSettings({ delayMinutes: 2880 });
  stale.input().props.onBlur(); await stale.close(); stale.leave();
  assert.equal(await storedDelay(), 2880);
  // 對照：真的改了就存
  await notesModule.refreshMyNotes();
  const typing = open();
  assert.equal(typing.input().props.value, "2880");
  typing.input().props.onChange({ target: { value: "30" } }); await typing.close(); typing.leave();
  assert.equal(await storedDelay(), 30);
});

test("7 同一篇：甲改內文、乙拿舊畫面只改標題，兩邊改的都留著", async () => {
  await pair();
  const note = await write(500, "原本的內文", "原本的標題");
  const other = await openTab();
  await other.saveMyNote(edited(note, { body: "甲改的內文" }));
  const saved = await saveMyNote(edited(note, { title: "乙改的標題" }));
  assert.deepEqual([saved?.title, saved?.body], ["乙改的標題", "甲改的內文"]);
  // 同一欄都改了：不默默蓋掉，說得出現在存著的是什麼
  await assert.rejects(saveMyNote(edited(note, { body: "乙也改內文" })), (error: unknown) => error instanceof notesModule.NoteChangedError && error.current.body === "甲改的內文");
  assert.equal((await storedNote(note.id))?.body, "甲改的內文");
});

test("7 編輯畫面：同一欄撞到會先說、字還在；再按一次才換成她的，沒動的那一欄不蓋", async () => {
  await pair();
  const note = await write(500, "原本的內文", "原本的標題"), other = await openTab(), notices: string[] = [];
  const noop = () => null, page = mountFile("components/diary/my-notes.tsx", "MyNotes", {
    "@/lib/my-notes-storage": notesModule, "@/lib/note-peek": { deleteMyNote }, "@/lib/clip-text": { clipText: (text: string) => text },
    "@/components/ui/page-shell": { PageShell: noop }, "@/components/ui/header-action": { HeaderAction: noop }, "@/components/ui/art-backdrop": { ArtBackdrop: noop },
    "@/components/ui/modal": { BottomSheet: noop, ConfirmDialog: noop }, "@/components/ui/auto-resizing-textarea": { AutoResizingTextarea: noop },
  }, { document: { hidden: false, addEventListener: noop, removeEventListener: noop } });
  const show = () => page.render({ onBack() {}, onNotice: (text: string) => notices.push(text) });
  const body = () => show().find(item => item.props.label === "內文")!, save = async () => { const foot = show().filter(item => item.props.footer).at(-1)!.props.footer; foot.props.children.props.onClick(); await settled(); };
  show(); await settled();
  show().find(item => item.props.className === "diary-entry-card")!.props.onClick();
  show().find(item => item.props.title === "我的手記" && item.props.rightAction?.props.label.includes("這篇"))!.props.rightAction.props.items[0].onSelect();
  body().props.onChange("我改的內文");
  await other.saveMyNote(edited(note, { title: "別頁的標題", body: "別頁的內文" }));
  await save();
  assert.equal(notices.length, 1);
  assert.equal(body().props.value, "我改的內文");
  assert.equal((await storedNote(note.id))?.body, "別頁的內文");
  await save();
  assert.deepEqual([(await storedNote(note.id))?.title, (await storedNote(note.id))?.body], ["別頁的標題", "我改的內文"]);
  page.leave();
});

// ── 8 ──
const restore = (rows: Array<[string, unknown]>, mode: "合併" | "雲端保留" | "覆蓋") => importSource({ type: "kv", records: rows.map(([key, value]) => ({ key, value: JSON.stringify(value) })) }, mode !== "合併", undefined, undefined, false, mode === "雲端保留");
for (const mode of ["合併", "雲端保留", "覆蓋"] as const) {
  test(`8 ${mode}：同一篇留比較新的，刪掉的不回來，手機上多的照留`, async () => {
    await pair();
    const kept = await write(500, "很早寫的"), gone = await write(400, "要刪的"), extra = await write(300, "只有手機有");
    const backup = [kept, gone].map(note => ({ ...note }));
    await saveMyNote(edited(kept, { body: "手機上改過" }), ago(100));
    await deleteMyNote(gone.id);
    const newer = { ...extra, body: "備份裡更新", updatedAt: new Date(ago(50)).toISOString() };
    const result = await restore([[MY_NOTES_KEY, [...backup, newer, { ...kept, id: "from_backup", body: "只有備份有" }]]], mode);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(loadMyNotes().map(note => note.body).sort(), ["手機上改過", "備份裡更新", "只有備份有"].sort());
  });

  test(`8 ${mode}：感想不被「偷看中」蓋掉或擋住，刪掉的手記不帶回感想和記憶`, async () => {
    const { a, b } = await pair();
    const note = await write(500), gone = await write(400);
    const record = (noteId: string, characterId: string, state: PeekRecord["state"], thought?: string): PeekRecord => ({ noteId, characterId, characterName: "某人", state, at: new Date(ago(90)).toISOString(), ...(thought ? { thought, remembered: true } : {}) });
    const put = (one: PeekRecord) => kvTransaction(async tx => { tx.set(peekRecordKey(one.noteId, one.characterId), JSON.stringify(one)); });
    await put(record(note.id, a, "done", "手機上的感想"));
    await put(record(note.id, b, "sending"));
    await deleteMyNote(gone.id);
    const result = await restore([
      [peekRecordKey(note.id, a), record(note.id, a, "sending")],
      [peekRecordKey(note.id, b), record(note.id, b, "done", "備份裡的感想")],
      [peekRecordKey(gone.id, a), record(gone.id, a, "done", "已經刪掉的")],
    ], mode);
    assert.deepEqual(result.errors, []);
    const now = (noteId: string) => Object.fromEntries(loadPeekRecords(noteId).map(one => [one.characterId, [one.state, one.thought]]));
    assert.deepEqual(now(note.id), { [a]: ["done", "手機上的感想"], [b]: ["done", "備份裡的感想"] });
    assert.deepEqual(now(gone.id), { [a]: ["removed", undefined] });
    const at = new Date(ago(90)).toISOString();
    const memory = (noteId: string) => ({ id: `mem_notepeek_${noteId}_${a}`, characterId: a, sourceApp: "diary", type: "long_term", content: `手記 ${noteId}`, importance: 0.5, createdAt: at, updatedAt: at, metadata: { private: true, myNoteId: noteId } });
    await importSource({ type: "indexeddb", dbName: "ai_phone_memory_db_v1", stores: [{ name: "memories", keyPath: "id", autoIncrement: false, indexes: [], records: [note.id, gone.id].map(id => ({ key: memory(id).id, value: memory(id) })) }] } as never, mode !== "合併");
    assert.deepEqual(await memoriesOf(a), [`手記 ${note.id}`]);
  });

  test(`8 ${mode}：還原以前開著的設定，關閉期間寫的、改的還是不看`, async () => {
    const { a } = await pair();
    await enable([a]);
    const old = kvGet(PEEK_SETTINGS_KEY)!, before = await write(550, "開著時寫的");
    await updatePeekSettings({ enabled: false }, ago(500));
    await write(300, "關閉期間寫的");
    await saveMyNote(edited(before, { body: "關閉期間改的" }), ago(250));
    // 這台整份換成備份的設定：開著、從很早就勾著
    await restore([[PEEK_SETTINGS_KEY, JSON.parse(old)]], "覆蓋");
    if (mode !== "覆蓋") await restore([[PEEK_SETTINGS_KEY, JSON.parse(old)], [MY_NOTES_KEY, []]], mode);
    assert.equal(loadPeekSettings().enabled, true);
    await runNotePeekCheck();
    assert.equal(sent.length, 0);
    await write(200, "還原後寫的");
    await runNotePeekCheck();
    assert.equal(sent.length, 1, "對照：還原後寫的照看");
  });
}

const noteKeys = { type: "kv", keys: [MY_NOTES_KEY, PEEK_SETTINGS_KEY], prefixes: [PEEK_RECORD_PREFIX] } as const;
const exported = async (from: typeof exportSource = exportSource) => { const backup = await from(noteKeys as never); assert.equal(backup.type, "kv"); return backup as Extract<Awaited<ReturnType<typeof exportSource>>, { type: "kv" }>; };

for (const mode of ["合併", "雲端保留", "覆蓋"] as const) test(`8 ${mode}：別台說「刪了、也清好了」，這台自己的記憶還是要真的清掉`, async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  await runNotePeekCheck();
  assert.equal((await memoriesOf(a)).length, 1);
  const here = (await exported()).records;
  // 別台：同一篇也看過、刪掉、在那台清乾淨，再匯出（順序照真的匯出：紀錄在前、手記在後）
  await deleteMyNote(note.id);
  const theirs = await exported();
  const at = theirs.records.findIndex(record => record.key.startsWith(PEEK_RECORD_PREFIX));
  assert.ok(at >= 0 && at < theirs.records.findIndex(record => record.key === MY_NOTES_KEY));
  assert.equal(JSON.parse(theirs.records[at].value).cleared, true);
  // 換回這台：感想和記憶都在，還不知道那篇被刪了
  await kvTransaction(async tx => { for (const { key, value } of here) tx.set(key, value); });
  await saveMemoryEntry({ id: `mem_notepeek_${note.id}_${a}`, characterId: a, sourceApp: "diary", type: "long_term", content: "看過薄荷那篇", importance: 0.5, createdAt: note.createdAt, updatedAt: note.createdAt, metadata: { private: true, myNoteId: note.id } });
  const bring = () => importSource(theirs, mode !== "合併", undefined, undefined, false, mode === "雲端保留");
  assert.deepEqual((await bring()).errors, []);
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.cleared]), [["removed", undefined, false]], "這台還沒清");
  // 第一次清不掉：不能當成清好了
  idbFaults.op = kind => { if (kind === "delete") throw new DOMException("壞了", "UnknownError"); };
  await runNotePeekCheck();
  assert.equal(loadPeekRecords()[0].cleared, false);
  idbFaults.op = undefined;
  await runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
  assert.equal(loadPeekRecords()[0].cleared, true);
  // 同一份再還原一次：結果一樣
  await bring(); await runNotePeekCheck();
  assert.deepEqual([(await memoriesOf(a)).length, loadPeekRecords()[0].state, loadPeekRecords()[0].cleared, loadMyNotes().length], [0, "removed", true, 0]);
});

for (const mode of ["合併", "雲端保留", "覆蓋"] as const) test(`8 ${mode}：這台沒有紀錄、只有先還原回來的記憶，別台說清好了也要在這台清一次`, async () => {
  const { a } = await pair(), at = new Date(ago(90)).toISOString(), noteId = `elsewhere_${a}`;
  await saveMemoryEntry({ id: `mem_notepeek_${noteId}_${a}`, characterId: a, sourceApp: "diary", type: "long_term", content: "別台看過的", importance: 0.5, createdAt: at, updatedAt: at, metadata: { private: true, myNoteId: noteId } });
  await restore([
    [peekRecordKey(noteId, a), { noteId, characterId: a, characterName: "阿澈", state: "removed", at, remembered: true, cleared: true }],
    [MY_NOTES_KEY, [{ id: noteId, title: "", body: "", createdAt: at, updatedAt: at, deletedAt: at, peekers: [] }]],
  ], mode);
  assert.equal(loadPeekRecords()[0].cleared, false);
  await runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
  assert.equal(loadPeekRecords()[0].cleared, true);
});

for (const mode of ["合併", "雲端保留", "覆蓋"] as const) test(`8 ${mode}：正在把感想寫進記憶，同時還原「已經刪掉」的備份（紀錄先到、手記後到）：記憶歸零`, async t => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300), before = (await exported()).records;
  // 別台：看過、刪掉、清好，真的匯出一份
  await runNotePeekCheck();
  await deleteMyNote(note.id);
  const theirs = await exported(), mineKey = peekRecordKey(note.id, a), at = new Date(ago(90)).toISOString();
  // 那台還有很多別篇的紀錄，照鍵的順序排在這一篇和手記清單中間：手記的刪除標記要過一陣子才輪到
  const others = Array.from({ length: 40 }, (_, i) => ({ noteId: `mynote_z${i}`, characterId: a, characterName: "阿澈", state: "done", at, thought: "別篇", remembered: true }));
  theirs.records = [...theirs.records, ...others.map(one => ({ key: peekRecordKey(one.noteId, a), value: JSON.stringify(one) }))].sort((x, y) => x.key.localeCompare(y.key)).filter(record => record.key !== PEEK_SETTINGS_KEY);
  assert.deepEqual([theirs.records[0].key, theirs.records.at(-1)!.key], [mineKey, MY_NOTES_KEY]);
  // 換回這台：還沒看過
  await kvTransaction(async tx => { tx.set(mineKey, null); for (const { key, value } of before) tx.set(key, value); });
  let bringing: ReturnType<typeof importSource> | undefined, hit = false;
  const watch = () => {
    const mine = loadPeekRecords(note.id)[0];
    // 感想剛寫好、正要寫記憶
    if (mine?.state === "done" && mine.memoryAt && !mine.remembered) bringing ??= importSource(theirs, mode !== "合併", undefined, undefined, false, mode === "雲端保留");
    // 記憶寫完了，紀錄已經是刪掉、手記的刪除標記還沒到
    if (bringing && mine?.remembered && loadMyNotes().some(one => one.id === note.id)) hit = true;
  };
  window.addEventListener(notesModule.MY_NOTES_EVENT, watch);
  t.after(() => window.removeEventListener(notesModule.MY_NOTES_EVENT, watch));
  await runNotePeekCheck();
  assert.deepEqual((await bringing!).errors, []);
  assert.ok(hit, "真的走到那個空窗");
  await runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
  assert.deepEqual([loadPeekRecords(note.id)[0].state, loadPeekRecords(note.id)[0].thought, loadPeekRecords(note.id)[0].cleared, loadMyNotes().length], ["removed", undefined, true, 0]);
});

test("8 手記已經刪掉、紀錄卻停在別的樣子：下一次檢查一律收成刪掉，記憶清掉", async () => {
  for (const [state, extra] of [["done", { thought: "舊感想", remembered: true }], ["sending", {}], ["failed", {}], ["removed", { remembered: true }]] as const) {
    await reset();
    const { a } = await pair(), at = new Date(ago(90)).toISOString(), noteId = `stuck_${state}_${a}`;
    await saveMemoryEntry({ id: `mem_notepeek_${noteId}_${a}`, characterId: a, sourceApp: "diary", type: "long_term", content: "殘留的", importance: 0.5, createdAt: at, updatedAt: at, metadata: { private: true, myNoteId: noteId } });
    await kvTransaction(async tx => {
      tx.set(peekRecordKey(noteId, a), JSON.stringify({ noteId, characterId: a, characterName: "阿澈", state, at, ...extra }));
      tx.set(MY_NOTES_KEY, JSON.stringify([{ id: noteId, title: "", body: "", createdAt: at, updatedAt: at, deletedAt: at, peekers: [] }]));
    });
    await runNotePeekCheck();
    assert.deepEqual(await memoriesOf(a), [], state);
    assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.cleared]), [["removed", undefined, true]], state);
  }
});

test("8 刪掉是終點：之後不管誰來改這一格，都不會變回別的、也不會弄丟「還沒清」", async () => {
  const { a } = await pair(), at = new Date(ago(90)).toISOString(), noteId = "gone_note";
  const gone = { noteId, characterId: a, characterName: "阿澈", state: "removed" as const, at, cleared: false };
  await kvTransaction(async tx => { tx.set(peekRecordKey(noteId, a), JSON.stringify(gone)); });
  const { changePeekRecord } = notesModule;
  for (const next of [null, { ...gone, state: "done" as const, thought: "晚到的" }, { ...gone, cleared: undefined }]) {
    await changePeekRecord(noteId, a, () => next);
    const [record] = loadPeekRecords(noteId);
    assert.deepEqual([record?.state, record?.thought, record?.cleared], ["removed", undefined, false]);
  }
  await changePeekRecord(noteId, a, ({ record }) => ({ ...record!, cleared: true }));
  assert.equal(loadPeekRecords(noteId)[0].cleared, true, "對照：真的清好了標得上去");
});

test("8 別的分頁刪了舊的、寫了新的，這一頁拿著舊快取匯出：照資料庫的", async () => {
  const { a } = await pair();
  await enable([a]);
  const old = await write(300, "要刪掉的舊內文");
  await runNotePeekCheck();
  const other = await openTab();
  await other.deleteMyNote(old.id);
  await other.saveMyNote({ title: "", body: "別頁新寫的" });
  await other.updatePeekSettings({ delayMinutes: 1440 });
  assert.match(kvGet(MY_NOTES_KEY)!, /要刪掉的舊內文/, "這一頁的快取還是舊的");
  const text = (await exported()).records.map(record => record.value).join("\n");
  assert.doesNotMatch(text, /要刪掉的舊內文|原來你還惦記著|"done"/);
  assert.match(text, /別頁新寫的/);
  assert.match(text, /"delayMinutes":1440/);
});

test("8 舊快取的這一頁合併還原設定：照資料庫判斷，別頁剛打開的不會被當成沒有", async () => {
  const { a } = await pair(), other = await openTab();
  await other.updatePeekSettings({ enabled: true, delayMinutes: 1440 });
  assert.equal(kvGet(PEEK_SETTINGS_KEY), null);
  await restore([[PEEK_SETTINGS_KEY, { enabled: false, characterIds: [a], delayMinutes: 5, since: {} }]], "合併");
  assert.deepEqual([loadPeekSettings().enabled, loadPeekSettings().delayMinutes], [true, 1440]);
});

test("8 備份裡已經刪掉的：手機上那篇、感想和記憶一起清掉", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300);
  await runNotePeekCheck();
  const at = new Date().toISOString();
  await restore([[MY_NOTES_KEY, [{ id: note.id, title: "", body: "", createdAt: note.createdAt, updatedAt: at, deletedAt: at, peekers: [] }]]], "合併");
  assert.equal(loadMyNotes().length, 0);
  await runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.cleared]), [["removed", undefined, true]]);
});
