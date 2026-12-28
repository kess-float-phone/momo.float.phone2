import "../memory/helpers/env";
import * as qa0 from "../../lib/clip-text";
import * as qa1 from "../../lib/world-setting-priority";
import * as qa2 from "../../lib/calendar-utils";
import * as qa3 from "../../lib/number-draft";
import * as flow from "../../lib/tool-flow-message";
import * as tone from "../../lib/tone-rule";
const modulesForReview:Record<string,any>={"./tool-flow-message":flow,"@/lib/tool-flow-message":flow,"./clip-text":qa0,"@/lib/clip-text":qa0,"./world-setting-priority":qa1,"@/lib/world-setting-priority":qa1,"./calendar-utils":qa2,"@/lib/calendar-utils":qa2,"./number-draft":qa3,"@/lib/number-draft":qa3};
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
const next=()=>new Promise(resolve=>setImmediate(resolve));
function memory(){
  const data=new Map<string,string>();
  return {registerKvMigration(){},kvGet:(k:string)=>data.get(k)??null,kvSet:(k:string,v:string)=>data.set(k,v)};
}
const spoken=unit("lib/spoken-time.ts",{}), cal=unit("lib/calendar-utils.ts",{});
const fixed=new Date(2024,1,28,10),reply={place:"橋",when:"2024-02-29 18:00",message:"來嗎"};
function invite(){
  const kv=memory(),sent:any[]=[],items:any[]=[],calls:any[]=[];
  const flags={fail:false,gate:Promise.resolve(),worldView:"parallel",relationNote:"只是同事，沒有交往"};
  const cfg={loadRealWorldSettings:()=>({characters:{a:flags}})};
  const rel=unit("lib/real-world/relationship.ts",{"./types":cfg});
  const world=unit("lib/world-setting-priority.ts",{"./real-world/types":cfg});
  const chat={loadChatSessions:()=>[{contactId:"a",id:"s",updatedAt:fixed.toISOString()}],createOrGetSession:()=>({id:"s"}),loadChatMessages:()=>[],pushChatMessage:(m:any)=>sent.push(m)};
  const imports={"./kv-db":kv,"./spoken-time":spoken,"./calendar-utils":cal,"./chat-storage":chat,
    "./calendar-storage":{upsertCalendarScheduleItem:(_:any,__:any,___:any,item:any)=>{if(flags.fail)throw Error("disk");items.push(item)},buildCalendarScheduleMarker:()=>""},
    "./character-storage":{loadCharacters:()=>[{id:"a",name:"A"}]},"./recent-character":unit("lib/recent-character.ts",{"@/lib/chat-storage":chat}),
    "./settings-storage":{resolveBinding:()=>({apiConfigId:"p"}),loadApiConfigs:()=>[{id:"p"}],loadBindingConfig:()=>({}),resolveUserIdentity:()=>({name:"U"})},
    "./character-time":{getSystemTimeZone:()=>"Asia/Taipei",normalizeTimeZone:()=>null,formatZonedPromptTimestamp:()=>"2024-02-28 10:00"},
    "./future-letters":{localDateString:()=>"2024-02-28"},"./proactive-timing":{characterRestingAt:()=>false},
    "./real-world/prompt":{isAiSelfCharacter:()=>false,appRealWorldSection:()=>""},"./real-world/relationship":rel,
    "./api-helpers":{simpleLLMCall:async(_:unknown,m:any)=>{calls.push(m);await flags.gate;return {content:JSON.stringify(reply)}}},
    "./auto-api-pause":{isAutoApiPaused:()=>false},"./example-dialogue":{exampleDialogueSection:()=>""},"./tone-rule":tone,"./gone":{isCharacterGone:()=>false}};
  const a=unit("lib/float-invites.ts",imports,{window:new EventTarget(),Math:Object.assign(Object.create(Math),{random:()=>0.1})});
  function seed(time="12:00",date="2099-12-31"){
    kv.kvSet(a.FLOAT_INVITES_KEY,JSON.stringify([{id:"i",characterId:"a",status:"pending",date,time,place:"橋"}]));
  }
  return {a,seed,flags,rel,world,items,sent,calls,kv};
}
test("P294 23:59 答應後要能從日曆讀回",()=>{
  const {a,seed,items}=invite();seed("23:59");
  if(a.acceptFloatInvite("i"))assert.ok(items.some(i=>cal.isCalendarTimeRangeAllowed(i.startTime,i.endTime)),JSON.stringify(items));
});
test("P295 日曆寫入失敗不可回報已約好",()=>{
  const r=invite();r.seed();r.flags.fail=true;r.a.acceptFloatInvite("i");
  assert.notEqual(r.a.getFloatInvite("i").status,"accepted");
});
test("P296 過期邀請不可新增成已約好",()=>{
  const r=invite();r.seed("10:00","2000-01-01");r.a.acceptFloatInvite("i");assert.equal(r.items.length,0);
});
test("對照 連點答應與隨後改天只生效一次",()=>{
  const r=invite();r.seed();assert.ok(r.a.acceptFloatInvite("i"));assert.equal(r.a.acceptFloatInvite("i"),false);
  assert.equal(r.a.declineFloatInvite("i"),false);assert.equal(r.items.length,1);assert.equal(r.sent.length,1);
});
test("P297 主動邀約完整時間不應吃掉多出的數字",()=>{
  assert.equal(invite().a.parseInviteOutput(JSON.stringify({...reply,when:"2024-02-29 19:599"}),fixed),null);
});
test("P298 上下午清楚的全形口語時間可讀",()=>{
  assert.equal(spoken.readSpokenTime("明天下午３點半到"),"15:30");
});
test("P299 兩段時間衝突不應自動選其一",()=>{
  assert.equal(invite().a.parseInviteOutput(JSON.stringify({...reply,message:"明天晚上八點見"}),fixed),null);
});
test("對照 2月29日、當天、七天、八天與無效日",()=>{
  const a=invite().a;
  assert.deepEqual(["02-28","02-29","03-06","03-07","02-30"].map(d=>!!a.parseInviteOutput(JSON.stringify({...reply,when:"2024-"+d+" 12:00"}),fixed)),[false,true,true,false,false]);
});
test("P300 平行世界未指定見面方式，主動邀約與私聊門檻應一致",async()=>{
  const r=invite();assert.equal(r.world.meetingInviteAllowed("a"),false);await r.a.maybeSendFloatInvite(fixed);
  assert.equal(r.calls.length,1);assert.doesNotMatch(r.calls[0][0].content,/約U出門走走/);
});
test("P301 關閉邀約後仍在生成的一筆不應再投遞",async()=>{
  const r=invite();let go!:()=>void;r.flags.gate=new Promise(resolve=>go=resolve);
  const run=r.a.maybeSendFloatInvite(fixed);await next();assert.equal(r.calls.length,1);
  r.a.setInviteInterval("a",0);go();await run;assert.equal(r.sent.length,0);
});
test("P302 明說沒有交往，不能因關鍵字識別成戀人",()=>{
  assert.equal(invite().rel.isRomanticRelationship("a"),false);
});
function inputDays(value:string){
  const {a}=invite();const view=mount("float-invite-section.tsx","InviteRow",{"@/lib/float-invites":a,"@/lib/number-draft":unit("lib/number-draft.ts",{})},{window:new EventTarget()});
  const field=()=>view.render({characterId:"a"}).find(x=>x.props.placeholder==="1～60").props;
  field().onChange({target:{value}});field().onBlur();view.close();return a.getInviteInterval("a");
}
test("P303 自訂天數全形 １２",()=>assert.equal(inputDays("１２"),12));
test("P304 負數不該變成正數八天",()=>assert.notEqual(inputDays("-8"),8));
test("對照 自訂天數空值保留、99 收至 60",()=>{
  assert.equal(inputDays(""),5);assert.equal(inputDays("99"),60);
});
const hidden={id:"x",role:"assistant",mediaType:"tool_call",content:"INTERNAL_DATA",createdAt:new Date().toISOString()};
function moment(messages:any[]=[]){
  const kv=memory(),calls:any[]=[],state:any={hold:null};
  const a=unit("lib/now-moment.ts",{"./kv-db":kv,"./chat-storage":{loadChatSessions:()=>[{contactId:"a",id:"s"}],loadChatMessages:()=>messages},
    "./character-storage":{loadCharacters:()=>[{id:"a",name:"A"}]},
    "./settings-storage":{resolveBinding:()=>({apiConfigId:"p"}),loadApiConfigs:()=>[{id:"p"}],loadBindingConfig:()=>({}),resolveUserIdentity:()=>({name:"U"})},
    "./character-time":{getSystemTimeZone:()=>"Asia/Taipei",normalizeTimeZone:()=>null,formatZonedChineseDateTime:()=>"10:00"},
    "./real-world/prompt":{isAiSelfCharacter:()=>false},"./char-routine":{scheduleTimeZoneOf:()=>"Asia/Taipei",loadCharRoutine:()=>null},
    "./reply-hold":{getReplyHold:()=>state.hold,getWakeStatusLine:()=>""},"./chat-alive":{buildInnerThoughtCarryLine:()=>""},
    "./schedule-now":{scheduleNowKey:()=>"same",describeScheduleNow:()=>"無"},"./tone-rule":tone,
    "./chat-offline-bridge":{lastOfflineSceneAt:()=>0,offlineNoMeeting:()=>false},"./world-setting-priority":{meetingInviteAllowed:()=>true},
    "./api-helpers":{simpleLLMCall:async(_:unknown,m:any)=>{calls.push(m);return {content:"此刻：他在回訊息。\n心情：開心"}}}
  });
  return {a,kv,calls,state};
}
test("P305 此刻不應從撤回訊息取狀態值",()=>{
  const {a}=moment([{role:"assistant",isRetracted:true,stateValues:[{name:"焦慮值",value:90}]}]);
  assert.deepEqual(a.getLatestStateValues("a"),[]);
});
test("P306 此刻的最近幾句不能包含隱藏工具呼叫",async()=>{
  const r=moment([{...hidden,id:"normal",mediaType:undefined,content:"週末見"},hidden]);await r.a.getNowMoment("a");assert.equal(r.calls.length,1);
  assert.match(JSON.stringify(r.calls),/週末見/);assert.doesNotMatch(JSON.stringify(r.calls),/INTERNAL_DATA/);
});
test("P307 未來的線下場景不能當成剛見完面",()=>{
  assert.equal(moment().a.resolveAfterOffline({characterId:"a",texting:false,offlineAt:2000,lastAt:100,nowMs:1000}),null);
});
test("P308 休息狀態改變時不該沿用正回訊息的句子",async()=>{
  const r=moment([{...hidden,mediaType:undefined,content:"你好"}]);
  assert.equal((await r.a.getNowMoment("a")).source,"llm");r.state.hold={untilMs:Date.now()+100000,kind:"sleep"};
  assert.notEqual((await r.a.getNowMoment("a")).source,"cache");
});
test("P309 此刻的未來快取無法依一小時正常過期",()=>{
  const r=moment();r.kv.kvSet(r.a.NOW_CACHE_KEY,JSON.stringify({a:{line:"快取",fetchedAt:90000000}}));
  assert.equal(r.a.readNowCache("a",0),null);
});
test("P310 此刻心情不切斷表情符號",()=>{
  const text=moment().a.splitNowOutput("此刻：在家\n心情："+"好".repeat(39)+"😀").mood;
  assert.ok(text.isWellFormed());
});
test("P311 重開此刻以後慢回來的首輪不能蓋掉最新結果",async()=>{
  const pending:any={};
  const v=mount("now-moment-chip.tsx","NowMomentChip",{
    "@/lib/now-moment":{canShowNow:()=>true,isNowMoodOnly:()=>false,formatStateValues:()=>"",getLatestStateValues:()=>[],getNowMoment:(id:string)=>new Promise(resolve=>pending[id]=resolve)},
    "@/lib/mood-tracker":{getMoodState:()=>({})},"@/lib/next-paint":{nextPaint:async()=>{}}
  },{window:new EventTarget()});
  const show=(id:string)=>v.render({characterId:id,characterName:id});
  show("a").find(x=>x.type==="button").props.onClick();show("a");const slow=pending.a;show("a").find(x=>x.props.children==="關上").props.onClick();show("a").find(x=>x.type==="button").props.onClick();show("a");
  pending.a({line:"B"});await next();slow({line:"A"});await next();
  assert.equal(show("a").find(x=>x.props.className==="chat-now-line").props.children,"B");
});
test("對照 快取差一毫秒與整點過期，改同一則文字失效",()=>{
  const r=moment();r.kv.kvSet(r.a.NOW_CACHE_KEY,JSON.stringify({a:{line:"句",fetchedAt:0,lastText:"old"}}));
  assert.ok(r.a.readNowCache("a",3599999));assert.equal(r.a.readNowCache("a",3600000),null);
  assert.equal(r.a.readNowCache("a",1000,"",undefined,"new"),null);
});
const watch=()=>unit("lib/watch-together.ts",{"./kv-db":memory()});
const bv="https://www.bilibili.com/video/BV1abcdef123";
function screen(messages:any[]=[]){
  const w=watch(),v=mount("watch-together-view.tsx","WatchTogetherView",{"@/lib/watch-together":w},{window:{setInterval:()=>1,clearInterval(){}},fetch:()=>new Promise(()=>{})});
  const render=()=>v.render({messages,chatSessionId:"s",onSendText:()=>false});
  const field=(label:string)=>render().find(x=>x.props["aria-label"]===label).props;
  field("影片連結").onChange({target:{value:bv}});
  render().find(x=>x.props.children==="開始").props.onClick();render();
  return {v,w,render,field};
}
test("P312 一起看畫面不應顯示內部工具呼叫",()=>{
  const r=screen([hidden]);assert.equal(r.render().some(x=>x.props.children==="INTERNAL_DATA"),false);
});
test("P313 校正 00:99 應指出秒數錯誤",()=>{
  const r=screen();r.field("校正播放時間").onChange({target:{value:"00:99"}});r.field("校正播放時間").onKeyDown({key:"Enter"});
  assert.doesNotMatch(r.w.buildWatchTogetherBlock("s"),/01:39/);
});
test("P314 過長起播秒數不能變成無限大",()=>{
  const t=watch().parseWatchUrl(bv+"?t="+"9".repeat(400));assert.ok(!t||Number.isFinite(t.startSec));
});
test("P315 多一個字元的 B 站編號不應被截成另一支",()=>{
  assert.equal(watch().parseWatchUrl(bv+"a"),null);
});
test("P316 暫停時字幕不應把未來兩秒內的句子當目前顯示",()=>{
  assert.deepEqual(watch().cuesAround([[10,"現在"],[12,"下一幕"]],10,1),[[10,"現在"]]);
});
test("P317 分頁不存在時不要取第一集字幕",async()=>{
  const api=unit("lib/watch-captions.ts",{},{fetch:async(url:string)=>{
    const data=url.includes("wbi/view")?{data:{cid:1,pages:[{cid:1}]}}:url.includes("/player/")?{data:{subtitle:{subtitles:[{lan:"zh",subtitle_url:"https://a.hdslb.com/x"}]}}}:{body:[{from:1,content:"第一集"}]};
    return new Response(JSON.stringify(data));
  }});
  const out=await api.fetchWatchInfo("bilibili","BV1abcdef123",2);
  assert.deepEqual(out.cues,[]);
});
test("對照 一起看隱藏撤回、送出失敗留草稿、其他房看不到播放狀態",()=>{
  const r=screen([{...hidden,mediaType:undefined,isRetracted:true}]);
  assert.ok(!r.render().some(x=>x.props.children==="INTERNAL_DATA"));
  r.field("聊天").onChange({target:{value:"草稿"}});r.field("送出").onClick();
  assert.equal(r.field("聊天").value,"草稿");assert.equal(r.w.buildWatchTogetherBlock("b"),"");r.v.close();assert.equal(r.w.buildWatchTogetherBlock("s"),"");
});
test("對照 一起看歷史 0、50、51 及重複",()=>{
  const w=watch();assert.equal(w.loadWatchHistory().length,0);
  for(let i=0;i<50;i++)w.recordWatchHistory({platform:"youtube",id:String(i)});
  assert.equal(w.loadWatchHistory().length,50);w.recordWatchHistory({platform:"youtube",id:"50"});
  w.recordWatchHistory({platform:"youtube",id:"25"});assert.equal(w.loadWatchHistory().length,50);
  assert.equal(w.loadWatchHistory()[0].id,"25");assert.ok(!w.loadWatchHistory().some((x:any)=>x.id==="0"));
});
test("P318 關閉查手機後不得再彈出未完的分享",async()=>{
  let release!:(r:any)=>void,enabled=true;
  const v=mount("peek-phone-section.tsx","PeekPhoneSection",{"@/lib/peek-phone":{
    canPeek:()=>true,isRemotePeek:()=>true,loadPeekHistory:()=>[],getPeekPrefs:()=>({enabled,sources:["vocab"]}),
    setPeekPrefs:(_:string,p:any)=>{enabled=p.enabled},generatePeek:()=>new Promise(resolve=>release=resolve),
    PEEK_SOURCE_IDS:["vocab"],PEEK_SOURCE_LABELS:{},PEEK_SOURCE_DESCS:{}
  }},{window:new EventTarget()});
  const render=()=>v.render({characterId:"a"});
  const req=render().find(x=>x.props.children==="分享").props.onClick();
  render().find(x=>x.props.children==="開").props.onClick();assert.equal(enabled,false);
  release({ok:true,steps:[{app:"vocab",saw:"單字",says:"早"}],closing:"再見"});await req;
  assert.equal(render().some(x=>x.props.state?.live),false);
});
test("對照 手機分享來源限制、重複與跨年午夜到點",()=>{
  const peek=unit("lib/peek-phone.ts",{"./kv-db":memory()});
  const step={app:"music",saw:"項目",says:"話"};
  const r=peek.parsePeekOutput(JSON.stringify({steps:[step,step,{...step,app:"ledger"}],closing:"好"}),["music"]);
  assert.deepEqual(r.steps,[step]);
  const entries=[{date:"2024-12-31",startTime:"23:00",endTime:"01:00"}];
  assert.equal(peek.upcomingItems(entries,new Date(2025,0,1,0,59)).length,1);
  assert.equal(peek.upcomingItems(entries,new Date(2025,0,1,1)).length,0);
});
