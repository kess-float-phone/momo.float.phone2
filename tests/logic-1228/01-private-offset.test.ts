import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {parseChatText} from "../../lib/chat-text-import";
import {chatDb} from "../../lib/chat-db";
import {deleteChatSession,loadChatMessages} from "../../lib/chat-storage";
import {parseAndSaveResponse} from "../../lib/follow-up-service";
const first=async (stamp:string)=>(await parseChatText(stamp+" 阿晴：晚安")).lines[0];
test("PX01 2/29 跨午夜的毫秒不得丟掉",async()=>{
 const stamp="2024-02-29T23:59:59.999-01:00";
 assert.equal((await first(stamp)).time,Date.parse(stamp));
});
test("PX02 無效時區偏移不可變成跨年日期",async()=>{
 assert.equal((await first("2025-01-01T00:00:00+00:90")).time,null);
});
test("對照 合法跨年及 2 月 30 日",async()=>{
 assert.equal((await first("2025-01-01T00:00:00+08:00")).time,Date.parse("2024-12-31T16:00:00Z"));
 assert.equal((await first("2024-02-30T00:00:00Z")).time,null);
});
test("對照 P70 使用會話刪除入口",async()=>{
 const {sid}=newChar();
 const table=chatDb.messages as any, prev=table.where;
 table.where=()=>({equals:()=>({delete:async()=>0})});
 try{deleteChatSession(sid)}finally{table.where=prev}
 await parseAndSaveResponse("回來了",sid,0,1,[],{silent:true});
 assert.equal(loadChatMessages(sid).length,0);
});
