import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/bridge-fixes.test";
import {localFn} from "./extract";
import {saveScreenChatAck as save,loadScreenChatAck as read} from "../../lib/reality-bridge/storage";
const parse=localFn("lib/reality-bridge/storage.ts","parseBridgeItem");
test("control 舊確認不可倒退、缺類型拒收、剛好 8000",()=>{
 for(const n of [0,-1,1.2,5,5,3])save("test",n);assert.equal(read("test"),5);assert.equal(read("other"),0);
 assert.equal(parse("x",'{"type":" "}'),null);assert.equal(parse("x",JSON.stringify({type:"t",payload:"A".repeat(8000)})).payload.length,8000);
});
test("BR1 物件超長不可成功回傳破損 JSON",()=>{
 const result=parse("x",JSON.stringify({type:"t",payload:{note:"a".repeat(8000)}}));
 if(result)assert.doesNotThrow(()=>JSON.parse(result.payload));
});
test("BR2 文字上限不應切壞表情",()=>{
 const item=parse("x",JSON.stringify({type:"t",payload:"a".repeat(7999)+"🙂"}));assert.ok(!item||item.payload.isWellFormed());
});
