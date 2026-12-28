import "../memory/helpers/env";
import * as qa0 from "../../lib/reply-versions-store";
const modulesForReview:Record<string,any>={"./reply-versions-store":qa0,"@/lib/reply-versions-store":qa0};
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??modulesForReview[id]??{},...Object.values(global));
  return out;
}
import {localFn} from "./extract";
import {isWorldBookEntryActivated} from "../../lib/llm-prompt-assembler";
import * as normal from "../../lib/simplified-normalizer";
import * as abort from "../../lib/abort-utils";
import {cleanStreamText} from "../../lib/stream-preview";
import {formatOfflineTurnXml} from "../../lib/offline-prompt-builder";
const active=(key:string,text:string)=>isWorldBookEntryActivated({key} as any,text);
test("P261 世界書要認得夢、櫻、樹的簡體",()=>{
  assert.deepEqual([active("夢境","梦境"),active("櫻花","樱花"),active("树","樹")],[true,true,true]);
});
test("P262 機和杀不應被視為同一個關鍵字",()=>assert.equal(active("機","杀"),false));
test("對照 簡繁與全形一般例子，以及無關鍵字",()=>{
  assert.ok(active("夏以晝","夏以昼"));assert.ok(active("QA10","ｑａ１０"));assert.ok(!active("夢","海"));
});
function actionFlow(chars=[{id:"a",name:"甲"},{id:"b",name:"乙"}]){
  const out:any[]=[],comments:any[]=[];
  const actions=unit("lib/action-parser.ts",{
    "./abort-utils":abort,"./simplified-normalizer":normal,
    "./character-storage":{loadCharacters:()=>chars},"./chat-storage":{
      loadChatContacts:()=>chars.map(x=>({characterId:x.id})),createOrGetSession:(id:string)=>({id:"s-"+id}),loadChatMessages:()=>[]
    },"./follow-up-service":{parseAndSaveResponse:async(content:string,sid:string)=>out.push([sid,content])},
    "./moments-storage":{getVisiblePosts:()=>[{id:"p",authorType:"character",content:"早安"}],addMomentComment:(m:any)=>comments.push(m)}
  });
  return {out,comments,parse:actions.parseActionTags,send:async(text:string,id="a")=>{
    await actions.dispatchActions(actions.parseActionTags(text).actions,{sourceEngine:"chat",characterId:id,sessionId:"s-"+id});
  }};
}
test("P263 私聊回覆不應直接以另一個角色身分私信",async()=>{
  const a=actionFlow();await a.send('["乙"私信]甲的內容[/私信]');assert.equal(a.out.some(([id])=>id==="s-b"),false);
});
test("P264 同名角色不能改寫進另一人的房間",async()=>{
  const a=actionFlow([{id:"b",name:"甲"},{id:"a",name:"甲"}]);await a.send('["甲"私信]只給甲[/私信]');
  assert.equal(a.out.some(([id])=>id==="s-b"),false);
});
test("P265 已刪角色的晚到私信不得要求重建會話",async()=>{
  const a=actionFlow([{id:"b",name:"乙"}]);await a.send("[私信]晚到[/私信]");assert.deepEqual(a.out,[]);
});
test("P266 一般訊息標題不能當作動作",async()=>{
  const a=actionFlow();await a.send("[訊息通知]還在忙");assert.deepEqual(a.out,[]);
});
test("P267 空白評論殼不應進入寫入函式",async()=>{
  const a=actionFlow();await a.send('[評論 "早安"]   [/評論]');assert.deepEqual(a.comments,[]);
});
test("P268 混合有無收尾時仍應維持原順序",()=>{
  const a=actionFlow();assert.deepEqual(a.parse("[私信]甲\n[訊息]乙[/訊息]").actions.map((m:any)=>m.content),["甲","乙"]);
});
test("P269 開頭沒收尾不能吞掉下一個同類動作",()=>{
  const a=actionFlow();assert.deepEqual(a.parse("[私信]甲\n[私信]乙[/私信]").actions.map((m:any)=>m.content),["甲","乙"]);
});
test("P270 夾帶動作時不能改掉可見正文的引號",()=>{
  assert.equal(actionFlow().parse("她說「好」\n[私信]甲[/私信]").cleanText,"她說「好」");
});
test("P271 串流不能先展示另一個聊天室的內容",()=>{
  const raw='你好\n[群訊息 "社團"]只給社團[/群訊息]';assert.equal(cleanStreamText(raw),actionFlow().parse(raw).cleanText);
});
test("P272 串流不應顯示簡體的工具內容",()=>{
  assert.equal(cleanStreamText('你好[执行动作:查詢({"名稱":"測試"})]'),"你好");
});
test("對照 正常作者、工具片段和內心區塊的處理",async()=>{
  const a=actionFlow();await a.send("[私信]甲[/私信]");assert.deepEqual(a.out,[["s-a","甲"]]);
  assert.equal(cleanStreamText('你好[執行動作:查詢({"名稱":"測試"})]'),"你好");
  assert.equal(cleanStreamText('你好[內心]測試'),"你好");
});
test("P273 空摘要標籤不能擋掉補提的摘要",()=>{
  const text=formatOfflineTurnXml({rawText:"<content>早安</content><summary></summary>",summaryTag:"summary",summary:"補提事件"} as any);
  assert.match(text,/補提事件/);
});
test("P274 隱藏思維鏈開關必須能插入目前選單",()=>{
  const raw=readFileSync("components/chat/chat-settings-panel.tsx","utf8");
  const labels=[...raw.matchAll(/<span className="menu-label">([^<{}]+)<\/span>/g)].map(m=>m[1]);
  let inserted=0;
  const fake=()=>({style:{setProperty(){}},setAttribute(){},removeAttribute(){},append(){},appendChild(){},addEventListener(){}});
  const menu={querySelector:()=>null,querySelectorAll:()=>labels.map(textContent=>({textContent,closest:()=>({closest:()=>({insertBefore(){inserted++}})})}))};
  const ensure=localFn("components/chat-reasoning-visibility-controller.tsx","ensureSettingsControl",{
    CONTROL_ATTR:"data-chat-reasoning-visibility-control",document:{createElement:fake},createClockIcon:fake,readHidden:()=>false,setToggleVisual(){}
  });
  ensure(menu,{},"s");assert.equal(inserted,1);
});
function idle(){
  const map=new Map();const db=unit("lib/idle-reconnect-storage.ts",{"./kv-db":{kvGet:(s:string)=>map.get(s),kvSet:(s:string,v:string)=>map.set(s,v),registerKvMigration(){}}});
  const add=(n:number)=>db.upsertIdleReconnectRule({id:String(n),sessionId:String(n),characterId:String(n),consecutiveCount:0,intent:"",createdAt:100,intervalMinutes:1});
  return {db,add};
}
test("P275 第 101 筆新增要先顯示上限，同角色更新仍可存",async()=>{
  const {db,add}=idle();for(let i=0;i<100;i++)add(i);
  let hint="",requests=0;
  const create=(id:string)=>localFn("components/chat/user-profile-panel.tsx","handleCreateIdleRule",{
    ...db,tmBusy:false,tmCharId:id,tmIdleUnit:"minute",tmIdleValue:"2",
    UNIT_MS:{minute:60000},UNIT_LABEL:{minute:"分鐘"},
    setTmHint:(msg:string)=>hint=msg,setTmBusy:()=>{},refreshTimedSchedules:()=>{},
    addChatContact:()=>{},createOrGetSession:()=>({id:"s"}),cancelBailoutPrefix:()=>{},
    armIdleReconnectBailout:async()=>{requests++;return {ok:true}}
  })();
  await create("100");
  assert.match(hint,/最多 100/);assert.equal(requests,0);assert.equal(db.loadIdleReconnectRules().length,100);
  await create("99");
  assert.equal(requests,1);assert.equal(db.loadIdleReconnectRules().length,100);
  assert.equal(db.loadIdleReconnectRules().find((r:any)=>r.characterId==="99").intervalMinutes,2);
});
test("P276 同一零時戳重送不應重複計次",()=>{
  const {db,add}=idle();add(1);db.markIdleReconnectFired("1",0);db.markIdleReconnectFired("1",0);
  assert.ok(db.loadIdleReconnectRules()[0].consecutiveCount<=1);
});
test("對照 正常同秒去重、三次上限和重置",()=>{
  const {db,add}=idle();add(1);const count=()=>db.loadIdleReconnectRules()[0].consecutiveCount;
  for(const t of [101,101])db.markIdleReconnectFired("1",t);assert.equal(count(),1);
  for(const t of [102,103,104])db.markIdleReconnectFired("1",t);assert.equal(count(),3);db.resetIdleReconnectForSession("1");assert.equal(count(),0);
});
