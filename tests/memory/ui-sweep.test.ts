// 巡檢補的小東西：沒寫年份的日期、調酒正文的粗體
import test from "node:test";
import assert from "node:assert/strict";
import { formatBubbleTime, formatChatUiTime, formatDayStamp, parseLooseDate } from "../../lib/chat-time";
import { parseMixProse } from "../../lib/mixology/prose";

test("沒寫年份的日期算今年，落在未來算去年，不會變成 2001 年", () => {
    const now = new Date(2026, 0, 5, 12);
    assert.equal(parseLooseDate("12-20 21:30", now).getFullYear(), 2025);
    assert.equal(parseLooseDate("1/3", now).getFullYear(), 2026);
    assert.equal(parseLooseDate("1月3日 08:15", now).getHours(), 8);
    assert.equal(parseLooseDate("2024-03-01T00:00:00.000Z", now).getUTCFullYear(), 2024);
    assert.ok(!formatChatUiTime("12/20").includes("2001"));
    assert.equal(formatChatUiTime("剛剛"), "");
});

test("調酒正文：**粗體** 當強調，不留星號；包住對白的只去星號", () => {
    const text = (raw: string) => JSON.stringify(parseMixProse(raw));
    assert.ok(text("**外面起霧了。**").includes('"accent"') && !text("**外面起霧了。**").includes("*"));
    assert.ok(text("**「別走。」**").includes('"dialogue"') && !text("**「別走。」**").includes("*"));
    assert.ok(text("*手停了一下*").includes('"thought"'));
});

test("聊天室的時間用 24 小時制，當天的日期膠囊補「今天」", () => {
    const now = new Date();
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 41).toISOString();
    assert.equal(formatBubbleTime(at), "12:41");
    assert.equal(formatBubbleTime("壞掉的時間"), "");
    assert.equal(formatDayStamp(at), "今天 12:41");
    assert.ok(formatDayStamp(new Date(now.getTime() - 86400000).toISOString()).startsWith("昨天 "));
});
