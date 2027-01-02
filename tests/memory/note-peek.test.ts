// 偷看手記：預設關、只給勾選的角色、到時間才看、每篇每位最多一次、感想和記憶只歸看的那一位、全部暫停不送（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { kvKeysWithPrefix, kvRemove, kvSet } from "../../lib/kv-db";
import { setAutoApiPaused, AUTO_API_PAUSED_KEY } from "../../lib/auto-api-pause";
import { memoriesFor } from "../../lib/memory-access";
import { loadPeekRecords, loadPeekSettings, MY_NOTES_KEY, PEEK_RECORD_PREFIX, PEEK_SETTINGS_KEY, saveMyNote, savePeekSettings } from "../../lib/my-notes-storage";
import { buildPeekRequest, deleteMyNote, runNotePeekCheck } from "../../lib/note-peek";
import { getDataModule } from "../../lib/data-management/modules";

const SECRET = "窗台那盆薄荷又活過來了";
const MIN = 60_000, ago = (minutes: number) => Date.now() - minutes * MIN;

/** 真正送出去的每一份（所有訊息接起來） */
const sent: string[] = [];
const model = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => {
  sent.push((JSON.parse(init.body).messages as Array<{ content: string }>).map(m => m.content).join("\n"));
  return (model as never as (u: string, i: unknown) => Promise<Response>)(url, init);
}) as never;

beforeEach(() => {
  for (const key of [MY_NOTES_KEY, PEEK_SETTINGS_KEY, AUTO_API_PAUSED_KEY, ...kvKeysWithPrefix(PEEK_RECORD_PREFIX)]) kvRemove(key);
  idbFaults.kv = undefined;
  sent.length = 0;
  setModel(() => "原來你還惦記著那盆草。");
});

/** 兩位角色：阿澈勾選、小禾沒勾 */
function pair() {
  const a = newChar({ name: "阿澈" }), b = newChar();
  const people = [a, b].map((one, i) => ({ id: one.id, name: i ? "小禾" : "阿澈", persona: i ? "花店老闆" : "站長", avatar: null, tags: [] }));
  kvSet("ai_phone_characters_v1", JSON.stringify(people));
  return { a: a.id, b: b.id };
}
const enable = (ids: string[], delayMinutes = 60) => savePeekSettings({ enabled: true, characterIds: ids, delayMinutes }, ago(600));
const write = (minutesAgo: number, body = SECRET) => saveMyNote({ title: "薄荷", body }, ago(minutesAgo))!;

test("預設關閉：寫了很久也不呼叫；勾了角色沒打開開關也一樣", async () => {
  const { a } = pair();
  write(300);
  assert.equal(loadPeekSettings().enabled, false);
  await runNotePeekCheck();
  savePeekSettings({ characterIds: [a] }, ago(600));
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  assert.equal(loadPeekRecords().length, 0);
});

test("沒勾選的角色：不呼叫、組提示詞那層也擋；送出的只有勾選那位的", async () => {
  const { a, b } = pair();
  enable([a]);
  const note = write(300);
  await assert.rejects(buildPeekRequest(note.id, b));
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.match(sent[0], new RegExp(SECRET));
  assert.match(sent[0], /站長/);
  assert.doesNotMatch(sent[0], /花店老闆/);
  assert.deepEqual(loadPeekRecords().map(r => r.characterId), [a]);
});

test("佔住之後、送出之前取消勾選：不送，這次不算", async () => {
  const { a } = pair();
  enable([a]);
  write(300);
  idbFaults.kv = key => { if (key.startsWith(PEEK_RECORD_PREFIX)) savePeekSettings({ characterIds: [] }); };
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  assert.equal(loadPeekRecords().length, 0);
});

test("打開、勾選之前寫的不看", async () => {
  const { a } = pair();
  write(900);
  enable([a]);
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
});

test("時間沒到不看；到了看一次；重複排程、同時兩次、重開都不再呼叫", async () => {
  const { a } = pair();
  enable([a]);
  write(30);
  await runNotePeekCheck();
  assert.equal(sent.length, 0);
  savePeekSettings({ delayMinutes: 20 });
  await Promise.all([runNotePeekCheck(), runNotePeekCheck()]);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("寫失敗不重試", async () => {
  const { a } = pair();
  enable([a]);
  write(300);
  setModel(() => ({ status: 400 }));
  await runNotePeekCheck();
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
  assert.equal(loadPeekRecords()[0].state, "failed");
});

test("每位勾選的各看一次；感想留在那一篇；記憶只有看的那位讀得到，有別人在的場合不帶", async () => {
  const { a, b } = pair();
  enable([a, b]);
  const note = write(300);
  setModel(prompt => prompt ? "原來你還惦記著那盆草。" : "");
  await runNotePeekCheck();
  assert.equal(sent.length, 2);
  assert.deepEqual(loadPeekRecords(note.id).map(r => [r.state, r.thought, r.remembered]), [["done", "原來你還惦記著那盆草。", true], ["done", "原來你還惦記著那盆草。", true]]);
  // 第二位送出的內容裡沒有第一位的感想
  assert.doesNotMatch(sent[1], /原來你還惦記著/);
  const of = async (id: string, others = false) => (await memoriesFor(others).list(id)).longTerm.map(m => m.content).join("\n");
  assert.match(await of(a), /阿澈偷看了[\s\S]*薄荷/);
  assert.doesNotMatch(await of(a), /小禾/);
  assert.match(await of(b), /小禾偷看了/);
  assert.doesNotMatch(await of(b), /阿澈/);
  assert.doesNotMatch(await of(a, true), /薄荷/);
});

test("沒勾選的那位讀不到手記；刪掉手記，感想和記憶一起沒了，也不會重看", async () => {
  const { a, b } = pair();
  enable([a]);
  const note = write(300);
  await runNotePeekCheck();
  assert.equal((await memoriesFor(false).list(b)).longTerm.length, 0);
  await deleteMyNote(note.id);
  assert.equal((await memoriesFor(false).list(a)).longTerm.length, 0);
  assert.deepEqual(loadPeekRecords().map(r => [r.state, r.thought]), [["removed", undefined]]);
  await runNotePeekCheck();
  assert.equal(sent.length, 1);
});

test("全部暫停：不呼叫；恢復後才看", async () => {
  const { a } = pair();
  enable([a]);
  write(300);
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
