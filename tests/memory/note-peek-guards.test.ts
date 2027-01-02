// 偷看手記的八道防線：群聊零外洩、送出前最後一刻再確認、綁定送出的那一份、刪除蓋過晚到的結果、只連線一次、
// 沒有 Web Locks 也只佔一次且讀不到就停、多分頁各改各的、備份合併不倒退。資料庫照規格排隊（helpers/dexie-db），連線全是假的。
import { ago, broken, enable, idbFaults, onFetch, openTab, pair, reset, sent, setModel, storedNote, write } from "./helpers/note-peek-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { createGroupSession, pushChatMessage, loadChatMessages } from "../../lib/chat-storage";
import { getChatPluginHookBus } from "../../lib/chat-plugin-hooks";
import { importSource } from "../../lib/data-management/idb";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { resolveDiaryVoice } from "../../lib/diary-entry-engine";
import { kvGet, kvTransaction } from "../../lib/kv-db";
import { memoriesFor } from "../../lib/memory-access";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryConfig, saveMemoryEntry } from "../../lib/memory-storage";
import { loadMyNotes, loadPeekRecords, loadPeekSettings, MY_NOTES_KEY, peekRecordKey, PEEK_SETTINGS_KEY, saveMyNote, updatePeekSettings, type MyNote, type PeekRecord } from "../../lib/my-notes-storage";
import { deleteMyNote, runNotePeekCheck } from "../../lib/note-peek";
import { loadBindingConfig, loadPresets, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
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
  ["改了字", note => saveMyNote({ id: note.id, title: note.title, body: "改成別的" }, ago(200))],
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
    else if (name === "改了字") await other.saveMyNote({ id: note.id, title: note.title, body: "改成別的" }, ago(200));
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
    await saveMyNote({ id: note.id, title: note.title, body: "取消以後才寫的秘密" });
    return undefined;
  });
  await runNotePeekCheck();
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.deepEqual(await memoriesOf(a), []);
  assert.deepEqual(loadPeekRecords().map(record => [record.state, record.thought, record.memory]), [["failed", undefined, undefined]]);
});

test("3 等回覆時只改了字（還勾著）、記憶晚點才補寫：記的是送出的那一份", async () => {
  const { a } = await pair();
  await enable([a]);
  const note = await write(300, "送出時寫著薄荷");
  onFetch(async () => { await saveMyNote({ id: note.id, title: "新標題", body: "後來才寫的秘密" }); return undefined; });
  idbFaults.op = kind => { if (kind === "put") throw new DOMException("滿了", "QuotaExceededError"); };
  await runNotePeekCheck();
  assert.deepEqual(await memoriesOf(a), []);
  idbFaults.op = undefined;
  await runNotePeekCheck();
  const [memory] = await memoriesOf(a);
  assert.match(memory, /薄荷/);
  assert.doesNotMatch(memory, /新標題|秘密/);
  assert.equal(sent.length, 1);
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
  assert.equal(await other.saveMyNote({ id: note.id, title: "", body: "舊畫面存回來" }), null);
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
  await assert.rejects(saveMyNote({ id: note.id, title: "", body: "壞掉時存的" }));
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

// ── 7 ──
test("7 兩個分頁各寫一篇、各改一篇：都留著", async () => {
  await pair();
  const first = await write(500, "原本就有的");
  const [one, two] = [await openTab(), await openTab()];
  await Promise.all([one.saveMyNote({ title: "", body: "甲頁寫的" }), two.saveMyNote({ title: "", body: "乙頁寫的" })]);
  await one.saveMyNote({ id: first.id, title: "", body: "甲頁改過" });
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

// ── 8 ──
const restore = (rows: Array<[string, unknown]>, mode: "合併" | "雲端保留" | "覆蓋") => importSource({ type: "kv", records: rows.map(([key, value]) => ({ key, value: JSON.stringify(value) })) }, mode !== "合併", undefined, undefined, false, mode === "雲端保留");
for (const mode of ["合併", "雲端保留", "覆蓋"] as const) {
  test(`8 ${mode}：同一篇留比較新的，刪掉的不回來，手機上多的照留`, async () => {
    await pair();
    const kept = await write(500, "很早寫的"), gone = await write(400, "要刪的"), extra = await write(300, "只有手機有");
    const backup = [kept, gone].map(note => ({ ...note }));
    await saveMyNote({ id: kept.id, title: "", body: "手機上改過" }, ago(100));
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
    await saveMyNote({ id: before.id, title: "", body: "關閉期間改的" }, ago(250));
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
