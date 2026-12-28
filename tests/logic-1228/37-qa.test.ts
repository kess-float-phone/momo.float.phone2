import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/qa-stream-filter.test";
import {localFn} from "./extract";
import {createQaSession as create,renameQaSession as rename,getQaChatSnapshot as state,deleteQaSession as del,validateQaTextAttachments as check} from "../../lib/qa-chat-store";
test("control 附件 0/6/7、重複、20萬字上限、空白改名及刪除",()=>{
 const files=Array.from({length:7},(_,i)=>({name:String(i),content:""}));
 assert.equal(check([]),null);assert.equal(check(files.slice(1)),null);assert.ok(check(files));assert.ok(check([files[0],files[0]]));
 assert.equal(check([{name:"a",content:"a".repeat(199999)}]),null);assert.ok(check([{name:"a",content:"a".repeat(200000)}]));
 const id=create();rename(id,"  ");assert.equal(state().sessions.find(s=>s.id===id)?.title,"新對話");del(id);assert.notEqual(state().activeSessionId,id);
});
test("QA1 自動標題應保留完整表情",()=>assert.ok(localFn("lib/qa-chat-store.ts","autoTitle")("a".repeat(17)+"🙂").isWellFormed()));
test("QA2 手改名稱長度上限也不能切斷表情",()=>{
 const id=create();rename(id,"a".repeat(79)+"🙂");assert.ok(state().sessions.find(s=>s.id===id)!.title.isWellFormed());
});
