import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(p, "utf8");

test("viewport 關掉 iOS 聚焦自動放大，但不鎖雙指縮放", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /maximumScale:\s*1\b/, "app/layout.tsx 的 viewport 要有 maximumScale: 1");
  assert.doesNotMatch(layout, /userScalable:\s*false/, "不要加 user-scalable=no");
});

test("viewport-fit 執行期切換只換 viewport-fit 那一段，不會蓋掉 maximum-scale", () => {
  const edge = read("lib/ios-status-bar-edge.ts");
  const writes = edge.match(/viewport\.content\s*=[^;]+;/g) ?? [];
  assert.ok(writes.length > 0);
  for (const w of writes) {
    assert.ok(/viewport-fit|previousViewport/.test(w), `未預期的 viewport 改寫：${w}`);
    assert.doesNotMatch(w, /=\s*["'`]width=/, `整段重寫 viewport 會弄丟 maximum-scale：${w}`);
  }
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

test("固定高度的 .ui-input 都在去掉上下內距的規則裡（文字不被切半）", () => {
  const css = read("styles/components.css");
  const m = css.match(/\.ui-input:is\(([^)]*)\)\s*\{[^}]*padding-top:\s*0/);
  assert.ok(m, "styles/components.css 要有 .ui-input:is(.h-…) 去內距規則");
  const covered = new Set(m![1].split(",").map(s => s.trim().replace(/^\./, "")));
  const missing: string[] = [];
  for (const f of [...walk("components"), ...walk("app")]) {
    const s = read(f);
    for (const cm of s.matchAll(/className="([^"]*\bui-input\b[^"]*)"/g)) {
      const h = cm[1].split(/\s+/).find(c => /^h-\d+$/.test(c));
      if (h && !covered.has(h)) missing.push(`${f}: ${cm[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});
