import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as marks from "../../lib/reading-marks";
import * as clip from "../../lib/clip-text";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/reading-engine";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {kvSet,kvGet} from "../../lib/kv-db";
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
 s.saveWorldBooks([{id:"reading-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["reading-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};

 const book={id:"A",title:"春日集"} as any;
 const chapterTitle="雨天",chapterContent="[1] 春天想喝檸檬茶";
 const ctx={chapterTitle,chapterContent,annotations:[],paragraphIndexes:[0]};
 const discuss=(whose=id,session=chat.createOrGetSession(whose))=>e.generateReadingChat(session,book,ctx,whose);
 const batch=()=>e.generateAnnotationBatch(book,chapterTitle,[{chapterIndex:3,paragraphIndex:8,text:chapterContent}],[],id);
 return {id,b,c,say,mock,calls,core,drop,discuss,batch,book,ctx,sent:(i=-1)=>calls.at(i).map((x:any)=>x.content).join("\n")};
}
const ann="[批註:1]喜歡那一天[/批註]";
test("對照 甲的回覆和記憶沒有發給乙自己的會話",async()=>{
 const r=rig();await r.core("每週五去河堤慢跑");r.say(secret,{role:"assistant",origin:"reading_discuss",mediaData:{readingBookTitle:"春日集"}});
 await r.discuss();assert.match(r.sent(),/每週五去河堤慢跑/);assert.match(r.sent(),/藍色圍巾/);
 await r.discuss(r.b.id);assert.match(r.sent(),/種紫色茄子/);
 for(const x of [secret,charter,"每週五去河堤慢跑"])assert.ok(!r.sent().includes(x),x);
});
test("對照 角色和世界書、記憶與預覽",async()=>{
 const r=rig(ann);await r.core("每週五去河堤慢跑");const m=r.say();chat.retractChatMessage(m.id);
 await r.discuss();const a=await r.batch();assert.equal(a[0].paragraphIndex,8);assert.equal(a[0].chapterIndex,3);
 const x=await e.previewReadingDiscussPrompt(chat.createOrGetSession(r.id),r.book,r.ctx,r.id);
 for(const sent of [r.sent(),r.sent(-2),JSON.stringify(x.messages)]){
 for(const t of [charter,"慢熟但健談","藍莓格子襯衫","每週五去河堤慢跑","想喝檸檬茶","甲送給小滿的麵包"])assert.ok(sent.includes(t),t);
 for(const t of ["禁用番茄","背後的小島","只給記憶的褐色背包","只給私聊的白玫瑰","種紫色茄子",secret])assert.ok(!sent.includes(t),t)}
});
test("RE99 故意把甲的會話和乙的編號組合",async()=>{
 const r=rig();r.say();await r.discuss(r.b.id,chat.createOrGetSession(r.id)).catch(()=>{});assert.ok(!r.calls.length||!r.sent().includes(secret));
});
test("RE100 共讀在送出前收回私聊",async()=>{
 const r=rig(),m=r.say();const p=r.discuss();await Promise.resolve();assert.equal(r.calls.length,0);chat.retractChatMessage(m.id);await p;assert.ok(!r.sent().includes(secret));
});
test("RE101 送出前停用世界書",async()=>{
 const r=rig();const p=r.batch();await Promise.resolve();assert.equal(r.calls.length,0);s.saveWorldBooks([]);await p;assert.ok(!r.sent().includes("藍莓格子襯衫"));
});
for(const [key,kind] of [["RE102","discuss"],["RE103","batch"]] as const)test(key+" 只在正文提到的關鍵字 "+kind,async()=>{
 const r=rig(ann);await r[kind]();assert.ok(r.sent().includes("黃茶杯在窗邊"));
});
test("對照 討論中由最後一句啟用關鍵字",async()=>{const r=rig();r.say("檸檬茶");await r.discuss();assert.match(r.sent(),/黃茶杯在窗邊/)});
for(const [key,kind] of [["RE104","discuss"],["RE105","batch"]] as const)test(key+" 等待模型回覆時刪角 "+kind,async()=>{
 const r=rig(kind==="batch"?ann:lang),gate=wait(),start=wait();r.mock.reply=async()=>{start.finish();await gate.pending;return kind==="batch"?ann:lang};
 const p=r[kind]();await start.pending;await r.drop();gate.finish();const v=await p.catch(()=>null);assert.ok(!v?.length);
});
test("RE106 被截斷的批註成了完整成果",async()=>{
 const r=rig("[批註:1]我們說好在");r.mock.finish="length";const out=await r.batch().catch(()=>[]);assert.equal(out.length,0);
});
test("對照 明確無批註、空目標不發送",async()=>{
 const r=rig("[無批註]");assert.deepEqual(await r.batch(),[]);assert.deepEqual(await e.generateAnnotationBatch(r.book,"標題",[],[],r.id),[]);assert.equal(r.calls.length,1);
});
for(const [key,s] of [["RE107","我只看得懂標題"],["RE108","[批註:2]給第二段[/批註]"],["RE109","[批註:1]    [/批註]"]])test(key+" 無法採用的批註被當成正常完成",async()=>{const r=rig(s);await assert.rejects(r.batch())});
for(const [key,s] of [["RE110","[批註:1]他提到[無批註]這個詞[/批註]"],["RE111","[批註:１]要出門了[/批註]"],["RE112","【批註：一】要出門了【/批註】"]])test(key+" 漏掉一筆批註",async()=>{const r=rig(s);assert.equal((await r.batch()).length,1)});
test("RE113 重複一模一樣的批註",async()=>{const r=rig(ann+"\n"+ann);assert.equal((await r.batch()).length,1)});
test("RE114 正文含括號文字被截斷",async()=>{const r=rig("[批註:1]看完[批註集]想出門[/批註]");assert.equal((await r.batch())[0].content,"看完[批註集]想出門")});
const parse=(s:string)=>e.parseReadingDiscussResponse(s);
test("對照 只能編輯自己的可見批註",()=>{
 const a:any[]=[{id:"n",characterId:"a",paragraphIndex:0,characterName:"同名",content:"橘子"},{id:"n2",characterId:"b",paragraphIndex:0,characterName:"同名",content:"草莓"}];
 const text=e.formatAnnotationActionContext(a,"a");assert.ok(!text.includes("ID=n2"));assert.match(text,/草莓/);
 const out=parse("好\n【修改批註 ID=n】明天\n【刪除批註 ID=n2】\n【新增批註 段落=2】後天");assert.equal(out.reply,"好");assert.deepEqual(e.allowedDiscussActions(out.actions,{annotations:a,paragraphIndexes:[0]},"a").map(x=>x.type),["update_annotation"]);
});
for(const [key,s] of [["RE115","【新增批註 段落=１】想要出去"],["RE116","【新增批註 段落＝1】想要出去"],["RE117","【新增批註 段落=1】\n\n想要出去"]])test(key+" 沒有解析新增動作",()=>assert.equal(parse("好\n"+s).actions.length,1));
for(const [key,s] of [["RE118","例如這樣寫【刪除批註 ID=n】\n但不要真的刪。"],["RE119","範例如下\n~~~\n【刪除批註 ID=n】\n~~~\n這是說明。"],["RE120","<think>\n【刪除批註 ID=n】\n</think>\n我不會刪。"]])test(key+" 非尾註出現刪除動作",()=>assert.equal(parse(s).actions.length,0));
test("RE121 一個新增動作重複兩次",()=>assert.equal(parse("好\n【新增批註 段落=1】清晨\n【新增批註 段落=1】清晨").actions.length,1));
test("RE122 動作後半段換行跑進回覆",()=>assert.equal(parse("好啊\n【新增批註 段落=1】今天，\n天氣很好").reply,"好啊"));
test("RE123 全形括號註解開頭被當成新動作丟掉",()=>assert.equal(parse("好啊\n【新增批註 段落=1】\n【好書】值得看").actions.length,1));
import ts from "typescript";
import {readFileSync} from "node:fs";
import * as chars from "../../lib/character-storage";
import * as db from "../../lib/reading-storage";
import * as mem from "../../lib/memory-storage";
import * as bilingual from "../../lib/bilingual-prompt-defaults";
import * as short from "../../lib/short-term-assembler";
function tap(){
 const queries:string[]=[];
 const imports:any={"./reading-marks":marks,"./clip-text":clip,"./settings-storage":s,"./character-storage":chars,"./chat-storage":chat,"./reading-storage":db,"./memory-storage":mem,"./short-term-assembler":short,"./bilingual-prompt-defaults":bilingual,
 "./memory-service":{retrieveCoreMemoriesForPrompt:async()=>[],retrieveMemoriesForPrompt:async(_:any,t:string)=>{queries.push(t);return []}},
 "./memory-injector":{formatCoreMemories:()=>"",formatLongTermMemories:()=>""},"./llm-prompt-assembler":{assemblePromptPayload:()=>[]},"./chat-engine":{sendLLMRequest:async()=>"收到"}};
 const js=ts.transpileModule(readFileSync("lib/reading-engine.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod:any={};Function("exports","require",js)(mod,(k:string)=>imports[k]??{});
 const read=async(r:any)=>{await mod.generateReadingChat(chat.createOrGetSession(r.id),r.book,r.ctx,r.id);return queries.at(-1)!};return read;
}
test("對照 長期記憶召回用提問，不只書名",async()=>{const r=rig();r.say();assert.ok((await tap()(r)).includes(secret))});
test("RE166 事前撤回私聊仍拿來查長期記憶",async()=>{const r=rig();r.say("應該記住這一句");const m=r.say();chat.retractChatMessage(m.id);const query=await tap()(r);assert.ok(!query.includes(secret))});
test("RE167 召回查詢截掉半個表情",async()=>{const r=rig();r.say("一".repeat(799)+"🌟");const query=await tap()(r);assert.equal(query,query.toWellFormed())});
test("RE168 世界書解除綁定後模型仍讀得到舊版",async()=>{
 const r=rig();const p=r.discuss();await Promise.resolve();assert.equal(r.calls.length,0);const cfg=s.loadBindingConfig();cfg.globalDefaults.worldBookIds=[];s.saveBindingConfig(cfg);await p;await r.discuss();assert.ok(!r.sent().includes("藍莓格子襯衫"));assert.ok(!r.sent(-2).includes("藍莓格子襯衫"));
});

for(const [k,kind] of [["QZ23","discuss"],["QZ24","batch"]])test(k+" 提示預覽要呈現真正會傳的使用者紙條 "+kind,async()=>{
 const r=rig(kind==="discuss"?lang:ann);
 const first="我以前也等過那班夜車",chapter={index:0,bookId:"A",title:r.ctx.chapterTitle,paragraphs:["春天想喝檸檬茶"]} as any;
 const mark={kind:"text",bookId:"A",id:"n",chapterIndex:0,paragraphIndex:0,start:0,end:2,quote:"春天",content:first,createdAt:"2024-02-20T00:00:00Z"} as any;
 const session=chat.createOrGetSession(r.id);
 const preview=kind==="discuss"?await e.previewReadingDiscussPrompt(session,r.book,r.ctx,r.id):await e.previewReadingAnnotationPrompt(r.book,chapter,[],r.id);
 if(kind==="discuss")await e.generateReadingChat(session,r.book,{...r.ctx,marks:[mark],focusChapterIndex:0},r.id);
 else await e.generateAnnotationBatch(r.book,r.ctx.chapterTitle,[{chapterIndex:0,paragraphIndex:0,text:chapter.paragraphs[0]}],[],r.id,{marks:[mark]});
 assert.match(r.sent(),/我以前也等過那班夜車/);assert.match(JSON.stringify(preview.messages),/我以前也等過那班夜車/);
});
test("QZ25 時差不同的標記按實際時間選最近20筆",()=>{
 const make=(id:string,createdAt:string)=>({kind:"text",id,quote:id,createdAt,start:0,paragraphIndex:0,chapterIndex:0} as any);
 const list=[make("舊的","2024-03-01T00:00:00+08:00"),make("新的","2024-02-29T23:00:00Z"),...Array.from({length:19},(_,i)=>make("a"+i,"2024-03-02T10:00:00Z"))];const shown=marks.marksForPrompt(list,"滿",()=>1);assert.equal(shown.split("- 第 ").length-1,20);assert.match(shown,/新的/);
});
test("對照 相同章節範圍、略過書籤、他章、重疊線、表情",()=>{
 const span={kind:"text",id:"1",bookId:"A",start:0,end:3,paragraphIndex:0,chapterIndex:0,quote:"🌟天",content:"留著",createdAt:"2024-02-29T16:00:00Z"} as any;
 const list=[span,{...span,id:"2",kind:"bookmark",quote:"密碼"},{...span,id:"3",chapterIndex:1,quote:"謎底"}];const out=marks.marksForPrompt(list,"滿",c=>c===0?1:0);assert.match(out,/留著/);assert.doesNotMatch(out,/謎底|密碼/);assert.deepEqual(marks.wholeRange("🌟天",1,2),{start:0,end:2});
 assert.deepEqual(marks.mergeHighlight({...span,id:"4",content:undefined},[{mark:span,start:0,end:3}],"🌟天").replaced,[]);
});
