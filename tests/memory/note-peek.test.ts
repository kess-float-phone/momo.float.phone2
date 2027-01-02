// 偷看手記：預設關、只給勾選的角色、到時間才看、每篇每位最多一次、感想和記憶只歸看的那一位、全部暫停不送（假 API）
import { ago, enable, pair, reset, sent, setModel, write } from "./helpers/note-peek-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { memoriesFor } from "../../lib/memory-access";
import { loadMyNotes, loadPeekRecords, loadPeekSettings, MY_NOTES_KEY, PEEK_RECORD_PREFIX, PEEK_SETTINGS_KEY, saveMyNote, updatePeekSettings } from "../../lib/my-notes-storage";
import { deleteMyNote, runNotePeekCheck } from "../../lib/note-peek";
import { getDataModule } from "../../lib/data-management/modules";

beforeEach(reset);

test("預設關閉：寫了很久也不呼叫；勾了角色沒打開開關也一樣", async () => {
  const { a } = await pair();
  await write(300);
  assert.equal(loadPeekSettings().enabled, false);
  await runNotePeekCheck();
  await updatePeekSettings({ character: { id: a, on: true } }, ago(600));
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  assert.equal(loadPeekRecords().length, 0);
});

test("沒勾選的角色不呼叫；送出的只有勾選那位的", async () => {
  const { a } = await pair();
  await enable([a]);
  await write(300);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /窗台那盆薄荷又活過來了/);
  assert.match(sent[0].text, /站長/);
  assert.doesNotMatch(sent[0].text, /花店老闆/);
  assert.deepEqual(loadPeekRecords().map(r => r.characterId), [a]);
});

test("打開、勾選之前寫的不看；關掉再打開，中間和之前寫的也不看", async () => {
  const { a } = await pair();
  await write(900);
  await enable([a]);
  await write(500);
  await updatePeekSettings({ enabled: false }, ago(400));
  await write(300);
  await updatePeekSettings({ enabled: true }, ago(200));
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
});

test("時間沒到不看；到了看一次；重複排程、同時兩次、重開都不再呼叫", async () => {
  const { a } = await pair();
  await enable([a]);
  await write(30);
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  await updatePeekSettings({ delayMinutes: 20 });
  await Promise.all([runNotePeekCheck(), runNotePeekCheck()]);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("寫失敗不重試", async () => {
  const { a } = await pair();
  await enable([a]);
  await write(300);
  setModel(() => ({ status: 400 }));
  await runNotePeekCheck();
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.equal(loadPeekRecords()[0].state, "failed");
});

test("每位勾選的各看一次；感想留在那一篇；記憶只有看的那位讀得到", async () => {
  const { a, b } = await pair();
  await enable([a, b]);
  const note = await write(300);
  await runNotePeekCheck();
  assert.equal(sent.length, 2);
  assert.deepEqual(loadPeekRecords(note.id).map(r => [r.state, r.thought, r.remembered, r.memory]), [["done", "原來你還惦記著那盆草。", true, undefined], ["done", "原來你還惦記著那盆草。", true, undefined]]);
  // 第二位送出的內容裡沒有第一位的感想
  assert.doesNotMatch(sent[1].text, /原來你還惦記著/);
  const of = async (id: string) => (await memoriesFor(false).list(id)).longTerm.map(m => m.content).join("\n");
  assert.match(await of(a), /阿澈偷看了[\s\S]*薄荷/);
  assert.doesNotMatch(await of(a), /小禾/);
  assert.match(await of(b), /小禾偷看了/);
  assert.doesNotMatch(await of(b), /阿澈/);
});

test("刪掉手記，感想和記憶一起沒了，也不會重看、不能再改", async () => {
  const { a, b } = await pair();
  await enable([a]);
  const note = await write(300);
  await runNotePeekCheck();
  assert.equal((await memoriesFor(false).list(a)).longTerm.length, 1);
  assert.equal((await memoriesFor(false).list(b)).longTerm.length, 0);
  assert.equal(await deleteMyNote(note.id), true);
  assert.equal((await memoriesFor(false).list(a)).longTerm.length, 0);
  assert.deepEqual(loadPeekRecords().map(r => [r.state, r.thought, r.cleared]), [["removed", undefined, true]]);
  assert.equal(loadMyNotes().length, 0);
  assert.equal(await saveMyNote({ id: note.id, title: "", body: "又寫回來" }), null);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("全部暫停：不呼叫；恢復後才看", async () => {
  const { a } = await pair();
  await enable([a]);
  await write(300);
  setAutoApiPaused(true);
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  assert.equal(loadPeekRecords().length, 0);
  setAutoApiPaused(false);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("手記、設定、紀錄都在備份清單裡", () => {
  const kv = getDataModule("apps")!.sources.find(source => source.type === "kv") as { keys: string[]; prefixes: string[] };
  assert.ok(kv.keys.includes(MY_NOTES_KEY) && kv.keys.includes(PEEK_SETTINGS_KEY) && kv.prefixes.includes(PEEK_RECORD_PREFIX));
});
