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
import * as wt from "../../lib/widget-types";
import * as kv from "../../lib/kv-db";
import * as w from "../../lib/widget-storage";
import * as t from "../../lib/theme-types";
import * as m from "../../lib/theme-package";
import * as f from "../../lib/theme-font";
import * as css from "../../lib/css-scoper";
import * as store from "../../lib/css-asset-storage";
import * as top from "../../lib/top-color";
import * as da from "../../lib/desktop-appearance";
import * as glass from "../../lib/home-glass";
import JSZip from "jszip";
test.before(async()=>{globalThis.fetch=async()=>{throw Error("offline")};await kv.hydrateKvDb()});
const slot={id:"gone",top:10,bottom:10,left:10,right:10};
const old={id:"diy-1",mode:"image",size:"2x2",name:"DIY",slots:[slot]};
const editor=(asset:any={},template:any=old)=>{
 const seen:any[]=[];
 const x=mount("components/widgets/diy-widget-editor.tsx","DIYWidgetEditor",{"@/lib/widget-types":wt,"@/lib/theme-storage":asset});
 const render=()=>x.render({onSave:(v:any)=>seen.push(v),template});
 const button=(label:string)=>render().find(v=>v.type==="button"&&[v.props.children].flat().some(c=>typeof c==="string"&&c.trim()===label))?.props;
 const file=()=>render().find(v=>v.props.type==="file")!.props;
 const select=()=>render().find(v=>v.props.style?.top==="10%")?.props.onClick();
 const save=()=>{button("儲存").onClick();return seen.at(-1)};
 return {render,button,file,save,select,seen}
};
test("TH61 移除槽位後匯出實際桌面",async()=>{
 const widget={id:"w",type:"diy-1",page:1,row:1,col:1,size:"2x2",config:{"img-gone":"data:image/jpeg;base64,ZGVsZXRlZA=="}};
 w.saveWidgets([widget as any]);w.saveDIYTemplates([old as any]);const x=editor();x.select();x.button("刪除目前槽位").onClick();const next=x.save();assert.deepEqual(next.slots,[]);
 const manager=mount("components/phone-theme-app.tsx","WidgetManagerPage",{"@/lib/widget-types":wt,"@/lib/widget-storage":w,"@/lib/desktop-config":{DOCK_DEFAULT:[],PAGE_1_DEFAULT:[],PAGE_2_DEFAULT:[],PAGE_3_DEFAULT:[],PAGE_4_DEFAULT:[],ICONS:{}},"@/lib/ui-accent-colors":{BINDING_ACCENTS:{}}});
 const render=()=>manager.render({widgets:w.loadWidgets(),onWidgetsChange:w.saveWidgets});
 render();render().filter(n=>n.props.role==="button").at(-1)!.props.onClick();
 render().find(n=>n.props.template?.id===next.id)!.props.onSave(next);
 assert.deepEqual(w.loadDIYTemplates()[0].slots,[]);
 const result=await m.createThemePackageBlob({themeProfile:t.normalizeThemeProfile({}),iconLayout:{page1:[],page2:[]},widgets:w.loadWidgets()});
 const zip=await JSZip.loadAsync(await result.blob.arrayBuffer());const json=await zip.file("manifest.json")!.async("text");
 assert.ok(!json.includes("ZGVsZXRlZA=="));
});
test("TH62 空白元件名",()=>{const x=editor();x.render().find(n=>n.props.type==="text")?.props.onChange({target:{value:"　 "}});assert.ok(!x.save()||x.seen.at(-1).name.trim())});
test("TH63 空程式",()=>{const x=editor();x.button("程式碼沙盒").onClick();x.render().find(n=>n.type==="textarea")!.props.onChange({target:{value:" \n "}});assert.ok(!x.save()||x.seen.at(-1).htmlString.trim())});
for(const [id,i,value] of [["TH64",0,"90"],["TH65",2,"95.5"]] as const)test(id+" 槽位消失",()=>{const x=editor();x.select();x.render().filter(v=>v.props.type==="range")[i].props.onChange({target:{value}});const s=x.save()?.slots[0];assert.ok(!s||(s.top+s.bottom<100&&s.left+s.right<100))});
test("TH66 上傳未完成就儲存",async()=>{const a=wait();const x=editor({saveThemeAssetFromBlob:()=>a.pending,getThemeAssetMap:async()=>({})});const job=x.file().onChange({target:{files:[{}]}});x.save();a.finish("新圖");await job;assert.ok(!x.seen.length||x.seen[0].bgAssetId==="新圖")});
test("TH67 連續上傳較舊的蓋回",async()=>{const a=wait();const x=editor({saveThemeAssetFromBlob:(f:any)=>f,getThemeAssetMap:async()=>({})});const job=x.file().onChange({target:{files:[a.pending]}});await x.file().onChange({target:{files:["乙"]}});a.finish("甲");await job;assert.equal(x.save().bgAssetId,"乙")});
test("TH68 兩槽同毫秒",()=>{const x=editor();const real=Date.now;Date.now=()=>12345;try{for(let i=0;i<2;i++)x.button("新增槽位").onClick()}finally{Date.now=real}assert.equal(new Set(x.save().slots.map((s:any)=>s.id)).size,3)});
const frame=()=>{const pending=wait();const x=mount("components/widgets/diy-widget-renderer.tsx","DIYImageWidgetFrame",{"@/lib/theme-storage":{getThemeAssetMap:([id]:string[])=>id==="慢"?pending.pending:Promise.resolve({甲:"A",乙:"B"})}});const render=(bgAssetId?:string)=>x.render({template:{...old,bgAssetId},widget:{id:"w"}}).find(n=>n.props.style?.backgroundSize==="cover")!.props.style.backgroundImage;return {render,pending}};
test("TH69 移除底圖仍見舊圖",async()=>{const {render}=frame();render("甲");await tick();assert.ok(render("甲").includes("A"));render();await tick();assert.equal(render(),"none")});
test("TH70 慢底圖蓋回",async()=>{const {render,pending}=frame();render("慢");render("乙");await tick();pending.finish({慢:"A"});await tick();assert.match(render("乙"),/B/)});
test("TH71 檔案遺失仍顯示前張",async()=>{const {render}=frame();render("甲");await tick();render("不存在");await tick();assert.equal(render("不存在"),"none")});
test("對照 移除正在編輯的槽、切模式後原文字和表情",()=>{const x=editor();x.select();x.button("刪除目前槽位").onClick();assert.deepEqual(x.save().slots,[]);x.button("程式碼沙盒").onClick();const value=" 😀\n １,０００";x.render().find(n=>n.type==="textarea")!.props.onChange({target:{value}});x.button("圖形挖圖").onClick();x.button("程式碼沙盒").onClick();assert.equal(x.save().htmlString,value)});
for(const [id,raw] of [["TH72",'/* @import "off.css"; */'],["TH73",'.a::before{content:\'@import "word.css";\'}']])test(id+" 偽匯入",()=>assert.deepEqual(css.extractCssImports(raw),{imports:[],css:raw}));
test("TH74 大寫匯入",()=>assert.deepEqual(css.extractCssImports('@IMPORT "x.css";').imports,["x.css"]));
test("TH75 條件匯入變成不限媒體",()=>assert.equal(css.extractCssImports('@import "p.css" print;').imports.length,0));
for(const [id,sel] of [["TH76",":is(.a,.b)"],["TH77",'[title="a,b"]']])test(id+" 逗號",()=>assert.ok(css.scopeSessionCSS(sel+"{color:red}",".chat").includes(sel)));
test("TH78 文字中的大括號",()=>assert.ok(css.scopeSessionCSS('.a{content:"{"}.b{color:blue}',".chat").includes(".chat .b")));
test("TH79 含註解的選擇器",()=>assert.doesNotMatch(css.scopeSessionCSS(".a/**/.b{color:red}",".chat",{boost:true}),/\.a \.b/));
test("TH80 字體註解",()=>assert.equal(f.fontDecision(false,{...t.DEFAULT_THEME_PROFILE,globalCustomCSS:"/* --app-font-family: Test; */"},{}),"default"));
test("TH81 字體取第一個",()=>assert.equal(f.specifiedFontFamily({...t.DEFAULT_THEME_PROFILE,globalCustomCSS:":root{--app-font-family:A}:root{--app-font-family:B}"},{}),"B"));
test("TH82 無效模式阻斷字體",()=>assert.equal(f.fontDecision(false,{...t.DEFAULT_THEME_PROFILE,fontFamily:"A"},{"--float-type-mode":"unknown"}),"specified"));
test("TH83 單像素玻璃",()=>assert.doesNotThrow(()=>glass.fitWallpaper([0,0,0,255],{tone:"dark",veil:0})));
test("TH84 透明色",()=>assert.equal(da.colorParts("transparent").alpha,0));
test("TH85 大寫顏色",()=>assert.equal(da.colorParts("RGB(20 40 60)").hex,"#14283c"));
test("TH86 數字尾逗號",()=>assert.notEqual(da.numeric("1,000",20,36),1));
test("TH87 漸層 turn",()=>assert.ok(top.gradientTopColor("linear-gradient(0.25turn,rgb(0 0 0),rgb(255 255 255))",100,100,0)![0]>120));
test("TH88 圓形最近邊",()=>assert.ok(top.gradientTopColor("radial-gradient(circle closest-side,rgb(0 0 0),rgb(255 255 255))",100,300,50)![0]===255));
test("TH89 無效通道",()=>assert.ok(!top.parseAnyColor("rgb(1a 0 0)")));
test("對照 透明、零值、預設及字型覆蓋",()=>{assert.equal(da.numeric("0",10,100),0);assert.equal(da.colorParts("#fff0").alpha,0);assert.equal(f.fontDecision(true,t.DEFAULT_THEME_PROFILE,{}),"upload");assert.equal(f.fontDecision(false,t.DEFAULT_THEME_PROFILE,{}),"default");assert.equal(css.extractCssImports('@import "x.css";.a{}').css,".a{}")});
const key="ai_phone_css_assets_v1";
const asset={id:"a",label:"雲",kind:"bubble",mediaRef:"ref",mimeType:"image/png",size:200,width:32,height:32} as const;
function tools(host:any={},send:Function=async()=>new Response('{"url":"local"}')){
 return unit("lib/css-asset-tools.ts",{"./css-asset-storage":store,"./settings-storage":{loadImageGenerationSettings:()=>({imageHosting:{allowMascotUpload:true,provider:"imgbb",imgbbApiKey:"dummy",maxUploadBytes:200,defaultExpirationSeconds:600,...host}})},"./media-cache-storage":{loadMediaBlob:async(s:string)=>({blob:new Blob(["a"]),category:"image",mimeType:"image/png"}),storeMediaBlob:async()=>"saved"}},{fetch:send,document:{},Image:class{set src(_:string){(this as any).onerror()}}});
}
test("TH90 素材編號前後空格",()=>{kv.kvRemove(key);const r=store.saveCssAssetRecord({...asset,id:" a "});assert.ok(store.getCssAssetRecord(r.id))});
test("TH91 存空媒體",()=>{kv.kvRemove(key);const r=store.saveCssAssetRecord({...asset,mediaRef:" "});assert.ok(store.getCssAssetRecord(r.id))});
test("TH92 跨時區調時及上限",()=>{kv.kvSet(key,JSON.stringify(Array.from({length:120},(_,i)=>({...asset,id:String(i),updatedAt:Date.now()+60000}))));const r=store.saveCssAssetRecord(asset);assert.ok(store.getCssAssetRecord(r.id))});
test("TH93 更新內容沿用舊網址",()=>{kv.kvRemove(key);store.saveCssAssetRecord({...asset,publicUrl:"old"});assert.ok(!store.saveCssAssetRecord({...asset,mediaRef:"different"}).publicUrl)});
test("TH94 來源摘要切掉半個表情",async()=>{const r=await tools().listUserUploadedImages({history:[{role:"user",text:"字".repeat(47)+"😀",images:["A"]}]});assert.doesNotMatch(r.data,/[\ud800-\udfff]/u)});
test("TH95 圖片上限零",async()=>{const r=await tools().listUserUploadedImages({history:[{role:"user",images:["A","B"]}],limit:0});assert.ok(!r.success||!r.mediaAttachments?.length)});
test("TH96 只傳第二張圖",async()=>{kv.kvRemove(key);const r=await tools().importUserImageAsCssAsset({history:[{role:"user",images:["A","B"]}],imageIndex:1});assert.match(r.data,/第 2 張/)});
test("TH97 負偏移變第一張",async()=>{kv.kvRemove(key);const r=await tools().importUserImageAsCssAsset({history:[{role:"user",images:["A"]}],messageOffset:-1});assert.ok(!r.success)});
const vals={url:"https://example.invalid/a",sliceTop:1,sliceRight:1,sliceBottom:1,sliceLeft:1,displayTop:1,displayRight:1,displayBottom:1,displayLeft:1,paddingTop:0,paddingRight:0,paddingBottom:0,paddingLeft:0};
test("TH98 空網址九宮格",()=>assert.equal(tools().buildCssAssetNineSliceCss({...vals,url:"  "}).success,false));
test("TH99 多選擇器",()=>{const r=tools().buildCssAssetNineSliceCss({...vals,selector:".a, .b"});assert.ok(!r.success||r.data.includes(".a:not(.chat-bubble-media)::before"))});
test("TH100 切片為零",()=>{const r=tools().buildCssAssetNineSliceCss({...vals,sliceTop:0});assert.ok(!r.success||r.data.includes("border-image-slice: 0 "))});
test("TH101 期限負值",async()=>{kv.kvRemove(key);store.saveCssAssetRecord(asset);let sent;const q=tools({},async(_:any,o:any)=>{sent=o.body.get("expiration");return new Response('{"url":"fake"}')});await q.uploadCssAssetToImageHost({assetId:"a",expirationSeconds:-1});assert.notEqual(sent,"0")});
test("TH102 等待期間取消上傳許可",async()=>{kv.kvRemove(key);store.saveCssAssetRecord(asset);let n=0;const host={allowMascotUpload:true};const q=tools(host,async()=>{n++;return new Response('{"url":"fake"}')});const job=q.uploadCssAssetToImageHost({assetId:"a"});host.allowMascotUpload=false;await job;assert.equal(n,0)});
test("TH103 慢上傳替新素材綁錯網址",async()=>{kv.kvRemove(key);store.saveCssAssetRecord(asset);const a=wait();const q=tools({},async()=>a.pending);const job=q.uploadCssAssetToImageHost({assetId:"a"});await tick();store.saveCssAssetRecord({...asset,mediaRef:"新圖"});a.finish(new Response('{"url":"舊圖"}'));await job;assert.notEqual(store.getCssAssetRecord("a")?.publicUrl,"舊圖")});
test("對照 素材 120 筆、上傳開關、九宮格缺欄位、圖像 20、21",async()=>{kv.kvSet(key,JSON.stringify(Array.from({length:120},(_,i)=>({...asset,id:String(i),updatedAt:i}))));store.saveCssAssetRecord(asset);assert.equal(store.loadCssAssetRecords().length,120);assert.equal(store.getCssAssetRecord("0"),null);let n=0;const q=tools({allowMascotUpload:false},()=>{n++});assert.equal((await q.uploadCssAssetToImageHost({assetId:"a"})).success,false);assert.equal(n,0);assert.equal(q.buildCssAssetNineSliceCss({url:"x"}).success,false);for(const count of [20,21])assert.match((await q.listUserUploadedImages({history:[{role:"user",images:Array(count).fill("img")}],limit:count})).data,/找到 20 張/)});
