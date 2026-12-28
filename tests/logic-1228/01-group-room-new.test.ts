import { newChar } from "../memory/helpers/memory-kit";
import * as plugin from "../../lib/chat-plugin-hooks";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as storage from "../../lib/chat-storage";
import * as money from "../../lib/chat-money";
import * as journal from "../../lib/generation-journal";
import {callNoticeText} from "../../lib/call-notice";
import {nextAtBottom} from "../../components/chat/scroll-hold";

// 讀本機專案的原始 TSX。執行原元件、處理函式、effect 或 JSX 條件，
// 在邊界提供可控制的 hooks、網路回應和下層元件，不連線到服務。
const file=ts.createSourceFile("room.tsx",readFileSync("components/chat/chat-room.tsx","utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const room=(file.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==="ChatRoom") as ts.FunctionDeclaration).body!;
const statements=[...file.statements,...room.statements];
const noop=()=>{}, same=(x:any)=>x, ref=(current:any)=>({current}), call=(fn:any)=>fn();
const jsx=(type:any,props:any)=>({type,props});
const tick=()=>new Promise(r=>setImmediate(r));
const hooks={memo:same,forwardRef:same,useState:(x:any)=>[typeof x==="function"?x():x,noop],useRef:ref,
  useMemo:call,useCallback:same,useEffect:noop,useLayoutEffect:call,useKeptDraft:noop,
  useImperativeHandle:(r:any,init:any)=>r.current=init(),requestAnimationFrame:call};
type Env=Record<string,any>;
function execute(code:string,env:Env={},modules:Env={}) {
  const scope={...hooks,...env};
  const js=ts.transpileModule(code,{fileName:"room.tsx",compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Env={};
  Function(...Object.keys(scope),"exports","require",js)(...Object.values(scope),out,
    (id:string)=>id==="react/jsx-runtime"?{jsx,jsxs:jsx,Fragment:"fragment"}:modules[id]);
  return out;
}
function pick(names:string,env:Env={}) {
  const parts=names.split(" ").map(name=>{
    const s=statements.find(s=>ts.isFunctionDeclaration(s)?s.name?.text===name:
      ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>d.name.getText(file)===name));
    if(!s)throw Error(name);
    return s.getText(file);
  });
  return execute(parts.join("\n")+"\nObject.assign(exports,{"+names.split(" ").join(",")+"});",env);
}
function effect(key:string,env:Env,modules:Env={}) {
  const s=room.statements.find(s=>ts.isExpressionStatement(s)&&s.getText(file).includes(key));
  if(!s)throw Error(key);
  let cleanup:any;
  execute(s.getText(file),{...env,useEffect:(f:any)=>cleanup=f(),useLayoutEffect:(f:any)=>cleanup=f()},modules);
  return ()=>cleanup?.();
}
function expression(prefix:string,env:Env) {
  let code="";
  function visit(node:ts.Node){
    if(ts.isExpression(node)&&node.getText(file).startsWith(prefix)) {code=node.getText(file);return}
    ts.forEachChild(node,visit);
  }
  visit(room);
  if(!code)throw Error(prefix);
  return execute("exports.result=("+code+")",env).result;
}
function walk(node:any):any[]{
  if(Array.isArray(node))return node.flatMap(walk);
  return node?.props?[node,...walk(node.props.children)]:[];
}
function input(offline=false,props:Env={},initial="台ㄅ") {
  const sent:string[]=[];
  const name=offline?"OfflineTextInputBar":"ChatTextInputBar";
  const component=pick(name,{resolveSessionCurrency:()=>({symbol:"$"}),currencyIconFontRatio:()=>1,
    AlertCircle:"alert",Clapperboard:"board",Gift:"gift",MonitorPlay:"play",StickerSearchSuggest:"suggest"})[name];
  const api=ref(null);
  const nodes=walk(component({draftRef:ref(initial),characterId:"c",customPlusActions:[],onClosePanels:noop,
    onSendText:(text:string)=>{sent.push(text);return true},...props},api));
  const ta=nodes.find(n=>n.type==="textarea").props;
  const field=ta.ref.current={value:initial,style:{},scrollHeight:25};
  const press=(key:string)=>{
    const button=nodes.find(n=>n.props["data-key"]===key).props;
    if(button.disabled)throw Error("disabled");
    button.onClick();
  };
  return {sent,ta,field,api,press,nodes};
}
import {groupExtrasOf} from "../../lib/group-extras";
function stop(props:any){
 let n=0;const ui=input(false,{isGroup:true,isGenerating:true,onStopGeneration:()=>n++,...props},"");
 ui.press("send");return n;
}
test("對照 一般群組可以停止生成",()=>assert.equal(stop({}),1));
test("G01 圍觀時可按的停止鍵要有效",()=>assert.equal(stop({isSpectator:true}),1));
test("G02 禁言時可按的停止鍵要有效",()=>assert.equal(stop({muteUntilMs:Date.now()+60000}),1));
function pay(claimer:string,isRetracted:boolean){
 const session={id:newChar().sid,isGroup:true,participantIds:["a","b"]};
 const changes:any[]=[],orders:any[]=[];
 const item=storage.pushChatMessage({sessionId:session.id,content:"",role:"user",isRetracted,mediaType:"payment_request",mediaData:{status:"pending",paymentRequesterName:"我",shoppingOrderId:"ord",paymentRequestId:"req"}});
 const {handleGroupPaymentRequestAction}=pick("getMsgSender handleGroupPaymentRequestAction",{...money,messages:[item],session,groupExtrasOf,userIdentity:{name:"我"},loadChatMessages:()=>[item],
  settleShoppingPaymentRequest:(o:any)=>orders.push(o),updateMessageMediaData:(_:any,x:any)=>changes.push(x.status),
  groupCharacters:[{id:"a",name:"甲"},{id:"b",name:"乙"}],pushChatMessage:same,buildAssistantActionEditMeta:()=>({}),setMessages:noop});
 handleGroupPaymentRequestAction("accept",claimer,"我",[item],claimer==="甲"?"a":undefined);
 return [orders.length,changes];
}
test("對照 群內成員接受有效代付",()=>assert.deepEqual(pay("甲",false),[1,["paid"]]));
test("G03 已收回的群代付不能再送去結算",()=>assert.deepEqual(pay("甲",true),[0,[]]));
test("G04 非群成員不能成為代付人",()=>assert.deepEqual(pay("丙",false),[0,[]]));
function packet(claimer:string){
 const session={id:newChar().sid,isGroup:true,participantIds:["a","b"]},log:any[]=[];
 const item=storage.pushChatMessage({sessionId:session.id,content:"",role:"user",mediaType:"red_packet",mediaData:{status:"pending",amount:20}});
 const {handleGroupMoneyAction}=pick("getMsgSender moneySenderOf moneyEligibleCount handleGroupMoneyAction",{...money,messages:[item],session,groupExtrasOf,userIdentity:{name:"我"},loadChatMessages:()=>[item],
  groupCharacters:[{id:"a",name:"甲"},{id:"b",name:"乙"}],claimRedPacket:(_:any,c:string)=>{log.push(c);return undefined},setMessages:noop});
 handleGroupMoneyAction("red_packet",true,claimer,claimer==="甲"?"a":undefined,"我",[item]);
 return log;
}
test("對照 真正成員可領紅包",()=>assert.deepEqual(packet("甲"),["甲"]));
test("G05 不在群裡的名字不能進入領紅包流程",()=>assert.deepEqual(packet("丙"),[]));
