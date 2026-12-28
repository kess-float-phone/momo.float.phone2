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
    useReducer:(fn:any,start:any)=>{const i=cursor++;if(!(i in slots))slots[i]=start;return [slots[i],(v:any)=>slots[i]=fn(slots[i],v)]},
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
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import * as tag from "../../lib/letter-tag";
import * as post from "../../lib/letter-post";
import * as time from "../../lib/character-time";
import * as anchors from "../../lib/date-anchors";
import * as chats from "../../lib/chat-line-notes";
import * as short from "../../lib/short-term-assembler";
import * as scenes from "../../lib/worldbook-scenes";
import * as groups from "../../lib/worldbook-groups";
import * as chain from "../../lib/worldbook-chain";
import * as macro from "../../lib/macro-engine";
import * as names from "../../lib/user-macro";
import {isWorldBookEntryActivated} from "../../lib/llm-prompt-assembler";
import * as digits from "../../lib/number-draft";
import * as order from "../../lib/time-order";
const day="2024-02-29T12:00:00+08:00",at="2024-02-28T02:00:00Z";
const item=(p:any={})=>({id:"x",characterId:"a",writtenAt:"2024-02-27T00:00:00Z",title:"信封",body:"想念",deliverOn:"2024-02-28",delivered:false,...p});
const pending=(p:any={})=>item({from:"user",delivered:true,deliveredAt:at,replyPending:true,...p});
const msg=(content:string,p:any={})=>({id:"msg",createdAt:day,role:"user",content,...p});
const app="components/letters/letters-app.tsx",write="components/letters/letter-write.tsx",envelope="components/letters/letter-envelope.tsx";
function gate(){let open!:(v?:any)=>void;const ready=new Promise<any>(r=>open=r);return {open,ready}}
function box(shared=new Map<string,string>()){
 const data=new Map<string,string>();
 const env:any={clock:day,zone:"Asia/Taipei",chars:[{id:"a",name:"阿生",persona:"{{char}}會插花",personality:"慢熱"},{id:"b",name:"阿明"}],messages:[],calls:[],recalls:[],hidden:[],books:[],shared:true,api:true,
  sessions:[{id:"chat",contactId:"a"}],plans:{user:[],character:[]},tasks:[],offline:[],out:async()=>({content:"寄達日：2024-03-10\n標題：平安\n一路順風"})};
 const localStorage={getItem:(k:string)=>shared.get(k)??null,setItem:(k:string,v:string)=>shared.set(k,v),removeItem:(k:string)=>shared.delete(k)};
 const window=Object.assign(new EventTarget(),{localStorage,matchMedia:()=>({matches:false}),setTimeout:(fn:any)=>env.tasks.push(fn),clearTimeout(){}});
 class Clock extends Date{constructor(...args:any[]){super(...(args.length?args:[env.clock]) as [any])}static now(){return Date.parse(env.clock)}}
 const globals={Date:Clock,window,localStorage,document:{querySelector:()=>env.off?{}:null},navigator:{}};
 const mods:any={"./time-order":order,"./number-draft":digits,"./kv-db":{registerKvMigration(){},kvGet:(k:string)=>data.get(k),kvSet:(k:string,v:string)=>data.set(k,v)},
 "./character-storage":{loadCharacters:()=>env.chars},"./character-view":{visibleCharacters:(_:string,c:any[])=>c.filter(i=>!env.hidden.includes(i.id))},
 "./gone":{isCharacterGone:(id:string)=>!env.chars.some((x:any)=>x.id===id)},"./character-time":time,"./letter-post":post,"./date-anchors":anchors,
 "./calendar-storage":{loadOwnerCalendarPlans:(owner:string)=>[{items:env.plans[owner]}]},"./her-corrections":{cancelledPlanItems:()=>[]},
 "./chat-storage":{loadChatSessions:()=>env.sessions,createOrGetSession:(id:string)=>env.sessions.find((s:any)=>s.contactId===id)??{id},
 loadChatMessages:(id:string)=>env.messages.filter((m:any)=>(m.sessionId??"chat")===id),
 pushChatMessage:(m:any)=>env.messages.push(m),deleteChatMessagesByIds:(_:string,ids:string[])=>env.messages=env.messages.filter((m:any)=>!ids.includes(m.id)),
 updateChatMessage:(id:string,p:any)=>Object.assign(env.messages.find((m:any)=>m.id===id),p),isReadingDiscussMessage:()=>false},
 "./chat-offline-storage":{loadChatOfflineTurns:()=>env.offline},"./chat-line-notes":chats,"./short-term-assembler":short,
 "./user-macro":names,"./macro-engine":macro,"./worldbook-groups":groups,"./worldbook-scenes":scenes,"./worldbook-chain":chain,"./llm-prompt-assembler":{isWorldBookEntryActivated},
 "./real-world/types":{loadRealWorldSettings:()=>({user:{timeZone:env.zone}})},"./real-world/prompt":{appRealWorldSection:()=>"",resolveAiSelfModelName:()=>""},
 "./settings-storage":{resolveUserIdentity:()=>({name:"小滿",bio:"打棒球"}),loadApiConfigs:()=>env.api?[{id:"test",defaultModel:"test"}]:[],loadBindingConfig:()=>({}),
 resolveAppBinding:()=>({apiConfigId:"test",worldBookIds:["mine"]}),loadWorldBooks:()=>env.books},
 "./provider-error-text":{NO_API_MESSAGE:"未設定"},"./api-helpers":{simpleLLMCall:async(_:any,m:any)=>{env.calls.push(m);return env.out()}},
 "./length-limits":{lengthLimitText:()=>"",lengthTokenCap:()=>1200},"./example-dialogue":{exampleDialogueSection:()=>"口吻範例"},
 "./memory-types":{isShortTermSourceAllowed:()=>env.shared},"./memory-storage":{loadMemoryConfig:()=>({})},
 "./memory-service":{retrieveCoreMemoriesForPrompt:async()=>["核心"],retrieveMemoriesForPrompt:async(_:any,q:any,__ :any,o:any)=>{env.recalls.push([q,o]);await env.wait?.();return ["長期"]}},
 "./memory-injector":{formatLongTermMemories:String,formatCoreMemories:String},
 "./handwriting":{characterHandwritingFamily:()=>"font"},"./recent-character":{pickDefaultCharacterId:(list:any[])=>list[0]?.id??""},
 "./tone-rule":{withTone:()=>[],toneAfter:(s:string)=>s},"./house-prose":{houseProse:()=>[]}};
 const load=(key:string)=>mods["./"+key]=unit("lib/"+key+".ts",mods,globals);
 const resumeAddition=localFn("lib/dream-story.ts","resumeAddition");mods["./dream-story"]={resumeAddition,joinResume:localFn("lib/dream-story.ts","joinResume",{resumeAddition})};
 load("gone");load("character-view");const runs=load("generation-runs");load("generation-journal");load("auto-api-pause");load("llm-cut");load("app-character-context");
 const notice=load("letter-notices"),f=load("future-letters"),h=load("his-letters");
 const imp:any=Object.fromEntries(Object.entries(mods).map(([k,v])=>[k.replace("./","@/lib/"),v]));
 const labels=imp["./letter-labels"]=unit("components/letters/letter-labels.ts",imp,globals);
 imp["./letter-scene"]={...unit("components/letters/letter-scene.tsx",imp,globals),preloadLetterScene:async()=>{},preloadNewLetter:async()=>{}};
 imp["@/lib/use-generation-running"]={useGenerationRunning:runs.isGenerationRunning,useGenerationFailure(){}};
 const first=()=>f.loadFutureLetters()[0];
 const screen=()=>{const m=mount(app,"LettersApp",imp,globals);const draw=()=>m.render({onClose(){}});draw();return draw};
 const paper=(id="a")=>{const m=mount(write,"LetterWrite",imp,globals);const draw=()=>m.render({characterId:id,name:id,onSealed:(v:any)=>env.seal=v});draw();
 const field=()=>draw().find(n=>n.type==="textarea").props,send=()=>draw().find(n=>n.props.className==="letter-pill").props.onClick();
 return {draw,send,field,close:m.close,type:(v:string)=>field().onChange({target:{value:v}}),mode:(i:number)=>draw().filter(n=>n.props.role==="tab")[i].props.onClick()}};
 return {f,h,env,notice,labels,imp,globals,runs,data,mods,screen,first,paper};
}
const letter=(v:string,title="平安")=>"標題："+title+"\n幾天後寄到："+v+"\n正文";
const days=(v:string)=>tag.parseLetterInReply(letter(v))?.days;
test("對照 T01、T02、T03 新規格、T04，天數、全形和換行",()=>{
 assert.equal(days(" "),undefined);
 for(const [v,n] of [["-30",1],["0",1],["1",1],["２．９",3],["2.5",3],["2.4",2],[" 365 ",365],["366",365],["1,000",365],["１，０００",365]] as const)assert.equal(days(v),n);
 assert.equal(tag.parseLetterInReply("標題： 新年🙂 \r\n幾天後寄到：3\r\n第一行\n第二行")?.body,"第一行\n第二行");
 assert.equal(box().notice.mentionsHisLetter("上週的轉帳收到了嗎？","character"),false);
});
test("LE01 省略前導零的小數",()=>assert.equal(days(".5"),1));
test("LE02 錯誤分組逗號",()=>assert.equal(days("1,2"),undefined));
test("LE03 兩個候選天數",()=>assert.equal(days("3 或 7 天"),undefined));
test("LE04 數字中間中文句點",()=>assert.equal(days("２。９"),3));
test("LE05 60 字標題邊界",()=>assert.ok(tag.parseLetterInReply(letter("1","字".repeat(59)+"🐿"))?.title.isWellFormed()));
test("LE06 信內再次出現標題吃掉開頭",()=>assert.match(tag.parseLetterInReply(letter("1")+"\n標題：一首詩\n今天真好")!.body,/正文/));
test("LE07 缺少起點與短收尾不能露出內文",()=>assert.doesNotMatch(tag.stripLetterFromReply("你好\n"+letter("2")+"\n[/信]"),/正文/));
test("LE08 群裡殘信前面多一行說明",()=>assert.doesNotMatch(tag.stripLetterFromReply("你好\n[寄信]\n這是我的信\n"+letter("3")),/正文/));
test("LE09 同一訊息兩段遺失開頭的信",()=>assert.doesNotMatch(tag.stripLetterFromReply("好\n"+letter("1")+"[/寄信]\n"+letter("2")+"[/寄信]"),/正文/));
test("LE10 全形數字日期未辨識",()=>assert.equal(box().f.parseLetterOutput("寄達日：２０２４－０３－１０\n標題：你好\n正文").deliverOn,"2024-03-10"));
test("LE11 日期多打一位",()=>assert.equal(box().f.parseLetterOutput("寄達日：2024-03-123\n標題：你好\n正文").deliverOn,"2024-03-30"));
test("LE12 只有簡體欄位名沒有正文",()=>assert.equal(box().f.parseLetterOutput("寄达日：2024-03-10\n标题：你好"),null));
test("LE13 正文寫到「標題」前半消失",()=>assert.match(box().f.parseLetterOutput("寄達日：2024-03-10\n親愛的小滿\n標題：這封信\n正文").body,/親愛的小滿/));
test("LE14 時間減一天",()=>{
 const before=process.env.TZ;try{process.env.TZ="America/Los_Angeles";assert.equal(box().labels.penDate("2024-02-29"),"2024.02.29")}finally{process.env.TZ=before}
});
test("LE15 實際寄達超早",()=>{const l=item({writtenAt:day,deliverOn:"2024-01-01"});assert.ok(+post.letterArrival(l,"Asia/Taipei")>=Date.parse(day)+21600000)});
test("對照 跨年、週起算、閏年、三天到一年、壞日期、夏令時間、最早 6 小時",()=>{
 assert.equal(post.nextDay("2024-02-28"),"2024-02-29");assert.equal(post.nextDay("2024-12-31"),"2025-01-01");
 assert.equal(anchors.futureDaysIn("下週一","2024-12-29")[0].day,"2024-12-30");
 assert.equal(post.zonedInstant("2025-03-09",600,"America/New_York").toISOString(),"2025-03-09T14:00:00.000Z");
 const {f}=box();for(const [date,result] of [["2024-02-28","2024-03-03"],["2025-02-29","2024-03-30"],["2026-02-28","2025-02-28"]])
 assert.equal(f.parseLetterOutput("寄達日："+date+"\n標題：信\n正文").deliverOn,result);
 const l=item({writtenAt:"2024-02-29T23:59Z",deliverOn:"2024-03-01"});assert.ok(+post.letterArrival(l,"Pacific/Kiritimati")>=Date.parse(l.writtenAt)+21600000);
});
test("LE16 自己寄的包裹算成提到他的信",()=>assert.equal(box().notice.mentionsHisLetter("你寄給我的包裹到了","user"),false));
test("對照 LE17 電子信箱滿了",()=>assert.equal(box().notice.mentionsHisLetter("我的電子信箱滿了","user"),false));
test("LE18 傳來的信件",()=>assert.equal(box().notice.mentionsHisLetter("昨天已經讀完你寫給我的信件了","user"),true));
test("LE19 只問包裹卻被當成已問",()=>assert.equal(box().notice.mentionsHisLetter("我寄給妳的包裹收到了嗎？","character"),false));
test("LE20 訊息較晚且使用不同時區",()=>{
 const {env,notice}=box();env.messages=[msg("我看到那封信",{createdAt:"2024-12-31T23:00:00Z"})];assert.equal(notice.hisLetterCameUp("a","2025-01-01T00:00:00+08:00"),true);
});
test("LE21 較早的拒絕被算到信到之後",()=>{
 const {env,notice}=box();env.messages=[msg("不要再問我",{createdAt:"2025-01-01T00:00:00+08:00"})];assert.equal(notice.toldNotToAsk("a","2024-12-31T23:00:00Z"),false);
});
test("LE22 對方拒收的訊息仍算已問過",()=>{
 const {env,notice}=box();env.messages=[msg("那封信呢？",{role:"assistant",status:"rejected"})];assert.equal(notice.hisLetterCameUp("a",at),false);
});
test("LE23 提醒不要問別的事",()=>{
 const {env,notice}=box();env.messages=[msg("記得不要問老闆薪水喔")];assert.equal(notice.toldNotToAsk("a",at),false);
});
test("LE24 群裡明說是別人的信",()=>{
 const {env,notice}=box();env.sessions=[{id:"chat",isGroup:true,participantIds:["a","b"]}];env.messages=[msg("阿明，你的信收到了！")];
 assert.equal(notice.hisLetterCameUp("a",at),false);
});
test("LE25 信件內心不是問出口",()=>{
 const {env,notice}=box();env.messages=[msg("午安[內心]她收到那封信了嗎[/內心]",{role:"assistant"})];assert.equal(notice.hisLetterCameUp("a",at),false);
});
test("LE26 別再問的離線對談",()=>{
 const {env,notice}=box();env.offline=[{createdAt:day,userContent:"不要再問我信了"}];assert.equal(notice.toldNotToAsk("a",at),true);
});
test("LE27 和另一角色的約定進私聊",()=>{
 const {env,h}=box();env.plans.user=[{id:"n",title:"和阿明去看診",date:"2024-03-01",kind:"meetup"}];
 assert.doesNotMatch(h.hisLetterOffer("a","小滿",{his:"",hers:""}),/阿明去看診/);
});
test("LE28 使用者私人的生日安排出現在角色提示",()=>{
 const {env,h}=box();env.plans.user=[{id:"n",title:"媽媽生日，去私密病房",date:"2024-03-01",source:"manual"}];
 assert.doesNotMatch(h.hisLetterOffer("a","小滿",{his:"",hers:""}),/私密病房/);
});
test("LE29 角色卡 ISO 生日遺失",()=>assert.equal(box().h.specialDaysAhead("a","小滿",{his:"生日：1996-03-01",hers:""}).length,1));
test("LE30 全形生日遺失",()=>assert.equal(box().h.specialDaysAhead("a","小滿",{his:"",hers:"生日：３月１日"}).length,1));
test("LE31 重試清除信箱後殘留信的全文",()=>{
 const {env,h,f}=box();assert.ok(h.keepHisLetter("a",{title:"心事",body:"去診所",days:2}));h.withdrawHisLetters("a",at);assert.equal(f.loadFutureLetters().length,0);assert.doesNotMatch(JSON.stringify(env.messages),/去診所/);
});
test("LE32 不同時區的重試沒有撤信",()=>{
 const {f,h}=box();f.saveFutureLetters([item({own:true,writtenAt:"2024-12-31T23:30:00Z"})]);h.withdrawHisLetters("a","2025-01-01T00:00:00+08:00");assert.equal(f.loadFutureLetters().length,0);
});
test("LE33 全部暫停後仍收到主動寫信",()=>{
 const {h,data}=box();data.set("float_auto_api_paused_v1","1");assert.equal(h.hisLetterOffer("a","小滿",{his:"",hers:""}),"");
 assert.equal(h.keepHisLetter("a",{title:"今天",body:"好",days:1}),null);
});
test("LE34 信還藏在路上卻可偷看",()=>{
 const {h,screen}=box();h.keepHisLetter("a",{title:"明天",body:"秘密",days:2});
 assert.ok(!JSON.stringify(screen()().map(n=>n.props.children)).includes("偷看一眼"));
});
test("對照 同角色開關、天數、門檻前後、取消、偷看後重試及撤回",()=>{
 const {env,h,notice,f}=box();env.messages=[msg("你的信收到",{isRetracted:true})];assert.equal(notice.hisLetterCameUp("a",at),false);
 env.plans.character=[{id:"1",agreed:true,title:"取消約定",date:"2024-03-02",cancelled:{id:"n"}}];
 assert.deepEqual(h.specialDaysAhead("a","小滿",{his:"生日：3月1日",hers:""}),["你的資料裡寫的「生日：3月1日」，還有 1 天"]);
 assert.equal(h.getHisLetterDays("a"),7);for(const v of [0,-1,1.5,61])h.setHisLetterDays("a",v);assert.equal(h.getHisLetterDays("a"),7);
 h.setHisLetterDays("a",60);assert.equal(h.getHisLetterDays("a"),60);h.setHisLetterDays("a",1);
 h.setHisLettersOn("a",false);assert.equal(h.canWriteHisLetter("a"),false);assert.equal(h.canWriteHisLetter("b"),true);
 h.setHisLettersOn("a",true);const now=Date.parse(day);const l=h.keepHisLetter("a",{title:"心事",body:"秘密",days:1});
 assert.equal(h.canWriteHisLetter("a",now+86400000),false);f.markFutureLetterPeeked(l.id);h.withdrawHisLetters("a",at);assert.equal(f.loadFutureLetters().length,1);
 f.deleteFutureLetter(l.id);assert.equal(h.canWriteHisLetter("a",now+86399999),false);assert.equal(h.canWriteHisLetter("a",now+86400000),true);
});
test("LE35 刪角色後仍寫入新信",async()=>{
 const {env,f}=box(),g=gate();env.out=()=>g.ready;const p=f.writeFutureLetter("a");await tick();env.chars=env.chars.slice(1);g.open({content:"正文"});await p;assert.equal(f.loadFutureLetters().length,0);
});
test("LE36 等待記憶時刪除慢信還是送出",async()=>{
 const {env,f}=box(),g=gate();env.wait=()=>g.ready;f.saveFutureLetters([pending()]);const p=f.writeSlowLetterReply("x");await tick();f.deleteFutureLetter("x");g.open();await p;assert.equal(env.calls.length,0);
});
test("LE37 半篇續寫中刪角",async()=>{
 const {env,f,first}=box(),g=gate();env.out=()=>g.ready;f.saveFutureLetters([pending({replyPending:false,reply:"第一行",replyCut:true})]);
 const p=f.finishSlowLetterReply("x");await tick();env.chars=env.chars.slice(1);g.open({content:"第二句"});await p;assert.equal(first().reply,"第一行");
});
test("LE38 等待記憶時收回聊天仍送入提示",async()=>{
 const {env,f}=box(),g=gate();env.messages=[msg("秘密約定地點")];env.wait=()=>g.ready;const p=f.writeFutureLetter("a");await tick();env.messages[0].isRetracted=true;g.open();await p;assert.doesNotMatch(env.calls[0][1].content,/秘密約定地點/);
});
test("LE39 角色卡、記憶取得一方失敗仍要保留另一方",async()=>{
 const {mods,f,env}=box();mods["./memory-service"].retrieveMemoriesForPrompt=async()=>{throw Error("斷線")};await f.writeFutureLetter("a");assert.match(env.calls[0][0].content,/核心/);
});
test("LE40 世界書掃描一則卻讀到更早聊天",async()=>{
 const {env,f}=box();env.books=[{id:"mine",entries:[{uid:1,key:"藍莓",scanDepth:1,content:"喜歡藍莓蛋糕"}]}];env.messages=[msg("看見藍莓"),msg("早安",{id:"new"})];
 await f.writeFutureLetter("a");assert.doesNotMatch(env.calls[0][0].content,/藍莓蛋糕/);
});
test("LE41 長信開頭的事件沒有拿來找記憶",async()=>{
 const {env,f}=box();f.saveFutureLetters([pending({body:"大學畢業"+"好".repeat(800)})]);await f.writeSlowLetterReply("x");assert.match(env.recalls[0][0],/大學畢業/);
});
test("LE42 暫停自動功能仍自動發回信請求",async()=>{
 const {data,env,f}=box();data.set("float_auto_api_paused_v1","1");f.saveFutureLetters([pending()]);f.deliverDueFutureLetters();await tick();assert.equal(env.calls.length,0);
});
test("LE43 信到立刻看到未來回信的隱藏紀錄",async()=>{
 const {env,f,first}=box();env.clock=at;env.out=async()=>({content:"尚未寫的回覆"});f.saveFutureLetters([pending()]);await f.writeSlowLetterReply("x");assert.ok(first().replyDraft);
 assert.doesNotMatch(JSON.stringify(env.messages),/尚未寫的回覆/);
});
test("LE44 已刪在途的回信留下全文",async()=>{
 const {env,f,first}=box();env.clock=at;env.out=async()=>({content:"在途回信秘密"});f.saveFutureLetters([pending()]);await f.writeSlowLetterReply("x");assert.ok(first().replyDraft);
 f.deleteFutureLetter("x");assert.doesNotMatch(JSON.stringify(env.messages),/在途回信秘密/);
});
test("LE45 無效到期時間提前公開",()=>{
 const {f}=box();f.saveFutureLetters([pending({replyPending:false,replyDraft:"在途",replyDueAt:"broken"})]);assert.equal(f.postDueReplies(),0);
});
test("LE46 送達前刪慢信仍顯示寄出",()=>{
 const {env,f}=box();const l=f.sendSlowLetter("a","明日",1).letter;f.deleteFutureLetter(l.id);assert.equal(env.messages.length,0);
});
test("LE47 時區設定與信內今天打架",async()=>{
 const {env,f}=box();env.zone="America/Los_Angeles";env.clock="2024-03-01T00:30+08:00";await f.writeFutureLetter("a");assert.match(env.calls[0][0].content,/今天（小滿那邊）是 2024-02-29/);
});
test("LE48 慢信寄達日取裝置日",()=>{
 const {env,f}=box();env.zone="America/Los_Angeles";env.clock="2024-03-01T00:30+08:00";assert.equal(f.sendSlowLetter("a","你好",1).letter.deliverOn,"2024-03-01");
});
test("LE49 回覆跨午夜讓選好的日期變動",async()=>{
 const {env,f}=box();env.clock="2024-02-29T23:59:59+08:00";env.out=async()=>{env.clock="2024-03-01T00:00:01+08:00";return {content:"寄達日：2024-03-03\n標題：你好\n正文"}};
 assert.equal((await f.writeFutureLetter("a")).letter.deliverOn,"2024-03-03");
});
test("LE50 登記好信後推送失敗沒有補發",()=>{
 const {env,mods,f}=box();const c=mods["./chat-storage"],push=c.pushChatMessage;c.pushChatMessage=()=>{throw Error("中斷")};
 f.saveFutureLetters([item()]);f.deliverDueFutureLetters();c.pushChatMessage=push;f.deliverDueFutureLetters();assert.equal(env.messages.length,1);
});
test("對照 提示含角色卡、身分、綁定書、常駐與巨集，略過停用、非此場景、已收回和分享關閉",async()=>{
 const {env,f}=box();env.books=[{id:"mine",entries:[{uid:1,key:"野餐",content:"{{char}}和{{user}}愛登山"},{uid:2,constant:true,content:"常駐"},
 {uid:3,constant:true,disable:true,content:"停用資料"},{uid:4,constant:true,scenes:["private"],content:"私聊限定"}]},{id:"unbound",entries:[{constant:true,content:"另一書"}]}];
 env.messages=[msg("野餐"),msg("不能出現",{isRetracted:true})];await f.writeFutureLetter("a");
 const [sys,user]=env.calls[0];for(const s of ["阿生會插花","慢熱","口吻範例","打棒球","核心","長期","常駐","阿生和小滿愛登山"])assert.ok(sys.content.includes(s),s);
 assert.doesNotMatch(sys.content,/停用資料|私聊限定|另一書/);assert.match(user.content,/野餐/);assert.doesNotMatch(user.content,/不能出現/);
 env.shared=false;await f.writeFutureLetter("a");assert.doesNotMatch(JSON.stringify(env.calls[1]),/野餐|愛登山/);
});
test("對照 只在到期才送、連按、回信失敗手動重試、補寫有時限、跨頁鎖與計次",async()=>{
 const {env,f,globals,first}=box();const l=item();f.saveFutureLetters([l]);const t=+f.letterArrivesAt(l);
 assert.equal(f.deliverDueFutureLetters(t-1),0);assert.equal(f.deliverDueFutureLetters(t),1);assert.equal(f.deliverDueFutureLetters(t),0);assert.equal(env.messages.length,1);
 env.messages=[msg("晚到訊息")];env.api=false;f.saveFutureLetters([pending()]);await assert.rejects(()=>f.writeSlowLetterReply("x"),/未設定/);assert.ok(!first().replyTries);
 env.api=true;(globals.navigator as any).locks={request:async(_:any,__:any,fn:any)=>fn(null)};await assert.rejects(()=>f.writeSlowLetterReply("x"),/另一個分頁/);assert.equal(env.calls.length,0);
 delete (globals.navigator as any).locks;env.out=async()=>({content:"",error:"斷線"});
 const p=f.writeSlowLetterReply("x");await assert.rejects(()=>f.writeSlowLetterReply("x"),/上一次/);await assert.rejects(p,/斷線/);
 assert.equal(first().replyTries,1);f.deliverDueFutureLetters();await tick();assert.equal(env.calls.length,1);
 assert.ok(env.recalls[0][1].asOf<Date.parse(day));assert.doesNotMatch(env.calls[0][1].content,/晚到訊息/);
 env.out=async()=>({content:"第二次成功"});await f.writeSlowLetterReply("x",{ask:true});assert.equal(first().reply,"第二次成功");assert.equal(first().replyTries,2);
});
const incoming=(p:any={})=>item({delivered:true,opened:false,deliveredAt:at,...p});
test("LE51 隱藏角色桌面仍收到",async()=>{
 const {env,imp,globals,screen,f}=box();imp["@/lib/character-view"].setHiddenIn("letters","a",true);f.saveFutureLetters([incoming()]);
 assert.equal(screen()().find(n=>n.props.letters).props.letters.length,0);
 const d=mount(envelope,"DesktopLetterEnvelope",imp,globals);d.render({});d.render({});await tick();assert.equal(d.render({}).length,0);
});
test("LE52 刪角桌面仍能讀",async()=>{
 const {env,imp,globals,f}=box();env.chars=env.chars.slice(1);f.saveFutureLetters([incoming()]);
 const d=mount(envelope,"DesktopLetterEnvelope",imp,globals);d.render({});d.render({});await tick();assert.equal(d.render({}).length,0);
});
test("LE53 書信未讀佇列跨時區順序",()=>{
 const {f}=box();f.saveFutureLetters([incoming({deliveredAt:"2025-01-01T00:01:00+08:00"}),incoming({id:"y",deliveredAt:"2024-12-31T23:30:00Z"})]);assert.equal(f.listUnopenedEnvelopes()[0].letter.id,"x");
});
test("LE54 首頁同天兩封未拆和桌面的第一封相反",()=>{
 const {f,screen}=box();f.saveFutureLetters([incoming({deliveredAt:"2024-02-28T04:00:00Z"}),incoming({id:"y"})]);const draw=screen();
 draw().find(n=>n.props.children==="拆開信").props.onClick();assert.equal(draw().find(n=>n.props.letter).props.letter.id,f.listUnopenedEnvelopes()[0].letter.id);
});
test("LE55 在途回信被漏算",()=>{
 const {imp,globals}=box(),m=mount(app,"LetterCounts",imp,globals);
 assert.ok(m.render({letters:[pending({replyPending:false,replyDraft:"你好",replyDueAt:day})]}).some(n=>JSON.stringify(n.props.children).includes("封在途中")));
});
test("LE56 已拆封依原信日期排序",()=>{
 const {screen,f}=box();f.saveFutureLetters([pending({replyPending:false,reply:"你好",replyOpened:true,replyDay:"2024-02-29",replyAt:day}),incoming({opened:true,id:"y",writtenAt:at})]);
 const draw=screen();draw().find(n=>n.props.className==="letters-foot").props.children[1].props.onClick();
 assert.equal(draw().filter(n=>n.type==="time")[0].props.dateTime,"2024-02-29");
});
test("LE57 刪除確認期間收到回信",()=>{
 const {screen,f}=box();f.saveFutureLetters([pending()]);const draw=screen();draw().find(n=>n.props.className==="letters-foot").props.children[2].props.onClick();
 draw().find(n=>n.props.className==="letters-trash").props.onClick();f.saveFutureLetters([pending({replyPending:false,reply:"想你",replyOpened:false})]);
 assert.match(draw().find(n=>n.props.variant==="danger").props.message,/回信/);
});
test("LE58 閱讀中外部刪除仍有全文",()=>{
 const {screen,f}=box();f.saveFutureLetters([incoming()]);const draw=screen();draw().find(n=>n.props.children==="拆開信").props.onClick();f.deleteFutureLetter("x");
 assert.ok(!draw().some(n=>n.props.letter?.body==="想念"));
});
test("LE59 讀取畫面不跟隨隱藏變更",()=>{
 const {screen,env,imp,f}=box();f.saveFutureLetters([incoming()]);const draw=screen();imp["@/lib/character-view"].setHiddenIn("letters","a",true);f.saveFutureLetters(f.loadFutureLetters());
 assert.equal(draw().find(n=>n.props.letters).props.letters.length,0);
});
test("LE60 已選 7 天，切角色回來變成 3 天",()=>{
 const {paper}=box(),p=paper();p.type("  你好\n明天  ");p.draw().filter(n=>n.props.role==="radio")[2].props.onClick();p.draw();p.close();
 const b=paper("b");assert.equal(b.field().value,"");b.close();const a=paper();assert.equal(a.field().value,"  你好\n明天  ");assert.ok(a.draw().filter(n=>n.props.role==="radio")[2].props["aria-checked"]);
});
test("LE61 傳送事件連續呼叫",()=>{
 const {paper,f}=box(),p=paper();p.type("寄一次");const send=p.draw().find(n=>n.props.className==="letter-pill").props.onClick;send();send();assert.equal(f.loadFutureLetters().length,1);
});
test("LE62 寄出長信表情",()=>assert.ok(box().f.sendSlowLetter("a","甲".repeat(999)+"🍎",3).letter.body.isWellFormed()));
test("LE63 切回自己寫被背景完成帶走",async()=>{
 const {paper,env}=box(),p=paper(),g=gate();env.out=()=>g.ready;
 p.mode(1);p.type("請寫");p.send();await tick();p.mode(0);p.type("我的慢信");p.draw();g.open({content:"完成"});await tick();assert.equal(env.seal,undefined);
});
test("LE64 換分頁再載入草稿",()=>{
 const store=new Map<string,string>(),a=box(store),p=a.paper();p.type("草稿");p.draw();p.close();const b=box(store);b.data.clear();for(const [k,v] of a.data)b.data.set(k,v);
 assert.equal(b.paper().field().value,"草稿");
});
test("LE65 完成續寫後舊閱讀器仍停在半篇",async()=>{
 const {f,screen,env}=box();f.saveFutureLetters([pending({replyPending:false,reply:"半篇",replyCut:true,replyOpened:false,replyAt:day})]);
 const draw=screen();draw().find(n=>n.props.children==="拆開回信").props.onClick();env.out=async()=>({content:"第二句"});await f.finishSlowLetterReply("x");
 assert.match(draw().find(n=>n.props.letter).props.letter.reply,/第二句/);
});
test("LE66 一封寄達日壞掉擋到後面所有好信",()=>{
 const {f}=box();f.saveFutureLetters([item({deliverOn:"bad"}),item({id:"好"})]);
 try{f.deliverDueFutureLetters()}catch{}assert.ok(f.loadFutureLetters().find((x:any)=>x.id==="好").delivered);
});
test("LE67 回信內文及身分等候時錯置",async()=>{
 const {f,env,first}=box(),g=gate();f.saveFutureLetters([pending()]);env.out=()=>g.ready;const p=f.writeSlowLetterReply("x");await tick();f.saveFutureLetters([pending({characterId:"b",body:"別封信"})]);
 g.open({content:"給甲的私事"});await p;assert.ok(!first().reply&&!first().replyDraft);
});
test("LE68 跨頁宣告到期後同封重複請求",async()=>{
 const shared=new Map<string,string>(),a=box(shared),b=box(shared);for(const x of [a,b])x.f.saveFutureLetters([pending()]);
 a.env.out=async()=>({content:"已完成"});a.f.deliverDueFutureLetters();await tick();b.env.clock="2024-02-29T18:00:00+08:00";b.f.deliverDueFutureLetters();await tick();
 assert.equal(a.env.calls.length+b.env.calls.length,1);
});
test("LE69 回信送達提醒未先核對 delivered",()=>{
 const {f}=box();f.saveFutureLetters([pending({delivered:false,replyPending:false,replyDraft:"秘密",replyDueAt:at})]);assert.equal(f.postDueReplies(),0);
});
test("LE70 這週一已過仍在未來清單",()=>assert.deepEqual(anchors.futureDaysIn("這週一","2024-03-01"),[]));
test("LE71 兩個不同角色同樣的約定並非同一人",()=>{
 const {env,h}=box();env.plans.user=[{date:"2024-03-01",title:"只和阿明打遊戲",agreed:true}];assert.doesNotMatch(h.hisLetterOffer("a","小滿",{his:"",hers:""}),/只和阿明/);
});
test("LE72 明確 ISO 日期不在未來清單",()=>assert.deepEqual(anchors.futureDaysIn("2025-01-04","2025-01-03").map(x=>x.day),["2025-01-04"]));
test("對照 開與關動效的拆信、跳過動畫及讀取狀態",async()=>{
 for(const off of [false,true]){
  const {imp,globals,env,f}=box();env.off=off;f.saveFutureLetters([incoming()]);
  const m=mount(envelope,"LetterReader",imp,globals);const draw=()=>m.render({letter:incoming(),kind:"letter",opening:true,onClose:()=>f.markEnvelopeOpened("x","letter")});
  assert.equal(draw()[0].props["data-phase"],off?"read":"open");if(!off)draw()[0].props.onPointerDown();
  assert.equal(draw()[0].props["data-phase"],"read");draw().find(n=>n.props.className==="letter-pill letter-close").props.onClick();
  assert.equal(f.listUnopenedEnvelopes().length,0);
 }
});
test("對照 空白、草稿、離開後成功、生成失敗保留訊息、雙擊只呼叫一次",async()=>{
 const {paper,env,f}=box(),p=paper();p.type(" \n");assert.ok(p.draw().find(n=>n.props.className==="letter-pill").props.disabled);assert.equal(f.sendSlowLetter("a","  ",1).ok,false);
 const g=gate();env.out=()=>g.ready;p.mode(1);p.type("未送的想法");p.send();p.send();await tick();assert.equal(env.calls.length,1);
 g.open({content:null,error:"失敗"});await tick();assert.equal(p.field().value,"未送的想法");assert.equal(p.draw().find(n=>n.props.role==="alert").props.children,"失敗");
 env.out=async()=>({content:"回來了"});p.send();p.close();await tick();assert.equal(f.loadFutureLetters().length,1);assert.equal(env.seal,undefined);
});
test("LE73 常駐條目設 0 機率仍進時光信",async()=>{
 const {env,f}=box();env.books=[{id:"mine",entries:[{uid:1,constant:true,useProbability:true,probability:0,content:"不可出現的常駐文字"}]}];
 await f.writeFutureLetter("a");assert.doesNotMatch(env.calls[0][0].content,/不可出現的常駐文字/);
});

