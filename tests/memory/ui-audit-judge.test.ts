import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { judge, report } = createRequire(import.meta.url)("../../scripts/qa/ui/ui-audit.cjs");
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

test("介面驗收：看過的淡色字只列出來，同一個 App 的其他異常照樣算失敗", () => {
  const hit = (rule: string) => ({ kind: "fail", rule, name: "我的", at: "button", value: "2.4", combo: "390淺" });
  const bad = (app: string, rule: string) => report([{ app, path: "", set: "", found: [hit(rule)] }]).bad;
  assert.equal(bad("xiaohongshu", "字太淡"), 0);
  assert.equal(bad("xiaohongshu", "墨色偏"), 1);
  assert.equal(bad("xiaohongshu", "看不到字"), 1);
  assert.equal(bad("worldbuilder", "字太淡"), 1);
});
