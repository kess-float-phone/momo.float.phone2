import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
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
  const react={createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
    useMemo:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={value:fn(),deps};return slots[i].value;},useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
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
  Object.assign(react,{default:react,useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>{if(props.ref && typeof props.ref==="object" && !props.ref.current)props.ref.current=env.attach?.(props)??null;return {type,props}};
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  modules["@/lib/use-page-draft"]=unit("lib/use-page-draft.ts",{react});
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
        nodes.push(node); walk(node.props.children); if(node.props.rightAction)walk(node.props.rightAction);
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
import crypto from "node:crypto";
const item={id:"a",app_id:"a",name:"星海",version:"1",permissions:[],manifest:{author:"A"},package_url:"https://example.invalid/a.zip",author_id:"u",review_status:"approved",install_count:1,updated_at:"2024-02-29T00:00:00Z"};
function route(api:string,rest:Function,extra:any={}){
 const use={"next/server":{NextResponse:Response},crypto:{default:crypto,...crypto},"node:crypto":crypto,
 "@/lib/server/account-auth":{getCurrentAccount:async()=>({id:"me",displayName:"QA"})},
 "@/lib/server/supabase-rest":{getSupabaseServerConfig:()=>({url:"https://example.invalid"}),supabaseRestFetch:rest,formatSupabaseRestError:String,encodeSupabaseFilter:encodeURIComponent},
 "@/lib/server/app-market-assets":{uploadAppIconToStorage:async()=>"https://example.invalid/v1.png"}};
 return unit("app/api/app-market/"+api+"/route.ts",use,{fetch:async()=>Response.json({ok:true}),...extra});
}
const ok=(...data:any[])=>({ok:true,data});
const body=(x:any)=>({json:async()=>x});
const count=body({id:"a",action:"increment_install"});
test("MK147 安裝計數兩個讀取先後寫入",async()=>{
 let n=1;const api=route("apps",async(q:string,o:any)=>{if(o)n=JSON.parse(o.body).install_count;return ok({...item,install_count:n})});
 const pair=await Promise.all([api.PATCH(count),api.PATCH(count)]);assert.ok(pair.every(r=>r.ok));assert.equal(n,3);
});
test("MK148 安裝計數誤動版本日期",async()=>{
 let row:any={...item};const api=route("apps",async(q:string,o:any)=>{if(o)Object.assign(row,JSON.parse(o.body));return ok({...row})});
 await api.PATCH(count);assert.equal(row.install_count,2);assert.equal(row.updated_at,item.updated_at);
});
test("MK149 安裝不存在項目",async()=>{
 const res=await route("apps",async()=>ok()).PATCH(count);assert.equal((await res.json()).ok,false);
});
test("MK150 已經下架的安裝事件",async()=>{
 let n=1;const api=route("apps",async(q:string,o:any)=>{if(q.includes("deleted_at=is.null"))return ok();if(o)n=JSON.parse(o.body).install_count;return ok({...item,deleted_at:"2025-01-01"})});
 await api.PATCH(count);assert.equal(n,1);
});
async function validate(index:number){
 const catalog=Array.from({length:index},(_,i)=>({id:"id"+i,app_id:"id"+i,name:i===index-1?"星海":"月光"+i}));
 return route("apps",async(q:string)=>ok(...catalog.slice(0,Number(q.match(/limit=(\d+)/)?.[1])||undefined))).POST(body({validateOnly:true,name:" 星海 "}));
}
test("對照 第 500 名同名",async()=>assert.equal((await validate(500)).status,409));
test("MK151 第 501 名同名",async()=>assert.equal((await validate(501)).status,409));
test("MK152 清單第二個主標籤相同",async()=>{
 const r=await route("apps",async()=>ok({...item,manifest:{primaryTags:["sea","night"]}})).POST(body({validateOnly:true,name:"月光",manifest:{primaryTags:["night"]}}));
 assert.equal(r.status,409);
});
const get={url:"https://example.invalid/?id=a"};
for(const [id,icon] of [["MK153","https://example.invalid/i.png"],["MK154","data:image/png;base64,"+"a".repeat(300000)]]){
 test(id+" 舊部署的圖示與詳情",async()=>{
 const rest=async(q:string)=>q.startsWith("rpc/")?{ok:false,status:404,error:"PGRST202"}:ok({...item,icon_data_url:icon});
 const lite=(await (await route("apps-lite",rest).GET(get)).json()).apps[0];
 const detail=(await (await route("apps",rest).GET(get)).json()).app;
 assert.equal(!!lite.iconDataUrl,!!detail.iconDataUrl);
 });
}
test("MK155 較慢圖示搬移寫回",async()=>{
 let current="data:image/png;base64,AAAA";const gate=wait(),called=wait();
 const api=route("icon",async(q:string,o:any)=>{
 if(o){if(!q.includes("icon_data_url=eq.")&&!q.includes("updated_at=eq."))current=JSON.parse(o.body).icon_data_url;return ok()}
 const v=current;called.finish();await gate.pending;return ok({...item,icon_data_url:v});
 });
 const req=api.GET(get);await called.pending;const fresh="https://example.invalid/v2.png";current=fresh;gate.finish();
 assert.equal((await req).status,302);assert.equal(current,fresh);
});
test("MK156 沒有路徑也計入下載",async()=>{
 let n=0;const api=route("download",async(q:string,o:any)=>{if(o)n++;return q.startsWith("custom_app_market_apps")?ok({...item,package_url:"",package_path:""}):ok()});
 assert.equal((await api.POST(body({id:"a"}))).status,500);assert.equal(n,0);
});
const upload=(size:number)=>route("assets",async()=>ok()).POST({formData:async()=>({get:()=>new File([new Uint8Array(size)],"phone.zip")})});
test("對照 上傳 5 MiB 和多 1 byte",async()=>{assert.equal((await upload(5242880)).status,200);assert.equal((await upload(5242881)).status,400)});
test("MK157 空包仍上傳",async()=>assert.equal((await upload(0)).status,400));
function panel(fetch:Function,review:Function=async()=>{}){
 const m=mount("app/app-market/admin/page.tsx","AppMarketAdminPage",{"@/lib/custom-app-market-client":{fetchCustomAppMarketAdminItems:fetch,reviewCustomAppMarketItem:review}},{document:{},window:{localStorage:{getItem:()=>"fixture",setItem(){}},confirm:()=>true}});
 const render=()=>m.render({});render();return render;
}
const demo=(name:string)=>({...item,name,reviewStatus:"pending"});
const names=(nodes:any[])=>nodes.filter(n=>n.type==="strong").map(n=>n.props.children);
test("MK158 晚到的已通過蓋掉已拒絕",async()=>{
 const gate=wait();const render=panel(async({view}:any)=>view==="approved"?gate.pending:[demo(view)]);await tick();
 btn(render(),"已通過").onClick();btn(render(),"已拒絕").onClick();await tick();assert.ok(names(render()).includes("rejected"));
 gate.finish([demo("approved")]);await tick();assert.ok(names(render()).includes("rejected"));
});
test("MK159 換頁讀取失敗還有舊資料",async()=>{
 const render=panel(async({view}:any)=>{if(view==="pending")return [demo("待審A")];throw Error("斷線")});await tick();
 btn(render(),"已拒絕").onClick();await tick();assert.ok(!names(render()).includes("待審A"));
});
test("MK160 另一筆仍可按卻不觸發",async()=>{
 const gate=wait();let n=0;const render=panel(async()=>[demo("A"),{...demo("B"),id:"b"}],async()=>{n++;await gate.pending});
 await tick();cls(render(),"ama-approve").onClick();const other=render().filter(x=>x.props.className==="ama-approve")[1].props;
 if(!other.disabled)other.onClick();await tick();gate.finish();assert.ok(other.disabled||n===2);
});
