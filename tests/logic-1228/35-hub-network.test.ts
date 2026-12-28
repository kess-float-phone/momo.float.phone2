import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../../lib/settings-storage";
import * as k from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import * as hub from "../../lib/resource-hub-client";
const src={owner:"qa",repo:"demo",branch:"main"};
import * as u from "../../lib/resource-hub-upload";
import * as f from "../../lib/resource-hub-flowers";
import * as r from "../../lib/resource-hub-review";
import * as c from "../../lib/community-contrib";
import * as ty from "../../lib/resource-hub-types";
const reply=(x:any,code=200)=>new Response(typeof x==="string"?x:JSON.stringify(x),{status:code});
const stub=(x:any,code=200)=>globalThis.fetch=async()=>reply(x,code);
const path="測試/作品",ep="https://test.invalid",records="ai_phone_resource_hub_my_uploads_v1";
const rec=(path:string)=>({path,name:"舊",ownerKey:"fixture",uploadedAt:"2024-02-29T00:00:00Z"});
test.before(async()=>{stub({});await k.hydrateKvDb();u.saveUploadConfig({githubToken:"test-only",endpoint:ep})});
test.beforeEach(()=>{stub({});k.kvSet(records,"[]");k.kvSet("ai_phone_resource_hub_flowers_sent_v1","{}")});
for(const [id,when] of [["RH41","2025-12-31"],["RH42","2024-02-29"],["RH43","2025-06-01"]])test(id+" 臺北跨日 "+when,async()=>{
 const D=Date;let now=D.parse(when+"T23:59:59+08:00");
 try{globalThis.Date=class extends D{constructor(){super(now)}} as any;stub({ok:true});assert.ok(await f.sendFlower(ep,path));now+=2000;
 assert.equal(f.hasSentFlowerToday(path),false)}finally{globalThis.Date=D}
});
test("RH44 並行送出",async()=>{
 let n=0;globalThis.fetch=async()=>{n++;return reply({ok:true})};await Promise.all([f.sendFlower(ep,path),f.sendFlower(ep,path)]);assert.equal(n,1);
});
test("RH45 空回執不應記成功",async()=>{await f.sendFlower(ep,path);assert.equal(f.hasSentFlowerToday(path),false)});
test("RH46 不同服務同名資源",async()=>{stub({ok:true});await f.sendFlower(ep,path);assert.ok(await f.sendFlower("https://second.invalid",path))});
test("RH47 花數分來源",async()=>{stub({[path]:9});await f.fetchFlowerCounts(src);stub({[path]:1});assert.equal((await f.fetchFlowerCounts({...src,repo:"new"}))[path],1)});
test("RH48 花數小數",async()=>{stub({decimal:1.5});assert.ok(Number.isInteger((await f.fetchFlowerCounts(src)).decimal))});
test("對照 斷線不計成功，同日第二次不再送",async()=>{
 globalThis.fetch=async()=>{throw Error("offline")};assert.equal(await f.sendFlower(ep,path),false);assert.equal(f.hasSentFlowerToday(path),false);
 stub({ok:true});assert.equal(await f.sendFlower(ep,path),true);assert.equal(await f.sendFlower(ep,path),false);
});
test("RH49 同批重複記錄",()=>{u.mergeMyUploads([rec(path),rec(path)]);assert.equal(u.loadMyUploads().length,1)});
test("對照 0、1、200 筆及既有重複",()=>{
 assert.equal(u.loadMyUploads().length,0);u.mergeMyUploads([rec("0")]);assert.equal(u.loadMyUploads().length,1);
 u.mergeMyUploads(Array.from({length:200},(_,i)=>rec(String(i))));assert.equal(u.loadMyUploads().length,200);
});
test("RH50 201 筆時遺漏最後一筆",()=>{
 u.mergeMyUploads(Array.from({length:201},(_,i)=>rec(String(i))));assert.ok(u.loadMyUploads().some(x=>x.path==="200"))
});
for(const [id,act] of [["RH51","上傳"],["RH52","編輯"],["RH53","下架"]])test(id+" "+act+" 非 JSON 成功頁",async()=>{
 stub("<html>retry</html>");const row=rec(path);if(act!=="上傳")u.mergeMyUploads([row]);
 if(act==="上傳")await u.uploadViaService(ep,{folder:"測試",name:"新",files:[]} as any).catch(()=>{});
 if(act==="編輯")await u.editViaService(ep,row,{title:"新"} as any).catch(()=>{});
 if(act==="下架")await u.ownerDeleteViaService(ep,row).catch(()=>{});
 assert.deepEqual(u.loadMyUploads().map(x=>x.name),act==="上傳"?[]:["舊"]);
});
test("對照 明確下架失敗保留",async()=>{const row=rec(path);u.mergeMyUploads([row]);stub({ok:false},503);await assert.rejects(u.ownerDeleteViaService(ep,row));assert.equal(u.loadMyUploads().length,1)});
test("RH54 60 字邊界",()=>assert.ok(u.safeSegment("a".repeat(59)+"😀").isWellFormed()));
test("RH55 非圖片檔名",()=>assert.equal(ty.stripAssetImageMark("q.asset.json"),"q.asset.json"));
test("對照 換行、0、逗號、全形、負小數和圖片標記",()=>{
 assert.equal(u.safeSegment("  0\n-1.5 １,０００ "), "0-1.5 １,０００");assert.equal(ty.stripAssetImageMark(ty.markAssetImageName("花.png")),"花.png");
});
const file=(i:number,status="added")=>({filename:i+".txt",status,contents_url:"https://example.invalid/blob/"+i});
const files=(items:any[],content="",more:any[]=[])=>globalThis.fetch=async url=>String(url).includes("/files")?reply(/[?&]page=2/.test(String(url))?more:items):reply({size:Buffer.byteLength(content),encoding:"base64",content:Buffer.from(content).toString("base64")});
test("RH56 刪除的檔案",async()=>{files([file(1,"removed")]);assert.equal((await r.fetchShareSubmissionFiles(1)).length,1)});
test("RH57 預覽分頁",async()=>{files(Array.from({length:100},(_,i)=>file(i)),"ok",[file(100)]);assert.equal((await r.fetchShareSubmissionFiles(1)).length,101)});
test("RH58 空檔案",async()=>{files([file(1)]);assert.doesNotMatch((await r.fetchShareSubmissionFiles(1))[0].note||"",/較大/)});
test("RH59 表情預覽",async()=>{files([file(1)],"a".repeat(1499)+"😀");assert.ok((await r.fetchShareSubmissionFiles(1))[0].textPreview?.isWellFormed())});
test("RH60 開關讀取格式錯誤",async()=>{
 let writes=0;globalThis.fetch=async(url,req)=>{if(req?.method==="PUT")writes++;return reply({sha:"test",content:btoa("{bad")})};await r.setAutoApprove(true).catch(()=>{});assert.equal(writes,0);
});
const claim=(path:string,nick:string,id:string)=>r.parseShareClaim({title:r.SHARE_CLAIM_TITLE_PREFIX,body:"資源路徑："+path+"\n新鑰匙指紋："+"a".repeat(64)+"\n申請人："+nick+"\n申請編號："+id+"\n證明倉庫：qa/demo"} as any);
test("RH61 空路徑",()=>assert.equal(claim("","小滿","1")?.entryPath,undefined));
test("RH62 空姓名",()=>assert.equal(claim(path,"","1")?.nickname,"匿名"));
test("RH63 空編號",()=>assert.equal(claim(path,"小滿","")?.claimId,undefined));
test("RH64 尾端斜線",()=>assert.equal(c.normalizeForkRepo(" https://github.com/qa/demo.git/ "),"qa/demo"));
const wall=(items:any[])=>c.parseContribWallJson(JSON.stringify({items}));
for(const [id,n] of [["RH65",-1],["RH66",1.5]])test(id+" 格式錯誤的編號",()=>assert.equal(wall([{number:n,title:"x"}])?.length,0));
test("RH67 異時區排序",()=>assert.equal(wall([{number:1,title:"x",mergedAt:"2025-01-01T00:01:00+08:00"},{number:2,title:"v",mergedAt:"2024-12-31T23:59:00Z"}])?.[0].number,2));
test("RH68 壞項目拖累有效項目",()=>assert.equal(wall([{number:1,title:"x"},null])?.length,1));
test("對照 0 號捨棄、同分順序、姓名回退",()=>{
 const items=wall([0,1,2].map(number=>({number,title:"x",contributor:" ",mergedAt:"2024-01-01T00:00:00Z"})));
 assert.deepEqual(items?.map(x=>x.number),[1,2]);assert.equal(items?.[0].contributor,"匿名");
});
const index=async(entries:any[],count:number)=>{
 stub({schema:"ai_phone_share_index",folders:[{name:"甲",count}],entries});return hub.fetchShareIndex(src);
}
const item={folder:"甲",name:"作品",path:"甲/作品"};
test("RH69 同路徑",async()=>assert.equal((await index([item,item],2)).entries.length,1));
test("RH70 負數筆數",async()=>assert.equal((await index([item],-1)).folders[0].count,1));
test("RH71 空白路徑",async()=>assert.equal((await index([{...item,path:"  "}],1)).entries.length,0));
test("對照 空索引與隱藏資料夾",async()=>assert.deepEqual((await index([{...item,folder:"scripts"}],0)).entries,[]));
