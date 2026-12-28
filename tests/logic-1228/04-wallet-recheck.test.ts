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
  const react={startTransition:(fn:Function)=>fn(),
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
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import * as clip from "../../lib/clip-text";
import * as d from "../../lib/number-draft";
const panel="components/chat/wallet-panel.tsx",key="ai_phone_wallet_state_v1";
const moneyInput={title:"試付",detail:"測試",amount:1};
function wallet() {
  const map=new Map<string,string>(),window=new EventTarget(),geo={city:"台北"};
  const kv={registerKvMigration(){},kvGet:(k:string)=>map.get(k)??null,kvSet:(k:string,v:string)=>map.set(k,v)};
  const currency=unit("lib/currency.ts",{"./number-draft":d,
    "@/lib/real-world/types":{loadRealWorldSettings:()=>({user:geo,characters:{a:{city:"Tokyo"},b:{city:"Tokyo",worldView:"parallel"}}})},
    "@/lib/real-world/weather":{readGeoCache:()=>null}});
  const w=unit("lib/wallet-storage.ts",{"./clip-text":clip,"./number-draft":d,"./kv-db":kv,"./currency":currency,
    "./keep-unreadable":unit("lib/keep-unreadable.ts",{"./kv-db":kv})},{window});
  const read=()=>w.loadWalletState(),balance=()=>read().balance;
  function tab(){
    const app=mount(panel,"WalletPanel",{"@/lib/wallet-storage":w,"@/lib/number-draft":d},{window});
    const draw=()=>app.render({onBack(){}});
    const click=(s:string)=>draw().find(n=>n.type==="button"&&[n.props.children].flat().includes(s)).props.onClick();
    const input=(i:number,v:string)=>draw().filter(n=>n.type==="input")[i].props.onChange({target:{value:v}});
    const add=(title:string,amount:string)=>{click("新增卡");input(0,title);input(1,"０１２３");input(2,amount);click("新增銀行卡")};
    return {draw,click,input,add};
  }
  return {w,map,window,kv,geo,currency,read,balance,tab};
}
test("WA01 新卡同名預設餘額卡重開不得消失",()=>{
  const b=wallet();b.tab().add("預設餘額卡","390");assert.ok(b.read().cards.some((c:any)=>c.balance===390));
});
test("WA02 自訂卡名不應被自動改名",()=>{
  const b=wallet();b.tab().add("備用餘額卡","2");assert.equal(b.read().cards[0].title,"備用餘額卡");
});
test("WA03 末四碼不足不應當成功",()=>{
  const b=wallet(),t=b.tab();t.click("新增卡");t.input(1,"５");t.click("新增銀行卡");
  assert.doesNotMatch(b.read().cards[0].maskedNumber,/\s5$/);
});
test("WA04 長卡名截在表情中間",()=>{
  const b=wallet();b.tab().add("字".repeat(79)+"🍎","0");assert.ok(b.read().cards[0].title.isWellFormed());
});
test("WA05 大數建立卡不能變成零",()=>{
  const b=wallet();b.tab().add("本金","1e307");assert.equal(b.read().cards.length,1);
});
test("WA06 加值空白標題後交易重讀消失",()=>{
  const b=wallet();const r=b.w.creditWalletBalance(5,"   ","匯入");
  assert.equal(b.read().transactions.length,r.state.transactions.length);
});
test("WA07 加總後仍應準到分",()=>{
  const b=wallet(),s=b.read();s.balance=.1;s.cards[0].balance=.2;
  assert.equal(b.w.getWalletTotalBalance(s),.3);
});
test("WA08 兩筆同訂單不應雙扣",()=>{
  const b=wallet();for(let i=0;i<2;i++)b.w.payWithWalletBalance({...moneyInput,relatedOrderId:"o1"});
  assert.equal(b.balance(),9999);
});
test("WA09 未指定銀行卡不能默扣主錢包",()=>{
  const b=wallet();b.w.payWithWalletCard(moneyInput);assert.equal(b.balance(),10000);
});
test("WA10 餘額付款成功實際沒少錢",()=>{
  const b=wallet();b.w.creditWalletBalance(1e16,"大額","");const prior=b.balance();
  const r=b.w.payWithWalletBalance(moneyInput);assert.ok(!r.ok||b.balance()<prior);
});
test("WA11 卡片付款成功實際沒少錢",()=>{
  const b=wallet();const card=b.w.createWalletCard({balance:1e16}).cards[0];
  const r=b.w.payWithWalletCard({...moneyInput,cardId:card.id});assert.ok(!r.ok||b.read().cards[0].balance<card.balance);
});
test("WA12 轉入錢包不可憑空加值",()=>{
  const b=wallet();const c=b.w.createWalletCard({balance:1e16}).cards[0];
  b.w.transferCardToWalletBalance(c.id,1);assert.equal(b.balance()-10000,c.balance-b.read().cards[0].balance);
});
test("WA13 提領不可只增加卡片餘額",()=>{
  const b=wallet();b.w.creditWalletBalance(1e16,"大額","");const prior=b.balance();
  b.w.transferWalletBalanceToCard(b.read().defaultCardId,1);
  assert.equal(prior-b.balance(),b.read().cards[0].balance);
});
test("WA14 重複卡號只應扣一筆",()=>{
  const b=wallet(),s=b.read();const card={...s.cards[0],balance:30};
  b.map.set(key,JSON.stringify({...s,cards:[card,{...card,title:"乙"}]}));
  const r=b.w.payWithWalletCard({...moneyInput,cardId:card.id});
  assert.equal(b.read().cards.reduce((n:number,c:any)=>n+c.balance,0),r.ok?59:60);
});
test("WA15 刪除重複卡號不能丟掉所有卡或丟錯",()=>{
  const b=wallet(),s=b.read();b.map.set(key,JSON.stringify({...s,cards:[s.cards[0],s.cards[0]]}));
  assert.doesNotThrow(()=>b.w.deleteWalletCard(s.defaultCardId));
});
test("WA16 保留帳戶 id 與一般卡衝突",()=>{
  const b=wallet(),s=b.read();s.cards[0].id=b.w.WALLET_BALANCE_ACCOUNT_ID;s.cards[0].balance=10;
  b.map.set(key,JSON.stringify(s));b.w.payWithWalletCard({...moneyInput,cardId:s.cards[0].id});
  assert.equal(b.balance(),10000);
});
test("WA17 逗號錯位不應放大匯入餘額",()=>{
  const b=wallet();b.map.set(key,JSON.stringify({...b.read(),balance:"1,2,3"}));assert.notEqual(b.balance(),123);
});
test("WA18 錢包舊結構中空白 balance 不應讓有錢的舊卡消失",()=>{
  const b=wallet();b.map.set(key,JSON.stringify({balance:" ",cards:[{id:"wallet_default_balance_card",title:"預設餘額卡",balance:450}]}));
  assert.equal(b.balance(),450);
});
test("WA19 日期損壞不能冒充剛剛",()=>assert.notEqual(localFn(panel,"formatWalletTimeLabel")("not-a-date"),"剛剛"));
test("WA20 不同年份同月日時不可看不出差別",()=>{
  const fmt=localFn(panel,"formatWalletTimeLabel");assert.notEqual(fmt("2024-01-01T00:01"),fmt("2025-01-01T00:01"));
});
test("WA21 明細第 61 筆仍應可到達或註明上限",()=>{
  const b=wallet(),s=b.read();s.transactions=Array.from({length:61},(_,i)=>({...s.transactions[0],id:String(i),title:"交易"+i}));
  b.w.saveWalletState(s);const a=b.tab().draw();
  assert.ok(a.some(n=>n.props.children==="交易60"||/更多|最近 60/.test(String(n.props.children))));
});
test("對照 0、1、300、301 筆與保留最新項，限制最後一張卡",()=>{
  const b=wallet(),s=b.read(),tx=s.transactions[0];for(const k of [0,1,300,301]){
    s.transactions=Array.from({length:k},(_,i)=>({...tx,id:String(i)}));
    b.w.saveWalletState(s);assert.equal(b.read().transactions.length,Math.min(300,k));
    if(k)assert.equal(b.read().transactions[0].id,"0");
  }
  assert.equal(b.w.deleteWalletCard(s.defaultCardId).ok,false);
});
test("對照 0.01 一進一出、全形末四碼、失敗留值、剛好與不足",()=>{
  const b=wallet(),t=b.tab();t.add("  小卡  ","0.01");
  const c=b.read().cards[0];assert.match(c.maskedNumber,/0123$/);assert.equal(c.title,"小卡");
  t.click("轉出帳戶");t.input(0,"0.02");t.click("確認轉出");assert.equal(t.draw().find(n=>n.type==="input").props.value,"0.02");
  assert.ok(b.w.transferCardToWalletBalance(c.id,.01).ok);assert.equal(b.balance(),10000.01);
  assert.ok(b.w.transferWalletBalanceToCard(c.id,.01).ok);assert.equal(b.balance(),10000);
  assert.equal(b.w.creditWalletBalance(1e307,"測試","").ok,false);
});
test("WA22 London 加拿大應優先看明示國家",()=>assert.equal(wallet().currency.currencyForPlace("London, Ontario, Canada").code,"CAD"));
test("WA23 Rome 子字串錯配無關城市",()=>assert.equal(wallet().currency.currencyForPlace("Chrome City, USA").code,"USD"));
test("WA24 同一筆歷史轉入改城市後符號互相衝突",()=>{
  const b=wallet();b.w.transferWalletBalanceToCard(b.read().defaultCardId,5);b.geo.city="東京";
  const tx=b.read().transactions[0];assert.ok(!tx.detail.includes("$")||b.w.formatWalletAmount(Math.abs(tx.amount)).includes("$"));
});
test("對照 私聊群聊、快取國碼和角色隔界",()=>{
  const c=wallet().currency;assert.equal(c.resolveSessionCurrency({contactId:"a"}).code,"JPY");
  assert.equal(c.resolveSessionCurrency({isGroup:true,contactId:"a"}).code,"TWD");
  assert.equal(c.resolveCharacterCurrency("b").code,"TWD");assert.equal(c.currencyForPlace("London","ca").code,"CAD");
});
function chat(type="transfer",extra:any={},role="user"){
  const b=wallet();
  let m:any={role,id:"m",sessionId:"session",mediaType:type,mediaData:{status:"pending",amount:5,count:1,walletTransactionId:"tx",...extra}};
  const store={loadChatMessages:()=>m?[m]:[],updateMessageMediaData:(_:any,v:any)=>m={...m,mediaData:v},
    retractChatMessage:()=>m={...m,isRetracted:true}};
  const l=unit("lib/chat-money.ts",{"./number-draft":d,"./wallet-storage":b.w,"./chat-storage":store});
  return {...b,l,m,store,current:()=>m,erase:()=>{m=null}};
}
test("對照 舊 W01–03、部分領取後只退餘額、連按及刪除後不動錢",()=>{
  const a=chat();a.l.settleTransfer(a.m,false);a.l.settleTransfer(a.m,false);a.erase();a.l.retractMessage(a.m);assert.equal(a.balance(),10005);
  const b=chat("red_packet",{count:2});const share=b.l.claimRedPacket(b.m,"甲",2,()=>.5).share;
  assert.equal(b.l.claimRedPacket(b.m,"甲",2),null);b.l.declineRedPacket(b.m,"乙",2);assert.equal(b.balance(),10005-share);
  for(const v of ["","0","-1","0.001","🍎","1"+"0".repeat(307)])assert.equal(a.l.parseMoneyInput(v).amount,0);
  assert.equal(a.l.parseMoneyInput("1,000").amount,1000);assert.equal(a.l.parseMoneyInput("１").amount,1);assert.equal(a.l.parseMoneyInput("  .02 ",2).amount,.02);assert.equal(a.w.creditWalletBalance(1e307,"大額","").ok,false);
});
function full(b:any){b.w.saveWalletState({...b.read(),balance:1e20})}
test("WA25 無法退款不可把退回轉帳結案",()=>{
  const b=chat();full(b);b.l.settleTransfer(b.m,false);
  assert.ok(b.current().mediaData.walletRefundTransactionId||b.l.isMoneyOpen(b.current()));
});
test("WA26 紅包全拒收但退不進去不能鎖死",()=>{
  const b=chat("red_packet");full(b);b.l.declineRedPacket(b.m,"甲",1);
  assert.ok(b.current().mediaData.walletRefundTransactionId||b.l.isMoneyOpen(b.current()));
});
test("WA27 退餘款失敗不可提示零元已退",()=>{
  const b=chat("red_packet",{count:2,claimedBy:["甲"],claimedAmounts:{甲:2}});full(b);
  assert.doesNotMatch(b.l.retractMessage(b.m).note,/0\.00 元退回/);
});
test("WA28 二次退回不同訊息但同一原扣款",()=>{
  const b=chat();b.l.settleTransfer(b.m,false);
  const next={...b.m,id:"copy"};const other=unit("lib/chat-money.ts",{"./number-draft":d,"./wallet-storage":b.w,
    "./chat-storage":{loadChatMessages:()=>[next],updateMessageMediaData(){}}});
  other.settleTransfer(next,false);assert.equal(b.balance(),10005);
});
test("WA29 收款人改名後仍能辨識原 id",()=>{
  const b=chat("transfer",{recipientId:"a",recipientName:"舊名"});
  const found=b.l.findGroupMoney([b.m],"transfer",{claimer:"新名",claimerId:"a",senderOf:()=>"發送者"});
  assert.equal(found?.id,"m");
});
test("WA30 同名不同收款人不可選中",()=>{
  const b=chat("transfer",{recipientId:"a",recipientName:"小滿"});
  assert.equal(b.l.findGroupMoney([b.m],"transfer",{claimer:"小滿",claimerId:"b",senderOf:()=>"發送者"}),undefined);
});
test("WA31 改名不能領同一份兩次",()=>{
  const b=chat("red_packet",{count:2});b.l.claimRedPacket(b.m,"舊名",2,undefined,"a");assert.equal(b.l.claimRedPacket(b.m,"新名",2,undefined,"a"),null);
});
test("WA32 零額紅包不應有成功的領取結果",()=>{
  const b=chat("red_packet",{amount:0});assert.equal(b.l.claimRedPacket(b.m,"甲"),null);
});
test("WA33 過大的有效格式金額不可默默少分",()=>{
  const b=chat();const r=b.l.parseMoneyInput("90071992547409.91");
  assert.ok(r.error||b.w.formatWalletAmount(r.amount).endsWith(".91"));
});
test("WA34 複製支付碼遭拒沒有提示",async()=>{
  const a=mount("components/chat/scan-pay-card.tsx","ScanPayCard",{qrcode:{default:{toDataURL:async()=>"qr"}}},
    {navigator:{clipboard:{writeText:async()=>{throw Error("denied")}}}});
  const draw=()=>a.render({url:"weixin://qa"});draw();await tick();
  await draw().find(n=>n.type==="button").props.onClick();
  assert.ok(draw().some(n=>n.props.role==="alert"||/無法複製|複製失敗/.test(String(n.props.children))));
});
import * as cal from "../../lib/calendar-utils";
const zonedWallClock=localFn("lib/calendar-storage.ts","zonedWallClock");
const now=new Date("2024-02-29T12:00:00Z");
const event=(id="1",date="2024-02-29",startTime="09:00",endTime="10:00")=>({id,date,startTime,endTime,title:"採買"+id});
function own(){
  const b=wallet();const env={items:[] as any[],zone:"Asia/Taipei",gone:false,paused:false,calls:[] as any[],
    result:async():Promise<any>=>({content:"1|-10|採買"})};
  const routine=unit("lib/char-routine.ts",{"./calendar-utils":cal,"./character-time":{getSystemTimeZone:()=>env.zone},
    "./calendar-storage":{zonedWallClock,loadCalendarWeekPlan:()=>({items:env.items})}});
  const c=unit("lib/char-wallet.ts",{"./clip-text":clip,"./number-draft":d,"./kv-db":b.kv,"./char-routine":{...routine,scheduleTimeZoneOf:()=>env.zone},
    "./gone":{isCharacterGone:()=>env.gone},"./auto-api-pause":{isAutoApiPaused:()=>env.paused},
    "./character-storage":{loadCharacters:()=>env.gone?[]:[{id:"a",name:"甲"}]},
    "./summary-api-first":{resolveSummaryFirstApiConfig:()=>({})},"./real-world/prompt":{isAiSelfCharacter:()=>false},
    "./settings-storage":{resolveUserIdentity:()=>({name:"我"})},"./user-macro":{cardPersonaText:()=>"愛養花"},
    "./real-world/money":{canSendRealMoney:()=>true},
    "./api-helpers":{simpleLLMCall:async(_:any,m:any)=>{env.calls.push(m);return env.result()}}
  },{window:b.window});
  for(const id of ["a","b"]){c.setCharWalletEnabled(id,true);c.setCharWalletBalance(id,100)}
  const read=()=>c.loadCharWallet("a"),settle=(date=now)=>c.settleCharWalletSchedule("a",date);
  const u=mount("components/chat/char-wallet-section.tsx","CharWalletSection",{"@/lib/number-draft":d,"@/lib/char-wallet":c},{window:b.window});
  const field=(id="a")=>u.render({characterId:id}).find(n=>n.props.placeholder==="例如 30000")?.props;
  field();field();
  const type=(value:string)=>field().onChange({target:{value}});
  return {...b,env,c,read,settle,field,type};
}
test("WA35 相同餘額切角不得把另一人的草稿存給乙",()=>{
  const b=own();b.type("888");b.field("b");b.field("b").onBlur();assert.equal(b.c.loadCharWallet("b").balance,100);
});
test("WA36 收到轉帳時不應覆寫編輯中的數字",()=>{
  const b=own();b.type("300");b.c.recordCharMoney("a",1,"收到");b.field();assert.equal(b.field().value,"300");
});
test("WA37 清空失焦畫面應恢復已存金額或說明",()=>{
  const b=own();b.type("");b.field().onBlur();assert.equal(b.field().value,"100");
});
test("WA38 進位後金額沒變不能留下不同輸入與儲值",()=>{
  const b=own();b.type("100.001");b.field().onBlur();b.field();assert.equal(Number(b.field().value),b.read().balance);
});
test("WA39 選字 Enter 不應提前失焦",()=>{
  const b=own();b.type("３");const f=b.field();f.onKeyDown({key:"Enter",nativeEvent:{isComposing:true},target:{blur:f.onBlur}});
  assert.equal(b.read().balance,100);
});
test("WA40 API 拋錯時刪角不應重建錢包",async()=>{
  const b=own();b.env.items=[event()];b.env.result=async()=>{throw Error("offline")};
  const p=b.settle();b.env.gone=true;b.map.delete(b.c.CHAR_WALLET_KEY);await p;
  assert.equal(b.map.has(b.c.CHAR_WALLET_KEY),false);
});
test("WA41 已完成的單位數小時行程應估價",async()=>{
  const b=own();b.env.items=[event("1","2024-02-29","8:00","9:00")];
  assert.ok(cal.isCalendarTimeRangeAllowed("8:00","9:00"));await b.settle();assert.equal(b.read().balance,90);
});
test("WA42 估價等候中改到未來不可扣款",async()=>{
  const b=own();b.env.items=[event()];const p=b.settle();b.env.items=[event("1","2024-03-01")];await p;assert.equal(b.read().balance,100);
});
test("WA43 另一頁已結算同 id 應跳過",async()=>{
  const b=own();b.env.items=[event()];const p=b.settle();
  const all=JSON.parse(b.map.get(b.c.CHAR_WALLET_KEY)!);all.a.balance=90;all.a.settledItemIds=["1"];
  b.map.set(b.c.CHAR_WALLET_KEY,JSON.stringify(all));await p;assert.equal(b.read().balance,90);
});
test("WA44 已結清 id 上限不能造成隔輪重複扣錢",async()=>{
  const b=own();b.env.items=Array.from({length:81},(_,i)=>event(String(i)));
  b.env.result=async()=>({content:Array.from({length:12},(_,i)=>(i+1)+"|-1|車").join("\n")});
  for(let i=0;i<8;i++)await b.settle(new Date(+now-8*1800000+i*1800000));
  assert.equal(b.read().balance,19);
});
test("WA45 最近收入標題不可留下半個 emoji",()=>{
  const b=own();b.c.recordCharMoney("a",1,"字".repeat(29)+"🍎");assert.ok(b.c.buildWalletPromptLine("a").isWellFormed());
});
test("WA46 行程花費不可超過角色手頭金額",async()=>{
  const b=own();b.env.items=[event()];b.env.result=async()=>({content:"1|-49999|買花"});await b.settle();assert.ok(b.read().balance>=0);
});
test("WA47 午夜前節流造成最後一筆永久漏記",async()=>{
  const b=own();b.env.items=[event("早"),event("晚","2024-02-29","23:00","23:50")];
  for(const s of ["2024-02-29T23:40","2024-02-29T23:55","2024-03-01T00:15"])await b.settle(new Date(s));
  assert.ok(b.read().settledItemIds.includes("晚"));
});
test("WA48 跨年後重用相同日程 id 不應永遠免結算",async()=>{
  const b=own();for(const date of ["2024-12-31","2025-01-01"]){
    b.env.items=[event("day-1",date)];await b.settle(new Date(date+"T20:00"));
  }
  assert.equal(b.read().balance,80);
});
test("WA49 跨夏令時間的行程完結時間不應差一小時",async()=>{
  const b=own();b.env.zone="America/New_York";b.env.items=[event("1","2024-03-10","00:30","01:30")];
  await b.settle(new Date("2024-03-10T08:30Z"));assert.equal(new Date(b.read().entries[0].at).toISOString(),"2024-03-10T06:30:00.000Z");
});
test("WA50 過大聊天入帳不應使現有角色錢包失效",()=>{
  const b=own();b.c.recordCharMoneyAction("a","accept_transfer",{amount:1e307});assert.equal(b.read().balance,100);
});
test("WA51 金額截斷後尾端空白行不能讓半筆被結清",async()=>{
  const b=own();b.env.items=[event()];b.env.result=async()=>({content:"1|-1\n",wasTruncated:true});
  await b.settle();assert.equal(b.read().balance,100);
});
test("對照 週一起始、閏日、定時、排除取消和未來、提示包含角色設定、重按",async()=>{
  assert.equal(cal.getWeekStartIso(now),"2024-02-26");
  const b=own();b.env.items=[event(),{...event("2"),cancelled:true},event("3","2024-03-01"),event("4","2024-02-29","22:00","23:00")];
  await Promise.all([b.settle(),b.settle()]);assert.equal(b.env.calls.length,1);
  assert.match(b.env.calls[0][0].content,/愛養花/);assert.doesNotMatch(b.env.calls[0][1].content,/採買[234]/);
  b.env.items.push(event("5"));await b.settle(new Date(+now+1799999));assert.equal(b.env.calls.length,1);
  await b.settle(new Date(+now+1800000));assert.equal(b.env.calls.length,2);
});
test("對照 僅估 12 個、重複編號、0、截斷、上限、暫停、錢包關閉",async()=>{
  const b=own();b.env.items=Array.from({length:13},(_,i)=>event(String(i+1)));
  b.env.result=async()=>({content:"1|0|無\n1|-10|重\n2|50001|大\n3|50000|正好\n13|30|多\n4|123",wasTruncated:true});
  b.env.paused=true;await b.settle();assert.equal(b.env.calls.length,0);b.env.paused=false;await b.settle();
  assert.equal(b.read().balance,50100);assert.equal(b.env.calls[0][1].content.split("\n").length,12);
  assert.deepEqual(b.read().settledItemIds,["1","3"]);b.c.setCharWalletEnabled("a",false);assert.equal(b.c.buildWalletPromptLine("a"),"");
});
test("對照 角色紀錄 60、61 和五筆提示，分開兩人，千分位全形",()=>{
  const b=own();b.type(" １，０００．０１ ");b.field().onBlur();assert.equal(b.read().balance,1000.01);
  for(let i=1;i<=61;i++){b.c.recordCharMoney("a",1,"新增"+i);if(i===60)assert.equal(b.read().entries.length,60)}
  assert.equal(b.read().entries.length,60);assert.equal(b.c.buildWalletPromptLine("a").match(/新增/g).length,5);
  assert.equal(b.c.loadCharWallet("b").balance,100);
});

function copyOf(b:any){
 let other={...b.m,id:"copy",mediaData:{...b.m.mediaData}};
 const store={loadChatMessages:()=>[other],updateMessageMediaData:(_:any,v:any)=>other={...other,mediaData:v}};
 return {copy:other,l:unit("lib/chat-money.ts",{"./number-draft":d,"./wallet-storage":b.w,"./chat-storage":store})};
}
function refundAfter(n:number){
 const b=chat(),other=copyOf(b);b.l.settleTransfer(b.m,false);
 if(b.balance()!==10005)throw Error("沒有第一筆退款");
 const state=b.read(),paid=state.transactions[0];
 const newer=Array.from({length:n},(_,i)=>({...paid,id:"tx"+i,amount:1,balanceAfter:10006+i,relatedOrderId:"order"+i}));
 b.w.saveWalletState({...state,balance:10005+n,transactions:[...newer,...state.transactions]});
 other.l.settleTransfer(other.copy,false);
 return b.balance()-(10005+n);
}
test("對照 第 300 筆還可識別重複退款",()=>assert.equal(refundAfter(299),0));
test("WY01 第 301 筆也不該讓同一筆扣款再退",()=>assert.equal(refundAfter(300),0));
test("WY02 同一筆代付在兩則待處理訊息各按一次",()=>{
 const b=chat("payment_request",{shoppingOrderId:"同一訂單"},"assistant"),other=copyOf(b);
 b.l.settlePaymentRequest(b.m,true,"我");
 if(b.balance()!==9995)throw Error("第一次未扣款");
 other.l.settlePaymentRequest(other.copy,true,"我");assert.equal(b.balance(),9995);
});
test("WY03 兩位同名、不同 id 的人各有一份",()=>{
 const b=chat("red_packet",{count:2});
 if(!b.l.claimRedPacket(b.m,"晴",2,()=>.5,"甲"))throw Error("第一位未領到");
 assert.equal(b.l.claimRedPacket(b.m,"晴",2,()=>.5,"乙")?.share,2.5);
});
test("WY04 其中一人已退，不應擋住同名的人領",()=>{
 const b=chat("red_packet",{count:2});
 b.l.declineRedPacket(b.m,"晴",2,"甲");
 const hit=b.l.findGroupMoney([b.m],"red_packet",{claimer:"晴",claimerId:"乙",senderOf:()=>"我"});
 assert.equal(hit?.id,"m");
});
test("WY05 收款人與發款人同名、收款 id 確定仍找不到",()=>{
 const b=chat("transfer",{recipientId:"乙",recipientName:"晴",senderName:"晴"},"assistant");
 assert.equal(b.l.findGroupMoney([b.m],"transfer",{claimer:"晴",claimerId:"乙",senderOf:()=>"晴"})?.id,"m");
});
test("WY06 行程地點改為家中、說明改為免費，舊估價不能照扣",async()=>{
 const b=own();b.env.items=[{...event(),location:"百貨",detail:"購物"}];
 const p=b.settle();b.env.items=[{...event(),location:"家裡",detail:"改領免費贈品，沒有花錢"}];await p;
 if(!b.env.calls[0][1].content.includes("百貨"))throw Error("未送出舊資料");
 assert.equal(b.read().balance,100);
});
test("WY07 行程估價不可寫入超過可用上限的金額",async()=>{
 const b=own();b.c.setCharWalletBalance("a",d.MONEY_MAX);b.env.items=[event()];b.env.result=async()=>({content:"1|1|收入"});
 await b.settle();assert.ok(b.read().balance<=d.MONEY_MAX);
});
test("WY08 歷史金額格式有誤也要留一份未能讀取的原文",()=>{
 const b=wallet(),s=b.read();
 s.transactions[0].amount="8,8,8";b.map.set(key,JSON.stringify(s));
 b.w.saveWalletState(b.read());
 assert.ok([...b.map.values()].some(x=>x.includes("8,8,8")));
});
