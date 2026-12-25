// 新增好友搜尋：打名字的一部分就找得到；已經是好友的另外列，不說找不到。順便守住日期圓圈的短假日名。
import test from "node:test";
import assert from "node:assert/strict";
import { searchFriendCandidates } from "../../lib/friend-search";
import { shortHolidayName } from "../../lib/taiwan-holidays";
import type { Character } from "../../lib/character-types";

const make = (id: string, name: string, wechatID: string) => ({ id, name, wechatID }) as Character;
const all = [make("char_a", "周遠", "0912000111"), make("char_b", "林澄", "0933000222"), make("char_c", "林", "Lin_01")];
const names = (list: Character[]) => list.map(c => c.name);

test("沒打字列出還不是好友的；打部分名字或帳號都找得到，完全一樣的排前面", () => {
    const friends = new Set(["char_a"]);
    assert.deepEqual(names(searchFriendCandidates(all, friends, " ").addable), ["林澄", "林"]);
    assert.deepEqual(names(searchFriendCandidates(all, friends, "林").addable), ["林", "林澄"]);
    assert.deepEqual(names(searchFriendCandidates(all, friends, "0933").addable), ["林澄"]);
    assert.deepEqual(names(searchFriendCandidates(all, friends, "lin_01").addable), ["林"]);
});

test("已經是好友的列在好友那邊；內部編號要完全一樣才算", () => {
    const result = searchFriendCandidates(all, new Set(["char_a"]), "周");
    assert.deepEqual([names(result.addable), names(result.friends)], [[], ["周遠"]]);
    assert.deepEqual(names(searchFriendCandidates(all, new Set(), "char").addable), []);
    assert.deepEqual(names(searchFriendCandidates(all, new Set(), "char_b").addable), ["林澄"]);
});

test("圓圈裡的假日名：長的去掉紀念日，短的不動", () => {
    assert.equal(shortHolidayName("行憲紀念日"), "行憲");
    assert.equal(shortHolidayName("中秋節"), "中秋節");
    assert.equal(shortHolidayName("國慶日"), "國慶日");
});
