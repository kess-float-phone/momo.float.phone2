// 沒有頭像時顯示名字的第一個字：表情符號整個拿，全部畫面用同一支
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { firstChar } from "../../lib/first-char";

test("表情、旗子、膚色整個拿；一般的字和空的照舊", () => {
  for (const [name, first] of [["👩‍🚀阿澈", "👩‍🚀"], ["👍🏽小滿", "👍🏽"], ["🇹🇼阿澈", "🇹🇼"], ["阿澈", "阿"], ["Leo", "L"], ["", ""]]) assert.equal(firstChar(name), first);
  assert.equal(firstChar(undefined), "");
});
test("沒有 Intl.Segmenter 的舊手機也不會拿到半個字碼", async () => {
  const keep = Intl.Segmenter;
  delete (Intl as { Segmenter?: unknown }).Segmenter;
  try { const old = await import(`../../lib/first-char.ts?old=${1}`); assert.equal(old.firstChar("🚀阿澈"), "🚀"); } finally { (Intl as { Segmenter?: unknown }).Segmenter = keep; }
});
test("畫面上不再自己切名字的第一個字，也不各寫一套", () => {
  const files = (readdirSync("components", { recursive: true }) as string[]).filter(file => file.endsWith(".tsx"));
  const left = files.flatMap(file => readFileSync(`components/${file}`, "utf8").split("\n").flatMap(line =>
    /(?:[nN]ame|\btitle|display|speaker \?\? ""|"我"|"？"|trimmed|value|\bfirst)\)?(?:\.trim\(\))?(?:\.slice\(0, 1\)|\?\.\[0\]|\[0\])(?!\.\w*[iI]d)|Array\.from\([^()]*(?:\([^()]*\))?[^()]*[nN]ame[^()]*\)\[0\]|[nN]ame\.(?:trim\(\)\.)?charAt\(0\)/.test(line) || (line.includes("new Intl.Segmenter()") && !file.includes("telegram")) ? [`${file}: ${line.trim().slice(0, 120)}`] : []))
    .filter(line => !/chat-settings-panel|chat-contacts-list|createdNotes/.test(line));
  assert.deepEqual(left, []);
});
