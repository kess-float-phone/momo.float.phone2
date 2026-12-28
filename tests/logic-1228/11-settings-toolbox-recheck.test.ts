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
import * as td from "../../lib/toolbox-draft";
import * as st from "../../lib/tool-storage";
import * as cap from "../../lib/internal-capability-storage";
import * as chat from "../../lib/chat-storage";
import * as abort from "../../lib/abort-utils";
import {BUILTIN_PHONE_WORKFLOWS as flows} from "../../lib/builtin-phone-workflows";
import {buildShoppingShippingTimeline} from "../../lib/shopping-payment-request";
const tb=file("toolbox-settings");
const change=(value:string)=>({target:{value}});
const field=(nodes:any[],s:string)=>nodes.find(n=>n.props.placeholder===s)?.props;
const name=(nodes:any[],s:string)=>nodes.find(n=>n.type==="button"&&[n.props.children].flat().some(c=>c?.trim?.()===s||c?.props?.children===s))?.props;
function card(nodes:any[],s:string){
 const has=(n:any):boolean=>Array.isArray(n)?n.some(has):n?.props?has(n.props.children):n===s;
 return nodes.find(n=>n.type==="button"&&has(n))?.props;
}
const rest=()=>({...st.createRestTool("甲"),endpoint:"https://a.invalid"});
function toolbox(seed:any={}){
 newChar();st.saveRestTools(seed.rest??[rest()]);st.saveCompositeTools([]);st.saveMcpServers([st.createMcpServer("乙","https://b.invalid")]);
 cap.saveInternalCapabilities([]);const discovery=wait(),oauth=wait();let menu:any;
 const m=mount(tb,"ToolboxSettings",{
  "@/lib/tool-storage":st,"@/lib/internal-capability-storage":cap,"@/lib/toolbox-draft":td,"@/lib/chat-storage":chat,
  "@/lib/custom-app-sdk-registry":{loadCustomAppChatTools:()=>[]},"@/lib/settings-storage":{resolveUserIdentity:()=>({name:"小明"})},
  "@/lib/user-macro":{fillCardNames:(v:string)=>v},"@/components/phone-settings-app":{SettingsContext:{val:{setSubpageRightAction:(_:any,v:any)=>menu=v}}},
  "@/lib/tool-executor":{discoverMcpTools:()=>discovery.pending,startMcpOAuth:()=>oauth.pending}
 },{window:new EventTarget()});
 const draw=()=>m.render({});draw();draw();
 const dialog=(s:string)=>draw().find(n=>n.props.confirmLabel===s)?.props;
 const read=(p:Promise<string>)=>draw().find(n=>n.props.type==="file").props.onChange({target:{files:[{text:()=>p}]}});
 const load=(obj:any)=>read(Promise.resolve(JSON.stringify({format:"ai-phone-toolbox",version:1,...obj})));
 return {draw,dialog,read,load,discovery,oauth,open:(s:string)=>card(draw(),s).onClick(),save:()=>dialog("完成").onConfirm(),
  edit:(s:string,value:string)=>field(draw(),s).onChange(change(value)),toggle:()=>draw().filter(n=>typeof n.props.checked==="boolean"),
  withMode:(s:string)=>{card(draw(),s).onClick();draw().find(n=>n.props.onChange&&["auto","off"].includes(n.props.value)).props.onChange(change("confirm"));dialog("完成").onConfirm()}};
}
function tools(local:any={}){
 const wakes:any[]=[];
 const executor=unit("lib/tool-executor.ts",{
  "./character-storage":{loadCharacters:()=>[{id:"c",name:"甲"}]},"./local-data-fs":local,"./abort-utils":abort,"./internal-capability-storage":cap,"./tool-storage":st,
  "./reality-bridge/storage":{loadBridgeDataItems:()=>[],loadBridgeShortcutActions:()=>[]},
  "./settings-storage":{resolveUserIdentity:()=>({name:"你"})},
  "./timed-wake-storage":{makeTimedWakeId:()=>"fake",saveTimedWakeSchedule:(x:any)=>{wakes.push(x);return []}},
  "./plan-wakes":{planForWake:()=>undefined},"./push-bailout-client":{armTimedWakeBailout(){}},
  "./media-cache-storage":{extractBase64Blocks:()=>[]}
 },{fetch:async()=>{throw Error("離線")}});
 return {wakes,call:async(name:string,args:any,appId="chat")=>(await executor.executeToolCalls([{name,args}],{sessionId:"s",characterId:"c",appId,sourceEngine:appId}))[0]};
}
test("SET140 聯絡模式為執行前確認時，未確認不得排程",async()=>{
 const q=toolbox(),x=tools();q.withMode("稍後主動聯絡");assert.equal(cap.getInternalCapability("timed_wake")?.mode,"confirm");
 const r=await x.call("稍後主動聯絡",{delayMinutes:10,intent:"打招呼"});assert.equal(r.success,true);assert.equal(x.wakes.length,0);
});
test("SET141 傳送檔案切成執行前確認不應直接回傳附件",async()=>{
 const q=toolbox();q.withMode("傳送檔案");assert.equal(cap.getInternalCapability("send_file")?.mode,"confirm");
 const r=await tools().call("傳送檔案",{url:"media-store://demo",type:"file"});assert.equal(r.success,true);assert.equal(r.mediaAttachments?.length??0,0);
});
test("SET142 群聊不應列出只支援私聊的稍後主動聯絡",async()=>{
 const q=toolbox();q.withMode("稍後主動聯絡");const offered=st.getEnabledTools("group_chat").some(t=>t.name==="稍後主動聯絡");
 const result=await tools().call("稍後主動聯絡",{intent:"提醒",delayMinutes:5},"group_chat");assert.equal(offered&&!result.success&&result.error.includes("場景"),false);
});
test("SET143 尚未啟用的能力詳情應顯示關閉",()=>{
 const q=toolbox();assert.equal(cap.getInternalCapability("timed_wake")?.enabled,false);q.open("稍後主動聯絡");assert.ok(q.draw().some(n=>n.props.onChange&&n.props.value==="off"));
});
test("SET144 內建工作流程的套件名稱按完成後重載應保留",()=>{
 const q=toolbox();aria(q.draw(),"編輯組合套件").onClick();const pkg=st.loadCompositeToolPackages()[0];
 q.draw().find(n=>n.props.value===pkg.name).props.onChange(change("自訂名稱"));q.save();assert.ok(st.loadCompositeToolPackages()[0].name==="自訂名稱"||q.draw().some(n=>n.props.title==="內建的不能改"));
});
test("SET145 內建子工具描述可編輯就該保留",()=>{
 const q=toolbox();q.draw().find(n=>n.props["aria-expanded"]===false).props.onClick();q.open(flows[0].name);
 q.edit("這個組合工具完成什麼流程","我的說明");q.save();assert.ok(st.loadCompositeTools()[0].description==="我的說明"||q.draw().some(n=>n.props.title==="內建的不能改"));
});
test("SET146 REST 編輯清空地址應和建立一樣被擋下",()=>{
 const q=toolbox();q.open("甲");q.edit("https://api.example.com/...","  ");q.save();assert.equal(st.loadRestTools().find(t=>t.name==="甲")!.endpoint,"https://a.invalid");
});
test("SET147 MCP 編輯清空網址應和建立一樣被擋下",()=>{
 const q=toolbox();q.open("乙");q.edit("https://mcp-server.example.com","");q.save();assert.equal(st.loadMcpServers()[0].url,"https://b.invalid");
});
test("SET148 發現工具舊回應不能跟著存進新網址",async()=>{
 const q=toolbox();q.open("乙");const done=name(q.draw(),"發現工具").onClick();q.edit("https://mcp-server.example.com","https://new.invalid");
 q.discovery.finish([{name:"舊工具"}]);await done;q.save();assert.equal(st.loadMcpServers()[0].discoveredTools?.length??0,0);
});
test("SET149 新增授權失敗後按取消，不應留未確認的新方案",async()=>{
 const q=toolbox();name(q.draw(),"新增 MCP 工具").onClick();q.edit("https://mcp-server.example.com","https://new.invalid");q.oauth.finish({success:false,error:"已取消"});
 await name(q.draw(),"OAuth 授權").onClick();q.dialog("我知道了").onConfirm();(q.dialog("建立")??q.dialog("完成")).onCancel();assert.equal(st.loadMcpServers().length,1);
});
test("SET150 匯入中更改其他工具後，原有修改不應丟失",async()=>{
 const q=toolbox(),w=wait(),done=q.read(w.pending);q.open("甲");q.edit("這個工具做什麼","新說明");q.save();assert.equal(st.loadRestTools().find(t=>t.name==="甲")?.description,"新說明");
 w.finish(JSON.stringify({format:"ai-phone-toolbox",version:1,restPackages:[st.createRestToolPackage("一")]}));await done;assert.equal(st.loadRestTools().find(t=>t.name==="甲")?.description,"新說明");
});
test("SET151 兩個分頁一個新增一個切開關，新增應保留",()=>{
 const q=toolbox();st.saveRestTools([...st.loadRestTools(),st.createRestTool("另一頁新增")]);const t=q.toggle()[0];t.props.onChange(!t.props.checked);assert.ok(st.loadRestTools().some(t=>t.name==="另一頁新增"));
});
test("SET152 兩個同名不同 ID 的工作流程應改成不同名字",async()=>{
 const q=toolbox();await q.load({compositeTools:[{...st.createCompositeTool("流程"),id:"aa"},{...st.createCompositeTool("流程"),id:"bb"}]});
 assert.equal(new Set(st.loadCompositeTools().filter(t=>!t.builtIn).map(t=>t.name)).size,2);
});
test("SET153 同 ID 不同名稱匯入後不能共用新 ID",async()=>{
 const q=toolbox();await q.load({compositeTools:["一","二"].map(n=>({...st.createCompositeTool(n),id:"aa"}))});
 assert.equal(new Set(st.loadCompositeTools().filter(t=>!t.builtIn).map(t=>t.id)).size,2);
});
test("SET154 內建操作同名不能被匯入的 REST 名稱改掉",async()=>{
 const q=toolbox({rest:[st.createRestTool("寫入記憶")]});await q.load({restTools:[st.createRestTool("寫入記憶")],compositeTools:[{...st.createCompositeTool("流程"),steps:[{toolName:"寫入記憶",toolType:"internal"}]}]});
 assert.equal(st.loadCompositeTools().find(t=>t.name==="流程")!.steps[0].toolName,"寫入記憶");
});
test("SET155 刪除前一步再新增不能覆寫另一個步驟名稱",()=>{
 let steps=[{id:"a",saveAs:"step1"},{id:"b",saveAs:"step2"}];const m=mount(tb,"CompositeStepsEditor",{});
 const draw=()=>m.render({steps,onChange:(v:any)=>steps=v});aria(draw(),"刪除").onClick();name(draw(),"新增步驟").onClick();assert.equal(new Set(steps.map(t=>t.saveAs)).size,2);
});
test("SET156 固定參數改名撞名不能吞掉另一個值",()=>{
 let params:any={a:"一",b:"二"};const m=mount(tb,"FixedParamsEditor",{});const draw=()=>m.render({params,onChange:(v:any)=>params=v});
 field(draw(),"參數名").onChange(change("b"));assert.equal(params.b,"二");
});
test("SET157 先填參數值再點新增不應清空",()=>{
 let params:any={};const m=mount(tb,"FixedParamsEditor",{});const draw=()=>m.render({params,onChange:(v:any)=>params=v});
 name(draw(),"新增").onClick();field(draw(),"參數值").onChange(change("內容"));name(draw(),"新增").onClick();assert.equal(params[""],"內容");
});
test("對照 編輯保留背景更新，無效參數定義擋下可繼續改",()=>{
 const q=toolbox();q.open("甲");st.saveRestTools([...st.loadRestTools(),st.createRestTool("背景更新")]);q.edit("這個工具做什麼","保留");
 q.draw().find(n=>n.props.rows===4).props.onChange(change("[]"));q.save();assert.ok(q.draw().some(n=>n.props.title==="還不能儲存"));q.dialog("我知道了").onConfirm();
 q.draw().find(n=>n.props.rows===4).props.onChange(change("{}"));q.save();assert.ok(st.loadRestTools().some(t=>t.name==="背景更新"));assert.equal(st.loadRestTools().find(t=>t.name==="甲")?.description,"保留");
});
// 只跑受測版本內建工作流程中的整理步驟，假資料庫只含下面的測試資料。
async function flow(index:number,input:any={},data:any={}):Promise<string>{
 const {messages=[],blocked=false,kv={},...rows}=data;
 const req=(result:any,fail=false)=>{const obj:any={result};queueMicrotask(()=>fail?obj.onerror():obj.onsuccess());return obj};
 const idb={open:()=>req({close(){},objectStoreNames:["messages","entries"],transaction:()=>({objectStore:()=>({indexNames:["sessionId"],
   get:(k:string)=>req({value:JSON.stringify(kv[k]??{})}),index:()=>({getAll:(id:string)=>req(messages.filter((m:any)=>m.sessionId===id))})})})},blocked)};
 const fn=Object.getPrototypeOf(async()=>{}).constructor;
 const steps=Object.fromEntries(Object.entries(rows).map(([k,v])=>[k,{json:{records:v}}]));
 return new fn("indexedDB","IDBKeyRange","window","steps","input",flows[index].steps.at(-1)!.script)(idb,{only:(v:any)=>v},{},steps,input);
}
const room={id:"s1",contactId:"c1",alias:"小明",updatedAt:"2024-02-29T11:00:00Z"};
const room2={id:"s2",contactId:"c2",groupName:"小明的讀書會",isGroup:true,updatedAt:"2024-02-29T12:00:00Z"};
const msg={id:"m",sessionId:"s1",role:"user",content:"私聊文字",createdAt:room.updatedAt};
const sample={sessions:[room,room2],messages:[msg,{...msg,id:"n",sessionId:"s2",content:"群聊文字"}]};
test("SET158 指名私聊不能被更新的部分匹配群聊搶走",async()=>{
 const got=await flow(2,{target:"小明"},sample);assert.ok(got.includes("私聊文字"),got);
});
test("SET159 明確傳入不存在的 ID 不能讀到別人的同名私聊",async()=>{
 const got=await flow(2,{sessionId:"小明"},{...sample,sessions:[room]});assert.ok(!got.includes("私聊文字"),got);
});
test("SET160 同名兩人要先消歧",async()=>{
 const got=await flow(2,{target:"小明"},{...sample,sessions:[room,{...room2,isGroup:false,alias:"小明"}]});assert.ok(!got.includes("聊天記錄 1/1"),got);
});
test("SET161 查系統指令時不應把它署成私聊角色",async()=>{
 const data={...sample,messages:[{...msg,role:"system",mediaType:"system_instruction",content:"內部通知"}]};
 assert.ok(!(await flow(2,{sessionId:"s1"},data)).includes("內部通知"));
 const got=await flow(2,{sessionId:"s1",includeSystem:true},data);assert.ok(!got.includes("小明: [system_instruction]"),got);
});
test("SET162 工具角色的回傳不能署成角色本人",async()=>{
 const got=await flow(2,{sessionId:"s1",includeSystem:true},{...sample,messages:[{...msg,role:"tool",mediaType:"tool_result",content:"動作結果"}]});assert.ok(!got.includes("小明: [tool_result]"),got);
});
test("SET163 舊訊息無序號時仍應和聊天頁挑到相同最新一則",async()=>{
 const messages=[msg,{...msg,id:"m2",createdAt:room2.updatedAt,order:2,content:"最新"}];
 assert.equal(messages.sort(chat.compareChatMessages as any).at(-1)?.content,"最新");const got=await flow(2,{sessionId:"s1",limit:1},{...sample,messages});assert.ok(got.includes("最新"),got);
});
test("SET164 兩筆時間有不同時區，最新一則按絕對時間選",async()=>{
 const messages=[{...msg,id:"m1",createdAt:"2024-03-01T01:00:00+08:00",order:1},{...msg,id:"m2",createdAt:"2024-02-29T18:00:00Z",order:1,content:"最新"}];
 assert.equal(messages.sort(chat.compareChatMessages as any).at(-1)?.content,"最新");const got=await flow(2,{sessionId:"s1",limit:1},{...sample,messages});assert.ok(got.includes("最新"),got);
});
test("SET165 開啟資料庫失敗不能當作沒有歷史",async()=>{
 const got=await flow(2,{sessionId:"s1"},{...sample,blocked:true}).catch((e:Error)=>{if(!/聊天記錄讀取失敗/.test(e.message))throw e;return e.message});assert.ok(!got.includes("聊天記錄 0/0"),got);
});
test("SET166 人物摘要按標籤找人",async()=>{
 const got=await flow(5,{query:"咖啡"},{characters:[{name:"小明",tags:["咖啡"]}]});assert.ok(got.includes("小明"),got);
});
test("SET167 聯絡人暱稱可用來查聊天",async()=>{
 const got=await flow(2,{target:"店長"},{...sample,contacts:[{id:"ct",characterId:"c1",nickname:"店長"}]});assert.ok(got.includes("私聊文字"),got);
});
test("SET168 時間線要取已發生的物流",async()=>{
 const shippingTimeline=buildShoppingShippingTimeline("id",new Date(Date.now()-1000),{deliveryMinMinutes:30,deliveryMaxMinutes:30} as any);
 assert.ok(Date.parse(shippingTimeline.at(-1)!.timestamp)>Date.now());
 const got=await flow(4,{}, {kv:{ai_phone_shopping_state_v1:{orders:[{id:"id",statusLabel:"已下單",shippingTimeline}]}}});assert.ok(!got.includes("已到貨"),got);
});
test("SET169 回顧訂單應使用時間線上已有的標籤",async()=>{
 const shippingTimeline=buildShoppingShippingTimeline("id",new Date("2024-02-29T11:00:00Z"),{deliveryMinMinutes:30,deliveryMaxMinutes:30} as any);
 const got=await flow(4,{}, {kv:{ai_phone_shopping_state_v1:{orders:[{id:"id",shippingTimeline}]}}});assert.ok(got.includes(shippingTimeline.at(-1)!.timeLabel),got);
});
test("SET170 日曆查詢不能接受不存在的日期",async()=>{
 const got=await flow(3,{date:"2025-02-29"});assert.ok(!got.startsWith("本週日程"),got);
});
test("SET171 人物摘要截斷不得切斷表情",async()=>{
 const got=await flow(5,{},{characters:[{id:"c",name:"明",personality:"甲".repeat(219)+"🌙"}]});assert.ok(got.isWellFormed());
});
test("SET172 群聊預設不應直接提供可查私聊的工作流程",()=>{
 toolbox();assert.ok(!st.getEnabledTools("group_chat").some(t=>t.compositeTools?.some(flow=>flow.id===flows[2].id)));
});
test("對照 明確 ID、收回文字、隱藏工具結果、行數上限",async()=>{
 const messages=[...Array.from({length:81},(_,i)=>({...msg,id:String(i),order:i})),{...msg,order:81,isRetracted:true,content:"已收回的秘密"},{...msg,order:82,role:"tool",content:"工具輸出"}];
 const got=await flow(2,{sessionId:"s1",limit:81},{...sample,messages});assert.ok(got.includes("80/82")&&got.includes("[已撤回]")&&!got.includes("秘密")&&!got.includes("工具輸出"));
 assert.ok((await flow(2,{sessionId:"s1",limit:80},{...sample,messages})).includes("80/82"));
 assert.ok((await flow(2,{sessionId:"s1"},sample)).includes("私聊文字"));
});
test("對照 閏年、週日、跨年週一與角色日程區隔",async()=>{
 const plans=["user","character"].map(ownerType=>({ownerType,ownerId:"self",weekStart:"2024-12-30",items:[{date:"2025-01-01",title:ownerType}]}));
 const got=await flow(3,{date:"2025-01-05"},{kv:{ai_phone_calendar_plans_v1:{plans}}});assert.ok(got.includes("2024-12-30")&&got.includes("user")&&!got.includes("character"));
 assert.ok((await flow(3,{date:"2024-02-29"})).includes("2024-02-26"));
});
import * as reg from "../../lib/data-management/modules";
const path="/chat/indexeddb/AiPhoneChatDB/messages";
function dataLib(rows:any[],closed=false){
 const request=(result:any)=>{const r:any={result};queueMicrotask(()=>r.onsuccess());return r};
 const store={get:(id:any)=>request(rows.find(r=>r.id===id)),getAll:()=>request(rows),openCursor(){
  let i=0;const r:any={};const step=()=>queueMicrotask(()=>{const row=rows[i++];r.result=row?{primaryKey:row.id,value:row,continue:step}:null;r.onsuccess()});
  step();return r;
 }};
 const db={close(){},objectStoreNames:["messages","sessions","entries","contacts"],transaction:()=>({objectStore:(s:string)=>s==="entries"?{getAll:()=>request([{key:"ai_phone_characters_v1",value:"[]"}])}:s==="contacts"?{openCursor:()=>request(null)}:store})};
 return unit("lib/local-data-fs.ts",{"./data-management/modules":reg,"./idb-open":{openExistingIndexedDb:async()=>({db:closed?null:db,missing:false})}},
 {window:{},indexedDB:{}});
}
function retracted(){
 const {sid}=newChar();const m=chat.pushChatMessage({sessionId:sid,role:"user",content:"收回地址甲"});chat.retractChatMessage(m.id);
 const row=chat.loadChatMessages(sid).find(x=>x.id===m.id)!;assert.ok(row.retractedUnseen&&row.isRetracted);return row;
}
test("SET173 模擬群聊請求讀取時不應回傳私聊中未讀收回的內容",async()=>{
 toolbox();const row=retracted();const result=await tools(dataLib([row])).call("讀取資料檔案",{path,fields:["id","content"]},"group_chat");
 assert.ok(result.success);assert.ok(!result.data.includes("收回地址甲"));
});
test("SET174 未讀收回後搜尋不應再命中原文",async()=>{
 const row=retracted();const v=await dataLib([row]).searchLocalDataRecords({path,query:"收回地址甲",fields:["id"]});assert.equal(v.results.length,0);
});
test("SET175 搜尋指定只要 ID 不能把全文放進預覽",async()=>{
 const v=await dataLib([msg]).searchLocalDataRecords({path,query:"",fields:["id"]});assert.deepEqual(v.results[0].value,{id:"m"});assert.ok(!JSON.stringify(v).includes("私聊文字"));
});
test("SET176 比指定數量多一筆時，搜尋下一頁不可空",async()=>{
 const v=await dataLib(sample.messages).searchLocalDataRecords({path,query:"",limit:1});assert.equal(v.nextOffset,1);
});
test("SET177 超過 200 筆仍能偏移查詢",async()=>{
 const rows=Array.from({length:201},(_,i)=>({id:String(i)}));const v=await dataLib(rows).searchLocalDataRecords({path,query:"",limit:1,offset:200});assert.equal(v.results[0]?.value.id,"200");
});
test("SET178 剛好讀完一頁不應有空的下一頁",async()=>{
 const v=await dataLib(sample.messages).readLocalDataFile({path,limit:2});assert.equal(v.nextOffset,null);
});
test("SET179 清單傳回的數字字串 ID 必須可用",async()=>{
 const fs=dataLib([{id:"007"},{id:"12"}]);const v=await fs.listLocalDataDirectory({path});const key=v.entries[1].key;
 const record=await fs.readLocalDataRecord({path,key}).catch((err:any)=>({reason:err.message}));assert.equal(record.value?.id,"12");
});
test("SET180 搜尋資料庫開啟失敗應回報",async()=>{
 await assert.rejects(()=>dataLib([msg],true).searchLocalDataRecords({path,query:"私聊"}));
});
test("SET181 清單根目錄遵守 limit 與 offset",async()=>{
 const v=await dataLib([]).listLocalDataDirectory({path:"/",limit:1,offset:1});assert.deepEqual(v.entries.map((e:any)=>e.name),[reg.DATA_MODULES[1].id]);
});
test("SET182 工具回傳超過 12000 字仍應是可解析資料",async()=>{
 toolbox();const rows=Array.from({length:100},(_,i)=>({id:"s"+i,lastMessagePreview:"文".repeat(90)}));const v=await tools(dataLib(rows)).call("讀取資料檔案",JSON.parse(flows[1].steps[0].argsTemplate!));
 assert.ok(v.success);assert.doesNotThrow(()=>JSON.parse(v.data));
});
test("SET183 查聊天列表資料太多時不該成功回報沒有會話",async()=>{
 toolbox();const rows=Array.from({length:100},(_,i)=>({id:"s"+i,lastMessagePreview:"文".repeat(90)}));const v=await tools(dataLib(rows)).call(flows[1].name,{limit:1});
 assert.ok(v.success,v.error);assert.ok(!v.data.includes("0/0"),v.data);
});
test("對照 一般訊息、下一頁、多頁首尾、內建流程文字更短時仍找得到會話",async()=>{
 toolbox();const fs=dataLib(sample.messages);const res=await fs.readLocalDataFile({path,limit:1});assert.equal(res.nextOffset,1);
 assert.equal((await fs.readLocalDataFile({path,limit:1,offset:1})).records[0].value.id,"n");assert.equal((await fs.searchLocalDataRecords({path,query:"私聊"})).results.length,1);
 const v=await tools(dataLib([room])).call(flows[1].name,{limit:1});assert.ok(v.success,v.error);assert.ok(v.data.includes("小明"),v.data);
});
