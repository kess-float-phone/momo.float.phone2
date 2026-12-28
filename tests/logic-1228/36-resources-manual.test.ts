import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as m from "../../lib/memory-storage";
import * as k from "../../lib/kv-db";
test.before(async()=>{await k.hydrateKvDb()});
const entry=(id:string,type="long_term",content="小滿今天不去")=>({id,characterId:id,type,content,sourceApp:"chat",importance:0,createdAt:"2025-06-01T23:59:59+08:00",updatedAt:"2025-06-01T23:59:59+08:00"} as any);
async function unavailable(fn:()=>Promise<any>){
 const prev=indexedDB.open;
 try{indexedDB.open=()=>{throw new DOMException("offline","NotReadableError")};return await fn()}
 finally{indexedDB.open=prev}
}
for(const [id,type] of [["RS25","core"],["RS26","long_term"]])test(id+" 清除讀取失敗",async()=>{
 await m.saveMemoryEntry(entry(id,type));const result=await unavailable(()=>m.deleteCharacterMemoriesByType(id,type as any)).then(()=>"done",()=>"error");
 assert.equal((await m.loadMemoryEntries(id)).length,1);assert.equal(result,"error");
});
for(const [id,type] of [["RS27","core"],["RS28","long_term"]])test(id+" 無法計數",async()=>{
 await m.saveMemoryEntry(entry(id,type));const result=await unavailable(()=>m.getMemoryCountByType(id,type as any)).catch(()=>"error");
 assert.notEqual(result,0);
});
test("RS29 同批後筆不能序列化時首筆也不應生效",async()=>{
 const id="atomic";await assert.rejects(m.saveMemoryBatch([entry(id),{...entry("bad"),metadata:{bad:()=>0}}]));
 assert.equal((await m.loadMemoryEntries(id)).length,0);
});
test("RS30 補寫前拋錯不可只寫半份",async()=>{
 const id="atomic2";await assert.rejects(m.saveMemoryBatch([entry(id)],[],()=>{throw Error("fail")}));
 assert.equal((await m.loadMemoryEntries(id)).length,0);
});
test("RS31 不同精度但同一瞬間",()=>{
 m.setLastSummarizedTimestamp("a","2024-03-01T00:00:00+08:00");m.setLastSummarizedTimestamp("b","2024-02-29T16:00:00Z");
 assert.equal(m.getLastSummarizedTimestamp("a"),m.getLastSummarizedTimestamp("b"));
});
test("對照 直接單筆刪除與嚴格讀取失敗均拋錯",async()=>{
 await assert.rejects(unavailable(()=>m.loadMemoryEntries("a",{strict:true})));await assert.rejects(unavailable(()=>m.deleteMemoryEntry("a")));
});
test("對照 清除僅指定角色和類型",async()=>{
 await m.saveMemoryBatch([entry("a"),{...entry("a","core"),id:"ac"},entry("b")]);
 await m.deleteCharacterMemoriesByType("a","long_term");assert.deepEqual((await m.loadMemoryEntries("a")).map(x=>x.id),["ac"]);assert.equal(await m.getMemoryCount("b"),1);
});
test("對照 同時改正文和重要度",async()=>{
 await m.saveMemoryEntry(entry("c"));await Promise.all([m.patchMemoryEntry("c",e=>({...e,content:"取消約定"})),m.patchMemoryEntry("c",e=>({...e,importance:.9}))]);
 const [e]=await m.loadMemoryEntries("c");assert.equal(e.content,"取消約定");assert.equal(e.importance,.9);
});
