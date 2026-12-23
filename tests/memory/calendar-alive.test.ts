import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CALENDAR_ALIVE_RULES, buildDayTypeLine } from "../../lib/calendar-engine";

test("日程提示：不再限一天 5 條，要求具體事件、生活細節、因果後續、平假日不同", () => {
  const src = readFileSync("lib/calendar-engine.ts", "utf8");
  assert.doesNotMatch(src, /每一天最多 5 條/);
  assert.match(src, /\.\.\.CALENDAR_ALIVE_RULES/);
  const all = CALENDAR_ALIVE_RULES.join("\n");
  for (const k of ["突發狀況處理", "2～3 小時", "三餐", "使用者", "後續", "國定假日", "句型"]) assert.ok(all.includes(k), k);
});

test("日子的種類：平日、週末、連假與節日分得出來", () => {
  const line = buildDayTypeLine(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-28"]);
  assert.match(line, /2026-12-23（週三）平日/);
  assert.match(line, /2026-12-24（週四）平安夜/);
  assert.match(line, /2026-12-25（週五）行憲紀念日、聖誕節/);
  assert.match(line, /2026-12-26（週六）行憲紀念日連假/);
  assert.match(line, /2026-12-28（週一）平日/);
});
