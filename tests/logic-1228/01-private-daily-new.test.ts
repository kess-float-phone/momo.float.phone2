import "../memory/helpers/env";
import * as qa0 from "../../lib/clip-text";
import * as qa1 from "../../lib/shopping-price-display";
const modulesForReview:Record<string,any>={"./clip-text":qa0,"@/lib/clip-text":qa0,"./shopping-price-display":qa1,"@/lib/shopping-price-display":qa1};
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
// 使用本機資料、假的圖片儲存與 JSX 單層渲染。只把檔內函式名稱帶出供測試，保留原本處理邏輯。
import * as digits from "../../lib/number-draft";
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const now=new Date("2024-02-29T12:00:00Z"),c="c";
function model(output:any) {
  const data=new Map();const env:any={items:[],calls:0,output};
  const imports={"./number-draft":digits,
    "./kv-db":{kvGet:(k:string)=>data.get(k)??null,kvSet:(k:string,v:string)=>data.set(k,v)},
    "./character-storage":{loadCharacters:()=>[{id:c,name:"甲"}]},
    "./gone":{isCharacterGone:()=>false},"./auto-api-pause":{isAutoApiPaused:()=>false},
    "./tone-rule":{toneRule:()=>""},"./real-world/prompt":{isAiSelfCharacter:()=>false},
    "./summary-api-first":{resolveSummaryFirstApiConfig:()=>({})},"./settings-storage":{resolveUserIdentity:()=>({name:"我"})},
    "./user-macro":{cardPersonaText:()=>"甲愛畫畫"},"./real-world/money":{canSendRealMoney:()=>true},
    "./api-helpers":{simpleLLMCall:async()=>{env.calls++;return env.output}},
    "./char-routine":{itemEndsAt:(item:any)=>new Date(item.at),loadTodayItems:()=>env.items,scheduleTimeZoneOf:()=>"Asia/Taipei"}
  };
  const g=unit("lib/char-goals.ts",imports),w=unit("lib/char-wallet.ts",imports);
  const balance=()=>w.loadCharWallet(c);
  w.setCharWalletEnabled(c,true);w.setCharWalletBalance(c,100);
  env.items=[{id:"item",title:"畫筆",at:+now-7200000}];
  return {g,w,env,balance};
}
function goalView(g:any) {
  const v=mount("char-goals-section.tsx","CharGoalsSection",{"@/lib/char-goals":g,"@/lib/char-life":{lifeForDisplay:()=>[]}},{});
  const draw=()=>v.render({characterId:c});draw().find(n=>n.props.role==="button").props.onClick();
  return {v,draw};
}
test("P244 生成目標斷線不應宣告每一期都有",async()=>{
  const {g}=model({content:null,error:"斷線"});const {v,draw}=goalView(g);
  draw().find(n=>n.props.children==="依人設補上空的目標").props.onClick();await tick();
  const result=draw().find(n=>n.props.className==="ts-12 opacity-65").props.children;v.close();
  assert.match(result,/失敗/);
});
test("P245 未解析到任何目標不應等同早已補齊",async()=>{
  const {g}=model({content:"   \n 🙃 "});assert.equal(await g.suggestCharGoals(c),-1);
});
test("P246 手動填好後不再補入同一期",async()=>{
  const {g}=model({content:"長期：寫詩"});const slow=g.suggestCharGoals(c);g.addCharGoal(c,"long","作畫");await slow;
  assert.deepEqual(g.loadCharGoals(c).goals.map((x:any)=>x.text),["作畫"]);
});
test("P247 一次給兩行重複目標不應占兩格",async()=>{
  const {g}=model({content:"長期：學畫\n長期：學畫 "});await g.suggestCharGoals(c);assert.equal(g.loadCharGoals(c).goals.length,1);
});
test("P248 中文輸入法選字 Enter 不能加入半成品",()=>{
  const {g}=model({});const {v,draw}=goalView(g);const field=()=>draw().find(n=>n.props.placeholder==="加一個長期目標").props;
  field().onChange({target:{value:"ㄒㄩㄝ"}});field().onKeyDown({key:"Enter",nativeEvent:{isComposing:true}});v.close();
  assert.equal(g.loadCharGoals(c).goals.length,0);
});
test("對照 空白、長中短上限、達成連按兩次、提示僅用最近六項",()=>{
  const {g}=model({});assert.equal(g.addCharGoal(c,"short"," \n "),false);
  for(const [term,total] of [["long",2],["mid",3],["short",4]] as const){
    for(let i=0;i<=total;i++)assert.equal(g.addCharGoal(c,term,"第"+i),i<total);
  }
  for(let i=0;i<13;i++){
    g.addCharGoal("b","short","進度"+i);const id=g.loadCharGoals("b").goals[0].id;
    g.completeCharGoal("b",id);g.completeCharGoal("b",id);
  }
  assert.equal(g.loadCharGoals("b").achieved.length,12);assert.equal(g.buildGoalsPromptLine("b").match(/進度/g).length,6);
});
test("P249 他的餘額與一般金額應同樣進位",()=>{
  const {w,balance}=model({});w.setCharWalletBalance(c,digits.readNumber("１．００５"));
  assert.equal(balance().balance,digits.readMoney("１．００５").amount);
});
test("P250 巨大但有限輸入不應抹去餘額",()=>{
  const {w,balance}=model({});w.setCharWalletBalance(c,digits.readNumber("9".repeat(307)));assert.equal(balance().balance,100);
});
test("P251 收到不足一分不應多一筆零交易",()=>{
  const {w,balance}=model({});w.recordCharMoneyAction(c,"accept_transfer",{amount:0.001});assert.equal(balance().entries.length,0);
});
test("P252 API 斷線三次不能永久結清未估行程",async()=>{
  const {w,balance,env}=model({content:null,error:"離線"});
  for(let i=0;i<3;i++)await w.settleCharWalletSchedule(c,new Date(+now+i*1800000));
  assert.deepEqual([env.calls,balance().settledItemIds],[3,[]]);
});
test("P253 先補登舊行程不應擠走較新的五筆聊天記帳",async()=>{
  const {w}=model({content:"1|-10|舊行程"});for(let i=0;i<5;i++)w.recordCharMoney(c,1,"聊天"+i);
  await w.settleCharWalletSchedule(c,now);assert.doesNotMatch(w.buildWalletPromptLine(c),/舊行程/);
});
test("P254 估算中停用再開，原本已略過的行程不應又扣",async()=>{
  const {w,balance}=model({content:"1|-10|畫筆"});const pending=w.settleCharWalletSchedule(c,now);
  w.setCharWalletEnabled(c,false);w.setCharWalletEnabled(c,true);await pending;
  assert.deepEqual([balance().balance,balance().settledItemIds],[100,["item"]]);
});
test("P255 補登刪掉的行程前要重讀清單",async()=>{
  const {w,balance,env}=model({content:"1|-10|已取消"});const pending=w.settleCharWalletSchedule(c,now);
  env.items=[];await pending;assert.equal(balance().balance,100);
});
test("對照 零元結清、重複編號只算一次、關閉後不再記",async()=>{
  const {w,balance,env}=model({content:"1|0|沒有花費\n1|-50|重複"});await w.settleCharWalletSchedule(c,now);
  assert.deepEqual([balance().balance,balance().settledItemIds],[100,["item"]]);
  w.setCharWalletEnabled(c,false);w.recordCharMoney(c,1,"新");assert.equal(balance().balance,100);assert.equal(env.calls,1);
});
function pay(){
  const qr=Promise.withResolvers<string>();const view=mount("scan-pay-card.tsx","ScanPayCard",{qrcode:{default:{toDataURL:()=>qr.promise}}},
    {navigator:{clipboard:{writeText:async()=>{}}},setTimeout(){}});
  return {qr,draw:(url="weixin://a")=>view.render({url})};
}
test("P256 支付碼還在生成不可先報失敗",()=>{
  const p=pay();assert.equal(p.draw().some(n=>n.props.children==="二維碼生成失敗"),false);
});
test("P257 支付目標已換不能顯示舊碼",async()=>{
  const p=pay();p.draw();p.qr.resolve("舊碼");await tick();p.draw();const next=p.draw("alipays://b");
  assert.equal(next.find(n=>n.type==="img")?.props.src,undefined);
});
test("P258 換支付目標應重設已複製提示",async()=>{
  const p=pay();await p.draw().find(n=>n.type==="button").props.onClick();
  assert.equal(p.draw("alipays://b").find(n=>n.type==="button").props.children,"複製支付碼");
});
function gifts(quantityLabel:string,time=+now) {
  const order={id:"order",shippingTimeline:[{status:"delivered",timestamp:new Date(time).toISOString()}],items:[{id:"item",quantityLabel}]};
  return unit("lib/shopping-gift-utils.ts",{"./shopping-storage":{loadShoppingState:()=>({orders:[order]})},
    "./chat-storage":{loadChatSessions:()=>[]}}).loadDeliveredShoppingGifts({nowMs:+now});
}
test("P259 已到貨的零件數商品不能冒出一份禮物",()=>assert.equal(gifts("x 0").length,0));
test("P260 全形件數應與半形相同",()=>assert.equal(gifts("×３").length,gifts("×3").length));
test("對照 閏日到貨同毫秒可選，未到貨不列",()=>{
  assert.equal(gifts("x 2").length,2);assert.equal(gifts("x 2",+now+1).length,0);
});
