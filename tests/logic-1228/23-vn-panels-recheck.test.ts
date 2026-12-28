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
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>{if(props.ref && typeof props.ref==="object" && !props.ref.current)props.ref.current=env.attach?.(props)??null;return {type,props}};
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
import * as chapter from "../../lib/vn-chapter";
import * as db from "../../lib/vn-storage";
import * as gr from "../../lib/generation-runs";
import * as built from "../../lib/vn-builtin-scenes";
const change=(el:any,value:string)=>el.onChange({target:{value}});
const frame=(v:any[],name:string,i=0)=>v.filter(x=>x.props.className===name)[i]?.props;
const click={stopPropagation(){}};
test.before(async()=>await db.hydrateVnStorage());
function pages(n=0,empty=false){
 const id="qa"+Math.random(),sid=db.createOrGetVnSession(id).id;
 const picked:number[]=[],calls:any[]=[],mock={sum:async()=>"好"};
 for(let i=0;i<n;i++){db.startNewChapter(sid,"先前");if(!empty&&i===0)db.pushVnMessage({sessionId:sid,chapterIndex:i,role:"user",rawContent:"原句"});db.archiveChapter(sid,i)}
 const ui=mount("components/vn/vn-chapters.tsx","VnChapters",{
 "@/lib/character-storage":{loadCharacters:()=>[{id,name:"甲"}]},"@/lib/vn-chapter":chapter,"@/lib/vn-storage":db,"@/lib/generation-runs":gr,
 "@/lib/use-generation-running":{useGenerationRunning:gr.isGenerationRunning,useGenerationFailure(){}},
 "@/lib/vn-engine":{summarizeVnChapter:(_:string,m:any[])=>{calls.push(m);return mock.sum()}},
 "@/lib/usage-log":{explainRequestFailure:(e:any)=>e.message}});
 const view=()=>ui.render({characterId:id,onSelect:(n:number)=>picked.push(n)});
 return {sid,ui,view,picked,calls,mock,chapters:()=>db.createOrGetVnSession(id).chapters};
}
test("對照 歸檔空章不會真的呼叫；已送後同一個按鈕再點不重發",async()=>{
 const a=pages(1,true);await aria(a.view(),"生成全域記憶").onClick();assert.equal(a.calls.length,0);assert.ok(a.view().some(x=>x.props.role==="alert"));
 const r=pages(1);const c=aria(r.view(),"生成全域記憶");await Promise.all([c.onClick(),c.onClick()]);assert.equal(r.calls.length,1);assert.ok(!aria(r.view(),"生成全域記憶"));
});
for(const [id,n,want] of [["VN145",100,"第一百章"],["VN146",110,"第一百一十章"]] as const)test(id+" 章名 "+n,()=>{const r=pages(n-1,true);cls(r.view(),"vnc-new").onClick();assert.equal(r.chapters().at(-1)?.title,want)});
test("VN147 同一新章連按",()=>{const r=pages();const c=cls(r.view(),"vnc-new");c.onClick();c.onClick();assert.equal(r.chapters().length,1)});
for(const [id,kind] of [["VN148","刪除"],["VN149","修改"],["VN150","新增"]])test(id+" 總結期間"+kind+"原章",async()=>{const r=pages(1);const d=wait();r.mock.sum=()=>d.pending;const p=aria(r.view(),"生成全域記憶").onClick();await tick();const msg=r.calls[0][0];r.ui.close();if(kind==="刪除")db.deleteVnMessage(msg.id);else if(kind==="修改")db.editVnMessage(msg.id,"新句");else db.pushVnMessage({sessionId:r.sid,chapterIndex:0,role:"assistant",rawContent:"後到"});d.finish("原句");await p;assert.ok(!r.chapters()[0].summaryContent)});
function pick(){
 const all=[{id:"a",name:"甲",personality:"字".repeat(19)+"😃"},{id:"b",name:"甲"}],picked:string[]=[];
 const state={people:all,summary:"自訂總結",bilingual:"自訂翻譯",books:[] as any[]};
 const ui=mount("components/vn/vn-select.tsx","VnSelect",{
 "@/lib/character-storage":{loadCharacters:()=>state.people},"@/lib/character-view":{visibleCharacters:(_:string,c:any)=>c},
 "@/lib/desktop-config":{APP_PLAIN_DESCRIPTIONS:{vnmode:"漫卷"}},"@/lib/vn-engine":{DEFAULT_VN_SUMMARY_PROMPT:"預設總結"},
 "@/lib/bilingual-prompt-defaults":{DEFAULT_VN_BILINGUAL_PROMPT:"預設翻譯"},
 "@/lib/app-styles":{savedAppStyle:()=>({id:"a"})},
 "@/lib/memory-storage":{loadMemoryConfig:()=>({vnSummaryPrompt:state.summary}),saveMemoryConfig:(v:any)=>state.summary=v.vnSummaryPrompt},
 "@/lib/vn-chapter":chapter,"@/lib/vn-storage":{...db,loadVnSessions:()=>state.books,loadVnConfig:(k:string)=>k==="bilingualTranslationPrompt"?state.bilingual:"1",saveVnConfig:(k:string,v:string)=>{if(k==="bilingualTranslationPrompt")state.bilingual=v}}});
 const v=()=>ui.render({onSelect:(id:string)=>picked.push(id),onOpenAssets(){}});
 const open=()=>aria(v(),"設定").onClick(),toggle=(i:number)=>frame(v(),"vns-prompt-toggle",i).onClick();
 return {state,v,picked,open,toggle};
}
test("對照 同名人物依編號，換提示後有按儲存",()=>{const r=pick();frame(r.v(),"vns-frame",1).onClick();btn(r.v(),"開始").onClick();assert.deepEqual(r.picked,["b"]);r.open();r.toggle(0);change(aria(r.v(),"歸檔總結提示詞"),"  我的提示  ");btn(r.v(),"儲存").onClick();assert.equal(r.state.summary,"我的提示")});
test("VN151 個性摘要切半個表情",()=>{assert.ok(cls(pick().v(),"vns-strip-sub").children.isWellFormed())});
test("VN152 人物被移除仍可進入",()=>{const r=pick();cls(r.v(),"vns-frame").onClick();r.state.people=[];btn(r.v(),"開始")?.onClick();assert.deepEqual(r.picked,[])});
test("VN153 章節提示不更新",()=>{const r=pick();r.v();r.state.books=[{characterId:"a",chapters:[{index:0,title:"新章"}]}];cls(r.v(),"vns-frame").onClick();assert.ok(JSON.stringify(cls(r.v(),"vns-chapter")).includes("新章"))});
test("VN154 提示詞均未展開仍還原總結",()=>{const r=pick();r.open();btn(r.v(),"恢復預設提示詞").onClick();btn(r.v(),"儲存").onClick();assert.equal(r.state.summary,"自訂總結")});
test("VN155 雙語跟總結關視窗後儲存不一致",()=>{const r=pick();r.open();r.toggle(0);change(aria(r.v(),"歸檔總結提示詞"),"新總結");r.toggle(1);change(aria(r.v(),"雙語提示詞"),"新翻譯");cls(r.v(),"vns-settings-overlay").onClick();assert.equal(r.state.summary==="新總結",r.state.bilingual==="新翻譯")});
test("VN156 切入資源庫後總結新稿不見",()=>{const r=pick();r.open();r.toggle(0);change(aria(r.v(),"歸檔總結提示詞"),"保存我");cls(r.v(),"vns-asset-entry-btn").onClick();r.open();r.toggle(0);assert.equal(aria(r.v(),"歸檔總結提示詞").value,"保存我")});
test("VN157 未編輯總結卻蓋掉另頁新設定",()=>{const r=pick();r.open();r.state.summary="剛改過";r.toggle(1);change(aria(r.v(),"雙語提示詞"),"翻譯");btn(r.v(),"儲存").onClick();assert.equal(r.state.summary,"剛改過")});
function studio(){
 const store=new Map<string,string>(),notices:string[]=[],images=new Set<string>(),reads:string[]=[];
 const mock={save:async()=>"pic"+Math.random(),clean:async()=>({removedPixels:3,blob:new Blob()}),missing:false};
 const theme={saveThemeAssetFromBlob:async(_:any,kind:string,id:string)=>{const k=id??await mock.save();images.add(k);return k},deleteThemeAsset:async(id:string)=>images.delete(id),getThemeAssetDataUrl:async(id:string)=>{reads.push(id);return mock.missing?null:id},getThemeAssetMap:async(ids:string[])=>Object.fromEntries(ids.map(x=>[x,x]))};
 const s=unit("lib/vn-asset-storage.ts",{"./theme-storage":theme,"./vn-builtin-scenes":built,"./kv-db":{kvGet:(k:string)=>store.get(k),kvSet:(k:string,v:string)=>store.set(k,v),registerKvMigration(){}}},{window:{}});
 const people=[{id:"a",name:"甲"},{id:"b",name:"乙"}];
 const ui=mount("components/vn/vn-asset-page.tsx","VnAssetPage",{
 "react-dom":{createPortal:(a:any)=>a},"@/lib/vn-asset-storage":s,"@/lib/vn-builtin-scenes":built,"@/lib/theme-storage":theme,
 "@/lib/character-storage":{loadCharacters:()=>people},"@/components/ui/use-character-view":{useVisibleCharacters:()=>people.slice(0,1)},
 "@/lib/image-background-removal":{removeConnectedEdgeBackgroundFromDataUrl:()=>mock.clean()}},{document:{body:{},querySelector:()=>null},setTimeout(){}});
 const v=()=>ui.render({onNotice:(n:string)=>notices.push(n)});
 const choose=(id:string)=>change(aria(v(),"角色"),id);
 const sprite=()=>frame(v(),"vna-tab",1).onClick();
 const add=(name:string)=>v().find(n=>n.props.type==="file").props.onChange({target:{files:[{name:name+".png"}]}});
 const yes=()=>btn(v(),"確認").onClick(),dialog=()=>v().find(n=>n.props.onConfirm).props;
 const open=(i=0)=>frame(v(),"vna-card",i).onClick(),done=()=>btn(v(),"完成").onClick();
 const clean=()=>{aria(v(),"自動去底").onClick(click);dialog().onConfirm()};
 return {s,notices,mock,images,reads,v,choose,sprite,add,yes,dialog,open,done,clean};
}
test("對照 無角色的立繪和空名禁止，重複場景同名擋，別名可查，重置真的歸零",async()=>{const r=studio();r.sprite();r.add("笑");assert.deepEqual(r.notices,["請先選擇角色"]);frame(r.v(),"vna-tab").onClick();r.add("   ");assert.equal(btn(r.v(),"確認").disabled,true);change(cls(r.v(),"vna-naming-input"),"房子");await r.yes();r.add("房子");assert.equal(btn(r.v(),"確認").disabled,true);btn(r.v(),"取消").onClick();r.open();change(cls(r.v(),"ui-slider"),"130.5");assert.equal(r.s.getVnSceneLayout("房子","a").scale,130.5);btn(r.v(),"重置").onClick();r.dialog().onConfirm();assert.deepEqual(r.s.getVnSceneLayout("房子","a"),{});btn(r.v(),"改名").onClick();change(cls(r.v(),"vna-naming-input"),"家");await r.yes();assert.equal(r.s.findVnScene(r.s.loadVnScenes("a"),"房子").name,"家")});
test("VN158 上傳名稱切半個表情",()=>{const r=studio();r.add("晴".repeat(29)+"🌧");assert.ok(cls(r.v(),"vna-naming-input").value.isWellFormed())});
test("VN159 中文組字提前上傳",async()=>{const r=studio();r.add("ㄅ");cls(r.v(),"vna-naming-input").onKeyDown({key:"Enter",nativeEvent:{isComposing:true}});await tick();assert.equal(r.s.loadVnScenes().length,0)});
test("VN160 圖片存檔中再按確認，場景重複",async()=>{const r=studio();r.add("山");const a=r.yes(),b=r.yes();await Promise.all([a,b]);assert.equal(r.s.loadVnScenes().length,1)});
test("VN161 立繪連續同名可存，仍取先前的圖",async()=>{const r=studio();r.sprite();r.choose("a");r.add("笑");await r.yes();r.add("笑");if(!btn(r.v(),"確認").disabled)await r.yes();const list=r.s.loadVnSprites("a");assert.equal((await r.s.resolveVnAssetMap(["笑"],"sprite","a"))["笑"],list.at(-1).assetId)});
test("VN162 圖片存檔失敗無提示",async()=>{const r=studio();r.add("山");r.mock.save=async()=>{throw Error("容量不足")};await r.yes().catch(()=>{});assert.equal(cls(r.v(),"vna-naming-input").value,"山");assert.ok(r.notices.length||r.v().some(n=>n.props.role==="alert"))});
test("VN163 遲到的上傳清空新對話",async()=>{const r=studio();const d=wait();r.mock.save=()=>d.pending;r.add("山");const p=r.yes();btn(r.v(),"取消").onClick();r.add("海");d.finish("山圖");await p;assert.equal(cls(r.v(),"vna-naming-input")?.value,"海")});
test("VN164 隱藏角色素材出現在清單",async()=>{const r=studio();await r.s.addVnScene("b","乙的臥室",new Blob());r.v();assert.ok(!r.v().some(n=>n.props.children==="乙的臥室"))});
test("VN165 只看甲消失共用景",async()=>{const r=studio();await r.s.addVnScene("","海",new Blob());r.choose("a");assert.equal(cls(r.v(),"vna-count").children,r.s.loadVnScenes("a").length)});
test("VN166 只看甲仍讀乙的圖",async()=>{const r=studio();await r.s.addVnScene("b","秘密",new Blob());r.choose("a");r.v();await tick();assert.equal(r.reads.length,0)});
test("VN167 去底中刪掉素材又存回圖檔",async()=>{const r=studio();await r.s.addVnSprite("a","笑",new Blob());r.sprite();r.v();await tick();r.open();const d=wait();r.mock.clean=()=>d.pending;r.clean();r.done();aria(r.v(),"刪除立繪").onClick(click);r.dialog().onConfirm();await tick();assert.equal(r.images.size,0);d.finish({removedPixels:3,blob:new Blob()});await tick();assert.equal(r.s.loadVnSprites().length,0);assert.equal(r.images.size,0)});
test("VN168 兩張圖先後去底第二張確認後無反應",async()=>{const r=studio();await r.s.addVnSprite("a","笑",new Blob());await r.s.addVnSprite("a","哭",new Blob());r.sprite();r.v();await tick();const d=wait();let calls=0;r.mock.clean=()=>{calls++;return d.pending};r.open();r.clean();r.done();r.open(1);if(!aria(r.v(),"自動去底").disabled)r.clean();const accepted=calls===2||r.notices.length>0||aria(r.v(),"自動去底").disabled;d.finish({removedPixels:3,blob:new Blob()});await tick();assert.ok(accepted)});
test("VN169 缺圖持續載入",async()=>{const r=studio();r.mock.missing=true;await r.s.addVnScene("a","舊",new Blob());r.v();r.v();await tick();r.open();await tick();assert.ok(!r.v().some(n=>n.props.children==="載入中…"))});
