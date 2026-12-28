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
import {isCharacterGone} from "../../lib/gone";
import * as v from "../../lib/vocab";
import * as speech from "../../lib/vocab-speech";
import * as chat from "../../lib/chat-storage";
import {localDateString} from "../../lib/future-letters";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import {collectPeekSummaries} from "../../lib/peek-phone";
import * as cal from "../../lib/calendar-utils";
const app="components/vocab/vocab-app.tsx";
const first="2024-02-29",word=(word="cat",extra:any={})=>({...v.newWord(word,word+"的意思",undefined,first),...extra});
const rows=(n:number)=>Array.from({length:n},(_,i)=>word("a"+i));
const walk=(root:any)=>{const out:any[]=[];function scan(x:any){if(Array.isArray(x))x.forEach(scan);else if(x?.props){out.push(x);scan(x.props.children)}}scan(root);return out};
function rig(init:any[]=[],opt:any={}){
  const win=Object.assign(new EventTarget(),{matchMedia:()=>({matches:!opt.motion}),setTimeout,clearTimeout});
  const doc=Object.assign(new EventTarget(),{querySelector:()=>null});
  const db=opt.db??{list:init},chars=opt.chars??[{id:"c1",name:"甲"},{id:"c2",name:"乙"}],cheers:any[]=[];
  let day=first;
  const mod={...v,loadVocab:()=>db.list,saveVocab:(list:any[])=>{if(opt.unread)return false;if(opt.fail)throw Error("無法寫入");db.list=list},
    sayVocabCheer:async(...a:any[])=>{cheers.push(a);return opt.cheer?opt.cheer(...a):"加油"}};
  const mountApp=()=>mount(app,"VocabApp",{"@/lib/gone":{isCharacterGone:opt.chars?isCharacterGone:()=>false},"@/lib/vocab":mod,"@/lib/vocab-speech":speech,"@/lib/character-storage":{loadCharacters:()=>chars},
  "@/lib/recent-character":{pickDefaultCharacterId:(l:any[])=>l[0]?.id??""},"@/lib/character-view":{visibleCharacters:(_:any,l:any)=>l},
  "@/lib/future-letters":{localDateString:()=>day}},{window:win,document:doc});
  let m=mountApp();const view=()=>{const list=m.render({}),p=list[0].props;return [...list,...walk([p.footer,p.rightAction])]};
  const cl=(s:string)=>cls(view(),s),label=(s:string)=>aria(view(),s);
  const click=(s:string)=>{const b=view().find(n=>n.type==="button"&&[n.props.children].flat().includes(s))?.props;assert.ok(b&&!b.disabled,"找不到 "+s);b.onClick()};
  const back=()=>view()[0].props.onBack(),bulk=(s:string)=>{label("加單字").onClick();click("一次貼很多");textarea().onChange({target:{value:s}});click("全部加入")};
  const textarea=()=>view().find(n=>n.type==="textarea")?.props;
  const del=(s:string)=>{click("單字庫");label("刪除 "+s).onClick();click("確定刪？");click("複習")};
  const one=(s:string)=>{label("加單字").onClick();view().filter(n=>n.type==="input").forEach((x,i)=>x.props.onChange({target:{value:[s,"義","例"][i]}}));click("加進來");back()};
  view();
  return {view,day:(s:string)=>day=s,db,win,cl,label,click,cheers,chars,back,textarea,bulk,del,one,close:()=>m.close(),reopen:()=>{m.close();m=mountApp();view()}};
}
test("VB01 混合格式只存了一行，其餘草稿消失",()=>{
  const r=rig();r.bulk("tree：樹\n沒有分隔的原文\ncat：");assert.equal(r.db.list.length,1);assert.equal(r.textarea().value,"沒有分隔的原文\ncat：");
});
test("VB02 滿額退回時把 tab 改為冒號，第二次貼上變成另一個字",()=>{
  const r=rig(rows(5000));r.bulk("12:30\t十二點半");assert.equal(r.db.list.length,5000);
  assert.deepEqual(v.parseBulk(r.textarea().value),[{word:"12:30",meaning:"十二點半"}]);
});
test("VB03 有連字號的字缺翻譯，當成完整資料",()=>assert.deepEqual(v.parseBulk("well-known"),[]));
test("VB04 斜線音標辨識在顯示和貼上時不一致",()=>{
  const p={word:"green/gri:n/",meaning:"綠色"};assert.equal(speech.splitPhonetic(p).phonetic,"/gri:n/");
  assert.deepEqual(v.parseBulk(p.word+"：綠色"),[p]);
});
test("VB05 包含冒號的翻譯反過來改動單字",()=>assert.deepEqual(v.parseBulk("noon - 中午 12:00"),[{word:"noon",meaning:"中午 12:00"}]));
test("VB06 舊 Mac 只用 CR 換行",()=>assert.equal(v.parseBulk("apple：蘋果\rday：日").length,2));
test("VB07 很多短字組成的一筆讓複習頁重開都崩潰",()=>{
  const r=rig();r.day(localDateString());r.label("加單字").onClick();
  r.view().filter(x=>x.type==="input").forEach((x,i)=>x.props.onChange({target:{value:i?"義":"a ".repeat(200000)}}));
  r.click("加進來");assert.equal(r.db.list.length,1);r.reopen();
  assert.doesNotThrow(()=>r.view());
});
test("VB08 跨午夜後再練一次實際排到今天",()=>{
  const r=rig([word()]);const forget=r.cl("vb-pill");r.day("2024-03-01");forget.onClick();assert.equal(r.db.list[0].due,"2024-03-02");
});
test("VB09 跨年答對後少隔一天",()=>{
  const r=rig([word()]);r.day("2024-12-31");const yes=r.cl("vb-pill is-main");r.day("2025-01-01");yes.onClick();assert.equal(r.db.list[0].due,"2025-01-03");
});
test("VB10 刪掉已翻開的當前卡片洩漏下一題答案",()=>{
  const got=[];for(const motion of [false,true]){const r=rig(rows(3),{motion});r.click("記住了");r.cl("vb-flip").onClick();r.del("a1");
    const text=r.cl("vb-flip")["aria-label"];r.close();got.push(text)}assert.deepEqual(got,["a2，看意思","a2，看意思"])
});
test("VB11 刪掉本輪最後待答的一張，完成頁沒有結語",()=>{
  const r=rig(rows(2));r.click("記住了");r.del("a1");assert.equal(r.cl("vb-note-title").children,"這一輪完成");assert.equal(r.cheers.length,1);
});
test("VB12 中途換陪伴者會把前面答過的也算給乙",()=>{
  const r=rig(rows(2));r.click("再練一次");r.cl("vb-companion").onClick();r.cl("vb-people").children[1].props.onClick();r.click("記住了");
  assert.deepEqual(r.cheers,[["c2",1,0]]);
});
test("VB13 等回覆時角色被移除仍顯示舊台詞",async()=>{
  const w=wait(),r=rig(rows(1),{cheer:()=>w.pending});r.click("記住了");r.chars.shift();r.win.dispatchEvent(new CustomEvent("characters-updated"));w.finish("已刪角色");await tick();
  assert.notEqual(r.cl("vb-said")?.children,"已刪角色");
});
test("VB14 實際刪角後完成本輪，重建私聊",async()=>{
  await chat.hydrateChatStorage();const c=createCharacter({name:"甲",persona:"在外地",tags:[],avatar:null} as never);
  saveCharacters([c]);chat.createOrGetSession(c.id);const r=rig(rows(1),{chars:[c],cheer:v.sayVocabCheer});
  await cleanupDeletedCharacter(c,false);saveCharacters([]);assert.ok(!chat.loadChatSessions().some(s=>s.contactId===c.id));
  r.click("記住了");await tick();assert.ok(!chat.loadChatSessions().some(s=>s.contactId===c.id));
});
test("VB15 同一輪最後的回呼連按兩次",()=>{
  const r=rig(rows(1)),a=r.cl("vb-pill is-main");a.onClick();a.onClick();assert.equal(r.cheers.length,1);
});
test("VB16 兩頁交錯寫入少一個字",()=>{
  const a=rig(),b=rig([],{db:a.db});a.one("cat");b.one("dog");assert.deepEqual(a.db.list.map((x:any)=>x.word),["cat","dog"]);
});
test("VB17 刪除後另一頁按書籤又復活",()=>{
  const a=rig([word()]),b=rig([],{db:a.db});a.del("cat");assert.equal(a.db.list.length,0);
  b.view().find(x=>x.props.mark&&!x.props.mark.props.disabled)!.props.mark.props.onClick();assert.equal(a.db.list.length,0);
});
test("VB18 載入失敗被當空，新增覆蓋原檔",()=>{
  const k=v.VOCAB_KEY,original=JSON.stringify([word("old")]);let raw=original,fail=true;
  const mod=unit("lib/vocab.ts",{"./kv-db":{registerKvMigration(){},kvGet:()=>{if(fail)throw Error("讀取失敗");return raw},kvSet:(_k:string,x:string)=>raw=x},"./future-letters":{localDateString},"./calendar-utils":cal});
  const list=mod.loadVocab();fail=false;mod.saveVocab([...list,word("new")]);assert.ok(mod.loadVocab().some((x:any)=>x.word==="old"),k);
});
test("VB19 原檔兩筆同編號，答一個變兩個",()=>{
  v.saveVocab([word("cat",{id:"a"}),word("dog",{id:"a"})]);const r=rig(v.loadVocab());r.click("記住了");
  assert.equal(r.db.list.filter((x:any)=>x.box===2).length,1);
});
test("VB20 超過上限還原後只按書籤也掉第一筆",()=>{
  const l=rows(5001);kvSet(v.VOCAB_KEY,JSON.stringify(l));const saved=v.loadVocab();saved.at(-1)!.mark=true;v.saveVocab(saved);
  assert.ok(v.loadVocab().some(x=>x.id===l[0].id));
});
test("VB21 舊檔有負數錯題次數，答錯仍不在錯題本",()=>{
  v.saveVocab([word("cat",{wrong:-1})]);const r=rig(v.loadVocab());r.click("再練一次");r.click("看錯題本");assert.ok(r.label("把 cat 移出錯題本"));
});
test("VB22 錯題日期不是字串，使整個 App 讀不到",()=>{
  v.saveVocab([word("a",{wrong:1,wrongAt:12}),word("b",{wrong:1,wrongAt:first})]);const r=rig(v.loadVocab());assert.doesNotThrow(()=>r.view());
});
test("VB23 答題存檔失敗畫面和資料不一致",()=>{
  const r=rig(rows(1),{fail:true});assert.throws(()=>r.click("記住了"),/無法寫入/);assert.equal(r.db.list[0].box,1);assert.equal(r.label("第 1 格，1 個")!==undefined,true);
});
import {saveApiConfigs,loadBindingConfig,saveBindingConfig} from "../../lib/settings-storage";
import {loadChatAppSettings,saveChatAppSettings} from "../../lib/chat-storage";
function model(content:string,finish="stop",pause?:Promise<any>){
  const c=createCharacter({name:"海",persona:"{{char}}是木匠",exampleDialogue:"{{user}}，天冷嗎",tags:[],avatar:null} as never);
  saveCharacters([c]);saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m"} as never]);
  const b=loadBindingConfig();b.globalDefaults={...b.globalDefaults,apiConfigId:"a"};saveBindingConfig(b);
  const calls:string[]=[];globalThis.fetch=async (_,opts:any)=>{
    calls.push(JSON.parse(opts.body).messages[0].content);if(pause)await pause;
    return new Response(JSON.stringify({choices:[{message:{content},finish_reason:finish}]}),{status:200,headers:{"content-type":"application/json"}});
  };return {c,calls,run:()=>v.sayVocabCheer(c.id,3,1)};
}
test("VB24 正式生成期間離開又刪角，慢回覆寫回私聊",async()=>{
  const w=wait(),m=model("辛苦了","stop",w.pending);chat.createOrGetSession(m.c.id);
  let response!:Promise<string>;const r=rig(rows(1),{chars:[m.c],cheer:(...a:Parameters<typeof v.sayVocabCheer>)=>response=v.sayVocabCheer(...a)});r.click("記住了");r.close();
  try{assert.equal(m.calls.length,1);await cleanupDeletedCharacter(m.c,false);saveCharacters([]);assert.ok(!chat.loadChatSessions().some(s=>s.contactId===m.c.id))}
  finally{w.finish()}
  await response;assert.ok(!chat.loadChatSessions().some(s=>s.contactId===m.c.id));
});
test("VB25 模型明確標示已截斷的半句",async()=>{
  const m=model("我想先幫你把","length");assert.notEqual(await m.run(),"我想先幫你把");
});
test("VB26 內心行取代真正的鼓勵",async()=>{
  const m=model("[內心]不要讀出來[/內心]\n今天好棒");assert.equal(await m.run(),"今天好棒");
});
test("VB27 台灣用語開關沒有效果",async()=>{
  saveChatAppSettings({...loadChatAppSettings(),taiwanPhrasing:false});const m=model("好");await m.run();
  assert.equal(loadChatAppSettings().taiwanPhrasing,false);assert.doesNotMatch(m.calls[0],/台灣用語/);
});
test("VB28 喇叭會優先用非本機語音",()=>{
  assert.equal(speech.pickEnglishVoice([{lang:"en-GB",localService:true,default:true},{lang:"en-US",localService:false,default:false}])?.localService,true);
});
function player(fail=false){
  let failed=false;const queue:any[]=["其他 App"],doc=new EventTarget();
  const voice={lang:"en-US"},synth={speak:(x:any)=>{if(fail)throw Error("無語音");queue.push(x)},cancel:()=>queue.splice(0)};
  const m=mount(app,"SpeakButton",{},{window:{speechSynthesis:synth},document:doc,SpeechSynthesisUtterance:class {}});
  return {queue,failed:()=>failed,show:(off=false)=>m.render({voice,text:"rain",off,onFail:(f:boolean)=>failed=f})[0].props,close:m.close};
}
test("VB29 翻卡把其他 App 的朗讀一起取消",()=>{
  const p=player();p.show().onClick();p.show(true);assert.deepEqual(p.queue,["其他 App"]);
});
test("VB30 朗讀失敗沒有提示",()=>{
  const p=player();p.show().onClick();p.queue[1].onerror({error:"synthesis-failed"});const b=p.show();
  assert.ok(p.failed()||b.title||b["aria-description"]||b["aria-invalid"]);
});
test("VB31 發音同步拋錯，按鈕持續顯示正在唸",()=>{
  const p=player(true);assert.throws(()=>p.show().onClick(),/無語音/);assert.ok(!p.show()["data-speaking"]);
});
test("VB32 開啟全部單字分布仍套用上一次只看書籤",()=>{
  const r=rig(rows(1));r.click("單字庫");r.cl("vb-only").onClick();r.click("複習");r.label("更多").onClick();r.click("單字分布");
  assert.ok(r.label("刪除 a0"));
});
test("VB33 指定昨日的查手機摘要卻用今日統計",()=>{
  v.saveVocab([word("新字",{due:localDateString()})]);
  const y=new Date();y.setDate(y.getDate()-1);assert.match(collectPeekSummaries(["vocab"],y).vocab!,/待複習 0 個/);
});
test("VB34 重開後本輪進度消失，結算只算最後一字",()=>{
  const r=rig(rows(2));r.click("再練一次");r.reopen();r.click("記住了");assert.deepEqual(r.cheers,[["c1",2,1]]);
});
test("VB35 有些行沒讀懂，一個都加入不了時仍顯示上次成功",()=>{
  const r=rig();r.bulk("cat：貓");r.textarea().onChange({target:{value:"沒有翻譯"}});
  assert.doesNotMatch(r.cl("vb-small vb-notice")?.children??"",/加了 1 個/);
});
test("VB36 單字前後空白裁掉後仍可存純零寬字",()=>{
  const r=rig();r.one(" \u200B ");assert.equal(r.db.list.length,0);
});
test("VB37 錯題本移除最後一項後仍說從沒忘過",()=>{
  const r=rig([word()]);r.click("再練一次");r.click("看錯題本");r.click("移出");
  assert.ok(!r.view().some(x=>String(x.props.children).includes("沒有忘過的字")));
});
test("對照 V01 無效日期和 V02 補 ID 已修正，分格邊界、跨月年、閏日、週日到週一",()=>{
  kvSet(v.VOCAB_KEY,JSON.stringify([{word:"a",meaning:"甲",id:"vw_fix_1",due:"bad",box:9},{word:"b",meaning:"乙",box:-1}]));
  const l=v.loadVocab();assert.equal(v.dueWords(l).length,2);assert.notEqual(l[0].id,l[1].id);assert.deepEqual(l.map(x=>x.box),[6,1]);
  assert.equal(v.applyAnswer(l[1],true,"2024-02-28").due,"2024-03-01");assert.equal(v.applyAnswer(l[0],true,"2023-12-31").due,"2024-01-30");
  assert.equal(v.applyAnswer(l[1],false,"2024-12-29").due,"2024-12-30");
  assert.equal(v.dueWords([word(),word("a",{due:"2024-03-01"})],first).length,1);
  const tz=process.env.TZ;try{for(const z of ["Asia/Taipei","America/New_York"]){process.env.TZ=z;assert.equal(v.applyAnswer(l[1],false,"2024-03-10").due,"2024-03-11")}}finally{process.env.TZ=tz}
});
test("對照 空白與各種數字、emoji、換行、音標、空庫、新增上限及退回",()=>{
  const r=rig();r.label("加單字").onClick();assert.equal(btn(r.view(),"加進來").disabled,true);r.back();
  for(const s of ["0","-1","1.5","1,000","０２","👨‍👩‍👧"]){r.one(" "+s+" ");assert.equal(r.db.list.at(-1).word,s)}
  assert.equal(v.parseBulk("\t \ncat /kæt/：貓\r\nwell-known - 著名").length,2);
  const l=rows(4999),x=v.addWords(l,[word("A"),word("B")]);assert.equal(x.words.length,5000);assert.equal(x.words[0].id,l[0].id);assert.equal(x.left[0].word,"B");
  const bad=rig();bad.bulk("不懂");assert.equal(bad.textarea().value,"不懂");assert.match(bad.cl("vb-small vb-notice").children,/沒有看懂/);
});
test("對照 每輪 20、超量、書籤、晚回應、錯題日期同分、80／81、無角色",async()=>{
  const w=wait(),r=rig(rows(21),{cheer:()=>w.pending});assert.equal(r.label("本輪已複習")["aria-valuemax"],20);
  for(let i=0;i<20;i++)r.click("記住了");assert.equal(r.cheers.length,1);r.click("再背 1 個");w.finish("上一輪");await tick();
  assert.ok(!r.cl("vb-said"));assert.equal(r.label("本輪已複習")["aria-valuemax"],1);
  const no=rig([word()],{chars:[]});no.click("記住了");assert.equal(no.cheers.length,0);
  const x=rig(rows(81).map(t=>({...t,wrongAt:first,wrong:1,mark:true})));x.click("錯題本");assert.ok(x.label("把 a0 移出錯題本"));assert.ok(!x.label("把 a80 移出錯題本"));
  x.click("再看更多");assert.ok(x.label("把 a80 移出錯題本"));x.click("複習");x.click("記住了");assert.ok(x.db.list[0].mark);
});
test("對照 模型一次、長度、空白回退、斷線、角色卡和查手機可見範圍",async()=>{
  for(const s of ["   ","字".repeat(500),"陪你\n多餘"]){const m=model(s),line=await m.run();assert.equal(m.calls.length,1);assert.ok(line.trim()&&line.length<=40);
    assert.match(m.calls[0],/海是木匠/);assert.match(m.calls[0],/天冷嗎/);assert.match(m.calls[0],/複習完 3 個單字，其中忘了 1 個/);if(s.startsWith("陪你"))assert.equal(line,"陪你")}
  const m=model("");globalThis.fetch=async()=>{throw Error("斷線")};assert.ok(await m.run());
  v.saveVocab([word("私密文字")]);assert.doesNotMatch(collectPeekSummaries(["vocab"]).vocab!,/私密文字/);
});

