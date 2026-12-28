import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/cocreate-storage";
import * as t from "../../lib/cocreate-tools";
const make=(v="正文")=>{const s=db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession("A","書"));s.chapters[0].content=v;s.writerNotebook="筆記";s.relationshipDossier="關係";return s};
const body="章節/01/正文",book="筆記本",rel="人物關係";
const go=(s:any,name:string,path:string,args:any={},auto=true,disabled:string[]=[])=>t.executeCoCreateToolCalls(s,[{name,args:{path,...args}}],1,disabled,{autoAccept:auto});
const apply=(s:any,i=0)=>t.applyCoCreatePendingMutation(s,s.pendingMutations[i].id);
const cast=(more={})=>({id:"p",name:"甲",nameEn:"A",desc:"原始公開",role:"作者",label:"善良",major:"家",color:"#d4c5a0",secret:"戒指藏在小島",secretHidden:true,tags:[],...more});

import {kvGet,kvSet} from "../../lib/kv-db";
import {recordCoCreateProjectionEvent as add,loadCoCreateProjectionEntries as read,deleteCoCreateProjectionEntriesBySession as del,unlinkSessionFromMemories as unlink} from "../../lib/cocreate-memory";
const at="2028-02-29T12:30:00.000Z";
const put=(characterId:string,sessionId:string,chapterId:string,memory="舊",more={})=>add({characterId,sessionId,chapterId,memory,timestamp:at,title:"書",partnerName:"甲",userName:"乙",...more});
test("CW130 只討論也成為完稿",()=>{assert.doesNotMatch(put("130","書","章","僅討論風格，尚未動筆")!.content,/一起寫完/)});
test("對照 同章更新、空文字、刪除與隔離",()=>{
 put("a","1","2");put("a","1","2","新");assert.equal(read("a")[0].memory,"新");assert.equal(put("a","1","3","  "),null);
 assert.equal(del("a","1"),1);assert.equal(del("a","1"),0);
});
test("對照 CO1 40、41 同時刻新項能留下",()=>{for(let i=0;i<40;i++)put("b","1",String(i));assert.equal(read("b").length,40);put("b","1","40");assert.ok(read("b").some(x=>x.chapterId==="40"));assert.equal(read("b").length,40)});
test("對照 CO2 兩作品互不覆蓋",()=>{put("c","a_b","c");put("c","a","b_c");assert.equal(read("c").length,2)});
test("CW131 兩作品的事件 ID",()=>{put("d","a_b","c");put("d","a","b_c");assert.equal(new Set(read("d").map(x=>x.id)).size,2)});
test("CW132 章節與版次衝突",()=>{put("e","書","甲","第二版",{chapterVersion:2});put("e","書","甲_v2");assert.equal(read("e").length,2)});
test("CW133 長作品 ID",()=>{const id="a".repeat(160);put("f",id+"1","甲");put("f",id+"2","甲");del("f",id+"1");assert.equal(read("f").length,1)});
test("CW134 前後空格同一人物",()=>{put(" g ","書","章");assert.equal(read(" g ").length,1)});
test("CW135 週日過午夜後同一個時區邊界",()=>{put("h","1","甲","新",{timestamp:"2029-01-01T00:01:00+08:00"});assert.equal(read("h",{afterTimestamp:"2028-12-31T17:00:00Z"}).length,0)});
test("CW136 跨月排序",()=>{put("i","1","甲","新",{timestamp:"2028-02-29T17:00:00Z"});put("i","1","乙","舊",{timestamp:"2028-03-01T00:01:00+08:00"});assert.equal(read("i").at(-1)?.memory,"新")});
test("CW137 千二字尾截半",()=>{const m="字".repeat(1199)+"🍎結尾";const q=put("j","1","甲",m)!;assert.equal(q.memory.isWellFormed(),true)});
test("CW138 非共創來源撞同編號",()=>{const x:any={sourceApp:"chat",metadata:{sourceSessionIds:["1"]}};assert.equal(unlink([x],"1").length,0)});
test("對照 解除複合記憶仍有原文和其他作品",()=>{const m=unlink([{content:"原文",metadata:{sourceSessionIds:["1","2"]}} as any],"1");assert.equal(m[0].content,"原文");assert.deepEqual(m[0].metadata?.sourceSessionIds,["2"])});
const key="ai_phone_cocreate_library_v1",old="ai_phone_cocreate_session_v1";
const seed=(...sessions:any[])=>{kvSet(old,"");kvSet(key,JSON.stringify({activeSessionId:sessions[0]?.id,sessions,settings:db.createDefaultCoCreateSettings()}))};
const readAll=()=>db.loadCoCreateLibrary();
test("CW139 壞一則拖累整個作品庫",()=>{seed(make("完好"),{...make(),messages:[null]});readAll();assert.ok(kvGet(key)?.includes("完好"))});
test("CW140 已刪舊版復活",()=>{seed(make(),{...make(),messages:[null]});kvSet(old,JSON.stringify(make("已刪")));assert.ok(!JSON.stringify(readAll()).includes("已刪"))});
test("CW141 缺 messages 保存其他作品",()=>{seed({...make("完好"),messages:undefined},make("其他"));db.saveCoCreateSession(readAll().sessions[0]);assert.ok(kvGet(key)?.includes("完好"))});
test("CW142 已刪的目前章",()=>{seed({...make(),activeChapterId:"gone"});assert.ok(db.getActiveCoCreateChapter(readAll().sessions[0]))});
test("CW143 缺字數",()=>{const s=make("完好");delete (s.chapters[0] as any).words;seed(s);assert.equal(readAll().sessions[0].chapters[0].words,2)});
test("CW144 壞待確認動作",()=>{seed({...make(),pendingMutations:[{id:"id",toolName:"編輯",summary:"修改",operation:null}]});const s=readAll().sessions[0];assert.doesNotThrow(()=>{if(s.pendingMutations.length)apply(s)})});
test("CW145 讀兩份，刪除後晚回覆",()=>{const s=make();seed(s);const a=readAll().sessions[0];db.deleteCoCreateSession(s.id);db.saveCoCreateSession({...a,rollingSummary:"慢總結"});assert.equal(readAll().sessions.length,0)});
test("CW146 背景回覆搶目前作品",()=>{const s=make(),b=make();seed(s,b);db.setActiveCoCreateSession(b.id);db.saveCoCreateSession({...s,rollingSummary:"慢總結"});assert.equal(readAll().activeSessionId,b.id)});
test("CW147 同作品晚寫覆蓋較新筆記",()=>{seed(make());const a=readAll().sessions[0],b=readAll().sessions[0];db.saveCoCreateSession({...a,writerNotebook:"新筆記"});db.saveCoCreateSession({...b,rollingSummary:"慢總結"});assert.equal(readAll().sessions[0].writerNotebook,"新筆記")});
test("CW148 載入未設定搭檔的別本作品",()=>{seed({...make(),partnerCharacterId:""});db.createCoCreateSession("新作","B");assert.equal(readAll().sessions[1].partnerCharacterId,"")});
test("對照 設定邊界、共用、重開、正在看那筆刪除",()=>{
 const a=make("甲"),b=make("乙");seed(a,b);
 for(const [q,n,f,i] of [[0,5,0,5],[-1,0,0,5],[5.6,7.5,6,8],[10,100,10,100],[11,101,10,100]]){
  const lib=readAll();db.saveCoCreateLibrary({...lib,settings:{...lib.settings,recentFullTextChapters:q,memorySummaryInterval:n,disabledToolNames:[" 追加 ","追加"]}});
  for(const s of readAll().sessions)assert.deepEqual([s.settings.recentFullTextChapters,s.settings.memorySummaryInterval,s.settings.disabledToolNames],[f,i,["追加"]]);
 }
 db.deleteCoCreateSession(a.id);assert.equal(db.loadCoCreateSession().id,b.id);db.deleteCoCreateSession(b.id);assert.equal(readAll().sessions.length,0)
});
