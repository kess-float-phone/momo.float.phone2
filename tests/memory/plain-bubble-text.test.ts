// 一般文字不走 Markdown：畫出來要跟走完整解析一模一樣。
import test from "node:test";
import assert from "node:assert/strict";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import remarkCjkFriendly from "remark-cjk-friendly";
import rehypeRaw from "rehype-raw";
import { plainBubbleLines } from "../../lib/plain-bubble-text";

const full = (text: string) => renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm, remarkBreaks, remarkCjkFriendly], rehypePlugins: [rehypeRaw], children: text,
} as never));
const fast = (lines: string[]) => renderToStaticMarkup(createElement("p", null,
    ...lines.map((line, i) => createElement(Fragment, { key: i }, i ? createElement("br") : null, i ? "\n" : null, line))));

test("一般句子：結果跟 Markdown 一樣", () => {
    const pieces = ["今天河堤風很大", "，", "。", "！？", "…", "——", "OK", " ", "123", "妳吃飯了嗎?", "It's fine, right!", "（小聲）", "《河堤》", "🙂", "👨‍👩‍👧", "❤️", "～", "、", "：", "7", "ㄎㄎ", "ありがとう", "안녕", "【晚安】", "·", "\n", "\n"];
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    let used = 0;
    for (let i = 0; i < 1500; i++) {
        const text = Array.from({ length: 1 + rnd(9) }, () => pieces[rnd(pieces.length)]).join("").trim();
        const lines = text ? plainBubbleLines(text) : null;
        if (!lines) continue;
        used++;
        assert.equal(fast(lines), full(text), JSON.stringify(text));
    }
    assert.ok(used > 500, String(used));
});

test("可能是語法的都照原本走", () => {
    for (const text of ["*笑*", "_x_", "~~x~~", "`a`", "# 標題", "- 一", "1. 一", "1) 一", "> 引", "[a](b)", "<b>x</b>", "&amp;", "a@b.com", "www.a.com", "https://a.com", "a\\b", "a|b", "上\n\n下", "上\n---", "上\n===", "a  \nb", "　縮排\tx", "「你好」<q>", "$1$", "a:b://c", ""]) {
        assert.equal(plainBubbleLines(text), null, text);
    }
});
