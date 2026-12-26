// 使用者自己寫的 CSS：沒帶參數時輸出不能變；帶 boost 時外觀一定蓋過內建版面，版面數字照原本權重
import test from "node:test";
import assert from "node:assert/strict";
import { scopeSessionCSS } from "../../lib/css-scoper";
import { CALENDAR_CSS_EXAMPLE, CHAT_APP_CSS_EXAMPLE, CHAT_SESSION_CSS_EXAMPLE, MUSIC_CSS_EXAMPLE } from "../../lib/css-examples";
import { splitTopLevel } from "../../lib/css-boost";

const S = ".session-a";
const boost = (css: string, scope = S) => scopeSessionCSS(css, scope, { boost: true });
const within = (css: string, scope = S) => scopeSessionCSS(css, scope, { boost: true, within: true });

test("沒帶參數：輸出一字不差（包括原本切壞的逗號，不能順手修掉別人的現況）", () => {
    const css = `@import url("x.css");
/* 註解 */ :root { --a: 1 } body .x, .y{color:red}
html.dark .z { color:blue }
${S} .w, ${S}:hover, ${S}{ margin:0 }
:is(.a, .b) .c { color: red !important }
@media (max-width: 400px) { .m, .n { padding: 1px } }
@keyframes pop { from { opacity: 0 } to { opacity: 1 } }
@font-face { font-family: "X"; src: url(x.woff2) }
.q::before { content: "a;b" }`;
    const expected = `@import url("x.css");
/* 註解 */ .session-a { --a: 1 } .session-a .x, .session-a .y {color:red}
.session-a.dark .z { color:blue }
.session-a .w, .session-a:hover, .session-a { margin:0 }
.session-a :is(.a, .session-a .b) .c { color: red !important }
@media (max-width: 400px) { .session-a .m, .session-a .n { padding: 1px } }
@keyframes pop { from { opacity: 0 } to { opacity: 1 } }
@font-face { font-family: "X"; src: url(x.woff2) }
.session-a .q::before { content: "a;b" }`;
    assert.equal(scopeSessionCSS(css, S), expected);
    assert.equal(scopeSessionCSS(css, S, {}), expected);
    assert.equal(scopeSessionCSS(css, S, { boost: false, within: true }), expected);
    assert.equal(scopeSessionCSS("  \n", S, { boost: true }), "");
});

test("外觀借一個 id 的權重並補 !important；位置、寬高、間距留在原本權重", () => {
    assert.equal(boost(".chat-tab-bar{background:#f3e6d0;height:80px;margin-top:-12px !important}"),
        ".session-a .chat-tab-bar{height:80px;margin-top:-12px!important;}.session-a:not(#_) .chat-tab-bar{background:#f3e6d0!important;}");
    // 透明度不補：收合、淡出要靠它
    assert.equal(boost(".x{opacity:.5}"), ".session-a .x{opacity:.5;}");
});

test("實測輸給內建版面的那些規則，加權後每一條都是 id＋!important", () => {
    const rules: [string, string][] = [
        ".page-header background-color", ".page-title color", ".page-body background-color", ".page-back-btn color",
        ".chat-list-tab color", ".chat-inbox-rows background-color", ".minimal-list-item background-color", ".minimal-avatar-wrapper border-color",
        ".chat-tab-bar background-color", ".chat-tab color", ".chat-tab-active color",
        ".chat-search-bar background-color", ".chat-search-input color", ".contact-letter-header color",
        ".moments-feed-page background-color", ".feed-post background-color", ".feed-post-content color", ".feed-post-time color",
        ".chat-bubble-role-user background-color", ".chat-bubble-role-user color", ".chat-bubble-role-assistant background-color",
        ".chat-msg-time-line > span color", ".chat-input-bar background-color", ".chat-input-bar textarea color", ".chat-sys-msg color",
    ].map((line) => [line.slice(0, line.lastIndexOf(" ")), line.slice(line.lastIndexOf(" ") + 1)]);
    for (const [selector, property] of rules) {
        assert.equal(boost(`${selector}{${property}:red}`), `${S}:not(#_) ${selector}{${property}:red!important;}`);
    }
    assert.equal(boost(`${S}{background:red}`), `${S}:not(#_){background:red!important;}`);
});

test("本來就寫 !important 的再重一點，使用者自己規則之間的強弱不變", () => {
    assert.equal(boost(".x{color:red ! important;background:blue}"),
        ".session-a:not(#_) .x{background:blue!important;}.session-a:not(#_):not(#_) .x{color:red!important;}");
});

test("逗號、分號、大括號在括號和引號裡不會切壞", () => {
    assert.deepEqual(splitTopLevel(`:is(.a, .b) .c,[title="x,y"],.d\\,e`, ","), [":is(.a, .b) .c", `[title="x,y"]`, ".d\\,e"]);
    assert.equal(boost(":is(.a, .b) .c, .d{color:red}"), ".session-a:not(#_) :is(.a, .b) .c{color:red!important;}.session-a:not(#_) .d{color:red!important;}");
    assert.equal(boost(`.q::before{content:"a;}b";color:red}`), `.session-a .q::before{content:"a;}b";}.session-a:not(#_) .q::before{color:red!important;}`);
    const image = `url(data:image/svg+xml;utf8,<svg style="a:b;{}">,x)`;
    assert.equal(boost(`.p{background:${image};color:red}`), `.session-a:not(#_) .p{background:${image}!important;color:red!important;}`);
    assert.equal(boost(`.p{background-image:url("a;b,c.png"), linear-gradient(red, blue)}`), `.session-a:not(#_) .p{background-image:url("a;b,c.png"), linear-gradient(red, blue)!important;}`);
    assert.equal(boost("/* .a{} ; */ .x /* , */ { /* color:blue; */ color:red }"), ".session-a:not(#_) .x{color:red!important;}");
    assert.equal(boost(".x{color:red !important /* 說明 */}"), ".session-a:not(#_):not(#_) .x{color:red!important;}");
});

