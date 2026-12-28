import "../memory/helpers/env";
import * as qa0 from "../../lib/number-draft";
const modulesForReview:Record<string,any>={"./number-draft":qa0,"@/lib/number-draft":qa0};
import {isFeelingRule} from "../../lib/feeling-aftermath";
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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??modulesForReview[id]??fallback,...Object.values(env));
  return {
    render(props:Record<string,any>) {
      cursor=0;
      const root=out[name](props);
      for(const fn of effects.splice(0)) fn();
      const nodes:any[]=[];
      function walk(node:any) {
        if(Array.isArray(node)) return node.forEach(walk);
        if(!node?.props) return;
        nodes.push(node); walk(node.props.children);
      }
      walk(root);return nodes;
    },
    close(){for(const slot of slots) slot?.cleanup?.();}
  };
}
import {localFn} from "./extract";
import {takePaceMarks,paceFor,isPaceRule,buildPaceRule,asksForPace,stripPaceMarks} from "../../lib/pace-mark";
import {isWorldBookEntryActivated as hit} from "../../lib/llm-prompt-assembler";
import {parseLetterInReply} from "../../lib/letter-tag";
import {mentionsHisLetter} from "../../lib/letter-notices";
import {parseWorldBookFromJson} from "../../lib/settings-storage";
test("對照 只有標記那一則有節奏，取完不再套用",()=>{
 assert.equal(takePaceMarks("〔猶豫〕再見","a",true),"再見");
 assert.deepEqual([paceFor("b",{content:"再見"}),paceFor("a",{content:"再見"}),paceFor("a",{content:"再見"})],[undefined,"hesitate",undefined]);
});
test("P348 相同兩句，猶豫要留給第二句",()=>{
 const lines=takePaceMarks("好\n〔猶豫〕好","repeat",true).split("\n");
 assert.deepEqual(lines.map(content=>paceFor("repeat",{content})),[undefined,"hesitate"]);
});
const title={role:"user",content:"### 傳訊息的節奏\n請教我這篇文章怎麼改。"};
const cloud=localFn("lib/chat-engine.ts","withoutLetterOffer",{isFeelingRule,isPaceRule,isLetterOffer:()=>false});
test("對照 真正的系統打字規則要從代回副本移除",()=>assert.equal(cloud([{role:"system",content:buildPaceRule("甲")}]).length,0));
test("P349 雲端代回副本應保留同標題的使用者文章",()=>assert.deepEqual(cloud([title]),[title]));
test("P350 使用者貼的文章不能讓引擎誤開寬鬆節奏過濾",()=>{
 const s="[普通] 這是標題";
 assert.equal(asksForPace([title])?stripPaceMarks(s,true):s,s);
});
test("P351 世界書字元集裡的左括號不應拆壞量詞",()=>{
 const key="^[(]a{1,3}$";if(!new RegExp(key).test("(aa"))throw Error("fixture");
 assert.equal(hit({key,content:"遇到括號",use_regex:true} as any,"(aa"),true);
});
test("P352 聊天夾信的小數點開頭和補零寫法要一致",()=>{
 const days=(n:string)=>parseLetterInReply("標題：寄語\n幾天後寄到："+n+"\n晚安")?.days;
 assert.equal(days(".5"),days("0.5"));
});
test("P353 角色問寄給妳的包裹收到沒不算已經提過信",()=>assert.equal(mentionsHisLetter("我寄給妳的包裹收到了嗎？","character"),false));
test("P354 含逗號的正規式匯入後不應只說半句就啟動",()=>{
 const b=parseWorldBookFromJson(JSON.stringify({entries:{x:{key:["/紅,藍/"],content:"雙色"}}}))!;
 assert.equal(hit(b.entries[0],"紅"),false);
});
import * as dates from "../../lib/calendar-utils";
import * as cancel from "../../lib/abort-utils";
import {pendingMemoryRequests} from "../../lib/memory-request-cards";
// 只跑產品的呼叫分派、解析及狀態控制。儲存與播放器隔離，封鎖外部傳輸。
const ctx={sessionId:"s",appId:"chat",sourceEngine:"chat",characterId:"c"};
const day=dates.formatIsoDate(new Date());
const base={id:"same",title:"會議",date:day,startTime:"10:00",endTime:"11:00",location:"無",source:"generated"};
const mock:any={};
const empty=()=>[],pkg={id:"pkg",name:"套件",enabled:true,createdBy:"ai"};
const tool=unit("lib/tool-executor.ts",{
 "./abort-utils":cancel,"./calendar-utils":dates,"./char-routine":{scheduleTimeZoneOf:()=>"Asia/Taipei"},
 "./schedule-relations":{syncSharedSchedule(){}},
 "./schedule-user-plan":{isUnagreedUserPlan:()=>false,loadUserPlanContext:()=>({}),CALENDAR_AGREED_LABEL:"約好"},
 "./calendar-storage":{zonedWallClock:(d:Date)=>d,loadOwnerCalendarPlans:()=>[{weekStart:"2024-12-30",items:mock.items}],
 loadCalendarWeekPlan:()=>({items:mock.items}),deleteCalendarScheduleItem:(_:any,__:any,___:any,id:string)=>mock.removed.push(id),
 carryScheduleExtras:()=>({}),upsertCalendarScheduleItem:()=>{throw Error("寫入失敗")}},
 "./character-storage":{loadCharacters:()=>[{id:"c",name:"甲"}]},
 "./internal-capability-storage":{MEMORY_WRITE_CAPABILITY_ID:"memory_write",getInternalCapability:()=>({enabled:true,mode:mock.mode})},
 "./memory-storage":{loadMemoryEntriesByType:async()=>mock.rows.slice(),saveMemoryEntry:async(e:any)=>{mock.rows.push(e);return mock.saved}},
 "./reality-bridge/storage":{loadBridgeDataItems:empty,loadBridgeShortcutActions:empty},
 "./settings-storage":{resolveUserIdentity:()=>({name:"你"})},
 "./tool-storage":{loadRestTools:empty,loadRestToolPackages:()=>[pkg],loadCompositeToolPackages:()=>[pkg],loadMcpServers:empty,
  saveRestTools:(a:any)=>mock.rest=a,saveCompositeTools:(a:any)=>mock.tools=a,
  loadCompositeTools:()=>mock.tools,expandToolNameMacros:(s:string)=>s,toolNameMatches:(a:string,b:string)=>a===b},
 "./music-control-bridge":{getMusicControlBridge:()=>({playByQuery:async()=>({ok:false,message:"未能播放"}),
  addToQueue:async(_:unknown,o:any)=>{mock.flags=o;return {ok:true,message:"ok",queue:[]}}})},
 "./music-storage":{loadAllTracks:async()=>[{id:"trk_demo"}]},
 "./timed-wake-storage":{makeTimedWakeId:()=>"fake",saveTimedWakeSchedule:(x:any)=>mock.wakes.push(x)},
 "./plan-wakes":{planForWake:()=>undefined},"./push-bailout-client":{armTimedWakeBailout(){}},
 "./media-cache-storage":{extractBase64Blocks:empty}
},{fetch:async()=>{throw Error("QA 離線")}});
function reset(){
 Object.assign(mock,{tools:[],rest:[],rows:[],mode:"auto",saved:true,wakes:[],items:[{...base}],removed:[],flags:null});
}
async function call(name:string,args:any){
 return (await tool.executeToolCalls([{name,args}],ctx))[0];
}
const remember=(content:unknown,importance?:unknown)=>call("寫入記憶",{content,importance});
test("對照 空白和 241 字拒絕，240 字及重要性 0 保留",async()=>{
 reset();assert.equal((await remember(" \n ")).success,false);assert.equal((await remember("字".repeat(241))).success,false);
 await remember("字".repeat(240),0);assert.equal(mock.rows[0].importance,0);
});
test("對照 確認卡在使用者同意前不寫入，儲存失敗要告知",async()=>{
 reset();mock.mode="confirm";const res=await remember("生日五月一日");
 assert.equal(mock.rows.length,0);const [req]=pendingMemoryRequests([res]);mock.saved=false;
 assert.equal((await tool.approveMemoryWriteRequest(req)).success,false);
});
test("P355 1.5 和 15 的長期事實不同",async()=>{
 reset();await remember("每天跑 1.5 公里");await remember("每天跑 15 公里");assert.equal(mock.rows.length,2);
});
test("P356 同張記憶卡連按兩次確認只寫一次",async()=>{
 reset();mock.mode="confirm";const {pendingRequest:req}=await remember("生日五月一日");
 await Promise.all([tool.approveMemoryWriteRequest(req),tool.approveMemoryWriteRequest(req)]);
 assert.equal(mock.rows.length,1);
});
test("P357 物件不可存成一條長期記憶",async()=>{
 reset();await remember({});assert.deepEqual(mock.rows.map((x:any)=>x.content),[]);
});
test("P358 組合動作應保留記憶的確認請求",async()=>{
 reset();mock.mode="confirm";
 mock.tools=[{id:"t",enabled:true,name:"記下",steps:[{toolType:"internal",toolName:"寫入記憶",argsTemplate:'{"content":"生日五月一日"}'}]}];
 const res=await call("記下",{});if(!res.success||!res.data.includes("確認"))throw Error("fixture");
 assert.equal(pendingMemoryRequests([res]).length,1);
});
test("P359 寫入失敗的記憶確認不應要求保存到歷史並再生成",async()=>{
 reset();const res=await remember(" ");
 assert.deepEqual([res.success,res.persistToHistory,res.continueConversation],[false,false,false]);
});
test("P360 缺少有效參數的動作不能清掉原文再用空物件執行",()=>{
 const r=tool.parseToolCalls('前文[執行動作:寫入記憶({"content":})]');assert.equal(r.toolCalls.length,0);
});
const common={name:"動作",packageName:"套件",parameterSchema:"{}"};
const rest={...common,endpoint:"https://example.invalid",method:"GET"};
const composite={...common,steps:[{toolName:"列出資料目錄"}]};
test("P361 新 REST 動作只指定套件名時要用 packageName",async()=>{
 reset();await call("新增REST工具",rest);assert.equal(mock.rest[0]?.packageId,pkg.id);
});
test("P362 新組合動作只指定套件名時要用 packageName",async()=>{
 reset();await call("新增組合工具",composite);assert.equal(mock.tools[0]?.packageId,pkg.id);
});
test("P363 字串 false 不應啟用新動作",async()=>{
 reset();await call("新增REST工具",{...rest,packageId:pkg.id,enabled:"false"});assert.notEqual(mock.rest[0]?.enabled,true);
});
test("P364 沒有步驟的組合動作應在新增時提示",async()=>{
 reset();const r=await call("新增組合工具",{...composite,packageId:pkg.id,steps:[]});
 assert.equal(r.success,false);
});
test("P365 傳入已刪的日程編號不能代刪同名另一場",async()=>{
 reset();await call("取消日程",{itemId:"gone",keyword:"會議"});assert.deepEqual(mock.removed,[]);
});
test("P366 取消不存在的 2 月 29 日不能連帶刪除今天同名活動",async()=>{
 reset();await call("取消日程",{date:"2025-02-29",keyword:"會議"});assert.deepEqual(mock.removed,[]);
});
test("P367 跨週改期寫失敗，原週日程不能先被刪除",async()=>{
 reset();mock.items[0].date="2024-12-31";
 const res=await call("修改日程",{itemId:"same",date:"2025-01-07"});if(res.error!=="寫入失敗")throw Error(JSON.stringify(res));
 assert.deepEqual(mock.removed,[]);
});
test("P368 正常一週日程不得回傳殘缺 JSON",async()=>{
 reset();mock.items=Array.from({length:18},(_,i)=>({...base,id:String(i),title:"工作"+i}));
 const res=await call("檢視日程",{date:day});if(!res.success)throw Error(res.error);
 assert.doesNotThrow(()=>JSON.parse(res.data));
});
test("P369 無副檔名的檔案網址應能依標題辨識圖片",async()=>{
 reset();const res=await call("傳送檔案",{title:"照片.png",url:"media-store://demo"});
 assert.equal(res.mediaAttachments[0].type,"image");
});
test("P370 播放器明確回傳失敗不能當作播放成功",async()=>{
 reset();const res=await call("播放音樂",{query:"測試"});if(res.userNotice!=="未能播放")throw Error("fixture");
 assert.equal(res.success,false);
});
test("P371 字串 false 不該清空原佇列並啟播",async()=>{
 reset();await call("加入播放列表",{songId:"trk_demo",replace:"false",playFirst:"false"});
 assert.deepEqual(mock.flags,{replace:false,playFirst:false});
});
test("P372 不合法的負分鐘不能自動排成 1 分鐘後",async()=>{
 reset();await call("稍後主動聯絡",{intent:"提醒",delayMinutes:-5});assert.equal(mock.wakes.length,0);
});
test("P373 全形 ３０ 分鐘不能靜默改成 15 分鐘",async()=>{
 reset();await call("稍後主動聯絡",{intent:"提醒",delayMinutes:"３０"});assert.notEqual(mock.wakes[0]?.delayMinutes,15);
});
test("P374 小紅書裸網域分享連結要認得",()=>{
 assert.equal(localFn("lib/tool-executor.ts","isXiaohongshuUrl")("https://xhslink.com/demo"),true);
});
test("P375 成功但沒正文的工具不能被提示詞寫成未知錯誤",()=>{
 assert.doesNotMatch(tool.formatToolResults([{name:"測試",success:true,data:""}]),/未知錯誤/);
});
test("對照 正規式開關已生效，跳脫的左括號和量詞可以一起命中",()=>{
 assert.equal(hit({key:"^\\(a{1,3}$",content:"遇到括號",use_regex:true} as any,"(aa"),true);
});
