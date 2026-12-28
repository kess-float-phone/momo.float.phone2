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
import "../../lib/chat-storage";
import * as bm from "../../lib/black-market-storage";
import * as builtin from "../../lib/black-market-builtins";
import * as kv from "../../lib/kv-db";
import * as macro from "../../lib/macro-engine";
import * as limits from "../../lib/length-limits";
import * as numbers from "../../lib/number-draft";
import * as view from "../../lib/character-view";
import {isCharacterGone,CHARACTER_GONE_MESSAGE} from "../../lib/gone";
import * as chars from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import * as errors from "../../lib/connection-error-text";
import * as server from "../../lib/server-error-text";
import {localFn} from "./extract";
const file="components/shopping/black-market-app.tsx", draftKey="ai_phone_black_market_studio_drafts_v1";
const actors=[{id:"A",name:"青"},{id:"B",name:"白"}];
const account={id:"me",displayName:"實名甲"};
const tpl=(id="play",extra:any={})=>({...builtin.BLACK_MARKET_BUILTIN_THEATERS[0],source:"community" as const,id,title:"作品"+id,authorId:"seller",...extra});
const wallet={userId:"me",displayName:"實名甲",balance:1000,transactions:[],updatedAt:"2026-01-01T00:00:00Z"};
const owned=()=>bm.loadBlackMarketState().ownedTheaters;
const add=(id="play",opts={})=>bm.copyBlackMarketTheaterToVault(tpl(id,opts)).ownedTheater!;
const start=(ch="A",item=owned()[0]??add())=>bm.startBlackMarketSceneSession({localTheaterId:item.localId,characterId:ch,characterName:ch==="A"?"青":"白",userName:"小穗"}).session!;
const say=(id:string,text="舊事",role:"user"|"assistant"="user")=>bm.appendBlackMarketSceneMessage(id,role,text)!;
const scenes=bm.loadBlackMarketSceneSessions, one=bm.getBlackMarketSceneSession, records=bm.loadAllBlackMarketTheaterProjectionEntries;
const drafts=()=>JSON.parse(kvGet(draftKey)||"[]");
const project=(id:string,timestamp?:string)=>bm.recordBlackMarketTheaterProjectionEvent({sessionId:id,characterId:"A",characterName:"青",userName:"小穗",theaterTitle:"作品",summary:"沿海",timestamp});
const content=(x:any):string=>Array.isArray(x)?x.map(content).join(""):x?.props?content(x.props.children):typeof x==="string"||typeof x==="number"?String(x):"";
const put=(n:any,v:any)=>n.onChange({target:{value:v}});
const cleanups:Function[]=[];
test.beforeEach(()=>{
 for(const key of kv.kvKeysWithPrefix("ai_phone_black_market_"))kv.kvRemove(key);
 view.showAllEverywhere();
 bm.saveBlackMarketState({...bm.createDefaultBlackMarketState(),wallet});
});
test.afterEach(()=>{for(const f of cleanups.splice(0))f()});
function engine(o:any={}){
 const count={reply:0,summary:0,memory:0,inputs:[] as any[],prompts:[] as any[]};
 const setting={loadBindingConfig:()=>({}),resolveAppBinding:()=>({apiConfigId:"api",worldBookIds:["wb"]}),loadApiConfigs:()=>[{id:"api"}],loadPresets:()=>[],loadRegexes:()=>[],loadWorldBooks:()=>[{id:"wb",name:"世界"}],resolveUserIdentity:()=>({name:o.user??"小穗"})};
 const e=unit("lib/black-market-scene-engine.ts",{
  "./gone":{CHARACTER_GONE_MESSAGE,isCharacterGone:(id:string)=>o.real?isCharacterGone(id):!(o.actors??actors).some((x:any)=>x.id===id)},"./black-market-storage":bm,"./black-market-builtins":builtin,"./macro-engine":macro,"./length-limits":limits,
  "./character-storage":{loadCharacters:()=>o.actors??actors},"./settings-storage":setting,
  "./char-routine":{characterWeekStart:()=>1},"./calendar-storage":{buildCalendarScheduleMarker:()=>""},
  "./memory-storage":{loadMemoryConfig:()=>({}),incrementEventCounter:()=>count.memory++},
  "./memory-summarizer":{maybeRunSummarization:async()=>{}},
  "./memory-service":{retrieveMemoriesForPrompt:async()=>o.recall,retrieveCoreMemoriesForPrompt:async()=>null},
  "./short-term-assembler":{prepareShortTermContext:(_:any,__:any,h:any)=>({truncatedHistory:h.history})},
  "./llm-prompt-assembler":{assemblePromptPayload:(i:any)=>{count.inputs.push(i);return [...i.history]}},
  "./model-wrap":unit("lib/model-wrap.ts",{}),"./next-paint":{nextPaint:async()=>{}},
  "./chat-engine":{ChatEngineError:Error,sendLLMRequest:async(_:any,__:any,p:any)=>{count.reply++;count.prompts.push(p);return o.reply??"已答"}},
  "./api-helpers":{simpleLLMCall:async(_:any,p:any)=>{count.summary++;count.prompts.push(p);return o.summary??{content:"記得舊事"}}}
 });
 return {count,setting,e};
}
async function app(o:any={}){
 const calls={publish:[] as any[],update:[] as any[],check:0,buy:[] as any[],closed:0};
 const cloud={BlackMarketRequestError:class extends Error{},
  fetchBlackMarketTheaters:async()=>o.catalog??[],fetchBlackMarketWallet:async()=>o.wallet??wallet,
  fetchPurchasedBlackMarketTheatersCloud:async()=>[],fetchBlackMarketTheater:async(id:string)=>tpl(id),
  publishBlackMarketTheater:async(t:any)=>{calls.publish.push(t);return o.publish??t},
  updateBlackMarketTheater:async(t:any)=>{calls.update.push(t);return t},
  purchaseBlackMarketTheaterCloud:async(id:string)=>{calls.buy.push(id);return o.buy??{wallet,theater:tpl(id)}},
  checkInBlackMarketCloud:async()=>{calls.check++;return o.check??wallet},...o.cloud
 };
 const {e,setting,count}=engine(o);
 const host=mount(file,"BlackMarketApp",{
  "@/lib/account-context":{useAccount:()=>({account})},"@/lib/kv-db":kv,
  "@/lib/black-market-client":cloud,"@/lib/black-market-storage":bm,"@/lib/black-market-builtins":builtin,
  "@/lib/number-draft":numbers,"@/lib/black-market-scene-engine":e,"@/lib/connection-error-text":errors,
  "@/lib/character-storage":{loadCharacters:()=>o.actors??actors},"@/lib/character-view":view,
  "@/components/ui/use-character-view":{useVisibleCharacters:view.visibleCharacters},
  "@/lib/recent-character":{pickDefaultCharacterId:(a:any[])=>a[0]?.id??""},"@/lib/settings-storage":setting
 });
 cleanups.push(host.close);
 const render=()=>host.render({onClose:()=>calls.closed++,autoOpenLocalId:o.auto});
 const button=(text:string)=>render().find(n=>n.type==="button"&&content(n)===text)?.props;
 const click=(s:string)=>{const b=button(s)??aria(render(),s); if(!b?.onClick||b.disabled)throw Error("不能點 "+s);b.onClick()};
 const field=(key:string)=>render().find(x=>x.type==="label"&&content(x).trim()===key)?.props.children.flat().find((x:any)=>x?.type==="input"||x?.type==="textarea").props;
 const msg=()=>render().find(x=>x.type==="textarea"&&x.props.rows===3).props;
 const send=async(v:string)=>{put(msg(),v);click("傳送");await tick()};
 const toast=()=>render().find(n=>n.props.role==="status")?.props.children;
 const importFile=async(draft:any,more:any={})=>{render().find(x=>x.props.type==="file").props.onChange({target:{files:[{text:async()=>JSON.stringify({type:"ai-phone-theater-draft",draft,...more})}]}});await tick()};
 render();await tick();render();
 if(o.create){click("發布");click("建立發布")}
 if(o.auto)click(button("繼續小劇場")?"繼續小劇場":"進入開場");
 return {click,render,button,field,send,msg,toast,importFile,calls,count,e};
}
test("對照 黑市免費、雙角色隔離、同一場結束後不重複記憶",async()=>{
 const r=await app();r.click("免費");await tick();assert.equal(owned().length,1);assert.equal(bm.loadBlackMarketState().wallet.balance,1000);
 const a=start(),b=start("B");say(a.id);assert.equal(one(b.id)?.messages.length,0);
 await r.e.summarizeAndRecordBlackMarketScene(a.id);await r.e.summarizeAndRecordBlackMarketScene(a.id);
 assert.equal(r.count.summary,1); assert.equal(r.count.memory,1);assert.equal(records().length,1);
});
test("BM01 等回覆時稍後繼續，切到乙不應被甲蓋回",async()=>{
 const d=wait(),r=await app({auto:add().localId,reply:d.pending});await r.send("青的私語");
 r.click("稍後繼續");r.click("確認暫存");r.click("暗櫃");r.click("啟封");r.click("白白小穗 · 新開");r.click("進入開場");
 d.finish("青的遲答");await tick();
 assert.deepEqual(r.render().filter(x=>x.props.messageId).map(x=>[x.props.characterName,x.props.content]),[]);
});
test("BM02 舊回覆不能把新輸入寫回另一個角色",async()=>{
 const d=wait(),r=await app({auto:add().localId,reply:d.pending});await r.send("青的私語");
 r.click("稍後繼續");r.click("確認暫存");r.click("暗櫃");r.click("啟封");r.click("白白小穗 · 新開");r.click("進入開場");
 put(r.msg(),"給白的私語");d.finish("青的遲答");await tick();r.click("傳送");await tick();
 assert.equal(scenes().find(s=>s.characterId==="A")?.messages.some(m=>m.content==="給白的私語"),false);
});
test("BM03 編輯中重開不應留重寫模式",async()=>{
 const r=await app({auto:add().localId});await r.send("第一段");r.click("編輯並重回");r.click("重新開始小劇場");r.click("確認重開");
 put(r.msg(),"新話");assert.ok(r.button("傳送"),r.msg().placeholder);
});
test("BM04 重試失敗應保留原回覆與後文",async()=>{
 const s=start();say(s.id);say(s.id,"一","assistant");say(s.id,"二");say(s.id,"三","assistant");
 const d=wait(),r=await app({auto:s.localTheaterId,reply:d.pending.then(()=>{throw Error("斷線")})});
 r.click("重試以下");await tick();d.finish();await tick();assert.equal(one(s.id)?.messages.length,4);
});
test("BM05 超長行動不能變兩條",async()=>{
 const r=await app({auto:add().localId});await r.send("文".repeat(29999)+"🍒");assert.equal(scenes()[0].messages.filter(m=>m.role==="user").length,1);
});
test("BM06 斷在表情中間",async()=>{
 const r=await app({auto:add().localId});await r.send("文".repeat(29999)+"🍒");assert.equal(scenes()[0].messages[0].content.isWellFormed(),true);
});
test("BM07 暫存後續演不能清掉未送行動",async()=>{
 const r=await app({auto:add().localId});put(r.msg(),"草稿");r.click("稍後繼續");r.click("確認暫存");r.click("暗櫃");r.click("啟封");r.click("繼續小劇場");assert.equal(r.msg().value,"草稿");
});
function withText(){const s=start();say(s.id);return s}
test("BM08 摘要等待中丟棄場次不入記憶",async()=>{
 const s=withText(),d=wait(),{e}=engine({summary:d.pending}),p=e.summarizeAndRecordBlackMarketScene(s.id);
 bm.discardBlackMarketSceneSession(s.id);d.finish({content:"記得舊事"});await p.catch((err:Error)=>assert.match(err.message,/丟棄|變動|角色|刪掉/));assert.equal(records().length,0);
});
test("BM09 兩個畫面同時總結只能記一次",async()=>{
 const s=withText(),{e,count}=engine();await Promise.all([1,2].map(()=>e.summarizeAndRecordBlackMarketScene(s.id)));
 assert.equal(records().length,1);assert.equal(count.memory,1);
});
test("BM10 改掉內容後，舊摘要不應結案",async()=>{
 const s=withText(),d=wait(),{e}=engine({summary:d.pending}),p=e.summarizeAndRecordBlackMarketScene(s.id);
 bm.updateBlackMarketSceneMessageAndTrimAfter(s.id,one(s.id)!.messages[0].id,"新事");d.finish({content:"舊事"});await p.catch((err:Error)=>assert.match(err.message,/丟棄|變動|角色|刪掉/));
 assert.equal(one(s.id)?.summary,undefined);
});
test("BM11 已寫記憶的場次還會追加遲到的回覆",async()=>{
 const s=withText(),d=wait(),{e}=engine({reply:d.pending}),p=e.generateBlackMarketSceneReply(s.id,"新事");
 await tick();await e.summarizeAndRecordBlackMarketScene(s.id);d.finish("晚到");await p.catch((err:Error)=>assert.match(err.message,/丟棄|變動|角色|刪掉/));
 assert.equal(one(s.id)?.messages.at(-1)?.content,"新事");
});
test("BM12 取記憶期間清空場次不再送舊訊息",async()=>{
 const s=withText(),d=wait(),{e,count}=engine({recall:d.pending});
 const p=e.generateBlackMarketSceneReply(s.id,"新事");await tick();bm.discardBlackMarketSceneSession(s.id);
 d.finish();await p.catch(()=>{});assert.equal(count.reply,0);
});
test("BM13 摘要不應在勾一起刪除記憶後回來",async()=>{
 const c=chars.createCharacter({name:"青",persona:"學生",tags:[],avatar:null} as never);chars.saveCharacters([c]);
 const s=start(c.id);say(s.id);const d=wait(),{e}=engine({real:true,actors:[c],summary:d.pending}),p=e.summarizeAndRecordBlackMarketScene(s.id);
 await cleanupDeletedCharacter(c,true);chars.saveCharacters([]);d.finish({content:"刪除的舊事"});await p.catch((err:Error)=>assert.match(err.message,/丟棄|變動|角色|刪掉/));
 assert.equal(bm.loadBlackMarketTheaterProjectionEntries(c.id).length,0);
});
test("BM14 一個角色結束不應改掉另一個角色進行中的狀態",()=>{
 const s=start();start("B");bm.endBlackMarketSceneSession(s.id,"結束");assert.equal(owned()[0].status,"active");
});
test("BM15 81 場時應優先留著還沒結束的",()=>{
 const s=withText();for(let i=0;i<80;i++)bm.endBlackMarketSceneSession(start("B").id,"結束");
 assert.ok(one(s.id));
});
test("BM16 同時 121 筆剛寫的一筆不見",()=>{
 for(let i=0;i<121;i++)project(""+i,"2024-02-29T16:00:00.000Z");
 assert.equal(records().some(x=>x.sessionId==="120"),true);
});
test("BM17 同一瞬間兩種寫法不能重複注入",()=>{
 project("s","2027-01-01T00:01:00+08:00");
 assert.equal(bm.loadBlackMarketTheaterProjectionEntries("A",{afterTimestamp:"2026-12-31T16:01:00.000Z"}).length,0);
});
test("BM18 跨午夜晚一分鐘反被擋",()=>{
 project("s","2024-02-29T16:01:00.000Z");
 assert.equal(bm.loadBlackMarketTheaterProjectionEntries("A",{afterTimestamp:"2024-03-01T00:00:00+08:00"}).length,1);
});
test("BM19 最近記錄有 21 筆，最早一筆沒有刪除入口",async()=>{
 for(let i=0;i<21;i++)project(""+i,new Date(Date.UTC(2023,11,31,15,50+i)).toISOString());
 const r=await app();r.click("暗櫃");assert.equal(r.render().filter(x=>x.props.className==="cp-black-market-record-card").length,21);
});
test("BM20 缺少角色的舊場次不應取消有效預選",async()=>{
 const s=start("gone");const r=await app();r.click("暗櫃");r.click("啟封");assert.equal((r.button("進入開場")??r.button("繼續小劇場")).disabled,false);
});
test("BM21 角色改名後同一輪混用兩個名字",async()=>{
 const s=start();const {e,count}=engine({actors:[{id:"A",name:"新青"}]});
 const result=await e.generateBlackMarketSceneReply(s.id,"試試");assert.ok(result.promptMessages.at(-1).content.includes(count.inputs[0].character.name));
});
test("BM22 剛綁定的人設與小劇場宏不同",async()=>{
 const s=start();const {e,count}=engine({user:"新名"});const result=await e.generateBlackMarketSceneReply(s.id,"試試");
 assert.ok(result.promptMessages.at(-1).content.includes(count.inputs[0].userIdentity.name));
});
test("BM23 重新開始仍然保留舊使用者",async()=>{
 const s=withText(),r=await app({auto:s.localTheaterId,user:"新名"});r.click("重新開始小劇場");r.click("確認重開");assert.equal(scenes()[0].userName,"新名");
});
test("BM24 只有畫布的記錄不應送空逐字稿總結",async()=>{
 const s=start();const code=String.fromCharCode(96).repeat(3);say(s.id,code+"html\n<div>海</div>\n"+code,"assistant");
 const {e,count}=engine();await e.summarizeAndRecordBlackMarketScene(s.id).catch(()=>{});assert.equal(count.summary,0);
});
test("BM25 摘要成功顯示與入記憶長度不同",async()=>{
 const s=withText(),{e}=engine({summary:{content:"字".repeat(2401)}});const result=await e.summarizeAndRecordBlackMarketScene(s.id);
 assert.equal(records()[0].content.endsWith(result.summary),true);
});
test("BM26 回覆編輯後仍可寫入已結束場次",()=>{
 const s=withText();bm.endBlackMarketSceneSession(s.id,"結束");bm.updateBlackMarketSceneMessageAndTrimAfter(s.id,one(s.id)!.messages[0].id,"已修改");
 assert.equal(one(s.id)?.messages[0].content,"舊事");
});
test("BM27 重試後舊請求覆蓋新上下文",async()=>{
 const s=start(),d=wait(),{e}=engine({reply:d.pending});const p=e.generateBlackMarketSceneReply(s.id,"選項甲");await tick();
 bm.updateBlackMarketSceneMessageAndTrimAfter(s.id,one(s.id)!.messages[0].id,"選項乙");
 d.finish("答甲");await p.catch((err:Error)=>assert.match(err.message,/丟棄|變動|角色|刪掉/));assert.equal(one(s.id)?.messages.length,1);
});
test("對照 閏日到三月、同秒排除、不同角色、120 筆",()=>{
 for(let i=0;i<120;i++)project(""+i,new Date(Date.UTC(2024,1,29,15,0+i)).toISOString());
 assert.equal(records().length,120);assert.equal(bm.loadBlackMarketTheaterProjectionEntries("A",{afterTimestamp:"2024-02-29T16:00:00.000Z"}).length,59);
 assert.equal(bm.loadBlackMarketTheaterProjectionEntries("B").length,0);
});
test("對照 記憶截斷不落盤，世界書 ID 與字數設定送給組裝器",async()=>{
 const s=withText(),{e,count}=engine({summary:{content:"沒寫完",wasTruncated:true}});limits.saveLengthLimit("blackmarket",{maxChars:400});
 await assert.rejects(e.summarizeAndRecordBlackMarketScene(s.id),/沒收完整/);assert.equal(records().length,0);
 const result=await e.generateBlackMarketSceneReply(s.id,"新話");assert.equal(count.inputs[0].worldBooks[0].id,"wb");
 assert.match(result.promptMessages.at(-1).content,/最多 400 字/);limits.saveLengthLimit("blackmarket",{});
});
test("BM28 新建後連存兩次應更新同一份",async()=>{
 const r=await app({create:true});put(r.field("檔案名字"),"第一版");r.click("存草稿");put(r.field("檔案名字"),"第二版");r.click("存草稿");assert.equal(drafts().length,1);
});
test("BM29 先存後發布應建立關聯",async()=>{
 const r=await app({create:true});r.click("存草稿");r.click("發布共享");await tick();assert.equal(drafts()[0].sourceTemplateId,r.calls.publish[0].id);
});
test("BM30 第 81 份草稿使最舊作品消失",async()=>{
 kvSet(draftKey,JSON.stringify(Array.from({length:80},(_,i)=>({id:"t"+i,draft:{title:"未上架"+i},updatedAt:new Date(2024,0,1+i).toISOString()}))));
 const r=await app({create:true});r.click("存草稿");assert.equal(drafts().some((x:any)=>x.id==="t0"),true);
});
test("BM31 本機試演自動存檔應保留來源",async()=>{
 const r=await app({create:true});await r.importFile({title:"外來草稿"},{importedFrom:"作品來源"});assert.ok(r.button("集市作品·不可上架").disabled);
 r.click("本機測試");assert.equal(drafts()[0].importedFrom,"作品來源");
});
test("BM32 點過匿名賣家再聚焦不可送出帳號名",async()=>{
 const r=await app({create:true});r.click("匿名賣家");r.field("發布暱稱").onFocus?.();r.click("發布共享");await tick();assert.equal(r.calls.publish[0].authorName,"匿名賣家");
});
test("BM33 已儲存的定價 120 聚焦再離開不應變免費",async()=>{
 const r=await app({create:true});r.click("存草稿");r.click("草稿箱");r.click("編輯");r.field("價格").onFocus?.();r.click("發布共享");await tick();assert.equal(r.calls.publish[0].price,120);
});
async function price(v:string){
 const r=await app({create:true});put(r.field("價格"),v);r.click("發布共享");await tick();return r.calls.publish[0]?.price;
}
test("BM34 千分位錯誤不能變免費",async()=>assert.equal(await price("1,20"),undefined));
test("BM35 負值不能默認免費",async()=>assert.equal(await price("-1"),undefined));
test("BM36 空白價需確認",async()=>assert.equal(await price("  "),undefined));
test("BM37 不足一點變免費",async()=>assert.equal(await price("0.49"),undefined));
test("BM38 多行數字匯入後不能免費發布",async()=>{
 const r=await app({create:true});await r.importFile({price:"1\n20"});r.click("發布共享");await tick();assert.equal(r.calls.publish.length,0);
});
test("BM39 原作讀取逾時不能另發新商品",async()=>{
 kvSet(draftKey,JSON.stringify([{id:"x",draft:{title:"改名"},sourceTemplateId:"old"}]));
 const r=await app({create:true,cloud:{fetchBlackMarketTheater:async()=>{throw Error("timeout")}}});
 r.click("草稿箱");r.click("編輯");r.click("更新發布");await tick();assert.equal(r.calls.publish.length,0);
});
test("BM40 兩個編輯視窗各自儲存不能互相抹掉",async()=>{
 const a=await app({create:true}),b=await app({create:true});put(a.field("檔案名字"),"第一份");a.click("存草稿");put(b.field("檔案名字"),"第二份");b.click("存草稿");assert.equal(drafts().length,2);
});
test("BM41 匯入只含空陣列不應當成功",async()=>{
 const r=await app({create:true});put(r.field("檔案名字"),"手寫");await r.importFile([]);assert.equal(r.field("檔案名字").value,"手寫");
});
test("BM42 已發布的改稿僅本機測試也應存下原關聯",async()=>{
 const r=await app({catalog:[tpl("old",{authorId:account.id})]});r.click("發布");r.click("修改");await tick();r.click("本機測試");assert.equal(drafts()[0].sourceTemplateId,"old");
});
test("BM43 遲到的發布完成不能清掉後來修改的離開提醒",async()=>{
 const d=wait(),r=await app({create:true,publish:d.pending});r.click("發布共享");put(r.field("檔案名字"),"新的未存");d.finish(tpl("id"));await tick();
 r.click("關閉");r.click("返回購物");assert.equal(r.calls.closed,0);
});
test("BM44 語法無效的渲染規則不能發布成功",async()=>{
 const r=await app({create:true});put(r.field("正則規則 JSON"),JSON.stringify([{id:"a",pattern:"("}]));r.click("發布共享");await tick();assert.equal(r.calls.publish.length,0);
});
test("BM45 標題超長截斷 emoji",async()=>{
 const r=await app({create:true});put(r.field("檔案名字"),"字".repeat(79)+"🍒");r.click("本機測試");
 assert.equal(owned()[0].templateSnapshot.title.isWellFormed(),true);
});
test("BM46 新草稿試演後改稿再試演未回存",async()=>{
 const r=await app({create:true});r.click("本機測試");r.click("關閉");put(r.field("檔案名字"),"改稿");r.click("本機測試");
 assert.equal(drafts()[0].title,owned()[0].templateSnapshot.title);
});
test("BM47 同一份發布作品的修改替換特殊設定",async()=>{
 const r=await app({catalog:[tpl("old",{durationTurns:12,authorId:account.id})]});r.click("發布");r.click("修改");await tick();put(r.field("檔案名字"),"新名");r.click("儲存修改");await tick();
 assert.equal(r.calls.update[0].durationTurns,12);
});
test("BM48 上次按修改的慢讀取覆蓋正在打的新稿",async()=>{
 const d=wait(),r=await app({catalog:[tpl("old",{authorId:account.id,openingHtml:""})],cloud:{fetchBlackMarketTheater:()=>d.pending}});
 r.click("發布");r.click("修改");r.click("建立發布");put(r.field("檔案名字"),"剛打的");
 d.finish(tpl("old",{authorId:account.id}));await tick();assert.equal(r.field("檔案名字").value,"剛打的");
});
test("對照 定價全形與分位、0、半點、空白標題",async()=>{
 assert.equal(await price(" １２３ "),123);assert.equal(await price("1,000"),500);assert.equal(await price("0"),0);assert.equal(await price("10.5"),11);
 const r=await app({create:true});put(r.field("檔案名字"),"   ");r.click("發布共享");assert.equal(r.calls.publish.length,0);assert.match(r.toast(),/標題/);
});
test("BM49 同步中顯示可領取但按了沒有動作",async()=>{
 const d=wait(),r=await app({wallet:d.pending});const b=r.button("免費");b.onClick();await tick();
 const accepted=b.disabled||!!r.toast()||owned().length>0;d.finish(wallet);await tick();assert.ok(accepted);
});
test("BM50 購買時簽到按鈕可按但無反應",async()=>{
 const d=wait(),r=await app({catalog:[tpl()],buy:d.pending});r.click("購買 · ¤ 120");await tick();const b=r.button("簽到 +200");b.onClick();
 const accepted=b.disabled||!!r.toast()||r.calls.check>0;d.finish({wallet});await tick();assert.ok(accepted);
});
test("BM51 購買版本應依實際成交資料",async()=>{
 const r=await app({catalog:[tpl()],buy:{wallet:{...wallet,balance:750},theater:{id:"play",price:250,title:"最新版",version:3}}});
 r.click("購買 · ¤ 120");await tick();assert.equal(owned()[0].templateSnapshot.price,250);
});
test("BM52 只補回別份商品不可報這份恢復成功",async()=>{
 let n=0;const r=await app({catalog:[tpl()],cloud:{purchaseBlackMarketTheaterCloud:async()=>{throw Error("已經收入暗櫃。")},fetchPurchasedBlackMarketTheatersCloud:async()=>n++===0?[]:[tpl("another")]}});
 r.click("購買 · ¤ 120");await tick();assert.equal(owned().some(t=>t.remoteTemplateId==="play")||!r.toast().includes("已從購買記錄恢復"),true);
});
test("BM53 暗櫃的本機作品按介紹沒有預覽",async()=>{
 const r=await app({create:true});r.click("本機測試");r.click("關閉");r.click("暗櫃");r.click("介紹");assert.ok(aria(r.render(),"夜間檔案預覽"));
});
test("BM54 下架作品仍應能查看已購版本介紹",async()=>{
 add();const r=await app();r.click("暗櫃");r.click("介紹");assert.ok(aria(r.render(),"夜間檔案預覽"));
});
test("BM55 已購介紹不應用新市場文案冒充",async()=>{
 add("play",{storyText:"購入版"});const r=await app({catalog:[tpl("play",{storyText:"市集新版"})]});r.click("暗櫃");r.click("介紹");assert.equal(cls(r.render(),"cp-black-market-file-intro").children,"購入版");
});
test("BM56 恢復購買應保留成交時間",async()=>{
 const cloud=unit("lib/server/black-market-cloud.ts",{"./supabase-rest":{encodeSupabaseFilter:encodeURIComponent,supabaseRestFetch:async()=>({ok:true,data:[{theater_id:"play",created_at:"2024-02-29T15:59:59Z",template_snapshot:tpl()}]})}});
 await app({cloud:{fetchPurchasedBlackMarketTheatersCloud:()=>cloud.loadPurchasedBlackMarketTheatersCloud(account)}});
 assert.equal(owned()[0].purchasedAt,"2024-02-29T15:59:59Z");
});
test("BM57 201 件購買不能漏掉第一件",async()=>{
 const rows=Array.from({length:201},(_,i)=>({theater_id:"id"+i,template_snapshot:tpl("id"+i)}));
 const cloud=unit("lib/server/black-market-cloud.ts",{"./supabase-rest":{encodeSupabaseFilter:encodeURIComponent,supabaseRestFetch:async(path:string)=>{
 const p=new URL(path,"https://unit.invalid").searchParams,offset=Number(p.get("offset")||0);
 return {ok:true,data:rows.slice(offset,offset+Number(p.get("limit")||rows.length))}}}});
 assert.equal((await cloud.loadPurchasedBlackMarketTheatersCloud(account)).length,201);
});
test("BM58 結帳成功但流水讀不到不應回報普通購買失敗",async()=>{
 const cloud=unit("lib/server/black-market-cloud.ts",{"./supabase-rest":{encodeSupabaseFilter:encodeURIComponent,supabaseRestFetch:async(path:string)=>path.includes("purchase_theater")?{ok:true,data:{wallet:{balance:880},theater:tpl()}}:{ok:false,error:"offline"}}});
 const result=await cloud.purchaseBlackMarketTheaterCloud(account,"play").catch((e:any)=>({error:e.message}));assert.ok(result.wallet||result.pending||result.error?.includes("已成交"),JSON.stringify(result));
});
test("BM59 損壞回應不可當刪除成功",async()=>{
 const api=client("broken");await assert.rejects(api.deleteBlackMarketTheater({id:"play",authorId:"me"}));
});
function client(data:string){
 return unit("lib/black-market-client.ts",{"./server-error-text":server,"./connection-error-text":errors},{fetch:async()=>new Response(data,{status:200})});
}
test("BM60 伺服器明示需要設定不能當空市場",async()=>{
 await assert.rejects(client(JSON.stringify({ok:true,theaters:[],setupRequired:true,error:"尚未設定"})).fetchBlackMarketTheaters());
});
test("BM61 載入失敗不可當作無購買",async()=>await assert.rejects(client("broken").fetchPurchasedBlackMarketTheatersCloud()));
test("BM62 工坊清單筆數寫死",async()=>{
 const r=await app();r.click("發布");assert.match(content(cls(r.render(),"cp-black-market-inventory-head").children),/0 ENTRIES/);
});
test("BM63 跨年同月日交易時間相同",()=>{
 const format=localFn(file,"formatBlackMarketDate");assert.notEqual(format("2025-01-01T10:01:00Z"),format("2026-01-01T10:01:00Z"));
});
function renderText(value:string,template=tpl()){
 const f=(name:string,env={})=>localFn(file,name,env),escapeSceneHtml=f("escapeSceneHtml");
 return f("renderSceneMessageHtml",{escapeSceneHtml,normalizeRegexFlags:f("normalizeRegexFlags"),restoreRenderedHtmlMarkers:f("restoreRenderedHtmlMarkers"),sanitizeRenderHtml:f("sanitizeRenderHtml"),preserveRenderedHtmlSegment:f("preserveRenderedHtmlSegment",{escapeSceneHtml})})(value,template);
}
test("BM64 對話金額不應被當成第二個欄位",()=>{
 assert.match(renderText("【測謊|借我$2|真話】"),/借我\$2/);
});
test("BM65 第十個捕獲組不能被第一組吃掉",()=>{
 assert.equal(renderText("abcdefghij",tpl("play",{renderRules:[{pattern:"(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)",flags:"g",template:"$10"}]})),"j");
});
test("BM66 手動刷新比新發布晚到，管理清單不應少掉作品",async()=>{
 const d=wait();let n=0;
 const r=await app({create:true,cloud:{fetchBlackMarketTheaters:async()=>n++===0?[]:d.pending}});
 r.click("重新整理黑市劇場");r.click("發布共享");await tick();r.click("關閉");d.finish([]);await tick();
 assert.equal(r.render().filter(x=>x.props.className==="cp-black-market-published-card").length,1);
});
test("BM67 關閉後再開，等待時重複傳送同一回合",async()=>{
 const s=withText(),d=wait(),a=await app({auto:s.localTheaterId,reply:d.pending});a.click("重新生成");await tick();a.click("稍後繼續");a.click("確認暫存");
 a.click("暗櫃");a.click("啟封");a.click("繼續小劇場");aria(a.render(),"重新生成")?.onClick();await tick();d.finish("答");await tick();assert.equal(a.count.reply,1);
});
test("BM68 離開總結重開後再次確認不能重複請求",async()=>{
 const s=withText(),d=wait(),r=await app({auto:s.localTheaterId,summary:d.pending});
 r.click("結束並寫入記憶");r.click("確認寫入");r.click("稍後繼續");r.click("確認暫存");r.click("暗櫃");r.click("啟封");r.click("繼續小劇場");
 if(!aria(r.render(),"結束並寫入記憶").disabled){r.click("結束並寫入記憶");r.click("確認寫入")}
 d.finish({content:"摘要"});await tick();assert.equal(r.count.summary,1);
});
test("BM69 總結離開後從暗櫃刪除不能再入記憶",async()=>{
 const s=withText(),d=wait(),r=await app({auto:s.localTheaterId,summary:d.pending});
 r.click("結束並寫入記憶");r.click("確認寫入");r.click("稍後繼續");r.click("確認暫存");r.click("暗櫃");r.click("刪除");r.click("確認刪除");
 assert.equal(owned().length,0);d.finish({content:"摘要"});await tick();assert.equal(records().length,0);
});
test("對照 兩次恢復去重、舊摘要不隨刪暗櫃消失、單獨刪除投影",async()=>{
 const r=await app({cloud:{fetchPurchasedBlackMarketTheatersCloud:async()=>[tpl(),tpl()]}});assert.equal(owned().length,1);
 project("past");r.click("暗櫃");r.click("刪除");r.click("確認刪除");assert.equal(owned().length,0);assert.equal(records().length,1);
 assert.equal(bm.deleteBlackMarketTheaterProjectionEvent(records()[0].id).ok,true);assert.equal(records().length,0);
});

test("BZ01 讀取檔案途中改了標題",async()=>{
 const r=await app({create:true}),d=wait();
 r.render().find(x=>x.props.type==="file").props.onChange({target:{files:[{text:()=>d.pending}]}});
 put(r.field("檔案名字"),"手打新標題");d.finish(JSON.stringify({type:"ai-phone-theater-draft",draft:{title:"舊稿"}}));await tick();
 assert.equal(r.field("檔案名字").value,"手打新標題");
});
test("BZ02 先選大檔再選小檔，最後完成的舊檔不能蓋掉新檔",async()=>{
 const r=await app({create:true}),d=wait();
 r.render().find(x=>x.props.type==="file").props.onChange({target:{files:[{text:()=>d.pending}]}});
 await r.importFile({title:"第二份"});assert.equal(r.field("檔案名字").value,"第二份");
 d.finish(JSON.stringify({type:"ai-phone-theater-draft",draft:{title:"第一份"}}));await tick();
 assert.equal(r.field("檔案名字").value,"第二份");
});
