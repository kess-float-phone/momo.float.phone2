import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {localFn} from "./extract";
import * as storage from "../../lib/chat-storage";
import * as money from "../../lib/chat-money";
import {groupExtrasOf} from "../../lib/group-extras";
import * as t from "../../lib/group-topic-boxes";
import {parseGroupChatResponse} from "../../lib/group-chat-engine";

const at="2024-02-29T23:59:59.999+08:00";
const lines=(n:number)=>Array.from({length:n},(_,i)=>({id:"m"+i,at,text:"句子"+i}));
function batches(n:number){
 const list=lines(n);let state:t.GroupTopicState={boxes:[]};const ids:string[]=[];
 for(let i=0;i<5;i++){
 const plan=t.planTopicBatch(list,state,true);if(!plan)break;
 state=plan.apply(state);ids.push(...plan.batch.map(l=>l.id));
 }
 return ids;
}
test("對照 40 則保留區外 150 則同刻",()=>{
 for(const n of [190]){
 const ids=batches(n);assert.equal(ids.length,n-40);assert.equal(new Set(ids).size,n-40);
 }
});
test("GX01 同時戳不能拿走保留區",()=>{
 const ids=batches(200);assert.equal(new Set(ids).size,160);
});
test("GX06 保留區只有一筆碰到相同時間",()=>{
 const list=lines(191);for(let i=152;i<191;i++)list[i].at="2024-03-01T00:00:00+08:00";
 const s={boxes:[]};const first=t.planTopicBatch(list,s,true)!;
 const second=t.planTopicBatch(list,first.apply(s),true)!;
 assert.deepEqual(second.batch.map(x=>x.id),["m0"]);
});
test("GX02 實際手動整理不能多送同一批",async()=>{
 const group="tied-200",sent:string[]=[];
 for(let i=0;i<4;i++)await t.runGroupTopicBatch(group,"小組",lines(200),async prompt=>{
 sent.push(prompt);return {content:'[{"summary":"早安"}]'};
 },{manual:true});
 assert.equal(sent.filter(x=>x.includes("句子0\n")).length,1);
});
test("GX03 第一列是全形離群角色不能轉給第一人",()=>{
 newChar({name:"陳星"});
 assert.deepEqual(parseGroupChatResponse("【陳星】：不同意",new Map([["甲","a"]]),"我"),[]);
});
test("GX04 已有角色名帶數字也要辨識全形換人",()=>{
 newChar({name:"陳星2"});
 assert.deepEqual(parseGroupChatResponse("[甲]: 早\n【陳星2】：不同意",new Map([["甲","a"]]),"我").map(m=>m.responseText),["早"]);
});
test("對照 僅換成半形標頭能丟棄非本群成員",()=>{
 assert.deepEqual(parseGroupChatResponse("[陳星]: 不同意",new Map([["甲","a"]]),"我"),[]);
});
function create(){
 const ids=["a","b","c"];let result:any[]=[];
 const run=localFn("components/chat/group-create-modal.tsx","create",{createdRef:{current:false},loadCharacters:()=>ids.slice(1).map(id=>({id})),selectedIds:new Set(ids),friendIds:new Set(ids),groupName:" ",defaultName:"甲、乙、丙、我",isSpectator:false,onCreate:(name:string,list:string[])=>result.push([name,list])});
 run();run();return result;
}
test("GX05 預設群名不該帶已被刪掉的人",()=>{
 assert.deepEqual(create(),[["乙、丙、我",["b","c"]]]);
});
test("對照 成員只剩兩位仍能建立一次",()=>assert.deepEqual(create().map(x=>x[1]),[["b","c"]]));
function packet(claimerId:string,who:string){
 const session={id:newChar().sid,isGroup:true,participantIds:["a","b"]},log:any[]=[];
 const item=storage.pushChatMessage({sessionId:session.id,content:"",role:"user",mediaType:"red_packet",mediaData:{status:"pending",amount:20}});
 const path="components/chat/chat-room.tsx";
 const ctx:any={...money,messages:[item],session,groupExtrasOf,userIdentity:{name:"我"},loadChatMessages:()=>[item],groupCharacters:[{id:"a",name:"甲"},{id:"b",name:"乙"}],claimRedPacket:(_:any,c:string)=>{log.push(c)},setMessages(){}};
 for(const fn of ["getMsgSender","moneySenderOf","moneyEligibleCount","handleGroupMoneyAction"])ctx[fn]=localFn(path,fn,ctx);
 ctx.handleGroupMoneyAction("red_packet",true,who,claimerId,"我");return log;
}
test("對照 新版群內外紅包參數以編號和姓名傳入",()=>{
 assert.deepEqual(packet("a","甲"),["甲"]);assert.deepEqual(packet("c","丙"),[]);
});
