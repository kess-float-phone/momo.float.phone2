// 特調：預設鬱金香杯，酒名或杯型寫明才換別只
import test from "node:test";
import assert from "node:assert/strict";
import { cupKindFor } from "../../lib/mixology/cup-kind";

test("沒寫明喝法的酒名都是鬱金香杯", () => {
    for (const name of ["", "晨露", "外海第三盞燈", "夏夜檸檬", "熱帶夜", "茶餘飯後", "氣泡海", "古典樂之夜", "team night", "晨露 副本"]) assert.equal(cupKindFor(name), "tulip", name);
});

test("酒名寫明喝法就換那只杯", () => {
    const cases: [string, string][] = [["香檳日出", "champagne"], ["威士忌之夜", "old-fashioned"], ["深夜咖啡", "hot-drink"], ["乾馬丁尼", "martini"], ["梅子高球", "highball"], ["黛綺莉", "coupe"], ["Whiskey Sour", "old-fashioned"], ["Dry Martini", "martini"]];
    for (const [name, kind] of cases) assert.equal(cupKindFor(name), kind, name);
});

test("酒名沒寫就看杯型材料，酒名寫了以酒名為準", () => {
    assert.equal(cupKindFor("晨露", ["官方 · 正文與對白", "威士忌杯"]), "old-fashioned");
    assert.equal(cupKindFor("香檳日出", ["威士忌杯"]), "champagne");
    assert.equal(cupKindFor("晨露", ["官方 · 正文與對白"]), "tulip");
});
