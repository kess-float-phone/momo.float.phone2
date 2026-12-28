import "../memory/helpers/env";
import * as qa0 from "../../lib/clip-text";
import * as qa1 from "../../lib/keep-unreadable";
const modulesForReview:Record<string,any>={"./clip-text":qa0,"@/lib/clip-text":qa0,"./keep-unreadable":qa1,"@/lib/keep-unreadable":qa1};
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??modulesForReview[id]??{},...Object.values(global));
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
  const modules:Record<string,any>={"@/lib/character-view":{orderCharacters:(a:any)=>a,orderByCharacter:(a:any)=>a},react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??modulesForReview[id]??fallback,...Object.values(env));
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
function assistant(){
  const calls:string[]=[],run:any={};
  const m=unit("lib/mascot-chat-store.ts",{
    "./clip-text":unit("lib/clip-text.ts",{}),
    "./mascot-prompts":{PAGE_GREETINGS:{}},"./mascot-tools":{clearExpandedPackages(){},loadExpandedPackages:()=>[],
      executeMascotToolCall:async(c:any)=>{calls.push(c.name);if(c.name==="first")m.stopMascotGeneration();return {success:true}}},
    "./mascot-state":{isMascotPanelOpen:()=>true},"./mascot-context":{getMascotContext:()=>({})},
    "./mascot-events":{mascotFillField(){}},
    "./mascot-engine":{mascotChatWithTools:(...args:any[])=>run.reply(...args)}
  },{indexedDB:undefined,requestAnimationFrame:(fn:Function)=>fn()});
  return {m,calls,run};
}
test("P319 助手執行中按停止，不能接著執行第二個工具",async()=>{
  const {m,run,calls}=assistant();run.reply=async()=>({reply:[],rawAssistant:"",toolFetches:[],toolCalls:[{name:"first"},{name:"second"}]});
  await m.sendMascotMessage({text:"工作"});assert.deepEqual(calls,["first"]);
});
test("P320 取消串流時不可留下正在呼叫的假卡片",async()=>{
  const {m,run}=assistant();
  run.reply=async(_:any,__:any,___:any,{callbacks}:any)=>{
    await callbacks.onToolCallStart({id:"a",name:"hello"});m.stopMascotGeneration();throw new DOMException("aborted","AbortError");
  };
  await m.sendMascotMessage({text:"工作"});
  const s=m.getMascotChatSnapshot();assert.equal(s.isThinking,false);assert.equal(s.messages.some((x:any)=>x.role==="tool"&&x.toolSuccess===undefined),false);
});
test("P321 自訂新會話名稱不應被第一句覆蓋",async()=>{
  const {m}=assistant();await m.hydrateMascotChat();const id=m.createMascotSession();assert.ok(m.renameMascotSession(id,"自訂名"));
  await m.appendMascotMessage({text:"第一句"});assert.equal(m.getMascotChatSnapshot().sessions.find((x:any)=>x.id===id).title,"自訂名");
});
test("P322 圖片單獨傳送也要有列表預覽",async()=>{
  const {m}=assistant();await m.appendMascotMessage({text:"",images:["local"]});assert.match(m.getMascotLastPreview(),/圖片/);
});
test("P323 助手標題不要截半顆表情",async()=>{
  const {m}=assistant();await m.appendMascotMessage({text:"甲".repeat(17)+"😀"});assert.ok(m.getMascotChatSnapshot().sessions[0].title.isWellFormed());
});
test("P324 助手第 51 筆不可留下無對應呼叫的工具結果",async()=>{
  const {m}=assistant();await m.hydrateMascotChat();
  m.setMascotMessages([{role:"mascot",text:"",toolCalls:[{id:"a"}]},{role:"tool",text:"完成",toolCallId:"a"},...Array.from({length:49},()=>({role:"user",text:"x"}))]);
  assert.notEqual(m.getMascotChatSnapshot().messages[0].role,"tool");
});
test("P325 不同輪重用工具編號，刪除首輪不能一起刪第二輪",()=>{
  const {m}=assistant();
  const pair=[{role:"mascot",text:"",toolCalls:[{id:"a"}]},{role:"tool",text:"完成",toolCallId:"a"}];
  const after=m.deleteMascotMessageWithLinkedTools([...pair,{role:"user",text:"第二輪"},...structuredClone(pair)],1);
  assert.equal(after.messages.length,3);
});
test("對照 助手空白拒絕，30 段上限，刪除目前與最後會話後仍可用",async()=>{
  const {m}=assistant();assert.equal(await m.appendMascotMessage({text:" \n "}),false);
  for(let i=0;i<30;i++)m.createMascotSession();
  assert.equal(m.getMascotChatSnapshot().sessions.length,30);
  for(const s of m.getMascotChatSnapshot().sessions)m.deleteMascotSession(s.id);
  assert.equal(m.getMascotChatSnapshot().sessions.length,1);assert.ok(m.getMascotChatSnapshot().activeSessionId);
});
const digits=unit("lib/number-draft.ts",{});
function wallet(){
  const data=new Map(),env={window:new EventTarget()};
  const w=unit("lib/wallet-storage.ts",{"./number-draft":digits,"./kv-db":{registerKvMigration(){},kvSet:(k:any,v:any)=>data.set(k,v),kvGet:(k:any)=>data.get(k)??null},
    "./currency":{resolveUserCurrency:()=>({}),formatCurrencyAmount:String}},env);
  const v=mount("wallet-panel.tsx","WalletPanel",{"@/lib/wallet-storage":w,"@/lib/number-draft":digits},env);
  const render=()=>v.render({}),click=(label:string)=>render().find(x=>x.type==="button"&&[x.props.children].flat().includes(label)).props.onClick();
  const value=(n:string)=>render().find(x=>x.props.type==="number").props.onChange({target:{value:n}});
  return {w,v,render,click,value};
}
test("P326 負初始餘額不可靜默建立零額卡",()=>{
  const r=wallet();r.click("新增卡");r.value("-7");r.click("新增銀行卡");assert.equal(r.w.loadWalletState().cards.length,1);
});
test("P327 新卡餘額與共用金額的半分進位一致",()=>{
  const r=wallet();r.click("新增卡");r.value("1.005");r.click("新增銀行卡");
  assert.equal(r.w.loadWalletState().cards[0].balance,digits.readMoney("1.005").amount);
});
test("P328 鎖定轉入 A 卡時 A 被刪，不能直接入 B 卡",()=>{
  const r=wallet();const a=r.w.createWalletCard({title:"A"}).cards[0].id;r.w.setDefaultWalletCard(a);
  r.click("轉入帳戶");r.value("37");assert.equal(r.w.deleteWalletCard(a).ok,true);
  r.render().find(x=>x.props.children==="確認轉入"&&!x.props.disabled)?.props.onClick();
  assert.equal(r.w.loadWalletState().cards[0].balance,0);
});
test("P329 卡片金額太大時不能轉出成功又維持原餘額",()=>{
  const r=wallet();const initial=r.w.createWalletCard({balance:1e16}).cards[0];
  const t=r.w.adjustWalletCardAccount(initial.id,1,"out");
  assert.ok(!t.ok||t.state.cards[0].balance<initial.balance);
});
test("對照 全形末四碼和一般帳戶進出",()=>{
  const r=wallet();r.click("新增卡");r.render().find(x=>x.props.placeholder==="0000").props.onChange({target:{value:"０１２３"}});
  r.value("22.5");r.click("新增銀行卡");const card=r.w.loadWalletState().cards[0];assert.match(card.maskedNumber,/0123$/);
  assert.equal(r.w.adjustWalletCardAccount(card.id,3,"out").state.cards[0].balance,19.5);
});
function compose(){
  const imgs:any[]=[],posts:any[]=[],pending:Function[]=[];
  const v=mount("moments-compose.tsx","MomentsCompose",{
    "@/lib/chat-storage":{loadChatContacts:()=>[]},"@/lib/character-storage":{loadCharacters:()=>[]},
    "@/lib/chat-asset-storage":{saveChatImageToIndexedDB:()=>new Promise(resolve=>pending.push(resolve))},
    "@/lib/moments-storage":{addMomentPost:(p:any)=>{posts.push(p);return p}}
  },{window:{requestAnimationFrame(){},cancelAnimationFrame(){}},Image:class{constructor(){imgs.push(this)}},
    URL:{createObjectURL:()=>"local",revokeObjectURL(){}},document:{createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:(f:Function)=>f({})})}});
  const render=()=>v.render({onPublished(){}}),button=()=>render().find(x=>x.props["aria-label"]==="發表").props;
  const select=()=>render().find(x=>x.props.type==="file").props.onChange({target:{files:[{}]}});
  render().find(x=>x.type==="textarea").props.onChange({target:{value:"草稿"}});
  select();return {button,render,imgs,posts,pending,select};
}
test("P330 選了圖片尚未解碼時不能只發文字",()=>{
  const r=compose();assert.equal(r.button().disabled,true);
});
test("P331 移除儲存中的圖片，完成後不能無預覽附回貼文",async()=>{
  const r=compose();r.imgs[0].onload();r.render().find(x=>x.props.children==="×").props.onClick();
  r.pending[0]("private");await Promise.resolve();r.button().onClick();assert.equal(r.posts[0].photoUrl,undefined);
});
test("P332 換了新圖，舊圖遲到不能當成新預覽的附件",async()=>{
  const r=compose();r.imgs[0].onload();r.render().find(x=>x.props.children==="×").props.onClick();
  r.select();r.imgs[1].onload();r.pending[0]("old");await Promise.resolve();
  assert.equal(r.button().disabled,true);
});
test("對照 圖片等待寫入停用發表，成功才送新資產",async()=>{
  const r=compose();r.imgs[0].onload();assert.equal(r.button().disabled,true);r.pending[0]("ok");await Promise.resolve();
  r.button().onClick();assert.equal(r.posts[0].photoUrl,"asset://ok");
});
