import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8");

test("查手機閱讀：書籍狀態不直接顯示存檔裡的英文代碼", () => {
  const src = read("components/checkphone/checkphone-reading-page.tsx");
  assert.ok(!src.includes("<em>{activeBook.status}</em>"));
  for (const code of ["reading", "finished", "wishlist", "paused"]) {
    assert.match(src, new RegExp(`\\b${code}: "[\\u4e00-\\u9fff]+"`), `${code} 沒有中文說法`);
  }
});

test("查手機：固定在上下的列墊了頁面底色，內容捲過去不會跟字疊在一起", () => {
  const css = read("styles/checkphone-art.css");
  assert.match(css, /--cp-page: var\(--mini-night, var\(--mini-bg\)\)/);
  const block = css.slice(css.indexOf(".cp-fullscreen-inner.cp-fullscreen-inner.cp-fullscreen-inner[data-app-open] {"));
  for (const name of ["cp-x-tabs", "cp-reddit-tabs", "cp-douban-top-tabs", "cp-phone-tabbar", "cp-overlay-page", "cp-pinned-tabs"]) {
    assert.ok(block.includes(`.${name}`), `${name} 沒有墊底色`);
  }
  assert.match(read("components/checkphone/checkphone-shopping-page.tsx"), /cp-scroll-guard cp-overlay-page/);
});

test("查手機記錄：畫面不露出給模型看的方括號標記，存檔格式不變", () => {
  const app = read("components/checkphone/checkphone-app.tsx");
  const line = app.match(/\.replace\((\/\^\\\[查手機.*?\\s\*\/), /);
  assert.ok(line, "找不到去掉標記的寫法");
  const mark = new RegExp(line[1].slice(1, -1));
  assert.equal("[查手機 (2026-01-02 03:04)] 內容".replace(mark, ""), "內容");
  assert.equal("[查手機] 內容".replace(mark, ""), "內容");
  assert.match(read("lib/checkphone-storage.ts"), /\[查手機 \$\{formattedTime\}\]/);
});

test("查手機：看完詳情返回，清單的捲動區有記位置", () => {
  for (const app of ["shopping", "xiaohongshu", "email", "weibo", "messages", "music", "instagram", "chat", "douyin", "photos", "bilibili", "steam"]) {
    const src = read(`components/checkphone/checkphone-${app}-page.tsx`);
    assert.match(src, /useScrollReturn\(/, app);
    assert.match(src, /ref=\{listRef\}/, app);
  }
});

test("X 個人頁的加入時間：模型給完整時刻也只寫月份和年份", async () => {
    const { getJoinLabel } = await import("../../components/checkphone/checkphone-x-page");
    assert.equal(getJoinLabel("2027-01-01T14:22:18.189Z"), "Joined Jan 2027");
    assert.equal(getJoinLabel("2024年3月加入"), "Joined Mar 2024");
});
