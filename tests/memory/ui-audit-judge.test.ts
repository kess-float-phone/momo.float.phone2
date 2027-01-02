import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const load = createRequire(import.meta.url), { judge, report, plan } = load("../../scripts/qa/ui/ui-audit.cjs"), FLOWS = load("../../scripts/qa/ui/flows.cjs");
const box = { name: "測試", at: "button", w: 80, h: 44, text: "測試", size: 13, off: false, centered: true, one: true, box: true, ctl: true, top: false, gx: 0, gy: 0, dx: 0, dy: 0, contrast: 7 };
const said = (change: object) => judge({ ...box, ...change }).map((hit: any) => `${hit.kind} ${hit.rule}`);

test("介面驗收：能按的字太淡就不過；停用中的、大字、圖示照各自的標準", () => {
  assert.deepEqual(said({}), []);
  assert.deepEqual(said({ contrast: 4.4 }), ["fail 字太淡"]);
  assert.deepEqual(said({ contrast: 1.4 }), ["fail 看不到字"]);
  assert.deepEqual(said({ contrast: 2.8, off: true }), ["off 對比"], "停用中的列出來，不擋");
  assert.deepEqual(said({ contrast: 3.9, size: 20 }), [], "大字 3 就夠");
  assert.deepEqual(said({ contrast: 2.9, size: 20 }), ["fail 字太淡"]);
  assert.deepEqual(said({ contrast: 2.9, text: "" }), ["look 對比"], "圖示要人看");
  assert.deepEqual(said({ dy: 1.3 }), ["fail 墨色偏"]);
});

const row = (app: string, more: object) => ({ app, path: "", set: "", found: [], roles: [], ...more });

test("介面驗收：維持原色的淡色字只認那個元件，同一個 App 別的元件、比當時更淡都照樣失敗", () => {
  const tab = "button.cp-xhs-tab.is-active < nav.cp-xhs-tabbar.xhs-tabbar";
  const bad = (app: string, at: string, value = "2.4", rule = "字太淡") => report([row(app, { found: [{ kind: "fail", rule, name: "我的", at, value, combo: "390淺" }] })]).bad;
  assert.equal(bad("xiaohongshu", tab), 0, "確認過的那顆");
  assert.equal(bad("xiaohongshu", "button.new < div.xhs-new"), 1, "同一個 App 新的淡色字要擋");
  assert.equal(bad("xiaohongshu", tab, "1.9"), 1, "比當時更淡要擋");
  assert.equal(bad("letters", tab), 1, "別的 App 不能借用");
  assert.equal(bad("xiaohongshu", tab, "2.4", "墨色偏"), 1);
  assert.equal(bad("xiaohongshu", tab, "1.4", "看不到字"), 1);
});

test("介面驗收：同一種元件跟設計規範、跟別頁不一樣就不過，四種組合各比各的", () => {
  const want = { 字型: "Serif", 字級: 15, 字重: "400", 行高: 1.4, 字距: .03 }, combos = ["390淺", "390深", "320淺", "320深"];
  const bad = (change: object, combo = "390淺", role = "按鈕") => { const of = (c: string, look: object) => ({ role, combo: c, name: "儲存", at: "button", look: { ...want, 內距: 14, 位置: 0, ...look }, want });
    return report([row("settings", { roles: combos.map(c => of(c, {})) }), row("theme", { roles: combos.map(c => of(c, {})) }), row("characters", { roles: combos.map(c => of(c, c === combo ? change : {})) })]); };
  assert.equal(bad({}).bad, 0);
  for (const change of [{ 字型: "Sans" }, { 字級: 13 }, { 字重: "600" }, { 行高: 1.5 }, { 字距: .05 }, { 內距: 8 }, { 位置: 6 }]) for (const combo of combos) {
    const { bad: n, text } = bad(change, combo); assert.equal(n, 1, `${JSON.stringify(change)} 在 ${combo} 要被擋`); assert.match(text, /同種不同樣/); assert.ok(text.includes(combo));
  }
});

test("操作驗收：每條都跑四種組合", () => {
  const argv = process.argv; process.argv = [...argv.slice(0, 2), "--app", "settings,chat"];
  try {
    const runs = new Map<string, Set<string>>();
    for (const job of plan().filter((x: any) => x.flow !== undefined)) { const id = FLOWS[job.flow].name; runs.set(id, (runs.get(id) ?? new Set()).add(String(job.shape))); }
    assert.equal(runs.size, FLOWS.length); for (const [name, shapes] of runs) assert.equal(shapes.size, 4, name);
  } finally { process.argv = argv; }
});

/** 假的手：開關按了會不會動、重開還在不在，都由這裡決定 */
const hands = ({ dead = "", forgets = "" } = {}) => { let now: Record<string, string> = { 甲: "false", 乙: "true" }, saved = { ...now };
  return { open: async () => {}, sees: async () => false, confirm: async () => {}, switches: async () => ({ ...now }), flip: async (k: string) => { if (k === dead) return; now[k] = now[k] === "true" ? "false" : "true"; if (k !== forgets) saved[k] = now[k]; }, reload: async () => { now = { ...saved }; } }; };
