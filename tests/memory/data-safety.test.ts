// 日記不限篇數、匯出前等寫完並標出沒存到的、匯入前核對有沒有少、大量寫入沒完成時擋離開、失敗次數不進備份（假資料）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { DurableTable, hasUnfinishedWrites, pendingWriteCount, retryPendingWrites, UNSAVED_CHANGED_EVENT, waitForWrites } from "../../lib/durable-table";
import { deleteDiaryEntry, loadDiaryEntries, saveDiaryEntries, setDiaryEntryPhoto } from "../../lib/diary-entry-storage";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { DIARY_PHOTO_ID_PREFIX } from "../../lib/diary-entry-storage";
import { BackupIncompleteError, checkBackupBlob, createBackupBlob, describeBackupGaps, importBackupBlob, readBackupManifest } from "../../lib/data-management/backup";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { DEVICE_ONLY_KV_KEYS } from "../../lib/data-management/idb";
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet } from "../../lib/kv-db";

// JSZip 讀 Blob 要用瀏覽器的 FileReader；測試環境沒有，補一個夠用的
(globalThis as { FileReader?: unknown }).FileReader ??= class {
  onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};

(window as { location?: unknown }).location ??= { origin: "http://test" };

const MAIN = "ai_phone_diary_entries_v1", OLD = "ai_phone_diary_entries_old_";
const entry = (i: number, over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: `d${i}`, characterId: "c", characterName: "阿澈", title: `第 ${i} 篇`, dateLabel: "", mood: "", weather: "", tags: [], body: `內容 ${i}`, blocks: [],
  trigger: "manual", createdAt: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000).toISOString(), updatedAt: "", ...over,
} as DiaryEntry);
const clearDiary = () => { for (const key of [MAIN, ...kvKeysWithPrefix(OLD)]) kvRemove(key); };

test("日記：499、500、501、1300 篇都不少，最早的還在；存一篇只重寫最近那段", () => {
  for (const count of [499, 500, 501, 1300]) {
    clearDiary();
    saveDiaryEntries(Array.from({ length: count }, (_, i) => entry(i)));
    const all = loadDiaryEntries();
    assert.equal(all.length, count);
    assert.deepEqual([all[0].id, all.at(-1)!.id], [`d${count - 1}`, "d0"]);
  }
  assert.ok(JSON.parse(kvGet(MAIN)!).length <= 500);
  const old = kvKeysWithPrefix(OLD).sort(), before = old.map(key => kvGet(key));
  saveDiaryEntries([entry(5000), ...loadDiaryEntries()]);
  assert.deepEqual(old.map(key => kvGet(key)), before, "舊的那幾段不動");
  assert.equal(loadDiaryEntries().length, 1301);
  deleteDiaryEntry("d0");
  assert.equal(loadDiaryEntries().some(item => item.id === "d0"), false);
  assert.equal(loadDiaryEntries().length, 1300);
  // 舊的那篇換照片：找得到、留得住
  assert.equal(setDiaryEntryPhoto("d3", { assetId: `${DIARY_PHOTO_ID_PREFIX}p1`, source: "upload" }), true);
  assert.equal(loadDiaryEntries().length, 1300);
  assert.ok(loadDiaryEntries().find(item => item.id === "d3")!.photo);
});

test("日記：原本 450 篇的資料讀出來不變；搬到一半重複了只算一次；壞掉的一段不會被洗掉", () => {
  clearDiary();
  const raw = JSON.stringify(Array.from({ length: 450 }, (_, i) => entry(i)));
  kvSet(MAIN, raw);
  assert.equal(loadDiaryEntries().length, 450);
  assert.equal(kvGet(MAIN), raw, "只讀不改寫");
  kvSet(`${OLD}0001`, JSON.stringify([entry(0), entry(1), entry(-5)]));
  assert.equal(loadDiaryEntries().length, 451);
  kvSet(`${OLD}0002`, "[壞掉");
  saveDiaryEntries([entry(900), ...loadDiaryEntries()]);
  assert.equal(kvGet(`${OLD}0002`), "[壞掉");
  assert.equal(loadDiaryEntries().length, 452);
  clearDiary();
});

test("日記舊的那幾段也在備份範圍", () => {
  assert.ok(DATA_MODULES.some(module => module.sources.some(source => source.type === "kv" && source.prefixes?.includes(OLD))));
});

/** 會慢慢寫、也能裝成空間滿的假資料表 */
function slowTable() {
  const rows = new Map<string, { id: string }>(), gates: Array<() => void> = [];
  const state = { full: false };
  const step = async () => { await new Promise<void>(resolve => gates.push(resolve)); if (state.full) throw Object.assign(new Error("quota"), { name: "QuotaExceededError" }); };
  const table = {
    async put(row: { id: string }) { await step(); rows.set(row.id, row); },
    async bulkPut(list: Array<{ id: string }>) { await step(); for (const row of list) rows.set(row.id, row); },
  };
  return { rows, state, open: () => gates.splice(0).forEach(go => go()), writes: new DurableTable<{ id: string }>({ name: "Fake", close() {}, transaction: async (_m: string, _t: unknown, run: () => Promise<void>) => run() } as never, table as never, row => row.id) };
}

