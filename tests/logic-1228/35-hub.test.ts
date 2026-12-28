import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/resource-hub-plain-text.test";
import {sendFlower as send,hasSentFlowerToday as sent} from "../../lib/resource-hub-flowers";
test("control 同日第二次不發送、失敗允許重試",async t=>{
 let n=0;t.mock.method(globalThis,"fetch",async()=>{if(++n===1)throw Error("離線");return Response.json({ok:true})});
 assert.equal(await send("fake","a"),false);assert.equal(sent("a"),false);
 assert.equal(await send("fake","a"),true);assert.equal(await send("fake","a"),false);assert.equal(n,2);
});
test("HU1 200 但非 JSON 的回應不可記作已送花",async t=>{
 t.mock.method(globalThis,"fetch",async()=>new Response("讀取中…"));
 assert.deepEqual([await send("fake","b"),sent("b")],[false,false]);
});
test("HU2 同名檔案分屬兩個來源不應互相占用名額",async t=>{
 t.mock.method(globalThis,"fetch",async()=>Response.json({ok:true}));
 assert.equal(await send("fake-a","book/x"),true);assert.equal(await send("fake-b","book/x"),true);
});
