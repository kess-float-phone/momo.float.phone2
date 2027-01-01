// 打開 Float、從背景回來一定真的定位一次：先快後準、失敗再試、卡住的作廢、拒絕後不再跳。座標全是假的。
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { defaultRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { getLocationHistory, getLocationResult, JUST_LOCATED_MS, locateOnForeground, locationForTurn, refreshUserLocation, resetLocationStateForTests } from "../../lib/real-world/location";

type Reply = { lat?: number; lng?: number; accuracy?: number; code?: number; hang?: boolean; delayMs?: number };
let perm: "granted" | "prompt" | "denied" | "none" = "granted";
let replies: Reply[] = [];
let asked: boolean[] = [];
let offsetMs = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + offsetMs;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
  permissions: { query: async () => { if (perm === "none") throw new Error("沒有這個功能"); return { state: perm }; } },
  geolocation: { getCurrentPosition(ok: (p: unknown) => void, bad: (e: unknown) => void, opts: { enableHighAccuracy: boolean }) {
    asked.push(opts.enableHighAccuracy);
    const r = replies.length > 1 ? replies.shift()! : replies[0];
    if (r.hang) return;
    setTimeout(() => r.code ? bad({ code: r.code }) : ok({ coords: { latitude: r.lat ?? 25, longitude: r.lng ?? 121, accuracy: r.accuracy ?? 10 } }), r.delayMs ?? 0);
  } },
} });
(globalThis as { fetch: unknown }).fetch = async () => ({ ok: true, json: async () => ({ city: "海港市", locality: "港區", countryName: "臺灣" }) });
const enable = (over = {}) => { const s = defaultRealWorldSettings(); s.location = { ...s.location, enabled: true, ...over }; saveRealWorldSettings(s); };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

beforeEach(() => { localStorage.clear(); enable(); resetLocationStateForTests(); perm = "granted"; replies = [{}]; asked = []; offsetMs = 0; });

test("打開就定位：先一般精度，再高精度；1 分鐘內剛成功過不重抓，過了就重抓", async () => {
  assert.equal((await locateOnForeground())?.kind, "place");
  assert.deepEqual(asked, [false, true]);
  await locateOnForeground();
  assert.equal(asked.length, 2);
  offsetMs = JUST_LOCATED_MS + 1;
  await locateOnForeground();
  assert.equal(asked.length, 4);
  assert.equal(getLocationHistory().successAt > 0, true);
});

test("功能關著完全不呼叫", async () => {
  enable({ enabled: false });
  assert.equal(await locateOnForeground(), null);
  assert.equal(asked.length, 0);
});

test("還沒授權：打開那次會真的去要；拒絕後這次開著都不再要；定時更新不跳詢問", async () => {
  perm = "prompt";
  await refreshUserLocation({ background: true });
  assert.equal(asked.length, 0, "定時更新不跳");
  replies = [{ code: 1 }];
  assert.equal((await locateOnForeground())?.kind, "fail");
  assert.equal(asked.length, 1, "拒絕就不再試");
  await locateOnForeground();
  assert.equal(asked.length, 1);
  assert.match(getLocationHistory().failure!.reason, /沒有定位權限/);
  perm = "granted"; replies = [{}];
  assert.equal((await locateOnForeground())?.kind, "place", "到手機設定打開後就恢復");
});

test("已拒絕：不呼叫、不跳；查不到權限狀態：照樣定位，拒絕後定時更新也不再要", async () => {
  perm = "denied";
  await locateOnForeground();
  assert.equal(asked.length, 0);
  perm = "none";
  assert.equal((await locateOnForeground())?.kind, "place");
  resetLocationStateForTests(); asked = []; replies = [{ code: 1 }];
  await locateOnForeground();
  await refreshUserLocation({ background: true });
  assert.equal(asked.length, 1);
});

test("第一次逾時、第二次成功；全部失敗最多三次，之前的好結果留著，但看得到失敗原因", async () => {
  replies = [{ code: 3 }, {}];
  assert.equal((await locateOnForeground())?.kind, "place");
  assert.deepEqual(asked, [false, true]);
  const good = getLocationResult();
  offsetMs = JUST_LOCATED_MS + 1; asked = []; replies = [{ code: 3 }];
  assert.equal((await locateOnForeground())?.kind, "fail");
  assert.deepEqual(asked, [false, true, true]);
  assert.deepEqual(getLocationResult(), good, "失敗不蓋掉");
  assert.equal(getLocationHistory().failure?.reason, "定位逾時");
  assert.deepEqual(await locationForTurn("c1", 200), good, "聊天照用 10 分鐘內的結果");
});

test("切到背景卡住再回來：重新開始，晚到的舊結果不算", async () => {
  replies = [{ lat: 10, delayMs: 120 }];
  const old = locateOnForeground();
  await sleep(10);
  assert.equal(locateOnForeground(), locateOnForeground(), "還沒卡住就共用");
  offsetMs = 11_000;
  replies = [{}];
  const fresh = await locateOnForeground();
  assert.equal(fresh?.kind, "place");
  await old;
  assert.deepEqual(getLocationResult(), fresh);
  resetLocationStateForTests(); replies = [{ hang: true }];
  void locateOnForeground();
  await sleep(10); offsetMs += 11_000; replies = [{}];
  assert.equal((await locateOnForeground())?.kind, "place", "完全沒回應的也能換掉");
});

test("隱藏地點：一般精度碰到圈邊先說在附近，高精度在圈外才算離開，不誤記進出", async () => {
  enable({ zones: [{ id: "z", name: "家", lat: 25, lng: 121, radiusM: 100 }] });
  replies = [{ lat: 25.005, accuracy: 900 }, { lat: 25.005, accuracy: 10 }];
  assert.equal((await locateOnForeground())?.kind, "place");
  assert.doesNotMatch(localStorage.getItem("float-location-presence-v1") ?? "", /家/);
  assert.doesNotMatch(JSON.stringify(getLocationHistory()) + (localStorage.getItem("float-location-presence-v1") ?? ""), /25\.0|121\.\d/, "不留座標");
});