test("TX01 群離線點名別人不算提過自己的信",()=>{
 const {env,notice}=box();env.sessions=[{id:"chat",isGroup:true,participantIds:["a","b"]}];
 env.offline=[{createdAt:day,userContent:"阿明，你的信收到了！"}];
 assert.equal(notice.hisLetterCameUp("a",at),false);
});
test("TX02 單名成員也不是另一位的收件人",()=>{
 const {env,notice}=box();env.chars[1].name="晴";env.sessions=[{id:"chat",isGroup:true,participantIds:["a","b"]}];
 env.messages=[msg("晴，你的信收到了！")];assert.equal(notice.hisLetterCameUp("a",at),false);
});
test("TX03 別問我薪水不是禁止问信件",()=>{
 const {env,notice}=box();env.messages=[msg("別問我薪水了")];assert.equal(notice.toldNotToAsk("a",at),false);
});
test("TX04 只有寄達日空欄及標題空欄，不能當成正文",()=>{
 assert.equal(box().f.parseLetterOutput("標題：\n寄達日：\n標題："),null);
});
test("TX05 角色改綁後收回舊信，不要送到另一封信的回覆欄",async()=>{
 const {env,f,first}=box(),g=gate();f.saveFutureLetters([pending({replyPending:false,reply:"早安",replyCut:true})]);
 env.out=()=>g.ready;const p=f.finishSlowLetterReply("x");await tick();
 if(!env.calls.length)throw Error("未開始");
 f.saveFutureLetters([pending({characterId:"b",body:"新信",replyPending:false,reply:"早安",replyCut:true})]);
 g.open({content:"甲的日記秘密"});await p;assert.equal(first().reply,"早安");
});
test("TX06 壞掉的回信不應卡住另一封可正常投遞的信",()=>{
 const {f}=box();
 const bad=pending({id:"bad",deliveredAt:"?",deliverOn:"2025-02-29",replyPending:false,replyDraft:"舊稿",replyDueAt:"?"});
 const good=pending({id:"good",replyPending:false,replyDraft:"新稿",replyDueAt:at});
 f.saveFutureLetters([bad,good]);assert.doesNotThrow(()=>f.postDueReplies());
 assert.equal(f.loadFutureLetters().find((x:any)=>x.id==="good").reply,"新稿");
});
test("TX07 收到日期落在未來的訊息不能當作已經看完信",()=>{
 const {env,notice}=box();env.messages=[msg("我看到那封信了",{createdAt:"2099-01-01T00:00:00Z"})];
 assert.equal(notice.hisLetterCameUp("a",at),false);
});
test("TX08 已刪角色名下待寄回信應不送",()=>{
 const {env,f}=box();f.saveFutureLetters([pending({replyPending:false,replyDraft:"新稿",replyDueAt:at})]);env.chars=env.chars.slice(1);
 assert.equal(f.postDueReplies(),0);
});
test("TX09 取回記憶時信件被同編號替換，不可再送舊內容或記次",async()=>{
 const {f,env,first}=box(),g=gate();env.wait=()=>g.ready;f.saveFutureLetters([pending({body:"給甲的私事"})]);
 const p=f.writeSlowLetterReply("x");await tick();f.saveFutureLetters([pending({characterId:"b",body:"給乙的信"})]);
 g.open();await p;assert.deepEqual([env.calls.length,first().replyTries??0],[0,0]);
});
