import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};

import * as k from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import * as s from "../../lib/settings-storage";
import * as ch from "../../lib/character-storage";
import * as w from "../../lib/character-world-storage";
import * as stat from "../../lib/chat-status-region";
import * as m from "../../lib/mascot-tools";
import * as story from "../../lib/story-storage";
import * as widget from "../../lib/widget-storage";
import {isWorldBookEntryActivated} from "../../lib/llm-prompt-assembler";
import {filterActiveWorldBooks} from "../../lib/worldbook-groups";
test.before(async()=>{globalThis.fetch=async()=>{throw Error('offline')};await k.hydrateKvDb();await chat.hydrateChatStorage();await s.ensureSettingsStorageHydrated();await story.hydrateStoryStorage()});
const ctx=(fields={})=>({pageContext:{page:"desktop",mode:"idle",label:"測試",fields}});
const go=(name:string,args:any={},c:any=ctx())=>m.executeMascotToolCall({name,args} as any,c);
const ok=(r:any)=>assert.ok(r.success,r.error);
const card=(name:string,id:string)=>({id,name,avatar:null,persona:"人設"+id,personality:"開朗",exampleDialogue:"喂，晚點見",timeZone:"Asia/Taipei",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
const a=card("晴","one"),b=card("晴","two");
test("MA33 同名角色讀取",async()=>{ch.saveCharacters([a,b]);const r=await go("讀取角色",{name:"晴"},{pageContext:{page:"character",mode:"editing",label:"角色編輯 · 晴",fields:{_characterId:b.id,name:b.name,persona:b.persona}}});assert.doesNotMatch(String(r.data),/人設one/)});
test("MA34 同名角色更新",async()=>{ch.saveCharacters([a,b]);await go("更新角色欄位",{name:"晴",field:"persona",value:"改了"},{pageContext:{page:"character",mode:"editing",label:"角色編輯 · 晴",fields:{_characterId:b.id,name:b.name,persona:b.persona}}});assert.equal(ch.loadCharacters()[0].persona,"人設one")});
for(const [id,key] of [["MA35","exampleDialogue"],["MA36","timeZone"]] as const)test(id+" 完整讀卡 "+key,async()=>{ch.saveCharacters([a]);const r=await go("讀取角色",{name:"晴"});ok(r);assert.ok(r.data?.includes(a[key]))});
test("MA37 改名造成同名",async()=>{ch.saveCharacters([a,{...b,name:"雨"}]);assert.equal((await go("更新角色欄位",{name:"雨",field:"name",value:"晴"})).success,false)});
test("MA38 空白角色名",async()=>{ch.saveCharacters([]);assert.equal((await go("建立角色",{name:"　",persona:"人",personality:"安靜"})).success,false)});
test("MA39 同毫秒兩張角色卡",async()=>{
 ch.saveCharacters([]);const old=Date.now;Date.now=()=>1800000012345;
 try{for(const name of ["甲","乙"])ok(await go("建立角色",{name,persona:"人",personality:"好"}))}finally{Date.now=old}
 assert.equal(new Set(ch.loadCharacters().map(x=>x.id)).size,2);
});
test("MA40 改名後空名無法單讀",async()=>{ch.saveCharacters([a]);assert.equal((await go("更新角色欄位",{name:"晴",field:"name",value:""})).success,false)});
const seed=(extra:any={})=>{const book=s.createWorldBook("雨季");book.entries=[{uid:"t",comment:"約定",content:"碼頭星期五",key:"回家",constant:true,position:0,disable:false,insertion_order:100,use_regex:false,...extra}];s.saveWorldBooks([book]);return book};
const read=()=>go("讀取詞條",{worldbook:"雨季",entryComment:"約定"});
const get=()=>s.loadWorldBooks()[0].entries[0];
const change=(field:string,value:any)=>go("更新詞條",{worldbook:"雨季",entryUid:"t",field,value});
const fresh=(args={})=>go("建立詞條",{worldbook:"新書",comment:"條目",content:"規則",key:"碼頭",...args});
test("MA41 隱藏的世界書內容進入工具回傳",async()=>{
 const book=seed({hiddenFromChar:true});assert.equal(filterActiveWorldBooks([book]).flatMap(x=>x.entries).length,0);
 const r=await read();assert.doesNotMatch(String(r.data),/碼頭星期五/);
});
test("MA42 列出時隱藏詞條外洩",async()=>{seed({hiddenFromChar:true});assert.doesNotMatch(String((await go("列出世界書",{name:"雨季"})).data),/回家/)});
for(const [id,flag,value,expected] of [
 ["MA43","disable",true,/disable|停用/],["MA44","scenes",["private"],/private|私聊/],["MA45","probability",0,/probability|機率/],["MA46","scanDepth",1,/scanDepth|掃描/],["MA47","keySecondary","潮汐",/潮汐/],
] as const)test(id+" 讀取觸發條件 "+flag,async()=>{seed({constant:false,useProbability:true,[flag]:value});assert.match(String((await read()).data),expected)});
test("MA48 前置說成後置",async()=>{seed({position:"before_char"});assert.match(String((await go("列出世界書",{name:"雨季"})).data),/前置/)});
test("MA49 同名詞條",async()=>{const book=seed();book.entries.push({...book.entries[0],uid:"t2",content:"新碼頭"});s.saveWorldBooks([book]);const r=await read();assert.ok(!r.success||r.data?.includes("t2"))});
test("MA50 UID 跟備註碰撞",async()=>{const book=seed({comment:"t2"});book.entries.push({...book.entries[0],uid:"t2",comment:"另一個",content:"新碼頭"});s.saveWorldBooks([book]);const r=await go("讀取詞條",{worldbook:"雨季",entryComment:"t2"});assert.doesNotMatch(String(r.data),/星期五/)});
test("MA51 重複 UID 刪兩筆",async()=>{const book=seed();book.entries.push({...book.entries[0],comment:"另一個"});s.saveWorldBooks([book]);await go("刪除詞條",{worldbook:"雨季",entryUid:"t"});assert.ok(s.loadWorldBooks()[0].entries.length>=1)});
test("MA52 同名書改錯",async()=>{const book=seed();s.saveWorldBooks([book,{...book,id:"b"}]);await change("content","新的");assert.equal(get().content,"碼頭星期五")});
test("MA53 文字 false 反而常駐",async()=>{s.saveWorldBooks([]);ok(await fresh({constant:"false"}));assert.equal(isWorldBookEntryActivated(get(),"今天"),false)});
test("MA54 真的 true 反而關閉",async()=>{seed({constant:false});ok(await change("constant",true));assert.equal(get().constant,true)});
test("MA55 前後空白關掉常駐",async()=>{seed();ok(await change("constant"," true "));assert.equal(get().constant,true)});
for(const [id,value] of [["MA56","１"],["MA57","-1"],["MA58","1.8"],["MA59","1,000"],["MA60",""]])test(id+" 世界書位置 "+value,async()=>{
 seed({position:1});const r=await change("position",value);assert.ok(!r.success||(value==="１"&&get().position===1),JSON.stringify(get()));
});
test("MA61 空內容詞條",async()=>{s.saveWorldBooks([]);assert.equal((await fresh({content:"  "})).success,false)});
test("MA62 沒詞也不常駐",async()=>{s.saveWorldBooks([]);const r=await fresh({key:"  ",constant:false});assert.ok(!r.success||isWorldBookEntryActivated(get(),"任何句子"))});
test("MA63 同名書前後空白變兩本",async()=>{seed();ok(await fresh({worldbook:" 雨季 "}));assert.equal(s.loadWorldBooks().length,1)});
test("對照 0、關閉、正確觸發、跨行與表情",async()=>{seed({position:1});ok(await change("position","0"));ok(await change("constant","false"));ok(await change("content","甲\n乙😀"));assert.equal(get().position,0);assert.equal(get().content,"甲\n乙😀");assert.equal(isWorldBookEntryActivated(get(),"今天回家"),true);assert.equal(isWorldBookEntryActivated(get(),"明天"),false)});
test("對照 角色卡簡介及世界書精確 UID",async()=>{ch.saveCharacters([{...a,briefPersona:"簡介"}]);assert.match(String((await go("讀取角色",{name:"晴"})).data),/簡介/);seed();assert.match(String((await go("讀取詞條",{worldbook:"雨季",entryComment:"t"})).data),/碼頭星期五/)});

const worlds=()=>{ch.saveCharacters([a,{...b,name:"晴天"}]);w.saveCharacterWorldGroups([]);return w.createCharacterWorldGroup("海港")};
test("MA64 空名移走首位角色",async()=>{const g=worlds();await go("移動角色到世界",{characterName:"",worldName:g.name});assert.equal(w.loadCharacterWorldGroups().find(x=>x.id===g.id)?.memberIds.length,0)});
test("MA65 沒填卷宗名改預設世界",async()=>{worlds();await go("更新世界描述",{name:"",description:"下雨"});assert.notEqual(w.loadCharacterWorldGroups()[0].description,"下雨")});
test("MA66 模糊刪卷宗",async()=>{worlds();w.createCharacterWorldGroup("海島");const n=w.loadCharacterWorldGroups().length;await go("刪除世界卷宗",{name:"海"});assert.equal(w.loadCharacterWorldGroups().length,n)});
test("MA67 刪不存在關係",async()=>{const g=worlds();assert.equal((await go("刪除關係",{worldName:g.name,relationId:"不存在"})).success,false)});
test("MA68 重複新增關係",async()=>{worlds();const arg={worldName:"預設世界",fromCharacterName:"晴",toCharacterName:"晴天",label:"同事"};ok(await go("新增關係",arg));assert.doesNotMatch((await go("新增關係",arg)).data||"",/已新增/)});
test("MA69 同名世界",async()=>{worlds();assert.equal((await go("建立世界卷宗",{name:"海港"})).success,false)});
test("MA70 列出世界描述不提示截斷",async()=>{const g=worlds();w.updateCharacterWorldDescription(g.id,"字".repeat(80)+"不要改");assert.match(String((await go("列出世界卷宗")).data),/不要改|截斷|…/)});
test("對照 預設世界和跨界關係",async()=>{const g=worlds();w.moveCharacterToWorld("one",g.id);assert.equal((await go("刪除世界卷宗",{name:"預設世界"})).success,false);assert.equal((await go("新增關係",{worldName:"海港",fromCharacterName:"晴",toCharacterName:"晴天",label:"同事"})).success,false)});
function sessions(){
 ch.saveCharacters([a,{...b,name:"雨"}]);
 const group=chat.createGroupSession("晴天群",["one","two"]);const user=chat.createOrGetSession("one");chat.saveChatSessions([group,user]);stat.clearStatusRegionConfig(group.id);return {group,user};
}
const status={contract:"[狀態列]心情[/狀態列]",renderHtml:"<div>心情</div>",previewRaw:"心情=開心"};
test("MA71 私聊全域套到群聊讀取",async()=>{
 const {group}=sessions();stat.saveStatusRegionConfig(stat.GLOBAL_CHAT_STATUS_REGION_ID,{...status,mode:"custom",contract:"[狀態列]私聊約定[/狀態列]"});assert.equal(stat.getStatusRegionConfig(group.id,false).mode,"native");
 const r=await go("讀取線上狀態列",{sessionName:"晴天群"});ok(r);assert.doesNotMatch(r.data!,/私聊約定/);
});
test("MA72 私聊全域套到群聊預覽",async()=>{
 sessions();stat.saveStatusRegionConfig(stat.GLOBAL_CHAT_STATUS_REGION_ID,{...status,mode:"custom",previewRaw:"只在私聊"});let seen="";
 window.addEventListener("mascot-status-bar-preview",((e:any)=>{e.detail.handled=true;seen=e.detail.request.previewRaw}) as any,{once:true});
 await go("預覽線上狀態列",{sessionName:"晴天群"});assert.notEqual(seen,"只在私聊");
});
test("MA73 私聊名稱被群名搶先",async()=>{const {group}=sessions();ok(await go("寫線上狀態列",{sessionName:"晴",...status}));assert.equal(stat.hasOwnStatusRegionConfig(group.id),false)});
test("MA74 改聊天 CSS 改到群",async()=>{const {group}=sessions();ok(await go("覆寫CSS",{location:"chat_session",sessionName:"晴",css:"body{color:red}"}));assert.ok(!chat.loadChatSessions().find(t=>t.id===group.id)?.customCSS)});
test("MA75 有備註查不到原名",async()=>{const {user}=sessions();chat.saveChatSessions([{...user,alias:"朋友"}]);const r=await go("讀取CSS",{location:"chat_session",sessionName:"晴"});assert.equal(r.success,true,r.error)});
test("MA76 標籤次序反了",async()=>{sessions();assert.equal((await go("寫線上狀態列",{sessionName:"晴天群",...status,contract:"[/狀態列]資料[狀態列]"})).success,false)});
test("MA77 空白範例",async()=>{sessions();assert.equal((await go("寫線上狀態列",{sessionName:"晴天群",...status,previewRaw:"  "})).success,false)});
test("MA78 寫一次觸發兩次",async()=>{sessions();let n=0;const inc=()=>{n++};window.addEventListener(stat.STATUS_REGION_UPDATED_EVENT,inc);try{ok(await go("寫線上狀態列",{sessionName:"晴天群",...status}))}finally{window.removeEventListener(stat.STATUS_REGION_UPDATED_EVENT,inc)}assert.equal(n,1)});
test("MA79 邀請卡只有註解卻說可用",async()=>{assert.equal((await go("寫邀請見面卡片",{...status,renderHtml:'<html><body>邀請<!-- data-meeting-action="accept" data-meeting-action="decline" --></body></html>'})).success,false)});
test("MA80 覆寫回報長度",async()=>{const r=await go("覆寫CSS",{location:"calendar",css:"  a{}  "});assert.ok(r.data?.includes("3 字元"),r.data)});
const makeStory=()=>{ch.saveCharacters([a]);return story.createOrGetStorySession(a.id)};
const stArgs={kind:"status",sessionName:"晴",name:"晚安",prompt:"<story_status>晚</story_status>",preview:"晚",renderHtml:"<b>晚</b>"};
test("MA81 反向標籤劇情",async()=>{makeStory();assert.equal((await go("建立劇情方案",{...stArgs,name:"反向",prompt:"</story_status>晚<story_status>"})).success,false)});
test("MA82 只傳關閉說更新",async()=>{makeStory();const r=await go("更新劇情方案",{kind:"status",sessionName:"晴",activate:false});assert.equal(r.success,false,r.data)});
test("MA83 同毫秒劇情方案",async()=>{makeStory();const old=Date.now;Date.now=()=>1800000023456;try{for(const name of ["晚一","晚二"])ok(await go("建立劇情方案",{...stArgs,name}))}finally{Date.now=old}const x=story.loadStorySchemeRepository().statusSchemes.filter(v=>v.name.startsWith("晚"));assert.equal(new Set(x.map(v=>v.id)).size,2)});
test("MA84 同名主分線 CSS",async()=>{const main=makeStory();const branch=story.createOrGetStorySession(a.id,{branchId:"branch"});ok(await go("覆寫CSS",{location:"story",sessionName:"晴",css:"x{}"},ctx({storySessionId:main.id})));assert.notEqual(story.loadStorySessions().find(t=>t.id===branch.id)?.customCSS,"x{}")});
test("對照 線上契約缺標籤或群聊宏",async()=>{sessions();for(const contract of ["缺少",status.contract+"{{char}}"])assert.equal((await go("寫線上狀態列",{sessionName:"晴天群",...status,contract})).success,false)});
const make=(name:string)=>({...s.createPreset(name),prompts:["a","b"].map(identifier=>({name:identifier,identifier,role:"system",content:name+"規則",enabled:true,tags:["chat","text"]})),prompt_order:[{identifier:"b",enabled:true},{identifier:"a",enabled:false}]});
async function setup(){const p=make("雨");await s.savePresetsAsync([make("雨夜"),p] as any);return p.id}
const by=(name="雨")=>s.loadPresets().find(v=>v.name===name)!;
const add=async(extra:any={})=>go("新增預設條目",{presetId:await setup(),name:"規則三",content:"新內容",...extra});
const update=async(field:string,value:any,promptIndex=0)=>go("更新預設條目",{presetId:await setup(),promptIndex,field,value});
test("MA112 使用 tags 的通用預設",async()=>{await setup();assert.match(String((await go("列出預設")).data),/雨 — 通用型/)});
test("MA113 精確預設名稱",async()=>{await setup();assert.match(String((await go("讀取預設",{name:"雨"})).data),/name: 雨\n/)});
test("MA114 複製來源",async()=>{await setup();ok(await go("複製預設",{sourceName:"雨",newName:"副本"}));assert.equal(by("副本").prompts[0].content,"雨規則")});
test("MA115 截斷表情",async()=>{const p=make("雨");p.prompts[0].content="字".repeat(99)+"😀";await s.savePresetsAsync([p] as any);assert.doesNotMatch(String((await go("讀取預設",{name:"雨"})).data),/[\ud800-\udfff]/u)});
async function create(prompts:any[]){await setup();return go("建立劇情預設",{name:"新預設",prompts})}
for(const [id,name] of [["MA116","段落"],["MA117","◇ 核心記憶"]])test(id+" 同名 "+name,async()=>{const r=await create([{name,content:"甲"},{name,content:"乙"}]);if(r.success)assert.equal(new Set(by("新預設").prompts.map(p=>p.identifier)).size,2)});
test("MA118 非法佔位符",async()=>{const r=await create([{name:"◇ 記憶",content:"不可遺漏"}]);if(r.success)assert.equal(by("新預設").prompts[0].content,"不可遺漏")});
for(const [id,insertAfterIndex] of [["MA119",-1],["MA120",0.8],["MA121",2]] as const)test(id+" 無效插入位置",async()=>{assert.equal((await add({insertAfterIndex})).success,false)});
test("MA122 追加改變原本的順序",async()=>{ok(await add());assert.deepEqual(by().prompt_order?.slice(0,2).map(v=>v.identifier),["b","a"])});
test("MA123 小數索引假更新",async()=>{const r=await update("content","換",0.5);assert.ok(!r.success||by().prompts.some(p=>p.content==="換"))});
test("MA124 更新識別字",async()=>{ok(await update("identifier","new"));assert.ok(by().prompt_order?.some(v=>v.identifier==="new"&&!v.enabled))});
test("MA125 重複識別字",async()=>{assert.equal((await update("identifier","b")).success,false)});
test("MA126 未知 role",async()=>{assert.equal((await update("role","xyz")).success,false)});
test("MA127 改名衝突",async()=>{assert.equal((await go("更新預設資訊",{presetId:await setup(),name:"雨夜"})).success,false)});
test("MA128 讀取正則命中較長名稱",async()=>{s.saveRegexes([s.createRegexGroup("雨夜"),s.createRegexGroup("雨")]);assert.match(String((await go("讀取正則組",{name:"雨"})).data),/name: 雨\n/)});
async function regex(extra:any){s.saveRegexes([]);return go("建立正則組",{name:"雨",rules:[{scriptName:"替換",findRegex:"雨",replaceString:"夜",...extra}]})}
for(const [id,extra] of [["MA129",{}],["MA130",{tags:["group_chat","story"]}],["MA131",{tags:["offline"],findRegex:"("}],["MA132",{tags:["story"],minDepth:2,maxDepth:0}]] as const)test(id+" 正則檢查",async()=>assert.equal((await regex(extra)).success,false));
test("對照 正則 0 及新增後保留停用",async()=>{ok(await regex({tags:["chat","text"],maxDepth:0}));assert.equal(s.loadRegexes()[0].rules[0].maxDepth,0);ok(await add());assert.equal(by().prompt_order?.find(v=>v.identifier==="a")?.enabled,false)});
const diy={name:"圖示",id:"diy-test",size:"1x1",htmlString:"<b>圖</b>",mode:"code"};
const reset=()=>{widget.saveWidgets([]);widget.saveDIYTemplates([diy] as any)};
test("MA133 小數桌面",async()=>{reset();assert.equal((await go("檢視桌面佈局",{page:1.5})).success,false)});
for(const [id,page] of [["MA134",0],["MA135",-1],["MA136",1.8],["MA137",10]] as const)test(id+" 擺放桌面 "+page,async()=>{reset();const r=await go("擺放元件",{type:diy.id,page});assert.ok(!r.success||(Number.isInteger(page)&&page>=1&&page<=9&&widget.loadWidgets().some(w=>w.page===page)),r.data)});
for(const [id,page] of [["MA138",0],["MA139",-1],["MA140",1.8],["MA141",10]] as const)test(id+" 建立桌面 "+page,async()=>{reset();const r=await go("建立DIY元件",{...diy,page});ok(r);assert.doesNotMatch(r.data!,/已自動擺到/)});
test("MA142 圖片模式更新 HTML",async()=>{widget.saveDIYTemplates([{...diy,mode:"image"}] as any);const r=await go("更新DIY元件",{templateId:diy.id,htmlString:"<b>新</b>"});if(r.success)assert.equal(widget.loadDIYTemplates()[0].mode,"code")});
test("MA143 導航未註冊頁",async()=>{assert.equal((await go("導航",{page:"missing_door"})).success,false)});
for(const [id,pkg,action] of [["MA144","css_pack","追加CSS"],["MA145","preset_pack","建立預設"]])test(id+" 指引無相應工具",()=>{const p=m.MASCOT_TOOL_PACKAGES.find(v=>v.id===pkg)!;assert.ok(!m.buildMascotPackageSchemaPrompt(pkg).includes(action+"(")||p.subTools.some(t=>t.name===action))});
test("對照 頁碼 1 和 9，越界讀取與擺放",async()=>{reset();for(const page of [1,9])ok(await go("檢視桌面佈局",{page}));assert.equal((await go("檢視桌面佈局",{page:10})).success,false);ok(await go("擺放元件",{type:diy.id,page:9}));assert.equal(widget.loadWidgets().length,1)});
