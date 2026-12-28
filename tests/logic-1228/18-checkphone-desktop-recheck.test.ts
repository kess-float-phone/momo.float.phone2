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
import * as cfg from "../../lib/checkphone-config";
import * as st from "../../lib/checkphone-storage";
import * as track from "../../lib/checkphone-refresh-tracker";
import * as setting from "../../lib/checkphone-settings";
import * as lang from "../../lib/bilingual-text";
import * as zone from "../../lib/character-time";
import * as bilingual from "../../lib/bilingual-prompt-defaults";
import * as provider from "../../lib/provider-error-text";
import * as errors from "../../lib/generate-error";
import {localFn} from "./extract";
const root="components/checkphone/checkphone-",app=root+"app.tsx",home=root+"home.tsx",errorPage=root+"debug-error-card.tsx",biling=root+"bilingual-text.tsx";
const ended:Function[]=[];test.afterEach(()=>{for(const f of ended.splice(0))f()});
const appList=["notes","messages","chat","telegram","shopping","assets"];
const id0={id:"cf",name:"小云",timeZone:"America/New_York"};
const m=(id:string)=>({characterId:id,topAppIds:appList,allAppIds:appList,dockAppIds:[],optionalAppIds:[],fixedAppIds:[]});
const phone=(props:any={})=>({character:id0,unlocked:true,apps:appList,unread:[],...props});
const stamp="2024-12-31T17:00:00Z";
const alertMaps=(stamp1=stamp)=>({messages:{updatedAt:stamp,payload:{threads:[{unread:true,timeLabel:stamp1,preview:"簡訊"}]}},telegram:{updatedAt:"2024-12-31T16:00:00Z",payload:{threads:[{unreadCount:1,messages:[{text:"舊私信",direction:"incoming",createdAt:stamp1}]}]}}});
import * as ordering from "../../lib/time-order";
const homeLib=(items:any={})=>unit(home,{"@/lib/bilingual-text":lang,"@/lib/time-order":ordering,"@/lib/character-time":zone,"@/lib/checkphone-storage":{readPhoneSnapshotCache:(_:string,k:string)=>items[k]}});
function desktop(o:any={}){
 const c=o.c??{...id0,id:"c"+Math.random()},chars=[c,{...id0,id:"second"}];let current=o.empty?null:m(c.id);const store={...st,hydrateCheckPhoneStorage:async()=>{},loadPhoneManifest:async()=>current,readPhoneManifestCache:(id:string)=>id===c.id?current:null,clearPhoneManifest:async()=>{current=null},savePhoneManifest:async(x:any)=>{current=x},...o.storage};
 const host=mount(app,"CheckPhoneApp",{"@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/character-view":{visibleCharacters:(_:any,x:any)=>x},"@/components/ui/use-character-view":{useVisibleCharacters:(_:any,x:any)=>x},
 "@/lib/checkphone-config":cfg,"@/lib/checkphone-storage":store,"@/lib/checkphone-settings":setting,"@/lib/checkphone-engine":o.api??{},"@/lib/checkphone-refresh-tracker":track,
 "@/lib/bilingual-prompt-defaults":bilingual,"@/components/checkphone/checkphone-home":homeLib()},
 {document:new EventTarget(),window:{setTimeout:()=>1,clearTimeout(){}}});
 ended.push(host.close);
 const view=()=>host.render({onClose(){}}),a=(t:string)=>aria(view(),t),all=(t:string)=>view().filter(n=>n.props.className===t).map(n=>n.props);
 const find=(key:string)=>view().find(n=>key in n.props)?.props;
 const click=(t:string)=>{const e=a(t)??btn(view(),t);if(!e||e.disabled)throw Error("不能按 "+t);return e.onClick()};
 const open=(id=c.id)=>{find("onEnter").onEnter(id,null);view()};
 const batch=(n=1)=>{click("批次生成應用");for(let i=0;i<n;i++)all("cp-batch-choice")[i].onClick();return find("onConfirm")};
 view();return {c,view,a,all,find,click,open,batch,close:host.close};
}
test("CF38 不在桌面的 Telegram 還是顯示鎖屏預覽",()=>{
 const {telegram}=alertMaps();assert.equal(homeLib({telegram}).readLockNotice(phone({apps:["chat"]})),null);
});
test("CF39 跨年鎖屏訊息日期和角色時鐘不同",()=>{
 const h=homeLib(alertMaps());assert.equal(h.zonedNow(id0,new Date(stamp)).date,"2024-12-31");assert.equal(h.readLockNotice(phone()).time,"12/31");
});
test("CF40 無效時間讓鎖屏整頁出錯",()=>assert.doesNotThrow(()=>homeLib(alertMaps("2024-99-00T11:00:00Z")).readLockNotice(phone())));
test("CF41 鎖屏依字串比較不同時區新舊",()=>{
 const rows=alertMaps();rows.telegram.updatedAt="2025-01-01T00:00:00+08:00";
 assert.equal(homeLib(rows).readLockNotice(phone()).app,"訊息");
});
test("CF42 非語音簡訊顯示聊天圖示",()=>{
 const host=mount(home,"DeviceScreen",{"@/lib/bilingual-text":lang,"@/lib/time-order":ordering,"@/lib/character-time":zone,"@/lib/checkphone-storage":{readPhoneSnapshotCache:(_:string,k:string)=>(alertMaps() as any)[k]}});
 assert.equal(host.render({device:phone(),now:null}).find(n=>n.props.appId).props.appId,"messages");
});
function swipe(dx:number,cancel=false){
 const host=mount(home,"CheckPhoneHome",{},{window:{setTimeout:()=>1,clearTimeout(){}}});
 let i=0;const stage=cls(host.render({devices:[phone(),phone({character:{id:"other"}})],index:0,onIndex:(n:number)=>i=n}),"cph-stage");
 stage.onTouchStart({touches:[{clientX:100,clientY:10}]});stage.onTouchMove({touches:[{clientX:100-dx,clientY:10}]});
 if(cancel)stage.onTouchCancel();else stage.onTouchEnd();host.close();return i;
}
test("CF43 取消滑動還是換角色",()=>assert.equal(swipe(60,true),0));
test("CF44 直向滑動帶少許偏移也翻頁",async()=>{
 const r=desktop();r.open();await tick();r.all("cp-page-slider")[0].onTouchStart({touches:[{clientX:150,clientY:20}]});r.all("cp-page-slider")[0].onTouchEnd({changedTouches:[{clientX:105,clientY:590}]});assert.equal(r.a("第 1 頁")["aria-current"],"page");
});
test("CF45 桌面讀取中就可按開始查看",async()=>{
 const d=wait();let calls=0;const r=desktop({storage:{loadPhoneManifest:()=>d.pending},api:{generateCheckPhoneManifest:async()=>{calls++;return {error:"失敗"}}}});r.open();
 const trigger=btn(r.view(),"開始查看");if(trigger&&!trigger.disabled)await trigger.onClick();d.finish(m(r.c.id));await tick();assert.equal(calls,0);
});
test("CF46 重開期間舊頁完成解鎖，手機顯示仍未解鎖",async()=>{
 const w=wait(),c={...id0,id:"slow-unlock"};let saved:any=null;
 const opt={c,storage:{readPhoneManifestCache:()=>saved,loadPhoneManifest:async()=>saved,savePhoneManifest:async(x:any)=>{saved=x}},api:{generateCheckPhoneManifest:()=>w.pending}};
 const r=desktop(opt);r.open();await tick();const t=r.click("開始查看");r.close();const fresh=desktop(opt);await tick();w.finish({manifest:m(c.id)});await t;
 assert.equal(fresh.find("devices").devices[0].unlocked,true);
});
test("CF47 重開時背景生成成功但看不到紅點",async()=>{
 const w=wait(),c={...id0,id:"slow-batch"};st.saveCheckPhoneUnreadAppIds(c.id,[]);
 const opt={c,api:{generateCheckPhoneAppBatch:()=>w.pending}};
 const r=desktop(opt);r.open();await tick();const t=r.batch().onConfirm();await tick();r.close();const fresh=desktop(opt);await tick();w.finish({items:[{appId:"notes",payload:{notes:[]}}]});await t;
 assert.deepEqual(st.loadCheckPhoneUnreadAppIds(c.id),["notes"]);assert.deepEqual(fresh.find("devices").devices[0].unread,["notes"]);
});
test("CF48 離開後批次部分成功，失敗原因沒留下",async()=>{
 const d=wait();const r=desktop({api:{generateCheckPhoneAppBatch:()=>d.pending}});r.open();await tick();const task=r.batch(2).onConfirm();r.close();d.finish({items:[{appId:"notes",payload:{notes:[]}},{appId:"messages",error:"失敗"}]});await task;
 assert.ok(track.takeCheckPhoneFailure(r.c.id+":batch")||track.takeCheckPhoneFailure(r.c.id+":messages"));
});
test("CF49 批次生成時按取消沒有作用",async()=>{
 const w=wait(),r=desktop({api:{generateCheckPhoneAppBatch:()=>w.pending}});r.open();await tick();const a=r.batch().onConfirm();r.find("onConfirm").onCancel();const dialog=r.find("onConfirm");w.finish({items:[],error:"離線"});await a;assert.equal(dialog,undefined);
});
test("CF50 修改雙語提示詞為空白，按儲存再進的內容不一致",async()=>{
 setting.saveCheckPhoneSettings({bilingualTranslationEnabled:true,collapseBilingualTranslation:true,bilingualTranslationPrompt:"之前的規則"});
 const r=desktop();r.open();await tick();const edit=()=>{r.click("查手機設定");r.click("編輯雙語提示詞");return r.view().find(x=>x.type==="textarea").props};
 edit().onChange({target:{value:"   \n "}});r.click("儲存");assert.equal(edit().value,setting.loadCheckPhoneSettings().bilingualTranslationPrompt);
});
test("CF51 切頁後設定選單仍開",async()=>{
 const r=desktop();r.open();await tick();r.click("查手機設定");r.click("返回");r.open("second");await tick();assert.equal(r.a("查手機設定")["aria-expanded"],false);
});
test("CF52 記錄內角色名含特殊字元被替換",()=>{
 const fmt=localFn(app,"formatHistoryContent",{checkPhoneUiLabel:cfg.checkPhoneUiLabel});assert.equal(fmt("{{char}}","$&"),"$&");
});
test("CF53 同一應用重複出現在桌面",()=>assert.deepEqual(localFn(app,"sanitizeCheckPhoneAppIds",{isCheckPhoneAppId:cfg.isCheckPhoneAppId})(["notes","notes"]),["notes"]));
test("CF54 全中文欄位包含直線就隱藏後半",()=>{
 const h=mount(biling,"CheckPhoneBilingualText",{"@/lib/checkphone-settings":setting,"@/lib/bilingual-text":lang});ended.push(h.close);
 const text="清單|週五出發",v=h.render({text});assert.equal(v[0].props.children,text);
});
test("CF55 複製錯誤詳情失敗沒有提示",async()=>{
 const h=mount(errorPage,"CheckPhoneDebugErrorCard",{"@/lib/generate-error":errors,"@/lib/provider-error-text":provider,"react-dom":{createPortal:(x:any)=>x}},{document:{body:{}},navigator:{clipboard:{writeText:async()=>{throw Error("被拒")}}}});ended.push(h.close);
 const view=()=>h.render({error:"無法解析",debugRawOutput:"範例"});view();btn(view(),"檢視原因").onClick();await btn(view(),"複製").onClick();assert.ok(view().some(n=>typeof n.props.children==="string"&&/複製失敗/.test(n.props.children)));
});
test("對照 翻頁門檻、日曆與時區、批次 0/1/4/5 和單次呼叫",async()=>{
 assert.equal(swipe(48),0);assert.equal(swipe(49),1);const leap=localFn(app,"buildCalendar")({date:"2024-02-29",time:"23:59"});assert.equal(leap.weekday,"四");assert.equal(leap.cells.at(-1),29);assert.equal(leap.cells[4],1);
 let n=0;const r=desktop({api:{generateCheckPhoneAppBatch:async(_:string,ids:string[])=>{n++;return {items:ids.map(appId=>({appId,payload:{notes:[]}}))}}}});
 r.open();await tick();await r.batch(0).onConfirm();assert.equal(n,0);r.find("onConfirm").onCancel();const modal=r.batch(5);assert.match(modal.confirmLabel,/4\/4/);await modal.onConfirm();assert.equal(n,1);
});
test("對照 停用翻譯時的預設、折疊事件、Enter 與空白鍵",()=>{
 const conf={bilingualTranslationEnabled:false,collapseBilingualTranslation:true,bilingualTranslationPrompt:""};setting.saveCheckPhoneSettings(conf);
 const h=mount(biling,"CheckPhoneBilingualText",{"@/lib/checkphone-settings":setting,"@/lib/bilingual-text":lang});ended.push(h.close);const get=()=>cls(h.render({text:"Test|測試"}),"cp-bilingual-toggle");
 assert.equal(get()["aria-expanded"],false);for(const key of ["Enter"," "])get().onKeyDown({key,preventDefault(){},stopPropagation(){}});
 assert.equal(get()["aria-expanded"],false);setting.saveCheckPhoneSettings({...conf,collapseBilingualTranslation:false});get();assert.equal(get()["aria-expanded"],true);
});
