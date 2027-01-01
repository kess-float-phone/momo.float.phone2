// 複查後的兩點：同一條裡很像的兩件事只改她說的那件；消化寫到一半被關掉，下次先退回去再做
process.env.TZ = "Asia/Taipei";
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { idbFaults } from "./helpers/fake-idb";
import { kvGet, kvSet } from "../../lib/kv-db";
import { DIGEST_BACKUP_KEY, lastDigestRun, runDigest, undoLastDigest } from "../../lib/memory-digest";
import { loadMemoryEntries, saveMemoryEntry } from "../../lib/memory-storage";
import { saveCognitionBlock } from "../../lib/memory-cognition";


const DAY = 86_400_000, iso = (ago: number) => new Date(Date.now() - ago).toISOString();
/** 記憶和認知現在的樣子（不看更新時間、向量） */
const look = async (id: string) => JSON.stringify((await loadMemoryEntries(id)).map(({ updatedAt: _u, embedding: _e, metadata, ...rest }) => ({ ...rest, metadata: Object.fromEntries(Object.entries(metadata ?? {}).sort()) })).sort((a, b) => a.id < b.id ? -1 : 1));
const REPLY = JSON.stringify({
  unresolved: [{ id: "A1", action: "resolve" }, { id: "A2", action: "deepen" }],
  worry: [{ content: "我擔心小滿最近太累", importance: 3, from: ["E1"] }],
  distill: [{ text: "小滿看到月亮會停下來拍照", block: "user_likes", from: ["E1", "E2"] }],
});
async function person() {
  const { id } = newChar({}, { vectorRecallEnabled: false });
  for (const [n, text] of [["a", "小滿看到月亮停下來拍照，說最近好累"], ["b", "小滿又看到月亮，停下來拍照"]]) await put(id, `${id}${n}`, text, { createdAt: iso(2 * DAY), metadata: { room: "recent" } } as never);
  for (const [n, text, importance] of [["y", "擔心考試", 0.6], ["z", "擔心搬家", 0.5]] as const) await put(id, `${id}${n}`, text, { createdAt: iso(3 * DAY), importance, metadata: { room: "unresolved", unresolvedState: "open" } } as never);
  const block = (await import("../../lib/memory-types")).COGNITION_BLOCKS[0].id;
  await saveCognitionBlock(id, block, [{ text: "原本就知道的一件事", since: iso(5 * DAY), seen: 1 }]);
  setModel(() => REPLY.replace("user_likes", block));
  return { id, before: await look(id) };
}
/** 寫到 stop 說的那一筆時整個關掉：之後什麼都寫不進去，重開時讀到的是關掉那一刻存著的樣子 */
async function killed(id: string, stop: (row: Record<string, unknown>, n: number) => boolean) {
  let n = 0, saved: string | null = null;
  idbFaults.op = (kind, row) => {
    if (saved !== null) throw new Error("關掉了");
    if (kind === "put" && stop(row!, ++n)) { saved = kvGet(DIGEST_BACKUP_KEY); throw new Error("關掉了"); }
  };
  try { await runDigest(id, "阿澈", { force: true }); } finally { delete idbFaults.op; }
  assert.ok(saved, "真的停在那裡"); kvSet(DIGEST_BACKUP_KEY, saved!);
}
const STOPS: Array<[string, (row: Record<string, unknown>, n: number) => boolean]> = [["寫完第一條", (_r, n) => n === 2], ["寫認知前", row => row.type === "cognition"]];
test("2 寫到一半被關掉：下次先退回消化前的樣子再做，不會重複", async () => {
  const done = await person(); assert.equal((await runDigest(done.id, "阿澈", { force: true })).success, true);
  const whole = await loadMemoryEntries(done.id);
  assert.ok(whole.some(entry => entry.type === "cognition" && JSON.stringify(entry).includes("停下來拍照")), "這份回覆真的會寫認知");
  assert.equal(lastDigestRun(done.id)?.unfinished, undefined, "寫完就拿掉記號");
  for (const [name, stop] of STOPS) {
    const { id, before } = await person();
    await killed(id, stop);
    assert.notEqual(await look(id), before, name);
    let seen = "";
    const answer = REPLY.replace("user_likes", (await import("../../lib/memory-types")).COGNITION_BLOCKS[0].id);
    setModel(async () => { seen = await look(id); return answer; });
    const again = await runDigest(id, "阿澈", { force: true });
    assert.equal(again.success, true, `${name}：${again.error}`);
    assert.equal(seen, before, `${name}：先退回去才問`); assert.equal(calls.length, 1);
    const all = await loadMemoryEntries(id);
    assert.equal(all.length, whole.length, `${name}：一條都沒多、沒少`);
    assert.equal(all.filter(entry => entry.content.includes("太累")).length, 1);
    assert.deepEqual(JSON.parse(kvGet(DIGEST_BACKUP_KEY)!).runs[id].map((run: { unfinished?: true }) => run.unfinished), [undefined]);
  }
});
test("2 退回時她中途改過的不蓋掉", async () => {
  for (const [name, stop] of STOPS) {
    const { id } = await person(); await killed(id, stop);
    const one = (key: string) => loadMemoryEntries(id).then(all => all.find(entry => entry.id === `${id}${key}`)!);
    const y = await one("y"), z = await one("z");
    await saveMemoryEntry({ ...y, content: "她改寫過的擔心", metadata: { ...y.metadata, room: "recent", editedByUser: true } });
    await saveMemoryEntry({ ...z, importance: 0.9 });
    await saveMemoryEntry({ ...z, id: `${id}new`, content: "她自己加的一條", metadata: { room: "recent" } });
    assert.deepEqual(await undoLastDigest(id), { success: true });
    assert.equal((await one("y")).content, "她改寫過的擔心", name); assert.equal((await one("y")).metadata?.room, "recent", name);
    assert.equal((await one("z")).importance, 0.9, name); assert.ok(await one("new"));
  }
});
test("2 其實寫完了、只是記號沒拿掉：不退、不重做", async () => {
  const { id } = await person();
  assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
  const after = await look(id), store = JSON.parse(kvGet(DIGEST_BACKUP_KEY)!);
  store.runs[id][0].unfinished = true; kvSet(DIGEST_BACKUP_KEY, JSON.stringify(store));
  let seen = ""; setModel(async () => { seen = await look(id); return "{}"; });
  await runDigest(id, "阿澈", { force: true });
  assert.equal(seen || await look(id), after); assert.equal(JSON.parse(kvGet(DIGEST_BACKUP_KEY)!).runs[id][0].unfinished, undefined);
});
test("2 拿掉記號那次寫不進去：照樣算完成，不會被退掉", async () => {
  const { id } = await person(); let n = 0;
  idbFaults.kv = key => { if (key === DIGEST_BACKUP_KEY && ++n > 1) throw new Error("寫不進去"); };
  let result; try { result = await runDigest(id, "阿澈", { force: true }); } finally { delete idbFaults.kv; }
  assert.equal(result.success, true); assert.ok(n > 1);
  assert.equal(lastDigestRun(id)?.unfinished, undefined);
});
test("2 另一個分頁正在消化：不退它寫到一半的，也不打 API；按復原也先擋著", async () => {
  const { id } = await person(); await killed(id, STOPS[0][1]);
  const half = await look(id); calls.length = 0;
  const nav = globalThis.navigator as unknown as Record<string, unknown>;
  Object.defineProperty(nav, "locks", { configurable: true, value: { request: async (name: string, a: unknown, b?: unknown) => (typeof a === "function" ? a : b as (lock: unknown) => unknown)(name.includes("_digest_") ? null : {}) } });
  try {
    assert.equal((await runDigest(id, "阿澈", { force: true })).success, false);
    assert.equal((await undoLastDigest(id)).success, false);
  } finally { delete nav.locks; }
  assert.equal(calls.length, 0); assert.equal(await look(id), half); assert.ok(lastDigestRun(id));
});
test("2 備份存不進去：什麼都不動，也不會以為有一次做到一半", async () => {
  const { id, before } = await person(), set = localStorage.setItem;
  idbFaults.kv = key => { if (key === DIGEST_BACKUP_KEY) throw new Error("寫不進去"); };
  localStorage.setItem = () => { throw new Error("滿了"); };
  let result; try { result = await runDigest(id, "阿澈", { force: true }); } finally { delete idbFaults.kv; localStorage.setItem = set; }
  assert.equal(result.success, false); assert.equal(await look(id), before); assert.equal(lastDigestRun(id), null);
});
