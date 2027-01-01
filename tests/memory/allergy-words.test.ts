// 過敏的各種寫法都認得：每次都從記憶直接列，同一樣只列最新的那條，說好了的由模型照日期看
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { safetyItems } from "../../lib/core-safety";
import { safetyNow } from "../../lib/memory-safety";
import { mem } from "./helpers/factory";

const PEOPLE = ["小滿", "阿澈"];
/** 由舊到新存進去，列出來的是哪幾條（新的在前） */
const listed = (...lines: string[]) => safetyNow(lines.map((content, i) => mem({ content, ageDays: lines.length - i }))).map(entry => entry.content);

const LINES: Array<[line: string, items: string[]]> = [
    ["小滿海鮮過敏", ["海鮮"]], ["小滿有花生過敏", ["花生"]], ["小滿有嚴重的海鮮過敏", ["海鮮"]], ["小滿花粉過敏", ["花粉"]],
    ["小滿是過敏體質", ["過敏體質"]], ["小滿有過敏性鼻炎", ["過敏性鼻炎"]], ["小滿吃花生會喉嚨腫", ["花生"]],
];
test("Even 的七句：都認得、都列出來；記的名稱不帶人名和「有、嚴重的」", () => {
    for (const [line, items] of LINES) {
        assert.deepEqual(safetyItems(line, PEOPLE), items, line);
        assert.deepEqual(listed("兩人交往中", line), [line], line);
    }
});
test("常見的變化：副詞、代名詞、兩樣東西、沒聽過的東西、症狀寫法", () => {
    for (const [line, items] of [
        ["小滿從小就有很嚴重的花生過敏", ["花生"]], ["她海鮮過敏", ["海鮮"]], ["小滿對花生有嚴重的過敏", ["花生"]], ["小滿對嚴重的塵蟎過敏", ["塵蟎"]],
        ["小滿花生和海鮮過敏", ["花生", "海鮮"]], ["小滿對花生過敏也有花粉過敏", ["花生", "花粉"]], ["小滿有奇亞籽過敏", ["奇亞籽"]], ["小滿奇亞籽嚴重過敏", ["奇亞籽"]],
        ["小滿吃芒果嘴唇會腫", ["芒果"]], ["小滿喝牛奶會起疹子", ["牛奶"]], ["小滿吃到蝦就會喘不過氣", ["蝦"]], ["小滿不能吃海鮮因為會過敏", ["海鮮"]], ["小滿吃泡麵隔天會臉腫", ["泡麵"]], ["小滿鼻子過敏", ["過敏性鼻炎"]], ["小滿容易過敏", ["過敏體質"]], ["小滿花粉過敏這陣子很嚴重", ["花粉"]],
    ] as Array<[string, string[]]>) {
        assert.deepEqual(safetyItems(line, PEOPLE), items, line);
        assert.deepEqual(listed("兩人交往中", line), [line], line);
    }
});
test("同一樣東西換個說法：只列最新的那條；別種過敏各列各的", () => {
    for (const group of [["小滿海鮮過敏", "小滿對海鮮過敏", "小滿吃海鮮會喉嚨腫"], ["小滿花粉過敏", "小滿對花粉過敏", "小滿有花粉過敏"], ["小滿是過敏體質", "小滿體質容易過敏"]])
        for (const line of group) for (const other of group) assert.deepEqual(listed(line, other), [other], `${line} → ${other}`);
    assert.deepEqual(listed("小滿海鮮過敏", "小滿花生過敏"), ["小滿花生過敏", "小滿海鮮過敏"]);
});
test("後來說好了：兩條都列、不替它判斷；不相干的不列", () => {
    for (const later of ["小滿沒有海鮮過敏", "小滿海鮮過敏已經好了", "小滿現在吃海鮮不會喉嚨腫了"]) assert.deepEqual(listed("小滿海鮮過敏", later), [later, "小滿海鮮過敏"], later);
    for (const line of ["小滿過敏已經好了", "小滿吃過敏藥", "小滿昨天過敏了", "小滿吃太快會喘"]) assert.deepEqual(listed(line), [], line);
});
