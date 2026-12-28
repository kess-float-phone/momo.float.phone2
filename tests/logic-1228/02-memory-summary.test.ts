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
import * as sum from "../../lib/memory-summarizer";
import * as chat from "../../lib/chat-storage";
import * as slot from "../../lib/settings-storage";
import * as stat from "../../lib/memory-summary-status";
import * as stuck from "../../lib/memory-stuck";
import * as pending from "../../lib/memory-pending";
import {parseTemperament} from "../../lib/memory-temperament";
import {inBackoff,backoffMs} from "../../lib/memory-backoff";
const content="我從青草街搬到火車站旁邊";
const old=Date.parse("2024-02-29T23:59:00+08:00");
function prepare(text=[content,"早安","先去吃飯吧","晚點說"],same=false,cfg:any={}){
 const {id,sid}=newChar({persona:"我在花店工作，稱呼{{user}}小草",personality:"從不說謊"},{vectorRecallEnabled:false,...cfg});
 const at=(i:number)=>new Date(old+(same?0:i*60000)).toISOString();
 const ms=text.map((s,i)=>chat.pushChatMessage({sessionId:sid,role:i%2?"user":"assistant",content:s,createdAt:at(i)}));
 const run=(opts:any={})=>sum.runSummarizationPipeline(id,"阿澈",opts);
 return {id,sid,ms,at,run,load:()=>db.loadMemoryEntriesByType(id,"long_term")};
}
const response=JSON.stringify([{content,importance:3,about_user:false}]);
test("ME71 等摘要時收回仍存入舊話",async()=>{
 const x=prepare();setModel(p=>{if(!p.includes(content))throw Error("素材");chat.retractChatMessage(x.ms[0].id);return response});
 await x.run();if(!chat.loadChatMessages(x.sid).find(m=>m.id===x.ms[0].id)?.isRetracted)throw Error("收回");
 assert.deepEqual((await x.load()).map(e=>e.content),[]);
});
test("ME72 等摘要時改字不能記下舊地址",async()=>{
 const x=prepare();setModel(()=>{chat.updateChatMessage(x.ms[0].id,{content:"我沒有搬家"});return response});
 await x.run();assert.deepEqual((await x.load()).map(e=>e.content),[]);
});
test("ME73 後一批失敗時不能把同時間訊息都標已處理",async()=>{
 const x=prepare(Array.from({length:304},(_,i)=>"聊天第"+i+"則"),true);let n=0;
 setModel(()=>++n===1?"[]":{status:503});const r=await x.run();
 if(r.success||n<2)throw Error(JSON.stringify({r,n}));
 assert.ok(pending.countPendingEvents(x.id)>=4);
});
test("ME74 手動處理不應吃掉卡關自動重試額度",async()=>{
 const x=prepare();stuck.saveStuck(x.id,{from:"",level:1,fails:0});setModel(()=>"[]");
 const result=await x.run();if(!result.success)throw Error(result.error);assert.equal(stuck.rescueCallsLeft(x.id),8);
});
test("ME75 當日剩餘不能顯示負數",()=>{
 const {id}=newChar();for(let i=0;i<9;i++)stuck.countRescueCall(id,old);assert.equal(stuck.rescueCallsLeft(id,old),0);
});
test("ME76 略過片段全刪後不能永久擋住下一筆可重試片段",async()=>{
 const x=prepare();const skippedId=stuck.addSkipped(x.id,{from:x.at(-8),to:x.at(-1),count:8,reason:"甲"});
 const good=stuck.addSkipped(x.id,{from:x.at(0),to:x.at(3),count:4,reason:"乙"});
 await x.run({sinceTimestamp:x.at(-9),untilTimestamp:x.at(-1),skippedId});assert.equal(stuck.loadSkipped(x.id)[0]?.id,good);
});
const early="2025-01-01T00:00:00+08:00",late="2024-12-31T17:00:00.000Z";
test("ME77 進度應往後走一小時",()=>assert.equal(stat.laterTimestamp(early,late),late));
test("ME78 跨時區待整理數量不漏記",()=>assert.equal(stat.buildSummaryStatus([{timestamp:late}],early,["auto"]).pending,1));
test("ME79 空白反芻不是 0",()=>assert.equal(parseTemperament({rumination:" "}),undefined));
test("ME80 切換來源後門檻已到卻仍不整理",()=>{
 const x=prepare(Array(20).fill("晚安"),false,{shortTermAllowedSources:{chat:false}});
 if(pending.isSummaryDue(x.id,20))throw Error("fixture");db.saveMemoryConfig({...db.loadMemoryConfig(),shortTermAllowedSources:{chat:true}});
 db.incrementEventCounter(x.id);if(pending.countPendingEvents(x.id)!==20)throw Error("fixture");assert.equal(pending.isSummaryDue(x.id,20),true);
});
async function lore(extra:any={},text?:string[],cfg?:any){
 const x=prepare(text,false,cfg);const b=slot.loadBindingConfig();const entry={uid:1,content:"專屬園藝暗號",key:"青草街",scenes:["memory"],...extra};
 slot.saveWorldBooks([{id:"book",enabled:true,name:"測試",entries:[entry]}] as any);
 slot.saveBindingConfig({...b,globalDefaults:{...b.globalDefaults,worldBookIds:["book"]}});
 let p="";setModel(prompt=>{p=prompt;return "[]"});const result=await x.run();
 if(!result.success||!p.includes(content))throw Error(JSON.stringify(result));return p;
}
test("對照 記憶綁定、人設與個性、場景、停用、0 機率、客製提示",async()=>{
 const p=await lore({},undefined,{summarizationPrompt:"請整理成 JSON"});
 assert.match(p,/專屬園藝暗號/);assert.match(p,/花店工作/);assert.match(p,/從不說謊/);
 for(const e of [{scenes:["private"]},{disable:true},{probability:0,useProbability:true}])assert.doesNotMatch(await lore(e),/專屬園藝暗號/);
});
test("ME81 記憶世界書限定最近一則卻用第一則觸發",async()=>assert.doesNotMatch(await lore({scanDepth:1}),/專屬園藝暗號/));
test("ME82 批次靠前的關鍵字不能因後面超過 4000 字就失去設定",async()=>{
 const texts=[content,...Array.from({length:12},(_,i)=>"春天"+i+"花".repeat(440))];
 assert.match(await lore({},texts),/專屬園藝暗號/);
});
test("ME83 已刪除的舊記憶仍被算成成功糾正，新事實消失",async()=>{
 const x=prepare();const a=await put(x.id,"prior","我原來住在青草街");
 setModel(async p=>{if(!p.includes("[M1]"))throw Error("沒有目標");await db.deleteMemoryEntry(a.id);
 return JSON.stringify([{content,correct:"M1",importance:4}])});
 const r=await x.run();assert.ok(!r.success||(await x.load()).some(e=>e.content===content));
});
test("對照 選取反序含兩端、最少 4 則、冷卻邊界、半夜歸零",async()=>{
 const x=prepare(["a","b","c"]);assert.equal((await x.run()).success,false);
 assert.equal(stat.countInPickedRange([{timestamp:early},{timestamp:late}],stat.pickedRangeBounds(late,early)!),2);
 assert.deepEqual([old-1,old,old+299999,old+300000].map(t=>inBackoff({lastAttemptAt:old,failures:1},t)),[false,true,true,false]);
 assert.equal(backoffMs(100),21600000);stuck.countRescueCall(x.id,old);assert.equal(stuck.rescueCallsLeft(x.id,old+60000),8);
});
