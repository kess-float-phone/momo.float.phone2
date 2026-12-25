import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { markStyledTags } from "../../lib/story-styled-mark";

test("有寫 style 的標籤補上記號，其他一字不動", () => {
    assert.equal(markStyledTags('<div style="color:red"><p>x</p></div>'), '<div data-styled style="color:red"><p>x</p></div>');
    assert.equal(markStyledTags("<p class='a' STYLE = 'x'>y</p>"), "<p class='a' data-styled STYLE = 'x'>y</p>");
    for (const same of [
        "<p>他說 style=冷淡</p>",
        '<p title="a style=b > c">x</p>',
        "<style>.a{color:red}</style>",
        "1 < 2，style=\"x\"",
        '<div data-style="x">y</div>',
    ]) assert.equal(markStyledTags(same), same);
});

test("樣式表不可以用 [style] 當祖先：任何行內樣式一變就會整棵重算", () => {
    const dir = new URL("../../styles/", import.meta.url);
    const bad = readdirSync(dir).filter(name => name.endsWith(".css")).flatMap(name =>
        readFileSync(new URL(name, dir), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
            .split(/[{}]/).flatMap(part => part.split(",")).filter(part => /\[style[^\]]*\][^\s>+~]*\s*[\s>+~]\s*\S/.test(part.trim()))
            .map(part => `${name}: ${part.trim()}`));
    assert.deepEqual(bad, []);
});
