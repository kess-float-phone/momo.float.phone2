// 微信只能收純文字：小手機的自訂狀態列（HTML 沙盒渲染）、內心、狀態數值在微信上沒有地方畫，
// 送出前要整塊拿掉；雲端離線生成的主動訊息（push-generate → send-text）以前完全沒清洗，原樣送到微信。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type Core = { cleanWeixinDisplayText: (text: string) => string };
const corePath: string = "../../tools/weixin-local-assistant/assistant-core.mjs";

test("微信送出前拿掉狀態列、內心、狀態數值：簡繁混用、結尾標籤漏寫也乾淨", async () => {
    const { cleanWeixinDisplayText: clean } = await import(corePath) as Core;
    const custom = "[狀態列]<style>.c{color:red}</style>\n<div class=\"c\">地點：艦橋</div>\n\n心情：還行[/狀態列]";
    assert.equal(clean(`剛下班。\n\n妳在幹嘛？\n${custom}`), "剛下班。\n妳在幹嘛？");
    assert.equal(clean("[好感度:85][佔有慾:60][焦慮值:45]\n[內心]她怎麼還沒回[/內心]\n剛下班。"), "剛下班。");
    assert.equal(clean("剛下班。[状态栏]地點：艦橋[/狀態列]"), "剛下班。", "開頭結尾簡繁不同");
    assert.equal(clean("剛下班。\n[狀態列]\n地點：艦橋\n心情："), "剛下班。", "結尾標籤漏寫（被截斷）");
    assert.equal(clean("[狀態列]剛下班，妳呢？"), "剛下班，妳呢？", "前面沒正文時只拿掉標籤，不讓整則變空");
    assert.equal(clean("剛下班。[/狀態列]"), "剛下班。", "多出來的結尾標籤");
    assert.equal(clean("[紅包:5.20]\n記得吃飯"), "[紅包:5.20]\n記得吃飯", "紅包等富媒體照留");
});

test("離線主動訊息改送微信：先清洗再發，雲端存原文（拉回小手機照常畫狀態列）", () => {
    const src = readFileSync(new URL(corePath, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const fn = src.slice(src.indexOf("export async function sendProactiveText"), src.indexOf("async function loadCloudMessagesForBot"));
    assert.ok(fn.includes("const visible = cleanWeixinDisplayText(original);"), "送出前清洗");
    assert.ok(/sendIlinkTextMessage\(botToken, raw, part\)/.test(fn) && fn.indexOf("cleanWeixinDisplayText") < fn.indexOf("sendIlinkTextMessage"));
    assert.ok(fn.includes("sent === parts.length ? original"), "存原文");
    // 雲函式從備份桶載入新版核心時要求參數數量不變（cloud-function-wrapper：bucketSendFn.length >= 4）
    assert.match(fn, /^export async function sendProactiveText\(env, botId, text, replyAnchor\)/);
});
