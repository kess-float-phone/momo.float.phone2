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
import * as types from "../../lib/real-world/types";
import * as tone from "../../lib/real-world/tone-samples";
import * as profile from "../../lib/real-world/self-profile";
import * as loc from "../../lib/real-world/location";
import * as migration from "../../lib/real-world/migration";
const file="components/real-world/self-profile-cards.tsx";
test("RL90 刪語氣前另一頁新增",()=>{
 tone.addToneSample("c","準備刪");const frame=mount(file,"ToneSamplesCard",{"@/lib/real-world/tone-samples":tone});
 const show=()=>frame.render({characterId:"c"});aria(show(),"刪除").onClick();const dialog=show().find(n=>n.props.onConfirm).props;assert.match(dialog.message,/準備刪/);
 tone.addToneSample("c","另一頁");dialog.onConfirm();assert.deepEqual(tone.getToneSamples("c"),["另一頁"])
});
const pane=(reply:any,extra:any={})=>mount(file,"SelfProfileCard",{
 "@/lib/real-world/self-profile":profile,"@/lib/character-storage":{loadCharacters:()=>[{id:"a",name:"小禾",persona:"同事",personality:"慢熱"}]},
 "@/lib/real-world/prompt":{resolveAiSelfModelName:()=>"測試",buildAiSelfIdentityLines:()=>["本體"]},
 "@/lib/settings-storage":{loadBindingConfig:()=>({}),resolveBinding:()=>({apiConfigId:"c"}),loadApiConfigs:()=>[{id:"c"}]},
 "@/lib/tone-rule":{toneAfter:(s:string)=>s},"@/lib/api-helpers":{simpleLLMCall:async()=>reply},...extra
});
for(const [id,reply] of [["RL91",{content:"文字",error:"中斷"}],["RL92",{content:"字".repeat(1201)}],["RL93",{content:"\u200b"}]] as const)test(id+" 自我檔案不完整",async()=>{
 profile.saveAiSelfProfile("a","舊稿");const frame=pane(reply);btn(frame.render({characterId:"a"}),"請他寫／更新").onClick();await tick();assert.equal(profile.getAiSelfProfile("a")?.text,"舊稿");
});
test("RL94 寫入失敗仍顯示已更新",async()=>{
 const mod=unit("lib/real-world/self-profile.ts",{"@/lib/kv-db":{kvGet,kvSet:()=>{throw Error("無空間")}}});
 const frame=pane({content:"測試回覆"},{"@/lib/real-world/self-profile":mod});const render=()=>frame.render({characterId:"a"});
 btn(render(),"請他寫／更新").onClick();await tick();assert.ok(!render().some(n=>n.props.children==="已更新"))
});
test("RL95 刪現有圈後等定位回來",async()=>{
 const gate=wait();let settings=types.normalizeRealWorldSettings({location:{enabled:true,zones:[{id:"a",name:"家",lat:10,lng:10}]}});
 const frame=mount("components/real-world/where-pages.tsx","ZonesPage",{"@/lib/real-world/types":types,"@/lib/real-world/location":{...loc,captureZoneCenter:()=>gate.pending,refreshUserLocation:async()=>null,fillZoneCities:async()=>{}}});
 const show=()=>frame.render({settings,flush(){},update:(fn:any)=>settings=fn(settings)});
 btn(show(),"把現在的位置設為隱藏地點").onClick();btn(show(),"刪除").onClick();show().find(n=>n.props.onConfirm).props.onConfirm();
 assert.equal(settings.location.zones.length,0);gate.finish({lat:21,lng:10});await tick();assert.ok(!settings.location.zones.some(z=>z.id==="a"))
});
test("RL96 兩個已開啟頁面延遲存檔",()=>{
 types.saveRealWorldSettings(types.normalizeRealWorldSettings({location:{enabled:true,visibleTo:null}}));
 const open=()=>mount("components/real-world/real-world-app.tsx","RealWorldApp",{
 "@/lib/real-world/types":types,"@/lib/real-world/migration":migration,"@/lib/chat-storage":{loadChatAppSettings:()=>({})},
 "@/lib/real-world/weather":{refreshRealWorldWeather:async()=>({})},"./weather-page":{myWeather:()=>({})},"./where-pages":{useHereText:()=>""}
 });
 const a=open(),b=open(),render=(f:any)=>f.render({onClose(){}});
 for(const f of [a,b])render(f).find(n=>n.props.label==="我們在哪裡").props.onClick();
 const edit=(f:any,fn:any)=>{const props=render(f).find(n=>n.props.update).props;props.update(fn);props.flush()};
 edit(a,(s:any)=>({...s,location:{...s.location,visibleTo:[]}}));assert.deepEqual(types.loadRealWorldSettings().location.visibleTo,[]);
 edit(b,(s:any)=>({...s,user:{...s.user,city:"臺北市"}}));assert.deepEqual(types.loadRealWorldSettings().location.visibleTo,[])
});
test("對照 截斷、空白不覆蓋",async()=>{
 for(const reply of [{content:"半句",wasTruncated:true},{content:"    "},{error:"斷線"}]){
 profile.saveAiSelfProfile("a","舊稿");const frame=pane(reply);btn(frame.render({characterId:"a"}),"請他寫／更新").onClick();await tick();assert.equal(profile.getAiSelfProfile("a")?.text,"舊稿")
 }
});