test("VZ01 兩頁同時開，刪字後另一頁按記住不該結算已刪字",()=>{
 const a=rig([word()]),b=rig([],{db:a.db});a.del("cat");b.click("記住了");assert.equal(a.db.list.length,0);assert.equal(b.cheers.length,0);
});
test("VZ02 答題時未能存檔應有回饋",()=>{
 const r=rig([word()],{unread:true});r.click("記住了");assert.equal(r.db.list[0].box,1);
 assert.ok(r.view().some(x=>/沒讀到|還沒存|失敗/.test(String(x.props.children))));
});
test("VZ03 刪除時未能存檔應有回饋",()=>{
 const r=rig([word()],{unread:true});r.click("單字庫");r.label("刪除 cat").onClick();r.click("確定刪？");assert.equal(r.db.list.length,1);
 assert.ok(r.view().some(x=>/沒讀到|還沒存|失敗/.test(String(x.props.children))));
});
test("VZ04 兩頁同日打開僅有的一題，分別按記住了",()=>{
 const a=rig([word()]),b=rig([],{db:a.db});a.click("記住了");b.click("記住了");assert.equal(a.db.list[0].box,2);
});
test("VZ05 合法及不合法行混合，保留未成功的草稿",()=>{
 const r=rig(rows(4999));r.bulk("cat：貓\n\u200b：義\n12:30\t十二點半");assert.equal(r.db.list.length,5000);assert.equal(r.textarea().value,"\u200b：義\n12:30\t十二點半");
});
test("VZ06 批量新增遇到沒讀到存檔，應保留文字和報錯",()=>{
 const r=rig([],{unread:true});r.bulk("cat：貓");assert.equal(r.textarea().value,"cat：貓");assert.match(r.cl("vb-small vb-notice").children,/還沒存/);
});
