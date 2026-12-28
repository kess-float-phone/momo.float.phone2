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
function importer(orig:any[]=[],o:any={}){
  const q={list:orig,rows:[] as any[],notices:[] as string[],restores:[] as any[],writes:0,questions:[] as any[]};
  const batch={begin(){},setProgress(){},setResults:(rows:any[])=>q.rows=rows,askConflict:async(req:any)=>{
    q.questions.push(req);return {choice:o.choice??"overwrite",applyAll:true}}};
  const m=mount(phone,"CharListView",{
    "@/lib/character-storage":{...s,hasSavedBackgroundItems:()=>true},
    "@/lib/character-view":{orderCharacters:(c:any)=>c},"@/lib/character-board-view":g,
    "@/lib/character-world-storage":{DEFAULT_CHARACTER_WORLD_ID:"d"},
    "@/lib/batch-import":b,"@/lib/kv-db":{kvGet:()=>null},"@/lib/character-version-storage":v,
    "@/components/ui/batch-import-dialogs":{useBatchImportUi:()=>batch},
    "@/lib/character-worldbook-transfer":{...t,restoreCharacterWorldBooks:(id:string,books:any[])=>{
      if(o.bookError)throw Error("世界書存不了"); q.restores.push({id,books});return {created:books.length,reused:0};
    }}
  },globals());
  function run(files:any[]){
    const n=m.render({characters:orig,bgItems:[],worldGroups:o.groups??[{id:"d",memberIds:orig.map(x=>x.id)}],currentWorldId:"d",
      onNotice:(s:string)=>q.notices.push(s),onUpdateChars:(next:any[])=>{q.writes++;if(o.fail)throw Error("寫入失敗");q.list=next;if(o.persist)s.saveCharacters(next)}});
    return of(n,"input")[0].onChange({target:{files}});
  }
  return {q,run,close:m.close};
}
test("CH01 同批同名覆蓋，角色卡還是第一份",async()=>{
  const {q,run}=importer();await run([card({name:"甲",description:"舊"}),card({name:" 甲 ",description:"新"})]);
  assert.equal(q.rows[1].outcome,"overwrite");assert.equal(q.list.length,1);assert.equal(q.list[0].persona,"新");
});
test("CH02 同批宣告新版，歷史版本和現行卡卻同文",async()=>{
  const {q,run}=importer();await run([card({name:"Ann",description:"甲"}),card({name:"ann",description:"乙"})]);
  const c=q.list[0];assert.equal(v.getCharacterCurrentVersion(c.id),2);assert.notEqual(v.loadCharacterVersions(c.id)[0].data.persona,c.persona);
});
test("CH03 角色內容仍是第一張，第二張的世界書也綁上",async()=>{
  const {q,run}=importer();await run(["舊","新"].map(x=>card({name:"甲",description:x,worldBooks:[book(x)]})));
  assert.equal(q.restores.length,2);assert.equal(q.list[0].persona,q.restores[1].books[0].name);
});
test("CH04 匯入綁書失敗仍只報角色成功",async()=>{
  const {q,run}=importer([],{bookError:true});await run([card({name:"甲",worldBooks:[book("雨")]})]);
  assert.equal(q.list.length,1);assert.ok(q.notices.some(s=>/失敗|未/.test(s))||q.rows[0].reason||q.rows[0].outcome==="fail");
});
test("CH05 寫入拋錯仍列成功",async()=>{
  const {q,run}=importer([],{fail:true});await assert.rejects(run([card({name:"甲"})]),/寫入失敗/);
  assert.ok(!q.rows.some(x=>x.outcome==="success"));
});
test("CH06 寫入拋錯仍升版",async()=>{
  const c=make();const {run}=importer([c],{fail:true});await assert.rejects(run([card({name:"甲"})]),/寫入失敗/);
  assert.equal(v.getCharacterCurrentVersion(c.id),1);
});
test("CH07 只有示例可以匯入，碰到場景卻提示示例也不收",async()=>{
  const {q,run}=importer();await run([card({name:"甲",mes_example:"嗨"}),card({name:"乙",scenario:"外出"})]);
  assert.equal(q.list[0].exampleDialogue,"嗨");assert.doesNotMatch(q.rows[1].reason,/示例對話/);
});
test("CH08 大寫副檔名且 MIME 空白的合法角色卡",async()=>{
  const {q,run}=importer();await run([card({name:"甲"},"a.JSON")]);assert.equal(q.list.length,1);
});
test("CH09 上傳世界書格式錯誤沒有提示",async()=>{
  const {q,run}=importer();await run([card({name:"甲",worldBooks:[{name:"雨",entries:null}]})]);
  assert.ok(q.rows[0].reason||q.rows[0].outcome==="fail"||q.notices.length);
});
test("CH10 同名不同世界未指定對象就改第一位",async()=>{
  const a=make(),z=make();const {q,run}=importer([a,z],{groups:[{id:"d",memberIds:[a.id]},{id:"e",memberIds:[z.id]}]});await run([card({name:"甲",description:"新"})]);
  assert.equal(q.questions.length,1);assert.ok(q.questions[0].characterId||q.questions[0].candidates||q.list[0].persona===a.persona);
});
test("CH11 匯入覆蓋更新人設，舊簡介可繼續交給別人",async()=>{
  const c={...make(),briefPersona:"退休老師",briefPersonaUpdatedAt:"2020-01-01T00:00:00Z"};
  const {q,run}=importer([c]);await run([card({name:"甲",description:"剛入學的小學生"})]);
  assert.ok(h.isBriefPersonaStale(q.list[0]));assert.notEqual(q.list[0].briefPersona,c.briefPersona);
});
test("CH12 讀檔慢到，覆蓋等待期間另一頁已存的角色",async()=>{
  const c=make();s.saveCharacters([c]);const {q,run}=importer(s.loadCharacters(),{persist:true});const w=wait(),started=wait();
  const p=run([{name:"a.json",text:()=>{started.finish();return w.pending}}]);await started.pending;
  const other=make("乙");s.saveCharacters([c,other]);w.finish(JSON.stringify({name:"丙"}));await p;
  assert.ok(s.loadCharacters().some(x=>x.id===other.id));
});
test("CH13 讀檔時離開角色頁，仍覆寫清單",async()=>{
  const {q,run,close}=importer();const w=wait(),started=wait();
  const p=run([{name:"a.json",text:()=>{started.finish();return w.pending}}]);await started.pending;
  close();w.finish(JSON.stringify({name:"丙"}));await p;assert.equal(q.writes,0);
});
test("CH14 同名另存的兩人留著同個微訊號",async()=>{
  const c=make();const {q,run}=importer([c],{choice:"copy"});await run([card(c)]);
  assert.equal(q.list.length,2);assert.notEqual(q.list[1].wechatID,c.wechatID);
});
test("對照 空清單、重複按、套用略過、另存、單獨覆蓋保持位置與範例",async()=>{
  const c={...make(),exampleDialogue:"嗨"};const x=importer([c],{choice:"skip"});await x.run([]);assert.equal(x.q.writes,0);
  const p=x.run([card(c),card(c)]);await x.run([card({name:"乙"})]);await p;assert.equal(x.q.questions.length,1);assert.equal(x.q.writes,0);
  const y=importer([c],{choice:"copy"});await y.run([card(c),card(c)]);assert.deepEqual(y.q.list.map(z=>z.name),["甲","甲（2）","甲（3）"]);
  const z=importer([c]);await z.run([card({name:"甲",description:"改"})]);assert.equal(z.q.list[0].id,c.id);assert.equal(z.q.list[0].canvasX,c.canvasX);
  assert.equal(z.q.list[0].persona,"改");assert.equal(z.q.list[0].exampleDialogue,"嗨");
});
test("對照 空白、0、小數、長文、全形、時區、組合表情和貼上換行",()=>{
  const parse=(c:any)=>s.parseCharacterFromJson(JSON.stringify(c));
  assert.equal(parse({name:"  \n "}),null);assert.equal(parse({name:0})?.name,"0");
  const text="長".repeat(20000)+"👩🏽‍🎓\n\n第二行";const c=parse({name:" 甲 ",description:text,polaroidImageX:-1,polaroidImageY:101,polaroidImageZoom:1.25,polaroidStyle:3.5,tags:["０","1,000"],time_zone:"Asia/Taipei"})!;
  assert.equal(c.persona,text);assert.deepEqual([c.polaroidImageX,c.polaroidImageY,c.polaroidImageZoom,c.polaroidStyle],[0,100,1.25,4]);
  assert.equal(c.timeZone,"Asia/Taipei");assert.equal(parse({name:"甲",timeZone:"假的"})?.timeZone,undefined);
  assert.deepEqual(c.tags,["０","1,000"]);assert.equal(parse({name:"甲",handwriting:"own_abc",signatureImage:"私有"})?.handwriting,undefined);
});
