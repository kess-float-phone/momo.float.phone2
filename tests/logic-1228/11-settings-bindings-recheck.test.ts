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
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
import * as auto from "../../lib/auto-api";
import * as tasks from "../../lib/custom-app-host-api";
import * as length from "../../lib/length-limits";
import * as nv from "../../lib/number-draft";
import * as view from "../../lib/character-view";
import * as line from "../../lib/line-list";
const file=(s:string)=>"components/settings/"+s+".tsx";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as notice from "../../lib/settings-delete-notice";
import * as visual from "../../lib/ui-accent-colors";
import * as image from "../../lib/image-generation-binding";
import * as types from "../../lib/settings-types";
const char={id:"c",name:"😀小夏"};
const api={provider:"OpenAI",id:"a",name:"甲",apiKey:"fixture",defaultModel:"gpt-4o"};
const base=()=>({globalDefaults:{apiConfigId:"a"},characterBindings:[]} as any);
const button=(nodes:any[],t:string)=>nodes.find(n=>n.type==="button"&&[n.props.children].flat().includes(t)).props;
const cards=(x:any[])=>x.filter(n=>n.props.className?.includes("binding-choice-card-global"));
const opts=(x:any[])=>x.filter(n=>n.props.className==="binding-sheet-option");
async function binding(cfg=base(),opt:any={}){
 let back:any;
 const ctx={setSubpageTitle:()=>{},setOverrideBack:(v:any)=>back=v?.()};
 store.saveBindingConfig(cfg);
 const page=mount(file("binding-manager"),"BindingManager",{
  "../phone-settings-app":{SettingsContext:{val:ctx}},
  "@/lib/settings-types":types,"@/lib/ui-accent-colors":visual,"@/lib/desktop-config":{ICONS:{chat:1,letters:1}},
  "@/lib/character-deeplink":{consumeCharacterDeepLink:()=>opt.link},
  "@/lib/custom-app-storage":{loadInstalledCustomApps:()=>[]},"@/lib/character-storage":{loadCharacters:()=>[char]},"@/lib/character-view":{orderCharacters:(x:any)=>x},
  "@/lib/image-generation-binding":image,"@/lib/kv-db":{hydrateKvDb:async()=>{}},
  "@/lib/settings-storage":{...store,ensureSettingsStorageHydrated:async()=>{},loadApiConfigs:()=>opt.api??[api],
   loadImageGenerationSettings:()=>null,loadVoiceConfigs:()=>[],loadPresets:()=>[],loadWorldBooks:()=>["甲","乙","丙"].map(id=>({id,name:id})),loadRegexes:()=>[],
   loadUserIdentities:opt.real?store.loadUserIdentities:()=>[]}
 },{window:new EventTarget()});
 const draw=()=>page.render({});draw();await tick();draw();draw();
 const open=()=>button(draw(),"為角色單獨設定").onClick();
 const chat=()=>aria(draw(),"聊天 App 設定").onClick();
 return {draw,back:()=>back(),open,chat,cards:()=>cards(draw()),read:store.loadBindingConfig};
}
test("SET43 只剩向量方案時不應寫成全域文字 API",async()=>{
 const p=await binding({globalDefaults:{},characterBindings:[]},{api:[{...api,defaultModel:"text-embedding-3-small"}]});
 assert.equal(p.read().globalDefaults.apiConfigId,undefined);
});
test("SET44 首個不完整，次個可用，套用規則應與系統後備一致",async()=>{
 const list=[{...api,id:"空白",apiKey:""},api];const p=await binding({globalDefaults:{},characterBindings:[]},{api:list});
 assert.equal(p.read().globalDefaults.apiConfigId,store.pickGlobalApiConfigId(list as any));
});
test("SET45 移除失效的翻譯 API",async()=>{
 const p=await binding({...base(),reasoningTranslateApiConfigId:"刪掉",qaApiConfigId:"刪掉"});
 assert.deepEqual([p.read().qaApiConfigId,p.read().reasoningTranslateApiConfigId],[undefined,undefined]);
});
test("SET46 名字開頭表情不能破字",async()=>{
 const p=await binding();p.open();assert.equal(cls(p.draw(),"chat-contact-avatar-fallback").children,"😀");
});
test("SET47 刪掉最後一項角色專屬值，徽章應和 App 計數一致",async()=>{
 const p=await binding({...base(),characterBindings:[{characterId:"c",defaults:{},appOverrides:{chat:{apiConfigId:"a"}}}]},{link:"c"});
 p.chat();p.cards()[0].props.onClick();opts(p.draw())[0].props.onClick();p.draw();p.back();assert.equal(cls(p.draw(),"binding-app-badge"),undefined);
 p.back();p.open();assert.equal(aria(p.draw(),"已設定"),undefined);
});
test("SET48 沒選世界書時仍讀上層，說明不可說不讀",async()=>{
 const p=await binding({...base(),characterBindings:[{characterId:"c",defaults:{worldBookIds:["甲"]},appOverrides:{}}]},{link:"c"});
 p.chat();p.cards()[3].props.onClick();assert.deepEqual(store.resolveAppBinding(p.read(),"c","chat").worldBookIds,["甲"]);
 assert.doesNotMatch(cls(p.draw(),"binding-mode-hint").children,/角色預設的世界書不讀/);
});
test("SET49 從聊天沿用世界書的時光信，加掛後應保留原本在讀的書",async()=>{
 const p=await binding({...base(),appDefaults:{chat:{worldBookIds:["甲"]}}},{link:"c"});
 aria(p.draw(),types.CONTENT_APP_LABELS.letters+" App 設定").onClick();p.cards()[3].props.onClick();
 assert.deepEqual(store.resolveAppBinding(p.read(),"c","letters").worldBookIds,["甲"]);btn(p.draw(),"加掛").onClick();opts(p.draw())[2].props.onClick();
 assert.deepEqual(store.resolveAppBinding(p.read(),"c","letters").worldBookIds,["甲","乙"]);
});
test("SET50 角色 App 選單開著按返回，點選不應改到整個角色",async()=>{
 const p=await binding(base(),{link:"c",api:[api,{...api,id:"b",name:"乙"}]});
 p.chat();p.cards()[0].props.onClick();p.draw();p.back();p.draw();opts(p.draw()).at(-1)?.props.onClick();
 assert.equal(store.getCharacterBinding(p.read(),"c").defaults.apiConfigId,undefined);
});
test("SET51 另一頁清除角色後修改全域世界書不能帶回已刪角色的綁定",async()=>{
 const p=await binding({...base(),characterBindings:[{characterId:"c",defaults:{apiConfigId:"a"},appOverrides:{}}]});
 store.saveBindingConfig(base());p.cards()[4].props.onClick();opts(p.draw())[1].props.onClick();
 assert.deepEqual(p.read().characterBindings,[]);
});
const person=(name:string)=>({id:name,name,bio:"",age:"",gender:"保密",occupation:"",customSettings:""});
function identity(list:any[]){
 const notes:string[]=[];const win=new EventTarget();win.addEventListener("global-notice",(e:any)=>notes.push(e.detail));
 store.saveUserIdentities(list);let input:any,reader:any,add:any;
 class Reader {readAsDataURL(){reader=this}}
 class Picture {set src(v:string){(this as any).onload()} width=50;height=50}
 const document={createElement:(t:string)=>t==="input"?input={files:[{}],click:()=>{}}:{getContext:()=>({drawImage:()=>{}})}};
 const p=mount(file("user-identity"),"UserIdentitySettings",{
  "../phone-settings-app":{SettingsContext:{val:{setSubpageRightAction:(_:any,v:any)=>add=v}}},
  "@/lib/settings-storage":store,"@/lib/settings-drafts":drafts,"@/lib/settings-delete-notice":notice,"@/lib/canvas-encode":{canvasToSmallDataUrl:()=>"data:舊圖"}
 },{FileReader:Reader,Image:Picture,document,window:win});
 const draw=()=>p.render({});draw();
 const open=(name="甲")=>aria(draw(),"編輯 "+name).onClick();
 const pic=()=>{cls(draw(),"ui-avatar-upload").onClick();return input.onchange()};
 return {notes,draw,open,pic,load:()=>reader.onload(),error:()=>reader.onerror(),add:()=>add.props.onClick(),
   save:()=>aria(draw(),"儲存").onClick(),cancel:()=>aria(draw(),"取消").onClick(),
   remove:(i:number)=>{draw().filter(n=>n.props["data-variant"]==="danger")[i].props.onClick({stopPropagation(){}});draw().find(n=>n.props.confirmLabel==="確認刪除").props.onConfirm()}};
}
test("SET52 刪除特定身份後只開套用規則不應改變角色認得的人",async()=>{
 const p=identity(["甲","乙","丙"].map(person));store.saveBindingConfig({globalDefaults:{userIdentityId:"乙"},characterBindings:[{characterId:"c",defaults:{userIdentityId:"丙"},appOverrides:{}}]});
 p.remove(2);const before=store.resolveUserIdentity("c","chat")?.name;assert.equal(before,"乙");
 await binding(store.loadBindingConfig(),{real:true});assert.equal(store.resolveUserIdentity("c","chat")?.name,before);
});
test("SET53 尚未指定第一張身份時新增另一張不應偷換正在對話的身份",async()=>{
 store.saveBindingConfig(base());const p=identity([]);p.add();p.save();const original=store.resolveUserIdentity("c")?.id;
 await new Promise(r=>setTimeout(r,8));p.add();p.save();assert.equal(store.resolveUserIdentity("c")?.id,original);
});
test("SET54 取消上傳後重開同一個身份，舊圖不應穿越兩次編輯",async()=>{
 const p=identity([person("甲")]);p.open();const pending=p.pic();p.cancel();p.open();
 p.draw().find(n=>n.props.placeholder==="或貼上圖片網址...").props.onChange({target:{value:"new"}});p.load();await pending;p.save();assert.equal(store.loadUserIdentities()[0].avatarUrl,"new");
});
test("SET55 頭像讀取失敗需提示",async()=>{
 const p=identity([person("甲")]);p.open();const pending=p.pic();p.error();await pending;
 assert.ok(p.notes.some(n=>n.includes("讀不出來"))||p.draw().some(n=>n.props.role==="alert"||n.props.variant==="danger"||String(n.props.children).includes("失敗")));
});
test("對照 讀完舊圖前切到別人，取消編輯和加掛去重",async()=>{
 const p=identity([person("甲"),person("乙")]);p.open();const pending=p.pic();p.cancel();p.open("乙");p.load();await pending;p.save();
 assert.equal(store.loadUserIdentities()[1].avatarUrl,undefined);
 const q=await binding({...base(),characterBindings:[{characterId:"c",defaults:{worldBookIds:["甲"]},appOverrides:{chat:{worldBookMode:"append",worldBookIds:["甲","乙"]}}}]});
 assert.deepEqual(store.resolveAppBinding(q.read(),"c","chat").worldBookIds,["甲","乙"]);
});
import * as docx from "../../lib/worldbook-docx";
import * as backup from "../../lib/worldbook-delete-backup";
const entry=(id:string)=>({id,title:id,content:"內容"+id,keys:id,constant:false});
function preview(){
 const d=wait();let result:any;
 const p=mount(file("worldbook-docx-preview"),"WorldBookDocxPreview",{"@/lib/worldbook-docx":{...docx,
  convertDraftToTraditional:async(draft:any)=>{await d.pending;return {draft,changed:false}}}});
 const draw=()=>p.render({fileName:"書.docx",initial:{name:"世界書",entries:[entry("甲"),entry("乙")]},onConfirm:(v:any)=>result=v});
 const save=()=>draw().find(n=>n.props.className?.includes("ui-btn-primary")).props;
 return {draw,start:()=>button(draw(),"簡體轉繁體").onClick(),finish:d.finish,save,read:()=>result};
}
test("SET56 轉換中刪掉一條不能再出現",async()=>{
 const p=preview(),pending=p.start();aria(p.draw(),"刪除第 2 條").onClick();p.finish();await pending;p.save().onClick();assert.equal(p.read().entries.length,1);
});
test("SET57 轉換中修改標題應保留",async()=>{
 const p=preview(),pending=p.start();aria(p.draw(),"第 1 條名稱").onChange({target:{value:"新名字"}});p.finish();await pending;p.save().onClick();assert.equal(p.read().entries[0].title,"新名字");
});
test("SET58 全部留白不可顯示匯入一條卻建立零條的書",()=>{
 const p=preview();aria(p.draw(),"刪除第 2 條").onClick();
 for(const name of ["名稱","內容"])aria(p.draw(),"第 1 條"+name).onChange({target:{value:" 　"}});
 const b=p.save();if(!b.disabled){b.onClick();assert.equal(docx.draftsToWorldBookEntries(p.read().entries).length,1)}
});
test("SET59 Word 空文字節點之後的行內換行不能變成 XML 標記",()=>{
 const p=docx.parseDocxDocument("<w:p><w:r><w:t>甲</w:t><w:t/><w:br/><w:t>乙</w:t></w:r></w:p>");
 assert.equal(p[0].text,"甲\n乙");
});
test("SET60 World 內容只有標題樣式時不應全部不見",()=>{
 const d=docx.splitDocxIntoEntries(["春","夏","秋"].map(text=>({text,headingLevel:1})),"書");
 assert.ok(JSON.stringify(d).includes("秋"));
});
test("SET61 全形數字的章節應與半形一致",()=>{
 const split=(a:string,b:string)=>docx.splitDocxIntoEntries(["第"+a+"章 春","第一段","第"+b+"章 夏","第二段"].map(text=>({text})),"書").entries.length;
 assert.equal(split("１","２"),split("1","2"));
});
test("SET62 同名兩人分別綁定也要交代有兩人受影響",()=>{
 const labels=backup.labelBindings([{characterId:"a"},{characterId:"b"}],new Map([["a","小夏"],["b","小夏"]]));
 assert.equal(labels.length,2);
});
function shelves(){
 let books=["甲","乙","丙","丁"].map(id=>({id,name:id,entries:[]}));let config:any={globalDefaults:{worldBookIds:["甲"]},characterBindings:[]};
 const values=new Map<string,string>();
 const lib=unit("lib/worldbook-delete-backup.ts",{"./kv-db":{kvGet:(k:string)=>values.get(k)??null,kvSet:(k:string,v:string)=>values.set(k,v),kvRemove:(k:string)=>values.delete(k),
  kvSetAsync:async(k:string,v:string)=>{values.set(k,v)}},"./settings-storage":{loadBindingConfig:()=>structuredClone(config),saveBindingConfig:(v:any)=>config=v,
  loadWorldBooks:()=>books.slice(),saveWorldBooks:(v:any)=>books=v},"./character-storage":{loadCharacters:()=>[]}});
 return {lib,books:()=>books,config:()=>config,values};
}
test("SET63 刪除時備份完成前修改，復原不可退回舊版",async()=>{
 const p=shelves(),d=wait();const pending=p.lib.deleteWorldBooks(["甲"],async(k:string,v:string)=>{p.values.set(k,v);await d.pending});
 p.books()[0]={...p.books()[0],name:"改過名"};d.finish();const r=await pending;
 assert.equal(p.lib.restoreWorldBooks(r.record.id).books[0].name,"改過名");
});
test("SET64 同 ID 但已換成另一本，復原不能悄悄掛到全域",async()=>{
 const p=shelves(),r=await p.lib.deleteWorldBooks(["甲"]);p.config().globalDefaults={};
 p.books().push({id:"甲",name:"私用書",entries:[]});const result=p.lib.restoreWorldBooks(r.record.id);
 assert.equal(result.restored,0);assert.deepEqual(p.config().globalDefaults,{});
});
test("SET65 先送出的備份失敗，不應把後成功那次的復原紀錄也清掉",async()=>{
 const p=shelves(),d=wait();const pending=p.lib.deleteWorldBooks(["甲"],async(k:string,v:string)=>{p.values.set(k,v);await d.pending;throw Error("quota")});
 await p.lib.deleteWorldBooks(["乙"]);d.finish();await assert.rejects(pending);
 assert.deepEqual(p.lib.loadWorldBookDeleteRecords().map((x:any)=>x.books[0].book.id),["乙"]);
});
test("對照 三筆上限、剛滿七天、閏日與負時區、失敗不刪、復原略過已刪角色",async()=>{
 const p=shelves();await assert.rejects(p.lib.deleteWorldBooks(["甲"],async()=>{throw Error("quota")}));assert.equal(p.books().length,4);
 for(const name of ["甲","乙","丙","丁"])await p.lib.deleteWorldBooks([name,name]);
 assert.equal(p.lib.loadWorldBookDeleteRecords().length,3);
 const t="2024-02-29T23:59:00-05:00";p.values.set(p.lib.WORLD_BOOK_DELETE_KEY,JSON.stringify([{at:t}]));
 const end=Date.parse(t)+7*86400000;assert.equal(p.lib.purgeWorldBookDeletes(end-1).length,1);assert.equal(p.lib.purgeWorldBookDeletes(end).length,0);
 assert.deepEqual(backup.restoreBindings(base(),[{bookId:"b",characterId:"刪除",index:0}],new Set()),base());
});
test("對照 合併中文頓號、重複關鍵字和多行表情，主體不變",()=>{
 const a={...entry("一"),keys:" a, b，c "},b={...entry("二"),keys:"b、a ",content:"😀\n乙"};
 const merged=docx.mergeDraftWithPrevious([a,b],1);assert.equal(merged.length,1);assert.equal(merged[0].keys,"a, b, c");assert.ok(merged[0].content.endsWith("😀\n乙"));
});

test("EX11 同份身份編輯先選本機圖再改網址",async()=>{
 const p=identity([person("甲")]);p.open();const pending=p.pic();
 const url="https://example.test/new.png";
 p.draw().find(n=>n.props.placeholder==="或貼上圖片網址...").props.onChange({target:{value:url}});
 p.load();await pending;p.save();assert.equal(store.loadUserIdentities()[0].avatarUrl,url);
});
