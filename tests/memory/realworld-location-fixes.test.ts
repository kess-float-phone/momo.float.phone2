// 定位：關掉或刪掉之後不再定位、不再送座標、不寫回；等待中的改動不被舊值蓋掉。座標都是假的。
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { kvSet, kvRemove } from "../../lib/kv-db";
import * as types from "../../lib/real-world/types";
import * as loc from "../../lib/real-world/location";
import "./helpers/fake-idb";

const { loadRealWorldSettings: load, normalizeRealWorldSettings: norm, saveRealWorldSettings: save } = types;
const GEO = "float_real_world_geocode_cache_v2";
const zone = (i: number, extra: object = {}) => ({ id: "Z" + i, name: "家", lat: i, lng: 20, radiusM: 500, ...extra });
const set = (location: object = {}, user: object = {}) => save(norm({ location: { enabled: true, ...location }, user }));
const pos = (latitude = 10, accuracy = 10) => ({ coords: { latitude, longitude: 20, accuracy } });
const gate = <T = unknown>() => { let done!: (x: T) => void; const wait = new Promise<T>(r => { done = r; }); return { wait, done }; };
const tick = () => new Promise(r => setImmediate(r));
let urls: string[] = [], reads = 0;
type Ok = (p: unknown) => void;
const gps = (fn: (ok: Ok, fail: (e: unknown) => void) => void = ok => ok(pos()), permissions: unknown = { query: async () => ({ state: "granted" }) }) => {
  Object.defineProperties(navigator, {
    permissions: { configurable: true, value: permissions },
    geolocation: { configurable: true, value: { getCurrentPosition: (ok: Ok, fail: (e: unknown) => void) => { reads++; fn(ok, fail); } } },
  });
};
const reply = () => Response.json({ city: "花蓮市", countryName: "台灣", locality: "" });
test.beforeEach(() => {
  urls = []; reads = 0; localStorage.clear(); kvRemove(GEO); loc.resetLocationStateForTests(); gps();
  globalThis.fetch = async url => { urls.push(String(url)); return reply(); };
  set();
});

test("等座標時關掉：不查地名、不留結果（回前景與手動都一樣）", async () => {
  for (const start of [() => loc.locateOnForeground(), () => loc.refreshUserLocation()]) {
    set(); loc.resetLocationStateForTests();
    const p = gate(); gps(ok => { void p.wait.then(() => ok(pos())); });
    const task = start(); await tick();
    set({ enabled: false }); p.done(null); await task;
    assert.deepEqual(urls, []);
    assert.equal(loc.getLocationResult(), null);
  }
});

test("等權限時關掉：不向手機要定位", async () => {
  const p = gate(); gps(undefined, { query: () => p.wait });
  const task = loc.refreshUserLocation();
  set({ enabled: false }); p.done({ state: "granted" }); await task;
  assert.equal(reads, 0);
  assert.deepEqual(urls, []);
  assert.equal(loc.getLocationResult(), null);
});

for (const change of ["off", "delete"] as const) test(`補查圈的城市途中 ${change}：不再送下一個，關掉也不寫回`, async () => {
  set({ zones: [zone(1), zone(2)] });
  const p = gate(); globalThis.fetch = async url => { urls.push(String(url)); await p.wait; return reply(); };
  const task = loc.fillZoneCities();
  set(change === "off" ? { enabled: false, zones: [zone(1), zone(2)] } : { zones: [zone(1)] });
  p.done(null); await task;
  assert.equal(urls.length, 1);
  assert.equal(load().location.zones[0].city, change === "off" ? undefined : "花蓮市");
});

test("同名的圈照編號取城市", async () => {
  set({ zones: [zone(1, { city: "花蓮市" }), zone(10, { city: "高雄市" })] });
  const r = await loc.refreshUserLocation();
  assert.equal(loc.locatedWeatherCity(load(), r), "高雄市");
});

test("填英文城市名、查天氣時拿到的正式名稱算同一城", () => {
  set({}, { city: "Taipei" });
  kvSet(GEO, JSON.stringify({ taipei: { name: "臺北市", country: "台灣" } }));
  assert.equal(loc.awayFromHome(load(), { kind: "place", city: "臺北市", district: "", country: "台灣", at: Date.now() }).away, false);
});

test("只可能在圈裡，之後在外面不說離開；確定在圈裡過就照說", async () => {
  for (const sure of [false, true]) {
    localStorage.clear(); loc.resetLocationStateForTests();
    set({ zones: [zone(10)] });
    gps(ok => ok(pos(10.01, 900))); await loc.refreshUserLocation();
    if (sure) { gps(ok => ok(pos(10))); await loc.refreshUserLocation(); }
    gps(ok => ok(pos(11)));
    const r = await loc.refreshUserLocation();
    assert.equal(/離開家/.test(loc.buildUserLocationLine(load(), "a", "小滿", r)), sure);
  }
});

