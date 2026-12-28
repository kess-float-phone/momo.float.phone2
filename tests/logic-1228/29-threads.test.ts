import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/threads-client.test";
import {clearThreadsAuth as disconnect,connectThreads as connect,fetchThreadsPosts as get,loadCachedThreadsPosts as cache,loadThreadsAuth as auth} from "../../lib/threads-client";
async function useFake(run:()=>Promise<void>,delayA=false){
 const original=globalThis.fetch;
 globalThis.fetch=async(_,init)=>{
  const {action,token}=JSON.parse(String(init?.body));
  if(action==="posts"&&token==="A"&&delayA){disconnect();await connect("B");await get()}
  return Response.json(action==="profile"?{profile:{username:token}}:action==="posts"?{posts:[{id:token,text:"貼文"+token}]}:{accessToken:null});
 };
 try{await run()}finally{disconnect();globalThis.fetch=original}
}
test("TH1 接上另一帳號後不可沿用前一個人的快取",()=>useFake(async()=>{
 await connect("A");await get();disconnect();await connect("B");assert.equal(auth()?.username,"B");
 assert.ok(!cache().some(p=>p.id==="A"));
}));
test("TH2 A 的晚回應不能覆蓋 B 已更新的清單",()=>useFake(async()=>{
 await connect("A");await get();assert.equal(auth()?.username,"B");assert.deepEqual(cache().map(p=>p.id),["B"]);
},true));
