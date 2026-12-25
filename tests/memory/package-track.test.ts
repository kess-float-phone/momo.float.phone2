// 包裹：全部更新時每一個的結果都要留下，壞資料不白屏，失敗說得出原因（假 API）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { isFullyDelivered, latestSnapshot, loadParcels, patchParcel, saveParcels, type PackageParcel } from "../../lib/package-storage";
import { normalizeSnapshot, trackParcel } from "../../lib/package-tracking";

const parcel = (id: string, over: Partial<PackageParcel> = {}): PackageParcel => ({ id, nickname: id, platform: "other", trackingNumber: `NUM0000${id}`, createdAt: "2026-12-25T00:00:00Z", archived: false, snapshots: {}, ...over });
const answer = (fn: () => Response | Promise<Response>) => { (globalThis as { fetch: unknown }).fetch = async () => fn(); };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

test("一個接一個查：前面查到的不會被後面蓋掉，等的時候新加的、刪掉的也算數", async () => {
  saveParcels([parcel("a"), parcel("b"), parcel("c")]);
  answer(() => json({ ok: true, snapshot: { status: "in_transit", events: [], checkedAt: "2026-12-25T01:00:00Z" } }));
  for (const id of ["a", "b", "c"]) {
    const number = `NUM0000${id}`;
    const result = await trackParcel("ship24", number, "k");
    assert.ok(result.ok);
    if (id === "b") saveParcels([parcel("new"), ...loadParcels().filter(p => p.id !== "c")]);
    if (result.ok) patchParcel(id, p => ({ ...p, snapshots: { ...p.snapshots, [number]: result.snapshot } }));
  }
  const after = loadParcels();
  assert.deepEqual(after.map(p => p.id), ["new", "a", "b"]);
  assert.equal(latestSnapshot(after[1])?.status, "in_transit");
  assert.equal(latestSnapshot(after[2])?.status, "in_transit");
});

test("快照缺欄位、型別錯：補空，認不得的狀態當尚未查詢到", () => {
  assert.equal(normalizeSnapshot(undefined, "ship24", "N"), null);
  assert.equal(normalizeSnapshot([], "ship24", "N"), null);
  const snap = normalizeSnapshot({ status: "constructor", courierName: 5, events: [null, "x", { description: 3 }, { description: "到店", time: 9 }], latestEvent: "壞" }, "ship24", "N");
  assert.equal(snap?.status, "unknown");
  assert.equal(snap?.courierName, null);
  assert.deepEqual(snap?.events, [{ description: "到店", time: null, location: null }]);
  assert.equal(snap?.latestEvent?.description, "到店");
  assert.ok(Date.parse(snap?.checkedAt ?? ""));
});

test("失敗說得出原因，也不自己再送一次", async () => {
  let sent = 0;
  const run = async (fn: () => Response) => { sent = 0; answer(() => { sent += 1; return fn(); }); const r = await trackParcel("ship24", "NUM12345", "k"); assert.equal(sent, 1); return r.ok ? "" : r.error; };
  assert.match(await run(() => json({ ok: true })), /不完整/);
  assert.match(await run(() => new Response("<html>")), /查詢失敗/);
  assert.match(await run(() => json({ ok: false, error: "查詢太頻繁，請稍後再試一次。" })), /太頻繁/);
  assert.match(await run(() => json({}, 500)), /500/);
  assert.match(await run(() => { throw new TypeError("Load failed"); }), /網路/);
});

test("全部更新跳過已送達的；有末端單號的要兩段都送達才算", () => {
    const parcel = (main: string | null, last?: string | null) => ({
        trackingNumber: "A1", lastMileNumber: last === undefined ? "" : "B2",
        snapshots: { ...(main ? { A1: { status: main } } : {}), ...(last ? { B2: { status: last } } : {}) },
    }) as never;
    assert.equal(isFullyDelivered(parcel("delivered")), true);
    assert.equal(isFullyDelivered(parcel("in_transit")), false);
    assert.equal(isFullyDelivered(parcel(null)), false);
    assert.equal(isFullyDelivered(parcel("delivered", null)), false);
    assert.equal(isFullyDelivered(parcel("delivered", "out_for_delivery")), false);
    assert.equal(isFullyDelivered(parcel("delivered", "delivered")), true);
});
