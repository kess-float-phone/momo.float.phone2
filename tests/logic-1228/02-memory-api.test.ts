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
import {generateEmbedding,generateEmbeddings,keywordSearch,resetEmbeddingArraySupport} from "../../lib/memory-embedding";
import {embeddingCache,embeddingInflight,EmbeddingLru} from "../../lib/embedding-cache";
import {countsTowardCooldown,recordEmbeddingFailure,isEmbeddingCoolingDown} from "../../lib/embedding-cooldown";
import {parseRerankResponse,applyRerank,requestRerank,takeWithinBudget} from "../../lib/memory-rerank";
import {parseRescore,runRescore} from "../../lib/memory-rescore";
import {planMemoryApiSave,missingInMemoryApiForm} from "../../lib/memory-api-slots";
const api:any={id:"fake",provider:"Custom",baseUrl:"https://api.test/v1",defaultModel:"embedding-1",apiKey:"fake"};
function fake(run:(body:any,url:string)=>any){
 embeddingCache.clear();embeddingInflight.clear();resetEmbeddingArraySupport();
 globalThis.fetch=async(url,o)=>{
  const res=await run(JSON.parse(o?.body as string),String(url));
  return res instanceof Response?res:Response.json(res);
 };
}
test("ME114 同批重複不應重送或留下未結束工作",async()=>{
 let count=0;
 fake(({input})=>{count+=Array.isArray(input)?input.length:1;return {data:[input].flat().map(()=>({embedding:[1]}))}});
 const got=await generateEmbeddings(["甲","甲","乙"],api);
 assert.deepEqual([got,count,embeddingInflight.size],[[[1],[1],[1]],2,0]);
});
test("ME115 批量改單筆也要遵守同時五筆",async()=>{
 let busy=0,peak=0;
 fake(async({input})=>{if(Array.isArray(input))return new Response(null,{status:415});
 peak=Math.max(peak,++busy);await tick();busy--;return {data:[{embedding:[1]}]}});
 await generateEmbeddings(Array.from({length:50},(_,i)=>"項目"+i),api);
 assert.ok(peak<=5,"實際 "+peak);
});
test("ME116 相同回傳索引不可誤配給下一段",async()=>{
 fake(()=>({data:[{index:0,embedding:[1]},{index:0,embedding:[2]}]}));
 assert.equal(await generateEmbeddings(["甲","乙"],api),null);
});
test("ME117 非數值向量不能通過設定測試",async()=>{
 fake(()=>({data:[{embedding:[null,"錯"]}]}));
 const value=await generateEmbedding("甲",api,{throwOnError:true}).catch(()=>null);
 assert.equal(value,null);
});
test("ME118 末尾多一條斜線不可重複附加路徑",async()=>{
 let target="";fake((_,url)=>{target=url;return {data:[{embedding:[1]}]}});
 await generateEmbedding("甲",{...api,baseUrl:api.baseUrl+"/embeddings/"});
 assert.equal(target,api.baseUrl+"/embeddings");
});
test("ME119 向量輸入截斷不能切開表情",async()=>{
 let body="";fake(({input})=>{body=input;return {data:[{embedding:[1]}]}});
 await generateEmbedding("字".repeat(3999)+"😀",api);
 assert.ok(body.isWellFormed());
});
test("ME120 重排查詢截斷不能切開表情",async()=>{
 let body="";fake(({query})=>{body=query;return {results:[{index:0,score:1}]}});
 await requestRerank(api,"😀"+"字".repeat(799),["甲"]);assert.ok(body.isWellFormed());
});
test("ME121 空索引不可當第 0 條",()=>assert.equal(parseRerankResponse({results:[{index:null,score:1}]},2),null));
test("ME122 空白分數不可當第 0 分",()=>assert.equal(parseRerankResponse({results:[{index:1,score:"  "}]},2),null));
test("ME123 空查詢零名額不能回全部",()=>assert.equal(keywordSearch(" ",[{content:"甲"}] as never,0).length,0));
test("ME124 重排限額按 ID 去重",()=>{
 const a={id:"a",content:"小雨"};assert.equal(takeWithinBudget([a,{...a}],2,100,s=>s.length).length,1);
});
test("對照 同分原順序、剛好預算、冷卻邊界、快取淘汰",()=>{
 assert.deepEqual(applyRerank(["a","b"],new Map([[1,0],[0,0]])),["a","b"]);
 assert.equal(takeWithinBudget([{content:"字"}],1,5,s=>s.length).length,1);
 assert.deepEqual([399,400,408,429,499,500].map(countsTowardCooldown),[false,true,false,false,true,false]);
 let state={};for(let i=1;i<=3;i++){state=recordEmbeddingFailure(state,"a",0);assert.equal(isEmbeddingCoolingDown(state,"a",0),i===3)}
 assert.equal(isEmbeddingCoolingDown(state,"a",1800000),false);
 const cache=new EmbeddingLru();for(let i=0;i<=200;i++)cache.set(String(i),[i]);assert.equal(cache.size,200);assert.equal(cache.get("0"),undefined);
});
const old:any={id:"a",type:"long_term",importance:1,content:"甲",metadata:{batchId:"x"}};
test("ME125 不存在的 R2 不能把瑣碎改成滿分",()=>{
 const m=parseRescore('[{"id":"R1","importance":1},{"id":"R2","importance":0}]',[old]);assert.equal(m.get("a"),0);
});
function score(opts:any){
 return runRescore("阿澈",{load:async()=>[old],runs:()=>[],writeRuns:async()=>{},save:async()=>true,recall:{},call:async()=>({content:'[{"id":"R1","importance":1}]'}),...opts});
}
test("ME126 評分等候期間手動修改的重要度應保留",async()=>{
 let changed=false,saved:any;
 await score({load:async()=>changed?[{...old,importance:0.7,metadata:{origin:"user_edited"}}]:[old],call:async()=>{changed=true;return {content:'[{"id":"R1","importance":1}]'}},save:async e=>saved=e});
 assert.equal(saved?.importance??0.7,0.7);
});
test("ME127 評分儲存失敗不算已調整",async()=>assert.equal((await score({save:async()=>false})).changed,0));
test("ME128 復原失敗不可消耗唯一備份",async()=>{
 let runs=[{items:[old]}];
 const u=unit("lib/memory-rescore-runner.ts",{"./memory-busy":{isMemoryBusy:()=>false,markMemoryBusy:()=>{},unmarkMemoryBusy:()=>{}},"./memory-storage":{loadMemoryEntriesByType:async()=>[old],saveMemoryEntry:async()=>false},"./memory-rescore":{loadRescoreRuns:()=>runs,planRescoreUndo:()=>[old],writeRescoreRuns:async(_,r)=>{runs=r}}});
 await u.undoLastRescore("a").catch(()=>{});assert.equal(runs.length,1);
});
test("ME129 測試期間刪掉 API 不應綁到不存在的 ID",()=>{
 const p=planMemoryApiSave("embeddingApiConfigId",{baseUrl:api.baseUrl,model:api.defaultModel,apiKey:""},api,api.baseUrl,[],{} as never,"new");
 assert.ok(p.configs.some(c=>c.id===p.binding.embeddingApiConfigId));
});
test("ME130 網址沒有主機不能進入測試",()=>assert.ok(missingInMemoryApiForm("embeddingApiConfigId",{baseUrl:"https:///",apiKey:"fake",model:"embedding-1"},null,"")));
test("對照 重評門檻與截斷不存檔",async()=>{
 assert.equal((await score({load:async()=>[{...old,importance:0.9899}]})).checked,0);
 assert.equal((await score({load:async()=>[{...old,importance:0.99}]})).checked,1);
 assert.deepEqual(await score({call:async()=>({content:"[]",wasTruncated:true})}),{checked:0,changed:0,failedBatches:1});
});
