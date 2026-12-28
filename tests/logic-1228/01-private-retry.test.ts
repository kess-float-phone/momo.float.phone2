import "../memory/helpers/env";
import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import {chatDb,initChatDb} from "../../lib/chat-db";
import {DurableTable,RESCUE_PREFIX,waitForWrites} from "../../lib/durable-table";
import {loadChatMessages, saveChatSessions, type ChatSession, type ChatMessage} from "../../lib/chat-storage";
import {importChatRecordFile} from "../../lib/chat-record-transfer";

// 只代替 Dexie 的表操作。匯入、去重、分塊、補寫與錯誤回報使用原始實作。
const stamp="2024-02-29T12:00:00.000Z";
const quota=()=>new DOMException("quota full","QuotaExceededError");
const room=(id:string):ChatSession=>({id,contactId:"char-"+id,updatedAt:stamp,isPinned:false,unreadCount:0});
const msg=(id:string,sessionId:string):ChatMessage=>({id,sessionId,content:"測試",role:"user",status:"sent",createdAt:stamp});
function records(sid:string,messages:ChatMessage[]) {
  return new File([JSON.stringify({type:"float-chat-records",version:1,session:{id:sid},messages,media:{}})],"mock.json");
}
test("P21 第一次遷移只寫成功訊息，第二次啟動不可忽略仍在舊儲存的會話",async t=>{
  const old={messages:[msg("id","s")],sessions:[room("s")],contacts:[{id:"c",characterId:"char-s",addedAt:stamp}]};
  let fail=true;
  localStorage.clear();
  for(const key of ["messages","sessions","contacts"] as const) {
    const store:any[]=[];
    localStorage.setItem("ai_phone_chat_"+key+"_v1",JSON.stringify(old[key]));
    const table=chatDb[key] as any;
    t.mock.method(table,"count",async()=>store.length);
    t.mock.method(table,"toArray",async()=>[...store]);
    t.mock.method(table,"bulkPut",async(rows:any[])=>{
      if(fail&&key==="sessions") throw quota();
      store.push(...rows);
    });
  }
  const initial=await initChatDb();
  assert.equal(initial.sessions[0]?.id,"s");
  fail=false;
  const second=await initChatDb();
  assert.deepEqual([second.messages.length,second.sessions.length,second.contacts.length],[1,1,1]);
});
function disk(t:TestContext,failFirst:boolean) {
  const stored=new Map<string,ChatMessage>();
  const save=async(m:ChatMessage)=>{stored.set(m.id,m)};
  t.mock.method(chatDb.messages,"put",save);
  t.mock.method(chatDb.messages,"bulkPut",async (ms:ChatMessage[])=>{
    if(failFirst){failFirst=false;throw quota()}
    for(const m of ms) await save(m);
  });
  return stored;
}
async function retry(t:TestContext,n:number){
  localStorage.clear();
  const stored=disk(t,true);
  const s=room("retry-"+n);
  const file=records(s.id,Array.from({length:n},(_,i)=>msg(s.id+"-"+i,s.id)));
  await assert.rejects(importChatRecordFile(file,s),/寫入本機資料庫失敗/);
  const outcome=await importChatRecordFile(file,s);
  const remaining=await waitForWrites();
  assert.equal(remaining,0);
  assert.equal(outcome.inserted+outcome.skipped,n);
  return {disk:stored.size,cache:loadChatMessages(s.id).length};
}
test("對照 一整塊 2000 筆，失敗後重試能補齊",async t=>{
  assert.deepEqual(await retry(t,2000),{disk:2000,cache:2000});
});
test("P22 第一塊失敗後重試 2001 筆，最後一筆仍須寫入",async t=>{
  assert.deepEqual(await retry(t,2001),{disk:2001,cache:2001});
});

async function otherTab(n:number) {
  const db={name:"AiPhoneChatDB"};
  let failing=true;
  const table={name:"messages",put:async()=>{if(failing)throw quota()},bulkPut:async()=>{}};
  const local=()=>new DurableTable<ChatMessage>(db as never,table as never,m=>m.id);
  const first=local(),second=local(),m=msg("not-in-batch-"+n,"A");
  const key=RESCUE_PREFIX+db.name+":"+table.name+":"+m.id;
  await assert.rejects(first.put(m),/quota/);
  const rescue=localStorage.getItem(key);
  assert.ok(rescue?.includes(m.id));
  await second.putMany(Array.from({length:n},(_,i)=>msg("other-"+i,"B")));
  const after=localStorage.getItem(key);
  failing=false;await waitForWrites();
  return after===rescue;
}
test("對照 第二個寫入者成功存 200 筆，不動另一筆救援資料",async()=>assert.equal(await otherTab(200),true));
test("P23 第二個寫入者成功存 201 筆，也不能刪掉別人的救援資料",async()=>assert.equal(await otherTab(201),true));

test("P24 跨房匯入時 ID 可以重寫，剛好等於 ID 的原文不能改",async t=>{
  const store=disk(t,false),s=room("copy");
  await importChatRecordFile(records("origin",[{...msg("same","origin"),content:"same"}]),s);
  const [saved]=[...store.values()];
  assert.equal(saved.sessionId,s.id);
  assert.equal(saved.content,"same");
});
test("P25 補到另一間私聊時，來源會話不同的同編號訊息不能被吃掉",async t=>{
  const store=disk(t,false),s=room("two");
  for(const id of ["x","y"]) await importChatRecordFile(records(id,[{...msg("0001",id),content:id}]),s);
  assert.deepEqual([...store.values()].map(m=>m.content),["x","y"]);
});
test("P26 起動前讀取比寫入慢，已存成功的新會話不應從快取消失",async t=>{
  localStorage.setItem("ai_phone_idb_migrated_v1","1");
  let release!:(s:ChatSession[])=>void,started!:()=>void;
  const read=new Promise<ChatSession[]>(ok=>release=ok);
  const waiting=new Promise<void>(ok=>started=ok);
  t.mock.method(chatDb.sessions,"toArray",()=>{started();return read});
  t.mock.method(chatDb.contacts,"toArray",async()=>[]);
  t.mock.method(chatDb.messages,"toArray",async()=>[]);
  const saved:string[]=[];
  t.mock.method(chatDb.sessions,"put",async(s:ChatSession)=>{saved.push(s.id)});
  const {hydrateChatStorage,loadChatSessions}=await import("../../lib/chat-storage");
  const ready=hydrateChatStorage();
  await waiting;
  saveChatSessions([room("fresh")]);
  await waitForWrites();
  assert.deepEqual(saved,["fresh"]);
  release([room("old")]);
  await ready;
  assert.deepEqual(loadChatSessions().map(s=>s.id).sort(),["fresh","old"]);
});
