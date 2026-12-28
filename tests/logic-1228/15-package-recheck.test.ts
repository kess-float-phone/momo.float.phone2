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
  Object.assign(react,{useReducer:(reducer:any,initial:any)=>{const [state,put]=react.useState(initial);return [state,()=>put((x:any)=>reducer(x))]}});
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
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as store from "../../lib/package-storage";
import * as tracking from "../../lib/package-tracking";
import * as run from "../../lib/generation-runs";
import {UNREADABLE_SAVES_KEY} from "../../lib/keep-unreadable";
const app="components/package/package-app.tsx";
const A="AAA12345",B="BBB12345",C="CCC12345",day="2024-02-29T00:00:00Z";
const key="ai_phone_package_parcels_v1",keys={ship24:"test-fixture-only",track17:""};
const snap=(n=A,status="delivered",time=day)=>({provider:"ship24",trackingNumber:n,status,events:[],latestEvent:{time,description:n},checkedAt:time});
const pkg=(n=A,over:any={})=>({trackingNumber:n,id:n,nickname:n,createdAt:day,archived:false,platform:"taobao",snapshots:{},...over});
const pair=()=>pkg(A,{lastMileNumber:B,snapshots:{[A]:snap(),[B]:snap(B,"pickup","2024-03-01T00:00:00Z")}});
const textOf=(x:any):string=>Array.isArray(x)?x.map(textOf).join(""):x?.props?textOf(x.props.children):typeof x==="string"||typeof x==="number"?String(x):"";
const settle=async()=>{for(let i=0;i<5;i++)await tick()};
function init(list:any[],cfg=keys,answer?:(n:string,index:number)=>any){
  store.savePackageApiKeys(cfg);store.saveParcels(list);
  const sent:any[]=[];
  const trackParcel=async(provider:string,n:string,k:string)=>{
    sent.push({provider,n,k});return answer?answer(n,sent.length):{ok:true,snapshot:snap(n,"in_transit")}
  };
  function mountApp(){
    const m=mount(app,"PackageApp",{"@/lib/package-storage":store,"@/lib/package-tracking":{...tracking,trackParcel},"@/lib/generation-runs":run},
      {window,document:new EventTarget(),setTimeout:()=>0,clearTimeout:()=>{}});
    const view=()=>{const nodes=m.render({onClose:()=>{}});const visit=(x:any)=>{if(Array.isArray(x))x.forEach(visit);else if(x?.props){nodes.push(x);visit(x.props.children)}};
      visit(nodes.find(n=>n.props.onBack).props.rightAction);return nodes};
    const cl=(s:string)=>cls(view(),s),back=()=>view().find(n=>n.props.onBack)!.props.onBack();
    const button=(s:string,i=0)=>view().filter(n=>n.type==="button"&&(textOf(n).trim()===s||n.props["aria-label"]===s))[i]?.props;
    const press=(s:string,i=0)=>{const b=button(s,i);if(!b||b.disabled)throw Error("無可用按鈕 "+s);b.onClick()};
    const input=(i=0)=>view().filter(n=>n.type==="input")[i]?.props;
    const fill=(i:number,value:string)=>input(i).onChange({target:{value}});
    const submit=()=>cl("pkg-form").onSubmit({preventDefault(){}});
    const add=(n:string,last="")=>{press("新增包裹");fill(0,n);fill(2,last);submit()};
    const detail=()=>press("物流詳情");
    const del=()=>{press("刪除");press("確定刪除")};
    const openKeys=()=>{if(!cl("pkg-row"))press("查看全部");cl("pkg-row").onClick()};
    const tabs=()=>view().filter(x=>x.props.className==="pkg-tab").map(n=>textOf(n));
    view();
    return {cl,button,view,press,input,fill,submit,add,back,detail,del,tabs,openKeys,close:m.close};
  }
  return {...mountApp(),mountApp,sent};
}
test("PA01 跨境轉運倉送達，台灣待取件，首頁卻顯示送達",()=>{
  const r=init([pair()]);assert.equal(store.isFullyDelivered(store.loadParcels()[0]),false);assert.equal(r.cl("pkg-state")["data-status"],"pickup");
});
test("PA02 兩段只完成一段，已完成清單多一件",()=>{
  const r=init([pair()]);r.press("查看全部");assert.equal(r.tabs()[2],"已完成 0");
});
test("PA03 最後一哩的待取件不在待取件分頁",()=>{
  const r=init([pair()]);r.press("查看全部");assert.equal(r.tabs()[1],"待取件 1");
});
test("PA04 應取貨的包裹排在沒查過的後面",()=>{
  const r=init([pair(),pkg(C)]);assert.equal(r.cl("pkg-name").children,A);
});
test("PA05 新單號沒有結果時清掉原主段快照",()=>{
  const r=init([pkg(A,{snapshots:{[A]:snap()}})]);r.detail();r.press("編輯");r.fill(2,B);r.submit();
  assert.equal(store.loadParcels()[0].snapshots[A]?.status,"delivered");
});
test("PA06 同單號填兩欄，全部更新查兩次",async()=>{
  const r=init([]);r.add(A,"  AAA 12345 ");r.back();if(!r.button("全部更新")?.disabled)r.press("全部更新");await settle();assert.ok(r.sent.length<=1);
});
test("PA07 兩件包裹填同單號，全部更新重複查",async()=>{
  const r=init([pkg()]);r.add(A);r.back();r.press("全部更新");await settle();assert.equal(r.sent.length,1);
});
test("PA08 主段失敗，次段成功就抹掉失敗原因",async()=>{
  const r=init([pkg(A,{lastMileNumber:B})],keys,n=>n===A?{ok:false,error:"主段失敗"}:{ok:true,snapshot:snap(B)});
  r.press("全部更新");await settle();r.detail();assert.match(textOf(r.cl("pkg-error")?.children),/主段失敗/);
});
test("PA09 舊單號失敗污染新單號",async()=>{
  const w=wait(),r=init([pkg()],keys,()=>w.pending);r.detail();r.press("更新（Ship24）");await settle();
  r.press("編輯");r.fill(0,C);r.submit();w.finish({ok:false,error:"舊號失敗"});await settle();
  assert.equal(store.loadParcels()[0].trackingNumber,C);assert.equal(store.loadParcels()[0].lastError,undefined);assert.equal(store.loadParcels()[0].numberErrors,undefined);
});
test("PA10 舊單號成功清掉新單號錯誤",async()=>{
  const w=wait(),r=init([pkg()],keys,n=>n===A?w.pending:{ok:false,error:"新號失敗"});r.detail();r.press("更新（Ship24）");await settle();
  r.press("編輯");r.fill(0,C);r.submit();r.press("更新（Ship24）");await settle();assert.equal(store.loadParcels()[0].numberErrors?.[C],"新號失敗");
  w.finish({ok:true,snapshot:snap()});await settle();assert.equal(store.loadParcels()[0].numberErrors?.[C],"新號失敗");
});
async function batch(action:string){
  const w=wait(),r=init([pkg(A),pkg(B)],keys,n=>n===A?w.pending:{ok:true,snapshot:snap(n)});
  r.press("全部更新");await settle();assert.equal(r.sent.length,1);
  if(action==="key"){r.press("查看全部");r.cl("pkg-row").onClick();r.fill(0,"");r.press("儲存金鑰")}
  else{r.cl("pkg-row").onClick();
    if(action==="delete")r.del();
    if(action==="archive")r.press("封存");
    if(action==="change"){r.press("編輯");r.fill(0,C);r.submit()}
    if(action==="manual"){r.press("更新（Ship24）");await settle()}
  }
  w.finish({ok:true,snapshot:snap()});await settle();return r;
}
test("PA11 批次等待時刪掉下件，仍送出該單號",async()=>assert.deepEqual((await batch("delete")).sent.map(x=>x.n),[A]));
test("PA12 封存下一件後仍查",async()=>assert.deepEqual((await batch("archive")).sent.map(x=>x.n),[A]));
test("PA13 批次中編輯單號，仍查舊單號",async()=>assert.ok(!(await batch("change")).sent.some(x=>x.n===B)));
test("PA14 失效資料沒套用仍報全部更新",async()=>{
  const r=await batch("change");assert.equal(store.loadParcels().find(x=>x.id===B)!.snapshots[B],undefined);assert.doesNotMatch(r.cl("pkg-notice").children,/2 個包裹已更新/);
});
test("PA15 批次中清空金鑰，下一件仍使用舊值",async()=>{
  const r=await batch("key");assert.equal(store.loadPackageApiKeys().ship24,"");assert.equal(r.sent.length,1);
});
test("PA16 批次前一件等待時先手動更新下一件成功，接著再送一次",async()=>assert.equal((await batch("manual")).sent.length,2));
test("PA17 顯示金鑰後取消再開仍明文",()=>{
  const r=init([]);r.press("設定查詢金鑰");r.press("顯示");r.press("取消");r.press("設定查詢金鑰");assert.equal(r.input().type,"password");
});
test("PA18 金鑰超過路由長度限制仍報已儲存",()=>{
  const r=init([]);r.press("設定查詢金鑰");r.fill(0,"x".repeat(201));r.press("儲存金鑰");assert.equal(store.loadPackageApiKeys().ship24,keys.ship24);
});
test("PA19 編輯 A 返回，再編輯 B 返回會覆蓋 A 草稿",()=>{
  const r=init([pkg(),pkg(B)]);r.detail();r.press("編輯");r.fill(1,"A 草稿");r.back();r.back();
  r.cl("pkg-row").onClick();r.press("編輯");r.fill(1,"B 草稿");r.back();r.back();r.detail();r.press("編輯");assert.equal(r.input(1).value,"A 草稿");
});
test("PA20 刪除正在看的項目後詳情頁空白",()=>{
  const r=init([pkg()]);r.detail();store.saveParcels([]);window.dispatchEvent(new CustomEvent(store.PARCELS_CHANGED_EVENT));
  assert.notEqual(r.view()[0].props["data-view"],"detail");
});
test("PA21 編輯中的項目被移除，按保存無回饋",()=>{
  const r=init([pkg()]);r.detail();r.press("編輯");r.fill(1,"新名字");store.saveParcels([]);window.dispatchEvent(new CustomEvent(store.PARCELS_CHANGED_EVENT));r.submit();
  assert.equal(r.input(1).value,"新名字");assert.ok(r.cl("pkg-error"));
});
test("PA22 兩個入口的新增互蓋",()=>{
  const r=init([]),s=r.mountApp();r.add(A);s.add(B);assert.equal(store.loadParcels().length,2);
});
test("PA23 一頁刪除另一頁新增，已刪的又在",()=>{
  const r=init([pkg()]),s=r.mountApp();r.detail();r.del();s.add(B);assert.deepEqual(store.loadParcels().map(x=>x.trackingNumber),[B]);
});
test("PA24 未查詢的合法單號進詳情拋錯",()=>{
  const r=init([]);assert.ok(store.isPlausibleTrackingNumber("toString"));r.add("toString");assert.doesNotThrow(()=>r.view());
});
test("PA25 運送中時間含不同偏移，首頁取到較舊的一筆",()=>{
  const r=init([pkg(A,{snapshots:{[A]:snap(A,"in_transit","2024-03-01T00:15:00+08:00")}}),pkg(B,{snapshots:{[B]:snap(B,"in_transit","2024-02-29T23:55:00Z")}})]);
  assert.equal(r.cl("pkg-name").children,B);
});
const request=async(replies:any[],provider="ship24",trackingNumber=A,apiKey=keys.ship24)=>{
  const sent:any[]=[];
  const route=unit("app/api/package-track/route.ts",{"@/lib/package-tracking":tracking,"next/server":{NextResponse:{json:(data:any)=>data}}},
    {fetch:async(u:string,o:any)=>{sent.push(u);const item=replies.shift();if(item instanceof Error)throw item;
      return item instanceof Response?item:Response.json(item)}});
  const data=await route.POST({json:async()=>({provider,trackingNumber,apiKey})});
  return {...data,sent};
};
const ship=(data:any)=>request([{data}]);
const accepted=(info:any,n=A)=>({code:0,data:{accepted:[{number:n,track_info:info}]}});
const info=(over:any={})=>({latest_status:{status:"InTransit"},...over});
const event=(description:string,timestamp=day)=>({description,timestamp});
const t17=(i:any,n=A)=>request([{code:0},accepted(i,n)],"17track");
test("PA26 上游 200 但無法解析仍視為成功",async()=>{
  const r=await request([new Response("html")]);assert.equal(r.ok,false);
});
test("PA27 新資料完全空白會蓋掉成功快照",async()=>{
  globalThis.fetch=async()=>Response.json({ok:true,snapshot:{}});const result=await tracking.trackParcel("ship24",A,"stub");assert.equal(result.ok,false);
});
test("PA28 只有說明沒有階段，仍推斷運送中",async()=>assert.equal((await ship({events:[event("建立訂單")]})).snapshot.status,"unknown"));
test("PA29 物流時間為數字狀態碼 0 時，產生假日期",async()=>{
  assert.equal((await ship({events:[event("建立","0")]})).snapshot.latestEvent.time,null);
});
test("PA30 非閏年 2/29 被改成 3/1",async()=>{
  assert.equal((await ship({events:[event("到店","2025-02-29T00:00:00Z")]})).snapshot.latestEvent.time,null);
});
test("PA31 完整有效的第二時間欄未被使用",async()=>{
  const r=await ship({events:[{...event("到店","bad"),time_utc:day}]});assert.equal(r.snapshot.latestEvent.time,new Date(day).toISOString());
});
test("PA32 17TRACK 第二物流商事件整段消失",async()=>{
  const r=await t17(info({tracking:{providers:[{events:[event("甲")]},{events:[event("乙","2024-03-01T00:00:00Z")]}]}}));assert.equal(r.snapshot.events.length,2);
});
test("PA33 17TRACK 查詢明示拒絕卻報成功",async()=>{
  const rejected={code:0,data:{rejected:[{number:A,error:{message:"無法查詢"}}]}};
  const r=await request([{code:0},rejected,rejected],"17track");assert.equal(r.ok,false);
});
test("PA34 17TRACK A 的結果不可套用到 B",async()=>{
  const r=await t17(info({latest_status:{status:"Delivered"}}),B);assert.ok(!r.ok||r.snapshot.status!=="delivered");
});
test("PA35 17TRACK 只有狀態缺事件時沒有補查",async()=>{
  const r=await t17(info());assert.equal(r.sent.length,3);
});
test("PA36 17TRACK 無結果且即時查詢斷線仍算成功",async()=>{
  const r=await request([{code:0},{code:0,data:{accepted:[]}},Error("斷線")],"17track");assert.equal(r.ok,false);
});
test("PA37 17TRACK 已知派送階段顯示未知",async()=>assert.equal((await t17(info({latest_status:{status:"OutForDelivery"}}))).snapshot.status,"out_for_delivery"));
test("PA38 Ship24 外層狀態碼遮住詳細送達狀態",async()=>{
  const r=await ship({statusCode:200,shipment:{statusMilestone:"delivered"}});assert.equal(r.snapshot.status,"delivered");
});
test("PA39 201 字元金鑰應被拒絕並說明長度上限",async()=>{
  const r=await request([],"ship24",A,"q".repeat(201));assert.equal(r.sent.length,0);assert.match(r.error,/過長|長度|200/);
});
test("PA40 無法識別的存檔外層沒有留下原文",()=>{
  const raw=JSON.stringify({parcels:{legacy:[pkg()]}});kvSet(key,raw);assert.equal(store.loadParcels().length,0);store.saveParcels([pkg(C)]);
  assert.ok(Object.values(JSON.parse(kvGet("ai_phone_package_unreadable_v1")||"{}")).includes(raw));
});
test("PA41 舊檔的快照缺 events 導致詳情無法打開",()=>{
  const r=init([pkg(A,{snapshots:{[A]:{status:"pickup"}}})]);r.detail();assert.doesNotThrow(()=>r.view());
});
test("PA42 17TRACK 最新事件沒時間，被較舊的有時間事件取代",async()=>{
  const r=await t17(info({latest_event:{description:"最新：取件"},events:[event("轉運")]}));assert.equal(r.snapshot.latestEvent.description,"最新：取件");
});
test("PA43 一次貼兩組單號，被合成單一新單號",()=>{
  const r=init([]);r.add(A+"\n"+B);assert.equal(store.loadParcels().length,0);
});
test("PA44 兩段中主號已完成仍再查一次",async()=>{
  const r=init([pair()]);r.press("全部更新");await settle();assert.deepEqual(r.sent.map(x=>x.n),[B]);
});
test("PA45 已有查詢在跑，全部更新提示看原因卻找不到",async()=>{
  const w=wait(),r=init([pkg()],keys,()=>w.pending);r.detail();r.press("更新（Ship24）");await settle();r.back();r.press("全部更新");await settle();
  const notice=r.cl("pkg-notice")?.children;r.detail();const error=r.cl("pkg-error");w.finish({ok:true,snapshot:snap()});await settle();
  assert.ok(error||!notice?.includes("點進去看原因"));
});
test("PA46 單號與保存的快照編號不一致仍套上",()=>{
  const p=pkg(A,{snapshots:{[A]:snap(B)}});assert.equal(store.latestSnapshot(p),null);
});
test("PA47 中途切到另一件，失敗通知看不出對象",async()=>{
  const w=wait(),r=init([pkg(),pkg(B)],keys,()=>w.pending);r.detail();r.press("更新（Ship24）");await settle();
  r.back();r.cl("pkg-row").onClick();w.finish({ok:false,error:"查詢失敗"});await settle();
  assert.equal(r.cl("pkg-name").children,B);assert.notEqual(r.cl("pkg-notice")?.children,"查詢失敗");
});
test("PA48 等待中的回應晚到，已刪項目仍報更新成功",async()=>{
  const w=wait(),r=init([pkg()],keys,()=>w.pending);r.press("全部更新");await settle();r.detail();r.del();w.finish({ok:true,snapshot:snap()});await settle();
  assert.equal(store.loadParcels().length,0);assert.doesNotMatch(r.cl("pkg-notice").children,/1 個包裹已更新/);
});
test("對照 PK1 末端數字、PK2 無關快照、缺資料保存、長度界線與草稿",()=>{
  store.saveParcels([pkg(),pkg(B,{lastMileNumber:12345678})]);assert.equal(store.loadParcels().length,2);
  assert.equal(store.latestSnapshot(pkg(A,{snapshots:{[B]:snap(B)}})),null);
  const valid=store.isPlausibleTrackingNumber;
  for(const x of [""," ","0","-1234567","1.1234567","1,000,000","１２３４５６７８","😀".repeat(50),"x".repeat(50000)])assert.ok(!valid(x));
  assert.deepEqual([7,8,64,65].map(n=>valid("0".repeat(n))),[false,true,true,false]);assert.ok(valid("  AAA 12345 "));
  const r=init([]);r.add("bad");assert.ok(r.cl("pkg-error"));r.back();r.press("新增包裹");assert.equal(r.input().value,"bad");r.press("取消");
  r.press("新增包裹");assert.equal(r.input().value,"");r.fill(0,A);r.fill(1," 👩🏼‍🔧 ");r.submit();assert.equal(store.loadParcels()[0].nickname,"👩🏼‍🔧");
  kvSet(key,JSON.stringify({parcels:[pkg(),null]}));store.saveParcels(store.loadParcels());assert.equal(JSON.parse(kvGet(key)!).parcels[1],null);
});
test("對照 已完成跳過、單件連按、離開重開、改單號捨棄舊快照",async()=>{
  const w=wait(),r=init([pkg(),pkg(B,{snapshots:{[B]:snap(B)}})],keys,()=>w.pending);
  r.detail();const update=r.button("更新（Ship24）");update.onClick();update.onClick();await settle();assert.equal(r.sent.length,1);
  r.close();const b=r.mountApp();b.detail();assert.ok(b.button("查詢中…").disabled);b.press("編輯");b.fill(0,C);b.submit();
  w.finish({ok:true,snapshot:snap()});await settle();assert.deepEqual(store.loadParcels()[0].snapshots,{});
  b.back();b.press("全部更新");await settle();assert.deepEqual(r.sent.map(x=>x.n),[A,C]);
});
test("對照 跨月、年、2/29、時區、同分無時間排末、備用供應商與斷線",async()=>{
  const events=[event("無","bad"),event("閏",day),event("年","2024-01-01T00:00:00+08:00"),event("同",day),event("新","2024-03-01T00:00:00Z")];
  assert.deepEqual((await ship({events})).snapshot.events.map((x:any)=>x.description),["新","閏","同","年","無"]);
  assert.equal(tracking.defaultProvider({ship24:" ",track17:"k"}),"17track");
  let n=0;globalThis.fetch=async()=>{n++;throw Error("斷線")};assert.ok(!(await tracking.trackParcel("ship24",A,"")).ok);assert.equal(n,0);
  assert.ok(!(await tracking.trackParcel("ship24",A,"stub")).ok);assert.equal(n,1);
  const blocked=await request([new Response("",{status:429})]);assert.match(blocked.error,/頻繁/);
});
import * as modules from "../../lib/data-management/modules";
import * as serial from "../../lib/data-management/serializers";
import * as cloudConfig from "../../lib/cloud-backup/config";
import * as digest from "../../lib/sha256-stream";
import * as kv from "../../lib/kv-db";
import {gunzipSync} from "node:zlib";
async function backupRecords(){
  // 只用合成值，物件儲存只收進本機陣列，完全不走網路。
  store.savePackageApiKeys({ship24:"SYNTHETIC-ONLY",track17:""});
  store.saveParcels([pkg(A,{nickname:"合成包裹甲"})]);kvSet("ai_phone_api_configs_v1","[]");
  const idb=unit("lib/data-management/idb.ts",{
    "../idb-open":{openExistingIndexedDb:async()=>({db:null,missing:true})},"../kv-db":kv,"./serializers":serial
  },{indexedDB:{}});
  const backup=unit("lib/data-management/backup.ts",{"./modules":modules,"./idb":idb,"./serializers":serial,"../durable-table":{waitForWrites:async()=>0}});
  const parts:Blob[]=[];
  const engine=unit("lib/cloud-backup/engine.ts",{
    "../kv-db":kv,"../sha256-stream":digest,"../data-management/backup":backup,"../data-management/idb":idb,"../data-management/serializers":serial,
    "../durable-table":{waitForWrites:async()=>0,ensureNoPendingWrites:async()=>{}},
    "./storage-client":{ensureBucket:async()=>{},listObjects:async()=>[],getObject:async()=>null,removeObject:async()=>{},
      putObject:async(_:any,k:string,b:Blob)=>{if(k.endsWith(".gz"))parts.push(b)}}
  },{window:{location:{origin:"https://example.invalid"}},navigator:{}});
  await engine.runCloudBackup({...cloudConfig.DEFAULT_CLOUD_BACKUP_CONFIG,url:"https://example.invalid",key:"stub",keepCount:2,enabled:true},{moduleIds:["settings"],force:true});
  const bodies=await Promise.all(parts.map(async p=>JSON.parse(gunzipSync(new Uint8Array(await p.arrayBuffer())).toString("utf8"))));
  const records=bodies.flatMap(b=>b.sources.flatMap((s:any)=>s.records??[]));
  if(!records.some(x=>x.key==="ai_phone_api_configs_v1"))throw Error("沒讀到對照設定");
  return records;
}
test("PA49 說金鑰只在手機，雲端備份送出內容卻含合成金鑰",async()=>{
  const l=await backupRecords();assert.ok(!l.some(x=>x.key==="ai_phone_package_keys_v1"&&x.value.includes("SYNTHETIC-ONLY")));
});
test("PA50 包裹單號與暱稱也跟著設定進雲端備份",async()=>{
  const l=await backupRecords();assert.ok(!l.some(x=>x.key===key&&x.value.includes(A)&&x.value.includes("合成包裹甲")));
});
test("對照 未來日期、週日隔日跨年、金鑰上限和兩段都到貨",async()=>{
  const r=init([pkg(A,{snapshots:{[A]:snap(A,"delivered","2099-01-01T12:00:00Z")}})]);
  assert.match(textOf(r.cl("pkg-state").children),/2099/);
  const resp=await request([{data:{events:[event("日","2023-12-31T23:59:00+08:00"),event("一","2024-01-01T00:01:00+08:00")]}}],"ship24",A,"k".repeat(200));
  assert.equal(resp.snapshot.latestEvent.description,"一");assert.equal(resp.sent.length,1);
  const both=init([pkg(A,{lastMileNumber:B,snapshots:{[A]:snap(),[B]:snap(B)}})]);both.press("全部更新");await settle();assert.equal(both.sent.length,0);
});

