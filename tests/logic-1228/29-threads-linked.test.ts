import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as t from "../../lib/threads-client";
import {kvGet,kvSet,kvRemove} from "../../lib/kv-db";
const A="float_threads_auth_v1",P="float_threads_posts_v1",O="float_threads_posts_owner_v1",R="float_threads_replies_v1";
const write=(key:string,obj:any)=>kvSet(key,JSON.stringify(obj));
const auth=(token="A",savedAt=Date.now(),extra:any={})=>write(A,{token,username:token,savedAt,...extra});
const single=(text="舊文章",id="p")=>({id,text,timestamp:new Date().toISOString()});
const saved=(name="A")=>{auth(name);kvSet(O,name);write(P,[single()])};
const reply=(text="答案",extra:any={}):t.ThreadsReply=>({id:"r",text,postId:"p",createdAt:Date.now(),characterId:"c",characterName:"晴",...extra});
const proxy=(fn:(x:any)=>any)=>globalThis.fetch=async(_,init)=>{const result=await fn(JSON.parse(String(init?.body)));return result instanceof Response?result:Response.json(result)};
const wait=()=>{let finish!:(value?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {pending,finish}};
const week=7*86400000;
const get=t.fetchThreadsPosts,cache=t.loadCachedThreadsPosts,load=t.loadThreadsAuth,connect=t.connectThreads,unlink=t.clearThreadsAuth;
test.beforeEach(()=>{for(const key of [A,P,O,R])kvRemove(key);proxy(({action,token})=>action==="profile"?{profile:{username:token}}:action==="posts"?{posts:[single(token,token)]}:{accessToken:null})});

import {POST} from "../../app/api/threads/route";
import {loadCrossAppItems} from "../../lib/cross-app-timeline";
import {collectPeekSummaries} from "../../lib/peek-phone";
const cross=(nowMs=Date.now(),afterTimestamp?:string)=>loadCrossAppItems("c",{enabled:{threads:true},userName:"小滿",nowMs,afterTimestamp});
const peek=()=>collectPeekSummaries(["threads"]).threads;
const post=(action:string,token="mock",limit?:any)=>POST(new Request("http://local.test/api/threads",{method:"POST",body:JSON.stringify({action,token,limit})}));
function local(up:(url:URL)=>any){
 globalThis.fetch=async(url,init)=>{
 if(String(url)==="/api/threads")return POST(new Request("http://local.test/api/threads",init));
 const r=await up(new URL(String(url)));return r instanceof Response?r:Response.json(r)
 };
}

const seen=()=>JSON.stringify({lookup:peek(),timeline:cross()});
test("對照 同一帳號解除即隱藏，重新連結後復原",async()=>{saved();assert.match(seen(),/舊文章/);unlink();assert.equal(cache().length,1);assert.doesNotMatch(seen(),/舊文章/);await connect("A");assert.match(seen(),/舊文章/);unlink();await connect("B");assert.doesNotMatch(seen(),/舊文章/)});
test("TZ01 解除後角色透過自己的回覆讀到舊貼文原文",()=>{
 saved();t.addThreadsReply(reply("你寫的「舊文章」我懂"));unlink();assert.deepEqual(t.loadLinkedThreadsPosts(),[]);assert.doesNotMatch(seen(),/舊文章/);
});
test("TZ02 舊紀錄無主，連別人後變成他的近況",async()=>{
 write(P,[single("上一個人的住址")]);assert.deepEqual(t.loadLinkedThreadsPosts(),[]);await connect("B");assert.doesNotMatch(seen(),/上一個人的住址/)
});
test("TZ03 官方同名新編號取得舊文",async()=>{
 let user="111";
 local(url=>url.pathname.endsWith("/threads")?{data:[single("原本帳號私人日程")]}:{id:user,username:"same"});
 await connect("first");await get();assert.match(seen(),/原本帳號私人日程/);unlink();assert.doesNotMatch(seen(),/原本帳號私人日程/);
 user="222";await connect("another");assert.doesNotMatch(seen(),/原本帳號私人日程/);
});
test("TZ04 新連結缺 username，未取得新貼文前查手機仍讀舊的",async()=>{saved();unlink();local(()=>({id:"other"}));await connect("B").catch(()=>{});assert.doesNotMatch(String(peek()),/舊文章/)});
test("TZ05 全形空白權杖仍開放貼文",()=>{saved();auth(" 　\n",Date.now(),{username:"A"});assert.deepEqual(t.loadLinkedThreadsPosts(),[])});
test("TZ06 續期回應只有空白仍能取得貼文",async()=>{
 saved();proxy(()=>({accessToken:"  ",expiresIn:1}));await t.refreshThreadsTokenIfDue(load()!,true);assert.ok(load()?.token==="A"||!t.loadLinkedThreadsPosts().length);
});
test("對照 日期、內容、0/1/25/26 筆及空白，切斷後兩個讀取端皆空",()=>{
 for(const count of [0,1,25,26]){
  auth();kvSet(O,"A");write(P,Array.from({length:count},(_,i)=>single(" 🌱 "+i,"p"+i)));assert.equal(t.loadLinkedThreadsPosts().length,count);assert.ok(cross().length<=25);unlink();assert.deepEqual(cross(),[]);assert.equal(peek(),undefined);
 }
});
