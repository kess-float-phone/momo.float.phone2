import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,useDefineForClassFields:false,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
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
  const react={createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && prev.deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync(file.includes("/")?file:"components/memory/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,useDefineForClassFields:false,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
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
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as peek from "../../lib/peek-phone";
import * as chat from "../../lib/chat-storage";
import {saveApiConfigs,loadBindingConfig,saveBindingConfig} from "../../lib/settings-storage";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as store from "../../lib/checkphone-storage";
import * as money from "../../lib/checkphone-money";
import {currencyForCountryCode} from "../../lib/currency";
import {clearThreadsAuth} from "../../lib/threads-client";
import {saveCalendarWeekPlan} from "../../lib/calendar-storage";
import {getWeekStartIso} from "../../lib/calendar-utils";
import {localFn} from "./extract";
const pkFile="components/chat/peek-phone-section.tsx";
const mkey="float_music_recent_v1";
const step={app:"music" as const,saw:"甲的內容",says:"看到了"};
const reply={steps:[step],closing:"甲的收尾"};
const active={enabled:true,sources:["music" as const]};
function rig(){
 const w=wait(),calls:any[]=[],c=createCharacter({name:"甲",persona:"{{char}}是木匠",personality:"內向",tags:[],avatar:null} as never),b=createCharacter({name:"乙",tags:[],avatar:null} as never);
 saveCharacters([c,b]);saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m"} as never]);
 const cfg=loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,apiConfigId:"a"};saveBindingConfig(cfg);
 globalThis.fetch=async (_,opts:any)=>{calls.push(JSON.parse(opts.body).messages);const result=await w.pending;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(result)},finish_reason:"stop"}]}),{status:200,headers:{"content-type":"application/json"}})};
 kvSet(mkey,JSON.stringify([{title:"測試曲"}]));peek.setPeekPrefs(c.id,active);
 const mountOne=()=>mount(pkFile,"PeekPhoneSection",{"@/lib/peek-phone":peek});
 let host=mountOne(),characterId=c.id;
 const view=()=>host.render({characterId,accent:"red"}),sheet=()=>view().find(x=>x.props.onDone)?.props;
 const start=()=>view().find(x=>x.type==="button"&&["遞給他","分享"].includes(x.props.children)).props.onClick();
 view();return {calls,c,b,view,sheet,start,finish:w.finish,switchTo:(id:string)=>{characterId=id;view()},close:()=>host.close(),reopen:()=>{host.close();host=mountOne();view()}};
}
test("CF01 取消來源以後回應仍展開",async()=>{
 const r=rig(),t=r.start();r.view().find(x=>x.type==="input"&&x.props.checked).props.onChange();assert.equal(peek.getPeekPrefs(r.c.id).sources.length,0);r.finish(reply);await t;
 assert.equal(r.sheet()?.state?.steps[0]?.saw,undefined);
});
test("CF02 開關關掉又打開舊回應仍出現",async()=>{
 const r=rig(),t=r.start();peek.setPeekPrefs(r.c.id,{...active,enabled:false});peek.setPeekPrefs(r.c.id,active);r.finish(reply);await t;assert.equal(r.sheet(),undefined);
});
test("CF03 元件改為乙，甲等到的收尾進乙的私聊",async()=>{
 const r=rig(),t=r.start();r.switchTo(r.b.id);r.finish(reply);await t;
 const s=r.sheet();s?.onDone(s.state.steps,false);const sid=chat.loadChatSessions().find(x=>x.contactId===r.b.id)?.id;assert.deepEqual({records:peek.loadPeekHistory(r.b.id).length,closing:sid?chat.loadChatMessages(sid).filter(x=>x.content===reply.closing).length:0},{records:0,closing:0});
});
test("CF04 離開刪掉角色，生成失敗後私聊重建",async()=>{
 const r=rig();chat.createOrGetSession(r.c.id);const t=r.start();r.close();await cleanupDeletedCharacter(r.c,false);saveCharacters([r.b]);assert.ok(!chat.loadChatSessions().some(s=>s.contactId===r.c.id));
 r.finish({});await t;assert.ok(!chat.loadChatSessions().some(s=>s.contactId===r.c.id));
});
test("CF05 離開重開兩份生成同時送",async()=>{
 const r=rig(),a=r.start();r.reopen();const b=r.start();r.finish(reply);await Promise.all([a,b]);assert.equal(r.calls.length,1);
});
test("CF06 開啟畫面後另處關閉仍能完成寫入",async()=>{
 const r=rig(),t=r.start();r.finish(reply);await t;assert.ok(r.sheet());peek.setPeekPrefs(r.c.id,{...active,enabled:false});const s=r.sheet();s?.onDone(s.state.steps,false);assert.deepEqual(peek.loadPeekHistory(r.c.id),[]);
});
test("CF07 角色連同記憶一起刪除仍保留查閱紀錄",async()=>{
 const r=rig();peek.finishPeek(r.c.id,[step],"結語",false);await cleanupDeletedCharacter(r.c,true);saveCharacters([r.b]);assert.deepEqual(peek.loadPeekHistory(r.c.id),[]);
});
test("CF08 刪角後分享選項仍開",async()=>{
 const r=rig();await cleanupDeletedCharacter(r.c,true);saveCharacters([r.b]);assert.equal(peek.getPeekPrefs(r.c.id).enabled,false);
});
test("CF09 查看的回應半個表情",()=>{
 const result=peek.parsePeekOutput(JSON.stringify({...reply,steps:[{...step,saw:"字".repeat(28)+"🐈甲"}]}),["music"]);assert.ok(result?.steps[0].saw.isWellFormed());
});
test("CF10 最近播放摘要半個表情",()=>{
 kvSet(mkey,JSON.stringify([{title:"字".repeat(22)+"🐈甲"}]));assert.ok(peek.collectPeekSummaries(["music"]).music?.isWellFormed());
});
test("CF11 早上9點開始10點結束，下午仍視為進行中",()=>{
 const item={date:"2024-02-29",startTime:"9:00",endTime:"10:00",title:"牙醫"};
 assert.deepEqual(peek.upcomingItems([item],new Date("2024-02-29T15:00:00")),[]);
});
test("CF12 同日9點排在10點後",()=>{
 const a={date:"2024-02-29",startTime:"9:00",endTime:"10:00",title:"甲"},b={...a,title:"乙",startTime:"10:00",endTime:"11:00"};
 saveCalendarWeekPlan({ownerType:"user",ownerId:"self",weekStart:"2024-02-26",items:[a,b]} as never);
 assert.match(peek.collectPeekSummaries(["calendar"],new Date("2024-02-29T08:00:00")).calendar!,/甲.*乙/);
});
test("CF13 春季換日光時間後漏看下一週",()=>{
 const tz=process.env.TZ;try{
 process.env.TZ="America/New_York";const at=new Date("2024-03-03T23:30:00");assert.equal(getWeekStartIso(at),"2024-02-26");
 saveCalendarWeekPlan({ownerType:"user",ownerId:"self",weekStart:"2024-03-04",items:[{title:"隔日門診",date:"2024-03-04",startTime:"09:00",endTime:"10:00"}]} as never);
 assert.match(peek.collectPeekSummaries(["calendar"],at).calendar??"",/隔日門診/);
 } finally {process.env.TZ=tz}
});
test("CF14 秋季換時間讀兩次同一週",()=>{
 const tz=process.env.TZ;try{
 process.env.TZ="America/New_York";const at=new Date("2024-10-28T00:30:00");
 saveCalendarWeekPlan({ownerType:"user",ownerId:"self",weekStart:"2024-10-28",items:[{title:"週五門診",date:"2024-11-01",startTime:"09:00",endTime:"10:00"}]} as never);
 assert.equal(peek.collectPeekSummaries(["calendar"],at).calendar?.match(/週五門診/g)?.length,1);
 } finally {process.env.TZ=tz}
});
test("CF15 解除脆連結後仍送舊貼文到生成輸入",async()=>{
 const r=rig();kvSet("float_threads_auth_v1",JSON.stringify({token:"dummy",username:"原帳號"}));kvSet("float_threads_posts_v1",JSON.stringify([{id:"p",text:"原帳號舊貼文"}]));clearThreadsAuth();
 peek.setPeekPrefs(r.c.id,{enabled:true,sources:["threads"]});r.finish({});await r.start();assert.doesNotMatch(JSON.stringify(r.calls),/原帳號舊貼文/);
});
test("對照 取消功能、角色卡、空內容、單來源與其他 App 隔離",async()=>{
 const r=rig();const t=r.start();peek.setPeekPrefs(r.c.id,{...active,enabled:false});r.finish(reply);await t;assert.equal(r.sheet(),undefined);
 assert.equal(r.calls.length,1);assert.match(JSON.stringify(r.calls),/甲是木匠/);assert.doesNotMatch(JSON.stringify(r.calls),/原帳號舊貼文/);
 assert.equal(peek.parsePeekOutput(JSON.stringify(reply),["vocab"]),null);
 assert.equal(peek.parsePeekOutput(JSON.stringify({...reply,steps:[step,step]}),["music","vocab"]),null);
 assert.equal(peek.parsePeekOutput(JSON.stringify({...reply,closing:" \n "}),["music"]),null);
 assert.equal(peek.parsePeekOutput(JSON.stringify({...reply,steps:[step,step]}),["music"])?.steps.length,1);
});
test("對照 零、1、20、21 筆、搶回、不記收尾、重播與日期邊界",()=>{
 const r=rig();assert.deepEqual(peek.loadPeekHistory(r.c.id),[]);peek.finishPeek(r.c.id,[step],"秘密",true);assert.equal(peek.loadPeekHistory(r.c.id)[0].closing,"");
 for(let i=1;i<=20;i++)peek.finishPeek(r.c.id,[step],String(i),false);
 const list=peek.loadPeekHistory(r.c.id);assert.equal(list.length,20);assert.equal(list[0].closing,"20");cls(r.view(),"menu-item peek-history-item").onClick();assert.equal(r.sheet().state.live,false);
 const cross={date:"2023-12-31",startTime:"23:30",endTime:"00:20",title:"跨年"};
 assert.equal(peek.upcomingItems([cross],new Date("2024-01-01T00:19:59")).length,1);assert.equal(peek.upcomingItems([cross],new Date("2024-01-01T00:20:00")).length,0);
});
import Dexie from "dexie";
import * as dur from "../../lib/durable-table";
import * as kv from "../../lib/kv-db";
import * as cfg from "../../lib/checkphone-config";
import * as compat from "../../lib/checkphone-text-compat";
import * as fac from "../../lib/checkphone-factory-compat";
import {splitCheckPhoneBatchOutput as split} from "../../lib/checkphone-batch-split";
import {formatPromptTimestamp} from "../../lib/prompt-time";
const stamp="2024-02-29T08:15:00Z";
const snap=(characterId:string,payload="舊")=>({characterId,payload,id:characterId+":notes",appId:"notes" as const,generatedAt:stamp,updatedAt:stamp});
const manifest=(characterId:string,t=stamp)=>({characterId,dockAppIds:[],fixedAppIds:[],optionalAppIds:[],topAppIds:[],allAppIds:[],generatedAt:stamp,updatedAt:t});
function tab(delay?:ReturnType<typeof wait>,error=false){
 const started=wait();
 const readWithReopen=async(db:any,fn:any)=>{
  if(error)throw Error("讀取中斷");
  const data=await dur.readWithReopen(db,fn);started.finish();if(delay)await delay.pending;return data;
 };
 const s=unit("lib/checkphone-storage.ts",{dexie:{default:Dexie},"./durable-table":{...dur,readWithReopen},"./kv-db":kv,"./checkphone-config":cfg,"./prompt-time":{formatPromptTimestamp}},{console:{warn(){}}});
 return {...s,started:started.pending};
}
test("CF16 較慢初始化又蓋回快照",async()=>{
 const id="init";await tab().savePhoneSnapshot(snap(id));const w=wait(),t=tab(w),init=t.hydrateCheckPhoneStorage();await t.started;await t.savePhoneSnapshot(snap(id,"新"));w.finish();await init;
 assert.equal((await tab().loadPhoneSnapshot(id,"notes")).payload,"新");assert.equal(t.readPhoneSnapshotCache(id,"notes").payload,"新");
});
test("CF17 遲到的單筆讀取還原已清除快照",async()=>{
 const id="read";await tab().savePhoneSnapshot(snap(id));const w=wait(),t=tab(w),a=t.loadPhoneSnapshot(id,"notes");await t.started;await t.clearPhoneSnapshot(id,"notes");w.finish();await a;
 assert.equal(await tab().loadPhoneSnapshot(id,"notes"),null);assert.equal(await t.loadPhoneSnapshot(id,"notes"),null);
});
test("CF18 遲到的清單讀取蓋新清單",async()=>{
 const id="readList";await tab().savePhoneManifest(manifest(id));const w=wait(),t=tab(w),a=t.loadPhoneManifest(id);await t.started;await t.savePhoneManifest(manifest(id,"2025-01-01T00:00:00Z"));w.finish();await a;
 assert.equal(t.readPhoneManifestCache(id).updatedAt,"2025-01-01T00:00:00Z");
});
test("CF19 另一分頁刪除後重新進入還能看到",async()=>{
 const a=tab(),b=tab();await a.savePhoneSnapshot(snap("tabs"));assert.ok(await b.loadPhoneSnapshot("tabs","notes"));await a.clearPhoneSnapshot("tabs","notes");
 assert.equal(await b.loadPhoneSnapshot("tabs","notes"),null);
});
test("CF20 讀取完全失敗被當成沒快照",async()=>await assert.rejects(tab(undefined,true).loadPhoneSnapshot("init","notes")));
test("CF21 跨時區門檻漏掉較新記憶",()=>{
 const id="offset";store.recordCheckPhonePeek(id,"notes",new Date("2024-02-29T17:00:00Z"));
 assert.equal(store.loadCheckPhoneProjectionEntries(id,{afterTimestamp:"2024-03-01T00:00:00+08:00"}).length,1);
});
test("CF22 角色編號過長導致偷看記錄讀不回來",()=>{
 const id="人".repeat(161);assert.ok(store.recordCheckPhonePeek(id,"notes"));assert.equal(store.loadCheckPhoneProjectionEntries(id).length,1);
});
test("CF23 跨角色長編號重複導致短編號角色得到長編號紀錄",()=>{
 const id="A".repeat(160);store.recordCheckPhonePeek(id+"B","chat");assert.equal(store.loadCheckPhoneProjectionEntries(id+"...").length,0);
});
test("CF24 同分時刪掉剛加入的偷看記錄",()=>{
 const id="tie",apps=Object.keys(cfg.CHECKPHONE_APP_SPECS);
 for(let i=0;i<120;i++)store.recordCheckPhonePeek(id,apps[i%20] as never,new Date(Date.parse(stamp)+3600000*Math.floor(i/20)));
 store.recordCheckPhonePeek(id,"steam",new Date(stamp));assert.ok(store.loadCheckPhoneProjectionEntries(id).some(x=>x.appId==="steam"));
});
test("CF25 刪角含記憶之後還有快照和查閱紀錄",async()=>{
 const {c,b}=rig();await store.savePhoneSnapshot(snap(c.id));store.recordCheckPhonePeek(c.id,"notes");await cleanupDeletedCharacter(c,true);saveCharacters([b]);
 assert.deepEqual([!!await tab().loadPhoneSnapshot(c.id,"notes"),store.loadCheckPhoneProjectionEntries(c.id).length],[false,0]);
});
test("CF26 重複段落先空再有內容，保留第一個空段",()=>{
 const r=split("<<<APP:notes>>><<<END_APP>>>\n<<<APP:notes>>>有效內容<<<END_APP>>>",["notes"]);assert.equal(r.sections.get("notes")?.text,"有效內容");
});
test("CF27 全形回覆對象沒有連回留言",()=>assert.equal(compat.parseReplyTargetNumber("留言 ２"),2));
test("CF28 升級舊範例時改掉別處自訂的行",()=>{
 const original="自訂範例\n[金額]- ¥32\n<checkphone_assets_instruction>\n自訂\n</checkphone_assets_instruction>";
 assert.equal(fac.adaptCheckPhoneFactoryText(original,new Map()),original);
});
test("CF29 換行形式影響出廠升級",()=>{
 const p="<checkphone_notes_instruction>\n[時間]<相對時間或具體時間>\n</checkphone_notes_instruction>";
 const run=(x:string)=>fac.adaptCheckPhoneFactoryText(x,new Map()).replace(/\r\n/g,"\n");assert.equal(run(p.replace(/\n/g,"\r\n")),run(p));
});
test("CF30 加拿大資產幣別漏掉 C",()=>{
 const unit=currencyForCountryCode("CA").symbol;assert.equal(money.mainCurrency([unit+"100"],unit),unit);
});
test("CF31 新台幣加上了澳門幣金額",()=>assert.equal(money.sumMoneyLabels(["NT$10","MOP$20"],"$"),10));
test("CF32 新台幣加上了印度盧比",()=>assert.equal(money.sumMoneyLabels(["NT$10","₹20"],"$"),10));
test("CF33 台幣加上紐幣",()=>assert.equal(money.sumMoneyLabels(["NT$10","NZ$20"],"$"),10));
test("CF34 兩筆相抵留下負零",()=>assert.equal(money.formatMoney(money.sumMoneyLabels(["0.3","-0.1","-0.2"],"$"),"$"),"$0"));
test("CF35 換行金額只取第一行",()=>assert.equal(money.parseMoneyLabel("1\n2"),0));
test("CF36 千分位錯置卻當成百元",()=>assert.equal(money.parseMoneyLabel("$1,23"),0));
test("CF37 同一時刻的不同表示法被當成較新一筆",()=>{
 const id="tz";store.recordCheckPhonePeek(id,"notes",new Date("2024-02-29T17:00:00Z"));assert.equal(store.loadCheckPhoneProjectionEntries(id,{afterTimestamp:"2024-02-29T12:00:00-05:00"}).length,0);
});
test("對照 120、121、30 分鐘差一毫秒、刪現在看、同名不同 ID",async()=>{
 const id="many",at=Date.parse(stamp);for(let i=0;i<120;i++)store.recordCheckPhonePeek(id,"notes",new Date(at+1800000*i));
 assert.equal(store.loadCheckPhoneProjectionEntries(id).length,120);assert.equal(store.recordCheckPhonePeek(id,"notes",new Date(at+120*1800000-1)),false);
 assert.equal(store.recordCheckPhonePeek(id,"notes",new Date(at+120*1800000)),true);const e=store.loadCheckPhoneProjectionEntries(id);
 assert.equal(e.length,120);assert.equal(Date.parse(e[0].timestamp),at+1800000);store.removeCheckPhoneProjectionEntry(id,e[119].id);assert.equal(store.loadCheckPhoneProjectionEntries(id).length,119);
 const t=tab();await t.savePhoneSnapshot(snap("id1"));await t.savePhoneSnapshot(snap("id2"));await t.clearPhoneSnapshot("id1","notes");assert.equal(await tab().loadPhoneSnapshot("id1","notes"),null);assert.equal((await tab().loadPhoneSnapshot("id2","notes")).payload,"舊");
});
test("對照 CP1 及金額、文字、時區、分段",()=>{
 assert.deepEqual(["－＄１２３","NT$ -1,200","+NT$3.2 萬","＄．５０","  ","0","-0.1"].map(money.parseMoneyLabel),[-123,-1200,32000,0.5,0,0,-0.1]);
 assert.equal(money.sumMoneyLabels(["NT$50","HK$100","-10"],"$"),40);
 assert.equal(fac.zoneOffsetLabel("Asia/Kathmandu"),"+05:45");assert.equal(fac.zoneOffsetLabel("UTC"),"+00:00");
 assert.equal(compat.applyTaggedFieldKeyAliases("留言2回覆對象"),"評論2回覆物件");assert.equal(compat.isCheckPhoneFieldKey("貼圖"),false);
 const r=split("<<<APP:notes>>>被截斷<<<APP:notes>>>完整<<<END_APP>>><<<APP:chat>>>截斷",["chat","notes","photos"]);
 assert.equal(r.sections.get("notes")?.text,"完整");assert.deepEqual(r.truncated,["chat"]);assert.deepEqual(r.missing,["photos"]);
});
