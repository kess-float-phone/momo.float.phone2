import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/vn-reply.test";
import {restoreVnMessages as restore,deleteVnMessagesFrom as cut,loadVnMessages as load} from "../../lib/vn-storage";
const m=(sessionId:string,id:string)=>({sessionId,id,role:"user" as const,chapterIndex:0,rawContent:id,createdAt:"2025-01-01T00:00:00Z"});
test("VN1 同毫秒以第二則作起點不能刪掉前一則",()=>{
 restore([m("v","1"),m("v","2")]);cut("v","2");assert.deepEqual(load("v").map(x=>x.id),["1"]);
});
test("VN2 起點不在當前會話不可誤刪",()=>{
 restore([m("x","3"),m("y","4")]);cut("x","4");assert.equal(load("x").length,1);
});
test("VN3 同一還原批次重複編號只留一筆",()=>{
 const row=m("z","5");restore([row,row]);assert.equal(load("z").length,1);
});
