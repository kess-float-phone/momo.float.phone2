import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/hot-news-text.test";
import {hotNewsTimeAgo as ago,fetchHotNewsDigest as get,saveCachedDigest as save,loadCachedDigest as read,normalizeDigest} from "../../lib/hot-news";
const row=(n:number)=>normalizeDigest({updatedAt:new Date(1e12+n).toISOString(),items:[{title:"標題"+n,link:"https://example.org/"+n}]})!;
test("control 一小時界線及未來",()=>{
 const t="2025-01-01T00:00:00Z";assert.deepEqual([-1,3599999,3600000].map(n=>ago(t,Date.parse(t)+n)),["剛剛","59 分鐘前","1 小時前"]);
});
test("HN1 整批無效項目不能把上次日報存成空的",async t=>{
 save(row(1));t.mock.method(globalThis,"fetch",async()=>Response.json({items:[null,{}]}));
 await get().catch(()=>{});assert.equal(read()?.items.length,1);
});
test("HN2 較舊請求最後完成不能蓋新版",async t=>{
 let first=true;t.mock.method(globalThis,"fetch",async()=>{if(first){first=false;await get();return Response.json(row(1))}return Response.json(row(2))});
 await get();assert.equal(read()?.updatedAt,row(2).updatedAt);
});
