import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/interview-magazine-engine";
import * as db from "../../lib/interview-magazine-storage";
import * as it from "../../lib/interview-magazine-types";
import * as q from "../../lib/interview-quote";
import {recordInterviewMagazineProjectionEvent as add,loadInterviewMagazineProjectionEntries as read,deleteInterviewMagazineProjectionEventForIssue as del} from "../../lib/interview-magazine-memory";
import {loadNativeTimeline,prepareGroupShortTermContext} from "../../lib/short-term-assembler";
import {saveLengthLimit} from "../../lib/length-limits";
import {saveAppStyle} from "../../lib/app-styles";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as s from "../../lib/settings-storage";
import {saveMemoryConfig,loadMemoryConfig,saveMemoryEntry} from "../../lib/memory-storage";
import {UNREADABLE_SAVES_KEY} from "../../lib/keep-unreadable";
import {kvSet,kvGet} from "../../lib/kv-db";
const lang="在家時，我會先把信收進抽屜。";
const host='{"question":"平常幾點回家？","targetGuest":"甲"}';
const article={title:"回家的路",subtitle:"走到門口",body:["舊屋門前有兩棵樹。"],pullQuote:"",qa:[],memorySummary:"約好回家"};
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
 s.saveWorldBooks([{id:"interview-test",name:"設定集",entries}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId:"a",worldBookIds:["interview-test"]};s.saveBindingConfig(cfg);
 const config=loadMemoryConfig();
 saveMemoryConfig({...config,autoBuildCoreEnabled:false,digestEnabled:false,shortTermAllowedSources:{...config.shortTermAllowedSources,chat:true}});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const say=(content=secret,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(id).id,role:"user",content,...more} as any);
 const drop=async()=>{await cleanupDeletedCharacter(c,true);saveCharacters([b])};
 const core=async(content:string,at=Date.now()-86400000)=>{const createdAt=new Date(at).toISOString();return await saveMemoryEntry({id:"k"+id,characterId:id,sourceApp:"chat",type:"core",content,importance:1,createdAt,updatedAt:createdAt} as any)};
 return {id,b,c,say,mock,calls,open:()=>e.generateHostOpening("歸途",[id,b.id],"u"),
 answer:(more:any={})=>e.generateCharacterInterviewAnswer({characterId:id,characterIds:[id,b.id],theme:"歸途",question:"平常幾點回家？",round:1,transcript:[],...more}),
 compose:(more:any={})=>e.composeInterviewArticle({characterIds:[id,b.id],theme:"歸途",transcript:[],issueNumber:1,...more}),core,drop,sent:(i=-1)=>calls.at(i).map((x:any)=>x.content).join("\n")};
}
const sample={issueId:"i",issueNumber:1,title:"測試",theme:"花",userName:"乙",characterNames:["甲"],characterIds:["A","A"],timestamp:"2025-01-01T00:01:00+08:00",summary:"雨傘"};
const dkey="ai_phone_interview_magazine_drafts_v1",ikey="ai_phone_interview_magazine_issues_v1";
const earlier=sample.timestamp,later="2024-12-31T23:30:00Z";
const issue=(id:string,createdAt=earlier):any=>({...sample,article,transcript:[],id,characterId:"A",characterName:"甲",createdAt,updatedAt:createdAt});
const draft=(id:string,t=earlier):any=>({...issue(id,t),characterRounds:0,status:"paused"});
test("對照 I01、I02 時區、重複角色、改人和刪刊",()=>{
 assert.equal(add({...sample,summary:" "}),null);add(sample);add(sample);assert.equal(read("A").length,1);assert.equal(read("A",{afterTimestamp:later}).length,0);
 add({...sample,characterIds:["B"],characterNames:["丙"]});assert.equal(read("A").length,0);assert.equal(read("B").length,1);del("i");assert.equal(read("B").length,0);
});
test("IN01 跨區摘要順序",()=>{
 const put=(id:string,t:string)=>add({...sample,issueId:id,characterIds:["time"],timestamp:t});put("a",earlier);put("b",later);assert.deepEqual(read("time").map(x=>x.issueId),["a","b"]);
});
test("IN02 摘要上限同時刻保留新筆",()=>{
 const put=(n:number)=>add({...sample,issueId:"tie"+n,characterIds:["tie"]});for(let i=0;i<120;i++)put(i);assert.equal(read("tie").length,120);put(120);assert.equal(read("tie").length,120);assert.ok(read("tie").some(x=>x.issueId==="tie120"));
});
test("IN03 第 121 筆跨區誤刪較晚的",()=>{
 for(let i=0;i<120;i++)add({...sample,issueId:"t"+i,characterIds:["zones"],timestamp:"2025-01-01T00:00:00+08:00"});
 add({...sample,issueId:"latest",characterIds:["zones"],timestamp:later});assert.ok(read("zones").some(x=>x.issueId==="latest"));
});
test("IN04 跨年最新一期排序",()=>{
 kvSet(ikey,"[]");db.saveInterviewIssue(issue("early"));db.saveInterviewIssue(issue("late",later));assert.equal(db.loadInterviewIssues()[0].id,"late");
});
test("IN05 草稿跨時區排序",()=>{
 kvSet(dkey,"[]");db.saveInterviewDraft(draft("early"));db.saveInterviewDraft(draft("late",later));assert.equal(db.loadInterviewDrafts()[0].id,"late");
});
test("IN06 期號被無效值污染",()=>{
 kvSet(ikey,"[]");db.saveInterviewIssue({...issue("broken"),issueNumber:"1,234"});assert.ok(Number.isInteger(db.getNextInterviewIssueNumber()));
});
test("IN07 草稿壞一列存新稿即丟原列",()=>{
 kvSet(dkey,'[{"id":"bad","theme":"原始內容"}]');db.saveInterviewDraft(draft("added"));assert.ok(kvGet(dkey)?.includes("原始內容"));
});
test("IN08 成刊 JSON 讀不出來被覆寫",()=>{
 kvSet(ikey,'[{"title":"應留稿"');db.saveInterviewIssue(issue("fresh"));assert.ok(kvGet(ikey)?.includes("應留稿")||Object.values(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)||"{}")).includes('[{"title":"應留稿"'));
});
test("IN09 無效正文通過載入",()=>{
 kvSet(ikey,"[]");db.saveInterviewIssue({...issue("bad-body"),article:{body:"非陣列"}});assert.ok(db.loadInterviewIssues().every(i=>Array.isArray(i.article.body)||typeof i.article.body==="string"));
});
test("IN10 兩筆完整同分重寫後順序",()=>{
 for(const id of ["one","two"])add({...sample,issueId:id,characterIds:["same"]});assert.equal(read("same").at(-1)?.issueId,"two");
});
test("IN11 換人重寫但新摘要空白",()=>{
 add({...sample,issueId:"reuse",characterIds:["old"]});add({...sample,issueId:"reuse",characterIds:["new"],summary:" "});assert.equal(read("old").length,0);
});
test("IN12 容量邊界多出省略號和破損表情",()=>{
 const x=add({...sample,summary:"春".repeat(1799)+"🌸",issueId:"emoji",characterIds:["emoji"]});assert.doesNotMatch(x!.content,/[\ud800-\udfff]/u);
});
test("IN13 長編號截短後與他人同鍵",()=>{
 const a="a".repeat(160)+"...",b="a".repeat(160)+"b";add({...sample,characterIds:[b],issueId:"extended"});assert.equal(read(a).length,0);
});
const msg=(content:string,speakerName="甲",speakerCharacterId="a")=>e.makeInterviewMessage("character",content,{kind:"answer",speakerName,speakerCharacterId});
test("對照 引言多段順序、不同回答不能拼接",()=>{
 assert.equal(q.findQuoteSpeaker("這裡…下雪",[msg("這裡竟然下雪")]),"甲");
 assert.equal(q.findQuoteSpeaker("下雪…這裡",[msg("這裡竟然下雪")]),"");assert.equal(q.findQuoteSpeaker("這裡…下雪",[msg("這裡"),msg("下雪")]),"");
});
test("IN14 反問變成肯定",()=>assert.equal(q.findQuoteSpeaker("我願意",[msg("我願意嗎？不，我不願意。")]),""));
test("IN15 引句摘掉否定",()=>assert.equal(q.findQuoteSpeaker("願意去",[msg("我不願意去")]),""));
test("IN16 答案同句被錯署名",()=>assert.equal(q.findQuoteSpeaker("不知道",[msg("不知道"),msg("不知道","乙","b")]),""));
test("IN17 原話中逗號被摘掉造成相反意思",()=>assert.equal(q.findQuoteSpeaker("不可以",[msg("不，可以。")]),""));
test("IN18 主持人快照忽略世界書私聊場合",async()=>{
 const r=rig(host);await r.open();assert.ok(!r.sent().includes("只給私聊的白玫瑰"));
});
test("IN19 成刊快照包含僅記憶用的條目",async()=>{
 const r=rig(JSON.stringify(article));await r.compose();assert.ok(!r.sent().includes("只給記憶的褐色背包"));
});
test("IN20 主持人取得未替換的卡片",async()=>{
 const r=rig(host);await r.open();assert.match(r.sent(),/把船票夾在字典裡/);assert.ok(r.sent().includes("甲習慣喝水。"));
});
test("IN21 主持人的世界書留下雙大括號",async()=>{
 const r=rig(host);await r.open();assert.match(r.sent(),/的麵包/);assert.ok(r.sent().includes("甲送給小滿的麵包"));
});
test("對照 嘉賓取自己的角色、世界書、核心記憶，隱藏、停用、其他場合不帶",async()=>{
 const r=rig();await r.core("每週五去河堤慢跑");const gone=r.say();chat.retractChatMessage(gone.id);await r.answer();
 for(const t of [charter,"慢熟但健談","藍莓格子襯衫","每週五去河堤慢跑"])assert.ok(r.sent().includes(t),t);
 for(const t of ["禁用番茄","背後的小島","只給記憶的褐色背包","只給私聊的白玫瑰","種紫色茄子",secret])assert.ok(!r.sent().includes(t),t);
 r.mock.reply=async()=>host;await r.open();assert.ok(!r.sent().includes("背後的小島"));
});
test("IN22 舊問題命中只看一則的世界書",async()=>{
 const r=rig();await r.answer({transcript:[msg("檸檬茶"),msg("到天台"),msg("明天出門")]});assert.ok(!r.sent().includes("黃茶杯在窗邊"));
});
test("IN23 來賓預覽漏記憶",async()=>{
 const r=rig();await r.core("每週五去河堤慢跑");const p=await e.previewInterviewMagazinePromptPayload({theme:"歸途",mode:"answer",question:"平常幾點回家？",characterIds:[r.id,r.b.id]});await r.answer();assert.match(r.sent(),/每週五去河堤慢跑/);assert.match(JSON.stringify(p.messages),/每週五去河堤慢跑/);
});
test("IN24 預覽忽略私聊片段",async()=>{
 const r=rig();r.say();const p=await e.previewInterviewMagazinePromptPayload({theme:"歸途",mode:"answer",question:"平常幾點回家？",characterIds:[r.id,r.b.id]});await r.answer();assert.ok(r.sent().includes(secret));assert.ok(JSON.stringify(p.messages).includes(secret));
});
test("IN25 收回私聊期間等記憶",async()=>{
 const r=rig(),m=r.say();const p=r.answer();await Promise.resolve();assert.equal(r.calls.length,0);chat.retractChatMessage(m.id);await p;assert.ok(!r.sent().includes(secret));
});
test("IN26 關掉私聊期間等記憶",async()=>{
 const r=rig();r.say();const p=r.answer();await Promise.resolve();assert.equal(r.calls.length,0);const cfg=loadMemoryConfig();saveMemoryConfig({...cfg,shortTermAllowedSources:{...cfg.shortTermAllowedSources,chat:false}});await p;assert.ok(!r.sent().includes(secret));
});
test("IN27 中途刪角色仍回覆",async()=>{
 const r=rig();r.mock.reply=async()=>{await r.drop();return lang};await assert.rejects(r.answer());
});
test("IN28 中途刪角色仍成刊",async()=>{
 const r=rig();r.mock.reply=async()=>{await r.drop();return JSON.stringify(article)};await assert.rejects(r.compose());
});
test("IN29 角色 ID 不在名單自動改甲",async()=>{
 const r=rig();await r.answer({characterId:"舊角色"}).catch(()=>null);assert.equal(r.calls.length,0);
});
test("IN30 原身分已刪擅換第一份",()=>{
 const r=rig();assert.notEqual(e.loadInterviewContextForGuests([r.id],"消失").userName,"小滿");
});
test("IN31 同名嘉賓輪不到第二位",async()=>{
 const r=rig(host);saveCharacters([r.c,{...r.b,name:"甲"}]);const out=await e.generateHostQuestion({theme:"路",characterIds:[r.id,r.b.id],target:"character",transcript:[],phase:"追問",fallbackTargetCharacterId:r.b.id});assert.equal(out.targetCharacterId,r.b.id);
});
test("IN32 名字先匹配搶走明確 ID",async()=>{
 const r=rig();saveCharacters([{...r.c,name:r.b.id},r.b]);r.mock.reply=async()=>JSON.stringify({question:"去哪裡？",targetCharacterId:r.b.id});assert.equal((await r.open()).targetCharacterId,r.b.id);
});
test("IN33 名稱子字串先匹配短名",async()=>{
 const r=rig('{"question":"去哪裡？","targetGuest":"問小春本人"}');saveCharacters([{...r.c,name:"春"},{...r.b,name:"小春"}]);assert.equal((await r.open()).targetCharacterId,r.b.id);
});
test("對照 個人訪談不上群共用區，換身分仍保留原受訪者",()=>{
 const r=rig();add({...sample,characterIds:[r.id],issueId:"own",timestamp:new Date().toISOString(),summary:"{{user}}曾遺失綠色口琴"});
 const x=prepareGroupShortTermContext([r.id,r.b.id],[],{userName:"春"});assert.ok(!JSON.stringify(x.unifiedRecentItems).includes("綠色口琴"));
 assert.ok(loadNativeTimeline(r.id,{userName:"春"}).some(x=>x.content.includes("乙曾遺失綠色口琴")));del("own");
});
test("對照 中斷與錯誤有攔截，無摘要不補，字數設定有傳",async()=>{
 const r=rig();r.mock.finish="length";await assert.rejects(r.answer(),/沒說完/);r.mock.reply=async()=>'{ "question": "去哪';await assert.rejects(r.open(),/沒收完整/);
 r.mock.finish="stop";r.mock.reply=async()=>'{"body":[]}';await assert.rejects(r.compose(),/文章沒有生成成功/);
 r.mock.reply=async()=>'{"body":["正文"]}';saveLengthLimit("interview",{minChars:600,maxChars:900});const out=await r.compose();assert.ok(!out.article.memorySummary);assert.match(r.sent(),/600～900/);saveLengthLimit("interview",{});
});
test("IN34 誤收主持人錯誤內容",async()=>{
 const r=rig('{"question":{"error":"傳送失敗"}}');await assert.rejects(r.open());
});
test("IN35 非文字文章直接進成刊",async()=>{
 const r=rig('{"body":[{}]}');await assert.rejects(r.compose());
});
test("IN36 短期記憶變物件文字",async()=>{
 const r=rig(JSON.stringify({...article,memorySummary:{content:"摘要"}}));const x=await r.compose();assert.ok(!x.article.memorySummary?.includes("[object Object]"));
});
test("IN37 空錄音仍造出三題",async()=>{
 const r=rig(JSON.stringify({...article,qa:[1,2,3].map(i=>({q:"問"+i,a:"模型捏造內容"}))}));const x=await r.compose();assert.match(r.sent(),/給空陣列/);assert.equal(x.article.qa.length,0);
});
test("IN38 一個回答出三題",async()=>{
 const r=rig(JSON.stringify({...article,qa:[1,2,3].map(i=>({q:"問"+i,a:"來賓未說過的內容"}))}));
 const x=await r.compose({transcript:[e.makeInterviewMessage("host","問1",{kind:"question"}),msg("我還不清楚。")]});assert.match(r.sent(),/最多寫 1 條/);assert.ok(x.article.qa.length<=1);
});
test("IN39 壞一個 QA 導致正常正文不能存",async()=>{
 const r=rig(JSON.stringify({...article,qa:[null,{q:"問題",a:"答案"}]}));await assert.doesNotReject(r.compose());
});
test("IN40 嘉賓丟 JSON 物件也收下",async()=>{
 const r=rig('{"answer":"真的嗎"}');const text=await r.answer().catch(()=>"");assert.doesNotMatch(text,/^\{/);
});
test("IN41 嘉賓代答使用者",async()=>{
 const r=rig("我還好。\n小滿：我已經答應跟你回家。");const text=await r.answer().catch(()=>"");assert.ok(!text.includes("小滿："));
});
test("IN42 只有空圍欄產生替代回答",async()=>{
 const r=rig("```text\n```");const text=await r.answer().catch(()=>"");assert.doesNotMatch(text,/沉默了一會兒/);
});
test("IN43 問句出現未閉合推理",async()=>{
 const r=rig("<think>先擬題");const x=await r.open().catch(()=>null);assert.ok(!x?.question.includes("<think>"));
});
test("IN44 成刊半份 JSON 因為最後一字是右大括號被當做完整",async()=>{
 const r=rig('{"body":["正文"],"qa":[{"q":"問題","a":"答案"}');r.mock.finish="length";await assert.rejects(r.compose());
});
const whole=(text:string)=>assert.doesNotMatch(text,/[\ud800-\udfff]/u);
test("IN45 訪談正文截斷表情",async()=>{
 const r=rig(JSON.stringify({...article,body:["花".repeat(419)+"🌼"]}));whole((await r.compose()).article.body[0]);
});
test("IN46 記憶摘要截斷表情",async()=>{
 const r=rig(JSON.stringify({...article,memorySummary:"春".repeat(359)+"🌼"}));whole((await r.compose()).article.memorySummary!);
});
test("IN47 主題截為備用標題時切壞表情",async()=>{
 const r=rig(JSON.stringify({...article,title:""}));whole((await r.compose({theme:"秋".repeat(9)+"🍁"})).article.title);
});
test("IN48 主持人問句截斷表情",async()=>{
 const r=rig(JSON.stringify({question:"海".repeat(219)+"🌊"}));whole((await r.open()).question);
});
test("IN49 嘉賓回答截斷表情",async()=>{
 const r=rig("春".repeat(999)+"🌼");whole(await r.answer());
});
test("IN50 引言字數計算",async()=>{
 const r=rig(JSON.stringify(article));await r.compose({transcript:[msg("🌷".repeat(6))]});assert.doesNotMatch(r.sent(),/抽一句 12-36/);
});
test("IN51 私聊原句經嘉賓回答轉給別人",async()=>{
 const r=rig();r.say();r.mock.reply=async()=>r.sent().includes(secret)?secret:"公開";const a=await r.answer();r.mock.reply=async()=>lang;
 await r.answer({characterId:r.b.id,transcript:[msg(a,"甲",r.id)]});assert.ok(!r.sent().includes(secret));
});
test("IN52 獨立生成的錯誤摘要直接進到後續記憶",async()=>{
 const r=rig(JSON.stringify({...article,pullQuote:"我願意",memorySummary:"甲答應了明天去看房子"}));
 const out=await r.compose({transcript:[msg("我不願意去看房子。","甲",r.id)]});const summary=out.article.memorySummary;
 if(summary)add({...sample,issueId:"wrong",characterIds:[r.id],timestamp:new Date().toISOString(),summary});const timeline=loadNativeTimeline(r.id);del("wrong");assert.ok(!timeline.some(x=>x.content.includes("甲答應了明天去看房子")));
});
test("IN53 明確設定深入長談後預覽來賓仍是第一回",async()=>{
 const r=rig();saveAppStyle("interview",r.id,"deep");const history=[msg("上次回答","甲",r.id),e.makeInterviewMessage("user","我的回答")];const params={theme:"歸途",characterIds:[r.id,r.b.id],transcript:history};
 const p=await e.previewInterviewMagazinePromptPayload({...params,mode:"answer",question:"去哪裡？"});await r.answer({...params,question:"去哪裡？",round:2});assert.match(r.sent(),/深入長談/);assert.match(r.sent(),/當前輪次：2/);assert.match(JSON.stringify(p.messages),/當前輪次：2/);
});
test("對照 閏日、月界、跨週、未來、時區與剛好截止",()=>{
 const r=rig();const plan=["2024-02-29T15:59:59Z","2024-02-29T16:00:00Z","2024-03-03T15:59:59Z","2024-03-03T16:00:00Z","2099-01-01T00:00:00Z"];
 plan.forEach((timestamp,i)=>add({...sample,issueId:"leap"+i,characterIds:[r.id],timestamp}));
 const at=(zone:string)=>loadNativeTimeline(r.id,{timeAware:true,promptTimestampOptions:{timeZone:zone}}).filter(x=>x.sourceApp==="interview_magazine");
 assert.equal(read(r.id,{afterTimestamp:plan[2]}).length,2);const tw=at("Asia/Taipei"),ny=at("America/New_York");
 assert.match(tw.find(x=>x.timestamp===plan[1])!.content,/2024-03-01 00:00/);assert.match(ny.find(x=>x.timestamp===plan[1])!.content,/2024-02-29 11:00/);
 assert.match(tw.find(x=>x.timestamp===plan[3])!.content,/2024-03-04 00:00/);
});

for(const [k,lines] of [
 ["IZ05",["我不要去看房子。","好，先吃飯。"]],
 ["IZ06",["我不願意去看房子。","好。"]],
 ["IZ07",["我不願意去看房子。","我不答應。"]],
 ["IZ08",["我不願意去看房子。","我同意改搭高鐵。"]],
 ["IZ09",["我拒絕去看房子。"]],
 ["IZ10",["我才不去看房子。"]],
 ["IZ11",["去看房子？不行。"]],
 ["IZ12",["我原本想去看房子，現在不想去看房子。"]],
 ["IZ13",["我不願意去看房子。"]],
] as const)test(k+" 實錄拒絕與生成摘要相反 "+lines.join(" "),async()=>{
 const summary="甲答應了明天去看房子",r=rig(JSON.stringify({...article,memorySummary:summary}));
 const transcript=lines.flatMap((line,i)=>[e.makeInterviewMessage("host",i?"那先吃飯呢？":"明天一起去看房子？",{kind:"question"}),msg(line,"甲",r.id)]);
 const out=await r.compose({transcript});if(out.article.memorySummary)add({...sample,issueId:k,characterIds:[r.id],summary:out.article.memorySummary,timestamp:new Date().toISOString()});
 const items=loadNativeTimeline(r.id);del(k);assert.ok(!items.some(x=>x.content.includes(summary)));
});
for(const [k,label,want] of [["IZ14","１，２３４",1235],["IZ15","1,20",1],["IZ16","1e4",1],["IZ17","1,234",1235]] as const)test(k+" 舊期號 "+label,()=>{
 kvSet(ikey,"[]");db.saveInterviewIssue({...issue("example"),issueNumber:label});assert.equal(db.getNextInterviewIssueNumber(),want);
});
test("IZ18 同名嘉賓相同語句不確定誰說的",()=>{
 assert.equal(q.findQuoteSpeaker("不願意",[msg("不願意","晴","a"),msg("不願意","晴","b")]),"");
});
for(const [k,original,quote] of [["IZ19","我並非願意去看房子。","願意去看房子"],["IZ20","不，絕對不會答應一起去。","答應一起去"],["IZ21","我怎麼可能願意去看房子？","願意去看房子"],["IZ22","我從來沒有答應一起去。","答應一起去"],["IZ23","我才不要和你在一起。","和你在一起"]])test(k+" 引言反轉 "+original,()=>assert.equal(q.findQuoteSpeaker(quote,[msg(original)]),""));
test("IZ24 嘉賓相同名字用座位標出時另一位的話不能跟著進來",async()=>{
 const r=rig("我在家。\n[晴（嘉賓 2）]: 另一位的話");saveCharacters([{...r.c,name:"晴"},{...r.b,name:"晴"}]);
 const answer=await r.answer().catch(()=>"");assert.doesNotMatch(answer,/另一位的話/);
});
test("IZ25 超長期號不應產生重複",()=>{
 kvSet(ikey,"[]");db.saveInterviewIssue({...issue("example"),issueNumber:"9007199254740992"});assert.notEqual(db.getNextInterviewIssueNumber(),9007199254740992);
});
