import test from "node:test";
import assert from "node:assert/strict";
import {kind,newChar,setModel} from "../memory/helpers/memory-kit";
import {pushChatMessage} from "../../lib/chat-storage";
import {loadBindingConfig, saveBindingConfig, saveUserIdentities} from "../../lib/settings-storage";
import {loadMemoryEntriesByType} from "../../lib/memory-storage";
import {runSummarizationPipeline} from "../../lib/memory-summarizer";
import {parseDateRanges,buildRecallQuery} from "../../lib/memory-recall-query";
import {isDateKey} from "../../lib/memory-date-edit";
async function verify(answer:string){
 saveUserIdentities([{id:"u1",name:"小滿",gender:"女",bio:""} as never]);
 const b=loadBindingConfig();saveBindingConfig({...b,globalDefaults:{...b.globalDefaults,userIdentityId:"u1"}});
 const {id,sid}=newChar();const ask="週五下班我去接你";
 ["早安","早",ask,answer].forEach((content,i)=>pushChatMessage({sessionId:sid,role:i%2?"user":"assistant",content,createdAt:new Date(Date.now()-(90-i)*60000).toISOString()} as never));
 const item={importance:3,content:"小滿答應週五下班讓我去接",about_user:true,proof:[["T3",ask],["T4",answer]],without_user:""};
 setModel(p=>kind(p)==="sum"?JSON.stringify([item]):"[]");
 const result=await runSummarizationPipeline(id,"阿澈");assert.equal(result.success,true,JSON.stringify(result));
 return (await loadMemoryEntriesByType(id,"long_term")).map(x=>x.content);
}
test("M01 好累不能作為答應接送的證據",async()=>assert.deepEqual(await verify("好累"),[]));
test("M02 跨夏令時的昨天，不能丟掉第一小時",()=>{
 const old=process.env.TZ;process.env.TZ="America/New_York";
 try{const r=parseDateRanges("昨天",Date.parse("2026-11-02T12:00:00-05:00"));
 assert.equal(new Date(r[0].start).toISOString(),"2026-11-01T04:00:00.000Z");}
 finally{if(old) process.env.TZ=old;else delete process.env.TZ;}
});
test("M03 123 天前不能當成 23 天前",()=>{
 const wanted=+new Date(2026,11,28-123,12),ranges=parseDateRanges("123天前",+new Date(2026,11,28,12));
 assert.ok(!ranges.length||ranges.some(x=>x.start<=wanted&&x.end>wanted),JSON.stringify(ranges));
});
test("M04 非閏年的 2 月 29 日不能滑到三月替其他記憶加分",()=>{
 assert.equal(isDateKey("2025-02-29"),false);
 assert.deepEqual(parseDateRanges("2025-02-29",+new Date(2026,0,1)),[]);
});
test("control 允許和拒絕分開",async()=>{
 assert.equal((await verify("好")).length,1);assert.equal((await verify("不要")).length,0);
});
test("control 排除收回、跨年、週一及查詢上限",()=>{
 for(const s of ["","  ","0","-1","0.1","1,000","１２３","字".repeat(12000),"😸"," 前後 ","跨\n行"]){
 const q=buildRecallQuery([{role:"user",content:s},{role:"user",content:"收回",isRetracted:true}]);
 assert.equal(q?.userText??"",s.trim())}
 for (const n of [0,1,6,7])assert.equal(buildRecallQuery(Array.from({length:n},(_,i)=>({role:"user",content:String(i)})))?.routes.length??0,Math.min(n,6));
 assert.equal(isDateKey("2024-02-29"),true);
 assert.equal(parseDateRanges("上個月",+new Date(2026,0,1))[0].start,+new Date(2025,11,1));
 assert.equal(parseDateRanges("這週",+new Date(2026,11,28))[0].start,+new Date(2026,11,28));
});

import {existsSync} from "node:fs";
test("control 同批兩位角色待確認，忽略已完成的請求",{skip:!existsSync("lib/memory-request-cards.ts")},async()=>{
 const {pendingMemoryRequests}=await import("../../lib/memory-request-cards");
 const rows=["甲","乙","丙"].map((id,i)=>({pendingRequest:{id},pendingApproval:i<2}));
 assert.deepEqual(pendingMemoryRequests(rows as any),[{id:"甲"},{id:"乙"}]);
});
