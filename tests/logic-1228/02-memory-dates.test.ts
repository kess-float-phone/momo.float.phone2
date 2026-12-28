import test from "node:test";
import assert from "node:assert/strict";
import {parseDateRanges,buildRecallQuery,buildEventRecallQuery,splitSegments,dateBoosts} from "../../lib/memory-recall-query";
import {memoryEventIso,memoryEventDateKey,eventAtForDateKey,resolveItemDate} from "../../lib/memory-event-time";
import {annotateRelativeDays} from "../../lib/memory-time-anchor";
import {isDateKey,memoryDateKey,memoryShortDateRange} from "../../lib/memory-date-edit";
const now=+new Date(2026,11,28,12),ranges=(s:string)=>parseDateRanges(s,now);
const covers=(s:string,d:number)=>ranges(s).some(r=>r.start<=d&&r.end>d);
const ny=(f:Function)=>{const old=process.env.TZ;process.env.TZ="America/New_York";try{f()}finally{if(old)process.env.TZ=old;else delete process.env.TZ}};
test("對照 前輪 M02、M03、M04 及跨週、跨閏日",()=>{
 ny(()=>assert.equal(new Date(parseDateRanges("昨天",Date.parse("2026-11-02T12:00:00-05:00"))[0].start).toISOString(),"2026-11-01T04:00:00.000Z"));
 assert.ok(covers("123天前",+new Date(2026,11,28-123,12)));
 assert.deepEqual(ranges("2025-02-29"),[]);assert.ok(covers("2/29",+new Date(2024,1,29)));
 assert.equal(ranges("這週")[0].start,+new Date(2026,11,28));assert.equal(ranges("上週日")[0].start,+new Date(2026,11,27));
 assert.equal(annotateRelativeDays("昨天",["2024-03-01"]),"昨天（2/29）");
});
test("ME15 中文無效日期不能改查一整月",()=>assert.deepEqual(ranges("2025年2月29日"),[]));
test("ME16 小數不能截成整數天",()=>assert.ok(!covers("1.5天前",+new Date(2026,11,23))));
test("ME17 千分位天數不能截成 234",()=>assert.ok(!covers("1,234天前",+new Date(2026,11,28-234))));
test("ME18 負數天數不能當成正數",()=>assert.ok(!covers("-2天前",+new Date(2026,11,26))));
test("ME19 三月前不應比三個月前少六個月",()=>assert.deepEqual(ranges("三月前"),ranges("三個月前")));
test("ME20 全形日期和半形應命中同一天",()=>assert.deepEqual(ranges("１２／２５"),ranges("12/25")));
test("ME21 同一個具體日期含國字不能擴到整月",()=>assert.deepEqual(ranges("2024年三月四日"),ranges("2024年3月4日")));
test("ME22 春季換時當地中午應為 12 點",()=>ny(()=>assert.equal(new Date(eventAtForDateKey("2026-03-08")!).getHours(),12)));
test("ME23 秋季換時當地中午應為 12 點",()=>ny(()=>assert.equal(new Date(eventAtForDateKey("2026-11-01")!).getHours(),12)));
test("ME24 UTC 零點時間戳為 0 仍是有效事件",()=>{
 const e={createdAt:"2026-12-28T08:00:00Z",metadata:{eventAt:"1970-01-01T00:00:00.000Z"}};
 assert.equal(memoryEventIso(e),e.metadata.eventAt);
});
test("ME25 回憶分段不能切半個表情",()=>assert.ok(splitSegments("字".repeat(199)+"😀")[0].isWellFormed()));
test("ME26 角色上一句 300 字邊界不能剩半個表情",()=>{
 const q=buildRecallQuery([{role:"assistant",content:"😀"+"字".repeat(299)},{role:"user",content:"好"}]);
 assert.ok(q!.routes.at(-1)!.text.isWellFormed());
});
test("ME27 普通英文 metadata: 後面的文字不能整段刪掉",()=>{
 const q=buildRecallQuery([{role:"user",content:"metadata:這裡是蘭花教室"}]);
 assert.match(q!.routes[0].text,/蘭花教室/);
});
test("ME28 日期顯示和查詢不能把無效的 timeSpan 給兩個不同日期",()=>{
 const e:any={id:"x",createdAt:"2026-12-28T08:00:00Z",metadata:{timeSpan:"2025-02-29 ~ 2025-02-29"}};
 assert.equal(isDateKey("2025-02-29"),false);assert.equal(memoryEventDateKey(e,"Asia/Taipei"),memoryDateKey(e,"Asia/Taipei"));
});
test("ME29 明確年份超出支援範圍不能降成今年同月同日",()=>assert.ok(!covers("1980年12月5日",+new Date(2026,11,5))));
test("ME30 事件標頭只去除標頭，續行的括號正文要保留",()=>{
 const q=buildEventRecallQuery(["[私聊 12/01 10:00] 今天\n[給小滿的信]"]);
 assert.match(q!.userText,/給小滿的信/);
});
test("對照 0 至 7 則、空白、長字、貼上與收回",()=>{
 for(const s of ["","  ","0","-1","0.1","1,000","１２３","字".repeat(12000),"😸"," 前後 ","跨\n行"]){
 const q=buildRecallQuery([{role:"user",content:s},{role:"user",content:"撤",isRetracted:true}]);assert.equal(q?.userText??"",s.trim())}
 for(const n of [0,1,6,7])assert.equal(buildRecallQuery(Array.from({length:n},(_,i)=>({role:"user",content:String(i)})))?.routes.length??0,Math.min(n,6));
 assert.equal(resolveItemDate("2025-02-29","2025-02-28","2025-03-01"),null);
});
