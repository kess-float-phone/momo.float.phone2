import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/game-workshop-access.test";
import {parseGameRoleSlots as slots,loadGameProjectionEntries as read,recordGameProjectionEvent as add} from "../../lib/game-storage";
const put=(id:string)=>add({localGameId:id,remoteTemplateId:id,characterId:id,characterName:"甲",playerName:"乙",summary:"平手",eventId:"1",templateTitle:"桌遊"});
test("control 壞 JSON、空、角色槽上限與同事件重送",()=>{
 assert.deepEqual(slots("{"),[]);assert.deepEqual(slots("[]"),[]);
 assert.equal(slots('[{"id":"a","label":"甲","max":13}]')[0].max,12);
 put("t");put("t");assert.equal(read("t").length,1);
});
test("GA1 中文角色槽正規化後不能撞號",()=>{
 const rows=slots('[{"id":"甲","label":"甲"},{"id":"乙","label":"乙"}]');
 assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);
});
test("GA2 不同遊戲同事件編號不應消掉另一角色的記錄",()=>{
 put("a");put("b");assert.equal(read("a").length,1);
});
