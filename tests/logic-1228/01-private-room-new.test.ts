import { newChar } from "../memory/helpers/memory-kit";
import * as plugin from "../../lib/chat-plugin-hooks";
import {clipText} from "../../lib/clip-text";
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
  const scope={...hooks,clipText,pluginSendRef:{current:Promise.resolve()},acceptingInviteRef:{current:new Set()},...env};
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
function composing(offline:boolean,key:string){
  const {sent,ta,field,press}=input(offline);
  ta.onCompositionStart();ta.onChange({target:field});press(key);
  return [sent,field.value];
}
test("對照 普通送出鍵在組字期間保留輸入",()=>assert.deepEqual(composing(false,"send"),[[],"台ㄅ"]));
test("P81 組字未結束時星號鍵也要保留草稿",()=>assert.deepEqual(composing(false,"reply"),[[],"台ㄅ"]));
test("P82 線下送出鍵不能把組字中的半成品送出",()=>assert.deepEqual(composing(true,"send"),[[],"台ㄅ"]));
function recover(initial:string){
  const {sid}=newChar(), key="offline:"+sid;
  const {api,field}=input(true,{},initial);
  journal.giveBackInput(key,"上一段");
  const notices:string[]=[];
  const clean=effect("offline-note:",{...journal,offlineMode:true,offlineTextInputRef:api,session:{id:sid},
    OFFLINE_GENERATION_DONE_EVENT:"done",showChatToast:(t:string)=>notices.push(t)});
  clean();
  return [field.value,journal.takeRecoveredInput(key),notices.some(n=>n.includes("放回輸入框"))];
}
test("對照 線下空框可接回上一段",()=>assert.deepEqual(recover(""),["上一段","",true]));
test("P83 線下輸入框已有新稿，不能取走舊稿再誤報已還原",()=>assert.deepEqual(recover("新草稿"),["新草稿","上一段",false]));
test("P84 第一則的慢翻譯不能出現在第二則",async()=>{
  let text:string|null=null,release!:(x:any)=>void;
  const env={reasoningSheetRef:{current:"A"},reasoningTranslating:false,reasoningTranslation:null,setReasoningTranslation:(x:any)=>text=x,
    setReasoningTranslating:noop,setReasoningTranslateError:noop,setReasoningViewMode:noop,
    translateReasoningText:()=>new Promise(r=>release=r)};
  const task=pick("handleTranslateReasoning",{...env,reasoningSheetText:"A"}).handleTranslateReasoning();
  env.reasoningSheetRef.current="B";effect("setReasoningTranslation(null)",{...env,reasoningSheetText:"B"});
  release({content:"甲"});await task;
  assert.equal(text,null);
});
async function photo(race:boolean){
  let url=null,loading=false,release!:(s:string|null)=>void;
  const modules={"@/lib/chat-asset-storage":{getChatImageFromIndexedDB:()=>new Promise(r=>release=r)}};
  const show=(key:string)=>effect("getChatImageFromIndexedDB",{effectiveBackgroundImage:key,
    setBgImageResolved:(v:any)=>url=v,setBgLoading:(v:boolean)=>loading=v},modules);
  show("data:A")();
  const clear=show("ID"); await tick();
  if(race){clear();show("data:B");}
  release(race?"data:ID":null);await tick();
  return [url,loading];
}
test("P85 晚回的舊桌布不能覆蓋剛換的桌布",async()=>assert.deepEqual(await photo(true),["data:B",false]));
test("P86 新桌布遺失時不能繼續顯示舊圖",async()=>assert.deepEqual(await photo(false),[null,false]));
function scroll(top:number){
  const el={scrollHeight:3000,scrollTop:top,clientHeight:500};
  const bottom=nextAtBottom(true,2500,top,2500-top,true);
  effect("displayMessages.length > prevMsgCountRef.current",{scrollRef:ref(el),loadMoreAnchorRef:ref(null),
    loadMoreScrollRestoreRef:ref(null),prevMsgCountRef:ref(2),pendingSearchJumpRef:ref(null),needsInitialScrollRef:ref(false),
    isNearBottomRef:ref(bottom),displayMessages:[{},{},{role:"assistant"}],flashMessageHighlight:noop,restoreScrollAnchor:noop,watchLoadMoreAnchorImages:noop});
  return [bottom,el.scrollTop];
}
test("對照 已在底部會要求捲到最新訊息",()=>assert.deepEqual(scroll(2500),[true,3000]));
test("P87 正在閱讀舊訊息時新回覆不能強制捲到底",()=>assert.deepEqual(scroll(200),[false,200]));
function thread(extra:Env={}) {
  const {id,sid}=newChar();
  const env={...storage,...money,session:{id:sid,contactId:id},character:{id,name:"小安"},userIdentity:{name:"安"},
    isRevealing:()=>false,activeGenerationRuns:new Map(),isBackgroundReplyGenerating:()=>false,tellReopenedRoom:noop,startReveal:()=>({skip:new AbortController().signal,wait:noop,end:noop}),isGenerating:false,setMessages:noop,showChatToast:noop,setActiveMessageId:noop,recordCharMoneyAction:noop,
    ensureGroupSpeakPermission:()=>true,setPendingGenerate:noop,setQuotingMessage:noop,cancelFollowUp:noop,quotingMessage:null,
    getChatPluginHookBus:()=>({hasHandlers:()=>false}),isDiceOnlyMessage:()=>false,...extra};
  const send=(content:string,fields:Env={})=>storage.pushChatMessage({sessionId:sid,role:"user",content,...fields});
  return {sid,env,send,log:()=>storage.loadChatMessages(sid)};
}
test("P88 前景接受轉帳不能領到請求送出後才進來的一筆",()=>{
  const {env,send,log}=thread();
  const transfer=(amount:number)=>send("",{mediaType:"transfer",mediaData:{status:"pending",amount}});
  transfer(1);
  const {handleAIMediaAction}=pick("buildAssistantActionEditMeta handleAIMediaAction",{...env,messages:log()});
  const later=transfer(300);
  handleAIMediaAction("accept_transfer","小安","安");
  assert.equal(log().find(m=>m.id===later.id)?.mediaData?.status,"pending");
});
test("P89 語音先轉文字再收回，展開的逐字稿也應隱藏",()=>{
  const {env,send,log}=thread();
  const voice=send("",{mediaType:"audio",mediaData:{label:"私密語音"}});
  const voiceTextIds=new Set([voice.id]);
  pick("handleRetractMessage",env).handleRetractMessage(voice.id);
  const msg=log()[0];
  if(!msg.isRetracted)throw Error("retraction failed");
  const node=expression('renderMsg.mediaType === "audio" && voiceTextIds.has(',{...env,msg,renderMsg:msg,voiceTextIds,
    ...pick("CALL_SYS_RE isCallSysMsg ACTION_MEDIA_TYPES uiRole"),BilingualTextBlock:"text",renderDisplayText:same});
  assert.deepEqual(walk(node).filter(n=>n.type==="text").map(n=>n.props.text),[]);
});
function callRows(){
  const {env,send,log}=thread();
  const left=send("前");
  send("[我向小安發起了語音通話]");
  const hidden=send("不能再看見");
  send("[我結束通話了語音通話]");
  const right=send("後");
  money.retractMessage(hidden);
  const projectedMessages=log();
  const scope={...env,...pick("CALL_SYS_RE isCallSysMsg ACTION_MEDIA_TYPES uiRole"),projectedMessages,
    getMessageDisplayContent:(m:any)=>m.content,isTransientMessage:()=>false,normalizeTextBubbleContent:same,selectedMessageIds:new Set([left.id,right.id])};
  const extracted=pick("CHAT_VISUAL_MEDIA_TYPES isChatVisualMedia getChatFlowVisibleContent isHiddenChatFlowMessage voiceCallGroups getSelectableStoredMessageId visibleSelectableMessageIds multiDeleteTargetIds",scope);
  if(extracted.voiceCallGroups.groups.length!==1)throw Error("call fixture");
  return {...scope,...extracted,groupMessages:projectedMessages.slice(1,4)};
}
test("P90 展開通話紀錄不能重新看到已收回文字",()=>{
  const rows=callRows();
  const nodes=expression("groupMessages.map((gMsg)",{...rows,renderDisplayText:same,formatSysMsgForUI:same,
    handleMessagePointerCancel:noop,activeMessageId:null,Fragment:"frag",BilingualTextBlock:"text"});
  assert.ok(!walk(nodes).some(n=>n.props.text==="不能再看見"));
});
test("P91 只選通話前後兩則不應連展開可讀的通話一起選進去",()=>{
  const rows=callRows();
  assert.deepEqual(rows.multiDeleteTargetIds,[...rows.selectedMessageIds]);
});
test("P92 使用者名字是角色名的一部分，不能改掉角色名",()=>{
  const {env}=thread();
  const {formatSysMsgForUI}=pick("formatSysMsgForUI",{...env,callNoticeText});
  assert.equal(formatSysMsgForUI("[我向小安發起了語音通話]"),"你向小安發起了語音通話");
});
function inviteCase(isGenerating:boolean){
  const created:string[]=[],notices:string[]=[];
  const {env,send,log}=thread({isGenerating,showChatToast:(s:string)=>notices.push(s),hydrateStoryStorage:async()=>{},
    loadStorySessionsForOwner:()=>[{id:"main"}],createOrGetStorySession:(_:any,x:any)=>{created.push(x.branchId);return {id:x.branchId}},
    updateStorySession:noop,saveStoryLaunchTarget:noop,window:new EventTarget()});
  const invite=send("",{role:"assistant",mediaType:"meeting_invite",mediaData:{meetingInviteStatus:"pending"}});
  const {handleMeetingInviteAction}=pick("handleSendText handleMeetingInviteAction",env);
  return {act:(action:string)=>handleMeetingInviteAction(invite,action),created,log,notices};
}
test("P93 劇情載入中連按同意不能開兩個分線",async()=>{
  const c=inviteCase(false);
  await Promise.all([c.act("accept"),c.act("accept")]);
  assert.equal(c.created.length,1);
});
test("P94 忙碌中拒絕見面沒有發出去，不能鎖掉邀請",async()=>{
  const c=inviteCase(true);await c.act("decline");
  assert.deepEqual([c.log()[0].mediaData?.meetingInviteStatus,c.log().length,c.notices],["pending",1,["請先等待對方回覆"]]);
});
test("P95 按下傳送後外掛取消，應還能拿回原稿",async(t)=>{
  t.after(plugin.getChatPluginHookBus().registerTransform("qa","user.beforeSend",(x:any)=>({...x,cancelled:true})));
  const {env,log}=thread({...plugin});
  const ui=input(false,{onSendText:pick("handleSendText",env).handleSendText},"要保留的字");
  ui.press("send");await tick();
  assert.deepEqual([log().length,ui.field.value],[0,"要保留的字"]);
});
test("P96 新訊息比慢外掛先完成也要照發送順序",async(t)=>{
  const {promise,resolve}=Promise.withResolvers<void>();
  t.after(plugin.getChatPluginHookBus().registerTransform("qa","user.beforeSend",async(x:any)=>{if(x.text==="甲")await promise;return x}));
  const {env,log}=thread({...plugin});
  const {handleSendText}=pick("handleSendText",env);
  handleSendText("甲");handleSendText("乙");await tick();resolve();await tick();
  assert.deepEqual(log().map(m=>m.content),["甲","乙"]);
});
test("P97 引用截到表情中間時仍需正確的 Unicode",()=>{
  const {send,env,log}=thread();
  const quoted=send("a".repeat(49)+"😀");
  pick("handleSendText",{...env,quotingMessage:quoted}).handleSendText("回覆");
  assert.equal(log()[1].mediaData!.quotePreview!.isWellFormed(),true);
});
test("P98 刪除以下等待雲端時收到的新訊息不在確認範圍內",async()=>{
  const {env,send,log}=thread();
  const first=send("刪我");
  const {promise,resolve}=Promise.withResolvers<void>();
  let preview:any[]=[];
  pick("runDeleteMessagesFrom",{...env,syncMessagesFromStorage:noop,deleteWeixinCloudBeforeLocal:async(rows:any[],local:any)=>{
    preview=rows;await promise;await local();
  }}).runDeleteMessagesFrom(first.id);
  send("新到");resolve();await tick();
  assert.deepEqual([preview.map(m=>m.content),log().map(m=>m.content)],[["刪我"],["新到"]]);
});
import {parseAIResponse} from "../../lib/rich-message-parser";
function foreground(){
  const {env,send,log}=thread();
  const calls:string[]=[];
  const {splitAndSaveAIMessages}=pick("CALL_SYS_RE canCarryFoldedPanel regenerateVoiceMessageLabel buildAssistantActionEditMeta handleAIMediaAction splitAndSaveAIMessages",
    {...env,messages:log(),parseAIResponse,throwIfGenerationStopped:noop,requestAutoScheduleSoon:noop,isRepeatedInnerThought:()=>false,
     stripInvalidStickerParts:same,customStatusActive:false,buildAssistantMessageDraft:(_:any,d:any)=>d,
     isPendingChatGeneratedImageMessage:()=>false,window:{setTimeout,clearTimeout},VOICE_REGEN_TIMEOUT_MS:10000,
     generateChatCompletion:async(_:any,h:any,o:any)=>{calls.push(JSON.stringify([h,o.appTags]));return "口語版"},
     extractVoiceSpokenText:same,noticeText:same,dispatchChatMessageNotice:noop,sendBrowserNotification:noop});
  return {calls,send,log,env,save:(s:string)=>splitAndSaveAIMessages(s,{instantReveal:true})};
}
test("P99 前景靜默更新只有焦慮值歸零也要留下快照",async()=>{
  const c=foreground();
  const result=await c.save("[焦慮值:0]");
  if(result.stateValues[0]?.value!==0)throw Error("fixture");
  assert.deepEqual(storage.getLatestCharacterStateValues(c.env.session.contactId),result.stateValues);
});
test("P100 不同語音的口語重寫要各帶本來那句話",async()=>{
  const c=foreground();c.send("兩件事呢？");
  await c.save("[語音條:早上買花]\n\n[語音條:晚上看海]");
  if(c.calls.length!==2)throw Error("expected two voice requests");
  assert.deepEqual(c.calls.map((x,i)=>x.includes(["早上買花","晚上看海"][i])),[true,true]);
});
test("P101 沒有待收轉帳時拒收指令不該排另一個回合",async()=>{
  const c=foreground();
  const result=await c.save("[拒收轉帳]");
  assert.deepEqual([c.log().length,result.hasDecline],[0,false]);
});
test("P102 生成中選擇聯想貼圖傳送被擋，搜尋草稿應保留",()=>{
  const {env,log}=thread({isGenerating:true});
  const {sendRichMessage}=pick("sendRichMessage",env);
  const onSendSticker=expression('(name, url) => { setShowStickerPanel(false); sendRichMessage(',{setShowStickerPanel:noop,sendRichMessage});
  const ui=input(false,{isGenerating:true,onSendSticker},"晚安");
  ui.nodes.find(n=>n.type==="suggest").props.onSend("晚安","local");
  assert.deepEqual([log().length,ui.field.value],[0,"晚安"]);
});
