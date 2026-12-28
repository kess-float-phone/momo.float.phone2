import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/game-engine";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {kvSet,kvGet} from "../../lib/kv-db";
import * as db from "../../lib/game-storage";

import {loadNativeTimeline,prepareGroupShortTermContext} from "../../lib/short-term-assembler";

const lang="在家時，我會先把信收進抽屜。";
const secret="這是我寄給你的藍色圍巾";
const charter="把船票夾在字典裡";
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
function rig(raw=lang){
 const c=createCharacter({name:"甲",persona:charter+"{{char}}習慣喝水。",personality:"慢熟但健談",tags:[],avatar:null} as any),b=createCharacter({name:"乙",persona:"種紫色茄子",tags:[],avatar:null} as any);
 saveCharacters([c,b]);const id=c.id;
 s.saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m",provider:"openai"} as any]);
 s.saveUserIdentities([{id:"u",name:"小滿",persona:""} as any]);
 const base={uid:"w1",key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:true,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100,preventRecursion:false};
 const entries=[base,{...base,uid:"hid",hiddenFromChar:true,content:"背後的小島"},{...base,uid:"priv",scenes:["private"],content:"只給私聊的白玫瑰"},{...base,uid:"only",scenes:["memory"],content:"只給記憶的褐色背包"},{...base,uid:"macro",content:"{{char}}送給{{user}}的麵包"},{...base,uid:"w2",disable:true,content:"禁用番茄"},{...base,uid:"w3",key:"檸檬茶",constant:false,content:"黃茶杯在窗邊",scanDepth:1},{...base,uid:"w4",key:"格子襯衫",constant:false,content:"鐵線蓮開了"}];
 s.saveWorldBooks([{id:"game-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["game-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};



 const api=s.loadApiConfigs()[0];
 const pack=(mode:"light"|"full"="light",recent=true,activationContext?:string)=>e.buildGameRolePackage({characterId:id,mode,recent,activationContext});
 const send=async(p:Awaited<ReturnType<typeof pack>>)=>{await e.callGameLLM({messages:p.messages,characterId:id});return calls.at(-1).map((x:any)=>x.content).join("\n")};
 return {id,c,b,say,mock,calls,core,drop,api,pack,send};}
test.before(async()=>{await s.ensureSettingsStorageHydrated()});

const recent=e.pickRecentLines;
test("對照 最近三筆滑手機與四筆對話",()=>assert.deepEqual(recent(["[小紅書]0","1","[小紅書]1","2","[小紅書]2"," 3\n","[小紅書]3","4"]),["1","[小紅書]1","2","[小紅書]2","3","[小紅書]3","4"]));
test("GM38 長句限制",()=>assert.ok(recent(["a".repeat(201)])[0].length<=200));
test("GM39 表情",()=>assert.ok(recent(["a".repeat(199)+"🦊"])[0].isWellFormed()));
test("GM40 字數預算含分隔",()=>assert.ok(recent(Array(10).fill("文".repeat(150))).join("\n").length<=1500));
test("GM41 最近拒絕",()=>assert.ok(recent(["同意去海邊。"+"嗯".repeat(195)+"不對，我取消了。"])[0].includes("取消")));
test("GM42 同種紀錄",()=>assert.ok(recent(["[音樂]1","[音樂]2","[音樂]3","[音樂播放]4"]).length<=3));
for(const [mode,mid,post,hide] of [["light","GM43","GM44","GM45"],["full","GM46","GM47","GM48"]] as const){
 test("對照 "+mode+" 角色卡世界書核心及事前收回",async()=>{
 const r=rig();await r.core("白瓷盤染紅了");const m=r.say();chat.retractChatMessage(m.id);
 const s=await r.send(await r.pack(mode,true,"檸檬茶"));
 for(const term of [charter,"藍莓格子襯衫","甲送給小滿的麵包","黃茶杯在窗邊","白瓷盤染紅了"])assert.ok(s.includes(term),term);
 for(const term of [secret,"背後的小島","禁用番茄","只給私聊的白玫瑰","只給記憶的褐色背包"])assert.ok(!s.includes(term),term);
 });
 test(mid+" "+mode+" 組包期間撤回",async()=>{const r=rig();const m=r.say();const p=r.pack(mode);await Promise.resolve();chat.retractChatMessage(m.id);assert.ok(!(await r.send(await p)).includes(secret))});
 test(post+" "+mode+" 組包後撤回",async()=>{const r=rig();const m=r.say();const p=await r.pack(mode);chat.retractChatMessage(m.id);assert.ok(!(await r.send(p)).includes(secret))});
 test(hide+" "+mode+" 組包時關聊天來源",async()=>{const r=rig();r.say();const p=r.pack(mode);await Promise.resolve();const c=loadMemoryConfig();saveMemoryConfig({...c,shortTermAllowedSources:{...c.shortTermAllowedSources,chat:false}});assert.ok(!(await r.send(await p)).includes(secret))});
}
test("GM49 內建最近關鍵詞",async()=>{const r=rig();r.say("檸檬茶");const s=await r.send(await r.pack());assert.ok(s.includes("黃茶杯在窗邊"))});
test("對照 自製輕量包不帶近期",async()=>{const r=rig();r.say();assert.ok(!(await r.send(await r.pack("light",false))).includes(secret))});
function assign(){const r=rig();db.deleteAllGameData();const g=db.installGameTemplate(db.getGameCatalog()[0]).installedGame!;db.saveGameRoleAssignments(g.localId,[{slotId:"a",characterIds:[r.id]}]);db.recordGameProjectionEvent({localGameId:g.localId,remoteTemplateId:g.remoteTemplateId,templateTitle:"牌",characterId:r.id,characterName:"甲",playerName:"我",summary:secret});return r}
test("GM50 刪人清選角",async()=>{const r=assign();await r.drop();assert.ok(!JSON.stringify(db.loadGameState().installedGames[0].roleAssignments).includes(r.id))});
test("GM51 刪人清回憶",async()=>{const r=assign();await r.drop();assert.equal(db.loadGameProjectionEntries(r.id).length,0)});
test("GM52 收回遊戲紀錄",async()=>{const r=assign();const p=r.pack("full");await Promise.resolve();db.deleteGameProjectionEvent(db.loadGameProjectionEntries(r.id)[0].id);assert.ok(!(await r.send(await p)).includes(secret))});
test("GM53 字尾取消應被看見",async()=>{const r=rig();r.say("好，我跟你去看海。"+"嗯".repeat(220)+"我改主意了不去了");const text=await r.send(await r.pack("light"));assert.ok(!text.includes("跟你去看海")||text.includes("不去了"))});
test("對照 先關閉聊天來源再取兩種角色包",async()=>{const r=rig();r.say();const c=loadMemoryConfig();saveMemoryConfig({...c,shortTermAllowedSources:{...c.shortTermAllowedSources,chat:false}});for(const mode of ["light","full"] as const)assert.ok(!(await r.send(await r.pack(mode))).includes(secret))});
