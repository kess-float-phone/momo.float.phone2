import test from "node:test";
import assert from "node:assert/strict";
import {kind,newChar,setModel} from "../memory/helpers/memory-kit";
import {pushChatMessage} from "../../lib/chat-storage";
import {loadBindingConfig, saveBindingConfig, saveUserIdentities} from "../../lib/settings-storage";
import {loadMemoryEntriesByType} from "../../lib/memory-storage";
import {runSummarizationPipeline} from "../../lib/memory-summarizer";
import {parseDateRanges,buildRecallQuery} from "../../lib/memory-recall-query";
import {isDateKey} from "../../lib/memory-date-edit";
async function verify(answer:string){
 saveUserIdentities([{id:"u1",name:"小滿",gender:"女",bio:""} as never]);
 const b=loadBindingConfig();saveBindingConfig({...b,globalDefaults:{...b.globalDefaults,userIdentityId:"u1"}});
 const {id,sid}=newChar();const ask="週五下班我去接你";
 ["早安","早",ask,answer].forEach((content,i)=>pushChatMessage({sessionId:sid,role:i%2?"user":"assistant",content,createdAt:new Date(Date.now()-(90-i)*60000).toISOString()} as never));
 const item={importance:3,content:"小滿答應週五下班讓我去接",about_user:true,proof:[["T3",ask],["T4",answer]],without_user:""};
 setModel(p=>kind(p)==="sum"?JSON.stringify([item]):"[]");
 const result=await runSummarizationPipeline(id,"阿澈");assert.equal(result.success,true,JSON.stringify(result));
 return (await loadMemoryEntriesByType(id,"long_term")).map(x=>x.content);
}
import * as pr from "../../lib/memory-proof";
import * as rv from "../../lib/memory-revise";
import {findDuplicate} from "../../lib/memory-scoring";
import {detailsClash} from "../../lib/memory-same-thing";
test("對照 前輪 M01 好累、好、不要",async()=>{
 assert.deepEqual(await verify("好累"),[]);assert.equal((await verify("好")).length,1);assert.deepEqual(await verify("不要"),[]);
});
test("ME51 可以嗎是詢問，不能存成同意接送",async()=>assert.deepEqual(await verify("可以嗎？"),[]));
test("ME52 可以不要是拒絕，不能存成同意接送",async()=>assert.deepEqual(await verify("可以不要"),[]));
test("ME53 嗯不要不能存成同意接送",async()=>assert.deepEqual(await verify("嗯不要"),[]));
test("ME54 好吧算了不能存成同意接送",async()=>assert.deepEqual(await verify("好吧算了"),[]));
test("ME55 是不是不能存成同意接送",async()=>assert.deepEqual(await verify("是不是？"),[]));
test("ME56 OK 以外的 OK嗎不能當作已同意",async()=>assert.deepEqual(await verify("OK嗎？"),[]));
test("對照 沒問題是答應，不能因為第一字沒而漏掉",async()=>assert.equal((await verify("沒問題")).length,1));
const event=(text:string,i:number)=>({id:"e"+i,sourceApp:"chat",sourceDetail:"direct",content:"小滿："+text,byUser:true});
function check(content:string,words:string[],all=true){
 return pr.checkProof([{content,aboutUser:true,importance:1,tags:[],proof:words.slice(0,all?words.length:1).map((quote,i)=>({code:"T"+(i+1),quote}))}],words.map(event) as any,{user:"小滿",she:"她"})[0];
}
test("ME58 引文連同改口都附了，不能因此把改口前的約定算對",()=>{
 const c="小滿和我約好去新竹車站見面",words=["我和你約好去新竹車站見面","改去台北車站見面"];
 assert.equal(check(c,words,false).ok,false);assert.equal(check(c,words).ok,false);
});
test("ME59 只有買一件的出處不能記成十件",()=>{
 assert.equal(check("小滿買了十件藍色洋裝",["我買了一件藍色洋裝"]).ok,false);
});
test("ME60 她說的是週五，不能證實週六",()=>{
 assert.equal(check("小滿答應週六去花蓮看海",["我答應週五去花蓮看海"]).ok,false);
});
test("ME61 同批有故事，不應放過與故事無關的夢想偏好",()=>{
 const a=pr.checkProof([{content:"小滿喜歡夢幻粉色",aboutUser:true,importance:1,tags:[]}],
 [{sourceApp:"story",content:"故事情節，不是真的發生，今天看到樹",id:"s"}] as any,{user:"小滿"});
 assert.equal(a[0].ok,false);
});
test("ME62 不能只因為一個夢字就略過故事前綴",()=>{
 assert.match(pr.asStory("夢婷和我結婚了"),/不是真的發生/);
});
const row=(id:string,text:string)=>({id,reason:"沒有證據",at:"2026-12-28",entry:{content:text}} as any);
test("ME63 待核對的同批兩份文字重複要只留一份",()=>{
 const {id}=newChar();pr.addUnproven(id,[row("1","小滿喜歡烏龍茶"),row("2","小滿喜歡烏龍茶")]);assert.equal(pr.loadUnproven(id).length,1);
});
test("ME64 待核對不能用去標點的字合掉兩次不同日期",()=>{
 const {id}=newChar();pr.addUnproven(id,[row("1","1/23 考試")]);pr.addUnproven(id,[row("2","12/3 考試")]);assert.equal(pr.loadUnproven(id).length,2);
});
test("ME65 核心記憶逐字寫著只有收回訊息提過的五字私事",()=>{
 assert.doesNotMatch(rv.scrubRetracted("我住青草街。",["我住青草街"],[]).text,/青草街/);
});
test("ME66 超過二十項來源時不能宣稱只來自最後二十項",()=>{
 const a=rv.withSources({id:"a",metadata:{sourceMessageIds:["早"]}} as any,Array.from({length:20},(_,i)=>"m"+i));
 assert.equal(rv.onlyFrom(a,new Set(Array.from({length:20},(_,i)=>"m"+i))),false);
});
test("ME67 改動前後都還有其他來源，收回短答後仍判完成並重現承諾",()=>{
 const a:any={id:"a",type:"long_term",content:"小滿答應一起看海",metadata:{sourceMessageIds:["q","yes"]}};
 const c:any={id:"yes",before:"好",after:null};const p=rv.planRevisions([c],[a]);const result=rv.resolveRevisions(p,new Map());
 assert.ok(result.edits.length>0||result.retry.length>0||!result.done.length);
});
test("ME68 上午和晚上的同分鐘不能去重",()=>{
 assert.equal(findDuplicate({content:"我在 08:30 出門",embedding:[1,0]},[{content:"我在 20:30 出門",embedding:[1,0]}]),-1);
});
test("ME69 正負金額不同不能去重",()=>{
 assert.equal(findDuplicate({content:"帳戶餘額 -300 元"},[{content:"帳戶餘額 300 元"}]),-1);
});
test("ME70 精確比對明天與昨天不是同一天",()=>{
 assert.equal(detailsClash("明天我去商店","昨天我去商店",{strict:true}),true);
});
test("對照 收回單一來源、手動、待核對保留 30 條",()=>{
 const a:any={id:"a",type:"long_term",content:"好",metadata:{sourceMessageIds:["x"]}};
 const b:any={...a,id:"b",metadata:{...a.metadata,origin:"user_manual"}};
 const c:any={id:"x",before:"好",after:null};assert.deepEqual(rv.withoutRetracted([a,b],[c],true),[b]);
 assert.equal(rv.resolveRevisions(rv.planRevisions([c],[a,b]),new Map()).edits[0].content,null);
 const {id}=newChar();pr.addUnproven(id,Array.from({length:31},(_,i)=>row("m"+i,"記憶"+i)));assert.equal(pr.loadUnproven(id).length,30);
});
test("ME57 嗯不行不能存成同意接送",async()=>assert.deepEqual(await verify("嗯不行"),[]));
