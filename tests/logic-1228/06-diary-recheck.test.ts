import "../memory/helpers/env";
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
import * as clip from "../../lib/clip-text";
import * as order from "../../lib/time-order";
import * as u from "../../lib/diary-entry-utils";
import * as plan from "../../lib/diary-entry-timer-plan";
import * as types from "../../lib/diary-entry-types";
const recent="ai_phone_diary_entries_v1",old="ai_phone_diary_entries_old_",timerKey="ai_phone_diary_entry_timer_settings_v1";
const day="2024-02-29T20:00:00+08:00";
const sample=(p:any={})=>({id:"id",characterId:"a",characterName:"阿生",title:"日常",mood:"",weather:"",tags:[],body:"摘草莓",blocks:[],createdAt:day,...p});
const parse=(p:any,cut=false)=>u.parseDiaryEntryContent(JSON.stringify(p),cut);
const timer=(extra:any={})=>({enabled:true,characterIds:["a"],intervalHours:24,lastRunAtByCharacter:{a:"2024-02-28T12:00Z",b:"2024-02-28T12:00Z"},...extra});
function gate(){let open!:(value?:any)=>void;const ready=new Promise<any>(r=>open=r);return {open,ready}}
const app="components/diary/diary-entries-app.tsx";
function book(){
 const data=new Map<string,string>(),tasks=new Map<number,Function>();
 const env:any={clock:day,chars:[{id:"a",name:"阿生",persona:"喜歡花"},{id:"b",name:"阿明",persona:"車手"}],hidden:[],deleted:[],calls:[],assembly:[],recall:0,removed:[],out:async()=>JSON.stringify(sample()),notices:[]};
 const kv={registerKvMigration(){},kvGet:(k:string)=>data.get(k)??null,kvSet:(k:string,v:string)=>data.set(k,v),
   kvKeysWithPrefix:(p:string)=>[...data.keys()].filter(k=>k.startsWith(p)),kvRemove:(k:string)=>data.delete(k),
   kvSetAsync:async(k:string,v:string)=>{data.set(k,v);await env.afterSet?.(k)}};
 let id=0;
 const window=Object.assign(new EventTarget(),{setTimeout:(fn:Function)=>{tasks.set(++id,fn);return id},clearTimeout:(i:number)=>tasks.delete(i)});
 window.addEventListener("global-notice",(e:any)=>env.notices.push(e.detail));
 const document=Object.assign(new EventTarget(),{getElementById:()=>({}),body:{style:{overflow:"auto",touchAction:"auto"}},documentElement:{style:{}},visibilityState:"visible"});
 class Clock extends Date{constructor(...args:any[]){super(...(args.length?args:[env.clock]) as [any])}static now(){return Date.parse(env.clock)}}
 const globals={window,document,Date:Clock};
 const gone=(id:string)=>env.deleted.includes(id);
 const mods:any={"./kv-db":kv,"./keep-unreadable":unit("lib/keep-unreadable.ts",{"./kv-db":kv}),"./clip-text":clip,"./time-order":order,"./diary-entry-types":types,"./diary-entry-utils":u,"./diary-entry-timer-plan":plan,
   "./theme-storage":{deleteThemeAsset:async(id:string)=>env.removed.push(id),getThemeAssetDataUrl:async(id:string)=>"data:"+id,
    saveThemeAssetFromBlob:async(file:any,_type:string,id:string)=>{await env.waitFile?.(file);return id??file.name}},
   "./gone":{isCharacterGone:gone,isCharacterGoneError:(e:any)=>e.message==="deleted",assertCharacterHere:(id:string)=>{if(gone(id))throw Error("deleted")}},
   "./character-storage":{loadCharacters:()=>env.chars},"./next-paint":{nextPaint:async()=>{}},
   "./auto-api-pause":{isAutoApiPaused:()=>env.pause},"./bg-timer":{bgSetInterval:()=>()=>{}},
   "./settings-storage":{loadBindingConfig:()=>({}),resolveBinding:(_:any,id:string)=>({apiConfigId:"test",worldBookIds:[id]}),
    loadApiConfigs:()=>[{id:"test",defaultModel:"model"}],loadPresets:()=>[],loadWorldBooks:()=>[{id:"a"},{id:"b"}],loadRegexes:()=>[],
    resolveUserIdentity:()=>({name:"小滿"}),resolveRerankApiConfig:()=>null},
   "./memory-storage":{loadMemoryConfig:()=>({})},"./memory-rerank":{isRerankReady:()=>false},
   "./short-term-assembler":{prepareShortTermContext:()=>({wbActivationContext:"花",recentBlocks:["昨天"],unifiedRecentItems:[]})},
   "./memory-service":{retrieveMemoriesForPrompt:async()=>{await env.waitMemory?.();return ["長期"]},retrieveCoreMemoriesForPrompt:async()=>["核心"]},
   "./memory-injector":{formatLongTermMemories:String,formatCoreMemories:String},"./memory-usage-log":{recordAppRecall:()=>env.recall++},
   "./calendar-storage":{buildCalendarScheduleMarker:()=>"行程"},"./char-routine":{characterWeekStart:()=>day},
   "./char-goals":{buildGoalsPromptLine:()=>"目標"},"./char-life":{buildLifePromptLine:()=>"生活"},"./mood-tracker":{buildMoodPromptLine:()=>"心情"},"./now-moment":{buildLiveNowPromptLine:()=>"此刻"},
   "./app-styles":{appStyleRule:()=>"風格",savedAppStyle:()=>({id:"writing"})},"./length-limits":{lengthLimitRule:()=>"字數"},"./real-world/prompt":{resolveAiSelfModelName:()=>""},
   "./llm-prompt-assembler":{assemblePromptPayload:(x:any)=>{env.assembly.push(x);return [{role:"system",content:x.diaryEntryContext}]}},
   "./chat-engine":{ChatEngineError:Error,previewMessagesForApi:(_:any,__:any,m:any)=>m,sendLLMRequest:async(...args:any[])=>{env.calls.push(args);return env.out(...args)}},
   "./llm-cut":{llmCutReason:(r:string)=>r==="length"},"./usage-log":{explainRequestFailure:String},"./media-cache-storage":{deleteMediaRef:async()=>{}},
   "./image-generation-service":{ImageGenerationError:Error,generateImageFromConfiguredApi:async()=>{await env.waitImage?.();return {blob:new Blob(),mediaRef:"test"}},explainImageGenerationGap:()=>null},
   "./character-view":{hiddenIdsIn:()=>env.hidden,orderByCharacter:(x:any)=>x,orderCharacters:(x:any)=>x}};
 const load=(key:string)=>mods["./"+key]=unit("lib/"+key+".ts",mods,globals);
 const s=load("diary-entry-storage"),track=load("diary-generating-tracker"),eng=load("diary-entry-engine"),timerSvc=load("diary-entry-timer-service"),photo=load("diary-photo");
 const imp:any=Object.fromEntries(Object.entries(mods).map(([k,v])=>[k.replace("./","@/lib/"),v]));
 imp["@/lib/diary-generating-tracker"]={useDiaryGenerating:()=>env.chars.map((c:any)=>c.id).filter(track.isDiaryGenerating)};
 imp["@/components/ui/use-character-view"]={useCharacterView:()=>env.hidden,useVisibleCharacters:(_:string,c:any[])=>c.filter(i=>!env.hidden.includes(i.id))};
 const props={onBack(){},onNotice:(m:string)=>env.notices.push(m)};
 function screen(){
  const m=mount(app,"DiaryEntriesApp",imp,globals);const draw=()=>m.render(props);draw();
  const click=(cls:string)=>draw().find(x=>x.props.className===cls).props.onClick();
  const write=()=>{click("diary-write-btn");return draw().find(x=>x.props.onGenerateMany).props.onGenerateMany};
  return {draw,click,write,close:m.close};
 }
 return {env,data,globals,imp,screen,s,eng,track,timerSvc,photo,tasks,mods,load};
}
test("對照 J01、J02，舊版不同時區清單及無標題表情",()=>{
 const {s}=book();s.saveDiaryEntries([sample({createdAt:"2025-01-01T00:01:00+08:00"}),sample({id:"b",createdAt:"2024-12-31T23:30:00Z"})]);
 assert.deepEqual(s.loadDiaryEntries().map((x:any)=>x.id),["b","id"]);assert.ok(s.normalizeDiaryEntry(sample({title:"",body:"a".repeat(19)+"🙂"})).title.isWellFormed());
});
test("對照 空白、標題、純文、換行、標籤 5、待辦 10、分段 18",()=>{
 for(const t of ["   ","\r\n",'{"title":"沒有內文"}'])assert.throws(()=>u.parseDiaryEntryContent(t),/沒寫完整/);
 assert.equal(u.parseDiaryEntryContent(" 0 -1 0.1 1,000 １２３ 🍎\r\n 換行  ").body,"0 -1 0.1 1,000 １２３ 🍎\n 換行");
 const p=parse({tags:"甲、乙 甲，丙,丁,戊,己",blocks:[{type:"todo",items:Array(11).fill("吃飯")},...Array(18).fill("段落")]});
 assert.equal(p.tags.length,5);assert.equal(p.blocks.length,18);assert.equal((p.blocks[0] as any).items.length,10);
});
test("DI01 已寫完正文不因分段半截標成未完成",()=>assert.ok(!u.parseDiaryEntryContent('{"body":"完稿","blocks":[{"text":"開').cut));
test("DI02 只有 text 已完整回傳",()=>assert.ok(!parse({text:"這篇寫完了"},true).cut));
test("DI03 純文超過三千字無標示",()=>{const p=u.parseDiaryEntryContent("甲".repeat(3000)+"結尾");assert.ok(p.cut||p.body.endsWith("結尾"))});
test("DI04 JSON 六千字後半篇消失",()=>{const p=parse({body:"甲".repeat(6000)+"結尾"});assert.ok(p.cut||p.body.endsWith("結尾"))});
test("DI05 截字表情",()=>assert.ok(parse({body:"甲".repeat(5999)+"🍎"}).body.isWellFormed()));
test("DI06 標籤末端表情",()=>assert.ok(parse({tags:["a".repeat(15)+"🍎"],body:"日記"}).tags[0].isWellFormed()));
test("DI07 只有物件的 body 不是日記",()=>assert.throws(()=>parse({body:{}})));
test("DI08 字串 false 不是已完成",()=>assert.equal((parse({blocks:[{type:"todo",items:[{text:"泡茶",done:"false"}]}]}).blocks[0] as any).items[0].done,false));
test("DI09 分段少了最後一句",()=>{const p=parse({body:"收到邀請，但最後我沒去。",blocks:["收到邀請"]});assert.match(JSON.stringify(u.readableDiaryBlocks(p)),/沒去/)});
test("DI10 圖說不能算進正文覆蓋率",()=>{const p=parse({body:"甲".repeat(80)+"結尾",blocks:[{type:"image",description:"景色".repeat(60)}]});assert.match(JSON.stringify(u.readableDiaryBlocks(p)),/結尾/)});
test("DI11 第 11 行遺失",()=>{const p=parse({body:"甲\n".repeat(10)+"結尾"});assert.match(JSON.stringify(u.readableDiaryBlocks(p)),/結尾/)});
test("DI12 只有更正後文字不要先刪掉同一句",()=>{const c:any=parse({blocks:[{type:"correction",replacement:"我去"}]}).blocks[0];assert.notEqual(c.text,c.replacement)});
test("DI13 跨年時區排序送入組裝器前倒置",()=>{
 const {s}=book();s.saveDiaryEntries([sample({title:"先",createdAt:"2025-01-01T00:01:00+08:00"}),sample({id:"b",title:"後",createdAt:"2024-12-31T23:30:00Z"})]);
 assert.match(u.formatDiaryEntryContext(s.loadDiaryEntries()).split("#2")[0],/title: 後/);
});
test("DI14 520 字記憶提示表情",()=>assert.ok(u.formatDiaryEntryContext([sample({body:"a".repeat(519)+"🥹"})]).isWellFormed()));
test("DI15 純文附思考段不能存到日記",()=>assert.doesNotMatch(u.parseDiaryEntryContent("<think>草稿</think>晚安").body,/草稿/));
test("DI16 轉義換行存成空文",()=>assert.throws(()=>parse({body:"\\n"})));
test("DI17 只有待辦的備份內容未進文字欄",()=>assert.match(book().s.normalizeDiaryEntry(sample({body:"",blocks:[{type:"todo",items:["買麵包"]}]})).body,/買麵包/));
test("DI18 大寫段落解析和讀檔不同",()=>{const x=sample({body:"",blocks:[{type:"IMAGE",description:"狗"}]});assert.deepEqual(book().s.normalizeDiaryEntry(x).blocks,parse(x).blocks)});
test("DI19 同批重複 id 不該報覆蓋本機一筆",async()=>{const {s}=book();assert.deepEqual(await s.mergeImportedDiaries(JSON.stringify([sample(),sample()]),true),{added:1,replaced:0})});
test("DI20 空白備份覆蓋原文",async()=>{const {s}=book();s.saveDiaryEntries([sample()]);await s.mergeImportedDiaries(JSON.stringify([sample({body:"  "})]),true);assert.equal(s.loadDiaryEntries()[0].body,"摘草莓")});
test("DI21 角色不同但 id 相同",async()=>{const {s}=book();s.saveDiaryEntries([sample()]);await s.mergeImportedDiaries(JSON.stringify([sample({characterId:"b",body:"另一人"})]),true);assert.ok(s.loadDiaryEntries().some((x:any)=>x.characterId==="a"))});
test("DI22 匯入替換後照片沒清理",async()=>{const {s,env}=book();s.saveDiaryEntries([sample({photo:{source:"upload",assetId:"diary_photo_1"}})]);await s.mergeImportedDiaries(JSON.stringify([sample()]),true);assert.deepEqual(env.removed,["diary_photo_1"])});
test("DI23 最新日記損毀時原文或備份應留下",()=>{const {data,s}=book();data.set(recent,"[{");s.createDiaryEntry(sample());assert.ok(data.get(recent)==="[{"||JSON.parse(data.get("float_unreadable_saves_v1")||"{}")[recent]==="[{")});
test("DI24 非陣列舊段存新篇後被刪",()=>{const {data,s}=book();data.set(old+"0001","{}");s.createDiaryEntry(sample());assert.equal(data.get(old+"0001"),"{}")});
test("DI25 合併備份寫舊段期間新寫的消失",async()=>{
 const {s,env}=book(),g=gate();env.afterSet=()=>g.ready;
 const p=s.mergeImportedDiaries(JSON.stringify(Array.from({length:501},(_,i)=>sample({id:"i"+i}))),false);
 await tick();s.createDiaryEntry(sample({body:"新篇"}));g.open();await p;assert.ok(s.loadDiaryEntries().some((x:any)=>x.body==="新篇"));
});
test("DI26 同一段重複 id",()=>{const {s,data}=book();data.set(recent,JSON.stringify([sample(),sample()]));assert.equal(s.loadDiaryEntries().length,1)});
test("DI27 字串 false 會自行開定時",()=>{const {s,data}=book();data.set(timerKey,JSON.stringify(timer({enabled:"false"})));assert.equal(s.loadDiaryEntryTimerSettings().enabled,false)});
test("DI28 字型比例空格誤當最小值",()=>{const {s,data}=book();data.set(s.DIARY_ENTRY_FONT_SCALE_KEY,"  ");assert.equal(s.loadDiaryEntryFontScale(),1)});
test("對照 0、1、500、501、700、701、搬移重複與同分、共享圖",()=>{
 const {s,data,env}=book();assert.deepEqual(s.loadDiaryEntries(),[]);
 for(const n of [1,500,501,700,701]){s.saveDiaryEntries(Array.from({length:n},(_,i)=>sample({id:String(i)})));assert.equal(s.loadDiaryEntries().length,n)}
 const photo={source:"upload",assetId:"diary_photo_k"};s.saveDiaryEntries([sample({photo}),sample({photo,id:"two"})]);data.set(old+"0001",JSON.stringify([sample({body:"過期"})]));
 assert.equal(s.loadDiaryEntries().length,2);assert.equal(s.loadDiaryEntries()[0].body,"摘草莓");s.deleteDiaryEntry("id");assert.equal(env.removed.length,0);s.deleteDiaryEntry("two");assert.equal(env.removed.length,1);
});
test("對照 指定卡、書、三種記憶、近況、字數風格、同名隔離、預覽和重按",async()=>{
 const {env,s,eng,track}=book();
 s.saveDiaryEntries([sample(),sample({id:"b",characterId:"b",body:"乙的秘密"})]);
 await eng.previewDiaryEntryPromptPayload("a",s.loadDiaryEntries());
 assert.equal(env.recall,0);assert.equal(env.calls.length,0);
 const g=gate();env.out=()=>g.ready;
 const first=eng.generateDiaryEntryForCharacter("a",s.loadDiaryEntries());await tick();
 await assert.rejects(()=>eng.generateDiaryEntryForCharacter("a",[],"timer"),/正在寫/);
 assert.equal(env.calls.length,1);assert.ok(track.isDiaryGenerating("a"));
 g.open("今天開心");await first;assert.equal(track.isDiaryGenerating("a"),false);
 for(const x of env.assembly){
  assert.equal(x.character.persona,"喜歡花");assert.deepEqual(x.worldBooks,[{id:"a"}]);assert.equal(x.worldBookActivationContext,"花");
  assert.equal(x.longTermMemories,"長期");assert.equal(x.coreMemories,"核心");assert.deepEqual(x.recentBlocks,["昨天"]);assert.equal(x.scheduleSummary,"行程");
  assert.doesNotMatch(x.diaryEntryContext,/乙的秘密/);assert.match(x.diaryEntryContext,/摘草莓/);
 }
 assert.match(JSON.stringify(env.calls[0][2]),/目標.*生活.*心情.*此刻.*風格.*字數/);
});
test("DI29 等記憶時刪除角色仍送請求",async()=>{
 const {env,eng}=book(),g=gate();env.waitMemory=()=>g.ready;
 const p=eng.generateDiaryEntryForCharacter("a",[]);await tick();env.deleted=["a"];env.chars=env.chars.slice(1);g.open();await assert.rejects(p,/deleted/);
 assert.equal(env.calls.length,0);
});
test("DI30 生成前已刪日記進模型",async()=>{
 const {s,env,eng}=book(),g=gate();env.waitMemory=()=>g.ready;s.saveDiaryEntries([sample()]);
 const p=eng.generateDiaryEntryForCharacter("a",s.loadDiaryEntries());await tick();s.deleteDiaryEntry("id");g.open();await p;
 assert.doesNotMatch(env.calls[0][2][0].content,/摘草莓/);
});
test("DI31 斷線召回次數",async()=>{
 const {env,eng}=book();env.out=async()=>{throw Error("斷線")};await assert.rejects(()=>eng.generateDiaryEntryForCharacter("a",[]),/斷線/);assert.equal(env.recall,0);
});
test("DI32 排到未來的日記被當成過去",async()=>{
 const {eng,env,s}=book();s.saveDiaryEntries([sample({body:"明年的祕密",createdAt:"2025-02-28T23:00Z"})]);
 await eng.generateDiaryEntryForCharacter("a",s.loadDiaryEntries());assert.doesNotMatch(env.calls[0][2][0].content,/明年的祕密/);
});
test("DI33 寫入定時的日期跨午夜",async()=>{
 const {env,s,timerSvc}=book();s.saveDiaryEntryTimerSettings(timer());env.clock="2024-02-29T23:59:59+08:00";
 env.out=async()=>{env.clock="2024-03-01T00:01:00+08:00";return JSON.stringify({dateLabel:"2024.02.29",body:"今天閏日"})};
 await timerSvc.runDiaryEntryTimerCheck();assert.equal(s.loadDiaryEntries()[0].dateLabel,"2024.02.29");
});
test("DI34 兩頁讀舊設定都會打一次",async()=>{
 const a=book(),b=book();for(const x of [a,b])x.s.saveDiaryEntryTimerSettings(timer());
 await Promise.all([a.timerSvc.runDiaryEntryTimerCheck(),b.timerSvc.runDiaryEntryTimerCheck()]);
 assert.equal(a.env.calls.length+b.env.calls.length,1);
});
test("DI35 停用服務後又發下一位",async()=>{
 const {env,s,timerSvc}=book(),g=gate();s.saveDiaryEntryTimerSettings(timer({characterIds:["a","b"]}));env.out=()=>g.ready;
 timerSvc.startDiaryEntryTimerService();await tick();timerSvc.stopDiaryEntryTimerService();g.open("晚安");await tick();assert.equal(env.calls.length,1);
});
test("DI36 只有紀元零秒被視為未開始",()=>assert.deepEqual(plan.planDiaryTimer(timer({lastRunAtByCharacter:{a:"1970-01-01T00:00Z"}}),["a"],Date.parse(day)).due,["a"]));
test("對照 定時等號、跨年、閏日、未到、未開始、被刪、關閉及失敗提示不重試",async()=>{
 for(const start of ["2024-12-31T23:00Z","2024-02-28T23:59Z"]){
  const t=Date.parse(start),x=timer({characterIds:["a","a","gone","b"],lastRunAtByCharacter:{a:start}});
  assert.deepEqual(plan.planDiaryTimer(x,["a","b"],t+86400000-1),{due:[],unstarted:["b"]});assert.deepEqual(plan.planDiaryTimer(x,["a","b"],t+86400000).due,["a"]);
 }
 const {s,timerSvc,env}=book();s.saveDiaryEntryTimerSettings(timer({characterIds:["a","b"]}));
 env.out=async()=>{s.saveDiaryEntryTimerSettings(timer({enabled:false}));throw Error("斷線")};
 await timerSvc.runDiaryEntryTimerCheck();assert.equal(env.calls.length,1);assert.match(env.notices[0],/失敗/);
 s.saveDiaryEntryTimerSettings(timer());env.out=async()=>" ";await timerSvc.runDiaryEntryTimerCheck();await timerSvc.runDiaryEntryTimerCheck();
 assert.equal(env.calls.length,2);assert.equal(s.loadDiaryEntries().length,0);
});
test("DI37 重開後手動生成的內容沒有出現",async()=>{
 const {screen,env,s}=book(),g=gate();env.out=()=>g.ready;
 const a=screen(),p=a.write()(["a"]);await tick();a.close();const b=screen();assert.ok(b.draw().some(n=>n.props.role==="status"));
 g.open("最新的日記");await p;assert.equal(s.loadDiaryEntries().length,1);assert.ok(b.draw().some(n=>n.props.entry?.body==="最新的日記"));
});
test("DI38 手動批次甲成功要等乙回來才存",async()=>{
 const {screen,env,s}=book(),g=gate();env.out=async(...args:any[])=>args[4].characterName.includes("阿生")?"甲已完成":g.ready;
 const p=screen().write()(["a","b"]);await tick();const saved=s.loadDiaryEntries().length;g.open("乙");await p;assert.equal(saved,1);
});
test("DI39 手動跨日落款被替換",async()=>{
 const {screen,env,s}=book();env.clock="2024-02-29T23:59:59+08:00";env.out=async()=>{env.clock="2024-03-01T00:01:00+08:00";return JSON.stringify({dateLabel:"2024.02.29",body:"今天閏日"})};
 await screen().write()(["a"]);assert.equal(s.loadDiaryEntries()[0].dateLabel,"2024.02.29");
});
test("DI40 顯示首頁選過甲，成功寫乙後仍停在甲",async()=>{
 const {screen,s,env}=book();s.saveDiaryEntries([sample()]);const a=screen();a.click("diary-home-link");a.draw().find(x=>x.props.onPick).props.onPick("a");
 env.clock="2024-03-01T00:01:00+08:00";await a.write()(["b"]);assert.equal(a.draw().find(x=>x.props.entry).props.entry.characterId,"b");
});
test("DI41 閱讀中被刪後重讀舊內容",()=>{
 const {s,screen,globals,timerSvc}=book();s.saveDiaryEntries([sample()]);const a=screen();a.draw().find(x=>x.props.onOpen).props.onOpen();
 s.deleteDiaryEntry("id");globals.window.dispatchEvent(new Event(timerSvc.DIARY_ENTRIES_UPDATED_EVENT));
 assert.ok(!a.draw().some(n=>n.props.entry?.id==="id"));
});
test("DI42 閱讀中隱藏角色仍可開相片和重寫",()=>{
 const {s,screen,env}=book();s.saveDiaryEntries([sample()]);const a=screen();a.draw().find(x=>x.props.onOpen).props.onOpen();env.hidden=["a"];
 assert.ok(!a.draw().some(n=>n.props.entry?.id==="id"));
});
test("DI43 選好後角色隱藏仍生成",async()=>{
 const {imp,env}=book(),p=mount(app,"DiaryEntryWritePanel",imp),sent:string[]=[];
 const draw=()=>p.render({characters:env.chars.filter((c:any)=>!env.hidden.includes(c.id)),generatingCharacterIds:[],onGenerateMany:async(ids:string[])=>{sent.push(...ids);return false}});
 draw().find(n=>n.props.onToggle).props.onToggle("a");env.hidden=["a"];await draw().find(n=>n.props["aria-busy"]===false)?.props.onClick();assert.deepEqual(sent,[]);
});
test("DI44 書本清單表情預覽",()=>{
 const preview=mount(app,"DiaryEntryCardContent",book().imp).render({entry:sample({body:"字".repeat(129)+"🍎!",tags:[]})});
 assert.ok(preview.find(n=>n.props.className==="diary-entry-card-text").props.children.isWellFormed());
});
function dragBook(){
 const {s,screen,tasks,globals}=book();s.saveDiaryEntries([sample()]);
 const a=screen();a.click("diary-home-link diary-home-open");
 const row=()=>a.draw().find(n=>n.props.onPointerDown).props;
 const touch=(id:number,y=3)=>({pointerType:"touch",pointerId:id,currentTarget:{getBoundingClientRect:()=>({width:50,height:50})},clientX:4,clientY:y,preventDefault(){},stopPropagation(){}});
 const hold=()=>{row().onPointerDown(touch(1));[...tasks.values()][0]();a.draw()};
 return {hold,row,touch,tasks,globals,a};
}
test("DI45 第二指在長按期間移動後整頁鎖住",()=>{
 const {hold,row,touch,globals}=dragBook();hold();row().onPointerDown(touch(2));row().onPointerMove(touch(2,12));row().onPointerUp(touch(2,12));row().onPointerUp(touch(1));assert.equal(globals.document.body.style.overflow,"auto");
});
test("對照 60 與 61 筆、長按前滑動、取消解鎖、正常刪除",()=>{
 const {hold,row,touch,tasks,globals}=dragBook();row().onPointerDown(touch(1));row().onPointerMove(touch(1,12));assert.equal(tasks.size,0);
 hold();assert.equal(globals.document.body.style.overflow,"hidden");row().onPointerCancel(touch(1));assert.equal(globals.document.body.style.overflow,"auto");
 const {s,screen}=book();s.saveDiaryEntries(Array.from({length:61},(_,i)=>sample({id:"n"+i})));const a=screen();a.click("diary-home-link diary-home-open");
 assert.equal(a.draw().filter(n=>n.props.onPointerDown).length,60);a.draw().find(n=>n.props.onReach).props.onReach();assert.equal(a.draw().filter(n=>n.props.onPointerDown).length,61);
 a.draw().find(n=>n.props.onPointerDown).props.onClick(touch(1));a.draw().find(n=>n.props.onDelete).props.onDelete();a.draw().find(n=>n.props.onConfirm).props.onConfirm();assert.equal(s.loadDiaryEntries().length,60);
});
test("DI46 定時由另一畫面停用仍顯示開啟",()=>{
 const {s,screen,globals,timerSvc}=book();s.saveDiaryEntryTimerSettings(timer());const a=screen();s.saveDiaryEntryTimerSettings(timer({enabled:false}));
 globals.window.dispatchEvent(new Event(timerSvc.DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT));a.click("diary-home-link diary-home-timer");
 assert.equal(a.draw().find(n=>n.props.settings).props.settings.enabled,false);
});
test("DI47 舊面板直接縮短實際間隔無確認",()=>{
 const {s,screen,env,imp}=book();s.saveDiaryEntryTimerSettings(timer());const a=screen();a.click("diary-home-link diary-home-timer");
 const p=mount(app,"DiaryEntryTimerSettingsPanel",imp),draw=()=>p.render(a.draw().find(n=>n.props.settings).props);
 s.saveDiaryEntryTimerSettings(timer({intervalHours:100}));draw().find(n=>n.props.type==="number").props.onChange({target:{value:"25"}});
 draw().find(n=>n.props.type==="number").props.onBlur();assert.equal(s.loadDiaryEntryTimerSettings().intervalHours,100);
});
test("DI48 字型上傳慢蓋掉後選新字型",async()=>{
 const {screen,env,s}=book(),g=gate(),a=screen();env.waitFile=(file:any)=>file.name==="舊"?g.ready:null;
 const upload=(name:string)=>a.draw().find(n=>n.props.type==="file").props.onChange({target:{files:[{name}]}});
 const p=upload("舊");await upload("新");g.open();await p;assert.equal(s.loadDiaryEntryFontAssetId(),"新");
});
test("DI49 剛按還原字型卻被晚到檔案改回",async()=>{
 const {screen,env,s}=book(),g=gate(),a=screen();env.waitFile=()=>g.ready;
 const p=a.draw().find(n=>n.props.type==="file").props.onChange({target:{files:[{name:"舊"}]}});
 a.draw().find(n=>n.props.rightAction).props.rightAction.props.children[0].props.onClick();a.draw().find(n=>n.props.onReset).props.onReset();
 g.open();await p;assert.equal(s.loadDiaryEntryFontAssetId(),null);
});
test("DI50 已刪日記仍回報照片夾好",async()=>{
 const {s,photo,env}=book(),g=gate();s.saveDiaryEntries([sample()]);env.waitImage=()=>g.ready;
 const p=photo.generateDiaryPhoto(s.loadDiaryEntries()[0]);s.deleteDiaryEntry("id");g.open();const err=await p;assert.equal(env.removed.length,1);assert.ok(err);
});
test("DI51 舊上傳最後完成取代新選照片",async()=>{
 const {s,photo,env}=book(),g=gate();s.saveDiaryEntries([sample()]);env.waitFile=(f:any)=>f.name==="舊"?g.ready:null;
 const p=photo.uploadDiaryPhoto("id",{name:"舊"});await photo.uploadDiaryPhoto("id",{name:"新"});const wanted=s.loadDiaryEntries()[0].photo.assetId;g.open();await p;
 assert.equal(s.loadDiaryEntries()[0].photo.assetId,wanted);
});
test("DI52 生圖提示末尾半個 emoji",()=>assert.ok(book().photo.buildDiaryPhotoPrompt(sample({body:"字".repeat(299)+"🍋"})).isWellFormed()));
test("DI53 選完圖片後已匯入別人的同 id 日記",async()=>{
 const {s,photo,env}=book(),g=gate();s.saveDiaryEntries([sample()]);env.waitImage=()=>g.ready;
 const p=photo.generateDiaryPhoto(s.loadDiaryEntries()[0]);await s.mergeImportedDiaries(JSON.stringify([sample({characterId:"b"})]),true);g.open();await p;
 assert.equal(s.loadDiaryEntries()[0].photo,undefined);
});
test("對照 生圖失敗留原圖，手記一般和關動效的判斷",async()=>{
 const {s,env,photo}=book(),original={source:"upload",assetId:"diary_photo_first"};s.saveDiaryEntries([sample({photo:original})]);env.waitImage=async()=>{throw Error("中斷")};
 assert.equal(await photo.generateDiaryPhoto(s.loadDiaryEntries()[0]),"中斷");assert.deepEqual(s.loadDiaryEntries()[0].photo,original);
 for(const off of [false,true])assert.equal(unit("components/diary/diary-motion.ts",{}, {window:{},matchMedia:()=>({matches:false}),document:{querySelector:()=>off?{}:null}}).motionOff(),off);
});
import * as nutil from "../../lib/notewall-utils";
import * as ntypes from "../../lib/notewall-types";
import {NOTE_WALL_UI_ENABLED} from "../../lib/feature-flags";
const wall="components/diary/note-wall-app.tsx";
const note=(id="1",x:any={})=>nutil.normalizeNoteWallNote({id,author_id:"a",author_type:"character",author_name:"阿生",created_at:day,summary:"題",body:"我的便籤",...x})!;
function notes(){
 const b=book();b.mods["./kv-db"].registerDynamicPrefix=()=>{};b.mods["./llm-prompt-assembler"].formatChatTimestamp=String;
 const memory=b.load("notewall-memory");b.mods["./notewall-utils"]=nutil;
 const engine=b.load("notewall-engine");
 const api={fetchNoteWallComments:async()=>[] as any[],subscribeNoteWallChanges:()=>()=>{},createNoteWallComment:async(x:any)=>({id:"c",...x,createdAt:day})};
 b.imp["@/lib/notewall-client"]=api;b.imp["@/lib/notewall-types"]=ntypes;b.imp["@/lib/notewall-utils"]=nutil;
 b.imp["@/lib/account-context"]={useAccount:()=>({account:{id:"acc"}})};
 b.imp["@/lib/notewall-local"]={loadNoteWallTimerSettings:()=>({enabled:false}),saveNoteWallTimerSettings(){},getNoteWallLocalUserId:()=>"u"};
 Object.assign(b.globals.window,{setInterval:()=>1,clearInterval:()=>{}});
 const detail=mount(wall,"NoteDetail",b.imp,b.globals),props={note:note(),actorId:"u",userName:"小滿",onNotice:(m:string)=>b.env.notices.push(m)};
 const draw=()=>detail.render(props),comment=()=>draw().find(x=>x.props.placeholder==="寫評論").props;
 const submit=()=>draw().find(x=>x.props.onSubmit).props.onSubmit({preventDefault(){}});
 return {...b,memory,engine,api,draw,comment,submit};
}
test("對照 入口關閉、匿名署名、只回允許 id、去重與上限",async()=>{
 assert.equal(NOTE_WALL_UI_ENABLED,false);
 const {engine,env,api,comment,submit}=notes();
 await engine.previewNoteWallPromptPayload("b","note",[note("1",{is_anonymous:true})]);assert.doesNotMatch(env.assembly[0].noteWallContext,/阿生/);
 const ids=["a","b","c","d","e","f"];
 assert.deepEqual(nutil.parseNoteWallReplyContent(JSON.stringify(["bad","a",...ids].map(noteId=>({noteId,body:"好"}))),ids).map(x=>x.noteId),ids.slice(0,5));
 api.createNoteWallComment=async()=>{throw Error("斷線")};comment().onChange({target:{value:" 你好\n🙂 "}});await submit();
 assert.equal(comment().value," 你好\n🙂 ");assert.match(env.notices.at(-1),/斷線/);
});
test("DI54 關閉中的牆，送出後的新草稿被清空",async()=>{
 const {api,comment,submit}=notes(),g=gate();api.createNoteWallComment=async()=>g.ready;
 comment().onChange({target:{value:"第一則"}});const p=submit(),editable=!comment().disabled;if(editable)comment().onChange({target:{value:"新草稿"}});
 g.open({id:"1",body:"第一則",createdAt:day});await p;if(editable)assert.equal(comment().value,"新草稿");
});
test("DI55 初次讀取比送出晚",async()=>{
 const {api,comment,submit,draw}=notes(),g=gate();api.fetchNoteWallComments=()=>g.ready;
 comment().onChange({target:{value:"先寫入"}});await submit();assert.ok(draw().some(n=>n.props.children==="先寫入"));
 g.open([]);await tick();assert.ok(draw().some(n=>n.props.children==="先寫入"));
});
test("DI56 刪除 1 不應連 10 的記憶一起刪",()=>{
 const {memory:m}=notes();for(const id of ["1","10"])m.recordNoteWallCommentEvent({characterId:"a",characterName:"阿生",comment:{id:"c"+id,noteId:id,body:"好",createdAt:day}});
 m.deleteNoteWallProjectionEventsForNote("1");assert.deepEqual(m.loadNoteWallProjectionEntries("a").map((x:any)=>x.noteId),["10"]);
});
test("DI57 記憶讀取的時間偏移",()=>{
 const {memory:m}=notes();m.recordNoteWallNoteEvent({characterId:"a",characterName:"阿生",note:note("1",{created_at:"2024-12-31T23:00Z"})});
 assert.equal(m.loadNoteWallProjectionEntries("a",{afterTimestamp:"2025-01-01T00:00+08:00"}).length,1);
});
test("DI58 便籤自訂 CSS 填入提示範例",()=>{
 const {imp,globals}=notes(),p=mount(wall,"NoteComposer",imp,globals);
 const raw=p.render({draft:{signature:"",font:"default"}}).find(n=>n.props.className==="nw-css-input").props.placeholder;
 assert.ok(nutil.sanitizeNoteWallCss(raw)["font-size"]);
});
test("DI59 讀評論無效回傳",async()=>{
 const {globals}=notes();const client=unit("lib/notewall-client.ts",{"./connection-error-text":{connectionErrorText:()=>""}},{...globals,fetch:async()=>new Response("bad")});
 await assert.rejects(()=>client.fetchNoteWallComments("1"));
});
test("DI60 刪除評論無效回傳",async()=>{
 const {globals}=notes();let removed=0;const client=unit("lib/notewall-client.ts",{"./notewall-memory":{deleteNoteWallProjectionEventForComment:()=>removed++},"./connection-error-text":{connectionErrorText:()=>""}},{...globals,fetch:async()=>new Response("bad")});
 await client.deleteNoteWallComment("1").catch(()=>{});assert.equal(removed,0);
});
test("DI61 已刪候選便籤仍進提示",async()=>{
 const {engine,env}=notes();await engine.previewNoteWallPromptPayload("b","reply",[],[{note:note("1",{deleted_at:day}),comments:[]}]);assert.doesNotMatch(env.assembly[0].noteWallContext,/我的便籤/);
});
test("DI62 回覆本人判定略過作者類型",async()=>{
 const {engine,env}=notes();await engine.previewNoteWallPromptPayload("a","note",[note("1",{author_type:"user"})]);assert.doesNotMatch(env.assembly[0].noteWallContext,/你自己釋出/);
});
test("DI63 便籤口語空白回覆",()=>assert.equal(nutil.parseNoteWallReplyContent(JSON.stringify([{noteId:"1",body:"\\n"}]),["1"]).length,0));
test("DI64 匯入同編號手記後照片選單換成別人",async()=>{
 const {screen,s,globals,timerSvc}=book();s.saveDiaryEntries([sample()]);const a=screen();a.draw().find(n=>n.props.onPhoto).props.onPhoto({});
 await s.mergeImportedDiaries(JSON.stringify([sample({characterId:"b"})]),true);globals.window.dispatchEvent(new Event(timerSvc.DIARY_ENTRIES_UPDATED_EVENT));
 assert.ok(!a.draw().some(n=>n.props.anchor&&n.props.entry?.characterId==="b"));
});
test("DI65 舊的全員定時名單關閉後變成空名單",()=>{
 const {imp,env}=book(),m=mount(app,"DiaryEntryTimerSettingsPanel",imp);let settings=timer({characterIds:[]});
 const draw=()=>m.render({settings,characters:env.chars,onChange:(patch:any)=>settings={...settings,...patch},generatingCharacterIds:[]});
 assert.equal(draw().find(n=>n.props.onToggle).props.selectedIds.length,2);
 draw().find(n=>n.props.type==="checkbox").props.onChange({target:{checked:false}});
 assert.equal(draw().find(n=>n.props.onToggle).props.selectedIds.length,2);
});
test("對照 每小時、720 小時、超限、精確用量、負值和空白無效時不加呼叫",()=>{
 const {imp,env}=book();for(const v of ["0","-1","1","1.5","720","721","1,000","７２","  ","\n"]){
  let settings=timer({enabled:false}),m=mount(app,"DiaryEntryTimerSettingsPanel",imp);
  const draw=()=>m.render({settings,characters:env.chars,onChange:(patch:any)=>settings={...settings,...patch},generatingCharacterIds:[]});
  const field=()=>draw().find(n=>n.props.type==="number").props;
  field().onChange({target:{value:v}});field().onBlur();assert.equal(settings.intervalHours,({"-1":1,"1":1,"1.5":1.5,"720":720,"721":720} as any)[v]??24);assert.equal(settings.enabled,false);
 }
 assert.match(plan.describeDiaryTimerCalls(1.5,2),/一天約 32 次/);
});

