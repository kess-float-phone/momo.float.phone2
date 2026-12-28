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
import * as s from "../../lib/character-storage";
import * as t from "../../lib/character-worldbook-transfer";
import * as v from "../../lib/character-version-storage";
import * as b from "../../lib/batch-import";
import * as a from "../../lib/character-time";
import * as g from "../../lib/character-board-view";
import * as h from "../../lib/brief-persona";
import * as set from "../../lib/settings-storage";
const phone="components/phone-character-app.tsx";
const make=(name="甲",persona="原始設定")=>({...s.createCharacter({name,persona,avatar:null}),canvasX:10,canvasY:34});
const card=(obj:any,name="角色.json")=>new File([JSON.stringify(obj)],name);
const book=(name:string)=>({name,entries:[{content:"條目",key:"鍵",comment:"主題"}]});
const of=(n:any[],type:string)=>n.filter(x=>x.type===type).map(x=>x.props);
const val=(v:string)=>({target:{value:v}});
const globals=()=>({window:Object.assign(new EventTarget(),{innerWidth:390,innerHeight:840,setTimeout,clearTimeout}),console:{error(){}}});
const form=(c=make(),o:any={})=>{
  const notices:string[]=[],data:any[]=[],win=globals();let cancelled=0;
  const m=mount(phone,"CharArchiveView",{
    "@/lib/canvas-encode":{canvasToSmallBlob:async()=>new Blob(["ok"])},    "@/lib/character-storage":s,"@/lib/character-time":a,"@/lib/character-version-storage":v,
    "@/components/character/signature-field":{useSignatureDraft:()=>({dirty:false,value:{}})},
    "@/components/character/character-home":{usePortraitFly:()=>null,portraitStyle:()=>({}),Portrait:"Portrait"},
    "@/lib/brief-persona":{...h,generateBriefPersonaText:()=>o.pending}
  },{...win,...o.env});
  const show=(isEditing=true)=>m.render({char:c,isEditing,isExisting:!!o.existing,onSave:(x:any)=>data.push(x),onNotice:(x:string)=>notices.push(x),onCancelEdit:()=>cancelled++});
  const field=(s:string,edit=true)=>show(edit).find(x=>x.props.label===s)?.props;
  const save=()=>{btn(show(),"儲存").onClick();if(o.existing)btn(show(),"覆蓋現在的版本")?.onClick()};
  return {show,field,save,notices,data,win,cancelled:()=>cancelled};
};
test("CH15 簡介生成中手動重寫，慢回來的舊內容把手寫蓋掉",async()=>{
  const w=wait(),f=form(make(),w);const p=btn(f.show(),"AI 生成").onClick();
  f.field("簡量人設").onChange("我剛改的");w.finish("舊人設的結果");await p;f.save();assert.equal(f.data[0].briefPersona,"我剛改的");
});
test("CH16 取消編輯仍把稍後回來的簡介塞回檔案",async()=>{
  const w=wait(),f=form(make(),{...w,existing:true});const p=btn(f.show(),"AI 生成").onClick();
  btn(f.show(),"取消").onClick();assert.equal(f.cancelled(),1);f.show(false);w.finish("已取消");await p;
  assert.ok(!f.show(false).some(x=>x.props.text==="已取消"));
});
test("CH17 簡介生成途中改人設，舊結果被標為最新",async()=>{
  const w=wait(),c=make("甲","老師"),f=form(c,w);const p=btn(f.show(),"AI 生成").onClick();
  f.field("人設").onChange("醫師");w.finish("老師");await p;f.save();
  assert.equal(f.data[0].persona,"醫師");assert.notEqual(f.data[0].briefPersona,"老師");
});
test("CH18 已存檔後才收到結果，未存簡介出現在檢視",async()=>{
  const w=wait(),f=form(make(),{...w,existing:true});const p=btn(f.show(),"AI 生成").onClick();f.save();
  assert.equal(f.data[0].briefPersona,undefined);f.show(false);w.finish("已錯過存檔");await p;
  assert.ok(!f.show(false).some(x=>x.props.text==="已錯過存檔"));
});
test("CH19 取消後重編，尚未套用的網址復活",()=>{
  const f=form(make(),{existing:true});btn(f.show(),"貼圖片網址").onClick();aria(f.show(),"圖片網址").onChange(val("https://example.invalid/1"));
  btn(f.show(),"取消").onClick();assert.equal(f.cancelled(),1);f.show(false);
  assert.ok(!aria(f.show(),"圖片網址")?.value);
});
test("CH20 貼了不支援的網址允許儲存，重讀消失",()=>{
  const f=form();btn(f.show(),"貼圖片網址").onClick();aria(f.show(),"圖片網址").onChange(val("example.invalid/avatar"));
  btn(f.show(),"套用").onClick();f.save();if(!f.data.length)return;
  s.saveCharacters([s.createCharacter(f.data[0])]);assert.ok(f.notices.length||s.loadCharacters()[0].avatar===f.data[0].avatar);
});
test("CH21 清空時區按 Enter 變第一筆",()=>{
  const f=form();cls(f.show(),"cs-field-value cs-field-link").onClick();aria(f.show(),"搜尋時區").onChange(val("  "));
  aria(f.show(),"搜尋時區").onKeyDown({key:"Enter",preventDefault(){}});f.save();assert.equal(f.data[0].timeZone,undefined);
});
test("CH22 輸入法組字按 Enter 就選第一個時區",()=>{
  const f=form();cls(f.show(),"cs-field-value cs-field-link").onClick();aria(f.show(),"搜尋時區").onKeyDown({key:"Enter",nativeEvent:{isComposing:true},preventDefault(){}});
  assert.ok(aria(f.show(),"搜尋時區"));
});
test("CH23 同時建立的兩人檔案編號相同",()=>{
  const ca=make("甲"),cb=make("乙");assert.notEqual(ca.id,cb.id);
  const num=(c:any)=>of(form(c,{existing:true}).show(false),"span").find(x=>typeof x.children==="string"&&x.children.startsWith("CHAR_")).children;
  assert.notEqual(num(ca),num(cb));
});
test("CH24 相片還在載入已把舊頭像送出儲存",async()=>{
  let reader:any;
  const f=form(make(),{env:{FileReader:class{readAsDataURL(){reader=this}}}});
  const p=of(f.show(),"input").find(x=>x.type==="file").onChange({target:{files:[new File(["x"],"x.png")]}});
  assert.equal(aria(f.show(),"更換照片").disabled,true);
  const save=btn(f.show(),"儲存");if(!save.disabled)save.onClick();reader.onerror();await p;
  assert.equal(f.data.length,0);
});
test("CH25 相片載入後蓋過剛套用的網址",async()=>{
  let reader:any;const f=form(make(),{env:{FileReader:class{result="data:image/png;base64,AA==";readAsDataURL(b:any){if(b instanceof File)reader=this;else (this as any).onload()}},
    Image:class{width=8;height=8;set src(x:string){(this as any).onload()}},document:{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:(fn:any)=>fn(new Blob(["i"]))})}}});
  const p=of(f.show(),"input").find(x=>x.type==="file").onChange({target:{files:[new File(["x"],"x.png")]}});
  btn(f.show(),"貼圖片網址").onClick();aria(f.show(),"圖片網址").onChange(val("https://example.invalid/new"));btn(f.show(),"套用").onClick();
  reader.onload();await p;assert.deepEqual(f.notices,[]);f.save();assert.equal(f.data[0].avatar,"https://example.invalid/new");
});
test("CH26 手機與編輯卡新舊時間戳只差一毫秒就提示過期",()=>{
  const w=make();assert.equal(h.isBriefPersonaStale({...w,briefPersona:"設定沒變",briefPersonaUpdatedAt:"2024-02-29T23:59:59.999Z",updatedAt:"2024-03-01T00:00:00.000Z"}),false);
});
test("CH27 新建角色重繪時 ID 改變",()=>{
  const m=mount(phone,"PhoneCharacterApp",{"@/lib/character-storage":{...s,loadCharacters:()=>[],loadBackgroundItems:()=>[]},
    "@/lib/character-view":{orderCharacters:()=>[]},"@/lib/character-world-storage":{loadCharacterWorldGroups:()=>[]},
    "@/lib/kv-db":{kvGet:()=>""}},globals());
  const show=()=>m.render({}).find(x=>x.props.onCreate||x.props.char)!.props;show().onCreate(0);
  const first=show().char;assert.equal(show().char.id,first.id);
});
test("CH28 首頁無照片的組合字被切掉",()=>{
  const m=mount("components/character/character-home.tsx","Portrait",{});
  assert.equal(of(m.render({char:make("👩🏽‍🎓小明")}),"b")[0].children,"👩🏽‍🎓");
});
test("CH29 暫時讀不到自訂字型，以後每次重試都失敗",async()=>{
  const font={id:"own_a",name:"小",assetId:"字型"};let reads=0;
  const lib=unit("lib/hand-fonts.ts",{"./kv-db":{registerKvMigration(){},kvGet:()=>JSON.stringify([font])},
    "./theme-storage":{getThemeAssetDataUrl:async()=>++reads===1?null:"data:font/woff;base64,AAAA"}},
    {document:{fonts:{add(){}}},FontFace:class{async load(){return this}}});
  await lib.ensureOwnHandFont(font);await lib.ensureOwnHandFont(font);assert.ok(lib.isOwnHandFontReady(font.id));
});
test("CH30 筆跡匯入還在等，自己選的新筆跡被舊請求覆蓋",async()=>{
  const w=wait(),ids:any[]=[];const m=mount("components/character/handwriting-sheet.tsx","HandwritingSheet",{
    "@/lib/hand-fonts":{loadOwnHandFonts:()=>[],importOwnHandFont:()=>w.pending},
    "@/lib/handwriting":{listHandwritings:()=>[{id:"b",name:"第二套"}]}});
  const show=()=>m.render({name:"甲",value:"a",onChange:(id:any)=>ids.push(id)});
  aria(show(),"字型檔").onChange({target:{files:[{}]}});aria(show(),"第二套").onClick();w.finish({id:"old"});await tick();assert.equal(ids.at(-1),"b");
});
test("對照 名字空白阻止存檔，貼上多行、表情、未按加入的標籤和無效時區",()=>{
  const f=form();of(f.show(),"input").find(x=>x.placeholder==="名字或代號").onChange(val(" "));f.save();assert.equal(f.data.length,0);
  of(f.show(),"input").find(x=>x.placeholder==="名字或代號").onChange(val(" ０ "));f.field("示例對話").onChange("甲\n乙🧋");
  aria(f.show(),"新增標籤").onChange(val(" 00, 甲，甲 ,😃"));cls(f.show(),"cs-field-value cs-field-link").onClick();
  aria(f.show(),"搜尋時區").onChange(val("假的"));btn(f.show(),"完成").onClick();assert.ok(f.show().some(x=>x.props.role==="alert"));
  aria(f.show(),"搜尋時區").onChange(val(" Asia/Taipei "));btn(f.show(),"完成").onClick();f.save();
  assert.equal(f.data[0].exampleDialogue,"甲\n乙🧋");assert.equal(f.data[0].name,"０");assert.deepEqual(f.data[0].tags,["00","甲","😃"]);assert.equal(f.data[0].timeZone,"Asia/Taipei");
});
