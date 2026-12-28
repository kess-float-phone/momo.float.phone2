import "fake-indexeddb/auto";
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
  const slots:any[]=[];let changes=0;
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>{const v=typeof next==="function"?next(slots[i]):next;if(!Object.is(slots[i],v))changes++;slots[i]=v}];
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
    changes:()=>changes,close(){for(const slot of slots) slot?.cleanup?.();}
  };
}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import {createCharacter} from "../../lib/character-storage";
const calls:string[]=[];
globalThis.fetch=async u=>{calls.push(String(u));return new Response("offline",{status:500})};
function newChar(){
  const c=createCharacter({name:"阿澈",persona:"艦長",avatar:null,tags:[]} as never);
  saveCharacters([c]);return {id:c.id,sid:chat.createOrGetSession(c.id).id}
}
import * as api from "../../lib/api-helpers";
import * as chat from "../../lib/chat-storage";
import {localDateString} from "../../lib/future-letters";
import * as plain from "../../lib/plain-talk";
import * as cc from "../../lib/companion-line";
import * as um from "../../lib/user-macro";
import * as ex from "../../lib/example-dialogue";
import * as actual from "../../lib/focus";
import {saveCharacters} from "../../lib/character-storage";
import * as tt from "../../lib/tone-rule-text";
import * as clip from "../../lib/clip-text";
const app="components/focus/focus-app.tsx";
const start=Date.parse("2024-02-29T23:35:00+08:00");
const entry=(id="one",minutes:any=25,endedAt=start)=>({id,characterId:"a",minutes,endedAt:new Date(endedAt).toISOString()});
function rig(o:any={}){
  const win=Object.assign(new EventTarget(),{setTimeout,clearTimeout});const data:Map<string,string>=o.data??new Map();
  let now=start;class Clock extends Date {constructor(...args:any[]){super(...((args.length?args:[now]) as [number]))}static now(){return now}}
  const list=[{id:"a",name:"甲",persona:"{{char}}在遠方",exampleDialogue:"{{user}}早"},{id:"b",name:"乙",persona:"安靜"}];
  const hidden=new Set<string>(),msgs:any[]=[],opened:string[]=[],sent:string[]=[],issues:any[]=[];
  const env={window:win,Date:Clock,console:{warn:(...x:any[])=>issues.push(x)}};
  const store={loadCharacters:()=>list};
  const f=unit("lib/focus.ts",{
    "./kv-db":{registerKvMigration(){},kvGet:(k:string)=>data.get(k),kvSet:(k:string,v:string)=>{
      if(o.fail&&k.includes("history"))throw Error("已滿");data.set(k,v)},kvRemove:(k:string)=>data.delete(k)},
    "./gone":unit("lib/gone.ts",{"./character-storage":store}),"./clip-text":clip,"./character-storage":store,"./chat-storage":{createOrGetSession:(id:string)=>{opened.push(id);return {id}},
      pushChatMessage:(msg:any)=>{if(o.noteError)throw Error("寫入失敗");msgs.push({...msg,createdAt:msg.createdAt??new Clock().toISOString()})}},
    "./future-letters":{localDateString},"./real-world/prompt":{isAiSelfCharacter:()=>false},
    "./real-world/relationship":{getMeetMode:()=>({mode:"no"})},"./world-setting-priority":{meetingInviteAllowed:()=>false},
    "./settings-storage":{resolveUserIdentity:()=>({name:"小滿"}),loadBindingConfig:()=>({}),resolveBinding:()=>({apiConfigId:"id"}),
      loadApiConfigs:()=>o.none?[]:[{id:"id",provider:"openai",baseUrl:"https://example.invalid",apiKey:o.empty?"":"stub"}]},
    "./api-helpers":o.empty?api:{simpleLLMCall:async(_:any,m:any)=>{sent.push(m[0].content);if(o.offline)throw Error("斷線");
      return o.model?o.model(m[0].content,sent.length):{content:"一起走"}}},
    "./tone-rule":unit("lib/tone-rule.ts",{"./chat-storage":{loadChatAppSettings:()=>({taiwanPhrasing:false})},"./tone-rule-text":tt}),"./plain-talk":plain,"./companion-line":cc,"./example-dialogue":ex,"./user-macro":um,
    "./companion-context":{buildCompanionContext:()=>{if(o.contextError)throw Error("背景未就緒");return "背景"}}
  },env);
  const visible=(_:any,l:any[])=>l.filter(c=>!hidden.has(c.id));
  const view=()=>{let minute=()=>{};const m=mount(app,"FocusApp",{"@/lib/future-letters":{localDateString:()=>localDateString(new Clock())},"@/lib/use-visible-timer":{useVisibleInterval:(fn:any,n:number)=>{if(n===60000)minute=fn}},"@/lib/focus":f,"@/lib/character-storage":store,
    "@/lib/character-view":{visibleCharacters:visible},"@/components/ui/use-character-view":{useVisibleCharacters:visible},
    "@/lib/recent-character":{pickDefaultCharacterId:(l:any[])=>l[0]?.id??""}},env);
    const show=()=>m.render({});show();return {show,minute:()=>minute(),changes:m.changes,close:m.close,main:()=>cls(show(),"fcs-btn"),stats:()=>cls(show(),"fcs-stats")["aria-label"],
      pulse:()=>show().find(x=>x.props.onTick)!.props.onTick(),line:()=>show().find(x=>"line" in x.props)?.props.line}};
  return {list,f,msgs,data,win,sent,opened,hidden,issues,view,at:(n:number)=>now=n,env};
}
test("FO01 到點與下一次更新之間按暫停，停在零秒",()=>{
  const r=rig({none:true}),ui=r.view();ui.main().onClick();r.at(start+1500000);ui.main().onClick();
  ui.pulse();assert.equal(r.f.loadFocusHistory().length,1);
});
test("FO02 已到點按放棄仍能抹掉紀錄",()=>{
  const r=rig({none:true}),ui=r.view();ui.main().onClick();r.at(start+1500001);btn(ui.show(),"放棄").onClick();
  assert.equal(r.f.loadFocusHistory().length,1);
});
test("FO03 晚一天重新開啟，私聊時間與歷史不同",()=>{
  const r=rig({none:true});const s=r.f.startFocusSession("a",25);r.at(s.endAt+86400000);r.view();
  assert.equal(r.f.loadFocusHistory()[0].endedAt,new Date(s.endAt).toISOString());assert.match(r.msgs[0].content,/3\/1 00:00 做完/);
});
test("FO04 暫停時跨日，統計沒有自行更新",()=>{
  const r=rig({none:true});r.data.set(r.f.FOCUS_HISTORY_KEY,JSON.stringify([entry()]));const ui=r.view();ui.main().onClick();ui.main().onClick();
  const first=ui.stats(),before=ui.changes();assert.match(first,/今天 25/);r.at(start+1500000);r.win.dispatchEvent(new Event("focus"));ui.minute();ui.pulse();
  // 檢查已交給 React 的節點。沒有 setState 時不額外重繪。
  const last=before===ui.changes()?first:ui.stats();assert.match(last,/今天 0/);
});
test("FO05 重開已過半番茄鐘卻先說剛開始",async()=>{
  const r=rig();r.f.startFocusSession("a",25);r.at(start+900000);r.view();await tick();
  assert.doesNotMatch(r.sent[0],/剛開始一段/);
});
test("FO06 同一角色上一輪收尾蓋掉新一輪",async()=>{
  const w=wait();let n=0;const r=rig({model:(s:string)=>s.includes("專注時間剛結束")?(++n===1?w.pending:{content:"第二輪"}):{content:"開始"}});
  const ui=r.view();for(let i=1;i<=2;i++){ui.main().onClick();r.at(start+i*1500000);ui.pulse();await tick()}
  assert.equal(ui.line(),"第二輪");w.finish({content:"第一輪"});await tick();assert.equal(ui.line(),"第二輪");
});
test("FO07 畫面未卸載，隱藏甲後仍以甲開始",()=>{
  const r=rig(),ui=r.view();r.hidden.add("a");const names=ui.show().filter(n=>n.type==="option").map(n=>n.props.value);
  assert.deepEqual(names,["b"]);const button=ui.main();if(!button.disabled)button.onClick();assert.notEqual(r.f.loadFocusSession()?.characterId,"a");
});
test("FO08 全隱藏後仍能啟動",()=>{
  const r=rig(),ui=r.view();r.hidden.add("a");r.hidden.add("b");assert.equal(ui.main().disabled,true);
});
test("FO09 刪角後重新開啟，計時結束仍重建該人私聊",()=>{
  const r=rig();const s=r.f.startFocusSession("a",25);r.list.shift();r.at(s.endAt);r.view();assert.deepEqual(r.opened,[]);
});
test("FO10 模型回來前刪掉角色，舊陪伴語仍寫入",async()=>{
  const w=wait(),r=rig({model:()=>w.pending});const s=r.f.startFocusSession("a",25);const p=r.f.fireFocusMoment(s.id,"start");
  r.list.shift();w.finish({content:"已刪角色的話"});await p;assert.notEqual(r.f.loadFocusSession()?.lines.start,"已刪角色的話");
});
test("FO11 實際儲存層刪角後補記仍建私聊",async()=>{
  await chat.hydrateChatStorage();const {id}=newChar();assert.ok(chat.loadChatSessions().some(x=>x.contactId===id));const s=actual.startFocusSession(id,25);
  await cleanupDeletedCharacter({id,name:"阿澈"},false);saveCharacters([]);
  assert.ok(!chat.loadChatSessions().some(x=>x.contactId===id));actual.completeFocusSession(s.id,s.endAt!);
  assert.ok(!chat.loadChatSessions().some(x=>x.contactId===id));
});
test("FO12 兩個分頁從相同進度結算，重複請求補私聊",()=>{
  const x=rig(),s=x.f.startFocusSession("a",25),y=rig({data:new Map(x.data)});
  x.f.completeFocusSession(s.id,s.endAt);y.f.completeFocusSession(s.id,s.endAt);assert.equal(x.msgs.length+y.msgs.length,1);
});
test("FO13 同 ID 重複歷史加了兩次",()=>{
  const r=rig();assert.equal(r.f.summarizeFocus([entry(),entry()],new Date(start)).today,25);
});
test("FO14 未來時間同一天先計入分鐘",()=>{
  assert.equal(actual.summarizeFocus([entry("future",25,start+60000)],new Date(start)).today,0);
});
test("FO15 角色已刪除但選單仍在",()=>{
  const r=rig(),ui=r.view();r.list.shift();r.win.dispatchEvent(new CustomEvent("characters-updated"));
  assert.ok(!ui.show().some(x=>x.type==="option"&&x.props.value==="a"));
});
test("FO16 相同開始處理器連按兩次送出兩次請求",()=>{
  const r=rig(),ui=r.view(),b=ui.main();b.onClick();b.onClick();assert.equal(r.sent.length,1);
});
test("FO17 有方案但缺金鑰，API 前就退出仍計一次",async()=>{
  calls.length=0;const r=rig({empty:true});const s=r.f.startFocusSession("a",25);await r.f.fireFocusMoment(s.id,"start");
  assert.equal(calls.length,0);assert.equal(r.f.loadFocusSession().calls,0);
});
test("FO18 同一次結束呼叫兩次超過三次上限",async()=>{
  const r=rig(),s=r.f.startFocusSession("a",25);await r.f.fireFocusMoment(s.id,"start");await r.f.fireFocusMoment(s.id,"half");
  const done=r.f.completeFocusSession(s.id,s.endAt);await Promise.all([r.f.sayFocusEnd(done),r.f.sayFocusEnd(done)]);assert.equal(r.sent.length,3);
});
test("FO19 模型回傳截斷仍直接顯示半句",async()=>{
  const r=rig({model:()=>({content:"你要不要先把",wasTruncated:true})});const s=r.f.startFocusSession("a",25);
  await r.f.fireFocusMoment(s.id,"start");assert.notEqual(r.f.loadFocusSession().lines.start,"你要不要先把");
});
test("FO20 內心標籤直接成為台詞",async()=>{
  const r=rig({model:()=>({content:"[內心]別給她看[/內心]\n加油"})});const s=r.f.startFocusSession("a",25);
  await r.f.fireFocusMoment(s.id,"half");assert.doesNotMatch(r.f.loadFocusSession().lines.half,/別給她看/);
});
test("FO21 40 字上限切破表情符號",async()=>{
  const r=rig({model:()=>({content:"中".repeat(38)+"🍬好"})});assert.ok((await r.f.sayFocusEnd(r.f.startFocusSession("a",25))).isWellFormed());
});
test("FO22 關閉台灣用語仍有明確指定",async()=>{
  const r=rig();const s=r.f.startFocusSession("a",25);await r.f.fireFocusMoment(s.id,"start");assert.doesNotMatch(r.sent[0],/台灣用語/);
});
test("FO23 讀取背景資料拋錯未提供內建句",async()=>{
  const r=rig({contextError:true}),s=r.f.startFocusSession("a",25);await r.f.fireFocusMoment(s.id,"start").catch(()=>{});
  assert.ok(r.f.loadFocusSession().lines.start);
});
test("FO24 歷史寫入拋錯，進度也被清掉",()=>{
  const r=rig({fail:true}),s=r.f.startFocusSession("a",25);assert.throws(()=>r.f.completeFocusSession(s.id,s.endAt),/已滿/);
  assert.ok(r.f.loadFocusSession()||r.f.loadFocusHistory().length);
});
test("FO25 私聊補記失敗只有 console，完成頁不知道",async()=>{
  const r=rig({noteError:true}),ui=r.view();ui.main().onClick();r.at(start+1500000);ui.pulse();await tick();
  assert.equal(r.issues.length,1);assert.ok(ui.show().some(x=>x.props.role==="alert"||/補記失敗/.test(String(x.props.children))));
});
test("FO26 不合法歷史裡一個空項就讓整頁崩潰",()=>{
  const r=rig();r.data.set(r.f.FOCUS_HISTORY_KEY,JSON.stringify([entry(),null]));assert.doesNotThrow(()=>r.view().show());
});
test("FO27 匯入負分鐘直接扣掉統計",()=>assert.equal(actual.summarizeFocus([entry(),entry("bad",-15)],new Date(start)).today,25));
test("FO28 缺結束時間仍載入，倒數變 NaN",()=>{
  const r=rig();r.data.set(r.f.FOCUS_SESSION_KEY,JSON.stringify({id:"f",characterId:"a",phase:"focus",minutes:15}));
  const s=r.f.loadFocusSession();assert.ok(!s||Number.isFinite(r.f.remainingMs(s)));
});
test("FO29 重開休息階段，原本選的 50 分鐘變 25",()=>{
  const r=rig({none:true}),ui=r.view();ui.show().filter(n=>n.props.className==="fcs-chip")[2].props.onClick();
  ui.main().onClick();r.at(start+3000000);ui.pulse();cls(ui.show(),"fcs-btn fcs-btn-quiet fcs-swap").onClick();ui.close();
  const after=r.view();r.at(start+3300000);after.pulse();assert.equal(after.show().find(n=>n.props.onTick)?.props.minutes,50);
});
test("對照 無方案不計請求，斷線有內建句，角色名、語氣、隔手機，換輪不寫回",async()=>{
  for(const opt of [{none:true},{offline:true}]){const r=rig(opt),s=r.f.startFocusSession("a",25);
    await Promise.all([r.f.fireFocusMoment(s.id,"start"),r.f.fireFocusMoment(s.id,"start")]);
    assert.equal(r.f.loadFocusSession().calls,r.sent.length);assert.ok(r.f.loadFocusSession().lines.start);
    if(opt.offline){assert.equal(r.sent.length,1);assert.match(r.sent[0],/甲在遠方/);assert.match(r.sent[0],/小滿早/);assert.match(r.sent[0],/隔著手機/)}
    else assert.equal(r.sent.length,0)}
  const w=wait(),r=rig({model:()=>w.pending}),s=r.f.startFocusSession("a",25);const p=r.f.fireFocusMoment(s.id,"start");
  r.f.giveUpFocusSession();r.f.startFocusSession("b",15);w.finish({content:"舊"});await p;assert.deepEqual(r.f.loadFocusSession().lines,{});
});
test("對照 預設、半程前後、恢復後重開、同頁結算一次、休息不記不說、無角色",async()=>{
  const r=rig(),ui=r.view();ui.main().onClick();const s=r.f.loadFocusSession();assert.equal(s.minutes,25);
  r.at(start+749999);ui.pulse();assert.equal(r.sent.length,1);r.at(start+750000);ui.pulse();assert.equal(r.sent.length,2);
  ui.main().onClick();r.at(start+950000);assert.equal(r.f.remainingMs(r.f.loadFocusSession()),750000);ui.main().onClick();
  ui.close();r.at(start+1700000);const ui2=r.view();ui2.pulse();await tick();assert.equal(r.sent.length,3);assert.equal(r.msgs.length,1);
  assert.equal(r.f.loadFocusHistory().length,1);assert.equal(r.f.completeFocusSession(s.id),null);
  const br=r.f.startFocusSession("b",5,"break");r.at(br.endAt);ui2.pulse();assert.equal(r.sent.length,3);assert.equal(r.msgs.length,1);
  const empty=rig();empty.list.length=0;assert.equal(empty.view().main().disabled,true);
});
test("對照 滾動七日、跨午夜月年、閏日、不同時區、0、1、200、201、排序同分",()=>{
  const r=rig();assert.deepEqual(r.f.loadFocusHistory(),[]);
  for(let i=1;i<=201;i++){const s=r.f.startFocusSession("a",15);r.f.completeFocusSession(s.id,s.endAt);
    assert.equal(r.f.loadFocusHistory().length,i);assert.equal(r.f.loadFocusHistory().at(-1).id,s.id)}
  const date=new Date("2024-03-01T00:01:00+08:00");const summary=actual.summarizeFocus([entry(),entry("new",15,+date)],date);
  assert.equal(summary.today,15);assert.equal(summary.days[5].minutes,25);assert.equal(summary.days[0].date,"2024-02-24");
  const jan=new Date("2024-01-01T00:00:00+08:00");assert.equal(actual.summarizeFocus([],jan).days[5].date,"2023-12-31");
  assert.equal(actual.summarizeFocus([entry("late",50,Date.parse("2023-12-31T11:00:00-05:00"))],jan).today,50);
});
test("對照 長文、引號、表情、多行、數字字串、全形及空白",async()=>{
  for(const text of ["0","-1","1.5","1,000","１２３","😊"]){
    const r=rig({model:()=>({content:"  「"+text+"」 \n後文"})});assert.equal(await r.f.sayFocusEnd(r.f.startFocusSession("a",25)),text)}
  const r=rig({model:()=>({content:"字".repeat(50000)})});assert.equal((await r.f.sayFocusEnd(r.f.startFocusSession("a",15))).length,40);
  const z=rig({model:()=>({content:"  \n "})});assert.ok((await z.f.sayFocusEnd(z.f.startFocusSession("a",25))).trim());
});
import {cleanupDeletedCharacter} from "../../lib/character-delete";
test("FO30 補結算的正式聊天訊息時間",()=>{
  const {id,sid}=newChar(),s=actual.startFocusSession(id,25,"focus",start);actual.completeFocusSession(s.id,s.endAt!);
  const msg=chat.loadChatMessages(sid).find(x=>x.content.startsWith("一起專注了 25 分鐘"));
  assert.ok(msg);assert.match(msg.content,/3\/1 00:00 做完/);
});
test("FO31 未滿一週超過 200 筆，七日合計少算",()=>{
  const r=rig();let now=start;
  for(let i=0;i<201;i++){
    now=start-43200000+Math.floor(i/32)*86400000+(i%32)*16*60000;
    const s=r.f.startFocusSession("a",15,"focus",now);r.f.completeFocusSession(s.id,s.endAt)
  }
  const days=r.f.summarizeFocus(r.f.loadFocusHistory(),new Date(now+900000)).days;
  assert.equal(days.reduce((n:number,d:any)=>n+d.minutes,0),201*15);
});

