import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { saveRealWorldSettings, defaultRealWorldSettings, type RealWorldSettings, type PrivacyZone } from "../../lib/real-world/types";
import {
  buildUserLocationLine, getLocationResult, locationForTurn, refreshUserLocation, resetLocationStateForTests,
  type LocationResult,
} from "../../lib/real-world/location";
import { buildRealWorldPromptParts } from "../../lib/real-world/prompt";

// ── 假的手機定位與地圖查詢（座標全是假的） ──

type Fix = { lat: number; lng: number; accuracy?: number; delayMs?: number };
let nextFix: Fix = { lat: 25, lng: 121 };
let geoCalls = 0;
let fetchCalls = 0;
let realNow = Date.now.bind(Date);
let offsetMs = 0;
Date.now = () => realNow() + offsetMs;

Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    permissions: { query: async () => ({ state: "granted" }) },
    geolocation: {
      getCurrentPosition(ok: (p: GeolocationPosition) => void) {
        geoCalls += 1;
        const f = nextFix;
        setTimeout(() => ok({ coords: { latitude: f.lat, longitude: f.lng, accuracy: f.accuracy ?? 10 } } as GeolocationPosition), f.delayMs ?? 0);
      },
    },
  },
});
(globalThis as { fetch: unknown }).fetch = async () => {
  fetchCalls += 1;
  return { ok: true, json: async () => ({ city: "臺南市", locality: "東區", countryName: "臺灣" }) };
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** 往東 m 公尺（緯度 25 度附近） */
const east = (m: number) => 121 + m / (111320 * Math.cos(25 * Math.PI / 180));
const HOME: PrivacyZone = { id: "z1", name: "家", lat: 25, lng: east(120), radiusM: 100 };

function settings(over?: Partial<RealWorldSettings["location"]>): RealWorldSettings {
  const s = defaultRealWorldSettings();
  s.location = { ...s.location, enabled: true, ...over };
  return s;
}

beforeEach(() => {
  saveRealWorldSettings(settings({ zones: [HOME] }));
  resetLocationStateForTests();
  localStorage.clear();
  nextFix = { lat: 25, lng: 121 };
  geoCalls = 0;
  fetchCalls = 0;
  offsetMs = 0;
});

test("5 秒預算：等不到就這輪不帶，晚到的結果只存給下一輪", async () => {
  nextFix = { lat: 25, lng: 121, delayMs: 120 };
  const started = realNow();
  const r = await locationForTurn("c1", 40);
  assert.equal(r, null, "沒有 10 分鐘內的舊結果，這輪不帶");
  assert.ok(realNow() - started < 110, "不等到定位回來");
  assert.equal(getLocationResult(), null);
  await sleep(150);
  const late = getLocationResult();
  assert.equal(late?.kind, "place", "晚到的結果存起來給下一輪");
});

test("預設預算是約 5 秒", async () => {
  const { TURN_BUDGET_MS } = await import("../../lib/real-world/location");
  assert.ok(TURN_BUDGET_MS <= 5000 && TURN_BUDGET_MS >= 3000);
});

test("等不到新定位時：10 分鐘內的結果可以用，更舊的不用", async () => {
  const first = await locationForTurn("c1", 200);
  assert.equal(first?.kind, "place");
  nextFix = { lat: 25, lng: 121, delayMs: 200 };
  offsetMs = 9 * 60 * 1000;
  assert.deepEqual(await locationForTurn("c1", 30), first, "9 分鐘前的結果可以用");
  await sleep(220);
  offsetMs += 11 * 60 * 1000;
  assert.equal(await locationForTurn("c1", 30), null, "超過 10 分鐘就不用");
  await sleep(220);
});

test("查地名：10 分鐘內、50 公尺內重用；超過 50 公尺或超過 10 分鐘就重查", async () => {
  await locationForTurn("c1", 200);
  assert.equal(fetchCalls, 1);
  nextFix = { lat: 25, lng: east(-30) };
  assert.equal((await locationForTurn("c1", 200))?.kind, "place");
  assert.equal(fetchCalls, 1, "30 公尺內重用");
  nextFix = { lat: 25, lng: east(-100) };
  await locationForTurn("c1", 200);
  assert.equal(fetchCalls, 2, "離上次超過 50 公尺重查");
  offsetMs = 11 * 60 * 1000;
  await locationForTurn("c1", 200);
  assert.equal(fetchCalls, 3, "超過 10 分鐘重查");
  await refreshUserLocation({ fresh: true });
  assert.equal(fetchCalls, 4, "手動重新定位一定重查");
});

test("重用查過的地名前，一定先用新座標比對隱藏地點", async () => {
  await locationForTurn("c1", 200); // 原點：離家 120 公尺，圈外
  assert.equal(fetchCalls, 1);
  nextFix = { lat: 25, lng: east(40) }; // 只移動 40 公尺，但已進入家的範圍
  const r = await locationForTurn("c1", 200);
  assert.equal(r?.kind, "zone");
  assert.equal(r?.kind === "zone" && r.zoneName, "家");
  assert.equal(fetchCalls, 1, "圈內不查地圖");
});

test("結果回來後再確認一次角色看不看得到", async () => {
  nextFix = { lat: 25, lng: 121, delayMs: 60 };
  const pending = locationForTurn("c1", 500);
  await sleep(10);
  saveRealWorldSettings(settings({ zones: [HOME], visibleTo: ["c2"] }));
  assert.equal(await pending, null);
  assert.equal(geoCalls, 1);
  // 看不到的角色根本不定位
  assert.equal(await locationForTurn("c1", 500), null);
  assert.equal(geoCalls, 1);
});

test("同時的請求共用一次定位；後來的請求不延長截止時間", async () => {
  nextFix = { lat: 25, lng: 121, delayMs: 200 };
  const started = realNow();
  const a = locationForTurn("c1", 60);
  await sleep(20);
  const b = locationForTurn("c1", 5000);
  const [ra, rb] = await Promise.all([a, b]);
  const elapsed = realNow() - started;
  assert.equal(geoCalls, 1, "只定位一次");
  assert.equal(ra, null);
  assert.equal(rb, null);
  assert.ok(elapsed < 150, `第二個請求跟著第一個的截止時間結束（${elapsed}ms）`);
  await sleep(220);
});

test("離開與回到隱藏地點：2 小時內補一句參考，之後只說位置", async () => {
  const s = settings({ zones: [HOME] });
  nextFix = { lat: 25, lng: east(120) };
  const home = await locationForTurn("c1", 200);
  assert.equal(home?.kind, "zone");
  assert.equal(buildUserLocationLine(s, "c1", "小美", home), "小美現在的定位：在家附近（只是參考，以小美說的為準）", "第一次就在家，不說剛回來");

  offsetMs = 10 * 60 * 1000;
  nextFix = { lat: 25, lng: east(-2000) };
  const out = await locationForTurn("c1", 200);
  assert.equal(out?.kind, "place");
  offsetMs = 30 * 60 * 1000;
  const leftLine = buildUserLocationLine(s, "c1", "小美", out, Date.now());
  assert.match(leftLine, /在臺南市一帶，約 2\d 分鐘前離開家附近（只是參考，以小美說的為準）$/);
  assert.ok(!/為什麼|問/.test(leftLine), "不加追問的規則");
  // 提示詞裡也是用這一輪的結果
  const parts = buildRealWorldPromptParts({ characterId: "c1", characterName: "某某", userName: "小美", includeLocation: true, location: out, timeAware: false });
  assert.ok(parts.live.some(l => l.includes("離開家附近")));

  offsetMs = 35 * 60 * 1000;
  nextFix = { lat: 25, lng: east(120) };
  const back = await locationForTurn("c1", 200);
  assert.equal(buildUserLocationLine(s, "c1", "小美", back, Date.now()), "小美現在的定位：剛回到家附近（只是參考，以小美說的為準）");

  // 超過 2 小時：只說位置
  assert.equal(buildUserLocationLine(s, "c1", "小美", back, Date.now() + 3 * 60 * 60 * 1000), "小美現在的定位：在家附近（只是參考，以小美說的為準）");
  // 只記地點名字與時間，不記座標
  const stored = localStorage.getItem("float-location-presence-v1") ?? "";
  assert.ok(stored.includes("家"));
  assert.ok(!/lat|lng|25\.|121\./.test(stored), stored);
});

test("結果和進出紀錄對不上時不說進出（晚到的結果已改了紀錄）", async () => {
  const s = settings({ zones: [HOME] });
  nextFix = { lat: 25, lng: east(120) };
  const home = await locationForTurn("c1", 200);
  nextFix = { lat: 25, lng: east(-2000) };
  await locationForTurn("c1", 200);
  assert.equal(buildUserLocationLine(s, "c1", "小美", home as LocationResult), "小美現在的定位：在家附近（只是參考，以小美說的為準）");
});

test("提示詞只用這一輪的位置：沒給就不帶，記憶體裡的舊結果不算", async () => {
  await refreshUserLocation();
  assert.equal(getLocationResult()?.kind, "place");
  const parts = buildRealWorldPromptParts({ characterId: "c1", characterName: "某某", userName: "小美", includeLocation: true, timeAware: false });
  assert.ok(!parts.live.some(l => l.includes("現在的定位")));
  const off = buildRealWorldPromptParts({ characterId: "c1", characterName: "某某", userName: "小美", includeLocation: false, location: getLocationResult(), timeAware: false });
  assert.ok(!off.live.some(l => l.includes("現在的定位")), "排程／雲端組裝（includeLocation false）不帶");
});