test("@ 規則：@media、@supports 往裡面走，@keyframes、@font-face 原樣", () => {
    assert.equal(boost("@media (max-width:400px){.m{color:red}}@supports (display:grid){.n{width:1px}}"),
        "@media (max-width:400px){.session-a:not(#_) .m{color:red!important;}}@supports (display:grid){.session-a .n{width:1px;}}");
    const raw = `@keyframes pop{from{color:red}to{color:blue}}@font-face{font-family:"X";src:url(x.woff2)}`;
    assert.equal(boost(raw), raw);
    assert.equal(boost(`@import url("a;b.css");.x{color:red}`), `@import url("a;b.css");.session-a:not(#_) .x{color:red!important;}`);
});

test("同一條規則裡有動畫會動到的屬性不補 !important，動畫才看得到", () => {
    assert.equal(boost("@keyframes glow{50%{background-color:red}}.x{animation:glow 2s infinite;background:blue;color:red}"),
        "@keyframes glow{50%{background-color:red}}.session-a .x{animation:glow 2s infinite;}.session-a:not(#_) .x{background:blue;color:red!important;}");
});

test("主題變數：寫在整個範圍上的另存一份 --own-*，寫在小地方的不存", () => {
    const expected = ".session-a:not(#_){--c-card:#fff!important;--own-card:#fff!important;}";
    for (const selector of [":root", "body", "html", S]) assert.equal(boost(`${selector}{--c-card:#fff}`), expected);
    assert.equal(boost(".x{--c-card:#fff}"), ".session-a:not(#_) .x{--c-card:#fff!important;}");
});

test("html、body 帶條件時，條件留在範圍外面；偽元素接在範圍後面", () => {
    assert.equal(boost(`html[data-float-theme="dark"] .x{color:red}`), `html[data-float-theme="dark"] .session-a:not(#_) .x{color:red!important;}`);
    assert.equal(boost("body::before{background:red}"), ".session-a:not(#_)::before{background:red!important;}");
});

test("*、div 這種一寫就是整頁的不加權；美化包的規則不加權", () => {
    assert.equal(boost("*{color:red}"), ".session-a *{color:red}");
    assert.equal(boost("button, .x button{color:red}"), ".session-a button{color:red}.session-a:not(#_) .x button{color:red!important;}");
    const pack = `html[data-float-dark~="chat"] .x{color:red}`;
    assert.equal(boost(pack), scopeSessionCSS(pack, S).replace(" {", "{"));
    assert.equal(within(pack), "");
});

test("巢狀寫法和沒寫完的規則也不會壞", () => {
    assert.equal(boost(".x{color:red;&:hover{color:blue;width:1px}}"),
        ".session-a .x{&:hover{width:1px;}}.session-a:not(#_) .x{color:red!important;&:hover{color:blue!important;}}");
    assert.equal(boost(".x{color:red"), ".session-a:not(#_) .x{color:red!important;}");
    assert.equal(boost("}.x{color:red}} .y{color:blue"), ".session-a:not(#_) .x{color:red!important;}.session-a:not(#_) .y{color:blue!important;}");
    boost(".x{{{((("); boost("\"");
});

test("全域 CSS：選擇器照原樣，只對範圍裡面的東西補外觀，版面不重寫", () => {
    const A = ":is(.session-a,.session-a *)";
    assert.equal(within(`@import "x.css";.page-header{background:red;height:9px}`), `.page-header:not(#_)${A}{background:red!important;}`);
    assert.equal(within(".phone-shell .page-title::after{color:red}"), `.page-title:not(#_)${A}::after{color:red!important;}`);
    assert.equal(within("[data-ui=\"header\"] > .a{color:red}"), `[data-ui="header"] > .a:not(#_)${A}{color:red!important;}`);
    // 整支手機的規則只取主題變數，底色和字型不跟著蓋進來
    assert.equal(within(":root{--c-text-title:#a00;--x:1;background:red}"), ".session-a:not(#_){--own-text-title:#a00!important;}");
    assert.equal(within("@media (min-width:1px){body{color:red}}@font-face{font-family:X}*{color:red}"), "");
});

test("內建範例整份加權：大括號成對，外觀都有補到，原本的屬性一個不少", () => {
    for (const css of [CHAT_APP_CSS_EXAMPLE, CHAT_SESSION_CSS_EXAMPLE, CALENDAR_CSS_EXAMPLE, MUSIC_CSS_EXAMPLE]) {
        const out = boost(css);
        assert.equal(out.split("{").length, out.split("}").length);
        const count = (text: string) => (text.replace(/\/\*[\s\S]*?\*\//g, "").match(/(?:^|[;{\s])backdrop-filter\s*:/g) ?? []).length;
        assert.ok(count(out) >= count(css));
        assert.doesNotMatch(out, /[;{]background:[^;}!]+[;}]/);
    }
});
