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
  const useReducer=(reduce:any,init:any)=>{const i=cursor++;if(!(i in slots))slots[i]=init;return [slots[i],(a:any)=>slots[i]=reduce(slots[i],a)]};
  const react={useReducer,createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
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
  if(file.startsWith("components/checkphone/") && modules["@/lib/checkphone-storage"]){ modules["./use-scroll-return"]=unit("components/checkphone/use-scroll-return.ts",{react});modules["@/lib/checkphone-refresh-tracker"]=unit("lib/checkphone-refresh-tracker.ts",{react,"./checkphone-storage":modules["@/lib/checkphone-storage"],"./generation-runs":{beginGenerationRun:()=>noop}});}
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
import {localFn} from "./extract";
import * as time from "../../lib/chat-time";
import * as money from "../../lib/checkphone-money";
import * as compat from "../../lib/checkphone-text-compat";
import * as bilingual from "../../lib/bilingual-text";
const path=(name:string)=>"components/checkphone/checkphone-"+name.toLowerCase()+"-page.tsx";
const empty=(name:string)=>({id:"甲:"+name.toLowerCase(),characterId:"甲",appId:name.toLowerCase(),updatedAt:"2024-02-29T12:00:00Z"});
const now=(at:string)=>class extends Date{constructor(...args:any[]){super(...(args.length?args:[Date.parse(at)]) as [number])}static now(){return Date.parse(at)}};
function page(name:string,initial:any=null,next:any=initial,delay=false,env:any={}){
 let cache:any=initial?{...empty(name),payload:initial}:null,first=true;
 const old=cache,w=wait(),storage={
  loadPhoneSnapshot:async()=>{if(first&&delay){first=false;return w.pending}return cache},
  savePhoneSnapshot:async(s:any)=>{cache=s},clearPhoneSnapshot:async()=>{cache=null},
 };
 const engine={["generateCheckPhone"+name]:async()=>({payload:next,summary:"生成成功"})};
 const host=mount(path(name),"CheckPhone"+name+"Page",{
  "@/lib/checkphone-storage":storage,"@/lib/checkphone-engine":engine,"@/lib/checkphone-money":money,"@/lib/currency":{resolveCharacterCurrency:()=>({symbol:"$"})},
  "@/lib/chat-time":time,"@/lib/checkphone-text-compat":compat,"@/lib/bilingual-text":bilingual,"@/components/checkphone/checkphone-bilingual-text":{CheckPhoneBilingualText:"BT",normalizeCheckPhoneText:(v:string)=>v},
  "lucide-react":new Proxy({},{get:(_,key)=>String(key)}),
 },{requestAnimationFrame:(fn:Function)=>{fn();return 1},cancelAnimationFrame:()=>{},...env});
 const view=()=>host.render({character:{id:"甲",name:"甲"},onBack:()=>{}}),open=async()=>{view();await tick();return view()};
 const refresh=async()=>{const b=aria(view(),"重新整理");if(b.disabled)return;const t=b.onClick();view();await t;view();await tick()};
 return {view,refresh,open,release:async()=>{w.finish(old);await tick()},cache:()=>cache,close:host.close};
}
async function race(name:string,payload:any){
 const ui=page(name,null,payload,true);ui.view();await ui.refresh();if(!ui.cache()){ui.close();return}
 assert.ok(!ui.view().some(x=>x.props.className?.includes?.("cp-empty-copy")),"重整後已經顯示內容");
 await ui.release();const lost=ui.view().some(x=>x.props.className?.includes?.("cp-empty-copy"));ui.close();assert.equal(lost,false);
}
const assets={headline:{totalLabel:"總資產",periodLabel:"今日"},accounts:[{id:"a",title:"卡",kind:"cash",balance:"$100",maskedNumber:"1234"}],activities:[{id:"q",accountId:"a",title:"早餐",amount:"NT$ -10",createdAt:new Date().toISOString()}]};
const bili={watchHistory:[{id:"v",title:"雨天",createdAt:"2024-12-31T18:00:00Z",playCount:2}],favorites:[]};
const browse={history:[{id:"history1",title:"早餐",innerThought:"原本的念頭",createdAt:"2024-12-31T00:00:00Z"}],bookmarks:[]};
const dban={profile:{name:"雪",followingCount:0,followerCount:0,wantReadCount:0,wantWatchCount:0},activities:[]};
const mail={emails:[{id:"m",subject:"測試",senderName:"Google 假帳號",senderAddress:"a@example.invalid",timeLabel:"1月2日 12:00",body:"草稿",preview:"草稿",starred:true,unread:true}]};
for(const [k,n,p] of [["CF166","Assets",assets],["CF167","Bilibili",bili],["CF168","Browser",browse],["CF169","Douban",dban],["CF170","Email",mail]] as const)test(k+" 初次慢讀蓋過重整 "+n,()=>race(n,p));
for(const [k,amount] of [["CF171","NT$ -10"],["CF172","－＄１０"],["CF173","−10"]])test(k+" 頁面收入圖示必須與負數總計一致 "+amount,async()=>{
 const ui=page("Assets",{...assets,activities:[{...assets.activities[0],amount}]});const nodes=await ui.open();
 assert.equal(money.parseMoneyLabel(amount),-10);assert.ok(cls(nodes,"cp-icon-expense"));
});
test("CF174 資產缺末碼不應假造 0000",()=>assert.doesNotMatch(localFn(path("Assets"),"getCardDisplayNumber")(""),/0000/));
const sec=localFn(path("Bilibili"),"parseBilibiliDurationToSeconds"),progress=localFn(path("Bilibili"),"calculateBilibiliProgress",{parseBilibiliDurationToSeconds:sec});
for(const [k,label,result] of [["對照","05:00/10:00",50],["CF175","還沒看完 50%",50],["CF176","-20%",0],["CF177","５０％",50],["CF178","5分鐘",50]] as const)test(k+" B 站進度 "+label,()=>assert.equal(progress(label,"10:00"),result));
test("CF179 瀏覽紀錄刷新後另一筆紀錄沿用舊展開",async()=>{
 const ui=page("Browser",browse,{...browse,history:[{...browse.history[0],title:"晚餐",innerThought:"另一筆的念頭"}]});
 cls(await ui.open(),"cp-browser-item-header").onClick();assert.ok(cls(ui.view(),"cp-browser-item-details"));await ui.refresh();assert.ok(!cls(ui.view(),"cp-browser-item-details"));
});
test("CF180 豆瓣元旦註冊不應退到前一年",()=>{
 assert.equal(localFn(path("Douban"),"formatJoinedAt",time)("2025-01-01T00:30:00+08:00"),"2025-01-01");
});
test("CF181 任何寄件名含 Google 的未讀信都有認證符號",async()=>{
 const ui=page("Email",mail);assert.ok(!cls(await ui.open(),"cp-email-check-icon"));
});
test("CF182 信箱列表與詳情星號不同",async()=>{
 const ui=page("Email",mail),v=await ui.open();assert.ok(cls(v,"cp-email-star-active"));cls(v,"cp-email-item is-unread").onClick();assert.ok(cls(ui.view(),"cp-email-star-active"));
});
test("CF183 閏日郵件排成三月一日",()=>{
 const parse=localFn(path("Email"),"parseEmailTimeLabel",{Date:now("2025-03-01T18:00:00+08:00")});assert.equal(parse("2月29日 08:00").getFullYear(),2024);
});
test("對照 信箱跨年時年初郵件不顯示今天",()=>{
 const Date=now("2024-12-31T23:00:00+08:00"),parseEmailTimeLabel=localFn(path("Email"),"parseEmailTimeLabel",{Date});
 assert.doesNotMatch(localFn(path("Email"),"formatEmailTimeLabel",{Date,parseEmailTimeLabel})("1月1日 08:00"),/今天/);
});
test("CF184 跨月底的未來郵件顯示成今天",()=>{
 const Date=now("2025-02-28T23:30:00+08:00"),parseEmailTimeLabel=localFn(path("Email"),"parseEmailTimeLabel",{Date});
 assert.doesNotMatch(localFn(path("Email"),"formatEmailTimeLabel",{Date,parseEmailTimeLabel})("3月1日 08:00"),/今天/);
});
const videos={profile:{name:"甲",bio:"影片"},works:["第一個","第二個"].map((title,i)=>({id:"v"+i,title,caption:"",comments:[],playCount:9,likeCount:1})),savedVideos:[],likedVideos:[]};
test("CF185 抖音初次讀取時重整",()=>race("Douyin",videos));
async function player(){
 const timers=new Map<number,Function>(),win={innerHeight:800,setTimeout:(fn:Function)=>{timers.set(1,fn);return 1},clearTimeout:(id:number)=>timers.delete(id)};
 const ui=page("Douyin",videos,videos,false,{window:win});const v=await ui.open();
 v.find(x=>x.type==="button"&&x.props.style?.aspectRatio==="3/4").props.onClick();
 const layer=()=>cls(ui.view(),"cp-douyin-detail");
 const start=()=>layer().onTouchStart({touches:[{clientY:400}]}),move=()=>layer().onTouchMove({touches:[{clientY:300}],preventDefault(){}}),end=(dy:number)=>layer().onTouchEnd({changedTouches:[{clientY:400-dy}]});
 const flush=()=>{for(const fn of timers.values())fn();timers.clear()};
 const back=()=>cls(ui.view(),"cp-douyin-detail-topbar").children[0].props.onClick();
 const title=()=>ui.view().find(x=>x.type==="BT"&&x.props.text.endsWith("個"))?.props.text;
 return {ui,layer,start,move,end,flush,back,title};
}
test("對照 53 與 54 像素的分界",async()=>{
 const p=await player();p.start();p.end(53);p.flush();assert.equal(p.title(),"第一個");p.start();p.end(54);p.flush();assert.equal(p.title(),"第二個");
});
test("CF186 抖音觸控取消時復原",async()=>{
 const p=await player();p.start();p.move();p.layer().onTouchCancel?.({changedTouches:[{clientY:300}]});p.flush();
 assert.equal(p.ui.view().filter(x=>x.props.className==="cp-douyin-detail-layer").length,1);
});
test("CF187 抖音滑動後立即返回不應自己再進去",async()=>{
 const p=await player();p.start();p.move();p.end(100);p.back();assert.ok(!p.layer());p.flush();assert.ok(!p.layer());
});
test("CF188 抖音向下滾動應觀看下一則",async()=>{
 const p=await player();p.layer().onWheel({deltaY:70});assert.equal(p.title(),"第二個");
});
test("CF189 抖音觸底後立即反向",async()=>{
 const p=await player();p.layer().onWheel({deltaY:70});p.layer().onWheel({deltaY:-70});assert.equal(p.title(),"第二個");
});
test("CF190 自己的影片只有九次播放卻有五十人瀏覽",async()=>{
 const p=await player();const count=p.ui.view().find(x=>x.type==="span"&&String(x.props.children).endsWith("人瀏覽")).props.children;
 assert.ok(parseInt(count)<=9,count);
});
