import test from "node:test";
import assert from "node:assert/strict";
import { extractJSON } from "../../lib/map-json-extract";
import { connectionErrorText } from "../../lib/connection-error-text";

const parse = (text: string) => JSON.parse(extractJSON(text));

test("冒險 JSON：內文的全形標點原樣留著", () => {
    const line = "木門後，階梯往下：一共三段；沒有燈。";
    assert.equal(parse(JSON.stringify({ narration: line, choices: [{ label: "往前，或回頭" }] })).narration, line);
    assert.equal(parse(`\`\`\`json\n{"narration":"${line}"}\n\`\`\``).narration, line);
});

test("冒險 JSON：字串外的全形標點照樣當結構符號", () => {
    const got = parse('{"narration"："風停了，海也停了"，"choices"：[{"label"："走，還是留"}，{"label"："等"}，]，"advance"：false，}');
    assert.deepEqual(got, { narration: "風停了，海也停了", choices: [{ label: "走，還是留" }, { label: "等" }], advance: false });
});

test("冒險 JSON：其他壞掉的格式仍救得回來", () => {
    // 前後有說明文字、尾逗號、註解、字串內真換行、字串內的彎引號
    const got = parse('好的：\n{\n"a": "第一行，\n第二行",\n// 註解，不要\n"b": "他說“走，快走”",\n"c": [1, 2,],\n}\n以上，請過目');
    assert.deepEqual(got, { a: "第一行，\n第二行", b: '他說"走，快走"', c: [1, 2] });
    // 字串結尾剛好是逗號加括號，不可被當成尾逗號刪掉
    assert.equal(parse('{"a":"[甲,]"}').a, "[甲,]");
    // 截斷：砍到最後一個完整欄位
    assert.deepEqual(parse('{"narration":"燈亮了，又滅了。","choices":[{"label":"走，或留"},{"label":"等一'), { narration: "燈亮了，又滅了。", choices: [{ label: "走，或留" }] });
    // 截斷：欄位完整、只缺收尾括號，內文的逗號不能當成切點
    assert.deepEqual(parse('{"a":"一","narration":"短，後面這一句是完整的內容而且逗號在後半段，沒有截斷"'), { a: "一", narration: "短，後面這一句是完整的內容而且逗號在後半段，沒有截斷" });
});

test("連線錯誤說中文，其他錯誤留給原本的說明", () => {
    assert.match(connectionErrorText(new TypeError("Failed to fetch"))!, /連不上伺服器/);
    assert.match(connectionErrorText(new TypeError("Load failed"))!, /連不上伺服器/);
    assert.match(connectionErrorText(new DOMException("x", "AbortError"))!, /等太久/);
    assert.equal(connectionErrorText(new Error("HTTP 500")), null);
});
