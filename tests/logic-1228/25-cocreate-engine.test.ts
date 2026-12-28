import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/cocreate-engine";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {kvSet,kvGet} from "../../lib/kv-db";
import * as db from "../../lib/cocreate-storage";

import {loadNativeTimeline,prepareGroupShortTermContext} from "../../lib/short-term-assembler";

const lang="在家時，我會先把信收進抽屜。";
const secret="這是我寄給你的藍色圍巾";
const charter="把船票夾在字典裡";
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
function rig(raw=lang,enableNativeTools=false){
 const c=createCharacter({name:"甲",persona:charter+"{{char}}習慣喝水。",personality:"慢熟但健談",tags:[],avatar:null} as any),b=createCharacter({name:"乙",persona:"種紫色茄子",tags:[],avatar:null} as any);
 saveCharacters([c,b]);const id=c.id;
 s.saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m",provider:"openai",enableNativeTools} as any]);
 s.saveUserIdentities([{id:"u",name:"小滿",persona:""} as any]);
 const base={uid:"w1",key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:true,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100,preventRecursion:false};
 const entries=[base,{...base,uid:"hid",hiddenFromChar:true,content:"背後的小島"},{...base,uid:"priv",scenes:["private"],content:"只給私聊的白玫瑰"},{...base,uid:"only",scenes:["memory"],content:"只給記憶的褐色背包"},{...base,uid:"macro",content:"{{char}}送給{{user}}的麵包"},{...base,uid:"w2",disable:true,content:"禁用番茄"},{...base,uid:"w3",key:"檸檬茶",constant:false,content:"黃茶杯在窗邊",scanDepth:1},{...base,uid:"w4",key:"格子襯衫",constant:false,content:"鐵線蓮開了"}];
 s.saveWorldBooks([{id:"co-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["co-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};



 const api=s.loadApiConfigs()[0];

 const v=db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession(id,"書"));
 v.settings.streamingEnabled=false;v.settings.autoAccept=true;
 v.chapters[0].content="天色漸暗";
 const msg=(p:string,role:any="user",name="小滿")=>db.createCoCreateMessage(role,"write",p,name,v.activeChapterId);
 v.messages=[msg("聊聊檸檬茶")];
 const write=(mode:any="write",cb?:any)=>e.generateCoCreateReply(v,mode,cb);
 const sum=(sinceTimestamp?:string)=>e.generateCoCreateSessionMemory(v,{sinceTimestamp});
 const archive=()=>e.generateCoCreateChapterAutoArchive(v,v.chapters[0]);
 const pair=()=>v.messages.push(msg("走到碼頭","assistant","甲"));
 return {id,c,b,say,mock,calls,core,drop,api,v,msg,write,sum,archive,pair,sent:(i=-1)=>calls.at(i).map((x:any)=>x.content).join("\n")};
}
test.before(async()=>{await s.ensureSettingsStorageHydrated()});
import * as t from "../../lib/cocreate-tools";
const body="章節/01/正文",book="筆記本",rel="人物關係";
const go=(s:any,name:string,path:string,args:any={},auto=true,disabled:string[]=[])=>t.executeCoCreateToolCalls(s,[{name,args:{path,...args}}],1,disabled,{autoAccept:auto});
const apply=(s:any,i=0)=>t.applyCoCreatePendingMutation(s,s.pendingMutations[i].id);
const cast=(more={})=>({id:"p",name:"甲",nameEn:"A",desc:"原始公開",role:"作者",label:"善良",major:"家",color:"#d4c5a0",secret:"戒指藏在小島",secretHidden:true,tags:[],...more});

const remove='[執行動作:刪除({"path":"章節/01"})]';
const app=(content:string)=>'[執行動作:追加('+JSON.stringify({path:body,content})+')]';
const once=(r:any,action:string)=>r.mock.reply=async()=>r.calls.length===1?action:"好了";
test("CW53 只改公開介紹後的請求",async()=>{
 const r=rig();r.v.cast=[cast()];await r.write();assert.ok(!r.sent().includes("戒指藏在小島"));
 Object.assign(r.v,go(r.v,"編輯","角色/甲",{old:"原始公開",new:"新公開"}).session);await r.write();assert.ok(r.sent().includes("新公開"));assert.ok(!r.sent().includes("戒指藏在小島"))
});
test("CW54 討論模式不可刪稿",async()=>{const r=rig();once(r,remove);assert.equal((await r.write("discuss")).updatedSession!.chapters.length,1)});
test("CW55 討論模式不能提出寫入",async()=>{const r=rig();r.v.settings.autoAccept=false;once(r,app("加入"));assert.equal((await r.write("discuss")).updatedSession!.pendingMutations.length,0)});
test("CW56 原生討論只給 view 仍收到 remove",async()=>{
 const r=rig(lang,true);const defs:any[]=[];
 globalThis.fetch=async(_,init)=>{defs.push(JSON.parse(String(init?.body)).tools.map((x:any)=>x.function.name));
 const message=defs.length===1?{role:"assistant",content:"",tool_calls:[{id:"id1",type:"function",function:{name:"remove",arguments:JSON.stringify({path:"章節/01"})}}]}:{role:"assistant",content:"好了"};
 return Response.json({choices:[{message,finish_reason:defs.length===1?"tool_calls":"stop"}]})};
 const z=await r.write("discuss");assert.deepEqual(defs[0],["view"]);assert.equal(z.updatedSession!.chapters.length,1)
});
test("CW57 重複相同追加",async()=>{const r=rig(app("鐘聲"));const z=await r.write();assert.equal(z.updatedSession!.chapters[0].content!.split("鐘聲").length-1,1)});
test("CW58 全部寫入失敗的最終狀態",async()=>{const r=rig(app("鐘聲"));r.v.settings.disabledToolNames=["追加"];const z=await r.write();assert.doesNotMatch(z.content,/已經處理/)});
test("CW59 隱藏的助手文字",async()=>{const r=rig();r.v.messages.unshift({...r.msg(secret,"assistant","甲"),promptHidden:true});await r.write();assert.ok(!r.sent().includes(secret))});
test("CW60 從已刪章節送回對話",async()=>{const r=rig();r.v.messages=[r.msg(secret)];Object.assign(r.v,go(r.v,"刪除","章節/01").session);r.v.messages.push(r.msg("新章"));await r.write();assert.ok(!r.sent().includes(secret))});
test("CW61 請求尚未送出就收回私聊",async()=>{const r=rig();const m=r.say();const p=r.write();for(let i=0;i<6;i++)await Promise.resolve();assert.equal(r.calls.length,0);chat.retractChatMessage(m.id);await p;assert.ok(!r.sent().includes(secret))});
test("對照 事前收回",async()=>{const r=rig();chat.retractChatMessage(r.say().id);await r.write();assert.ok(!r.sent().includes(secret))});
test("對照 角色卡和世界書",async()=>{const r=rig();await r.core("核心米白色風箏");await r.write();for(const q of [charter,"藍莓格子襯衫","甲送給小滿的麵包","核心米白色風箏"])assert.ok(r.sent().includes(q),q);for(const q of ["禁用番茄","背後的小島","只給私聊的白玫瑰","只給記憶的褐色背包"])assert.ok(!r.sent().includes(q),q)});
test("對照 最後一則關鍵詞",async()=>{const r=rig();await r.write();assert.ok(r.sent().includes("黃茶杯在窗邊"))});
test("CW63 近一章依歸檔日",async()=>{
 const r=rig(),q=r.v.chapters; q[0].archivedAt="2028-02-29T23:00:00Z";q.push({...db.createNextCoCreateChapter(q),content:"前天",archivedAt:"2028-02-28T23:00:00Z"});q.push(db.createNextCoCreateChapter(q));r.v.activeChapterId=q[2].id;
 r.v.settings.recentFullTextChapters=1;await r.write();assert.ok(r.sent().includes("天色漸暗"),JSON.stringify([r.sent().includes("前天")]))
});
test("CW64 當前章重覆全文",async()=>{const r=rig();r.v.chapters[0].archivedAt="2026-12-01T00:00:00Z";r.v.settings.recentFullTextChapters=1;await r.write();assert.equal(r.sent().split("天色漸暗").length-1,1)});
for(const [k,raw] of [["CW65","<archive_note>我笑了</archive_note>"],["CW66","<chapter_summary>雨停了，接著"],["CW67","<chapter_summary></chapter_summary><archive_note>像喜劇</archive_note>"]])test(k+" 不完整摘要",async()=>{
 const r=rig(raw);const z=await r.archive().catch(()=>null);assert.equal(z?.summary??"","")
});
test("CW68 摘要上限",async()=>{const r=rig("<chapter_summary>"+"花".repeat(401)+"</chapter_summary>");r.v.chapters[0].content="花".repeat(600);assert.ok((await r.archive())!.summary.length<=400)});
test("對照 服務明示長度截斷",async()=>{const r=rig("<chapter_summary>半句");r.mock.finish="length";await assert.rejects(r.archive(),e.CoCreateCutError);r.pair();await assert.rejects(r.sum(),/沒收完整/)});
test("CW69 空圍欄記憶",async()=>{const r=rig("\x60\x60\x60text\n\n\x60\x60\x60");r.pair();const z=await r.sum().catch(()=>null);assert.ok(z===null||z.memory.length>0)});
test("CW70 舊搭檔歸屬",async()=>{const r=rig();r.pair();r.v.partnerCharacterId=r.b.id;await r.sum();assert.ok(r.sent().includes("[甲] 走到碼頭"),r.sent().slice(-100))});
test("CW71 更換使用者",async()=>{const r=rig();r.pair();r.v.messages[0].authorName="原名";await r.sum();assert.ok(r.sent().includes("[原名] 聊聊檸檬茶"),r.sent().slice(-100))});
for(const [k,since,one,two] of [
 ["CW72","2028-12-31T23:59:59.999Z","2028-12-31T23:59:59.999Z","2029-01-01T00:00:00.001Z"],
 ["CW73","2028-03-01T00:01:00+08:00","2028-02-29T17:00:00Z","2028-02-29T17:01:00Z"]
])test(k+" 新發言在時間邊界",async()=>{const r=rig();r.pair();r.v.messages[0].createdAt=one;r.v.messages[1].createdAt=two;assert.equal((await r.sum(since))?.messageCount,2)});
test("CW74 只有一條有效發言",async()=>{const r=rig();r.pair();r.v.messages[0].content=" \n ";assert.equal((await r.sum())?.messageCount??0,0)});
test("對照 兩則和系統、工具、隱藏訊息分開",async()=>{const r=rig();r.pair();r.v.messages.push({...r.msg(secret),promptHidden:true},r.msg(secret,"tool"),r.msg(secret,"system"));assert.equal((await r.sum())?.messageCount,2);assert.ok(!r.sent().includes(secret))});
async function stream(chunks:string[],broken=false,mode="write"){
 const r=rig();r.v.settings.streamingEnabled=true;const starts:string[]=[],ends:string[]=[];let emitted="";
 globalThis.fetch=async(_,init)=>{
  r.calls.push(JSON.parse(String(init?.body)).messages);
  const data=(r.calls.length===1?chunks:["好了"]).map(content=>"data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\n").join("");
  return new Response(data+(broken?'data: {"error":{"message":"offline"}}\n\n':"data: [DONE]\n\n"),{headers:{"content-type":"text/event-stream"}})
 };
 const result=await r.write(mode,{onAssistantDelta:(q:string)=>{emitted+=q},onToolCallStart:({id}:any)=>{starts.push(id)},onToolCallResult:({id}:any)=>{ends.push(id)}}).catch(e=>String(e));
 return {result,emitted,starts,ends,calls:r.calls.length};
}
test("CW75 討論串流刪除",async()=>{const {result}=await stream([remove],false,"discuss");if(typeof result==="string")throw Error(result);assert.equal(result.updatedSession!.chapters.length,1)});
test("CW76 工具內文中括號",async()=>{const {result}=await stream([app("章末有[信件]和照片")]);if(typeof result==="string")throw Error(result);assert.equal(result.updatedSession!.chapters[0].content,"天色漸暗\n\n章末有[信件]和照片")});
test("CW77 工具內容外露",async()=>{const r=await stream([app("章末有[信件]和照片")]);assert.doesNotMatch(r.emitted,/執行動作|path|和照片/)});
test("CW78 半截工具未關閉",async()=>{const r=await stream([app("沒有尾巴").slice(0,-3)]);assert.ok(r.starts.length>0);assert.deepEqual(r.starts,r.ends)});
test("CW79 換行單獨一段",async()=>{const a="甲".repeat(23);const r=await stream(["開頭\n"+a,"乙"]);assert.equal(r.emitted,"開頭\n"+a+"乙")});
test("CW80 尚未超過緩衝就斷線",async()=>{const r=await stream(["停筆"],true);assert.ok(r.emitted.includes("停筆")||(typeof r.result!=="string"&&r.result.content.includes("停筆")),JSON.stringify(r))});
test("CW81 已收到的最後 24 字",async()=>{const r=await stream(["開場"+"甲".repeat(22)+"結尾"],true);assert.ok(r.emitted.includes("結尾")||(typeof r.result!=="string"&&r.result.content.includes("結尾")),JSON.stringify(r))});
test("對照 正常串流和普通文字追加一致",async()=>{const r=await stream([app("火光")]);if(typeof r.result==="string")throw Error(r.result);assert.equal(r.result.updatedSession!.chapters[0].content,"天色漸暗\n\n火光");assert.equal(r.calls,2);assert.deepEqual(r.starts,r.ends)});
test("CW82 原生檢視後重新隱藏，舊結果在下輪回放",async()=>{
 const r=rig(lang,true),sensitive="戒指藏在小島";
 r.v.cast=[cast({secretHidden:false})];const seen:any[]=[];
 globalThis.fetch=async(_,init)=>{seen.push(JSON.parse(String(init?.body)).messages);
 const message=seen.length===1?{role:"assistant",content:"",tool_calls:[{id:"c11",type:"function",function:{name:"view",arguments:JSON.stringify({path:"角色/甲"})}}]}:{role:"assistant",content:"知道了"};
 return Response.json({choices:[{message,finish_reason:seen.length===1?"tool_calls":"stop"}]})};
 const log:any[]=[];
 const z=await r.write("write",{onNativeToolAssistantTurn:({content,toolCalls,rawContent}:any)=>{log.push({...r.msg(content,"assistant","甲"),rawResponseText:rawContent,nativeToolCalls:toolCalls,promptHidden:true})},onNativeToolResult:(nativeToolResult:any)=>{log.push({...r.msg("","tool","TOOL"),nativeToolResult,promptHidden:true})}});
 assert.ok(JSON.stringify(log).includes(sensitive));Object.assign(r.v,z.updatedSession);
 r.v.messages.push(...log,r.msg("知道了","assistant","甲"),r.msg("繼續"));r.v.cast=[cast()];await r.write();
 assert.ok(!JSON.stringify(seen.at(-1)).includes(sensitive),JSON.stringify(seen.at(-1).filter((x:any)=>JSON.stringify(x).includes(sensitive)).map((x:any)=>x.role)))
});
test("CW62 隱藏紀錄啟動世界書",async()=>{const r=rig();r.v.messages=[r.msg("回家"),{...r.msg("檸檬茶","assistant","甲"),promptHidden:true}];await r.write();assert.ok(!r.sent().includes("黃茶杯在窗邊"))});
import * as cm from "../../lib/cocreate-memory";
const projection=(r:any)=>cm.recordCoCreateProjectionEvent({characterId:r.id,sessionId:r.v.id,title:"書",chapterId:r.v.activeChapterId,userName:"小滿",partnerName:"甲",memory:secret});
test("CW83 刪角色後的專案短期記憶",async()=>{const r=rig();projection(r);await r.drop();assert.equal(cm.loadCoCreateProjectionEntries(r.id).length,0)});
test("CW84 刪角色後的作品指向",async()=>{const r=rig();db.saveCoCreateSession(r.v);await r.drop();assert.ok(!db.loadCoCreateLibrary().sessions.some(x=>x.partnerCharacterId===r.id))});
test("CW85 同搭檔不同作品",async()=>{const r=rig();projection(r);r.v.id+="B";r.v.title="全新";r.v.messages=[r.msg("新故事")];await r.write();assert.ok(!r.sent().includes(secret))});
test("對照 單一作品摘要不可進群組共用項",()=>{const r=rig();projection(r);assert.ok(JSON.stringify(loadNativeTimeline(r.id)).includes(secret));assert.ok(!JSON.stringify(prepareGroupShortTermContext([r.id,r.b.id],[],{userName:"小滿"}).unifiedRecentItems).includes(secret))});