import {buildWorldBookScan,isWorldBookEntryActivated} from "../../lib/llm-prompt-assembler";
test("DX01 等記憶時收回的關鍵字還能觸發世界書",async()=>{
 const {mods,env,eng}=book(),g=gate();
 let raw="飛砂路三十號";env.waitMemory=()=>g.ready;
 mods["./short-term-assembler"].prepareShortTermContext=()=>({wbActivationContext:raw,recentBlocks:[raw],unifiedRecentItems:[]});
 const p=eng.generateDiaryEntryForCharacter("a",[]);await tick();raw="其他事";g.open();await p;
 const x=env.assembly[0];if(x.recentBlocks[0]!==raw)throw Error("沒有刷新");
 const {context,scoped}=buildWorldBookScan(x,[]);
 assert.equal(isWorldBookEntryActivated({key:"飛砂路"} as any,context,scoped),false);
});
test("DX02 等記憶時同一篇內容已覆蓋，不能繼續餵舊正文",async()=>{
 const {s,eng,env}=book(),g=gate();env.waitMemory=()=>g.ready;s.saveDiaryEntries([sample()]);
 const p=eng.generateDiaryEntryForCharacter("a",s.loadDiaryEntries());await tick();
 await s.mergeImportedDiaries(JSON.stringify([sample({body:"改去買花"})]),true);g.open();await p;
 if(s.loadDiaryEntries()[0].body!=="改去買花")throw Error("覆蓋失敗");
 assert.doesNotMatch(env.calls[0][2][0].content,/摘草莓/);
});
test("DX03 問號不能被吃掉變成已答應",()=>{
 const entry=parse({body:"我答應他了嗎？",blocks:["我答應他了嗎"]});
 assert.match(JSON.stringify(u.readableDiaryBlocks(entry)),/？/);
});
test("DX04 替代段落不能漏掉正文否定詞",()=>{
 const entry=parse({body:"小滿沒有答應",blocks:["小滿答應"]});
 assert.match(JSON.stringify(u.readableDiaryBlocks(entry)),/沒有/);
});
test("DX05 只有劃掉沒有新字的內容不能進下一篇當成事實",()=>{
 const entry=parse({blocks:[{type:"correction",text:"她答應了"},"我應該再問問"]});
 assert.doesNotMatch(u.formatDiaryEntryContext([sample(entry)]),/body: 她答應了/);
});
test("DX06 已超過 900 字而正文仍存在的段落，重開不應漏掉最後的 emoji",()=>{
 const entry=parse({body:"文".repeat(900)+"🙂",blocks:["文".repeat(900)+"🙂"]});
 assert.match(JSON.stringify(u.readableDiaryBlocks(entry)),/🙂/);
});
test("DX07 空白備份也不該新增一份空手記",async()=>{
 const {s}=book(); await s.mergeImportedDiaries(JSON.stringify([sample({body:"  "})]),true);assert.equal(s.loadDiaryEntries().length,0);
});
test("DX08 先產圖再還原，不可宣告已夾好",async()=>{
 const {s,photo,env}=book(),g=gate();s.saveDiaryEntries([sample()]);env.waitImage=()=>g.ready;
 const p=photo.generateDiaryPhoto(s.loadDiaryEntries()[0]);photo.resetDiaryPhoto("id");g.open();
 const result=await p;if(s.loadDiaryEntries()[0].photo)throw Error("沒有還原");
 assert.notEqual(result,null);
});
test("對照 清單只有前半時要補回文字，替換後用新字",()=>{
 assert.match(JSON.stringify(u.readableDiaryBlocks(parse({body:"收到邀請，但我沒去",blocks:["收到邀請"]}))),/沒去/);
 assert.equal(parse({blocks:[{type:"correction",text:"答應",replacement:"拒絕"}]}).body,"拒絕");
});
