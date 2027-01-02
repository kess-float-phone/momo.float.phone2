// 全 App 的字用同一個粗細：畫面上的樣式才改，字型檔自己的粗細不能動（改了數字和英文會整片變粗）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("字型檔的粗細寫固定數字；同一套字的每個檔各有各的粗細", () => {
  for (const file of readdirSync("styles").filter(name => name.endsWith(".css"))) {
    const seen = new Set<string>();
    for (const [face] of readFileSync(`styles/${file}`, "utf8").matchAll(/@font-face\s*\{[^}]*\}/g)) {
      const weight = /font-weight:\s*([^;]+);/.exec(face)?.[1].trim() ?? "";
      assert.match(weight, /^(?:|normal|bold|\d{3}(?: \d{3})?)$/, `${file} ${face.slice(0, 80)}`);
      const key = [/font-family:\s*([^;]+)/.exec(face)?.[1], weight, /font-style:\s*([^;]+)/.exec(face)?.[1], /unicode-range:\s*([^;]+)/.exec(face)?.[1]].join("|");
      if (/Manrope|MiSans/.test(face)) assert.ok(!seen.has(key), `${file} 重複：${key}`);
      seen.add(key);
    }
  }
});

test("開關的名稱照同一列的標題找，選擇器沒有壞掉", () => {
  const list = /querySelector\("([^"]+)"\)\?\.textContent/.exec(readFileSync("components/ui/form.tsx", "utf8"))![1].split(",").map(part => part.trim());
  assert.ok(list.every(part => /^(?:[a-z]\w*|\.[a-z][\w-]*)$/.test(part)), list.join(" "));
});

test("選中的分頁不靠粗細：小紅書下面那排跟上面底線同一個珊瑚色", () => {
  const css = readFileSync("styles/xiaohongshu.css", "utf8");
  assert.match(css, /\.xhs-tabbar \.cp-xhs-tab\.is-active \{ color: var\(--xhs-tab-accent\)/);
  assert.match(css, /header-title\.is-active::after \{[^}]*background: var\(--xhs-tab-accent\)/);
  assert.match(readFileSync("styles/checkphone-art.css", "utf8"), /\.cp-xhs-tab\.is-active \.cp-xhs-tab-inner [^{]*\{ color: color-mix\(in srgb, #ff2442 \d+%, var\(--cph-ink\)\) !important; \}/);
});
