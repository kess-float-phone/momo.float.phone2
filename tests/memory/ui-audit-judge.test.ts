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
