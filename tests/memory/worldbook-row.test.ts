import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("世界書分組列：深淺色用同一個底，開關在「⋯」右邊，本數不另外寫字級", () => {
  const page = read("components/settings/worldbook-manager.tsx"), glass = read("styles/home-glass.css");
  const row = page.slice(page.indexOf('className="wb-group-head"')), menu = row.indexOf("的選單`}"), toggle = row.indexOf("<HitToggle");
  assert.ok(menu > 0 && toggle > menu, "開關要在最右");
  assert.equal(page.match(/className="wb-group-head"/g)?.length, 2, "分組和未分組用同一種列");
  assert.match(glass, /\.wb-group-head \{[^}]*background: var\(--hg-paper\)/);
  const rule = glass.slice(0, glass.indexOf(".wb-group-head {")), selector = rule.slice(rule.lastIndexOf("}") + 1);
  assert.doesNotMatch(selector, /data-float-theme/, "底不能只給淺色");
});

test("群主、管理員標籤：不寫死顏色，跟名字同色同粗細，不撐高名字那行", () => {
  const css = read("styles/chat.css"), rule = css.match(/\.chat-role-badge \{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(css, /\.chat-role-badge-(owner|admin)/);
  assert.doesNotMatch(rule, /#[0-9a-f]{3,8}|rgb\(/i);
  for (const line of ["color: inherit", "font: inherit", "height: 1lh", "var(--type-note)", "var(--bubble-other-ink)", "var(--bubble-other-line)", "border-radius: 999px"]) assert.ok(rule.includes(line), line);
});