test("改精度後手動重新定位，不共用已作廢的那次", async () => {
  const p = gate(); gps(ok => { void p.wait.then(() => ok(pos())); });
  const first = loc.refreshUserLocation(); await tick();
  set({ precision: "district" });
  const second = loc.refreshUserLocation({ fresh: true });
  p.done(null); await first;
  assert.equal((await second)?.kind, "place");
});

test("四項都不說：聊天不定位", async () => {
  set({ share: { outings: false, trips: false, where: false, weather: false } });
  assert.equal(await loc.locationForTurn("a"), null);
  assert.equal(reads, 0);
});

test("時鐘往回調一天，不沿用未來的位置", async () => {
  const now = Date.now;
  try { Date.now = () => now() + 86400000; await loc.refreshUserLocation(); } finally { Date.now = now; }
  gps((_, fail) => fail({ code: 2 }));
  assert.equal(await loc.locationForTurn("a"), null);
});

test("壞掉的圈不佔名額；裁字不切開表情；真的 0 度保留", () => {
  const zones = norm({ location: { zones: [null, ...Array.from({ length: 8 }, (_, i) => zone(i))] } }).location.zones;
  assert.equal(zones.length, 8);
  assert.equal(zones[0].lat, 0);
  const long = "甲".repeat(79) + "😃";
  assert.equal(norm({ user: { virtualName: long } }).user.virtualName, "甲".repeat(79));
  assert.equal(norm({ location: { zones: [zone(1, { name: "甲".repeat(11) + "😃" })] } }).location.zones[0].name, "甲".repeat(11));
});

// ── 隱藏地點頁：用最小的假 React 掛元件 ──
function zonesPage(capture: Promise<unknown>, extra: { fill?: () => Promise<void>; queue?: Array<(s: types.RealWorldSettings) => types.RealWorldSettings> } = {}) {
  const slots: unknown[] = [];
  let cursor = 0;
  const react = {
    useState(initial: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [slots[i], (next: unknown) => { slots[i] = typeof next === "function" ? (next as (v: unknown) => unknown)(slots[i]) : next; }];
    },
    useEffect() {},
  };
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const imports: Record<string, unknown> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/lib/real-world/types": types,
    "@/lib/real-world/location": { ...loc, captureZoneCenter: () => capture, fillZoneCities: extra.fill ?? (async () => {}), refreshUserLocation: async () => null },
  };
  const js = ts.transpileModule(readFileSync("components/real-world/where-pages.tsx", "utf8"), {
    fileName: "where-pages.tsx", compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const out: Record<string, (p: unknown) => unknown> = {};
  Function("exports", "require", js)(out, (id: string) => imports[id] ?? {});
  let state = load();
  const update = (fn: (s: types.RealWorldSettings) => types.RealWorldSettings) => { state = fn(state); if (extra.queue) extra.queue.push(fn); else save(state); };
  const render = () => {
    cursor = 0;
    const nodes: any[] = [];
    const walk = (n: any) => { if (Array.isArray(n)) n.forEach(walk); else if (n?.props) { nodes.push(n); walk(n.props.children); } };
    walk(out.ZonesPage({ settings: state, update, flush() {} }));
    return nodes;
  };
  return {
    update, render,
    add: () => render().find(n => n.type === "button" && n.props.children === "把現在的位置設為隱藏地點").props.onClick(),
    name: () => render().find(n => n.type === "input"),
  };
}

test("等定位時改半徑、刪圈、繼續打字：都不被舊值蓋掉", async () => {
  set({ zones: [zone(1, { id: "keep" }), zone(2, { id: "gone" })] });
  const p = gate(); const page = zonesPage(p.wait);
  page.add();
  page.update(s => ({ ...s, location: { ...s.location, zones: [{ ...s.location.zones[0], radiusM: 2000 }] } }));
  page.name().props.onChange({ target: { value: "新草稿" } });
  p.done({ lat: 21, lng: 20 }); await tick();
  assert.deepEqual(load().location.zones.map(z => [z.id === "keep", z.radiusM]), [[true, 2000], [false, 500]]);
  assert.equal(page.name().props.value, "新草稿");
});

test("等定位時關掉定位：不加圈、不重新打開", async () => {
  const p = gate(); const page = zonesPage(p.wait);
  page.add();
  set({ enabled: false });
  p.done({ lat: 21, lng: 20 }); await tick();
  assert.equal(load().location.enabled, false);
  assert.deepEqual(load().location.zones, []);
});

test("新增的圈晚一步重套存檔，不洗掉剛補的城市", async () => {
  const queue: Array<(s: types.RealWorldSettings) => types.RealWorldSettings> = [];
  const fill = async () => { const s = load(); save({ ...s, location: { ...s.location, zones: s.location.zones.map(z => ({ ...z, city: "花蓮市" })) } }); };
  const page = zonesPage(Promise.resolve({ lat: 21, lng: 20 }), { fill, queue });
  page.add(); await tick();
  save(queue.reduce((s, fn) => fn(s), load()));
  assert.deepEqual(load().location.zones.map(z => z.city), ["花蓮市"]);
});
