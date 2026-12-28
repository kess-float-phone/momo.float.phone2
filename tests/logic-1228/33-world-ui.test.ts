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
import * as THREE from "three";
import * as store from "../../components/world-builder/scene-store";
const path="components/world-builder/";
const obj=store.createSceneObject;
function builder(){
 let people:any[]=[{id:"a",name:"😀甲",briefPersona:"甲專屬"}],closes=0;
 const props={};const c=mount(path+"WorldBuilder.tsx","WorldBuilder",{
  "next/dynamic":{default:()=>()=>null},"three":THREE,"./scene-store":store,
  "./SettingsModal":{useSceneSettings:()=>({settings:{theme:""}}),isLightTheme:()=>false},
  "./model-db":{getAllModels:async()=>[]},"@/lib/kv-db":{hydrateKvDb:async()=>{}},
  "@/lib/desktop-config":{APP_PLAIN_DESCRIPTIONS:{}},"@/lib/character-storage":{loadCharacters:()=>people},
  "@/components/ui/use-character-view":{useVisibleCharacters:()=>[]}
 },{window:{addEventListener(){},removeEventListener(){},close(){closes++},setTimeout(){}}});
 const r=()=>c.render(props),v=()=>r().find(n=>n.props.onSceneMounted).props;
 const panel=()=>r().find(n=>n.props.onArray).props;
 const palette=()=>r().find(n=>n.props.userModels).props;
 const load=(o:any[])=>r().find(n=>n.props.mode==="load").props.onLoad(o);
 const press=(k:string)=>btn(r(),k).onClick();
 const place=()=>{palette().onPlace("light://spot","燈");v().onPlace([0,0,0])};r();
 return {r,v,load,panel,place,press,palette,remove:()=>{people=[]},left:()=>closes};
}
test("對照 空歷史、1、50、51、撤回 50 步後再放清空重做",()=>{
 const b=builder();assert.ok(btn(b.r(),"撤銷").disabled);for(let i=1;i<=51;i++){b.place();assert.equal(b.v().objects.length,i)}
 for(let i=0;i<50;i++)b.press("撤銷");assert.ok(btn(b.r(),"撤銷").disabled);assert.equal(b.v().objects.length,1);b.place();assert.ok(btn(b.r(),"重做").disabled);
});
test("WD41 陣列複製光源屬性",()=>{
 const b=builder();b.place();const {id,light}=b.panel().selected;b.panel().onUpdate(id,{light:{...light,intensity:0,color:"#ff0000"}});
 b.panel().onArray(id,0,20,-0.5);assert.equal(b.v().objects.length,20);assert.deepEqual(b.v().objects[1].light,b.v().objects[0].light);
});
test("WD42 載入後仍在放上一個模型",()=>{
 const b=builder();b.palette().onPlace("light://spot","燈");b.load([]);assert.equal(b.v().placingModel,null);
});
test("WD43 先前刪除的角色名牌仍顯示人設",async()=>{
 const b=builder();await tick();b.remove();b.load([obj("blob:甲","甲",undefined,"a")]);b.v().onCharacterTap("a");assert.doesNotMatch(cls(b.r(),"wb-avatar-card-brief").children,/甲專屬/);
});
test("WD44 隱藏的角色仍可從名牌讀到人設",async()=>{
 const b=builder();await tick();b.load([obj("blob:甲","甲",undefined,"a")]);b.v().onCharacterTap("a");assert.doesNotMatch(cls(b.r(),"wb-avatar-card-brief").children,/甲專屬/);
});
test("WD45 角色名以表情開頭",async()=>{
 const b=builder();await tick();b.v().onCharacterTap("a");assert.equal(cls(b.r(),"wb-avatar-card-photo").children.props.children,"😀");
});
test("WD46 儲存後離開，先關彈窗繼續編輯",()=>{
 const b=builder();b.place();b.press("返回");b.press("儲存後離開");
 const s=b.r().find(n=>n.props.mode==="save").props;s.onClose();b.place();s.onSaved();assert.equal(b.left(),0);
});
test("WD47 同一次渲染收到兩個放置事件",()=>{
 const b=builder();b.palette().onPlace("light://spot","燈");const v=b.v();v.onPlace([1,0,0]);v.onPlace([1,0,0]);assert.equal(b.v().objects.length,1);
});
function scene(mode="load",db:any={}){
 const loaded:any[]=[],writes:any[]=[];let closed=0;
 const item={id:"A",name:"屋",objects:[],updatedAt:Date.parse("2024-02-29T16:00:00Z")};
 const c=mount(path+"SceneSaveLoadModal.tsx","SceneSaveLoadModal",{"./scene-db":{getAllScenes:async()=>[item],loadScene:async()=>null,saveScene:async(n:string)=>{writes.push(n)},...db}});
 const render=(open=true)=>c.render({open,mode,currentObjects:[],onLoad:(o:any)=>loaded.push(o),onClose(){closed++}});
 render();return {render,loaded,writes,closed:()=>closed,set:(value:string)=>cls(render(),"wb-modal-input").onChange({target:{value}})};
}
test("WD48 讀取前另一頁刪檔",async()=>{
 const c=scene();await tick();await btn(c.render(),"載入").onClick();assert.equal(c.loaded.length,0);assert.equal(c.closed(),0);
});
test("WD49 斷線讀庫當空清單",async()=>{
 const c=scene("load",{getAllScenes:async()=>{throw Error("storage")}});await tick();assert.equal(c.render().some(n=>n.props.children==="暫無存檔"),false);
});
test("WD50 A 舊載入返回後蓋掉 B",async()=>{
 const w=wait();let first=true;const c=scene("load",{getAllScenes:async()=>["A","B"].map(id=>({id,name:id,objects:[],updatedAt:0})),loadScene:async(id:string)=>first?(first=false,w.pending):{objects:[id]}});
 await tick();const actions=c.render().filter(n=>n.props.children==="載入");const a=actions[0].props.onClick();await actions[1].props.onClick();w.finish({objects:["A"]});await a;
 assert.deepEqual(c.loaded.at(-1),["B"]);
});
test("WD51 關閉重開較慢的舊清單",async()=>{
 const w=wait();let first=true;const c=scene("load",{getAllScenes:()=>first?(first=false,w.pending):Promise.resolve([])});
 c.render(false);c.render();await tick();w.finish([{id:"old",name:"過期",updatedAt:0,objects:[]}]);await tick();assert.equal(cls(c.render(),"wb-scene-name")?.children,undefined);
});
test("WD52 連按存檔名 Enter",async()=>{
 const c=scene("save");c.set(" 屋 ");const input=cls(c.render(),"wb-modal-input");await Promise.all([input.onKeyDown({key:"Enter"}),input.onKeyDown({key:"Enter"})]);assert.equal(c.writes.length,1);
});
test("WD53 場景存失敗要提示",async()=>{
 const c=scene("save",{saveScene:async()=>{throw Error("quota")}});c.set("屋");await btn(c.render(),"儲存").onClick().catch(()=>{});assert.equal(cls(c.render(),"wb-modal-input").value,"屋");assert.ok(c.render().some(n=>/失敗|空間|重試/.test(String(n.props.children))));
});
test("對照 空白不存，前後修剪，換行表情和長名稱",async()=>{
 const c=scene("save");c.set("　 ");assert.ok(btn(c.render(),"儲存").disabled);const text="😀\n０".repeat(300);c.set(" "+text+" ");await btn(c.render(),"儲存").onClick();assert.deepEqual(c.writes,[text]);
});
function imported(file=new File(["..."],"屋.glb"),save?:Function){
 const writes:any[]=[];const c=mount(path+"ImportModal.tsx","ImportModal",{"./model-db":{saveModel:async(m:any)=>{writes.push(m);await save?.()}}});
 const r=()=>c.render({open:true,categories:["角色"],onModelAdded(){},onClose(){}});
 r().find(n=>n.props.type==="file").props.onChange({target:{files:[file]}});
 return {writes,r,press:(s="新增到庫")=>btn(r(),s).onClick()};
}
test("WD54 空模型也可入庫",async()=>{
 const c=imported(new File([],"空.glb"));await c.press();assert.equal(c.writes.length,0);
});
test("WD55 自定義分類沒填",async()=>{
 const c=imported();c.press("自定義");await c.press();assert.notEqual(c.writes[0]?.category,"自定義");
});
test("WD56 匯入名只填空白",async()=>{
 const c=imported();cls(c.r(),"wb-modal-input").onChange({target:{value:"  "}});await c.press();assert.notEqual(c.writes[0]?.name.trim(),"");
});
test("WD57 匯入連按兩次",async()=>{
 const c=imported();await Promise.all([c.press(),c.press()]);assert.equal(c.writes.length,1);
});
test("WD58 匯入失敗要提示",async()=>{
 const c=imported(undefined,()=>{throw Error("quota")});await c.press().catch(()=>{});assert.ok(c.r().some(n=>/失敗|空間|重試/.test(String(n.props.children))));
});
test("WD59 自訂分類全部",()=>{
 const c=mount(path+"ModelPalette.tsx","ModelPalette",{"./scene-store":store,"./thumbnail-generator":{getThumbnail:async()=>""}});
 const r=()=>c.render({userModels:[{name:"桌",category:"全部",id:"q"}]});const all=r().filter(n=>n.props.children==="全部");all.at(-1).props.onClick();assert.equal(r().filter(n=>n.props.className==="wb-model-item").length,1);
});
