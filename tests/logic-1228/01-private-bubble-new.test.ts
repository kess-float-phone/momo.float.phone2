import * as digits from "../../lib/number-draft"; import {newChar} from "../memory/helpers/memory-kit";
import * as qa0 from "../../lib/generated-image-retry";
const modulesForReview:Record<string,any>={"./generated-image-retry":qa0,"@/lib/generated-image-retry":qa0};
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as chat from "../../lib/chat-storage";
import * as money from "../../lib/chat-money";
import * as wallet from "../../lib/wallet-storage";
import * as parser from "../../lib/rich-message-parser";
import * as order from "../../lib/shopping-payment-request";
import {localFn} from "./extract";

const file="components/chat/message-bubble.tsx";
const js=ts.transpileModule(readFileSync(file,"utf8"),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,
  module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const noop=()=>{}, tick=()=>new Promise(r=>setImmediate(r));
const jsx=(type:any,props:any)=>({type,props});
type Env=Record<string,any>;
// 只把模組內層元件也傳回給測試。hooks 依序存放，切換 props 後再執行變動的 effects。
function bubbles(inject:Env={}){
  const slots:any[]=[],effects:any[]=[];
  let i=0;
  const react={
    memo:(f:any,eq:any)=>Object.assign(f,{eq}),useRef:(current:any)=>slots[i++]??={current},
    useCallback:(f:any)=>f,
    useState:(init:any)=>{
      const k=i++;
      if(!(k in slots))slots[k]=typeof init==="function"?init():init;
      return [slots[k],(x:any)=>slots[k]=typeof x==="function"?x(slots[k]):x];
    },
    useMemo:(f:any,d:any[])=>{
      const k=i++;
      if(!slots[k]||d.some((v,j)=>v!==slots[k].d[j]))slots[k]={d,x:f()};
      return slots[k].x;
    },
    useEffect:(f:any,d:any[])=>{
      const k=i++;
      if(!slots[k]||d.some((v,j)=>v!==slots[k].d[j]))effects.push(()=>{slots[k]?.end?.();slots[k]={d,end:f()}});
    }
  };
  const mods:Env={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},"@/lib/chat-storage":chat,
    "@/lib/chat-money":money,"@/lib/wallet-storage":wallet,"@/lib/shopping-payment-request":order,
    "@/lib/rich-message-parser":parser,"@/lib/currency":{resolveSessionCurrency:()=>({symbol:"$"})},
    "@/lib/image-generation-service":{hasCharacterReferenceImage:()=>false},
    "@/lib/bilingual-text":{splitBilingualText:()=>null},"@/lib/voice-emotion":{detectSpeechEmotion:()=>"neutral"},...inject};
  const out:Env={};
  Function("exports","require",js+"\nObject.assign(exports,{QuoteBubble,DiceBubble,CharAvatarFallbackInline,ImageBubble,MediaFileBubble,StickerBubble,AppCardBubble,PaymentRequestBubble,VoiceMessageBubble});")(out,(id:string)=>mods[id]??modulesForReview[id]??{});
  return {...out,unmount:()=>{for(const s of slots)s?.end?.();slots.length=0},render:(name:string,props:Env)=>{
    i=0;const root=out[name](props);
    effects.splice(0).forEach(f=>f());
    return root;
  }} as Env;
}
function walk(n:any):any[]{
  if(Array.isArray(n))return n.flatMap(walk);
  if(n?.props)return [n,...walk(n.props.children)];
  return typeof n==="string"?[n]:[];
}
const text=(root:any)=>walk(root).filter(x=>typeof x==="string").join("");
function press(root:any,label:string){
  const button=walk(root).find(n=>n.type==="button"&&n.props.children===label);
  if(!button)throw Error("找不到 "+label);
  if(!button.props.disabled)button.props.onClick({stopPropagation:noop});
}
function bill(raw="[代付請求:25:茶]"){
  const {sid}=newChar();
  wallet.saveWalletState({...wallet.createDefaultWalletState(),balance:100,transactions:[]});
  const part=parser.parseAIResponse(raw,[]).parts[0];
  const msg=chat.pushChatMessage({...part,sessionId:sid,role:"assistant"});
  const ui=bubbles();
  const read=()=>chat.loadChatMessages(sid).find(m=>m.id===msg.id);
  let notified=0;
  const show=(m=msg)=>ui.render("MediaDetailModal",{msg:m,userName:"安",onClose:noop,onAccept:()=>notified++});
  const state=()=>{
    const w=wallet.loadWalletState();
    return [w.balance,w.transactions.length,read()?.mediaData?.status,notified];
  };
  return {msg,show,state,read,ui};
}
test("對照 待付 25 從 100 扣到 75，重開不再有付款鍵",()=>{
  const b=bill();press(b.show(),"幫TA代付");
  assert.deepEqual(b.state(),[75,1,"paid",1]);
  assert.ok(!text(b.show(b.read())).includes("幫TA代付"));
});
test("對照 餘額不足不會變成功，並有提示",()=>{
  const b=bill("[代付請求:101:茶]");
  press(b.show(),"幫TA代付");
  assert.deepEqual(b.state(),[100,0,"pending",0]);
  assert.match(text(b.show()),/餘額不足/);
});
test("P103 同單兩個尚未刷新的代付視窗只應扣一次",()=>{
  const b=bill(),a=b.show(),other=b.show();
  press(a,"幫TA代付");press(other,"幫TA代付");
  assert.deepEqual(b.state(),[75,1,"paid",1]);
});
test("P104 刪除後留下的代付視窗不能繼續扣款",()=>{
  const b=bill(),modal=b.show();
  chat.deleteChatMessage(b.msg.id);press(modal,"幫TA代付");
  assert.deepEqual(b.state(),[100,0,undefined,0]);
});
test("P105 已付後再由舊視窗拒絕，不能改成已拒絕",()=>{
  const b=bill(),a=b.show(),other=b.show();
  press(a,"幫TA代付");press(other,"拒絕");
  assert.deepEqual(b.state(),[75,1,"paid",1]);
});
test("P106 代付顯示金額與實扣應一致",()=>{
  const b=bill("[代付請求:2.675:茶]");
  const modal=b.show(),label=walk(modal).find(x=>x.props?.className==="media-modal-amount");
  press(modal,"幫TA代付");
  const charge=wallet.loadWalletState().transactions[0];
  assert.ok(!charge||text(label)==="$"+(-charge.amount).toFixed(2),text(label)+" / "+charge?.amount);
});
test("P107 代付卡已取消，明細也應有一致標示",()=>{
  const b=bill();chat.updateMessageMediaData(b.msg.id,{...b.msg.mediaData,status:"canceled"});
  const card=b.ui.render("PaymentRequestBubble",{msg:b.read(),onShowDetail:noop});
  assert.equal(card.props.status,"已取消");
  assert.match(text(b.show(b.read())),/已取消/);
});
test("P108 入帳被拒不能留下一張已收款的卡",()=>{
  const parts=parser.parseAIResponse("[轉帳:0.001:茶]",[]).parts;
  if (!parts.some(x=>x.mediaType==="transfer")) {
    assert.deepEqual(parts,[]); // 新版在解析階段就拒絕 0.001
    return;
  }
  const b=bill("[轉帳:0.001:茶]");
  const credit=localFn("components/chat/chat-room.tsx","creditIncomingMoneyMessage",{...digits,userIdentity:{name:"安"},
    creditWalletBalance:wallet.creditWalletBalance,updateMessageMediaData:chat.updateMessageMediaData,recordCharMoney:noop,
    session:{isGroup:false,contactId:"c"}});
  const modal=b.ui.render("MediaDetailModal",{msg:b.msg,userName:"安",onClose:noop,onAccept:(m:any,_s:string,action:string)=>credit(m,action)});
  press(modal,"收款");
  assert.deepEqual(b.state().slice(0,3),[100,0,"pending"]);
});
function quote(action:"edit"|"retract"){
  const {sid}=newChar();
  const first=chat.pushChatMessage({sessionId:sid,role:"user",content:"不該再看到"});
  const m=chat.pushChatMessage({sessionId:sid,role:"user",content:"回覆",mediaType:"quote",mediaData:{quoteMessageId:first.id,quotePreview:first.content}});
  const before=structuredClone(m);
  if(action==="edit")chat.editChatMessage(first.id,"新句");else money.retractMessage(first);
  const after=chat.loadChatMessages(sid).find(x=>x.id===m.id)!;
  const ui=bubbles();
  const skip=ui.MessageBubble.eq({msg:before},{msg:after});
  return [after.mediaData?.quotePreview,text(ui.render("QuoteBubble",{msg:skip?before:after}))];
}
test("P109 原訊息收回，已掛載的引用框必須更新",()=>assert.deepEqual(quote("retract"),["已撤回的訊息","已撤回的訊息"]));
test("P110 原訊息編輯，已掛載的引用框必須更新",()=>assert.deepEqual(quote("edit"),["新句","新句"]));
test("P111 名片沒有頭像時不能顯示半個表情",()=>{
  const first=text(bubbles().render("CharAvatarFallbackInline",{name:"😀安"}));
  assert.equal(first,"😀");
});
test("P112 非整數的骰子資料不能讓訊息列拋出例外",()=>{
  const ui=bubbles();
  assert.doesNotThrow(()=>ui.render("DiceBubble",{msg:{createdAt:new Date().toISOString(),mediaData:{diceFace:1.5}}}));
});
test("P113 未來的骰子紀錄不屬於剛擲出的六秒",()=>{
  const root=bubbles().render("DiceBubble",{msg:{createdAt:new Date(Date.now()+86400000).toISOString(),mediaData:{diceFace:1}}});
  assert.equal(walk(root).some(n=>n.props&&"data-rolling" in n.props),false);
});
test("P114 外層卡片禁止開啟，內層也不應顯示可按的無效按鈕",()=>{
  const ui=bubbles();
  const root=ui.render("AppCardBubble",{msg:{mediaData:{appId:"a",appCardLayout:{openDisabled:true,actions:[{label:"開啟"}]}}}});
  assert.equal(walk(root).find(n=>n.type==="button").props.disabled,true);
});
import * as cache from "../../lib/media-cache-storage";
import {splitBilingualText} from "../../lib/bilingual-text";
function assetUI(){
  return bubbles({"@/lib/media-cache-storage":{...cache,loadMediaObjectUrl:async(id:string)=>{
    if(id.endsWith("err"))throw Error("模擬讀取錯誤");
    return id.endsWith("ok")?"blob:ok":null;
  }}});
}
const image=(mediaUrl:string)=>({msg:{mediaUrl,mediaData:{fileType:"image",label:"圖片",imageGenerationStatus:"pending"}}});
test("P115 圖片換成失效引用，必須拿掉舊的圖",async()=>{
  const ui=assetUI();ui.render("ImageBubble",image("data:A"));
  const props=image("media-store://gone");
  ui.render("ImageBubble",props);await tick();
  const root=ui.render("ImageBubble",props);
  assert.equal(walk(root).find(n=>n.type==="img")?.props.src,undefined);
});
test("P116 從已過期檔案換成有效引用，要解除過期提示",async()=>{
  const ui=assetUI();
  ui.render("MediaFileBubble",image("media-store://gone"));await tick();
  const props=image("media-store://ok");ui.render("MediaFileBubble",props);await tick();
  const root=ui.render("MediaFileBubble",props);
  assert.ok(!text(root).includes("已過期"),text(root));
});
test("P117 已經讀取失敗不能一直顯示載入中",async()=>{
  const ui=assetUI(),props=image("media-store://err");
  ui.render("MediaFileBubble",props);await tick();
  assert.doesNotMatch(text(ui.render("MediaFileBubble",props)),/載入中/);
});
test("P118 同次生圖離開並重掛仍顯示進度，沒有運轉的舊 pending 除外",async()=>{
  const item={...image("data:A").msg,id:"reopen",sessionId:"one",mediaType:"media_file"};
  const js=ts.transpileModule(readFileSync("lib/generated-image-retry.ts","utf8"),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  }).outputText;
  const retry:any={};
  let finish!:()=>void;
  const wait=new Promise<void>(resolve=>{finish=resolve});
  const modules:Env={
    "./chat-storage":{updateChatMessage:()=>null},
    "./settings-storage":{loadBindingConfig:()=>({})},
    "./image-generation-service":{generateImageFromConfiguredApi:async()=>{await wait;throw Error("離線")}}
  };
  Function("exports","require",js)(retry,(id:string)=>modules[id]??{});
  const render=()=>text(bubbles({"@/lib/generated-image-retry":retry,"@/lib/media-cache-storage":cache}).render("MediaFileBubble",{msg:item}));
  assert.doesNotMatch(render(),/生成中/);
  const pending=retry.generateAndApplyChatGeneratedImage(item);
  const during=render(),remounted=render();
  finish();await assert.rejects(pending,/離線/);
  assert.match(during,/生成中/);assert.match(remounted,/生成中/);
  assert.doesNotMatch(render(),/生成中/);
});
test("P119 已掛載貼圖改標籤，新文字不該搭舊圖",async()=>{
  const ui=bubbles({"@/lib/custom-sticker-storage":{findCustomStickerByName:(_:string,s:string)=>({externalUrl:"local:"+s})},
    "@/lib/sticker-data":{findStickerByName:noop},"./sticker-image":{StickerImage:"sticker"}});
  const sticker=(label:string)=>ui.render("StickerBubble",{characterId:"c",msg:{id:"one",mediaData:{label}}});
  sticker("笑");sticker("笑");sticker("哭");await tick();
  assert.equal(sticker("哭").props.url,"local:哭");
});
test("對照 一行純雙語和兩行雙語可分開",()=>{
  assert.deepEqual(splitBilingualText("Hi|嗨"),{original:"Hi",translated:"嗨"});
  assert.deepEqual(splitBilingualText("Hi|嗨\nBye|再見"),{original:"Hi\nBye",translated:"嗨\n再見"});
});
test("P120 雙語區只有一組翻譯，也要保留下一行未翻譯原文",()=>{
  assert.equal(splitBilingualText("Hi|嗨\nBye")?.original,"Hi\nBye");
});
test("P121 重掛後同一筆語音文字不同，不能把前一版的音訊標為新版",async(t)=>{
  const {sid}=newChar();
  const msg=chat.pushChatMessage({role:"assistant",sessionId:sid,content:"",mediaType:"audio",mediaData:{label:"甲"}});
  const pending=Promise.withResolvers<void>();
  class Reader{result="";onload=()=>{};readAsDataURL(x:string){this.result="test:"+x;this.onload()}}
  class Player{play(){return Promise.resolve()}}
  for(const [key,value] of Object.entries({FileReader:Reader,Audio:Player})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else Reflect.deleteProperty(globalThis,key)});
  }
  const ui=bubbles({"@/lib/tts-service":{resolveVoiceConfig:()=>({}),synthesizeSpeech:async(s:string)=>{await pending.promise;return s}}});
  const labels:string[]=[];
  const play=(m:any)=>ui.render("VoiceMessageBubble",{msg:m,characterId:"c",
    onUpdate:(x:any)=>labels.push(x.mediaData.synthesizedFromText+"="+x.mediaUrl)}).props.onClick();
  play(msg);await tick();ui.unmount();
  chat.updateMessageMediaData(msg.id,{label:"乙"});
  play(chat.loadChatMessages(sid)[0]);pending.resolve();await tick();await tick();
  if(!labels.length)throw Error("no update");assert.ok(!labels.includes("乙=test:甲"),labels.join(","));
});
