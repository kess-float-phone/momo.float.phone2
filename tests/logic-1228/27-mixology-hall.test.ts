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
import * as db from "../../lib/mixology/storage";
import * as v from "../../lib/mixology/types";
const file="components/mixology/mixology-hall.tsx";
const id="me";
const comment=(id="first",parentId?:string)=>({id,authorId:"me",authorName:"夜",parentId,content:id});
const set=(nodes:any[],value:string)=>cls(nodes,"mix-input").onChange({target:{value}});
async function thread(mock:any={},props:any={}){
 const msgs:any[]=[],changes:number[]=[];let confirm:any;
 const list=[comment()];
 const ui=mount(file,"CommentThread",{"@/lib/mixology/hall-client":{fetchHallComments:async()=>list,postHallComment:async()=>comment("新"),deleteHallComment:async(id:string)=>[id],...mock}});
 const draw=(targetId="a")=>ui.render({type:"material",targetId,myId:id,requestConfirm:(c:any)=>confirm=c,onToast:(m:string)=>msgs.push(m),onCountChange:(n:number)=>changes.push(n),...props});
 draw();await tick();return {draw,msgs,changes,remove:()=>{btn(draw(),"刪除").onClick();confirm.run()}};
}
test("MT132 初次讀失敗不應偽裝成無留言",async()=>{
 const {draw}=await thread({fetchHallComments:async()=>{throw Error("斷線")}});
 assert.doesNotMatch(cls(draw(),"mix-comment-empty")?.children??"",/還沒有人評論/);
});
test("MT133 慢讀回蓋剛送出的評論",async()=>{
 const f=wait(),{draw,changes}=await thread({fetchHallComments:()=>f.pending});set(draw(),"新");btn(draw(),"傳送").onClick();await tick();assert.deepEqual(changes,[1]);f.finish([]);await tick();
 assert.equal(cls(draw(),"mix-comment-content")?.children,"新");
});
test("MT134 刪除回覆目標",async()=>{
 const {draw,remove}=await thread();btn(draw(),"回覆").onClick();remove();await tick();assert.equal(cls(draw(),"mix-comment-replying"),undefined);
});
test("MT135 更換目標後失敗仍顯示前一篇的評論",async()=>{
 const {draw}=await thread({fetchHallComments:async(_:string,k:string)=>{if(k==="a")return [comment()];throw Error("斷線")}});
 draw("b");await tick();assert.equal(cls(draw("b"),"mix-comment-content")?.children,undefined);
});
test("MT136 同元件換篇殘留回覆與草稿",async()=>{
 const {draw}=await thread();btn(draw(),"回覆").onClick();set(draw(),"給甲");draw("b");await tick();assert.equal(cls(draw("b"),"mix-input").value,"");
});
test("MT137 組字 Enter",async()=>{
 const {draw,changes}=await thread();set(draw(),"ㄚ");cls(draw(),"mix-input").onKeyDown({key:"Enter",nativeEvent:{isComposing:true}});await tick();assert.deepEqual(changes,[]);
});
test("MT138 慢送出蓋掉新點的回覆",async()=>{
 const x=wait(),{draw}=await thread({postHallComment:()=>x.pending});set(draw(),"首層");btn(draw(),"傳送").onClick();const next=btn(draw(),"回覆");assert.equal(next.disabled,false);next.onClick();x.finish(comment("首層"));await tick();assert.ok(cls(draw(),"mix-comment-replying"));
});
test("對照 評論失敗保留草稿",async()=>{
 const {draw,changes,msgs}=await thread({postHallComment:async()=>{throw Error("斷線")}});set(draw()," 原文🙂 ");btn(draw(),"傳送").onClick();await tick();assert.deepEqual([changes,msgs,cls(draw(),"mix-input").value],[[],["斷線"]," 原文🙂 "]);
});
const entry=(name:string)=>({id:name,kind:"character",name,authorId:"me",authorName:"夜",likeCount:3,commentCount:3,saveCount:2,viewCount:0,payload:{id:name,kind:"character",name,charName:name,openings:["早"]},parts:[{id:"甲",name:"甲",kind:"character",material:{id:"甲",kind:"character",name:"甲",charName:"甲",openings:["早"]}}],partNames:["甲"]});
const r=(n:any[],key:string)=>n.find(x=>x.props.name===key&&x.props.stats)?.props;
const check=(n:any[])=>n.find(x=>x.props.confirmText&&x.props.onConfirm)?.props;
const list=(key:string)=>({entries:[entry(key)]});
async function hall(mode="menu",mock:any={},who=Promise.resolve({account:{id}}),host:any={}){
 const msgs:any[]=[],saves:any[]=[],hosts:any[]=[];
 const ui=mount(file,"MixologyHall",{"@/lib/mixology/types":v,"@/lib/mixology/storage":db,"react-dom":{createPortal:(node:any,el:any)=>{hosts.push(el);return node}},"@/lib/account-client":{fetchCurrentAccount:()=>who},"@/lib/mixology/hall-client":{
 fetchHallMaterials:async()=>({entries:[entry("甲"),entry("乙")]}),fetchHallRecipes:async()=>({entries:[entry("甲"),entry("乙")]}),fetchHallMaterial:async(k:string)=>entry(k),fetchHallRecipe:async(k:string)=>entry(k),markHallSaved:async(...args:any[])=>{saves.push(args);return {saveCount:4}},...mock
 }},{document:{querySelector:()=>host}});
 const draw=(kind="character",scope="all",reloadToken=0)=>ui.render({mode,kind,scope,reloadToken,onToast:(m:string)=>msgs.push(m),onImported:()=>{}});
 const open=async(i=0)=>{const n=draw();(mode==="menu"?r(n,i?"乙":"甲"):n.filter(x=>x.props.className==="mix-recipe-card")[i].props).onClick();await tick()};
 draw();await tick();return {draw,open,msgs,saves,hosts};
}
test.beforeEach(()=>{for(const k of ["cabinet","recipes"])kvSet("mixology_"+k+"_v1","[]")});
for(const [mode,k1,k2,k3,k4] of [["menu","MT139","MT141","MT143","MT145"],["hall","MT140","MT142","MT144","MT146"]]){
 const single=mode==="menu",read=single?"fetchHallMaterial":"fetchHallRecipe",load=single?"fetchHallMaterials":"fetchHallRecipes";
 test(k1+" 舊詳情失敗關閉乙 "+mode,async()=>{
 const f=wait(),{draw,open}=await hall(mode,{[read]:(k:string)=>k==="甲"?f.pending:Promise.resolve(entry(k))});await open();aria(draw(),"關閉").onClick();await open(1);assert.equal(cls(draw(),"mix-sheet-title").children,"乙");f.finish(Promise.reject(Error("慢回斷線")));await tick();assert.equal(cls(draw(),"mix-sheet-title")?.children,"乙");
 });
 test(k2+" 慢讀詳情退回讚數 "+mode,async()=>{
 const f=wait(),{draw,open}=await hall(mode,{[read]:()=>f.pending,toggleHallLike:async()=>({liked:true,likeCount:4})});await open();aria(draw(),"按讚").onClick();await tick();assert.equal(aria(draw(),"按讚").children[1],4);f.finish(entry("甲"));await tick();assert.equal(aria(draw(),"按讚").children[1],4);
 });
 test(k3+" 清單 全部 → 我的 → 全部 "+mode,async()=>{
 const f=wait();let i=0;const {draw}=await hall(mode,{[load]:async()=>++i===1?f.pending:list(i===2?"自己":"新")});
 draw("character","mine");await tick();draw();await tick();assert.equal(i,3);f.finish(list("舊"));await tick();assert.ok(single?!!r(draw(),"新"):cls(draw(),"mix-recipe-name").children==="新");
 });
 test(k4+" 登入者讀取中先入櫃 "+mode,async()=>{
 const f=wait(),{draw,open,saves}=await hall(mode,{},f.pending);await open();cls(draw(),"mix-brew-btn").onClick();if(!single)check(draw()).onConfirm();await tick();f.finish({account:{id}});await tick();
 const saved=single?db.getMixMaterial("甲"):db.getMixRecipe("甲");assert.notEqual(saved?.imported,true);
 });
}
test("MT147 自有未上架的配方修改被拉回動作蓋掉",async()=>{
 db.saveMixRecipe({id:"r",name:"本地修改",createdAt:1,updatedAt:1,publishedId:"甲",publishedAt:1,slots:{character:[{materialId:"乙"}]}});assert.equal(v.mixCloudState(db.getMixRecipe("r")!),"dirty");
 const {open,draw}=await hall("hall");await open();cls(draw(),"mix-brew-btn").onClick();check(draw()).onConfirm();await tick();assert.equal(db.getMixRecipe("r")?.name,"本地修改");
});
test("MT148 未上架的小票預覽被自動用於公開封面",async()=>{
 db.saveMixMaterial({id:"t",name:"票",kind:"ticket",previewRaw:"尚未公開",publishedId:"票",publishedAt:1,contract:"約",renderHtml:"<b>示例</b>",createdAt:1,updatedAt:1});
 const sent:string[]=[];const {draw}=await hall("menu",{fetchHallMaterials:async()=>({entries:[{...entry("票"),kind:"ticket"}]}),backfillHallThumb:async(_:string,m:any)=>{sent.push(m.previewRaw);return ""}});
 draw("ticket","mine");await tick();assert.deepEqual(sent,[]);
});
test("MT149 詳情關閉後舊下架回覆關閉乙",async()=>{
 const f=wait(),{open,draw}=await hall("menu",{removeHallEntry:()=>f.pending});await open();aria(draw(),"下架").onClick();check(draw()).onConfirm();aria(draw(),"關閉").onClick();await open(1);f.finish();await tick();assert.equal(cls(draw(),"mix-sheet-title")?.children,"乙");
});
test("MT150 兩條並發評論用同一初始數量",async()=>{
 const {open,draw}=await hall();await open();const count=draw().find(x=>x.props.onCountChange).props.onCountChange;count(-1);count(-1);assert.match(r(draw(),"甲").stats,/評論 1$/);
});
test("對照 換頁後手動重整不受舊清單影響",async()=>{
 const f=wait();let i=0;const {draw}=await hall("menu",{fetchHallMaterials:async()=>++i===1?f.pending:list("新")});draw("character","all",1);await tick();f.finish(list("舊"));await tick();assert.ok(r(draw("character","all",1),"新"));
});
