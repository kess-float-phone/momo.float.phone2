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
test("SH57 毛玻璃所有筆畫都有定義",()=>{
 const all=unit("components/ui/glass-icon-data.ts",{}).GLASS_ICONS;
 const missing:string[]=[];
 for(const [key,svg] of Object.entries(all) as [string,string][]){
 for(const hit of svg.matchAll(/url\(#([^)]+)\)/g))if(!svg.includes('id="'+hit[1]+'"'))missing.push(key+" "+hit[1]);
 }
 assert.deepEqual(missing,[]);
});
const promptQueue=()=>{
 let ask:any,check:any;
 const d=wait();
 const host=mount("components/other-tab-prompt.tsx","OtherTabPromptHost",{"@/lib/generation-runs":{setOtherTabPrompt:(f:any)=>ask=f,isOtherTabWriting:(key:string)=>key==="A"?d.pending:Promise.resolve(true)}},{window:{setInterval:(f:any)=>(check=f,1),clearInterval(){}}});
 const render=()=>host.render({})[0]?.props;
 render();const a=ask("A"),b=ask("B");const current=render();check();
 return {a,b,current,render,d,host};
};
test("SH58 跨頁舊檢查結果不能改 B",async()=>{
 const {current,render,d}=promptQueue();
 current.onConfirm();render();d.finish(false);await tick();
 assert.equal(render().title,"另一個分頁正在寫");
});
test("SH59 對話框卸載要結束等待",async()=>{
 const {a,b,host}=promptQueue();host.close();
 assert.deepEqual(await Promise.race([Promise.all([a,b]),tick().then(()=>"pending")]),[false,false]);
});
test("SH60 同次確認連按時不能丟 B",()=>{
 const {current,render}=promptQueue();current.onConfirm();current.onConfirm();
 assert.equal(render()?.title,"另一個分頁正在寫");
});
const gate=(fetch:any)=>{
 const fields=new Map();
 const win=new EventTarget();
 const client=unit("lib/account-client.ts",{"./kv-db":{registerKvMigration(){},kvGet:(k:string)=>fields.get(k),kvSet:(k:string,v:string)=>fields.set(k,v),kvRemove:(k:string)=>fields.delete(k)}},{window:{setTimeout,clearTimeout},fetch});
 const inst=mount("components/auth/account-gate.tsx","AccountGate",{"@/lib/self-hosting":{isSelfHostedModeEnabled:()=>false},"@/lib/account-client":client},{window:win});
 const render=()=>inst.render({});
 render();return {render,client,win};
};
const active={id:"testB",username:"userB",displayName:"B",status:"active"};
const res=(account:any)=>Response.json({ok:true,account});
async function submit(offline=false){
 const {render,client}=gate(async (path:string)=>{
 if(path.endsWith("/me"))return res(null);
 if(offline)throw Error("offline");
 return res(active);
 });
 await tick();
 render().filter(x=>x.type==="input").forEach(({props},i)=>props.onChange({target:{value:["userB","synthetic-only",""][i]}}));
 let caught="";
 await render().find(x=>x.type==="form").props.onSubmit({preventDefault(){}}).catch((e:any)=>caught=e.message);
 return {nodes:render(),client,caught};
}
test("SH61 登入後本機帳號編號和 provider 相同",async()=>{
 const {nodes,client}=await submit();assert.equal(nodes[0].props.account.id,active.id);
 assert.equal(client.loadActiveAccountId(),active.id);
});
test("SH62 登入中斷線有錯誤提示",async()=>{
 const {nodes}=await submit(true);
 assert.ok(nodes.some(x=>x.props.role==="alert"));
});
test("對照 登入中斷線後保留填寫內容",async()=>{
 const {nodes}=await submit(true);
 assert.deepEqual(nodes.filter(x=>x.type==="input").map(x=>x.props.value),["userB","synthetic-only",""]);
 assert.equal(nodes.find(x=>x.type==="button").props.disabled,false);
});
test("SH63 舊讀取不能清掉新登入",async()=>{
 const initial=wait();let count=0;
 const {win,render,client}=gate(async()=>++count===1?initial.pending:res(active));
 win.dispatchEvent(new Event("online"));await tick();assert.equal(render()[0].props.account?.id,active.id);
 initial.finish(res(null));await tick();
 assert.deepEqual([render()[0].props.account?.id,client.loadActiveAccountId()],[active.id,active.id]);
});
function setupCSS(){
 let result="",notice="";
 const host=mount("components/ui/css-import-button.tsx","CSSImportButton",{"react-dom":{createPortal:(v:any)=>v}},{attach:()=>({closest:()=>null}),document:{body:{}},window:{dispatchEvent:(e:any)=>notice=e.detail},console:{error(){}}});
 const render=()=>host.render({onImport:(s:string)=>result=s});
 render();
 const select=(name:string,text:()=>Promise<string>,size=24)=>render().find(x=>x.type==="input").props.onChange({target:{files:[{name,text,size}]}});
 const confirm=()=>render().find(x=>x.props.onConfirm)?.props.onConfirm();
 return {select,confirm,read:()=>({notice,result})};
}
test("SH64 樣式舊檔遲到不可覆蓋新檔",async()=>{
 const d=wait(),{select,confirm,read}=setupCSS();
 const a=select("a.css",()=>d.pending);await select("b.css",async()=>".b{}");d.finish(".a{}");await a;confirm();
 assert.equal(read().result,".b{}");
});
test("對照 512 KiB、超限、全空白",async()=>{
 const {select,confirm,read}=setupCSS();
 await select("a.CSS",async()=>"\n.a{}\r\n",524288);confirm();assert.equal(read().result,".a{}");
 await select("b.css",async()=>".b{}",524289);assert.match(read().notice,/512/);
 await select("c.txt",async()=>" \n ");assert.match(read().notice,/沒有/);assert.equal(read().result,".a{}");
});
const entry=(id:string,s="A",meta:any={})=>({id,session_id:s,raw_text:id,trigger_key:"timedwake:"+id,meta,created_at:"2024-03-02T00:00:00Z"});
function outbox(rows:any[],existing:any[]=[],hooks:any={}){
 const parsed:string[]=[],acked:string[]=[];
 let reads=0;
 const api=unit("lib/push-outbox-client.ts",{
 "./durable-table":{waitForWrites:async()=>0},
 "./personal-push-cloud":{isPersonalPushCloudActive:()=>true,personalPushFetch:async(_:any,opts:any)=>{
 if(opts){if(hooks.noAck)return {ok:false};acked.push(...JSON.parse(opts.body).ids);return {ok:true}}
 reads++;const entries=rows.filter(x=>!acked.includes(x.id)).slice(0,20);
 if(hooks.pause&&reads===1)await hooks.pause;
 return Response.json({ok:true,entries})}},
 "./push-client":{hasAccountPushSubscription:async()=>true},
 "./reality-bridge/storage":{loadScreenChatSettings:()=>({})},
 "./chat-storage":{loadChatSessions:()=>[{id:"A"}],loadChatMessages:()=>existing},
 "./llm-provider-adapter":{stripHallucinatedTimestamps:(x:string)=>x},
 "./follow-up-service":{parseAndSaveResponse:async(x:string)=>{parsed.push(x);return {hasVisible:false,newCount:1}}},
 "./chat-memory-settle":{settleSessionMemory(){}},
 "./timed-wake-storage":{removeTimedWakeSchedule(){}}
 },{window:{},console:{warn(){}}});
 return {parsed,acked,consume:()=>api.consumeServerOutbox({force:true}),readCount:()=>reads};
}
const follow={...entry("新追問","A",{sessionId:"A",followUpIndex:1,prevCount:0}),trigger_key:"followup:A:1"};
const previous=[{role:"assistant",followUpIndex:1,content:"舊追問",createdAt:"2024-02-28T01:00:00Z"},{role:"user",content:"下一件事",createdAt:"2024-03-01T01:00:00Z"},{role:"assistant",content:"好的",createdAt:"2024-03-01T01:01:00Z"}];
test("SH65 上輪第一個追問不能吃掉新一輪第一個",async()=>{
 const t=outbox([follow],previous);await t.consume();assert.deepEqual(t.acked,["新追問"]);assert.deepEqual(t.parsed,["新追問"]);
});
test("對照 同輪已寫過不再匯入",async()=>{
 const t=outbox([follow],[previous[0]]);await t.consume();assert.deepEqual(t.parsed,[]);assert.deepEqual(t.acked,["新追問"]);
});
const gone=(n:number)=>Array.from({length:n},(_,i)=>entry("old"+i,"gone"));
test("SH66 第一頁 20 筆失去對話不能永遠卡住 21",async()=>{
 const t=outbox([...gone(20),entry("等你")]);await t.consume();await t.consume();assert.deepEqual(t.parsed,["等你"]);
});
test("對照 19 筆失去對話可以處理第 20 筆",async()=>{
 const t=outbox([...gone(19),entry("等你")]);await t.consume();assert.deepEqual(t.parsed,["等你"]);assert.deepEqual(t.acked,["等你"]);
});
test("SH67 拉取期間第二次推送請求",async()=>{
 const rows:any[]=[],d=wait();
 const t=outbox(rows,[],{pause:d.pending});
 const a=t.consume();await tick();assert.equal(t.readCount(),1);
 rows.push(entry("到了"));const b=t.consume();d.finish();await Promise.all([a,b]);assert.deepEqual(t.parsed,["到了"]);
});
test("SH68 寫完沒收到確認而重開",async()=>{
 const rows=[entry("醒來")];
 const t=outbox(rows,[],{noAck:true});await t.consume();
 assert.deepEqual(t.parsed,["醒來"]);assert.deepEqual(t.acked,[]);
 const reopen=outbox(rows,[{role:"assistant",content:"醒來",createdAt:"2024-03-02T01:00:00Z"}]);
 await reopen.consume();assert.deepEqual(reopen.parsed,[]);
});
test("對照 同頁確認中斷重試不重寫",async()=>{
 const hooks={noAck:true},t=outbox([entry("給你")],[],hooks);
 await t.consume();hooks.noAck=false;await t.consume();assert.deepEqual(t.parsed,["給你"]);assert.deepEqual(t.acked,["給你"]);
});
test("SH69 兩個分頁讀同一筆",async()=>{
 const a=outbox([entry("你好")]),b=outbox([entry("你好")]);
 await Promise.all([a.consume(),b.consume()]);
 assert.deepEqual([...a.parsed,...b.parsed],["你好"]);
});
const people=[{id:"a",name:"周遠"},{id:"b",name:"林澄"}];
const cast=(description:string,who=people)=>unit("lib/image-photo-cast.ts",{}).resolvePhotoCast({people:who,description,senderId:"a",userId:"u"}).subjects;
for(const [code,desc,expected] of [
 ["SH70","我沒有自拍，只有風景",[]],
 ["SH71","林澄沒有自拍，畫面裡沒有人",[]],
 ["SH72","你站在窗前，只有你一個人",["u"]],
 ["SH73","林澄拿著自拍棒，沒有自拍",["b"]],
 ["SH74","只是林澄的手寫字條，寫著「周遠」",[]],
 ["SH75","我拍到林澄，不是合照",["b"]],
 ["SH76","周遠和林澄都沒入鏡，鏡頭裡只有花",[]],
 ["SH77","周遠沒有入鏡，林澄也沒有入鏡",[]],
 ["SH78","鏡頭裡只有你，周遠不入鏡",["u"]],
 ["SH79","窗外一片天空，沒有人入鏡",[]],
 ["SH80","我正在看林澄的自拍照，只有我入鏡",["a"]]
] as const)test(code+" "+desc,()=>assert.deepEqual(cast(desc),expected));
test("SH81 同名不任取旁人的特徵",()=>assert.deepEqual(cast("林澄入鏡",[...people,{id:"c",name:"林澄"}]),[]));
test("對照 陌生人拍、明確自拍、風景",()=>{
 assert.deepEqual(cast("林澄幫周遠拍照"),["a"]);
 assert.deepEqual(cast("林澄自拍"),["b"]);assert.deepEqual(cast("只拍風景"),[]);
});
test("對照 六次上限、換日、離線、成功、上限時間",()=>{
 let raw="";const nav={onLine:true};
 const get=()=>unit("lib/background-retry.ts",{"./kv-db":{registerKvMigration(){},kvGet:()=>raw,kvSet:(_:string,v:string)=>raw=v}},{navigator:nav});
 const bg=get(),at=new Date(2024,1,29,23,0).getTime();
 for(let i=0;i<6;i++){
 const r=bg.recordBackgroundFailure("a",at+(2**i-1)*60000);assert.equal(r.gaveUp,i===5);assert.equal(r.notify,i===0);
 }
 assert.equal(get().isBackgroundRetryBlocked("a",at+59*60000),true);assert.equal(get().isBackgroundRetryBlocked("a",at+64*60000),false);
 nav.onLine=false;bg.recordBackgroundFailure("a",at+64*60000);assert.equal(JSON.parse(raw).a.failures,6);
 nav.onLine=true;bg.recordBackgroundFailure("a",at+66*60000);assert.equal(JSON.parse(raw).a.failures,1);
 bg.recordBackgroundSuccess("a");assert.equal(raw,"{}");
 assert.equal(bg.backgroundRetryDelayMs(100),3600000);
});
test("對照 樣式文字含數字、表情、長字串和換行",async()=>{
 const {select,confirm,read}=setupCSS();
 for(const s of ["0","-1","0.25","1,234","１２３","🌤️","字".repeat(4096),"晴\n晚"]){
  const css='/*'+s+'*/\n.a{color:red}';
  await select("test.css",async()=>" \n"+css.replaceAll("\n","\r\n")+"  ",css.length);
  confirm();assert.equal(read().result,css);
 }
});
test("對照 雲端回覆當下才可見的轉帳",()=>{
 const {seenByCloud}=unit("lib/push-outbox-client.ts",{});
 const t=Date.parse("2024-02-29T16:00:00Z");
 const rows=[-1,0,1].map(ms=>({mediaType:"transfer",createdAt:new Date(t+ms).toISOString()}));
 assert.deepEqual(seenByCloud(rows,"2024-03-01T00:00:00+08:00"),rows.slice(0,2));
});
