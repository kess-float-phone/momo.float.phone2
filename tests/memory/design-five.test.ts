// 畫面五項：標題淡出、攻略本一行、點完不留顏色、關閉先快後慢（取第一個字在 first-char.test.ts）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";

const css = (name: string) => readFileSync(`styles/${name}.css`, "utf8");

test("標題：放得下不淡；放不下淡尾端，滑到底改淡前端", () => {
  const marks = new Set<string>(), on: Record<string, () => void> = {};
  const box = { scrollWidth: 100, clientWidth: 100, scrollLeft: 0, firstElementChild: {}, toggleAttribute: (name: string, yes: boolean) => void (yes ? marks.add(name) : marks.delete(name)), addEventListener: (name: string, fn: () => void) => { on[name] = fn; }, removeEventListener() {} };
  let resized = () => {};
  const view = mountFile("components/chat/chat-thread-name.tsx", "ChatThreadName", { "react/jsx-runtime": { jsx: (type: unknown, props: { ref?: { current: unknown } }) => { if (props.ref) props.ref.current = box; return { type, props }; }, Fragment: "f" } },
    { ResizeObserver: class { constructor(fn: () => void) { resized = fn; } observe() {} disconnect() {} } });
  view.render({ children: "阿澈" });
  assert.deepEqual([...marks], []);
  box.scrollWidth = 260; resized(); assert.deepEqual([...marks], ["data-more-end"]);
  box.scrollLeft = 80; on.scroll(); assert.deepEqual([...marks].sort(), ["data-more-end", "data-more-start"]);
  box.scrollLeft = 160; on.scroll(); assert.deepEqual([...marks], ["data-more-start"]);
  assert.match(css("chat"), /\.chat-thread-name, [^{]*\{[^}]*overflow-x: auto/);
});

test("攻略本：角色名字一行加「…」，其他幾排照舊可以換行", () => {
  assert.match(css("strategy"), /\.strategy-chip-name \{ overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
  assert.match(css("strategy"), /\.strategy-chip \{[^}]*overflow-wrap: anywhere/);
  assert.equal(readFileSync("components/strategy/strategy-app.tsx", "utf8").split("strategy-chip-name").length - 1, 1);
});

test("滑過的顏色只給有滑鼠的裝置；按下去、選中、聚焦不能一起包進去", () => {
  for (const file of ["mascot/mascot-float", "map/map-view"]) for (const line of readFileSync(`components/${file}.tsx`, "utf8").split("\n")) if (/^\s*\S*:hover[^`"']*\{/.test(line) || /^\s*\.[\w-]+:hover/.test(line)) assert.match(line, /@media \(hover: hover\)/, line);
  for (const file of readdirSync("styles").filter(name => name.endsWith(".css"))) {
    const text = readFileSync(`styles/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const open: string[] = [];
    let from = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === "{") {
        const head = text.slice(from, i).trim(); from = i + 1;
        const mouse = open.some(item => /^@media \(hover: hover\)/.test(item));
        if (head.includes(":hover") && !head.startsWith("@")) assert.ok(mouse, `${file}: ${head}`);
        else if (mouse && !head.startsWith("@")) assert.fail(`${file} 沒有滑過的也包進去了：${head}`);
        open.push(head);
      } else if (text[i] === "}") { open.pop(); from = i + 1; } else if (text[i] === ";") from = i + 1;
    }
  }
});

test("選單、彈窗關閉先快後慢，長度不變", () => {
  const leaving = css("home-glass").split("\n").filter(line => line.includes("[data-hg-leaving]") && line.includes("transition")), closing = css("character").split("\n").filter(line => /data-closing\][^{]*\{[^}]*transition/.test(line));
  assert.equal(leaving.length, 3); assert.equal(closing.length, 2);
  for (const line of leaving) assert.match(line, /\.16s ease-out/);
  for (const line of closing) assert.match(line, /\.17s ease-out/);
});