test("FZ01 載入暫停中的計時器時遲到的完成事件",()=>{
 const r=rig(),s=r.f.startFocusSession("a",25);r.f.pauseFocusSession(start+60000);
 r.f.completeFocusSession(s.id,s.endAt);assert.equal(r.f.loadFocusHistory().length,0);
});
test("FZ02 背景資料讀取失敗不應扣掉台詞額度",async()=>{
 const r=rig({contextError:true}),s=r.f.startFocusSession("a",25);await r.f.fireFocusMoment(s.id,"half").catch(()=>{});
 assert.equal(r.f.loadFocusSession().calls,r.sent.length);
});
test("FZ03 跨年晚補記要看得出是哪一年",()=>{
 const r=rig(),s=r.f.startFocusSession("a",25);r.at(s.endAt+366*86400000);r.f.completeFocusSession(s.id,s.endAt);
 assert.match(r.msgs[0].content,/2024/);
});
test("FZ04 已經只有歷史成功，重試不重扣",()=>{
 const r=rig(),s=r.f.startFocusSession("a",25);r.at(s.endAt);
 r.data.set(r.f.FOCUS_HISTORY_KEY,JSON.stringify([entry(s.id,25,s.endAt)]));
 r.f.completeFocusSession(s.id,s.endAt);assert.equal(r.f.loadFocusHistory().length,1);
});
test("FZ05 計時中同編號換了名字，結束時是否沿用",async()=>{
 const r=rig(),s=r.f.startFocusSession("a",25);r.list[0].name="新角色";
 const done=r.f.completeFocusSession(s.id,s.endAt);await r.f.sayFocusEnd(done);assert.match(r.sent[0],/你是「新角色」/);
});
test("FZ06 歷史連續寫入失敗應告知使用者",()=>{
 const r=rig({fail:true,none:true}),ui=r.view();ui.main().onClick();r.at(start+1500000);
 for(let n=0;n<4;++n)ui.pulse();
 if(!r.f.loadFocusSession()||!r.issues.length)throw Error("未觸發儲存失敗");
 assert.ok(ui.show().some(x=>x.props.role==="alert"||/沒存|失敗|空間|稍後再試/.test(String(x.props.children))));
});
