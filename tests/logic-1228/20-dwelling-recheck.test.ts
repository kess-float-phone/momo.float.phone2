import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/dwelling-engine";
import * as db from "../../lib/dwelling-storage";
import * as img from "../../lib/dwelling-image";
import {readableItemPage as page} from "../../lib/dwelling-item-page";
import {mergeDwellingItems as merge} from "../../lib/dwelling-regenerate";
import {loadCrossAppItems} from "../../lib/cross-app-timeline";
import {REAL_WORLD_KEY} from "../../lib/real-world/types";
import {loadRecallStats} from "../../lib/memory-dynamics";
import {explainImageGenerationGap} from "../../lib/image-generation-service";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {kvSet,kvGet} from "../../lib/kv-db";
const item=(id:string)=>({id,name:"書信"+id,preview:"一張紙"});
const desk=(id="desk",items=[item(id+"1"),item(id+"2")])=>({id,label:"書桌",en:"table",icon:"🖋",position:"center",items});
const room=(id="room")=>({id,name:"臥室",en:"bed",description:"有風",furniture:[desk(),desk("lamp")]});
const home=():any=>({rooms:[room()]});
const lang=JSON.stringify(home());
const secret="這是我寄給你的藍色圍巾";
const charter="把船票夾在字典裡";
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
function rig(raw=lang){
 const c=createCharacter({name:"甲",persona:charter+"{{char}}習慣喝水。",personality:"慢熟但健談",tags:[],avatar:null} as any),b=createCharacter({name:"乙",persona:"種紫色茄子",tags:[],avatar:null} as any);
 saveCharacters([c,b]);const id=c.id;
 s.saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m",provider:"openai"} as any]);
 s.saveUserIdentities([{id:"u",name:"小滿",persona:""} as any]);
 const base={uid:"w1",key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:true,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100,preventRecursion:false};
 const entries=[base,{...base,uid:"w2",disable:true,content:"禁用番茄"},{...base,uid:"w3",key:"檸檬茶",constant:false,content:"黃茶杯在窗邊",scanDepth:1},{...base,uid:"w4",key:"格子襯衫",constant:false,content:"鐵線蓮開了"}];
 s.saveWorldBooks([{id:"room-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["room-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};
 return {id,b,c,say,mock,calls,go:(mode:e.DwellingRefreshMode='full',signal?:AbortSignal)=>e.generateDwellingLayout(id,mode,signal),explore:(name='信')=>e.generateItemHtml(id,'書房','桌',name,'一張紙'),core,drop,sent:(i=-1)=>calls.at(i).map((x:any)=>x.content).join("\n")};
}
test("對照 DW1、DW2 已用的同名家具不重覆套用、補號避開同桌有效 ID",()=>{
 const old=home(),n=home();n.rooms[0].furniture=[desk("desk",[item("desk_item_2"),{} as any])];
 const m=merge(old,n).rooms[0].furniture;
 assert.equal(new Set(m[0].items.map(i=>i.id)).size,2);assert.deepEqual(m[1].items,old.rooms[0].furniture[1].items);
});
test("對照 角色卡、世界書、記憶與探索名稱",async()=>{
 const r=rig("抽屜裡有回信。");await r.core("約好去海邊吃麵");const gone=r.say();chat.retractChatMessage(gone.id);
 const out=await r.explore("信封📝");assert.ok(out.html,out.error);const p=r.sent();
 for(const w of [charter,"慢熟但健談","藍莓格子襯衫","約好去海邊吃麵","信封📝"])assert.ok(p.includes(w),w);
 for(const w of ["禁用番茄",secret,"種紫色茄子"])assert.ok(!p.includes(w),w);
});
test("DH01 同一桌重用物品 ID",()=>{
 const next=home();next.rooms[0].furniture[0].items=[item("i"),item("i")];const m=merge(home(),next).rooms[0].furniture[0].items;assert.equal(new Set(m.map(i=>i.id)).size,m.length);
});
test("DH02 補號撞同房另一件家具",()=>{
 const next=home();next.rooms[0].furniture=[desk("desk",[{} as any]),desk("lamp",[item("desk_item_1")])];
 const arr=merge(home(),next).rooms[0].furniture.flatMap(f=>f.items.map(i=>i.id));assert.equal(new Set(arr).size,arr.length);
});
test("DH03 同一家具回傳兩次",()=>{
 const next=home();next.rooms[0].furniture=[desk("desk",[item("新")]),desk("desk",[item("重送")])];assert.equal(merge(home(),next).rooms[0].furniture[1].items[0].id,"lamp1");
});
test("DH04 不同房間同名同桌，更新錯房",()=>{
 const a=home();a.rooms.push(room("r2"));const b={rooms:[room("r2")]};b.rooms[0].furniture=[desk("unknown",[item("第二間")])];assert.equal(merge(a,b as any).rooms[0].furniture[0].items[0].id,"desk1");
});
test("DH05 物品更新缺欄卻清空原件",async()=>{
 const r=rig('{"rooms":[{"id":"room","furniture":[{"id":"desk"}]}]}');await db.saveDwellingLayout(r.id,home());const out=await r.go("items");
 if(out.layout)assert.equal(out.layout.rooms[0].furniture[0].items.length,2);
});
test("DH06 沒有任何匹配仍回成功",async()=>{
 const r=rig('{"rooms":[{"id":"else"}]}');await db.saveDwellingLayout(r.id,home());const out=await r.go("items");assert.equal(out.layout,null);
});
test("DH07 已中止仍發送",async()=>{
 const r=rig(),c=new AbortController();c.abort();await r.go("full",c.signal);assert.equal(r.calls.length,0);
});
test("DH08 沒有有效綁定改送第一個模型",async()=>{
 const r=rig();const cfg=s.loadBindingConfig();cfg.globalDefaults.apiConfigId="deleted";s.saveBindingConfig(cfg);await r.go();assert.equal(r.calls.length,0);
});
test("DH09 主題僅在探索物品上的世界書",async()=>{
 const r=rig("紙上的字。");await r.explore("檸檬茶");assert.ok(r.sent().includes("檸檬茶"));assert.ok(r.sent().includes("黃茶杯在窗邊"));
});
test("DH10 預覽和實際整理不同",async()=>{
 const r=rig(),p=await e.previewDwellingPromptPayload(r.id,"items");await r.go("items");const line="dwelling_layout_full_instruction";assert.equal(JSON.stringify(p.messages).includes(line),r.sent().includes(line));
});
test("DH11 角色刪掉仍回傳房間",async()=>{
 const r=rig();r.mock.reply=async()=>{await r.drop();return lang};const out=await r.go();assert.equal(r.calls.length,1);assert.equal(out.layout,null);
});
test("DH12 角色刪掉仍回傳物件詳情",async()=>{
 const r=rig();r.mock.reply=async()=>{await r.drop();return "船票上的文字。"};const out=await r.explore();assert.equal(out.html,null);
});
test("DH13 收回前抓到的私聊還是發出",async()=>{
 const r=rig("紙上的字。"),msg=r.say();const p=r.explore();assert.equal(r.calls.length,0);chat.retractChatMessage(msg.id);await p;assert.ok(!r.sent().includes(secret));
});
test("DH14 生成前關閉私聊",async()=>{
 const r=rig("紙上的字。");r.say();const p=r.explore();assert.equal(r.calls.length,0);const cfg=loadMemoryConfig();saveMemoryConfig({...cfg,shortTermAllowedSources:{...cfg.shortTermAllowedSources,chat:false}});await p;assert.ok(!r.sent().includes(secret));
});
test("DH15 棲所讀取手機時區而非設定時區",async()=>{
 const r=rig(),old=kvGet(REAL_WORLD_KEY);kvSet(REAL_WORLD_KEY,JSON.stringify({user:{timeZone:"America/New_York"}}));
 try{await db.saveDwellingLayout(r.id,home());db.readDwellingLayoutCache(r.id)!.updatedAt="2024-02-29T16:01:00.000Z";await r.go("items");assert.match(r.sent(),/房屋佈局 2024-02-29 11:01/)}
 finally{kvSet(REAL_WORLD_KEY,old??"{}")}
});
test("DH16 刪角色後仍留整間房",async()=>{
 const r=rig();await db.saveDwellingLayout(r.id,home());await r.drop();assert.equal((await db.listDwellingLayouts()).some(x=>x.characterId===r.id),false);
});
test("DH17 刪角色後仍留探索資料",async()=>{
 const r=rig();await db.saveItemHtml(r.id,"r","i",secret);await r.drop();assert.deepEqual(db.loadAllItemHtmlForChar(r.id,{rooms:[{...room("r"),furniture:[desk("d",[item("i")])]}]} as any),{});
});
test("DH18 探索物品 ID 組合撞號",async()=>{
 await db.saveItemHtml("char","hall_east","letter","甲的紙條");await db.saveItemHtml("char","hall","east_letter","乙的照片");assert.equal(db.readItemHtmlCache("char","hall_east","letter"),"甲的紙條");
});
test("DH19 讀同前綴的另一人",async()=>{
 await db.saveItemHtml("a_b","r","i",secret);assert.ok(!Object.values(db.loadAllItemHtmlForChar("a",{rooms:[{...room("b_r"),furniture:[desk("d",[item("i")])]}]} as any)).includes(secret));
});
test("DH20 清掉同前綴的另一人",async()=>{
 await db.saveItemHtml("c_d","r","i",secret);await db.clearDwellingData("c");assert.equal(db.readItemHtmlCache("c_d","r","i"),secret);
});
test("對照 跨年、閏日、跨月、跨週與時間窗",async()=>{
 const r=rig();await db.saveDwellingLayout(r.id,home());const ref=db.readDwellingLayoutCache(r.id)!;
 for(const [at,expect] of [["2024-02-29T15:59Z","2024-02-29 23:59"],["2024-02-29T16:00Z","2024-03-01 00:00"],["2023-12-31T16:00Z","2024-01-01 00:00"]]){
 assert.ok(e.formatDwellingContext(home(),at,{timestampOptions:{timeZone:"Asia/Taipei"}}).includes(expect));ref.updatedAt=at;const list=(off:number)=>loadCrossAppItems(r.id,{userName:"小滿",enabled:{dwelling:true},nowMs:Date.parse(at)+off});
 assert.deepEqual([-1,0,3*86400000,3*86400000+1].map(x=>list(x).length),[0,1,1,0]);
 }
});
test("對照 不合格 JSON、空清單、截斷純文字與空白擋下",async()=>{
 for(const raw of ["  ","?","{}",'{"rooms":[]}']){const r=rig(raw);const out=await r.go();assert.equal(out.layout,null);assert.ok(out.error)}
 const r=rig("半截");r.mock.finish="length";assert.equal((await r.explore()).html,null);
 assert.equal(page("  \r\n"),null);assert.ok(page("<section>內容</section>"));
});
for(const [k,name,edit,valid] of [
 ["DH21","空房殼", (l:any)=>l.rooms=[{}],(l:any)=>!!l.rooms[0].name],
 ["DH22","房名全空白",(l:any)=>l.rooms[0].name="  \n　 ",(l:any)=>!!l.rooms[0].name.trim()],
 ["DH23","房間 ID 重覆",(l:any)=>l.rooms.push(room()),(l:any)=>new Set(l.rooms.map((r:any)=>r.id)).size===2],
 ["DH24","物品為 null",(l:any)=>l.rooms[0].furniture[0].items[0]=null,(l:any)=>l.rooms[0].furniture[0].items.every(Boolean)],
 ["DH25","兩張家具同 ID",(l:any)=>l.rooms[0].furniture[1].id="desk",(l:any)=>new Set(l.rooms[0].furniture.map((r:any)=>r.id)).size===2],
 ["DH26","空白物件編號",(l:any)=>l.rooms[0].furniture[0].items[0].id=" ",(l:any)=>!!l.rooms[0].furniture[0].items[0].id.trim()],
 ["DH27","兩個標註完全重疊",(l:any)=>l.rooms[0].furniture.forEach((f:any)=>f.marker={x:.3,y:.5}),(l:any)=>new Set(l.rooms[0].furniture.map((f:any)=>JSON.stringify(e.resolveFurnitureMarker(f)))).size===2],
 ["DH28","家具英名截壞表情",(l:any)=>l.rooms[0].furniture[0].en="a".repeat(23)+"🐦",(l:any)=>!/[\ud800-\udfff]/u.test(l.rooms[0].furniture[0].en)],
 ["DH29","房間數據含本機圖片 ID",(l:any)=>l.rooms[0].imageAssetId="media-store://old",(l:any)=>!l.rooms[0].imageAssetId],
 ["DH30","6 件家具",(l:any)=>l.rooms[0].furniture.push(...[1,2,3,4].map(x=>desk("f"+x))),(l:any)=>l.rooms[0].furniture.length<=5],
 ["DH31","5 件物品",(l:any)=>l.rooms[0].furniture[0].items.push(...["i","j","k"].map(item)),(l:any)=>l.rooms[0].furniture[0].items.length<=4],
] as const)test(k+" "+name,async()=>{
 const l=home();edit(l);const r=rig(JSON.stringify(l)),out=await r.go();assert.equal(!out.layout||valid(out.layout),true);
});
test("對照 有效上限與座標邊界，無效座標回九宮格，數字文字保留",async()=>{
 const l=home();l.rooms[0].furniture=Array.from({length:5},(_,i)=>({...desk("x"+i,["1","2","3","4"].map(x=>item(i+x))),marker:[{x:-1.5,y:0},{x:.92,y:.82},{x:2,y:3},{x:"１",y:"1,000"},{x:.5,y:.7}][i]}));
 const out=await rig(JSON.stringify(l)).go(),fs=out.layout!.rooms[0].furniture;
 assert.deepEqual(fs.map(f=>f.marker),[{x:.08,y:.24},{x:.92,y:.82},{x:.92,y:.82},undefined,{x:.5,y:.7}]);assert.equal(fs.length,5);assert.ok(fs.every(f=>f.items.length===4));
 for(const q of ["0","-8","3.5","2,000","３４","🐦","字".repeat(12000),"Ａ\nＢ"])assert.equal(page(" \n"+q+" "),q);
});
test("DH32 未閉合推理段取出草稿 JSON",async()=>{
 const r=rig("<think>草稿\n"+lang);r.mock.finish="length";const out=await r.go();assert.equal(out.layout,null);
});
for(const [k,raw] of [["DH33","<div><div>內層</div>外層未完"],["DH34","<article>第一頁</article><article>第二頁未完"],["DH35","<p>這封信還沒寫完"],["DH36","<style>p{color:red}</style>"],["DH37","<!-- 還沒收到正文 -->"],["DH38","<html><body></body></html>"]])test(k+" 沒有完整可見內容仍成功",async()=>{
 const r=rig(raw);r.mock.finish="length";assert.equal((await r.explore()).html,null);
});
test("DH39 只有行內強調，首句消失",()=>{
 assert.ok(page("最初寫著<b>快回家</b>")?.includes("最初寫著"));
});
test("DH40 物品只有收尾程式碼圍欄",()=>{
 assert.ok(page("<article>票根</article>\n"+"```")?.includes("票根"));
});
test("DH41 探索未完成就算記憶使用",async()=>{
 const r=rig(""),createdAt=new Date(Date.now()-30000).toISOString();r.say("我記得那條藍色圍巾");
 await saveMemoryEntry({id:"mm"+r.id,characterId:r.id,sourceApp:"chat",type:"long_term",content:"小滿記得那條藍色圍巾",importance:1,createdAt,updatedAt:createdAt} as any);
 await e.previewDwellingPromptPayload(r.id,"explore");assert.equal(Object.keys(loadRecallStats(r.id)).length,0);const out=await r.explore();assert.equal(out.html,null);assert.equal(Object.keys(loadRecallStats(r.id)).length,0);
});
function picture(id:string,enabled=true){
 const base={...s.DEFAULT_IMAGE_GENERATION_SETTINGS,enabled,apiKey:"stub",model:"test",baseUrl:"https://example.invalid/v1",requestMode:"direct"};
 s.saveImageGenerationSettings({...base,openaiPresets:[{...base,id:"ok",name:"有"},{...base,id:"bad",apiKey:"",name:"空"}],activeOpenAiPresetId:"ok",characterReferences:{[id]:{enabled:true,featurePrompt:"紫色雙馬尾"}}} as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults.imageConfigId="openai:ok";s.saveBindingConfig(cfg);db.saveDwellingImageEnabled(true);
}
test("DH42 關閉時嘗試一次就卡在生成中",async()=>{
 const {id}=rig();picture(id,false);const res=await img.generateDwellingRoomImage(id,room() as any);assert.equal(res.error,"生圖未開啟");assert.equal(img.isDwellingRoomImageGenerating(id,"room"),false);
});
test("DH43 重開仍回舊錯誤",async()=>{
 const {id}=rig();picture(id,false);await img.generateDwellingRoomImage(id,room() as any);picture(id);let sent=0;globalThis.fetch=async()=>{sent++;throw Error("離線")};await img.generateDwellingRoomImage(id,room() as any);assert.equal(sent,1);
});
test("DH44 角色外觀進了無人房間圖請求",async()=>{
 const {id}=rig();picture(id);let prompt="";globalThis.fetch=async(url,init)=>{prompt=JSON.parse(String(init?.body)).prompt;throw Error("測試攔截")};
 await img.generateDwellingRoomImage(id,room() as any);assert.match(prompt,/臥室/);assert.doesNotMatch(prompt,/紫色雙馬尾/);
});
test("DH45 影像頁有有效預設但棲所說沒有",()=>{
 const {id}=rig();picture(id);const cfg=s.loadBindingConfig();cfg.globalDefaults.imageConfigId="openai:bad";s.saveBindingConfig(cfg);assert.equal(explainImageGenerationGap(id,"dwelling"),null);assert.ok(img.getDwellingImageAvailability(id).configured);
});
test("對照 並發房圖共用一次、停止、關閉後清除生成狀態",async()=>{
 const {id}=rig();picture(id);let sent=0;globalThis.fetch=async(url,init)=>{sent++;return await new Promise<Response>((_,reject)=>init?.signal?.addEventListener("abort",()=>reject(Error("已停止"))))};
 const r=room("one") as any;const p=img.generateDwellingRoomImage(id,r),q=img.generateDwellingRoomImage(id,r);img.cancelDwellingRoomImage(id,"one");const out=await Promise.all([p,q]);assert.equal(sent,1);assert.ok(out.every(v=>v.error===img.DWELLING_IMAGE_CANCELED_ERROR));assert.equal(img.isDwellingRoomImageGenerating(id,"one"),false);
});

test("HZ01 物品回空物件不應把舊物品洗掉",()=>{
 const n=home();n.rooms[0].furniture[0].items=[{}];assert.equal(merge(home(),n).rooms[0].furniture[0].items[0].name,"書信desk1");
});
test("HZ02 物品列是空陣列不應把舊物品洗掉",()=>{
 const n=home();n.rooms[0].furniture[0].items=[[]];assert.equal(merge(home(),n).rooms[0].furniture[0].items[0].name,"書信desk1");
});
test("HZ03 物品真的空陣列可清空",()=>{
 const n=home();n.rooms[0].furniture[0].items=[];assert.deepEqual(merge(home(),n).rooms[0].furniture[0].items,[]);
});
