import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {parseChatText,importChatTextLines} from "../../lib/chat-text-import";

// 執行檔內真正的元件與事件處理函式。只做單層 JSX 展開，手動驅動換 props、effects 和下一次 render。
// 沒有 DOM、手勢、Strict Mode 或實機時序。讀取儲存庫裡受信任的本機原始碼。
function mount(file:string, name:string, imports:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
    memo:(fn:any)=>fn, useCallback:(fn:any)=>fn,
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
  const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",js)(out,(id:string)=>modules[id]??fallback);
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

async function navigate(next:string|null) {
  const before=Object.getOwnPropertyDescriptor(globalThis,"document");
  Object.defineProperty(globalThis,"document",{value:new EventTarget(),configurable:true});
  let release!:()=>void;
  const waiting=new Promise<void>(resolve=>release=resolve);
  const marked:string[]=[];
  const app=mount("phone-chat-app.tsx","PhoneChatApp",{
    "@/lib/chat-storage":{hydrateChatStorage:()=>waiting,isChatStorageHydrated:()=>false,
      loadChatSessions:()=>[{id:"A"},{id:"B"}],markChatSessionRead:(id:string)=>marked.push(id),
      setActiveChatSessionId:()=>{},CHAT_MESSAGE_PUSHED_EVENT:"push"},
    "@/lib/mascot-settings":{MASCOT_SESSION_ID:"mascot"},
    "@/lib/character-storage":{loadCharacters:()=>[]},
    "./chat-room":{ChatRoom:"room"},
  });
  try{
    assert.equal(app.render({initialSessionId:"A"}).length,0);
    app.render({initialSessionId:next});
    release();await waiting;
    app.render({initialSessionId:next});
    app.render({initialSessionId:next});
    const rooms=app.render({initialSessionId:next}).filter(m=>m.type==="room"&&m.props.active);
    return [rooms.map(m=>m.props.session.id),marked];
  } finally {
    app.close();
    if(before) Object.defineProperty(globalThis,"document",before);
    else Reflect.deleteProperty(globalThis,"document");
  }
}
test("對照 延遲完成、沒有新要求時開 A",async()=>assert.deepEqual(await navigate("A"),[["A"],["A"]]));
test("P13 延遲載入中由 A 改開 B，只有 B 被開啟和已讀",async()=>assert.deepEqual(await navigate("B"),[["B"],["B"]]));
test("P14 延遲載入中返回列表，不能再把 A 打開已讀",async()=>assert.deepEqual(await navigate(null),[[],[]]));

const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function analyze(input:string) {
  const dialog=mount("chat-text-import-dialog.tsx","ChatTextImportDialog",{
    "@/lib/chat-text-import":{parseChatText,importChatTextLines}
  });
  const props={session:{id:"one"},characterName:"甲",userName:"我",onClose:()=>{}};
  dialog.render(props).find(n=>n.type==="textarea").props.onChange({target:{value:input}});
  dialog.render(props).find(n=>n.type==="button"&&n.props.children==="解析").props.onClick();
  await tick();
  const nodes=dialog.render(props);
  const button=nodes.find(n=>n.type==="button"&&n.props.children==="匯入");
  const choices=nodes.filter(n=>n.type==="select");
  dialog.close();
  return {choices:choices.length,active:choices.filter(n=>n.props.value!=="skip").length,enabled:!button.props.disabled};
}
const speakers=(count:number)=>[...Array.from({length:count-1},(_,i)=>"人"+i+"：嗨"),"甲：晚安"].join("\n");
test("對照 第 12 人可以調整且選取角色會啟用匯入",async()=>{
  assert.deepEqual(await analyze(speakers(12)),{choices:12,active:1,enabled:true});
});
test("P15 第 13 人若沒有可調整的選項，不應自動納入匯入",async()=>{
  const {active,enabled}=await analyze(speakers(13));
  assert.equal(enabled,active>0);
});
test("P16 全是空內容的對應行不應啟用匯入",async()=>{
  const text="甲：　 \n甲：";
  const {lines}=await parseChatText(text);
  const actual=await importChatTextLines(lines,{"甲":"character"},{id:"blank"} as never);
  assert.equal(actual.inserted,0);
  assert.equal((await analyze(text)).enabled,false);
});
test("P17 非閏年不存在的二月廿九不可默默轉到三月",async()=>{
  const {lines}=await parseChatText("[2023-02-29 11:12] 甲：今天");
  assert.equal(lines[0]?.time??null,null);
});
test("P18 從別處貼入行首空白不能把下一個人的話併給我",async()=>{
  const {lines}=await parseChatText("我：回來了\r\n  甲：好 🥳");
  assert.deepEqual(lines.map(l=>[l.speaker,l.content]),[["我","回來了"],["甲","好 🥳"]]);
});
test("P19 超過 20 字的說話者不可直接併給上一位",async()=>{
  const {lines}=await parseChatText("我：你好\n"+"長".repeat(21)+"：私事");
  assert.equal(lines[0].content,"你好");
});
test("P20 ISO 時區偏移不該被當成說話者",async()=>{
  const {lines}=await parseChatText("2025-01-01T00:30:00+08:00 甲：跨年");
  assert.deepEqual(lines.map(x=>[x.speaker,x.content,x.time]),[["甲","跨年",Date.parse("2024-12-31T16:30:00Z")]]);
});
test("對照 閏日、換行、表情與數值文字原樣保留",async()=>{
  const {lines}=await parseChatText("\uFEFF[2024-02-29 23:59] 甲：0 -1 0.4 1,000 １２３😆\r\n續行\n");
  assert.deepEqual(lines,[{speaker:"甲",content:"0 -1 0.4 1,000 １２３😆\n續行",time:new Date(2024,1,29,23,59).getTime()}]);
});
