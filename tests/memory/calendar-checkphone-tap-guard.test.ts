import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 行事曆彈窗統一走 CalendarDialog（背景 inert、Esc 關閉、焦點進出），查手機頂欄按鈕有 44px 點擊範圍。
// 這裡守住接線，避免之後新加的彈窗又直接寫 modal-overlay、背後頁面仍點得到。
const root = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("行事曆：所有彈窗都用 CalendarDialog，不再直接寫 modal-overlay", () => {
  for (const file of ["components/calendar-app.tsx", "components/calendar/event-edit-modal.tsx"]) {
    const src = read(file);
    assert.ok(!src.includes('className="modal-overlay'), `${file} 還有直接寫的 modal-overlay`);
  }
  const app = read("components/calendar-app.tsx");
  assert.equal((app.match(/<CalendarDialog\b/g) || []).length, 6, "主題、天數、週期、生成確認、自動生成、刪除確認六個彈窗");
  assert.match(app, /className="calendar-app" inert=\{modalOpen\}/);
});

test("行事曆：CalendarDialog 有 Esc 關閉、焦點移入與還原、aria-modal", () => {
  const src = read("components/calendar/calendar-dialog.tsx");
  assert.match(src, /event\.key === "Escape"/);
  assert.match(src, /aria-modal="true"/);
  assert.match(src, /panel\.focus\(/);
  assert.match(src, /opener\.focus\(/);
});

test("查手機：頂欄真按鈕有 44px 透明點擊區，裝飾按鈕不補", () => {
  const css = read("styles/checkphone.css");
  assert.match(css, /:where\(\.cp-fullscreen-simulator :is\(header[^)]*\) :is\(button[^)]*\):not\(\[data-cp-deco\]\)/);
  assert.match(css, /width: max\(100%, 44px\);\s*height: max\(100%, 44px\);/);
});
