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

test("DZ02 等待續寫時另一頁已經醒來",async()=>{
 const r=rig(),t=r.start();r.mock.reply=async()=>{a.saveDreamStory({...t,turns:[...t.turns,line("已經醒來","wake")]});return lang};
 await r.go(t).catch(()=>null);assert.equal(read().turns.at(-1)?.role,"wake");
});
test("DZ03 等待醒來時另一頁也已經醒來",async()=>{
 const r=rig(),t=r.start();r.mock.reply=async()=>{a.saveDreamStory({...t,turns:[...t.turns,line("先醒了","wake")]});return lang};
 await r.go(t,{kind:"wake"}).catch(()=>null);assert.equal(read().turns.filter(x=>x.role==="wake").length,1);
});
test("DZ04 已補完的斷點不應重複接回",async()=>{
 const r=rig(),t=r.start(r.make([{...line("打開門後"),cut:"length"}]));r.mock.reply=async()=>{a.saveDreamStory({...t,turns:[line("打開門後夢就結束了。")]});return lang};
 await r.go(t,{kind:"resume"}).catch(()=>null);assert.equal(read().turns[0].text,"打開門後夢就結束了。");
});
test("DZ05 寫夢中同編號被另一角色的備份替換",async()=>{
 const r=rig(),t=r.start();r.mock.reply=async()=>{a.saveDreamStory({...t,characterId:r.b.id,turns:[line("乙的私密夢境")]});return lang};
 await r.go(t).catch(()=>null);assert.equal(read().characterId,r.b.id);
});
test("DZ06 開始續寫之前別頁已換成乙的故事",async()=>{
 const r=rig(),t=r.start();a.saveDreamStory({...t,characterId:r.b.id,turns:[line("乙的夢境")]});
 await r.go(t,{kind:"user",text:"只想對甲說"}).catch(()=>null);assert.equal(r.calls.length,0);
});
test("DZ07 偷看醒來固定短文規則",()=>{
 const lines=w.dreamWakeRules({char:"甲",user:"小滿"},false);assert.match(lines.join(" "),/200～300/);
});
test("DZ08 偷看醒來超過三百字",()=>assert.ok(d.cleanWakeStory("字".repeat(380)+"。").length<=300));

test("DZ09 醒來截到第 480 個碼元剛好切斷表情",()=>{
 assert.ok(d.cleanWakeStory("字".repeat(479)+"🎒。").isWellFormed());
});