test("大量寫入：還沒完成時匯出和離開都會等，平常一則不擋；空間滿的那幾筆算得出來、補好就消失", async () => {
  const { rows, state, open, writes } = slowTable();
  void writes.put({ id: "one" });
  assert.equal(hasUnfinishedWrites(), false, "平常傳一則不擋離開");
  void writes.putMany(Array.from({ length: 200 }, (_, i) => ({ id: `m${i}` })));
  assert.equal(hasUnfinishedWrites(), true);
  let done = false;
  const wait = waitForWrites().then(left => { done = true; return left; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(done, false, "還在等");
  open();
  assert.equal(await wait, 0);
  assert.equal(rows.size, 201); assert.equal(hasUnfinishedWrites(), false);

  let changed = 0;
  window.addEventListener(UNSAVED_CHANGED_EVENT, () => { changed += 1; });
  state.full = true;
  const failed = writes.put({ id: "滿" }).catch(() => undefined); open(); await failed;
  assert.equal(writes.isPending("滿"), true); assert.equal(pendingWriteCount(), 1);
  const timer = setInterval(open, 2);
  timer.unref();
  assert.equal(await waitForWrites(), 1);
  const backup = await createBackupBlob(["memory"]);
  assert.match(backup.warnings.join(), /這份備份不完整：還有 1 筆沒存進手機/);
  assert.deepEqual(backup.manifest.unsaved, { records: 1, messages: 0 });
  state.full = false;
  await retryPendingWrites();
  clearInterval(timer);
  assert.equal(writes.isPending("滿"), false);
  assert.ok(changed >= 1);
  assert.equal((await createBackupBlob(["memory"])).manifest.unsaved, undefined);
});

async function without(blob: Blob, change: (zip: JSZip) => void | Promise<void>): Promise<Blob> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  await change(zip);
  return new Blob([await zip.generateAsync({ type: "arraybuffer" })]);
}

test("匯入前先核對：少了整份、壞掉、筆數不對都先停下來，什麼都不寫；使用者決定後才匯入其他的", async () => {
  newChar();
  kvSet("float_memory_style_v1", JSON.stringify({ a: "強" }));
  kvSet("float_char_mood_v1", JSON.stringify({ a: 1 }));
  const { blob, manifest } = await createBackupBlob(["memory"]);
  const files = manifest.modules[0].files!;
  const target = files.find(file => file.records > 0)!;
  assert.deepEqual(await checkBackupBlob(blob), []);
  const missing = await without(blob, zip => { zip.remove(target.name); });
  assert.equal((await readBackupManifest(missing)).modules[0].records, manifest.modules[0].records, "清單本身看不出來");
  kvRemove("float_memory_style_v1");
  await assert.rejects(importBackupBlob(missing, ["memory"]), (error: unknown) => error instanceof BackupIncompleteError && /「記憶」應該有 \d+ 筆/.test(error.message) && /手機上的資料沒有變動/.test(error.message));
  assert.equal(kvGet("float_memory_style_v1"), null, "還沒決定前什麼都不寫");
  assert.equal((await checkBackupBlob(await without(blob, zip => { zip.file(target.name, "{壞掉"); }))).length, 1);
  await importBackupBlob(missing, ["memory"], { allowGaps: true });
  // 舊備份：沒有逐檔清單，用總筆數對
  const older = (drop: boolean) => without(blob, async zip => {
    const old = JSON.parse(await zip.file("manifest.json")!.async("string"));
    for (const item of old.modules) delete item.files;
    zip.file("manifest.json", JSON.stringify(old));
    if (drop) zip.remove(target.name);
  });
  assert.deepEqual(await checkBackupBlob(await older(false)), []);
  assert.equal((await checkBackupBlob(await older(true))).length, 1);
  await importBackupBlob(await older(false), ["memory"]);
  assert.equal(kvGet("float_memory_style_v1"), JSON.stringify({ a: "強" }));
  assert.match(describeBackupGaps([{ moduleId: "chat", label: "聊天", expected: 3, found: 0 }]), /「聊天」應該有 3 筆，檔案裡沒有/);
});

test("記憶整理的失敗次數和重試時間：不進備份、舊備份裡有的略過，清理時照樣清掉", async () => {
  const keys = ["float_memory_summary_backoff_v1", "float_memory_core_backoff_v1"];
  const memory = DATA_MODULES.find(module => module.id === "memory")!;
  assert.deepEqual([...DEVICE_ONLY_KV_KEYS].sort(), memory.sources.flatMap(source => source.type === "kv" ? source.deviceKeys ?? [] : []).sort());
  for (const key of keys) kvSet(key, JSON.stringify({ a: { failures: 2, lastAttemptAt: 1 } }));
  kvSet("float_memory_style_v1", "{}");
  const { blob } = await createBackupBlob();
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  for (const name of Object.keys(zip.files).filter(item => item.endsWith(".json"))) {
    assert.doesNotMatch(await zip.file(name)!.async("string"), /backoff_v1/, name);
  }
  for (const key of keys) kvRemove(key);
  const old = await without(blob, async item => {
    const name = Object.keys(item.files).filter(file => file.startsWith("modules/memory/")).at(-1)!;
    const payload = JSON.parse(await item.file(name)!.async("string"));
    payload.sources = [{ type: "kv", records: [...keys.map(key => ({ key, value: "{\"a\":{\"failures\":2}}" })), { key: "float_memory_temperament_v1", value: "{\"a\":\"冷\"}" }] }];
    item.file(name, JSON.stringify(payload));
  });
  await importBackupBlob(old, ["memory"], { allowGaps: true, overwrite: true });
  assert.deepEqual(keys.map(key => kvGet(key)), [null, null]);
  assert.equal(kvGet("float_memory_temperament_v1"), "{\"a\":\"冷\"}");
});
