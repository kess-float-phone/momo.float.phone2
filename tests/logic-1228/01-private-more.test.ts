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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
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
import {localFn} from "./extract";
import {takePaceMarks,paceFor,isPaceRule,buildPaceRule,asksForPace,stripPaceMarks} from "../../lib/pace-mark";
import {isWorldBookEntryActivated as hit} from "../../lib/llm-prompt-assembler";
import {parseLetterInReply} from "../../lib/letter-tag";
import {mentionsHisLetter} from "../../lib/letter-notices";
import {parseWorldBookFromJson} from "../../lib/settings-storage";
test("對照 只有標記那一則有節奏，取完不再套用",()=>{
 assert.equal(takePaceMarks("〔猶豫〕再見","a",true),"再見");
 assert.deepEqual([paceFor("b",{content:"再見"}),paceFor("a",{content:"再見"}),paceFor("a",{content:"再見"})],[undefined,"hesitate",undefined]);
});
test("P348 相同兩句，猶豫要留給第二句",()=>{
 const lines=takePaceMarks("好\n〔猶豫〕好","repeat",true).split("\n");
 assert.deepEqual(lines.map(content=>paceFor("repeat",{content})),[undefined,"hesitate"]);
});
const title={role:"user",content:"### 傳訊息的節奏\n請教我這篇文章怎麼改。"};
const cloud=localFn("lib/chat-engine.ts","withoutLetterOffer",{isPaceRule,isLetterOffer:()=>false});
test("對照 真正的系統打字規則要從代回副本移除",()=>assert.equal(cloud([{role:"system",content:buildPaceRule("甲")}]).length,0));
test("P349 雲端代回副本應保留同標題的使用者文章",()=>assert.deepEqual(cloud([title]),[title]));
test("P350 使用者貼的文章不能讓引擎誤開寬鬆節奏過濾",()=>{
 const s="[普通] 這是標題";
 assert.equal(asksForPace([title])?stripPaceMarks(s,true):s,s);
});
test("P351 世界書字元集裡的左括號不應拆壞量詞",()=>{
 const key="^[(]a{1,3}$";if(!new RegExp(key).test("(aa"))throw Error("fixture");
 assert.equal(hit({key,content:"遇到括號",useRegex:true} as any,"(aa"),true);
});
test("P352 聊天夾信的小數點開頭和補零寫法要一致",()=>{
 const days=(n:string)=>parseLetterInReply("標題：寄語\n幾天後寄到："+n+"\n晚安")?.days;
 assert.equal(days(".5"),days("0.5"));
});
test("P353 角色問寄給妳的包裹收到沒不算已經提過信",()=>assert.equal(mentionsHisLetter("我寄給妳的包裹收到了嗎？","character"),false));
test("P354 含逗號的正規式匯入後不應只說半句就啟動",()=>{
 const b=parseWorldBookFromJson(JSON.stringify({entries:{x:{key:["/紅,藍/"],content:"雙色"}}}))!;
 assert.equal(hit(b.entries[0],"紅"),false);
});