test("操作驗收：開關按了沒反應、重開變回去都不過，正常的會過", async () => {
  const flow = FLOWS.keeps("主動功能");
  await flow.run(hands());
  await assert.rejects(flow.run(hands({ dead: "乙" })), /沒有切換/);
  await assert.rejects(flow.run(hands({ forgets: "甲" })), /重開後變回去/);
});

test("有自己風格的 App：同一個 App 的標題換了字型會擋，別的 App 用別的字型不擋", () => {
  const page = (app: string, path: string, face: string, size = 15) => ({ app, set: "", path, found: [] as { kind: string; value: string }[], own: [{ role: "彈窗標題", name: path, at: "h3", combo: "390淺", look: { 字級: size, 粗細: "400", 字型: face } }] });
  const rows = [..."甲乙丙丁".split("").map(p => page("letters", p, "Serif")), page("letters", "戊", "Manrope"), page("letters", "己", "Serif", 18), ...[1, 2, 3, 4].map(n => page("game", String(n), "Manrope"))];
  load("../../scripts/qa/ui/ui-audit.cjs").compareOwn(rows);
  assert.deepEqual(rows.filter(r => r.found.length).map(r => [r.path, r.found[0].kind]), [["戊", "fail"], ["己", "look"]]);
});

test("畫面總表：新的 App 或新的彈窗沒有驗收案例會擋，已經記下來的不擋", () => {
  const surfaces = load("../../scripts/qa/ui/surfaces.cjs");
  const all = surfaces.list(), record = { seen: {} as Record<string, string>, missing: all.map((x: { id: string }) => x.id) };
  assert.deepEqual(surfaces.check(record), []);
  const dropped = record.missing.find((id: string) => id.startsWith("components/letters/"))!;
  assert.match(surfaces.check({ ...record, missing: record.missing.filter((id: string) => id !== dropped) }).join("\n"), /新的畫面沒有驗收案例/);
  assert.match(surfaces.check(record, { ICONS: [...surfaces.appIds().ICONS, "brand_new"] }).join("\n"), /brand_new.*沒有驗收案例/);
});

test("一段普通的字也量讀不讀得到：低於 3 擋，3 到 4.5 列給人看；只有表情符號的不當字", () => {
  assert.deepEqual(said({ plain: true, contrast: 2.1 }), ["fail 字太淡"]);
  assert.deepEqual(said({ plain: true, contrast: 3.6 }), ["look 內文偏淡"]);
  assert.deepEqual(said({ plain: true, contrast: 7 }), []);
  assert.deepEqual(said({ text: "☕", contrast: 2.1 }).filter((x: string) => x.startsWith("fail")), []);
});

test("兩張底圖的 App 位置跟著圖走，列給人看；折行不同照擋，其他 App 一點都不能移", () => {
  const { artShift } = load("../../scripts/qa/ui/pages.cjs"), hit = (value: string) => ({ rule: "深淺排版不同", value });
  assert.equal(artShift("vocab", hit("外框 上邊 +12.3")), true);
  assert.equal(artShift("vocab", hit("左右 +2.0；行數 +1.0")), false);
  assert.equal(artShift("settings", hit("左右 +2.0")), false);
  assert.equal(artShift("vocab", { rule: "排版偏", value: "左右 +2.0" }), false);
});

test("介面驗收：從聊天點進「現實世界」的畫面照系統介面比，不拿聊天的彈窗當標準", () => {
  const { styleGroup } = load("../../scripts/qa/ui/ui-audit.cjs");
  assert.equal(styleGroup("realworld", "chat"), "system");
  assert.equal(styleGroup("chat", "chat"), "own");
  assert.equal(styleGroup("chat", "settings"), "own", "系統 App 裡點進聊天，照聊天自己比");
  assert.equal(styleGroup(undefined, "settings"), "system", "讀不到開著哪個 App 就照走法的 App");
  assert.equal(styleGroup(undefined, "gallery"), "");
});

test("介面驗收：從設定跳進聊天的彈窗跟聊天自己的比，不跟出發的 App 分一組", () => {
  const { compareOwn } = load("../../scripts/qa/ui/ui-audit.cjs");
  const modal = (from: string, 字型: string) => row(from, { own: [{ app: "chat", role: "彈窗標題", name: "刪除", at: "h3", combo: "390淺", look: { 字型 } }] });
  const good = [modal("chat", "明體"), modal("chat", "明體"), modal("chat", "明體")], jumped = modal("settings", "黑體");
  compareOwn([...good, jumped]);
  assert.deepEqual(jumped.found.map((hit: any) => hit.kind + " " + hit.rule), ["fail 同一個 App 不同樣"]);
  assert.ok(good.every(r => !r.found.length));
});
