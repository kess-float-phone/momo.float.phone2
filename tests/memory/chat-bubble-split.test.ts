// 線上聊天：單換行也拆成下一個氣泡（Amber 12/24）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { splitChatLines } from "../../lib/chat-bubble-split";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { cleanStreamText, splitStreamPreviewSegments } from "../../lib/stream-preview";

const bubbles = (raw: string) => parseAIResponse(raw, [], { splitLines: true }).parts.map(part => part.mediaType ? `<${part.mediaType}>` : part.content);
const preview = (raw: string) => splitStreamPreviewSegments(cleanStreamText(raw));

test("單換行、空行、混用都拆；只有一句就一個氣泡", () => {
    assert.deepEqual(bubbles("隨便點。\n不過我建議你們適可而止。"), ["隨便點。", "不過我建議你們適可而止。"]);
    assert.deepEqual(bubbles("好\n\n走吧\n幾點"), ["好", "走吧", "幾點"]);
    assert.deepEqual(bubbles("好"), ["好"]);
});

test("沒開的地方（線下、閱讀、LINE）照舊只看空行", () => {
    assert.equal(parseAIResponse("第一句\n第二句", []).parts.length, 1);
});

test("狀態值、內心只掛一次，不會跑進氣泡", () => {
    const parsed = parseAIResponse("[好感度:72][焦慮值:15]\n[內心]有點累\n還是想她[/內心]\n到家了\n先去洗澡", [], { splitLines: true });
    assert.deepEqual(parsed.parts.map(part => part.content), ["到家了", "先去洗澡"]);
    assert.equal(parsed.innerMonologue, "有點累\n還是想她");
    assert.equal(parsed.freshStateValues.length, 2);
});

test("富媒體與引用各自一則，前後的話照拆", () => {
    assert.deepEqual(bubbles("等我\n[照片:河堤的晚霞]\n好看吧\n特地繞過來拍的"), ["等我", bubbles("[照片:河堤的晚霞]")[0], "好看吧", "特地繞過來拍的"]);
    assert.deepEqual(bubbles("[引用:你在哪]\n公司\n快好了"), ["<quote>", "快好了"]);
});

const WHOLE: Record<string, string> = {
    清單: "幫我買：\n- 蛋\n- 牛奶",
    編號: "步驟\n1. 開機\n2. 登入",
    程式碼: "```js\nconst a = 1;\nconst b = 2;\n```",
    HTML卡: "<div class=\"card\">\n<b>票根</b>\n</div>",
    歌詞: "♪ 今晚的風\n吹過河堤 ♪",
    詩: "風從河面上走過來\n燈在橋的另一頭亮\n我把名字寫在水裡\n妳在岸邊輕輕地念",
    資料: "地址：河堤路 3 號\n電話：0912",
    標題區塊: "【購物收據】\n圍巾 1290\n合計 1290",
    引號跨行: "他說「先別走\n再坐一下」",
    雙語分段: "See you\ntomorrow|明天\n見",
    長段落: `${"走廊盡頭的燈閃了一下，他停下腳步，回頭看了一眼那扇還沒關上的門，然後才把手從口袋裡慢慢拿出來。".repeat(2)}\n${"外面的雨聲一直沒有停，他站在原地聽了很久，久到自己都忘了原本是要去哪裡，也忘了是誰先開口說的那句話。".repeat(2)}`,
};
for (const [name, text] of Object.entries(WHOLE)) {
    test(`不能切開：${name}`, () => assert.deepEqual(splitChatLines(text), [text]));
}

test("雙語每行各自成對才拆", () => {
    assert.deepEqual(splitChatLines("Hello.|你好。\nSee you.|再見。"), ["Hello.|你好。", "See you.|再見。"]);
});

test("一般聊天不會被誤認成詩或清單", () => {
    assert.equal(splitChatLines("好\n走吧\n幾點\n我去接妳").length, 4);
    assert.equal(splitChatLines("3.5 折欸\n要不要買").length, 2);
});

test("生成中的預覽和最後結果切得一樣；寫到一半前面的氣泡不會跳動", () => {
    for (const raw of ["隨便點。\n不過我建議你們適可而止。\n\n我先忙", "Hello.|你好。\nSee you.|再見。", ...Object.values(WHOLE).filter(text => !text.includes("```"))]) {
        assert.deepEqual(preview(raw), bubbles(raw), raw);
    }
    const raw = "Hello.|你好。\nSee you.|再見。\nBye.|掰。";
    for (let end = raw.indexOf("\n") + 2; end <= raw.length; end++) assert.equal(preview(raw.slice(0, end))[0], "Hello.|你好。");
});

test("程式碼裡有空行也留在同一個氣泡；生成中一樣", () => {
    const raw = "給妳\n\n```js\nconst a = 1;\n\nconsole.log(a);\n```\n\n跑看看";
    assert.deepEqual(bubbles(raw), ["給妳", "```js\nconst a = 1;\n\nconsole.log(a);\n```", "跑看看"]);
    assert.equal(preview(raw.slice(0, raw.indexOf("console") + 3)).length, 2);
});

test("動作、表情開頭不當成清單；括號跨行不切；短句很多行照拆", () => {
    assert.equal(bubbles("*走過去*\n坐好\n吃飯了沒").length, 3);
    assert.equal(bubbles("好啦\n>_<\n別生氣").length, 3);
    assert.equal(bubbles("睏了\n-w-\n先睡").length, 3);
    assert.deepEqual(bubbles("（其實\n他很想妳）\n沒事"), ["（其實\n他很想妳）", "沒事"]);
    assert.equal(bubbles("好累：（\n抱抱\n去睡").length, 3);
    assert.equal(bubbles(["早", "醒了嗎", "今天要上班", "好懶", "妳呢", "吃了沒", "我買了飯糰", "鮪魚的", "還有豆漿", "要不要", "給妳留一個", "快點"].join("\n")).length, 12);
});
