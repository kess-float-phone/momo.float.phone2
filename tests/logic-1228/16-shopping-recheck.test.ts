import "fake-indexeddb/auto";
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
import * as chat from "../../lib/chat-storage";
import * as db from "../../lib/shopping-storage";
import * as e from "../../lib/shopping-engine";
import * as pay from "../../lib/shopping-payment-request";
import * as money from "../../lib/chat-money";
import * as cw from "../../lib/char-wallet";
import * as prices from "../../lib/shopping-price-display";
import * as currency from "../../lib/shopping-currency";
import * as w from "../../lib/wallet-storage";
import * as multi from "../../lib/bilingual-text";
import * as gifts from "../../lib/shopping-gift-utils";
import {localFn} from "./extract";
const app="components/shopping/shopping-app.tsx",room="components/chat/chat-room.tsx";
const art=unit("components/shopping/shopping-art.ts",{"@/lib/shopping-engine":e});
const a=(id="a",price="NT$10",qty="× 1")=>({id,title:"禮物"+id,priceLabel:price,merchantLabel:"商家",subtitle:"藍色",detail:"商品",previewIcon:"🎁",tone:"mist" as const,tagLabel:"商品",quantityLabel:qty});
const read=db.loadShoppingState,base=db.createDefaultShoppingState;
const order=(id="o",over:any={})=>({id,items:[a()],totalLabel:"¥10",summary:"禮物",merchantLabel:"商家",note:"訂單",statusLabel:"待代付",timeLabel:"12/31 11:11",paymentStatus:"payment_requested",paymentRequestId:"r"+id,payerCharacterId:"A",payerCharacterName:"同名",...over});
const content=(x:any):string=>Array.isArray(x)?x.map(content).join(""):x?.props?content(x.props.children):typeof x==="string"||typeof x==="number"?String(x):"";
const state=(over:any={})=>db.saveShoppingState({...base(),...over});
const event={stopPropagation(){},preventDefault(){},currentTarget:{closest(){return null}}};
const all=()=>w.loadWalletState();
function rig(cartItems=[a()],o:any={}){
  state({cartItems,...o.initial});w.saveWalletState({...w.createDefaultWalletState(),balance:o.balance??1000});
  const chars=[{id:"A",name:"同名"},{id:"B",name:"同名"}],sent:any[]=[];
  const log={createOrGetSession:(id:string)=>({id}),pushChatMessage:(m:any)=>sent.push(m)};
  const m=mount(app,"ShoppingApp",{
    "@/lib/gone":{isCharacterGone:(id:string)=>!(o.characters?.loadCharacters()??chars).some((x:any)=>x.id===id)},"@/lib/shopping-storage":{...db,...o.storage},"@/lib/shopping-payment-request":pay,"@/lib/shopping-engine":{...e,...o.engine},
    "@/lib/wallet-storage":w,"@/lib/chat-storage":o.chat??log,"@/lib/character-storage":o.characters??{loadCharacters:()=>chars.slice()},"@/lib/character-view":cv,
    "@/lib/shopping-currency":currency,"@/lib/shopping-price-display":prices,"@/lib/bilingual-text":multi,
    "@/components/checkphone/checkphone-bilingual-text":{normalizeCheckPhoneText:multi.normalizeBilingualTextInput},
    "@/components/shopping/shopping-art":art
  },{setTimeout:()=>0,clearTimeout(){},window:new Proxy(window,{get:(obj:any,k)=>k==="setInterval"?()=>0:k==="clearInterval"?()=>{}:typeof obj[k]==="function"?obj[k].bind(obj):obj[k]})});
  const view=(visible=true)=>{const n=m.render({visible,onClose(){}});function visit(x:any){if(Array.isArray(x))x.forEach(visit);else if(x?.props){n.push(x);visit(x.props.children)}}
    for(const x of [...n])if(x.props.onBack){visit(x.props.footer);visit(x.props.rightAction)}return n};
  view();
  const btn=(s:string)=>view().find(x=>x.type==="button"&&content(x).trim()===s)?.props;
  const click=(s:string)=>{const b=btn(s);if(!b||b.disabled)throw Error("按不到 "+s);b.onClick(event)};
  const cl=(s:string)=>cls(view(),s),label=(s:string)=>aria(view(),s);
  const tab=(i:number)=>cl("shop-nav").children[i].props.onClick();
  const clear=()=>{label("更多").onClick();click("清空購物痕跡");view().find(x=>x.props.confirmLabel==="確認清空")!.props.onConfirm()};
  const ask=()=>{tab(2);click("請TA代付");click("傳送請求")};
  const buy=()=>{tab(2);click("結帳");click("確認付款")};
  const settings=()=>{label("更多").onClick();click("購物設定")};
  const search=(q:string)=>{label("搜尋商品").onChange({target:{value:q}});return cl("shop-search").onSubmit(event)};
  return {view,btn,click,cl,label,tab,clear,ask,buy,settings,search,chars,sent,close:m.close};
}
test("SO01 代付請求編號錯誤仍以訂單編號入帳",()=>{
  state({orders:[order()]});assert.equal(pay.settleShoppingPaymentRequest({orderId:"o",requestId:"old",accepted:true}),null);
});
test("SO02 訂單錯但請求相同，仍拒絕了正確的代付",()=>{
  state({orders:[order()]});assert.equal(pay.settleShoppingPaymentRequest({orderId:"wrong",requestId:"ro",accepted:false}),null);
});
test("SO03 同名不同角色可接手非自己的代付",()=>{
  state({orders:[order()]});assert.equal(pay.settleShoppingPaymentRequest({orderId:"o",requestId:"ro",accepted:true,payerCharacterId:"B",payerCharacterName:"同名"}),null);
});
test("SO04 自付後沒有 paid_by_user",()=>{
  const r=rig();r.buy();assert.equal(all().balance,990);assert.equal(read().orders[0].paymentStatus,"paid_by_user");
});
test("SO05 已扣款的自付單被代付拒絕改寫",()=>{
  const r=rig();r.buy();const before=read().orders[0];assert.ok(before.paidAt);pay.settleShoppingPaymentRequest({orderId:before.id,accepted:false});
  assert.notEqual(read().orders[0].paymentStatus,"payment_declined");
});
test("SO06 待代付時詳情已標示實付",()=>{
  const r=rig();r.ask();assert.equal(all().balance,1000);assert.doesNotMatch(content(r.cl("shop-total").children),/實付金額NT\$10/);
});
test("SO07 拒絕後仍顯示實付金額",()=>{
  const r=rig();r.ask();pay.settleShoppingPaymentRequest({orderId:read().orders[0].id,accepted:false});assert.equal(read().orders[0].statusLabel,"已拒絕代付");
  assert.doesNotMatch(content(r.cl("shop-total").children),/實付金額NT\$10/);
});
test("SO08 三件同商品只報一件",()=>{
  const r=rig([a("a","NT$10","× 3")]);r.buy();assert.equal(all().balance,970);
  const row=r.view().find(x=>x.props.className==="shop-line"&&content(x).startsWith("商品總數"));assert.equal(content(row),"商品總數3");
});
test("SO09 數量 51 可結帳但只能送 50 份",()=>{
  const r=rig([a("a","NT$1","× 50")]);r.tab(2);r.label("增加數量").onClick(event);r.buy();assert.equal(all().balance,949);
  assert.equal(gifts.loadDeliveredShoppingGifts({nowMs:Date.now()+8*86400000,includeSent:true}).length,51);
});
test("SO10 點兩下同一個確認付款回呼扣兩次",()=>{
  const r=rig();r.tab(2);r.click("結帳");const b=r.btn("確認付款");b.onClick();b.onClick();assert.equal(all().balance,990);
});
test("SO11 代付回呼重入發了兩張卡片",()=>{
  const r=rig();r.tab(2);r.click("請TA代付");const b=r.btn("傳送請求");b.onClick();b.onClick();assert.equal(r.sent.length,1);
});
test("SO12 未定價商品可夾帶結帳",()=>{
  const r=rig([a(),a("b","價格洽詢")]);r.buy();assert.equal(read().orders.length,0);
});
test("SO13 負價格抵掉正價格",()=>{
  const r=rig([a(),a("b","NT$-8")]);r.buy();assert.equal(all().balance,1000);
});
test("SO14 全零價格也可請代付",()=>{
  const r=rig([a("a","0")]);r.ask();assert.equal(r.sent.length,0);
});
test("SO15 全負價格會發出負的代付卡",()=>{
  const r=rig([a("a","NT$-3")]);r.ask();assert.ok(!r.sent.length||r.sent[0].mediaData.amount>0);
});
test("SO16 金額與送給角色的數量不一致",()=>{
  const r=rig([a(),a("b","NT$50","x0")]);r.ask();assert.equal(r.sent[0].mediaData.amount,10);assert.equal(r.sent[0].mediaData.paymentRequestItems[1].quantityLabel,"x0");
});
test("SO17 代付對象刪除後仍可送出舊人",()=>{
  const r=rig();r.tab(2);r.click("請TA代付");r.chars.shift();r.click("傳送請求");assert.equal(r.sent.length,0);
});
test("SO18 寫訂單出錯時已扣款卻沒訂單",()=>{
  const r=rig([a()],{storage:{saveShoppingState:()=>{throw Error("寫入失敗")}}});assert.throws(()=>r.buy(),/寫入失敗/);assert.equal(read().orders.length,0);assert.equal(all().balance,1000);
});
test("SO19 代付存檔失敗但聊天已收到",()=>{
  const r=rig([a()],{storage:{saveShoppingState:()=>{throw Error("寫入失敗")}}});assert.throws(()=>r.ask(),/寫入失敗/);assert.equal(r.sent.length,0);
});
test("SO20 同項價格三份合計少一分",()=>{
  assert.equal(prices.shoppingTotal([a("a","NT$1.005","x3")]),3.02);
});
test("SO21 數量有空白的負值變成 5 件",()=>assert.equal(prices.shoppingQuantityOf("× -5"),1));
test("SO22 商品名稱中的數字蓋過價格",()=>assert.equal(prices.shoppingAmountOf("2 入 NT$290"),290));
test("SO23 幣別前的負號丟失",()=>assert.equal(prices.shoppingAmountOf("-NT$80"),-80));
test("SO24 明顯錯位的千分位被認成高額",()=>assert.equal(prices.shoppingAmountOf("NT$1,2,3"),0));
test("SO25 清空痕跡後仍看得到敏感搜尋詞",()=>{
  const r=rig();r.label("搜尋商品").onChange({target:{value:"私人禮物"}});r.clear();assert.equal(r.label("搜尋商品").value,"");
});
test("SO26 搜尋途中清空，舊商品再寫回",async()=>{
  const t=wait(),r=rig([],{engine:{generateShoppingSearchResults:()=>t.pending}});const p=r.search("項鍊");r.clear();
  t.finish({result:{query:"項鍊",items:[a()],generatedAt:new Date().toISOString()}});await p;assert.equal(read().searchResult,undefined);
});
test("SO27 重新整理期間清空後商城復活",async()=>{
  const t=wait(),r=rig([],{engine:{generateShoppingCatalog:()=>t.pending}});r.label("重新整理首頁推薦").onClick();r.view().find(x=>x.props.confirmLabel==="重新整理")!.props.onConfirm();
  r.clear();t.finish({catalog:{categories:[],recommendations:[a()]}});await tick();assert.equal(read().catalog.recommendations.length,0);
});
test("SO28 搜尋結果晚到，關閉其他頁剛打開的訂單",async()=>{
  const t=wait(),r=rig([],{initial:{orders:[order()]},engine:{generateShoppingSearchResults:()=>t.pending}});
  const p=r.search("項鍊");r.tab(1);r.cl("shop-row shop-order").onClick();assert.ok(r.cl("shop-scroll shop-order-detail"));
  t.finish({result:{query:"項鍊",items:[a()]}});await p;assert.ok(r.cl("shop-scroll shop-order-detail"));
});
test("SO29 搜尋組裝意外失敗後按鈕仍然停用",async()=>{
  const r=rig([],{engine:{generateShoppingSearchResults:async()=>{throw Error("讀設定失敗")}}});await r.search("茶").catch(()=>{});
  assert.equal(r.label("搜尋商品").disabled,false);
});
test("SO30 隱藏再回來，搜尋草稿消失",()=>{
  const r=rig();r.label("搜尋商品").onChange({target:{value:"月亮"}});r.view(false);r.view(true);assert.equal(r.label("搜尋商品").value,"月亮");
});
test("SO31 物流時間清空時立即變一分鐘",()=>{
  const r=rig();r.settings();r.click("物流時間");r.cl("num-field").onChange({target:{value:""}});assert.notEqual(r.cl("num-field").value,1);
});
test("SO32 自訂提示詞有舊標題就被全部重設",()=>{
  const r=rig();r.settings();r.click("首頁重新整理");const custom="我自訂的，不要輸出 #最近瀏覽1";r.label("首頁重新整理提示詞").onChange({target:{value:custom}});r.click("儲存");
  assert.equal(read().settings.refreshPrompt,custom);
});
test("SO33 超過提示詞上限無警告，重開才少了尾段",()=>{
  const r=rig();r.settings();r.click("首頁重新整理");const custom="文".repeat(12000)+"尾段";
  r.label("首頁重新整理提示詞").onChange({target:{value:custom}});r.click("儲存");assert.ok(read().settings.refreshPrompt.endsWith("尾段"));
});
import * as cv from "../../lib/character-view";
import * as chars from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as generateErrors from "../../lib/generate-error";
async function shopper(){
  await chat.hydrateChatStorage();
  const c=chars.createCharacter({name:"小雨",persona:"學生",tags:[],avatar:null} as never);chars.saveCharacters([c]);
  const session=chat.createOrGetSession(c.id);cw.setCharWalletEnabled(c.id,true);cw.setCharWalletBalance(c.id,100);
  const r=rig([a()],{chat,characters:chars});
  const messages=()=>chat.loadChatMessages(session.id);
  const act=localFn(room,"handleAIMediaAction",{session,...chat,...money,...pay,...cw,setMessages(){},buildAssistantActionEditMeta:localFn(room,"buildAssistantActionEditMeta",chat)});
  return {r,session,c,messages,resolve:(seen:any[],accept=true)=>act(accept?"accept_payment_request":"decline_payment_request",c.name,"我",seen),balance:()=>cw.loadCharWallet(c.id).balance};
}
test("SO34 清空痕跡後收到同意，沒有訂單也扣角色 10 元",async()=>{
  const x=await shopper();x.r.ask();const seen=x.messages();x.r.cl("shop-page shop-sheet").onBack();x.r.clear();assert.equal(read().orders.length,0);
  x.resolve(seen);assert.equal(x.balance(),100);
});
test("SO35 購物訂單已無，聊天卡片仍顯示已付",async()=>{
  const x=await shopper();x.r.ask();const seen=x.messages();state();x.resolve(seen);assert.notEqual(x.messages()[0].mediaData?.status,"paid");
});
test("SO36 收回還沒看的代付，訂單永遠掛待代付",async()=>{
  const x=await shopper();x.r.ask();const seen=x.messages();money.retractMessage(seen[0]);assert.ok(x.messages()[0].isRetracted);
  assert.equal(x.resolve(seen),false);assert.equal(x.balance(),100);assert.equal(read().orders[0].paymentStatus,"payment_canceled");
});
test("SO37 訂單有上限，最早的待代付被擠掉仍可從私聊扣錢",async()=>{
  const x=await shopper();x.r.ask();const seen=x.messages(),pending=read().orders[0];
  state({orders:[...Array.from({length:80},(_,i)=>order(String(i))),pending]});if(read().orders.some(o=>o.id===pending.id)){assert.equal(read().orders.length,81);return}x.resolve(seen);assert.equal(x.balance(),100);
});
test("SO38 已刪除的角色用原本付款選單再建私聊",async()=>{
  const x=await shopper();x.r.tab(2);x.r.click("請TA代付");await cleanupDeletedCharacter(x.c,false);chars.saveCharacters([]);
  const exists=()=>chat.loadChatSessions().some(s=>s.contactId===x.c.id);assert.ok(!exists());x.r.click("傳送請求");assert.ok(!exists());
});
test("SO39 刪了聊天後同一份已送禮物又能送",async()=>{
  const x=await shopper();state({orders:[order("g",{statusLabel:"已到貨",paymentStatus:"paid_by_user"})]});
  const gift=gifts.loadDeliveredShoppingGifts()[0];assert.ok(gift);
  const send=localFn(room,"sendShoppingGiftMessage",{session:x.session,showChatToast(){},userIdentity:null,
    sendRichMessage:(mediaType:any,mediaData:any)=>chat.pushChatMessage({role:"user",sessionId:x.session.id,content:"",mediaType,mediaData})});
  assert.ok(send(gift));assert.equal(gifts.loadDeliveredShoppingGifts().length,0);chat.deleteChatSession(x.session.id);assert.equal(gifts.loadDeliveredShoppingGifts().length,0);
});
test("SO40 未看先收回的禮物不回可送清單",async()=>{
  const x=await shopper();state({orders:[order("h",{statusLabel:"已到貨",paymentStatus:"paid_by_user"})]});
  const g=gifts.loadDeliveredShoppingGifts()[0];const m=chat.pushChatMessage({sessionId:x.session.id,role:"user",content:"",mediaType:"gift",mediaData:{shoppingGiftId:g.id}});
  money.retractMessage(m);assert.ok(x.messages()[0].retractedUnseen);assert.equal(gifts.loadDeliveredShoppingGifts().length,1);
});
test("SO41 第 81 筆訂單後第一筆消失",()=>{
  const r=rig([a()],{initial:{orders:Array.from({length:80},(_,i)=>order(String(i)))}});r.buy();
  assert.ok(read().orders.some(x=>x.id==="79"));
});
test("SO42 新增第 81 項購物車舊商品消失",()=>{
  const r=rig(Array.from({length:80},(_,i)=>a(String(i))),{initial:{catalog:{categories:[],recommendations:[a()]}}});
  r.label("加入購物車").onClick(event);assert.ok(read().cartItems.some(x=>x.id==="79"));
});
test("SO43 第 81 個收藏靜默擠掉舊項",()=>{
  const r=rig([],{initial:{savedItems:Array.from({length:80},(_,i)=>a(String(i))),catalog:{categories:[],recommendations:[a()]}}});
  r.label("收藏").onClick(event);assert.ok(read().savedItems.some(x=>x.id==="79"));
});
test("SO44 舊格式推薦讀一次再存從 60 變 12 件",()=>{
  state({catalog:{categories:[],recommendations:Array.from({length:60},(_,i)=>a(String(i)))}});
  const l=read();assert.equal(l.catalog.recommendations.length,60);db.saveShoppingState(l);assert.equal(read().catalog.recommendations.length,60);
});
test("SO45 到貨前搜尋已到貨也搜得到",()=>{
  const timeline=pay.buildShoppingShippingTimeline("o",new Date(),base().settings);
  const r=rig([],{initial:{orders:[order("o",{shippingTimeline:timeline,paymentStatus:"paid_by_user",statusLabel:"待發貨"})]}});
  r.tab(1);r.label("搜尋訂單").onChange({target:{value:"已到貨"}});assert.ok(!r.cl("shop-row shop-order"));
});
test("SO46 輸入框有搜尋詞後切分類顯示完全不符商品",()=>{
  const r=rig([],{initial:{catalog:{categories:[{title:"3C 好物",id:"digital",items:[a()]}],recommendations:[a()]}}});
  r.label("搜尋商品").onChange({target:{value:"沒有這個"}});r.click("3C 好物");assert.ok(!r.label("搜尋商品").value||!r.cl("shop-card"));
});
test("SO47 複數同名項目同時增加",()=>{
  const r=rig([a(),{...a(),title:"其他"}]);r.tab(2);r.label("增加數量").onClick(event);assert.equal(prices.shoppingTotal(read().cartItems),30);
});
const block=(n=1,title="麵包",cat="食品飲料",detail="甜",icon="🍞")=>["#推薦"+n,"[分類]"+cat,"[名稱]"+title,"[店鋪]商店","[價格]NT$20","[詳情]"+detail,"[圖示]"+icon].join("\n");
function engine(reply=block()){
  const prompts:string[]=[];const mod=unit("lib/shopping-engine.ts",{
    "./shopping-currency":currency,"./generate-error":generateErrors,
    "./chat-engine":{previewMessagesForApi:(_:any,_x:any,m:any)=>m,sendLLMRequest:async(_:any,_x:any,m:any)=>{prompts.push(m[0].content);return reply}},
    "./settings-storage":{loadApiConfigs:()=>[{id:"a"}],loadBindingConfig:()=>({}),resolveBinding:()=>({apiConfigId:"a"})}});
  return {mod,prompts};
}
test("SO48 模型回新版簡體美妝分類卻被塞到 3C",()=>assert.equal(e.parseShoppingCatalog(block(1,"口紅","美妆保养"))!.categories[0].id,"beauty"));
test("SO49 夾在商品說明裡的字串被一併改寫",()=>assert.equal(e.parseShoppingCatalog(block(1,"杯子","生活家居","型号：搜索推荐"))!.recommendations[0].detail,"型号：搜索推荐"));
test("SO50 不同規格被去重成一項",()=>{
  const raw=block(1,"精華","美妝保養","100ml")+"\n"+block(2,"精華","美妝保養","200ml");
  assert.equal(e.parseShoppingCatalog(raw)?.recommendations.length,2);
});
test("SO51 圖示截斷留下無效半字",()=>{
  const raw=block(1,"杯子","生活家居","商品","1234567😀");assert.ok(e.parseShoppingCatalog(raw)!.recommendations[0].previewIcon.isWellFormed());
});
test("SO52 80 字切破搜尋詞中的表情",async()=>{
  const x=engine();const query="茶".repeat(79)+"🌱";await x.mod.generateShoppingSearchResults(query,"{{query}}");assert.ok(x.prompts[0].isWellFormed());
});
test("SO53 查詢預覽與實送不同",async()=>{
  const x=engine();const query="茶".repeat(80)+"最重要";const preview=await x.mod.previewShoppingPromptPayload("search",{query});
  await x.mod.generateShoppingSearchResults(query,"");assert.equal(preview.messages[0].content,x.prompts[0]);
});
test("SO54 搜尋字含美元符號與 & 會留下未展開的變數",async()=>{
  const x=engine();await x.mod.generateShoppingSearchResults("$&","找 {{query}}");assert.doesNotMatch(x.prompts[0],/\{\{query\}\}/);
});
test("SO55 純數字查詢被模板中既有數字吞掉",async()=>{
  const x=engine();await x.mod.generateShoppingSearchResults("2","搜尋 12 款商品");assert.match(x.prompts[0],/當前搜尋詞：2/);
});
test("SO56 一般提及硬幣使當地幣別指令消失",()=>{
  assert.match(currency.withShoppingCurrency("請推薦硬幣收納袋"),/\[價格\]/);
});
test("SO57 用戶直接付款，交易紀錄只少一件的顯示名",()=>{
  const r=rig([a("a","NT$10","× 3")]);r.buy();assert.match(read().orders[0].note,/3 件/);
});
test("SO58 日圓商品付款來源仍標新台幣",()=>{
  const r=rig([a("a","日圓 500")]);r.tab(2);r.click("結帳");assert.match(content(r.cl("shop-total").children),/日圓/);
  assert.doesNotMatch(content(r.cl("shop-choices").children),/NT\$/);
});
test("SO59 增加項目後整個購物車的零件數項被刪",()=>{
  const r=rig([a(),a("b","NT$1","x0")]);r.tab(2);r.label("增加數量").onClick(event);assert.equal(read().cartItems.length,2);
});
test("對照 SH1 至 SH4、全形與半形、千分位、0、小數、換行與表情",()=>{
  assert.equal(prices.shoppingAmountOf("NT$１２３"),123);assert.equal(prices.shoppingAmountOf("NT$.50"),.5);
  assert.equal(prices.shoppingAmountOf(" NT$ 1,234.50 "),1234.5);assert.equal(prices.shoppingQuantityOf("x0"),0);
  assert.equal(prices.shoppingQuantityOf("x-5"),1);assert.equal("NT$"+pay.formatShoppingPaymentAmountForHistory(1.005),prices.displayShoppingAmount(1.005));
  assert.equal(prices.shoppingAmountOf("NT$290 2入"),290);assert.equal(prices.shoppingQuantityOf("× ２"),2);
  assert.equal(pay.buildShoppingPaymentRequestItems([{...a(),title:" 🐈\n書 "}])[0].title,"🐈 書");
});
test("對照 兩個不同有效編號不動、取消後不結算、跨年閏日、到貨前後同秒",()=>{
  state({orders:[order(),order("b"),order("c",{paymentStatus:"payment_canceled"})]});
  assert.equal(pay.settleShoppingPaymentRequest({orderId:"o",requestId:"rb",accepted:true}),null);assert.equal(pay.settleShoppingPaymentRequest({orderId:"c",accepted:true}),null);
  for(const start of ["2024-02-29T23:59:00+08:00","2023-12-31T23:59:00-05:00"]){
    const t=pay.buildShoppingShippingTimeline(start,new Date(start),{...base().settings,deliveryMinMinutes:1,deliveryMaxMinutes:1});
    const done=Date.parse(t.at(-1)!.timestamp);assert.equal(done,Date.parse(start)+60000);state({orders:[order("o",{shippingTimeline:t,paymentStatus:"paid_by_user"})]});
    assert.equal(gifts.loadDeliveredShoppingGifts({nowMs:done-1,includeSent:true}).length,0);assert.equal(gifts.loadDeliveredShoppingGifts({nowMs:done,includeSent:true}).length,1)}
});
test("對照 真的從購物送到私聊，接受一次只扣一次，拒絕不扣使用者及角色",async()=>{
  for(const accepted of [true,false]){const x=await shopper();x.r.ask();const seen=x.messages();assert.equal(seen.length,1);
    assert.equal(x.resolve(seen,accepted),true);assert.equal(x.resolve(seen,accepted),false);assert.equal(x.balance(),accepted?90:100);assert.equal(all().balance,1000);
    assert.equal(read().orders[0].paymentStatus,accepted?"paid_by_character":"payment_declined")}
});
test("對照 餘額剛好、餘額不足、單筆、無資料、模型空白及沒有結果",async()=>{
  const r=rig([a()],{balance:10});r.buy();assert.equal(all().balance,0);assert.equal(read().orders.length,1);
  const s=rig([a()],{balance:9});s.tab(2);s.click("結帳");assert.ok(s.btn("確認付款").disabled);assert.equal(all().balance,9);
  assert.equal(read().orders.length,0);assert.ok((await engine("   ").mod.generateShoppingSearchResults("茶","")).error);
  assert.match((await engine("沒有找到").mod.generateShoppingSearchResults("茶","")).error,/沒有找到/);
});

test("SZ01 金額前有幣別和數學負號",()=>{
 const r=rig([a("a","NT$−８")]);r.buy();assert.equal(all().balance,1000);
});
test("SZ02 沒有定價只有件數不該收費",()=>{
 const r=rig([a("a","2 入，價格未定")]);r.buy();assert.equal(all().balance,1000);
});
test("SZ03 非法千分位不可多扣",()=>{
 const r=rig([a("a","NT$1,20")]);r.buy();assert.equal(all().balance,1000);
});
test("SZ04 不贈送不應被識別為免費",()=>{
 const r=rig([a("a","不贈送，售價洽詢")]);r.ask();assert.equal(r.sent.length,0);
});
test("SZ05 舊檔極長數字，確認付款應受限",()=>{
 const r=rig([a(),a("b","9".repeat(360))]);r.tab(2);r.click("結帳");assert.ok(!r.btn("確認付款")||r.btn("確認付款").disabled);
});
test("SZ06 全形小數和普通負數",()=>{
 const a1=rig([a("a","NT$１２．３４")]);a1.buy();assert.equal(all().balance,987.66);
 const a2=rig([a("a","NT$－８")]);a2.ask();assert.equal(a2.sent.length,0);
});
