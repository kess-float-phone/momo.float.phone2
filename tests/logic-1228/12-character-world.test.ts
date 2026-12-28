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
import * as st from "../../lib/sillytavern-worldbook";
import * as guard from "../../lib/worldbook-groups";
import {MacroEngine} from "../../lib/macro-engine";
import {isWorldBookEntryActivated as hit} from "../../lib/llm-prompt-assembler";
import {chainForPlace} from "../../lib/worldbook-chain";
import {buildAppWorldSetting} from "../../lib/app-character-context";
const parse=(...entries:any[])=>set.parseWorldBookFromJson(JSON.stringify({name:"測試",entries}))!;
const ent=(p:any={})=>({key:"雨",content:"下雨了",...p});
const dummy=(name:string)=>({...set.createWorldBook(name),id:name});
const base=(defs:string[]=[],chat:string[]=[])=>({globalDefaults:{},appDefaults:{},characterBindings:[{characterId:"甲",defaults:{worldBookIds:defs},appOverrides:{chat:{worldBookIds:chat}}}]}) as any;
function cycle(cfg:any){
  const all=["一","二","三"].map(n=>({...dummy(n),entries:parse(ent({content:n})).entries}));
  const books=t.collectCharacterWorldBooks("甲",cfg,all,[]);
  const from=t.readCardWorldBooks(JSON.stringify({worldBooks:books}));
  const restored=t.planRestoreCharacterWorldBooks("乙",from,[],base(),dummy,[]);
  return set.resolveBinding(restored.config,"乙","chat").worldBookIds;
}
test("CH45 卡片匯出又匯回，App 取代順序變成預設順序",()=>{
  assert.deepEqual(cycle(base(["一","二"],["二","一"])),["二","一"]);
});
test("CH46 覆蓋時沒有選書但遺留加掛，取代不再生效",()=>{
  const cfg=base();cfg.characterBindings[0].appOverrides.chat.worldBookMode="append";
  const books=t.readCardWorldBooks(JSON.stringify({worldBooks:[{...book("一"),bind:{defaults:true}},{...book("二"),bind:{defaults:false,apps:["chat"]}}]}));
  const plan=t.planRestoreCharacterWorldBooks("甲",books,[],cfg,dummy,[]);assert.deepEqual(set.resolveBinding(plan.config,"甲","chat").worldBookIds,["二"]);
});
test("對照 酒館全形逗號字面鍵不會被拆開",()=>{
  const e=parse(ent({key:["雨，雪"]})).entries[0];assert.equal(hit(e,"雨，雪"),true);assert.equal(hit(e,"雨"),false);
});
test("CH48 酒館正規式含字面逗號被拆開",()=>{
  const e=parse(ent({key:["/^甲,乙$/"]})).entries[0];assert.ok(hit(e,"甲,乙"));assert.equal(hit(e,"甲"),false);
});
test("CH49 酒館多行正規式含逗號時漏命中",()=>{
  const e=parse(ent({key:["/^甲,乙$/m"]})).entries[0];assert.equal(hit(e,"前\n甲,乙\n後"),true);
});
test("CH50 混合格式世界書使其他自家條目失去次要鍵",()=>{
  const normal=ent({keySecondary:"雪",keyLogic:0});assert.equal(hit(parse(normal).entries[0],"雨"),false);
  assert.equal(hit(parse(normal,ent({keys:["晴"]})).entries[0],"雨"),false);
});
test("CH51 混合格式使 disabled 失效",()=>{
  const off=ent({disabled:true});assert.ok(parse(off).entries[0].disable);assert.equal(parse(off,ent({keys:["晴"]})).entries[0].disable,true);
});
test("CH52 disable=false 配 enabled=false，進酒館路徑反而啟用",()=>{
  const mixed={disable:false,enabled:false};assert.ok(parse(ent(mixed)).entries[0].disable);
  assert.equal(parse(ent({...mixed,key:["雨"]})).entries[0].disable,true);
});
test("CH53 一般字面鍵長得像正規式，來回後改成正規式",()=>{
  const input=parse(ent({key:"/cat/",use_regex:false}));const after=set.parseWorldBookFromJson(JSON.stringify(st.toSillyTavernWorldBook(input)))!;
  assert.equal(hit(input.entries[0],"cat"),false);assert.equal(hit(after.entries[0],"cat"),false);
});
test("CH54 次要鍵來回多判命中",()=>{
  const input=parse(ent({keySecondary:"/cat/",keyLogic:0}));const after=set.parseWorldBookFromJson(JSON.stringify(st.toSillyTavernWorldBook(input)))!;
  assert.equal(hit(input.entries[0],"雨cat"),false);assert.equal(hit(after.entries[0],"雨cat"),false);
});
test("CH55 匯入介面範例格式的 /正規表示式/i 無法命中",()=>{
  const e=parse(ent({key:"/cat/i",use_regex:true})).entries[0];assert.equal(hit(e,"CAT"),true);
});
test("CH56 設 0% 常駐經其他 App 組裝仍進入提示",()=>{
  const w=parse(ent({constant:true,probability:0,useProbability:true}));set.saveWorldBooks([w]);set.saveBindingConfig(base([w.id]));
  assert.doesNotMatch(buildAppWorldSetting("甲","letters","", {char:"甲",user:"我"}),/下雨了/);
});
test("CH57 酒館整字鍵與正規式混在一起，cat 命中 scatter",()=>{
  const e=parse(ent({key:["cat","/^rain$/"],matchWholeWords:true})).entries[0];assert.ok(hit(e,"cat"));assert.equal(hit(e,"scatter"),false);
});
test("CH58 連鎖用未展開的角色名比對，漏掉名前的鍵",()=>{
  const [first,next]=parse(ent({constant:true,content:"{{char}}",preventRecursion:false}),ent({key:"小明",content:"第二條"})).entries;
  const engine=new MacroEngine("小明","我");const out=chainForPlace(true,[first],[first,next],engine,hit);
  assert.equal(engine.expand(out[0].content),"小明");assert.equal(out.length,2);
});
test("CH59 連鎖將未展開的角色巨集當可見文字",()=>{
  const [first,next]=parse(ent({constant:true,content:"{{char}}",preventRecursion:false}),ent({key:"char",content:"第二條"})).entries;
  const out=chainForPlace(true,[first],[first,next],new MacroEngine("小明","我"),hit);assert.equal(out.length,1);
});
function clock(){
  kvSet("float_real_world_v1",JSON.stringify({user:{timeZone:"America/New_York"}}));const engine=new MacroEngine("甲","我");
  engine.nowMs=Date.parse("2024-01-01T03:00:00Z");assert.match(engine.expand("{{timeContext}}"),/2023年12月31日22:00/);return engine;
}
test("CH60 紐約跨年時間巨集和時間上下文衝突",()=>assert.equal(clock().expand("{{time}}"),"2023年12月31日22:00"));
test("CH61 紐約週日，巨集卻寫週一",()=>assert.equal(clock().expand("{{weekday}}"),"星期日"));
test("CH62 自訂時間戳的日期跨年錯一天",()=>assert.equal(clock().expand("{{timestamp:YYYY-MM-DD HH:mm}}"),"2023-12-31 22:00"));
test("CH63 壞設定第二次讀取恢復錯誤的舊時區",()=>{
  clock();kvSet("float_real_world_v1","{");const first=a.getSystemTimeZone();assert.equal(a.getSystemTimeZone(),first);
});
test("CH64 姓名前後空白，自己進入其他角色名單",()=>{
  const c=s.parseCharacterFromJson(JSON.stringify({name:" 小明 "}))!;s.saveCharacters([s.createCharacter(c)]);
  assert.doesNotMatch(new MacroEngine(c.name,"我").expand("{{realCharacterList}}"),/小明/);
});
test("對照 跨午夜、閏日、不同時區、週一週日、夏令與上限",()=>{
  const at=new Date("2024-02-29T16:00:00Z");assert.equal(a.formatZonedPromptTimestamp(at,"Asia/Taipei"),"2024-03-01 00:00");
  assert.equal(a.formatZonedPromptTimestamp(at,"America/New_York"),"2024-02-29 11:00");
  assert.equal(a.getZonedWeekday(new Date("2024-01-01T03:00Z"),"America/New_York"),"星期日");
  assert.equal(a.getZonedWeekday(new Date("2024-01-01T03:00Z"),"Asia/Taipei"),"星期一");
  assert.equal(a.formatZonedPromptTimestamp(new Date("2024-03-10T07:00Z"),"America/New_York"),"2024-03-10 03:00");
  for(const n of [0,1,12,13]){const [src,...list]=parse(ent({content:"雨",preventRecursion:false}),...Array.from({length:n},()=>ent())).entries;
    assert.equal(chainForPlace(true,[src],[src,...list],new MacroEngine("甲","我"),hit).length,1+Math.min(n,12))}
});
test("對照 舊 B01 範圍、B03 多行，隱藏和停用，專屬加掛與公開範圍",()=>{
  assert.ok(hit(parse(ent({key:"^x{1,3}$",use_regex:true})).entries[0],"xx"));
  assert.ok(hit(parse(ent({key:["/^雨$/m"]})).entries[0],"晴\n雨\n雪"));
  const hidden=parse(ent({hiddenFromChar:true}));assert.equal(guard.filterActiveWorldBooks([hidden],[]).length,0);
  assert.equal(guard.filterActiveWorldBooks([{...hidden,entries:[ent()] as any,groupId:"g"}],[{id:"g",name:"G",enabled:false,createdAt:0}]).length,0);
  const cfg=base(["一"],["二"]);cfg.characterBindings[0].appOverrides.chat.worldBookMode="append";assert.deepEqual(cycle(cfg),["一","二"]);
});
test("CH47 酒館標記 u 被捨棄，單一表情不再命中",()=>{
 const e=parse(ent({key:["/^.$/u"]})).entries[0];assert.ok(/^.$/u.test("🍬"));assert.equal(hit(e,"🍬"),true);
});
