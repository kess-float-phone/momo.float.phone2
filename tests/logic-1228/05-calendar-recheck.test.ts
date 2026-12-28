import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const cache=new Map<string,string>();
function unit(path:string,imports:any,global:any={}) {
  const js=cache.get(path)??ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  cache.set(path,js);const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>={}) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={startTransition:(fn:Function)=>fn(),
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
  const source=readFileSync(file.includes("/")?file:"components/memory/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??fallback,...Object.values(env));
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
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import * as U from "../../lib/calendar-utils";
import * as month from "../../lib/calendar-month";
import * as layout from "../../lib/calendar-layout";
import * as lunar from "../../lib/lunar";
import * as holidays from "../../lib/taiwan-holidays";
import * as digits from "../../lib/number-draft";
import * as speech from "../../lib/spoken-time";
import * as groups from "../../lib/worldbook-groups";
import * as scenes from "../../lib/worldbook-scenes";
import * as chain from "../../lib/worldbook-chain";
import * as macro from "../../lib/macro-engine";
import * as names from "../../lib/user-macro";
import {isWorldBookEntryActivated} from "../../lib/llm-prompt-assembler";
const week="2024-02-26",day="2024-02-29",next="2024-03-01",cancelled={at:"2024-02-27T00:00Z",id:"原話"};
const event=(opts:any={})=>({id:"m",date:day,title:"剪頭髮",startTime:"09:00",endTime:"10:00",location:"家",source:"generated",
  createdAt:"2024-01-01T00:00Z",updatedAt:"2024-01-01T00:00Z",...opts});
const line=(date=day,start="09:00",end="10:00",title="剪頭髮")=>[date,"週四",start,end,"家","🍎",title,"空閒","買花"].join("|");
function fixture(){
  const data=new Map<string,string>();
  const kv={registerKvMigration(){},kvGet:(k:string)=>data.get(k)??null,kvSet:(k:string,v:string)=>data.set(k,v),kvRemove:(k:string)=>data.delete(k)};
  const window=Object.assign(new EventTarget(),{setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},matchMedia:()=>({matches:true})});
  const env:any={clock:"2024-02-29T12:00:00+08:00",zone:"Asia/Taipei",gone:false,lock:true,paused:false,closed:false,
    chars:[{id:"a",name:"阿生",persona:"我是{{char}}，會插花",personality:"慢熱"},{id:"b",name:"阿明",persona:"畫家"}],
    user:"小滿",books:[],canMeet:true,recall:0,calls:[],assembled:[],sessions:[],hidden:[],view:1,output:async()=>line()+"\n【排完】"};
  class Clock extends Date{constructor(...args:any[]){super(...(args.length?args:[env.clock]) as [any])}static now(){return +new Date(env.clock)}}
  const globals={window,Date:Clock,document:Object.assign(new EventTarget(),{visibilityState:"visible"})};
  const imports:any={"./kv-db":kv,"./keep-unreadable":unit("lib/keep-unreadable.ts",{"./kv-db":kv}),"./calendar-utils":U,"./clip-text":unit("lib/clip-text.ts",{}),"./taiwan-holidays":holidays,
    "./real-world/types":{REAL_WORLD_KEY:"rw"},"./character-storage":{loadCharacters:()=>env.chars},
    "./character-world-storage":{areCharactersInSameWorld:()=>true,getCharacterWorldGroup:()=>({id:"world",relations:[{fromCharacterId:"a",toCharacterId:"b",label:"鄰居"}]})},
    "./settings-storage":{resolveUserIdentity:(id:string)=>({name:env.users?.[id]??env.user}),loadApiConfigs:()=>[{id:"api",defaultModel:"測試"}],
      resolveBinding:(_:any,id:string)=>({apiConfigId:"api",worldBookIds:env.bind?.[id]??env.books.map((b:any)=>b.id)}),
      loadBindingConfig:()=>({}),loadPresets:()=>[],loadWorldBooks:()=>env.books,loadRegexes:()=>[]},
    "./world-setting-priority":{meetingInviteAllowed:()=>env.canMeet},
    "./chat-storage":{loadChatSessions:()=>env.sessions,loadChatMessages:()=>[],loadChatAppSettings:()=>({})},
    "./her-corrections":{cancelledPlanItems:()=>[],matchCancelledPlans:()=>new Map(),cancellationUndone:()=>false,cancellationOf:()=>null},
    "./char-routine":{loadCharRoutine:()=>null,scheduleTimeZoneOf:()=>env.zone},
    "./real-world/prompt":{isAiSelfCharacter:()=>false},"./gone":{isCharacterGone:()=>env.gone},
    "./auto-api-pause":{isAutoApiPaused:()=>env.paused},"./next-paint":{nextPaint:async()=>{}},
    "./macro-engine":macro,"./user-macro":names,"./worldbook-groups":groups,"./worldbook-chain":chain,"./worldbook-scenes":scenes,
    "./llm-prompt-assembler":{isWorldBookEntryActivated,assemblePromptPayload:(i:any)=>{env.assembled.push(i);return [{role:"system",content:i.scheduleSummary}]}},
    "./memory-usage-log":{recordAppRecall:()=>env.recall++},"./memory-storage":{loadMemoryConfig:()=>({})},
    "./memory-service":{retrieveCoreMemoriesForPrompt:async()=>["核心"],retrieveMemoriesForPrompt:async()=>["長期"]},
    "./memory-injector":{formatCoreMemories:String,formatLongTermMemories:String},
    "./short-term-assembler":{prepareShortTermContext:()=>({recentBlocks:[],unifiedRecentItems:[],wbActivationContext:"最近對話"})},
    "./custom-sticker-storage":{getCustomStickerNames:()=>"",getCustomStickerExample:()=>""},
    "./char-goals":{buildGoalsScheduleLine:()=>"目標種花"},"./char-wallet":{buildWalletScheduleLine:()=>"錢包123元"},
    "./char-life":{snapshotLife:()=>({ongoing:[],goals:[]}),buildLifeScheduleLines:()=>"",lifeStepRules:()=>[],saveLifeProgress(){}},
    "./generation-runs":{beginGenerationRun:()=>()=>{},claimAcrossTabs:async()=>env.lock?()=>{}:null},
    "./generation-journal":{isPageClosing:()=>env.closed,beginGenerationJournal:()=>({end(){},append(){}})},
    "./provider-error-text":{explainProviderError:()=>null,isStreamingUnsupportedError:(e:any)=>e.message==="unsupported"},
    "./llm-cut":{llmCutReason:(s:string)=>s},"./chat-engine":{
      previewMessagesForApi:(_:any,__:any,m:any)=>m,
      sendLLMRequest:async(...args:any[])=>{env.calls.push(args[2]);args[5]?.onFinishReason?.(env.finish);return env.output(false)},
      sendLLMStreamRequest:async(...args:any[])=>{env.calls.push(args[2]);args[5]?.onFinishReason?.(env.finish);return {content:await env.output(true),interrupted:env.interrupted}}
    }};
  function load(name:string){return imports["./"+name]=unit("lib/"+name+".ts",imports,globals)}
  const time=load("character-time"),changes=load("schedule-changes"),user=load("schedule-user-plan"),threads=load("schedule-threads"),
    s=load("calendar-storage"),now=load("schedule-now"),rel=load("schedule-relations"),e=load("calendar-engine"),batch=load("calendar-batch"),
    period=load("menstrual-storage"),auto=load("auto-schedule"),attempt=load("calendar-auto-attempt"),prompt=load("prompt-time");
  const put=(items:any[],id="a",w=week)=>s.replaceCalendarWeekItems("character",id,w,items);
  const list=(id="a",w=week)=>s.loadCalendarWeekPlan("character",id,w)?.items??[];
  const ask=(dates=[day])=>e.generateWeeklyCalendarSchedule("character","a",week,undefined,{dates});
  const msg=(ids=["a","b"])=>batch.buildBatchMessages(batch.planScheduleBatches(ids,week)[0],week).map((m:any)=>m.content).join("\n");
  return {env,globals,imports,load,data,kv,window,put,list,ask,msg,s,e,batch,rel,user,now,period,time,changes,threads,auto,attempt,prompt};
}
test("對照 兩月、週一起首、閏日、時段起訖、月界和表情 D01 D02",()=>{
  const {s,list}=fixture();assert.equal(U.getWeekStartIso(U.parseIsoDate("2025-01-05")),"2024-12-30");
  assert.equal(U.getWeekDates(week)[4],next);assert.equal(month.monthDays({year:2024,month:1}).length,29);
  assert.deepEqual([539,540,599,600].map(minute=>month.agendaStateOf(event(),{date:day,minute})),["later","now","now","past"]);
  assert.equal(U.sanitizeScheduleEmoji(" 👩🏽‍⚕️ "),"👩🏽‍⚕️");
  s.upsertCalendarScheduleItem("character","a",week,event({detail:"a".repeat(79)+"🙂"}));assert.ok(list()[0].detail.isWellFormed());
  for(const t of ["","-1:00","24:00","０:００","0.1","0,000","1\n2","🍎","字".repeat(10000)])assert.equal(U.normalizeTime(t),null);
  assert.equal(U.normalizeTime(" 0:00 "),"00:00");assert.equal(month.clampMonthOffset(13),12);
});
test("CA01 平年閏日不應通過",()=>assert.ok(fixture().s.validateScheduleDraft(event({date:"2025-02-29"}))));
test("CA02 合法一位數時間排序",()=>assert.equal(U.sortScheduleItems([event({startTime:"9:00"}),event({startTime:"10:00",endTime:"11:00"})])[0].startTime,"9:00"));
test("CA03 旗幟 emoji",()=>assert.equal(U.sanitizeScheduleEmoji("🇹🇼"),"🇹🇼"));
test("CA04 手動事項管線前半不能消失",()=>{
  const b=fixture();b.s.upsertCalendarScheduleItem("character","a",week,event({source:"manual",title:"小滿|牙醫"}));assert.equal(b.list()[0].title,"小滿|牙醫");
});
test("CA05 空白時分驗證與儲存應一致",()=>{
  const b=fixture(),i=event({startTime:" 9:00 "});assert.equal(b.s.validateScheduleDraft(i),null);
  b.s.upsertCalendarScheduleItem("character","a",week,i);assert.equal(b.list().length,1);
});
test("CA06 取消中的內層欄位不可污染快取",()=>{
  const b=fixture();b.put([event({cancelled})]);b.list()[0].cancelled.id="外部修改";assert.equal(b.list()[0].cancelled.id,cancelled.id);
});
test("CA07 取消手動行程不應擋空檔",()=>{
  const b=fixture();b.put([event({source:"manual",cancelled})]);
  b.s.cloneWeekPlanWithManualEdits("character","a",week,[event({id:"新",title:"讀書"})],[day]);
  assert.ok(b.list().some((i:any)=>i.id==="新"));
});
test("CA08 已取消的下週行程不可列為之後約好",()=>{
  const b=fixture();b.put([event({date:"2024-03-04",kind:"meetup",cancelled})],"a","2024-03-04");
  assert.doesNotMatch(b.s.formatCalendarScheduleForPrompt("character","a",week),/之後已經約好的/);
});
test("CA09 上週的未完事件不應讀到明天",()=>{
  const {threads:t}=fixture();t.saveScheduleThreads("a",next,["還沒發生"]);assert.deepEqual(t.loadScheduleThreads("a",day),[]);
});
test("CA10 未完事件跨冬令七天邊界",()=>{
  const old=process.env.TZ;try{process.env.TZ="America/New_York";
    const {threads:t}=fixture();t.saveScheduleThreads("a","2024-10-31",["七天"]);assert.equal(t.loadScheduleThreads("a","2024-11-07").length,1);
  }finally{process.env.TZ=old}
});
test("CA11 空白未完不應有內容",()=>assert.deepEqual(fixture().threads.parseThreadLines("未完：   "),[]));
test("CA12 未完事件表情安全",()=>assert.ok(fixture().threads.parseThreadLines("未完："+"甲".repeat(39)+"🍎")[0].isWellFormed()));
test("CA13 刪除各自的驚喜不能連刪另一個人",()=>{
  const b=fixture();const i=event({title:"瞞著阿明訂蛋糕"});b.put([event({title:"瞞著阿生準備禮物"})],"b");
  b.rel.syncSharedSchedule("a",i,null);assert.equal(b.list("b").length,1);
});
test("CA14 只有備註提到對方的兩件事不可連動改地點",()=>{
  const b=fixture(),i=event({detail:"不要讓阿明知道"});b.put([event({title:"買書",detail:"送給阿生"})],"b");
  b.rel.syncSharedSchedule("a",i,{...i,location:"醫院"});assert.equal(b.list("b")[0].location,"家");
});
test("CA15 同名者的行程不可一併被刪",()=>{
  const b=fixture();b.env.chars.push({id:"c",name:"阿明"});
  for(const id of ["b","c"])b.put([event({title:"和阿生唱歌"})],id);
  b.rel.syncSharedSchedule("a",event({title:"和阿明唱歌"}),null);assert.ok(b.list("b").length+b.list("c").length>0);
});
test("CA16 否定同行不得放進對方的行程提示",()=>{
  const b=fixture();b.put([event({title:"不跟阿生吃飯，自己去看診",location:"私密診間"})],"b");
  assert.doesNotMatch(b.rel.buildRelatedScheduleLines("a",week,[day]).join("\n"),/私密診間/);
});
test("CA17 同行者的使用者別名不應帶到別人的安排",()=>{
  const b=fixture();b.env.users={a:"小滿",b:"小雪"};
  b.put([event({title:"陪小雪找阿生",location:"小雪家"})],"b");
  assert.doesNotMatch(b.rel.buildRelatedScheduleLines("a",week,[day]).join("\n"),/小雪/);
});
test("CA18 一個字的使用者私事進群",()=>{
  const b=fixture();b.env.user="月";const x=b.rel.toGroupVisibleItem(event({title:"與月看診",location:"診間"}),"a","月");
  assert.equal(x.location,"");
});
test("CA19 群共用項目不應透過圖示洩漏私事",()=>{
  const b=fixture();assert.equal(b.rel.toGroupVisibleItem(event({agreed:true,emoji:"🏥"}),"a").emoji,undefined);
});
test("CA20 約的是同事並非使用者",()=>{
  const b=fixture();assert.equal(b.user.isUserPromise(event({agreed:true,title:"跟同事吃飯",detail:"替小滿買便當"}),b.user.loadUserPlanContext("a")),false);
});
test("CA21 未約好的單字名活動也要標示",()=>{
  const b=fixture();b.env.user="月";assert.equal(b.user.isUnagreedUserPlan(event({title:"跟月打遊戲"}),b.user.loadUserPlanContext("a")),true);
});
test("CA22 取消記號重複 id 不應動到他週手動項",()=>{
  const b=fixture();b.put([event({agreed:true})]);b.put([event({agreed:true,source:"manual",date:"2024-03-04"})],"a","2024-03-04");
  b.imports["./her-corrections"].matchCancelledPlans=(_:string,items:any[])=>new Map([[items[0],cancelled]]);
  b.load("cancelled-plans").settleCancelledPlans("a");assert.equal(b.list("a","2024-03-04")[0].cancelled,undefined);
});
test("對照 同行同步、真正約定隔離、已取消不在此刻、明日不當今天",()=>{
  const b=fixture(),i=event({title:"和阿明打球"});b.put([event({title:"和阿生打球"})],"b");
  assert.deepEqual(b.rel.syncSharedSchedule("a",i,{...i,location:"體育場"}),["阿明"]);assert.equal(b.list("b")[0].location,"體育場");
  const v=b.rel.toGroupVisibleItem({...i,title:"和小滿打球",detail:"私人",agreed:true},"a");
  assert.deepEqual([v.title,v.location,v.detail],["有私人安排","",undefined]);
  b.put([event({cancelled}),event({date:next,id:"明天"})]);
  assert.equal(b.now.describeScheduleNow("a",new Date(day+"T09:10"),"Asia/Taipei"),"無");
});
test("CA23 夜班接續撞到凌晨一點已有行程",()=>{
  const b=fixture();const items=b.e.parseScheduleLines(line(day,"22:30","07:00","睡覺")+"\n"+line(next,"01:00","02:00","值班"),[day,next]);
  assert.equal(items.filter((i:any)=>i.date===next&&i.startTime<"02:00"&&i.endTime>"01:00").length,1);
});
test("CA24 23:59 跨日後的完整七小時消失",()=>{
  const b=fixture();assert.ok(b.e.parseScheduleLines(line(day,"23:59","07:00","夜班"),[day,next]).some((i:any)=>i.date===next));
});
test("CA25 同一事件兩行重複",()=>{
  const b=fixture();b.e.saveScheduleText("a",week,[day],line()+"\n"+line(),false);assert.equal(b.list().length,1);
});
test("CA26 只有昨天跨日那一段的今天不算完整",()=>{
  const b=fixture();const result=b.e.saveScheduleText("a",week,[day,next],line(day,"22:30","07:00")+"\n【排完】",false);
  assert.ok(result.incomplete.includes(next));
});
test("CA27 單日斷在早上仍標記已細排",()=>{
  const b=fixture();const r=b.e.saveScheduleText("a",week,[day],line(),true);
  assert.deepEqual(r.incomplete,[day]);assert.equal(b.e.isScheduleDayRefined("a",day),false);
});
test("CA28 明確截斷在 21 點不能視為排好",()=>{
  const b=fixture();const r=b.e.saveScheduleText("a",week,[day],line(day,"20:00","21:00"),true);assert.deepEqual(r.incomplete,[day]);
});
test("CA29 中斷不應清光之前未完事件",()=>{
  const b=fixture();b.threads.saveScheduleThreads("a","2024-02-28",["修車"]);b.e.saveScheduleText("a",week,[day],line(),true);
  assert.equal(b.threads.loadScheduleThreads("a",day).length,1);
});
test("CA30 截斷日不應吞掉舊晚餐",()=>{
  const b=fixture();b.put([event({title:"晚餐",startTime:"18:00",endTime:"19:00"})]);b.e.saveScheduleText("a",week,[day],line(),true);
  assert.ok(b.list().some((i:any)=>i.title==="晚餐"));
});
test("CA31 生成全部遇到手動重疊不應回傳已新增一筆",()=>{
  const b=fixture();b.put([event({source:"manual"})]);const r=b.e.saveScheduleText("a",week,[day],line(),false);
  assert.equal(r.items.length,b.list().filter((i:any)=>i.source==="generated").length);
});
test("CA32 串流中斷欄位不能忽略",async()=>{
  const b=fixture();b.env.interrupted=true;assert.equal((await b.e.requestScheduleText({ownerName:"甲"},[],true)).cut,true);
});
test("CA33 串流長度結束原因",async()=>{
  const b=fixture();b.env.finish="length";assert.equal((await b.e.requestScheduleText({ownerName:"甲"},[],true)).cut,true);
});
test("CA34 串流不支援改一般請求的呼叫數",async()=>{
  const b=fixture();b.env.output=async(stream:boolean)=>{if(stream)throw Error("unsupported");return line()+"\n"+line(next)+"\n【排完】"};
  const r=await b.ask([day,next]);assert.equal(r.calls,b.env.calls.length);
});
test("CA35 只生成今天應跟角色當地日期",async()=>{
  const b=fixture();b.env.zone="America/Los_Angeles";b.env.clock="2024-03-01T00:30+08:00";
  await b.e.generateTodayCalendarSchedule("character","a");assert.match(b.env.calls[0].at(-1).content,/生成 2024-02-29/);
});
test("CA36 沒有回覆的單日生成不應記想起",async()=>{
  const b=fixture();b.env.output=async()=>{throw Error("斷線")};await b.ask();assert.equal(b.env.recall,0);
});
test("CA37 預覽與實際錢包和目標上下文不一致",async()=>{
  const b=fixture();const r=await b.e.previewCalendarPromptPayload("character","a",week);await b.ask();
  assert.match(b.env.calls[0].at(-1).content,/錢包123元/);assert.match(r.messages.at(-1).content,/錢包123元/);
});
test("CA38 選取過去日期仍排",async()=>{
  const b=fixture();await b.e.generateWeeklyCalendarSchedule("character","a",week,"2024-02-26");assert.equal(b.env.calls.length,0);
});
test("CA39 只排一日傳到另一週卻存進本週",async()=>{
  const b=fixture();b.env.output=async()=>line("2024-03-04");await b.e.generateWeeklyCalendarSchedule("character","a",week,"2024-03-04");
  assert.equal(b.list().length,0);
});
test("CA40 啟動前跨分頁協調拋錯不應永遠忙碌",async()=>{
  const b=fixture();b.imports["./generation-runs"].claimAcrossTabs=async()=>{throw Error("拒絕")};
  await b.ask().catch(()=>{});assert.equal(b.e.generatingOwners.has("a"),false);
});
test("對照 單人組裝入口傳角色卡、綁定書與長短期記憶，預覽不記次",async()=>{
  const b=fixture();b.env.books=[{id:"on"},{id:"off"}];b.env.bind={a:["on"]};
  await b.e.previewCalendarPromptPayload("character","a",week);assert.equal(b.env.recall,0);
  const i=b.env.assembled[0];assert.deepEqual([i.character.personality,i.worldBooks.map((x:any)=>x.id),i.coreMemories,i.longTermMemories,i.worldBookActivationContext],
    ["慢熱",["on"],"核心","長期","最近對話"]);
  const r=await b.ask();assert.ok(r.success,r.error);assert.equal(b.env.recall,1);assert.equal(b.list().length,1);
});
test("對照 等回覆已刪角、拒跨頁、重按與中途手動新增",async()=>{
  const b=fixture();b.env.lock=false;await b.ask();assert.equal(b.env.calls.length,0);
  b.env.lock=true;b.env.gone=true;await b.ask();assert.equal(b.list().length,0);
  b.env.gone=false;const p=b.ask();assert.equal((await b.ask()).success,false);
  b.put([event({source:"manual",title:"手動"})]);await p;assert.equal(b.list()[0].title,"手動");
});
test("CA41 同本書因甲人設啟動卻套在乙身上",()=>{
  const b=fixture();b.env.books=[{id:"book",entries:[{uid:1,key:"插花",content:"{{char}}拿過花藝冠軍"}]}];
  const text=b.msg();assert.match(text,/阿生拿過花藝冠軍/);assert.doesNotMatch(text,/阿明拿過花藝冠軍/);
});
test("CA42 多人使用不同身分時共享書的使用者名稱",()=>{
  const b=fixture();b.env.users={a:"小滿",b:"小雪"};b.env.books=[{id:"book",entries:[{uid:1,constant:true,content:"熟客是{{user}}"}]}];
  assert.doesNotMatch(b.msg(),/熟客是使用者/);
});
test("CA43 共用條目重複展開後超過設定上限",()=>{
  const b=fixture();b.env.books=[{id:"book",entries:[{uid:1,constant:true,content:"{{char}}"+"雨".repeat(35000)}]}];
  assert.equal(b.batch.planScheduleBatches(["a","b"],week).length,2);
});
test("CA44 單一人設大於六萬字",()=>{
  const b=fixture();b.env.chars[0].persona="雨".repeat(60001);
  assert.equal(b.batch.planScheduleBatches(["a"],week).length,0);
});
test("CA45 已取消活動不應進多人近期公開日程",()=>{
  const b=fixture();b.put([event({date:"2024-02-28",title:"取消的旅行",cancelled})]);
  assert.doesNotMatch(b.msg(),/取消的旅行/);
});
test("CA46 批次未完事件單字名關聯過濾",()=>{
  const b=fixture();b.env.user="月";b.threads.saveScheduleThreads("a",day,["和月去私密診間"]);assert.doesNotMatch(b.msg(),/私密診間/);
});
test("CA47 批次要求從中午以後開始但仍補寫早上",async()=>{
  const b=fixture();b.env.output=async()=>"A|"+line()+"\n【排完】";await b.batch.generateScheduleBatches(["a"],week);
  assert.match(b.env.calls[0][0].content,/12:00 之後/);assert.equal(b.list().length,0);
});
test("CA48 所有輸出都被手動項目擋住卻顯示已排好",async()=>{
  const b=fixture();b.env.clock="2024-03-03T05:00+08:00";const sunday="2024-03-03";b.put([event({date:sunday,source:"manual"})]);
  b.env.output=async()=>"A|"+line(sunday)+"\n【排完】";const r=await b.batch.generateScheduleBatches(["a"],week);
  assert.equal(b.list().length,1);assert.notEqual(r.progress.a.status,"done");
});
test("CA49 通知不會改過去，但等待期間已過完的行程消失",async()=>{
  const b=fixture();b.put([event({title:"剛離開",startTime:"12:01",endTime:"12:05"})]);
  b.env.output=async()=>{b.env.clock=day+"T12:12+08:00";return "A|"+line(day,"14:00","15:00")+"\n【排完】"};
  await b.batch.generateScheduleBatches(["a"],week);assert.ok(b.list().some((i:any)=>i.title==="剛離開"));
});
test("CA50 補跑時一位已刪不應再傳角色卡",async()=>{
  const b=fixture();b.env.output=async()=>{b.env.gone=true;b.env.chars=[];return "A|"+line()};
  await b.batch.generateScheduleBatches(["a"],week);assert.equal(b.env.calls.length,1);
});
test("CA51 一人已刪不應丟掉可對準代號的另一人",()=>{
  const b=fixture();b.batch.recoverBatchText(["a","deleted"].map(id=>({id,dates:[day],today:day,nowMinute:0})),week,"A|"+line());
  assert.equal(b.list().length,1);
});
test("CA52 自動生成接受未來的最近聊天",async()=>{
  const b=fixture();b.env.sessions=[{contactId:"a",updatedAt:"2030-02-01T00:00:00Z"}];
  await b.auto.maybeAutoGenerateSchedules();assert.equal(b.env.calls.length,0);
});
test("CA53 每週自動生成字串 false 不應成真",()=>{
  const b=fixture();b.data.set("ai_phone_calendar_config_v1",JSON.stringify({autoGenerateEnabled:"false"}));
  assert.equal(Boolean(b.s.loadCalendarConfig().autoGenerateEnabled),false);
});
test("CA54 跨分頁被擋沒有生成卻已耗掉當天嘗試",async()=>{
  const b=fixture();b.env.sessions=[{contactId:"a",updatedAt:b.env.clock}];b.env.lock=false;
  await b.auto.maybeAutoGenerateSchedules();b.env.lock=true;await b.auto.maybeAutoGenerateSchedules();assert.ok(b.env.calls.length>0);
});
test("對照 世界書場景、隱藏、停用、機率、姓名與批次隱私",()=>{
  const b=fixture();b.env.books=[{id:"book",entries:[
    {uid:1,key:"插花",content:"可用資料"},{uid:2,constant:true,scenes:["private"],content:"僅私聊"},
    {uid:3,constant:true,hiddenFromChar:true,content:"隱藏資料"},{uid:4,disable:true,constant:true,content:"停用資料"},
    {uid:5,key:"插花",useProbability:true,probability:0,content:"零機率"}
  ]}];b.put([event({title:"和小滿見面",kind:"meetup",detail:"獨有的秘密細節",source:"manual"})]);
  const out=b.msg();assert.match(out,/可用資料/);assert.match(out,/我是阿生/);assert.match(out,/慢熱/);
  assert.doesNotMatch(out,/獨有的秘密細節|僅私聊|和小滿見面|長期記憶資料|錢包123|目標種花|隱藏資料|停用資料|零機率/);
  assert.deepEqual(b.batch.splitBatchOutput("X|錯\nA|甲\nB|乙",2),["甲","乙"]);
});
test("對照 批次上限、重複 id、停用與當日嘗試去重",async()=>{
  const b=fixture();b.env.chars.push(...["c","d","e"].map(id=>({id,name:id})));
  const ids=["a","a","b","c","d","e"];const plan=b.batch.planScheduleBatches(ids,week);
  assert.deepEqual(plan.map((p:any)=>p.members.length),[4,1]);assert.deepEqual(b.batch.planScheduleBatches(ids,"2024-03-04").map((p:any)=>p.members.length),[3,2]);
  b.env.sessions=[{contactId:"a",updatedAt:b.env.clock}];b.auto.setAutoScheduleEnabled("a",false);
  await b.auto.maybeAutoGenerateSchedules();assert.equal(b.env.calls.length,0);
  b.auto.setAutoScheduleEnabled("a",true);await b.auto.maybeAutoGenerateSchedules();const n=b.env.calls.length;
  assert.ok(n>0);await b.auto.maybeAutoGenerateSchedules();assert.equal(b.env.calls.length,n);
});
const appPath="components/calendar-app.tsx",detailPath="components/calendar/detail-page.tsx",editPath="components/calendar/event-edit-modal.tsx";
function calendar(){
  const b=fixture();const notices:string[]=[];
  const imp:any=Object.fromEntries(Object.entries(b.imports).map(([k,v])=>[k.replace("./","@/lib/"),v]));
  Object.assign(imp,{"@/lib/character-view":{visibleCharacters:(_:string,chars:any[])=>chars.filter(c=>!b.env.hidden.includes(c.id)),allHiddenIn:()=>false,hasCustomOrder:()=>false},
    "@/components/ui/use-character-view":{useCharacterView:()=>b.env.view},"@/lib/use-generation-running":{useGenerationRunning:()=>false},
    "@/lib/cancelled-plans":{settleCancelledPlans(){}},"@/lib/number-draft":digits,"@/lib/calendar-month":month,
    "@/lib/calendar-layout":layout,"@/lib/lunar":lunar});
  const v=mount(appPath,"PhoneCalendarApp",imp,b.globals);
  const draw=()=>v.render({onClose(){},onNotice:(s:string)=>notices.push(s)});
  const root=()=>draw().find(n=>n.props.itemsByDate).props;
  const pick=(name:string)=>{root().ownerStrip.props.children[0].props.children.find((n:any)=>n.props["aria-label"]===name).props.onClick();draw();draw()};
  const click=(s:string)=>draw().find(n=>n.type==="button"&&[n.props["aria-label"],n.props.children].flat().includes(s)).props.onClick();
  const draft=()=>draw().find(n=>n.props.draft)?.props;
  const edit=mount(editPath,"CalendarEventEditModal",imp,b.globals);
  const move=(date:string)=>edit.render(draft()).find(n=>n.props.type==="date").props.onChange({target:{value:date}});
  const start=()=>{click("行程操作選單");click("只生成今天");return click("確認")};
  draw();draw();return {...b,notices,imp,draw,root,pick,click,draft,move,start};
}
test("CA55 單日行程往前改期不應自動多出三天",()=>{
  const b=calendar();b.put([event()]);b.pick("阿生");b.root().onEditItem(b.list()[0]);b.move("2024-02-26");b.draft().onSave();assert.equal(b.list().length,1);
});
test("CA56 等回覆切角色後不能把甲清單放到乙",async()=>{
  const b=calendar();b.pick("阿生");const p=b.start();b.pick("阿明");await p;
  const screen=b.root();assert.equal(screen.ownerName,"阿明");assert.equal(screen.itemsByDate.get(day)?.length??0,0);
});
test("CA57 等回覆切回自己不應出現甲行程",async()=>{
  const b=calendar();b.pick("阿生");const p=b.start();b.pick("小滿");await p;
  assert.equal(b.root().itemsByDate.get(day)?.length??0,0);
});
test("CA58 切角色後舊批次進度不得覆蓋新清單",()=>{
  const b=calendar();b.put([event()]);b.pick("阿生");b.click("行程操作選單");b.click("一起排多個角色");
  const batch=b.draw().find(n=>n.props.onSaved).props;batch.onClose();b.pick("阿明");batch.onSaved();assert.equal(b.root().itemsByDate.size,0);
});
test("CA59 角色隱藏後編輯中資料不可落到使用者",()=>{
  const b=calendar();b.pick("阿生");b.click("行程操作選單");b.click("新增行程");b.draft().onChange({title:"角色私事"});
  b.env.hidden=["a"];b.env.view++;b.draw();b.draw();b.draft()?.onSave();
  assert.equal(b.s.loadOwnerCalendarPlans("user","self").length,0);
});
test("CA60 儲存中跨週失敗不能先刪舊筆",()=>{
  const b=calendar();b.put([event()]);b.pick("阿生");b.root().onEditItem(b.list()[0]);b.move("2024-03-04");
  const save=b.kv.kvSet;b.kv.kvSet=(k,v)=>{if(k==="ai_phone_calendar_plans_v1"&&v.includes("2024-03-04"))throw Error("full");save(k,v)};
  try{b.draft().onSave()}catch{}assert.equal(b.list().length,1);
});
test("CA61 編輯時另一頁已刪，舊草稿不得直接復活",()=>{
  const b=calendar();b.put([event()]);b.pick("阿生");b.root().onEditItem(b.list()[0]);b.put([]);b.draft().onSave();
  assert.equal(b.list().length,0);
});
test("CA62 每頁天數改動不能覆蓋別頁剛存的主題",()=>{
  const b=calendar();b.root().onOpenTimeline();b.root().onOpenDaysPicker();
  b.s.saveCalendarConfig({...b.s.loadCalendarConfig(),theme:"mint"});b.draw().find(n=>n.props.className==="calendar-days-option").props.onClick();
  assert.equal(b.s.loadCalendarConfig().theme,"mint");
});
test("CA63 角色日期與今天標示矛盾",()=>{
  const b=calendar();b.env.zone="America/Los_Angeles";b.env.clock="2024-03-01T00:30+08:00";b.pick("阿生");
  const m=b.root();assert.equal(m.todayIso,m.ownerNow().date);
});
test("CA64 角色時間軸紅線與月頁現在不一致",()=>{
  const b=calendar();b.env.zone="America/Los_Angeles";b.pick("阿生");const minute=b.root().ownerNow().minute;
  b.root().onOpenTimeline();const view=mount(detailPath,"CalendarDetailPage",b.imp,b.globals);
  const label=view.render(b.root()).find(n=>n.props.className==="calendar-now-badge").props.children;
  assert.equal(U.timeToMinutes(label),minute);
});
test("CA65 夏令結束隔天時間軸不可重複",()=>{
  const tz=process.env.TZ;try{process.env.TZ="America/New_York";
    const plus=localFn(detailPath,"addDaysIso",{...U,DAY_MS:86400000});assert.equal(plus("2024-11-03",1),"2024-11-04");
  }finally{process.env.TZ=tz}
});
test("CA66 夏令開始後回上週日不可回到週六",()=>{
  const tz=process.env.TZ;try{process.env.TZ="America/New_York";
    const addDaysIso=localFn(detailPath,"addDaysIso",{...U,DAY_MS:86400000});assert.equal(localFn(detailPath,"sundayStartOf",{...U,addDaysIso})("2024-03-11"),"2024-03-10");
  }finally{process.env.TZ=tz}
});
test("CA67 兩分鐘的最後行程超出當日時間軸",()=>{
  const [r]=layout.layoutDayEvents([event({startTime:"23:57",endTime:"23:59"})]);assert.ok(r.top+r.height<=24*layout.CALENDAR_HOUR_HEIGHT);
});
test("CA68 更新時間含時區時近期角色順序",()=>{
  const b=calendar();b.env.sessions=[{contactId:"a",updatedAt:"2025-01-01T00:00:00+08:00"},{contactId:"b",updatedAt:"2024-12-31T17:00:00Z"}];
  b.root().onOpenTimeline();b.root().onOpenCycleSettings();b.draw().find(n=>n.props.className==="calendar-menstrual-care-toggle").props.onClick();assert.equal(b.draw().find(n=>n.props.className==="calendar-period-care-avatar").props.children[0].props.name,"阿明");
});
test("對照 空白草稿留字、31 天上限、32 天拒絕、月跨週、手動保留",()=>{
  const b=calendar();b.click("新增事項");b.draft().onChange({title:"  ",location:"還在"});b.draft().onSave();
  assert.equal(b.draft().draft.location,"還在");assert.match(b.notices.at(-1)!,/事項/);
  b.draft().onChange({title:"  測試🙂 ",date:"2024-02-01",endDate:"2024-03-03"});b.draft().onSave();assert.match(b.notices.at(-1)!,/31/);
  b.draft().onChange({endDate:"2024-03-02"});b.draft().onSave();
  const all=b.s.loadOwnerCalendarPlans("user","self").flatMap((p:any)=>p.items);assert.equal(all.length,31);assert.equal(all[0].title,"測試🙂");
});
test("對照 月曆滑動 43、44 px、邊緣與取消",()=>{
  const b=calendar();const v=mount("components/calendar/month-page.tsx","CalendarMonthPage",b.imp,b.globals);
  const desk=()=>v.render(b.root()).find(n=>n.props.className==="calendar-desk").props;
  const drag=(start:number,end:number,cancel=false)=>{const d=desk();d.onTouchStart({touches:[{clientX:start,clientY:1}]});if(cancel)d.onTouchCancel();d.onTouchEnd({changedTouches:[{clientX:end,clientY:1}]})};
  drag(100,57);drag(24,100);drag(100,56,true);assert.equal(b.root().selectedIso,day);
  drag(100,56);assert.equal(b.root().selectedIso,next);
});
test("CA69 未來才開始卻從明天起標示預計",()=>{
  const p=fixture().period,c=p.startCurrentPeriod("2024-03-10");
  assert.equal(p.buildMenstrualDayMap(next,"2024-03-16",[],c).has(next),false);
});
test("CA70 取消舊結束不可吃掉另一個進行中起點",()=>{
  const p=fixture().period;p.startCurrentPeriod("2024-01-01");p.finishCurrentPeriod("2024-01-05");p.startCurrentPeriod(day);
  p.cancelFinishCurrentPeriod("2024-01-05");assert.equal(p.loadMenstrualConfig().currentPeriodStartDate,day);
});
test("CA71 已完成區間內仍可重複開始",()=>{
  const b=calendar(),p=b.period;p.startCurrentPeriod("2024-02-25");p.finishCurrentPeriod(day);
  b.root().onOpenTimeline();b.root().onOpenCycleSettings();const d=b.draw().find(n=>n.props.label==="週期設定").props;d.onClose();
  // 重新開啟，讓畫面從相同的儲存區載入完整紀錄
  const v=mount(appPath,"PhoneCalendarApp",b.imp,b.globals);
  const props=()=>v.render({onClose(){}}).find(n=>n.props.itemsByDate).props;
  props().onSelectDay("2024-02-27");
  assert.ok(!props().cyclePanel.props.children.flat().some((c:any)=>c?.props?.children==="經期來了"));
});
test("CA72 週期天數小數無提示進位",()=>{
  const p=fixture().period;const c={...p.loadMenstrualConfig(),cycleLength:28.5};assert.ok(p.validateMenstrualSettings(c)||p.saveMenstrualConfig(c).cycleLength===28.5);
});
test("CA73 第二次預測前一天不再有提前關心",()=>{
  const p=fixture().period,c={...p.loadMenstrualConfig(),enabled:true,periodCareEnabled:true};
  const records=[{startDate:"2024-01-01",endDate:"2024-01-05"}];
  assert.equal(p.getMenstrualPeriodCareEvent(records,c,"2024-02-25")?.phase,"before");
});
test("CA74 未來才記錄開始卻阻擋今天開始",()=>{
  const p=fixture().period,c=p.startCurrentPeriod("2024-03-10");
  assert.equal(p.getMenstrualSummary([],c,day).isPeriodActive,false);
});
test("CA75 匯入結束早於開始的紀錄",()=>{
  const b=fixture();b.data.set("ai_phone_menstrual_records_v1",JSON.stringify([{startDate:next,endDate:day}]));
  assert.equal(b.period.loadMenstrualRecords().length,0);
});
test("CA76 平年閏日仍是有效經期起點",()=>{
  const b=fixture();b.data.set("ai_phone_menstrual_config_v1",JSON.stringify({currentPeriodStartDate:"2025-02-29"}));
  assert.equal(b.period.loadMenstrualConfig().currentPeriodStartDate,null);
});
test("CA77 日期時間標籤忽略使用者指定時區",()=>{
  const b=fixture();b.data.set("rw",JSON.stringify({user:{timeZone:"America/Los_Angeles"}}));
  const instant="2024-03-01T00:30:00+08:00",ctx=b.time.buildCharacterTimeContext(null,new Date(instant));
  assert.match(ctx.systemTime,/2月29日/);
  assert.match(b.prompt.formatPromptTimestamp(instant,b.prompt.getPromptTimestampOptionsForTimeContext(ctx)),/2024-02-29/);
});
test("CA78 壞設定連讀不應恢復舊時區",()=>{
  const b=fixture();b.data.set("rw",JSON.stringify({user:{timeZone:"Europe/London"}}));b.time.getSystemTimeZone();b.data.set("rw","{");
  const initial=b.time.getSystemTimeZone();assert.equal(b.time.getSystemTimeZone(),initial);
});
test("CA79 關閉時間感知後不應殘留虛擬曆時間戳",()=>{
  const {prompt:p}=fixture();const stamp=p.formatPromptEventLabel("私聊","2024-03-01T00:00Z",true,{era:{name:"星曆",offset:-2000,ancientHours:false}});
  assert.equal(p.stripPromptEventTimestamps(stamp),"[私聊]");
});
test("對照 CA80 下午中文時間中間空格",()=>assert.equal(speech.readSpokenTime("下午 3 點半見"),"15:30"));
test("CA81 一件事的下班時間不該擋掉明確約定",()=>assert.equal(speech.readSpokenTime("下午五點下班，晚上七點見面"),"19:00"));
test("CA82 過長時分不可截尾",()=>assert.equal(speech.readSpokenTime("我們約 119:30"),null));
test("CA83 09:30 和 10:30 同格式不同待遇",()=>assert.equal(speech.readSpokenTime("10:30 見"),"10:30"));
test("CA84 上午與 19 點矛盾不應採用",()=>assert.equal(speech.readSpokenTime("明天上午19:00"),null));
test("CA85 兩條同日提醒不因模糊人名片段誤綁",()=>{
  const b=fixture();b.put([event({title:"和你看電影",agreed:true})]);
  b.imports["./letter-post"]=letters;const w=b.load("plan-wakes");
  assert.equal(w.planForWake("a","和你打電話",+new Date(day+"T08:30")),undefined);
});
import * as letters from "../../lib/letter-post";
import * as rested from "../../lib/rested-topics";
function cool(){
  const b=fixture();b.imports["./letter-post"]=letters;b.imports["./rested-topics"]=rested;
  const c=b.load("plan-cooldown");const args={characterId:"a",plans:[{text:"花轎",loose:true}],timeZone:"Asia/Taipei",now:+new Date(day+"T20:00"),skip:[],
    history:[{role:"assistant",content:"花轎",createdAt:day+"T10:00"}]};
  return {c,args};
}
test("CA86 約定移除後仍會進冷卻提示",()=>{
  const {c,args}=cool();assert.equal(c.coolingPlans(args).length,1);assert.deepEqual(c.coolingPlans({...args,plans:[],history:[]}),[]);
});
test("CA87 收回後仍靠已存提及繼續禁止",()=>{
  const {c,args}=cool();assert.equal(c.coolingPlans(args).length,1);
  assert.deepEqual(c.coolingPlans({...args,history:[{...args.history[0],isRetracted:true}]}),[]);
});
test("CA88 他年同月日被當作今天到期",()=>{
  const {c,args}=cool();assert.equal(c.coolingPlans({...args,plans:[{text:"2028/02/29 花轎",loose:true}]}).length,1);
});
test("對照 經期範圍、起訖、連按、撤銷、開關和提前一天",()=>{
  const p=fixture().period;
  for(const [cycleLength,periodLength] of [[21,2],[60,10]])assert.equal(p.validateMenstrualSettings({cycleLength,periodLength}),null);
  for(const [cycleLength,periodLength] of [[20,2],[61,10],[28,1],[28,11]])assert.ok(p.validateMenstrualSettings({cycleLength,periodLength}));
  p.startCurrentPeriod("2024-01-01");assert.ok(p.finishCurrentPeriod("2024-01-05").saved);assert.equal(p.finishCurrentPeriod("2024-01-05").saved,false);
  const r=p.loadMenstrualRecords(),c=p.loadMenstrualConfig();assert.equal(r.length,1);
  assert.equal(p.getMenstrualPeriodCareEvent(r,c,"2024-01-28"),null);
  assert.equal(p.getMenstrualPeriodCareEvent(r,{...c,periodCareEnabled:true},"2024-01-28").phase,"before");
  assert.ok(p.cancelFinishCurrentPeriod("2024-01-05").restored);assert.equal(p.loadMenstrualRecords().length,0);
});
test("對照 正常時間、跨年連假、農曆、約定變動、去重和約定提醒",()=>{
  assert.equal(speech.readSpokenTime("晚上七點半"),"19:30");assert.equal(speech.readSpokenTime("晚上七點或八點"),null);
  assert.equal(holidays.getTaiwanHoliday("2027-12-31")?.isMakeup,true);assert.equal(lunar.getLunarInfoByIso("2024-02-10")?.dayLabel,"初一");
  const b=fixture(),i=event({agreed:true}),j={...i,location:"車站"};b.changes.noteScheduleChange("a","m",i,j);
  assert.equal(b.changes.loadScheduleChanges("a",day,[j]).length,1);
  b.changes.noteScheduleChange("a","m",j,i);assert.equal(b.changes.loadScheduleChanges("a",day,[i]).length,0);
  b.put([i]);b.imports["./letter-post"]=letters;const w=b.load("plan-wakes");
  const fire=+new Date(day+"T08:30");assert.equal(w.planForWake("a","剪頭髮",fire)?.id,"m");b.put([i,{...i,id:"n"}]);
  assert.equal(w.planForWake("a","剪頭髮",fire),undefined);
});

function duplicated(){
 const b=calendar();b.put([event({title:"第一週"})]);b.put([event({title:"第二週",date:"2024-03-04"})],"a","2024-03-04");
 b.pick("阿生"); b.root().onEditItem(b.list("a","2024-03-04")[0]);
 return b;
}
test("CX01 編輯第二週的同編號事件不可刪掉前週",()=>{
 const b=duplicated();b.draft().onChange({title:"第二週新標題"});b.draft().onSave();
 assert.deepEqual(b.list().map((x:any)=>x.title),["第一週"]);
});
test("CX02 刪第二週不能刪第一週",()=>{
 const b=duplicated();b.draft().onDelete();b.click("確認刪除");
 assert.deepEqual([b.list().length,b.list("a","2024-03-04").length],[1,0]);
});
test("CX03 下一日只有跨夜及壞行，已排的晚餐仍須保留",()=>{
 const b=fixture();b.put([event({date:next,title:"晚餐",startTime:"18:00",endTime:"19:00"})]);
 b.e.saveScheduleText("a",week,[day,next],line(day,"22:00","07:00","睡覺")+"\n"+next+"|週五|",true);
 assert.ok(b.list().some((x:any)=>x.title==="晚餐"));
});
test("CX04 整日生成被手動行程完全擋掉不應更新未完進度",()=>{
 const b=fixture();b.put([event({source:"manual",title:"值班"})]);
 b.threads.saveScheduleThreads("a","2024-02-28",["複習英文"]);
 if(b.threads.loadScheduleThreads("a",day)[0]?.text!=="複習英文")throw Error("未完未寫入");
 const r=b.e.saveScheduleText("a",week,[day],line()+"\n【排完】",false);
 if(!r.blocked)throw Error("應擋下");
 assert.equal(b.threads.loadScheduleThreads("a",day)[0]?.text,"複習英文");
});
test("CX05 單字名字在句首，被漏進多人提示",()=>{
 const b=fixture();b.env.user="月";b.threads.saveScheduleThreads("a",day,["月的私人診斷結果"]);
 assert.doesNotMatch(b.msg(),/私人診斷結果/);
});
test("CX06 和同事逛街，替小滿買便當不能變成跟小滿約好",()=>{
 const b=fixture();
 assert.equal(b.user.isUserPromise(event({agreed:true,title:"跟同事逛街順便替小滿買便當"}),b.user.loadUserPlanContext("a")),false);
});
test("CX07 早上十點零五分",()=>assert.equal(speech.readSpokenTime("早上十點零五分見"),"10:05"));
test("CX08 上午時間加了空白仍然矛盾",()=>assert.equal(speech.readSpokenTime("上午 我們 19:30 見"),null));
test("CX09 前一年有兩個空白分隔日期，不是今天",()=>{
 assert.equal(localFn("lib/plan-cooldown.ts","dueToday")("2023年  3月1日出發","2024-03-01"),false);
});
test("對照 去年與今年、單字名常用詞、無效月日、閏日",()=>{
 const due=localFn("lib/plan-cooldown.ts","dueToday");
 assert.equal(due("2023年3月1日出發","2024-03-01"),false);
 assert.equal(due("2024年3月1日出發","2024-03-01"),true);
 assert.equal(fixture().user.namesUser("到月底再說",{names:[],short:["月"]}),false);
 assert.equal(U.isRealIsoDate("2024-02-29"),true);assert.equal(U.isRealIsoDate("2025-02-29"),false);
});
