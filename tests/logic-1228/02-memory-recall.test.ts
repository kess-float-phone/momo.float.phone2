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
import {retrieveCoreMemoriesForPrompt,retrieveMemoriesForPrompt} from "../../lib/memory-service";
import {memoryDateLabel,formatLongTermMemories} from "../../lib/memory-injector";
import {recordMemoryUsage,findMemoryUsageForMessage} from "../../lib/memory-usage-log";
import * as usage from "../../lib/memory-usage-log";
import {currentUserBurst,extractEntitySignals} from "../../lib/memory-entity-recall";
import {recordRecall,loadRecallStats} from "../../lib/memory-dynamics";
import {loadCrossAppItems,recordListenTogether,loadListenTogetherRecords,recordMusicPlay,recordHotNewsRead} from "../../lib/cross-app-timeline";
import {addLinks,loadLinks,linkKey} from "../../lib/memory-links";
import {scheduleLinkBackfill} from "../../lib/memory-link-backfill";
import {estimateTokens} from "../../lib/token-counter";
import {buildTrace} from "../../lib/memory-recall-trace";
import {takeWithinBudget} from "../../lib/memory-rerank";
const iso=(ms:number)=>new Date(ms).toISOString();
const now=Date.parse("2026-12-31T16:00:00Z"), day=86400000;
const e=(id:string,content=id,createdAt=iso(now-1000)):any=>({characterId:"any",type:"long_term",category:"experience",id,content,createdAt,updatedAt:createdAt,importance:0.5});
test("ME131 角色當地跨年同句應分開",()=>{
 const items=[e("a","觀星"),e("b","觀星",iso(now+1000))];
 assert.equal(formatLongTermMemories(items,{timeZone:"Asia/Taipei",now:now+2000}).match(/觀星/g)?.length,2);
});
test("ME132 搬家未來日期不能標成今天",()=>{
 const item={...e("a"),metadata:{origin:"import",timeSpan:"2027-02-01 ~ 2027-02-01"}};
 assert.doesNotMatch(memoryDateLabel(item,now,"Asia/Taipei"),/今天/);
});
test("ME133 補寫信時仍有效的便利貼不應同時出現在長期和核心",async()=>{
 const {id}=newChar({},{vectorRecallEnabled:false}),asOf=Date.now()-day*2;
 await put(id,"pin","星空便利貼",{metadata:{pinnedUntil:iso(asOf+day)}});
 const config=db.loadMemoryConfig(),core=await retrieveCoreMemoriesForPrompt(id,config,asOf),long=await retrieveMemoriesForPrompt(id,"",config,{asOf});
 assert.equal([...core,...long].filter(x=>x.content.includes("星空便利貼")).length,1);
});
test("ME134 補寫過去的信不能暴露後來的改口",async()=>{
 const {id}=newChar({},{vectorRecallEnabled:false}),asOf=Date.now()-day*2;
 await put(id,"old","我記得她喜歡咖啡",{metadata:{past:{id:"corr",at:iso(asOf+day),said:"以後改喝茶",kind:"change",scope:"now"}}});
 const long=await retrieveMemoriesForPrompt(id,"",db.loadMemoryConfig(),{asOf});
 assert.doesNotMatch(formatLongTermMemories(long,{now:asOf}),/以後改喝茶/);
});
test("ME135 只回嗯時便利貼和其他記憶共用預算",async()=>{
 const {id}=newChar({},{vectorRecallEnabled:false});
 await put(id,"one","雲".repeat(100),{metadata:{pinnedUntil:iso(Date.now()+day)}});
 await put(id,"two","星".repeat(100));
 const config={...db.loadMemoryConfig(),coreMemoryTokenBudget:20,longTermTokenBudget:90};
 const items=await retrieveMemoriesForPrompt(id,"嗯",config,{history:[{role:"user",content:"嗯"}],answeringNow:true});
 const cost=items.reduce((sum,i)=>sum+estimateTokens(i.content)+4,0);assert.ok(cost<=90,"實際 "+cost);
});
test("ME136 英文人名不能從單字中段點名",()=>{
 assert.deepEqual(extractEntitySignals("這是abcsyx",[{...e("a"),tags:["csy"]}]),[]);
});
test("ME137 角色最後傳貼圖不能重用上一輪點名",()=>{
 assert.equal(currentUserBurst([{role:"user",content:"小澄呢"},{role:"assistant",mediaType:"sticker",content:"貼圖"}]),"");
});
test("ME138 本輪空記憶不應對到上一輪記憶",()=>{
 recordMemoryUsage("empty","u",[e("a")],[],now);recordMemoryUsage("empty","u",[],[],now+2000);
 assert.equal(findMemoryUsageForMessage("empty",iso(now+3000),"u")?.items.length??0,0);
});
test("ME139 較舊的晚寫紀錄不可擋掉最新一輪",()=>{
 recordMemoryUsage("order","u",[e("a")],[],now);recordMemoryUsage("order","u",[e("b")],[],now-day);
 assert.equal(findMemoryUsageForMessage("order",iso(now+3000),"u")?.items[0]?.id,"a");
});
test("ME140 60 字預覽不能出現半個表情",()=>{
 recordMemoryUsage("clip","u",[e("a","字".repeat(59)+"😀")],[],now);
 assert.ok(findMemoryUsageForMessage("clip",iso(now),"u")?.items[0].preview.isWellFormed());
});
test("ME141 未選首名因字數放不下而非條數上限",()=>{
 const ordered=[e("a","多字"),e("b","字")],picked=takeWithinBudget(ordered,1,5,s=>s.length);
 assert.deepEqual(picked.map(x=>x.id),["b"]);
 assert.equal(buildTrace({ordered,picked,limit:1,pool:2,by:"time",budget:5}).left[0][2],"budget");
});
test("ME142 讀取失敗不可把所有記憶標已刪除",async()=>{
 const v=mount("memory-usage-sheet.tsx","MemoryUsageSheet",{"@/lib/memory-storage":{loadMemoryEntries:async()=>{throw Error("offline")}},"@/lib/memory-usage-log":usage});
 const props={record:{at:now,characterId:"u",items:[{type:"long_term",id:"a",preview:"賞月"}]}};
 v.render(props);await tick();assert.equal(v.render(props).some(n=>n.props.children==="已刪除"),false);
});
test("ME143 時鐘回撥再回來應只算兩個不同日子",()=>{
 for(const at of [now,now-day,now])recordRecall("clock",["a"],at);
 assert.equal(loadRecallStats("clock").a.days,2);
});
test("ME144 同一天各自想起之後第一次一起想起也要加分",()=>{
 const k=linkKey("a","b");addLinks("pair",{[k]:{t:"time",s:0.4}});
 for(const ids of [["a"],["b"],["a","b"]])recordMemoryUsage("s","pair",ids.map(x=>e(x)),[],now);
 assert.equal(loadLinks("pair")[k].s,0.45);
});
test("ME145 等閒置時新增的連結不可被舊清單清除",async()=>{
 let run:any;const k=linkKey("a","b");
 scheduleLinkBackfill("lazy",[e("a")],{scheduler:fn=>run=fn,now});addLinks("lazy",{[k]:{t:"time",s:0.5}});run();
 assert.ok(loadLinks("lazy")[k]);
});
test("ME146 同名不同表演者要分開記錄",()=>{
 for(const artist of ["甲","乙"])recordListenTogether("duet",{title:"同名",artist},iso(now));
 assert.equal(loadListenTogetherRecords("duet").length,2);
});
test("ME147 空白歌名不應寫入",()=>{
 recordListenTogether("blank",{title:" \n "},iso(now));assert.equal(loadListenTogetherRecords("blank").length,0);
});
test("ME148 未來播放不能出現在現在的時間軸",()=>{
 recordMusicPlay({id:"future",title:"未來"},iso(now+day));
 assert.equal(loadCrossAppItems("u",{nowMs:now,userName:"我",enabled:{music:true}}).length,0);
});
test("ME149 上次已整理的時間點不能再拿到",()=>{
 recordHotNewsRead({link:"a",title:"新聞"},iso(now));
 assert.equal(loadCrossAppItems("u",{nowMs:now+100,userName:"我",enabled:{hotnews:true},afterTimestamp:iso(now)}).length,0);
});
test("ME150 同毫秒的兩則新聞不能共用 ID",()=>{
 recordHotNewsRead({link:"b",title:"甲"},iso(now+10));recordHotNewsRead({link:"c",title:"乙"},iso(now+10));
 const items=loadCrossAppItems("u",{nowMs:now+100,userName:"我",enabled:{hotnews:true}});
 assert.equal(new Set(items.map(x=>x.id)).size,items.length);
});
test("對照 群聊身分、十五分鐘、快取 800、點名排除、同曲 30 分、跨年",()=>{
 recordMemoryUsage("g","u",[e("a")],[],now);
 assert.equal(findMemoryUsageForMessage("g",iso(now),"others"),null);
 assert.equal(findMemoryUsageForMessage("g",iso(now+900000),"u")?.items[0].id,"a");
 assert.equal(findMemoryUsageForMessage("g",iso(now+900001),"u"),null);
 recordRecall("cap",Array.from({length:801},(_,i)=>String(i)),now);
 assert.equal(Object.keys(loadRecallStats("cap")).length,800);
 assert.deepEqual(extractEntitySignals("你記得阿澈嗎",[],["阿澈"]),[]);
 for(const t of [0,1799999,1800000])recordListenTogether("ctl",{title:"測試"},iso(now+t));
 assert.equal(loadListenTogetherRecords("ctl").length,2);
 assert.match(memoryDateLabel(e("a"),now,"Asia/Taipei"),/昨天/);
});
