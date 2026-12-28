import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/env";
import {createMascotSession as create,hydrateMascotChat as hydrate,renameMascotSession as rename,getMascotChatSnapshot as read,getMascotLastPreview as preview,deleteMascotSession as del,appendMascotMessage as add,switchMascotSession as change} from "../../lib/mascot-chat-store";
test("control 空白、重刪、切換不存在的對話",async()=>{
 await hydrate();const id=create()!;assert.ok(id);assert.ok(!await add({text:" \n "}));
 assert.ok(!rename(id," "));assert.ok(del(id));assert.ok(!del(id));assert.ok(!change(id));
});
test("MA1 首則訊息不可蓋過手動命名",async()=>{
 const id=create()!;assert.ok(rename(id,"保留這個標題"));await add({text:"早安"});
 assert.equal(read().sessions.find(x=>x.id===id)!.title,"保留這個標題");
});
test("MA2 純圖片訊息不能沿用上一句預覽",async()=>{
 create();await add({text:"舊文字"});await add({text:"",images:["local:test"]});assert.match(preview(),/圖片/);
});
test("MA3 送出後同步切換不能把內容寫進新對話",async()=>{
 const id=create()!;create();const pending=add({text:"本頁文字"});change(id);await pending;
 assert.ok(!read().messages.some(x=>x.text==="本頁文字"));
});
