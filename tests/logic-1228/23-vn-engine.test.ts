import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/vn-engine";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {kvSet,kvGet} from "../../lib/kv-db";
import * as db from "../../lib/vn-storage";
import * as asset from "../../lib/vn-asset-storage";
import {loadNativeTimeline,prepareGroupShortTermContext} from "../../lib/short-term-assembler";
import {packageUserInput} from "../../lib/vn-parser";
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
 s.saveWorldBooks([{id:"vn-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["vn-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};


 const vs=db.createOrGetVnSession(id);db.startNewChapter(vs.id,"雨夜");
 const push=(text="你會來嗎？",role="user")=>db.pushVnMessage({role,rawContent:packageUserInput(text,"dialogue",{speaker:role==="user"?"小滿":"甲"}),chapterIndex:0,sessionId:vs.id} as any);
 const read=()=>db.loadVnMessages(vs.id);
 const write=(history=read())=>e.generateVnCompletion(id,history);
 const preview=(history=read())=>e.previewVnPromptPayload(id,history);
 const sum=(history=read())=>e.summarizeVnChapter(id,history);
 const archive=(summary:string)=>{db.archiveChapter(vs.id,0);db.updateChapterSummary(vs.id,0,summary)};
 return {id,b,c,say,mock,calls,core,drop,vs,push,read,write,preview,sum,archive,sent:(i=-1)=>calls.at(i).map((x:any)=>x.content).join("\n")};
}
test.before(async()=>{await s.ensureSettingsStorageHydrated();await db.hydrateVnStorage()});
const ok='<content><scene>甲|"會去。"</scene></content>';
test("對照 角色卡、世界書、預覽與核心記憶",async()=>{
 const r=rig(ok);r.push("檸檬茶");await r.core("每週五去河堤慢跑");
 const x=await r.preview();const out=await r.write();assert.equal(out.frames[0].speaker,"甲");assert.equal(r.calls.length,1);
 for(const sent of [r.sent(),JSON.stringify(x.messages)]){
 for(const t of [charter,"慢熟但健談","藍莓格子襯衫","每週五去河堤慢跑","甲送給小滿的麵包"])assert.ok(sent.includes(t),t);
 for(const t of ["禁用番茄","背後的小島","只給記憶的褐色背包","只給私聊的白玫瑰","種紫色茄子","【當前節拍】"])assert.ok(!sent.includes(t),t)}
});
test("對照 有節拍、同名改名、跨角色隔離和編號",async()=>{
 const r=rig(ok);db.updateChapterBeats(r.vs.id,0,[{id:"j",title:"站在天台",description:"不要淋雨"}]);asset.addBuiltinVnScene(r.id,"builtin:vn/cafe","窗邊的雪");asset.addBuiltinVnScene(r.b.id,"builtin:vn/cafe","街角的招牌");r.push();
 await r.write();assert.match(r.sent(),/站在天台：不要淋雨/);assert.match(r.sent(),/窗邊的雪/);assert.doesNotMatch(r.sent(),/街角的招牌/);
});
test("對照 正常總結及跨 App 的虛構標籤",async()=>{
 const r=rig("<summary>週末搭校車</summary>");r.push();r.push("去搭校車","assistant");const h=r.read();h[1]={...h[1],rawContent:h[1].rawContent.replace("</content>","<options>「去逛夜市」</options></content>")};
 const t=await r.sum(h);assert.equal(t,"週末搭校車");assert.ok(!r.sent().includes("夜市"));r.archive(t);
 const got=loadNativeTimeline(r.id).find(x=>x.sourceApp==="vn");assert.ok(got?.content.includes("不是真的發生"));assert.ok(!loadNativeTimeline(r.b.id).some(x=>x.content.includes(t)));
 r.mock.finish="length";await assert.rejects(r.sum());
});
test("VN76 只含空 scene 也通過生成",async()=>{const r=rig("<content><scene></scene></content>");await assert.rejects(r.write())});
test("VN77 模型回空台詞仍成功",async()=>{const r=rig('<content><scene>甲|""</scene></content>');await assert.rejects(r.write())});
test("VN78 模型只給選項，原始標籤變劇情",async()=>{const r=rig('<content><options>"答應"|"不答應"</options></content>');const x=await r.write();assert.equal(x.frames.length,0)});
test("VN79 思考標記未結束",async()=>{const r=rig("<think>推理私稿");const x=await r.write().catch(()=>null);assert.ok(!x?.frames.some(f=>f.text.includes("私稿")))});
test("VN80 內心變正文",async()=>{const r=rig("<content><scene>[內心]其實我想拒絕[/內心]\n甲|\"好的\"</scene></content>");const x=await r.write();assert.ok(!x.frames.some(f=>f.text.includes("其實我想拒絕")))});
test("VN81 好感度變台詞",async()=>{const r=rig("<content><scene>甲|\"好的\"\n[好感度:99]</scene></content>");const x=await r.write();assert.ok(!x.frames.some(f=>f.text.includes("好感度")))});
test("VN82 摘要標籤變旁白",async()=>{const r=rig("<content><scene><summary>內部摘要</summary>\n甲|\"收到\"</scene></content>");const x=await r.write();assert.ok(!x.frames.some(f=>f.text.includes("內部摘要")))});
test("VN83 空總結通過",async()=>{const r=rig("<summary> \n </summary>");r.push();await assert.rejects(r.sum())});
test("VN84 摘要把未選選項帶進記憶",async()=>{const r=rig("<summary>轉頭</summary><options>答應了求婚</options>");r.push("我拒絕了");const v=await r.sum();r.archive(v);assert.ok(!loadNativeTimeline(r.id).some(x=>x.content.includes("答應了求婚")))});
test("對照 完整推理不在摘要",async()=>{const r=rig("<think>內部推演</think><summary>轉頭</summary>");r.push();const v=await r.sum();assert.ok(!v.includes("內部推演"))});
test("VN86 新增摘要超過預設字數",async()=>{const r=rig("花".repeat(260));r.push();const v=await r.sum().catch(()=>"");assert.ok(v.length<=200)});
test("VN87 選項夾帶空白未排除",async()=>{const r=rig();const m=r.push("走","assistant");await r.sum([{...m,rawContent:'<scene>雨</scene><options >未選的暗號</options>'}]);assert.ok(!r.sent().includes("未選的暗號"))});
test("VN88 摘要把相鄰場景黏在一起",async()=>{const r=rig();const m=r.push("走","assistant");await r.sum([{...m,rawContent:"<scene>我不答應</scene><scene>搬家了</scene>"}]);assert.ok(!r.sent().includes("我不答應搬家了"))});
test("VN89 摘要以代碼看使用者字面輸入",async()=>{const r=rig();r.push("3 < 5 & 5 > 4");await r.sum();assert.ok(r.sent().includes("3 < 5 & 5 > 4"))});
test("VN90 解除世界書綁定仍送出",async()=>{const r=rig();r.push();const p=r.write();const c=s.loadBindingConfig();c.globalDefaults.worldBookIds=[];s.saveBindingConfig(c);assert.equal(r.calls.length,0);await p;await r.write();assert.ok(!r.sent().includes("藍莓格子襯衫"));assert.ok(!r.sent(-2).includes("藍莓格子襯衫"))});
test("VN91 生成前已刪的原句依然送出",async()=>{const r=rig();const m=r.push(secret);const p=r.write();db.deleteVnMessage(m.id);assert.equal(r.calls.length,0);await p;assert.ok(!r.sent().includes(secret))});
test("VN92 故意錯配另一角色的歷史",async()=>{const r=rig();const m=r.push(secret);await e.generateVnCompletion(r.b.id,[m]).catch(()=>{});assert.ok(!r.calls.length||!r.sent().includes(secret))});
test("VN93 刪角後仍可總結舊故事",async()=>{const r=rig();r.push(secret);await r.drop();await r.sum().catch(()=>{});assert.ok(!r.calls.length||!r.sent().includes(secret))});
test("VN94 刪除角色與記憶後仍可取回漫卷投影",async()=>{const r=rig();r.push(secret);r.archive(secret);await r.drop();assert.equal(db.loadVnProjectionEntries(r.id).length,0)});
test("VN95 刪角後仍有分鏡及素材",async()=>{const r=rig();r.push(secret);asset.addBuiltinVnScene(r.id,"builtin:vn/platform");await r.drop();assert.deepEqual([r.read().length,asset.loadVnScenes(r.id).length],[0,0])});
test("VN96 候選選項讓世界書誤啟用",async()=>{const r=rig();const m=r.push("算了","assistant"),u=r.push("我選白開水");const books=s.loadWorldBooks();for(const t of books[0].entries)if(t.key==="檸檬茶")t.scanDepth=5;s.saveWorldBooks(books);
 await r.write([{...m,rawContent:'<content><scene>今天喝什麼</scene><options>"花茶"|"白開水"</options></content>'},u]);assert.ok(!r.sent().includes("黃茶杯在窗邊"),"對照花茶");await r.write([{...m,rawContent:'<content><scene>今天喝什麼</scene><options>"檸檬茶"|"白開水"</options></content>'},u]);assert.ok(!r.sent().includes("黃茶杯在窗邊"))});
test("VN97 記憶把拒絕改成接受",async()=>{const r=rig("小滿答應一起去搬家");r.push("我拒絕一起搬家");const t=await r.sum();assert.ok(r.sent().includes("拒絕"));r.archive(t);assert.ok(!loadNativeTimeline(r.id).some(x=>x.content.includes("答應一起去搬家")))});
test("VN98 場景取名暫無後成了空清單",async()=>{const r=rig();asset.addBuiltinVnScene(r.id,"builtin:vn/cafe","暫無");r.push();await r.write();assert.ok(!r.sent().includes("目前沒有場景"))});
test("VN99 上一章重寫卻帶入最新章節拍",async()=>{const r=rig();const m=r.push("出門");r.archive("走到門口");db.startNewChapter(r.vs.id,"下一章");db.updateChapterBeats(r.vs.id,1,[{id:"b",title:"二十年後重逢"}]);await r.write([m]);assert.ok(!r.sent().includes("二十年後重逢"))});
test("對照 群組沒讀到私人漫卷",async()=>{const r=rig();r.push(secret);r.archive(secret);assert.ok(!JSON.stringify(prepareGroupShortTermContext([r.id,r.b.id],[],{userName:"小滿"}).unifiedRecentItems).includes(secret))});
for(const [id,depth,via] of [["VN101",1,"write"],["VN102",1,"preview"],["VN103",5,"write"]] as const)test("對照 "+id+" 檸檬茶在最後一次發言 "+depth+" "+via,async()=>{
 const r=rig(ok);r.push("檸檬茶");const books=s.loadWorldBooks();for(const t of books[0].entries)if(t.key==="檸檬茶")t.scanDepth=depth;s.saveWorldBooks(books);
 const got=via==="preview"?JSON.stringify((await r.preview()).messages):(await r.write(),r.sent());assert.ok(got.includes("黃茶杯在窗邊"));
});
for(const [id,via] of [["VN104","write"],["VN105","preview"]] as const)test("對照 "+id+" 有核心記憶時 最後一次發言 "+via,async()=>{
 const r=rig(ok);r.push("檸檬茶");await r.core("每週五去河堤慢跑");
 const got=via==="preview"?JSON.stringify((await r.preview()).messages):(await r.write(),r.sent());assert.ok(got.includes("黃茶杯在窗邊"));
});
function cutHistory(r:ReturnType<typeof rig>,rawContent:string){
 const m=r.push("首句"),at=Date.now()-100000;
 saveMemoryConfig({...loadMemoryConfig(),shortTermTokenBudget:24000,skipSummarizedRaw:true});
 return Array.from({length:501},(_,i)=>({...m,id:"m"+i,createdAt:new Date(at+i).toISOString(),rawContent:i===0?rawContent:packageUserInput("接下來"+i,"dialogue",{speaker:"小滿"})}));
}
test("VN170 舊旁白被說成說出口的話",async()=>{const r=rig();const h=cutHistory(r,packageUserInput("轉身回家","narration"));await r.write(h);const text=r.sent();assert.ok(text.includes("轉身回家"),"應有前文");assert.doesNotMatch(text,/小滿說：「[^\n]*轉身回家/)});
test("VN171 純切景被說成台詞",async()=>{const r=rig();const h=cutHistory(r,'<content><scene bg="風雪高原"></scene></content>');await r.write(h);assert.doesNotMatch(r.sent(),/小滿說：「[^\n]*風雪高原/)});
test("VN172 不同長度時，中段最新撤銷約定不見",async()=>{const r=rig();const h=cutHistory(r,packageUserInput("我答應參加聚會。"+"等".repeat(90)+"我取消原訂聚會。"+"想".repeat(100),"dialogue",{speaker:"小滿"}));await r.write(h);assert.ok(r.sent().includes("答應參加聚會"),"舊承諾出現");assert.ok(r.sent().includes("取消原訂聚會"))});
test("對照 自訂最近十句 10 與 11",async()=>{const r=rig();saveMemoryConfig({...loadMemoryConfig(),skipSummarizedRaw:false,contextMessageLimit:10});r.push("灰色鉛筆");for(let i=0;i<9;i++)r.push("畫畫"+i);await r.write();assert.ok(r.sent().includes("灰色鉛筆"));r.push("下一句");await r.write();assert.ok(!r.sent().includes("灰色鉛筆"))});
