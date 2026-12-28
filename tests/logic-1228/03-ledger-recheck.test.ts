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
  const react={useId:()=>"ring",startTransition:(fn:Function)=>fn(),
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
import * as numbers from "../../lib/number-draft";
import * as hidden from "../../lib/hidden-blocks";
import * as clip from "../../lib/clip-text";
const page="components/ledger/ledger-app.tsx", month="2024-02";
const calendar=localFn("lib/future-letters.ts","localDateString");
const row=(amount=1,id="1",date="2024-02-29",category="餐飲")=>({amount,id,date,category,note:"私人備註🍎",type:"expense"});
function book(entries:any[]=[],budget=0) {
  const box=new Map([["float_ledger_v1",JSON.stringify({entries,budget})]]);
  const kv={registerKvMigration(){},kvGet:(k:string)=>box.get(k)??null,kvSet:(k:string,v:string)=>box.set(k,v)};
  const keeps=unit("lib/keep-unreadable.ts",{"./kv-db":kv});
  const env={today:"2024-02-29",chars:[{id:"a",name:"小滿"},{id:"b",name:"小滿"}],
    generate:async(id:string,msg:string):Promise<string|null>=>"回覆"+id};
  const prompts:string[]=[],notes:any[]=[];
  const future={localDateString:(d?:Date)=>d?calendar(d):env.today};
  const characterStorage={loadCharacters:()=>env.chars};
  const companion=unit("lib/companion-line.ts",{
    "./character-storage":characterStorage,"./tone-rule":{toneAfter:(s:string)=>s,writtenChinese:()=>"繁中"},"./hidden-blocks":hidden,"./clip-text":clip,"./plain-talk":{},
    "./example-dialogue":{exampleDialogueSection:()=>"範例問候"},"./user-macro":{fillCardNames:(s:string)=>s},
    "./real-world/prompt":{isAiSelfCharacter:()=>false},
    "./settings-storage":{loadApiConfigs:()=>env.chars,loadBindingConfig:()=>({}),
      resolveBinding:(_:any,id:string)=>({apiConfigId:id}),resolveUserIdentity:()=>({name:"訪客"})},
    "./api-helpers":{simpleLLMCall:async(config:any,messages:any[])=>{
      const msg=messages[0].content;prompts.push(msg);return {content:await env.generate(config.id,msg)}
    }}
  });
  const l=unit("lib/ledger.ts",{"./number-draft":numbers,"./gone":{isCharacterGone:()=>false},"./kv-db":kv,"./keep-unreadable":keeps,"./future-letters":future,
    "./chat-storage":{createOrGetSession:(id:string)=>({id}),pushChatMessage:(m:any)=>notes.push(m)},
    "./character-storage":characterStorage,"./companion-line":companion},{window:{}});
  const summary=(m=month)=>l.summarizeMonth(l.loadLedger().entries,m);
  const ask=(id="a",refresh=false)=>l.getLedgerRecap(month,id,summary(),l.loadLedger().budget,refresh);
  function tab(){
    const app=mount(page,"LedgerApp",{"@/lib/ledger":{...l,monthKey:()=>env.today.slice(0,7)},
      "@/lib/number-draft":numbers,"@/lib/character-storage":{loadCharacters:()=>env.chars},
      "@/lib/character-view":{visibleCharacters:(_:string,c:any)=>c},
      "@/lib/recent-character":{pickDefaultCharacterId:(c:any)=>c[0]?.id??""},
      "@/lib/future-letters":future});
    const draw=()=>app.render({onClose(){}});
    draw();
    const find=(k:string)=>draw().find(n=>[n.props["aria-label"],n.props.className,n.props.id,n.props.children].includes(k))?.props;
    const type=(k:string,v:string)=>draw().find(n=>n.props.onChange&&[n.props.id,n.props["aria-label"]].includes(k)).props.onChange({target:{value:v}});
    const click=(k:string)=>find(k).onClick();
    const add=(s="1")=>{type("多少錢",s);click("ledger-submit motion-press")};
    const setBudget=(s:string)=>{click("ledger-budget-open");type("ledger-budget",s);click("存")};
    return {draw,find,type,click,add,setBudget,close:app.close};
  }
  return {box,kv,env,l,summary,ask,tab,notes,prompts};
}
test("對照 金額格式與先前 L01–L03、L07–L09",()=>{
  for(const [s,v] of [["１，２３４．５０",1234.5],["1,200",1200],[" 1.005 ",1.01],[".50",.5],[".005",.01]] as const)
    assert.equal(numbers.readMoney(s).amount,v);
  for(const s of ["","  ","0","-1","-0.1","0.001","1,23","1e307","1"+"0".repeat(307),"🍎","字".repeat(20000)])
    assert.ok(numbers.readMoney(s).error,s);
  assert.equal(numbers.readBudget("2,000"),2000);
});
test("LD01 分的上限不能靜默少一分",()=>{
  const r=numbers.readMoney("90071992547409.91");
  assert.ok(r.error||localFn(page,"fmt",{roundMoney:numbers.roundMoney})(r.amount)==="90,071,992,547,409.91",localFn(page,"fmt",{roundMoney:numbers.roundMoney})(r.amount));
});
test("LD02 小於半分不能進位",()=>assert.ok(numbers.readMoney("0.00499999999999999999").error));
test("LD03 兩行金額不應合併成一筆較大的金額",()=>assert.ok(numbers.readMoney("10\n20").error));
test("LD04 同一個預算不應顯示為零卻能超支",()=>{
  const b=book([row(.01)]),t=b.tab();t.setBudget("0.001");
  if(t.draw().some(n=>n.props.id==="ledger-budget")){assert.equal(b.l.loadLedger().budget,0);return}
  assert.notDeepEqual([t.find("ledger-budget-value").children,t.draw().find(n=>n.props.progress)?.props.label],["0","超出預算"]);
});
test("LD05 剛寫完回顧不能立刻說帳改過",async()=>{
  const b=book([row()],1.005);await b.ask();
  assert.equal(b.l.isRecapStale(month,"a",b.summary(),1.005),false);
});
test("LD06 接近上限的大額與兩筆一分相加",()=>{
  const b=book([row(.01),row(.01,"2"),row(80000000000000,"3")]);
  assert.equal(b.summary().spent.toFixed(2),"80000000000000.02");
});
test("LD07 查手機讀到的實際支出不可變零",()=>{
  const b=book([row(.21)]);
  const peek=localFn("lib/peek-phone.ts","collectPeekSummaries",b.l);
  assert.match(peek(["ledger"],new Date(2024,1,28)).ledger,/支出 0\.21/);
});
test("對照 同分、同日新到舊、剛好用完、月界及不同時區",()=>{
  const b=book([row(.1),row(.2,"2"),row(2,"3","2024-03-01")]);
  assert.equal(localFn(page,"percentText")(b.summary().spent,.3),"100%");
  assert.deepEqual(b.summary().list.map((x:any)=>x.id),["2","1"]);
  assert.equal(b.summary("2024-04").list.length,0);
  assert.equal(b.l.shiftMonth("2025-01",-1),"2024-12");
  const old=process.env.TZ;try{
    for(const [zone,want] of [["Asia/Taipei","2025-01"],["America/Los_Angeles","2024-12"]]){
      process.env.TZ=zone;assert.equal(b.l.monthKey(new Date("2024-12-31T16:00Z")),want);
    }
  }finally{process.env.TZ=old}
});
test("LD08 低年份換月不能跳到 1901",()=>assert.equal(book().l.shiftMonth("0001-01",1),"0001-02"));
test("LD09 跨年未手動指定日期時新增沿用昨天",()=>{
  const b=book();b.env.today="2024-12-31";const t=b.tab();
  b.env.today="2025-01-01"; t.add();assert.equal(b.l.loadLedger().entries[0].date,"2025-01-01");
});
test("LD10 匯入平年 2 月 29 日不可計入",()=>assert.equal(book([row(10,"1","2025-02-29")]).summary("2025-02").spent,0));
test("LD11 只有月份前綴的異常日期不可計入",()=>assert.equal(book([row(10,"1","2024-020-31")]).summary().spent,0));
test("LD12 匯入負數支出不可抵銷消費",()=>assert.equal(book([row(-50),row(70,"2")]).summary().spent,70));
test("LD13 缺收支類型不能擅自變支出",()=>assert.equal(book([{amount:200,date:"2024-02-09"}]).summary().spent,0));
test("LD14 讀不到清單結構時新增不得沖掉原文",()=>{
  const b=book();const raw=JSON.stringify({entries:{old:row(17)},budget:5});
  b.box.set(b.l.LEDGER_KEY,raw);b.tab().add();
  assert.ok([...b.box.values()].some(s=>s.includes("old")));
});
test("對照 壞原文另存與個別未讀資料保留",()=>{
  const b=book([{amount:"bad"},row()]);b.tab().add();assert.match(b.box.get(b.l.LEDGER_KEY)!,/bad/);
  b.box.set(b.l.LEDGER_KEY,"{bad");b.tab().add();
  assert.ok(b.box.get("float_unreadable_saves_v1")?.includes("{bad"));
});
test("對照 清單 0、1、60、61、120、121 與關掉再開",()=>{
  for(const size of [0,1,60,61,120,121]){
    const b=book(Array.from({length:size},(_,i)=>row(1,String(i)))),t=b.tab();
    const visible=()=>t.draw().filter(n=>n.props.className==="ledger-item").length;
    assert.equal(visible(),Math.min(60,size));
    for(let i=60;i<size;i+=60)t.click("再看更多");
    assert.equal(visible(),size);t.close();
    assert.equal(b.tab().draw().filter(n=>n.props.className==="ledger-item").length,Math.min(60,size));
  }
});
test("LD15 同編號跨月刪除只應刪正在看的那筆",()=>{
  const b=book([row(),row(5,"1","2024-03-01")]),t=b.tab();
  t.click("餐飲，更多操作與刪除");t.click("ledger-remove");t.click("確定刪？");
  assert.equal(b.summary("2024-03").spent,5);
});
test("LD16 兩頁先後記不同款項應都在",()=>{
  const b=book(),one=b.tab(),two=b.tab();one.add("8");two.add("9");
  assert.equal(b.summary().spent,17);
});
test("LD17 刪除後另一頁改預算不應復活",()=>{
  const b=book([row()]),one=b.tab(),two=b.tab();
  one.click("餐飲，更多操作與刪除");one.click("ledger-remove");one.click("確定刪？");
  two.setBudget("90");assert.equal(b.summary().list.length,0);
});
test("LD18 輸入法選字時不能提前記帳",()=>{
  const b=book(),t=b.tab();t.type("多少錢","１２");
  t.find("多少錢").onKeyDown({key:"Enter",nativeEvent:{isComposing:true},isComposing:true});
  assert.equal(b.summary().spent,0);
});
test("LD19 輸入法選字時不能提前改預算",()=>{
  const b=book([],99),t=b.tab();t.click("ledger-budget-open");t.type("ledger-budget","１");
  t.draw().find(n=>n.props.id==="ledger-budget").props.onKeyDown({key:"Enter",nativeEvent:{isComposing:true},isComposing:true});
  assert.equal(b.l.loadLedger().budget,99);
});
test("LD20 重按已選中的花出去不應把交通改成餐飲",()=>{
  const b=book(),t=b.tab();
  t.draw().filter(n=>n.props.className==="ledger-cat-btn")[1].props.onClick();
  t.click("花出去");t.add();
  assert.equal(b.summary().list[0].category,"交通");
});
test("LD21 改三月零用錢不應改到二月",()=>{
  const b=book([row()],99),t=b.tab();t.click("下個月");t.setBudget("88");t.click("上個月");
  assert.equal(t.find("ledger-budget-value").children,"99");
});
test("LD22 唯一分類小於一元的相對長度",()=>{
  const t=book([row(.01)]).tab();assert.equal(t.find("ledger-cat-fill").style.transform,"scaleX(1)");
});
test("LD23 進度數字與文字不應一個用完一個未滿",()=>{
  const p=book([row(99.9)],100).tab().draw().find(n=>n.props.progress).props;
  const r=mount("components/ledger/ledger-ring.tsx","LedgerRing",{},{window:{matchMedia:()=>({matches:true})}});
  r.render(p);const props=r.render(p)[0].props;
  assert.notDeepEqual([props["aria-valuenow"],props["aria-valuetext"]],[100,"99%"]);
});
test("對照 空值、金額格式錯誤、備註與重按送出",()=>{
  const b=book([],129),t=b.tab();t.type("備註","  🍎  ");t.add("!");assert.equal(t.find("備註").value,"  🍎  ");
  assert.ok(t.draw().some(n=>n.props.role==="alert"));t.add("12");t.click("ledger-submit motion-press");
  assert.deepEqual(b.summary().list.map((r:any)=>r.note),["🍎"]);
  t.setBudget("糟");assert.equal(b.l.loadLedger().budget,129);
});
test("LD24 兩個人同時回顧晚回的不能刪掉先回的",async()=>{
  const b=book([row()]);await Promise.all([b.ask("a"),b.ask("b")]);
  assert.equal(Object.keys(b.l.loadLedgerRecaps()).length,2);
});
test("LD25 同時請求同一份回顧不應重複呼叫和留訊息",async()=>{
  const b=book([row()]);await Promise.all([b.ask(),b.ask()]);
  assert.deepEqual([b.prompts.length,b.notes.length],[1,1]);
});
test("LD26 重新開頁後晚到的舊回顧不應蓋過新回顧",async()=>{
  const b=book([row()]);let release!:(v:string)=>void;
  b.env.generate=()=>new Promise(r=>release=r);const pending=b.ask();
  b.tab().add("9");b.env.generate=async()=>"花了十元";await b.ask();
  release("花了一元");await pending;assert.equal((await b.ask()).text,"花了十元");
});
test("LD27 刪掉角色後不應再存回顧並要求建聊天",async()=>{
  const b=book([row()]);let release!:(v:string)=>void;
  b.env.generate=()=>new Promise(r=>release=r);const pending=b.ask();
  b.env.chars=[];release("好的");await pending;
  assert.deepEqual([b.notes.length,Object.keys(b.l.loadLedgerRecaps()).length],[0,0]);
});
test("LD28 同額同類只換輸入順序不應說金額改過",async()=>{
  const b=book([row(),row(1,"2","2024-02-29","交通")]);await b.ask();
  const data=b.l.loadLedger();data.entries.reverse();b.l.saveLedger(data);
  assert.equal(b.l.isRecapStale(month,"a",b.summary(),0),false);
});
test("LD29 讀到壞的歷史金額不要讓整頁出錯",()=>{
  const b=book([row()]);b.box.set(b.l.LEDGER_RECAPS_KEY,JSON.stringify({"2024-02|a":{text:"好的",facts:32}}));
  assert.doesNotThrow(()=>b.l.isRecapStale(month,"a",b.summary(),0));
});
test("LD30 更新失敗後應保留原文可見",async()=>{
  const b=book([row()]),t=b.tab();t.click("請 TA 說說這個月");await tick();
  t.add("3");b.env.generate=async()=>null;t.click("照新的金額再說一次（用一次 API）");await tick();
  assert.equal(t.find("ledger-recap").children,"回覆a");
});
test("LD31 切角色時舊請求不應無提示卡住新按鈕",()=>{
  const b=book([row()]),t=b.tab();b.env.generate=()=>new Promise(()=>{});
  t.click("請 TA 說說這個月");t.type("月底回顧角色","b");assert.equal(t.find("請 TA 說說這個月")?.disabled,false);
});
test("LD32 刪掉最後一筆不應還能用 API 更新空帳",async()=>{
  const b=book([row()]),t=b.tab();t.click("請 TA 說說這個月");await tick();
  t.click("餐飲，更多操作與刪除");t.click("ledger-remove");t.click("確定刪？");
  const refresh=t.find("照新的金額再說一次（用一次 API）");
  if(refresh&&!refresh.disabled)refresh.onClick();
  await tick();assert.equal(b.prompts.length,1);
});
test("LD33 角色清單改變後舊人不可繼續選",()=>{
  const b=book([row()]),t=b.tab();b.env.chars.splice(0,1);
  assert.equal(t.draw().filter(n=>n.type==="option"&&n.props.value==="a").length,0);
});
test("對照 同名角色分開讀取、快取、生成失敗不記次、備註未送出",async()=>{
  const b=book([row()]);await b.ask("a");await b.ask("b");
  assert.equal((await b.ask("a")).text,"回覆a");assert.equal(b.prompts.length,2);
  b.env.generate=async()=>null;assert.equal(await b.ask("a",true),null);
  assert.equal((await b.ask("a")).text,"回覆a");assert.equal(b.notes.length,2);
  assert.ok(b.prompts.every(m=>m.includes("餐飲 1")&&!m.includes("私人備註")));
});
test("LD34 角色回顧截斷不應留下半個 emoji",async()=>{
  const b=book([row()]);b.env.generate=async()=>"字".repeat(148)+"🍎結尾";
  const result=await b.ask();assert.equal(result.text.isWellFormed(),true);
});
test("對照 有角色卡與示例，斷線不寫入，不同動效到達同一進度",async()=>{
  const b=book([row(60)],100);Object.assign(b.env.chars[0],{persona:"在花店上班",personality:"很愛睡"});
  b.env.generate=async()=>{throw Error("offline")};
  assert.equal(await b.ask(),null);assert.equal(b.notes.length,0);assert.deepEqual(b.l.loadLedgerRecaps(),{});
  for(const field of ["在花店上班","很愛睡","範例問候","訪客"])assert.ok(b.prompts[0].includes(field));
  const p=b.tab().draw().find(n=>n.props.progress).props;
  for(const reduce of [true,false]){
    let raf:Function=()=>{};const r=mount("components/ledger/ledger-ring.tsx","LedgerRing",{},
      {window:{matchMedia:()=>({matches:reduce})},requestAnimationFrame:(f:Function)=>{raf=f;return 1},cancelAnimationFrame(){}});
    r.render(p);raf(10);raf(1010);
    assert.equal(r.render(p).find(n=>n.type==="strong").props.children,"60%");r.close();
  }
});

test("LX01 第二頁改預算後，第一頁再記帳，打開預算欄應與標籤一致",()=>{
 const b=book([],50),one=b.tab(),two=b.tab();
 two.setBudget("61"); one.add("3");assert.equal(one.find("ledger-budget-value").children,"61");
 one.click("ledger-budget-open");
 assert.equal(one.draw().find(n=>n.props.id==="ledger-budget").props.value,"61");
});
test("LX02 全是無效日期時不可向角色報空帳",async()=>{
 const b=book([row(50,"e","2024-02-31")]),t=b.tab();
 assert.equal(b.summary().odd,1);
 const button=t.find("請 TA 說說這個月");
 if(button&&!button.disabled)button.onClick();
 await tick();assert.equal(b.prompts.length,0);
});
test("LX03 10 筆合法上限小數不應變成多一分",()=>{
 const money=numbers.readMoney("9999999999999.99");if(money.error)throw Error(money.error);
 const b=book(Array.from({length:10},(_,i)=>row(money.amount,String(i))));
 assert.equal(localFn(page,"fmt",{roundMoney:numbers.roundMoney})(b.summary().spent),"99,999,999,999,999.90");
});
test("LX04 兩行金額在小數點前分開",()=>assert.ok(numbers.readMoney("100\n.50").error));
test("LX05 取消上次編輯再開，本頁已載入的金額要跟另一頁相同",()=>{
 const b=book([],50),one=b.tab(),two=b.tab();
 two.setBudget("61"); one.add("3");
 one.click("ledger-budget-open");one.click("收起");one.click("ledger-budget-open");
 assert.equal(one.draw().find(n=>n.props.id==="ledger-budget").props.value,"61");
});

test("LX06 舊帳的編號中帶 #2，打開一筆不能同時打開兩筆",()=>{
 const t=book([row(3,"a"),row(2,"a"),row(1,"a#2")]).tab();
 t.click("餐飲，更多操作與刪除");
 assert.equal(t.draw().filter(n=>n.props.className==="ledger-remove").length,1)
});
test("LX07 二月有錢，將三月已看過的回顧與更新中狀態分開",async()=>{
 const b=book([row(),row(10,"e","2024-03-01")]),t=b.tab();
 t.click("請 TA 說說這個月");await tick(); t.click("下個月");
 assert.equal(t.find("ledger-recap"),undefined);
});
