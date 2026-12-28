import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as d from "../../lib/dream-theatre";
import * as a from "../../lib/dream-story";
import * as v from "../../lib/dream-variety";
import * as w from "../../lib/dream-wake";
import * as pos from "../../lib/dream-read-position";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {kvSet,kvGet} from "../../lib/kv-db";
import {saveLengthLimit} from "../../lib/length-limits";
import {UNREADABLE_SAVES_KEY} from "../../lib/keep-unreadable";
const lang="沿著石階走向大海，直到岸邊的樹林遮住天光，他拿起一旁的書。";
const wake="【醒來後】\n"+lang;
const parts="【字幕】門開了。\n【記憶】有座橋。\n【字幕】走到港口。";
const mood="【醒來】輕快｜窗邊有風。";
const peek=[parts,mood,wake].join("\n");
const secret="這是我寄給你的藍色圍巾";
const charter="把船票夾在字典裡";
const line=(text:string,role="char")=>({role,text,at:Date.now()} as a.DreamStoryTurn);
const read=()=>a.loadDreamStories()[0];
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
function rig(raw=lang){
 kvSet(v.DREAMS_KEY,"[]");kvSet(v.DREAM_STORIES_KEY,"[]");
 const c=createCharacter({name:"甲",persona:charter+"{{char}}習慣喝水。",personality:"慢熟但健談",tags:[],avatar:null} as any),b=createCharacter({name:"乙",persona:"種紫色茄子",tags:[],avatar:null} as any);
 saveCharacters([c,b]);const id=c.id;
 s.saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m",provider:"openai"} as any]);
 s.saveUserIdentities([{id:"u",name:"小滿",persona:""} as any]);
 const base={uid:"w1",key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:true,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100,preventRecursion:false};
 const entries=[base,{...base,uid:"w2",disable:true,content:"禁用番茄"},{...base,uid:"w3",key:"檸檬茶",constant:false,content:"黃茶杯在窗邊",scanDepth:1},{...base,uid:"w4",key:"格子襯衫",constant:false,content:"鐵線蓮開了"}];
 s.saveWorldBooks([{id:"dream-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["dream-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const make=(turns=[line("林中有一間小屋。")],seed="山林")=>({...a.newDreamStory(id,seed),shadow:undefined,turns});
 const start=(story=make())=>{a.saveDreamStory(story);return story};
 const go=(story:a.DreamStory,action:a.DreamStoryAction={kind:"continue"})=>a.generateDreamStoryTurn(story,action);
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};
 return {id,b,c,say,mock,calls,make,start,go,core,drop,sent:(i=-1)=>calls.at(i).map((x:any)=>x.content).join("\n"),peek:()=>d.generateDream(id)};
}
test("對照 角色卡和世界書常駐、關鍵字、連鎖、停用、核心記憶及群聊隔離",async()=>{
 const r=rig();await r.core("約好去海邊吃麵");
 r.say("群內特有的白牡丹",{sessionId:chat.createGroupSession("旅行",[r.id,r.b.id]).id});const gone=r.say();chat.retractChatMessage(gone.id);
 await r.go(r.start(),{kind:"user",text:"檸檬茶"});
 const p=r.sent();for(const word of [charter,"甲習慣喝水","慢熟但健談","藍莓格子襯衫","黃茶杯在窗邊","鐵線蓮開了","約好去海邊吃麵"])assert.ok(p.includes(word),word);
 for(const word of ["種紫色茄子","禁用番茄","群內特有的白牡丹",secret])assert.ok(!p.includes(word),word);
 assert.equal(r.calls.length,1);
});
test("DM01 醒來補寫時刪角色",async()=>{
 const r=rig();r.mock.reply=async()=>{if(r.calls.length===1)return parts+"\n"+mood;await r.drop();return lang};
 await r.peek().catch(()=>null);assert.equal(r.calls.length,2);assert.equal(d.loadDreams().length,0);
});
test("對照 在第一次請求中刪角色，沒有存",async()=>{
 const r=rig();r.mock.reply=async()=>{await r.drop();return peek};await assert.rejects(r.peek(),/刪掉/);assert.equal(d.loadDreams().length,0);
});
test("DM02 只有寫夢也新建了私聊",async()=>{
 const r=rig();const exists=()=>chat.loadChatSessions().some(x=>x.contactId===r.id);assert.equal(exists(),false);await r.go(r.start());assert.equal(exists(),false);
});
test("DM03 記憶讀取期間撤回",async()=>{
 const r=rig(),msg=r.say();const story=r.start({...r.make(),shadow:true});const p=r.go(story);assert.equal(r.calls.length,0);chat.retractChatMessage(msg.id);await p;
 assert.ok(!r.sent().includes(secret));
});
test("DM04 讀取期間關閉私聊來源",async()=>{
 const r=rig();r.say();const p=r.go(r.start({...r.make(),shadow:true}));assert.equal(r.calls.length,0);
 const cfg=loadMemoryConfig();saveMemoryConfig({...cfg,shortTermAllowedSources:{...cfg.shortTermAllowedSources,chat:false}});
 await p;assert.ok(!r.sent().includes(secret));
});
test("DM05 世界書只看一則卻命中舊段",async()=>{
 const r=rig();await r.go(r.start(r.make([line("檸檬茶"),line("過橋","user"),line("走遠。")])),{kind:"user",text:"回家"});assert.ok(!r.sent().includes("黃茶杯在窗邊"));
});
test("DM06 只剩工具仍可抽到最近私聊",()=>{
 const r=rig();r.say("查天氣",{role:"assistant",mediaType:"tool_call"});assert.equal(d.hasRecentPrivateChat(r.id),false);
});
test("DM07 夢開始後才知道的事進入舊夢",async()=>{
 const r=rig();const story=r.start({...r.make(),createdAt:Date.now()-86400000});await r.core("後來才換了新門牌",Date.now()-60000);await r.go(story);assert.ok(!r.sent().includes("後來才換了新門牌"));
});
test("DM08 抽到最近的回憶，收回後仍要求挑一件真事",async()=>{
 const r=rig();const msg=r.say();const story=r.start({...r.make(),direction:"memory",seed:""});chat.retractChatMessage(msg.id);await r.go(story);
 assert.ok(!r.sent().includes(secret));assert.doesNotMatch(r.sent(),/只挑一件最近真的發生過的事/);
});
test("DM09 夢醒補寫丟失常駐世界書",async()=>{
 const r=rig();r.mock.reply=async()=>r.calls.length===1?parts+"\n"+mood:lang;await r.peek();
 assert.match(r.sent(0),/藍莓格子襯衫/);assert.match(r.sent(1),/藍莓格子襯衫/);
});
test("DM10 夢醒補寫漏角色性格",async()=>{
 const r=rig();r.mock.reply=async()=>r.calls.length===1?parts+"\n"+mood:lang;await r.peek();
 assert.match(r.sent(0),/慢熟但健談/);assert.match(r.sent(1),/慢熟但健談/);
});
test("DM11 夢醒補寫漏核心記憶",async()=>{
 const r=rig();await r.core("約好去海邊吃麵");r.mock.reply=async()=>r.calls.length===1?parts+"\n"+mood:lang;await r.peek();
 assert.match(r.sent(0),/約好去海邊吃麵/);assert.match(r.sent(1),/約好去海邊吃麵/);
});
test("DM12 寫夢把私聊逐字存入",async()=>{
 const r=rig(secret);r.say();await r.go(r.start({...r.make(),shadow:true}));assert.ok(!read().turns.at(-1)?.text.includes(secret));
});
test("DM13 偷看過濾後不足三則時反而保留原句",async()=>{
 const r=rig(peek.replace("門開了。",secret));r.say();const dream=await r.peek();assert.ok(!JSON.stringify(dream.fragments).includes(secret));
});
test("DM14 分開的字幕拼回原句",async()=>{
 const r=rig(peek.replace("門開了。","這是我寄給").replace("有座橋。","你的藍色圍巾"));r.say();const dream=await r.peek();
 assert.ok(!dream.fragments.flatMap(x=>x.lines).join("").includes(secret));
});
test("對照 DR1–3 刪除後編輯、同時改不同段、同毫秒 61 個位置",()=>{
 const r=rig(),t=r.start(r.make([line("甲"),line("乙")]));
 a.editDreamStoryTurn(t,0,"新的甲");a.editDreamStoryTurn(t,1,"新的乙");assert.deepEqual(read().turns.map(x=>x.text),["新的甲","新的乙"]);
 a.deleteDreamStory(t.id);assert.throws(()=>a.editDreamStoryTurn(t,0,"修正"),/刪掉/);assert.equal(read(),undefined);
 window.localStorage.removeItem(pos.DREAM_READ_POSITION_KEY);
 const n=Date.now;try{Date.now=()=>5;for(let i=0;i<=60;i++)pos.saveDreamReadPosition("id"+i,{turn:0,ratio:.5})}finally{Date.now=n}
 assert.equal(pos.resolveDreamReadPosition("id60",3).ratio,.5);
});
test("對照 空白與空回應不寫入、換行與非空文字保留",async()=>{
 const r=rig("<content>  </content>"),st=r.start();await assert.rejects(r.go(st,{kind:"user",text:"  \n "}));assert.equal(r.calls.length,0);
 await assert.rejects(r.go(st));assert.deepEqual(read(),st.shadow===undefined?JSON.parse(JSON.stringify(st)):st);
 for(const s of ["0","-11","1.25","2,300","１２","🥲","長".repeat(10000),"春\n秋"]){
  const l=a.editDreamStoryTurn(read(),0," \n"+s+" \n");assert.equal(l.turns[0].text,s);
 }
});
test("對照 清單 0、1、60、61、重複、刪除及等待中改字",async()=>{
 const r=rig();assert.equal(read(),undefined);const t=r.start();a.saveDreamStory(t);assert.equal(a.loadDreamStories().length,1);
 r.mock.reply=async()=>{a.editDreamStoryTurn(t,0,"新句");return lang};await r.go(t);assert.equal(read().turns[0].text,"新句");
 for(let i=1;i<60;i++)r.start();assert.equal(a.loadDreamStories().at(-1)?.id,t.id);r.start();assert.equal(a.loadDreamStories().length,60);assert.ok(!a.loadDreamStories().some(s=>s.id===t.id));
 const old=read();r.mock.reply=async()=>{a.deleteDreamStory(old.id);return lang};await assert.rejects(r.go(old),/刪掉/);assert.equal(a.loadDreamStories().length,59);
});
test("DM15 舊頁續寫復活被刪的夢",async()=>{
 const r=rig(),t=r.start();a.deleteDreamStory(t.id);await r.go(t).catch(()=>null);assert.equal(read(),undefined);
});
test("DM16 舊頁續寫還原別頁已改字句",async()=>{
 const r=rig(),t=r.start();a.editDreamStoryTurn(t,0,"修正文");await r.go(t).catch(()=>null);assert.equal(read().turns[0].text,"修正文");
});
test("DM17 兩頁先後續寫",async()=>{
 const r=rig(),t=r.start();await r.go(t,{kind:"user",text:"先送的段落"});assert.equal(read().turns.length,3);await r.go(t).catch(()=>null);assert.ok(read().turns.some(x=>x.text==="先送的段落"));
});
test("DM18 已醒又被舊頁打開",async()=>{
 const r=rig(),t=r.start();await r.go(t,{kind:"wake"});assert.equal(a.isDreamStoryEnded(read()),true);await r.go(t).catch(()=>null);assert.equal(a.isDreamStoryEnded(read()),true);
});
test("DM19 生成中切換筆法",async()=>{
 const r=rig(),t=r.start({...r.make(),style:"inner"});r.mock.reply=async()=>{a.patchDreamStory(t.id,s=>({...s,style:"action"}));return lang};await r.go(t);assert.equal(read().style,"action");
});
test("DM20 等待期間另存新段落",async()=>{
 const r=rig(),t=r.start();r.mock.reply=async()=>{a.saveDreamStory({...t,turns:[...t.turns,line("先完成的段落")]});return lang};await r.go(t).catch(()=>null);assert.ok(read().turns.some(x=>x.text==="先完成的段落"));
});
test("DM21 貼上單 CR",()=>{
 const r=rig();assert.equal(a.editDreamStoryTurn(r.start(),0,"甲\r乙").turns[0].text,"甲\n乙");
});
test("DM22 截斷的思考內容",async()=>{
 const r=rig("<think>獨白");r.mock.finish="length";await r.go(r.start()).catch(()=>null);assert.equal(read().turns.length,1);
});
test("DM23 醒來補寫截斷的思考內容",async()=>{
 const r=rig();r.mock.reply=async()=>{if(r.calls.length===1)return parts+"\n"+mood;r.mock.finish="length";return "<thinking>"+lang};const dream=await r.peek();assert.ok(!dream.wakeStory?.includes("<thinking>"));
});
const good=(text:string)=>assert.doesNotMatch(text,/[\ud800-\udfff]/u);
test("DM24 標題截斷表情",()=>good(a.dreamStoryTitle(rig().make([],"松".repeat(17)+"🍁"))));
test("DM25 開夢主題截斷表情",()=>good(rig().make([],"松".repeat(299)+"🍁").seed));
test("DM26 字幕截斷表情",()=>good(d.parseDreamOutput(peek.replace("門開了。","松".repeat(59)+"🍁")).fragments[0].lines[0]));
test("DM27 字幕時間當人名",()=>{
 const f=d.parseDreamOutput(peek.replace("門開了。","12:30，門開了。")).fragments[0];assert.equal(f.lines[0],"12:30，門開了。");
});
test("DM28 三段完整卻報不足",()=>assert.doesNotThrow(()=>d.parseDreamOutput(parts,true)));
test("DM29 完整心情後才截斷",()=>assert.equal(d.parseDreamOutput(parts+"\n"+mood+"\n",true).wake.label,"輕快"));
test("DM30 偷看清單壞一筆擋刪除",()=>{
 rig();kvSet(v.DREAMS_KEY,'[null,{"id":"a"}]');assert.doesNotThrow(()=>d.deleteDream("a"));
});
test("DM31 偷看清單壞 JSON",async()=>{
 const r=rig(peek),raw='[{"原夢丙":1';kvSet(v.DREAMS_KEY,raw);kvSet(UNREADABLE_SAVES_KEY,"{}");await r.peek();assert.ok([kvGet(v.DREAMS_KEY),...Object.values(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)!))].includes(raw));
});
test("DM32 壞一段擋讀取",()=>{
 const r=rig();kvSet(v.DREAM_STORIES_KEY,JSON.stringify([{...r.make(),turns:[null]}]));assert.doesNotThrow(()=>a.loadDreamStories().map(a.isDreamStoryEnded));
});
test("DM33 壞位置擋新進度",()=>{
 window.localStorage.setItem(pos.DREAM_READ_POSITION_KEY,'{"舊":null}');pos.saveDreamReadPosition("新",{turn:0,ratio:.7});assert.equal(pos.resolveDreamReadPosition("新",3).ratio,.7);
});
for(const [k,mode] of [["DM34","開場"],["DM35","醒來"]])test(k+" 同毫秒的後一場不該算在上一場 "+mode,()=>{
 const r=rig(),old=r.start();r.start({...r.make([line("後一個開頭"),line("後一個結尾","wake")]),createdAt:old.createdAt});
 const t=mode==="開場"?v.recentDreamLines(r.id,old).join(""):v.lastDreamWake(r.id,old);assert.equal(t,"");
});
test("DM36 開場節錄截斷表情",()=>{
 const r=rig();r.start(r.make([line("松".repeat(79)+"🍁")]));good(v.recentDreamLines(r.id).join(""));
});
test("DM37 醒來節錄截斷表情",()=>{
 const r=rig();r.start(r.make([line("松".repeat(69)+"🍁"+"山".repeat(50),"wake")]));good(v.lastDreamWake(r.id));
});
test("對照 醒來時區、閏日、跨年、跨週",()=>{
 const r=rig();
 for(const [iso,timeZone,date] of [["2024-02-29T15:59:59Z","Asia/Taipei",/2月29日/],["2024-02-29T16:00:00Z","Asia/Taipei",/3月1日/],["2030-12-31T16:00:00Z","Asia/Taipei",/2031年1月1日/],["2030-12-31T16:00:00Z","America/New_York",/2030年12月31日/],["2026-12-27T15:59:59Z","Asia/Taipei",/[週星期]日/],["2026-12-27T16:00:00Z","Asia/Taipei",/[週星期]一/]] as const){
 const block=w.buildDreamWakeReality({characterId:r.id,name:"甲",userName:"小滿",now:new Date(iso),timeZone});assert.match(block,date);
 }
});