test("PZ01 只有改名稱保留單號的查詢錯誤",async()=>{
 const r=init([pkg()],keys,()=>({ok:false,error:"查不到包裹"}));r.detail();r.press("更新（Ship24）");await settle();
 assert.equal(store.loadParcels()[0].numberErrors?.[A],"查不到包裹");r.press("編輯");r.fill(1,"只改名字");r.submit();
 assert.equal(store.loadParcels()[0].numberErrors?.[A],"查不到包裹");
});
test("PZ02 同一單號兩件，等待時其中一件換單號應從全部更新排除",async()=>{
 const w=wait(),r=init([pkg(),pkg(A,{id:B})],keys,()=>w.pending);r.press("全部更新");await settle();
 store.changeParcels(l=>l.map(p=>p.id===B?{...p,trackingNumber:C}:p));w.finish({ok:true,snapshot:snap()});await settle();
 const b=store.loadParcels().find(x=>x.id===B)!;assert.equal(b.trackingNumber,C);assert.deepEqual(b.snapshots,{});
 assert.doesNotMatch(r.cl("pkg-notice").children,/2 個包裹已更新/);
});
test("PZ03 另一分頁換號後，舊頁只改名稱不應把新號改回舊號",()=>{
 const r=init([pkg()]),s=r.mountApp();r.detail();r.press("編輯");r.fill(1,"只改名字");s.detail();s.press("編輯");s.fill(0,C);s.submit();
 assert.equal(store.loadParcels()[0].trackingNumber,C);r.submit();assert.equal(store.loadParcels()[0].trackingNumber,C);
});
test("PZ04 主段取件狀態已過期，末端送達",()=>{
 const obj=pkg(A,{lastMileNumber:B,snapshots:{[A]:snap(A,"pickup"),[B]:snap(B,"delivered","2024-03-01T00:00:00Z")}});
 assert.notEqual(store.latestSnapshot(obj as never)?.status,"pickup");
});
test("PZ05 編輯舊資料剛好兩號相同只改名字",()=>{
 const r=init([pkg(A,{lastMileNumber:A})]);r.detail();r.press("編輯");r.fill(1,"我的包裹");r.submit();assert.equal(store.loadParcels()[0].nickname,"我的包裹");
});
test("PZ06 同單號多件同時寫入查詢結果，僅發出一次",async()=>{
 const r=init([pkg(),pkg(A,{id:B})]);r.press("全部更新");await settle();assert.equal(r.sent.length,1);assert.equal(store.loadParcels().filter(x=>x.snapshots[A]?.status==="in_transit").length,2);
});
