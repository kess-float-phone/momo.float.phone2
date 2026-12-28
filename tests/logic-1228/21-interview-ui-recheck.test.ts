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
import * as engine from "../../lib/interview-magazine-engine";
import * as db from "../../lib/interview-magazine-storage";
import * as it from "../../lib/interview-magazine-types";
import * as q from "../../lib/interview-quote";
import * as mem from "../../lib/interview-magazine-memory";
import * as ms from "../../lib/memory-storage";
import * as styles from "../../lib/app-styles";
const file="components/interview/interview-magazine-app.tsx",cover="components/interview/cover-title.tsx";
const answer=engine.makeInterviewMessage("character","我不願意去看房子。",{kind:"answer",speakerName:"甲",speakerCharacterId:"a"});
const end=engine.makeInterviewMessage("host","感謝兩位。本期訪談到這裡告一段落。",{kind:"outro"});
const ask=engine.makeInterviewMessage("host","你呢？",{kind:"question",target:"user"});
const now="2024-02-29T16:00:00.000Z",article={title:"那一年",subtitle:"",body:["風又起了"],qa:[],pullQuote:"",memorySummary:"甲拒絕看房"};
const roster=[{id:"a",name:"甲"},{id:"b",name:"乙"}],ids=[{id:"u",name:"小滿"},{id:"v",name:"小明"}];
const issue=(id="i",no=1):any=>({id,issueNumber:no,article,theme:"回家",characterId:"a",characterName:"甲",characterIds:["a"],characterNames:["甲"],userName:"小滿",createdAt:now,updatedAt:now,transcript:[answer]});
const draft=(id="d",done=true):any=>({...issue(id),status:done?"done":"awaiting_user",userIdentityId:"u",transcript:done?[answer,answer,answer,end]:[answer,ask],characterRounds:done?3:1});
function clean(t?:any){
 for(const i of db.loadInterviewIssues())mem.deleteInterviewMagazineProjectionEventForIssue(i.id);
 for(const c of roster)ms.resetEventCounter(c.id);
 kvSet("ai_phone_interview_magazine_issues_v1","[]");kvSet("ai_phone_interview_magazine_drafts_v1","[]");if(t)db.saveInterviewDraft(t);
}
function app(opts:any={}){
 const log:any={compose:[],ask:[],start:[],answer:[]},hidden=new Set<string>(opts.hidden||[]);
 const visible=(_:string,c:any[])=>c.filter(o=>!hidden.has(o.id));
 const timers=new Map<number,Function>();let seq=0;
 const imports={"@/lib/gone":{isCharacterGone:(id:string)=>!roster.some(r=>r.id===id)},
  "@/lib/interview-magazine-storage":db,"@/lib/interview-magazine-types":it,"@/lib/interview-quote":q,"@/lib/memory-storage":ms,
  "@/lib/memory-summarizer":{maybeRunSummarization:async()=>{}},
  "@/lib/interview-magazine-memory":{...mem,...opts.memory},"@/lib/app-styles":styles,
  "@/lib/character-storage":{loadCharacters:()=>roster},"@/lib/character-view":{visibleCharacters:visible,allHiddenIn:(_:string,x:string[])=>x.length>0&&x.every(k=>hidden.has(k))},
  "@/components/ui/use-character-view":{useVisibleCharacters:visible},"@/lib/desktop-config":{APP_PLAIN_DESCRIPTIONS:{}},
  "@/lib/settings-storage":{loadUserIdentities:()=>ids,resolveUserIdentity:(id:string)=>id==="a"?ids[0]:ids[1]},
  "@/lib/interview-magazine-engine":{...engine,
    composeInterviewArticle:async(p:any)=>{log.compose.push(p);await opts.compose?.(p);
     const guests=p.characterIds.map((id:string)=>({character:roster.find(c=>c.id===id)??{id,name:id}}));
     const guestNames=guests.map((g:any)=>g.character.name);
     return {context:{guests,guestNames,guestListText:guestNames.join("、"),userName:"小滿",character:guests[0].character},article:opts.article??article}},
    generateHostOpening:async(...p:any[])=>{log.start.push(p);await opts.open?.();return {intro:"今天",question:"今天怎樣",targetCharacterId:p[1][0]}},
    generateHostQuestion:async(p:any)=>{log.ask.push(p);return (await opts.ask?.(p))??{question:"明天呢",targetCharacterId:"a"}},
    generateCharacterInterviewAnswer:async(p:any)=>{log.answer.push(p);return p.question+"的答覆"}
  }
 };
 const env={document:{querySelector:()=>null},window:{setTimeout:(fn:Function,ms:number)=>{if(ms===800)timers.set(++seq,fn);return seq},clearTimeout:(i:number)=>timers.delete(i),matchMedia:()=>({matches:!!opts.calm})}};
 const root=mount(file,"InterviewMagazineApp",imports,env);
 const view=()=>root.render({onClose:()=>{}}).find(n=>n.type?.name?.endsWith("Screen"))?.props;
 view();
 const open=()=>{const h=view();h.onOpenDraft(h.drafts[0]);view();return view()};
 const part=(n:string)=>mount(file,n,imports,env);
 return {log,view,open,part,hidden,close:root.close,settle(){for(const f of timers.values())f();timers.clear()}};
}
const footer=(a:any)=>a.find((n:any)=>n.props.footer).props.footer.props.children;
test("對照 取消排版、暫停開場，舊回應不再寫入",async()=>{
 clean(draft());const x=wait(),h=app({compose:()=>x.pending,open:()=>x.pending});const p=h.open().onWrap();h.view().onBack();x.finish();await p;assert.equal(db.loadInterviewIssues().length,0);assert.equal(h.view().phase,"done");
 h.view().onAbort();h.view().onNewIssue();h.view().onThemeChange("界線");const s=h.view().onStart();h.view().onPause();await s;assert.equal(h.view().phase,"paused");assert.equal(h.log.answer.length,0);
});
test("IN54 排版時卸載仍寫入刊物和記憶",async()=>{
 clean(draft());const x=wait(),h=app({compose:()=>x.pending});const p=h.open().onWrap();h.view();h.close();x.finish();await p;
 assert.deepEqual([db.loadInterviewIssues().length,mem.loadInterviewMagazineProjectionEntries("a").length,db.loadInterviewDrafts().length],[0,0,1]);
});
test("IN55 兩處同時出刊同號",async()=>{
 clean(draft());const a=app(),b=app();const p=a.open().onWrap();const q=b.open().onWrap();await Promise.all([p,q]);const ns=db.loadInterviewIssues().map(i=>i.issueNumber);assert.equal(new Set(ns).size,ns.length);
});
test("IN56 同一錄音記兩次",async()=>{
 clean(draft());const a=app(),b=app();await Promise.all([a.open().onWrap(),b.open().onWrap()]);assert.equal(ms.getEventCounter("a"),1);
});
test("IN57 排版顯示和實際期數不一樣",async()=>{
 clean(draft());const a=app();const v=a.open();db.saveInterviewIssue(issue("elsewhere",4));const p=v.onWrap(),shown=a.view().issueNumber;await p;assert.equal(shown,a.view().issue.issueNumber);
});
test("IN58 另一處已經刪稿，離開又寫回",()=>{
 clean(draft());const a=app(),b=app();a.open();b.view().onDeleteDraft("d");assert.equal(db.loadInterviewDrafts().length,0);a.view().onAbort();assert.equal(db.loadInterviewDrafts().length,0);
});
test("IN59 連按結稿要求模型兩次",async()=>{
 clean(draft());const a=app(),v=a.open();await Promise.all([v.onWrap(),v.onWrap()]);assert.equal(db.loadInterviewIssues().length,1);assert.equal(a.log.compose.length,1);
});
test("IN60 完成後離線結稿，再開竟回到等待使用者",async()=>{
 clean(draft());const a=app({compose:()=>{throw Error("斷線")}});await a.open().onWrap();const err=a.view();assert.equal(err.composeFailed,true);assert.equal(err.error,"斷線");err.onAbort();const b=app();const v=b.open();
 if(v.canContinue)await v.onContinue();assert.notEqual(b.view().phase,"user");
});
test("IN61 摘要寫入失敗後重試會多出一期",async()=>{
 clean(draft());let n=0;const a=app({memory:{recordInterviewMagazineProjectionEvent:(x:any)=>{if(!n++)throw Error("寫入失敗");return mem.recordInterviewMagazineProjectionEvent(x)}}});
 await a.open().onWrap();assert.ok(a.view().composeFailed);await a.view().onWrap();assert.equal(db.loadInterviewIssues().length,1);
});
test("IN62 刪成刊沒有退事件次數",async()=>{
 clean(draft());const a=app();await a.open().onWrap();const i=a.view().issue;a.view().onBack();a.view().onDeleteIssue(i.id);assert.equal(mem.loadInterviewMagazineProjectionEntries("a").length,0);assert.equal(ms.getEventCounter("a"),0);
});
test("IN63 未送出文字沒有同步到錄音檔",()=>{
 clean(draft("d",false));const a=app();a.open().onUserInputChange("今天🎤\n好冷");a.view();a.settle();const b=app();assert.equal(b.open().userInput,"今天🎤\n好冷");
});
test("IN64 未傳送文字提前結稿直接消失",async()=>{
 clean(draft("d",false));const a=app();a.open().onUserInputChange("還在想");await a.view().onWrap();
 assert.ok(db.loadInterviewDrafts().some(t=>t.userInput==="還在想")||!db.loadInterviewIssues().length);
});
test("IN65 正常進入回應中途結稿失敗，不能回去輸入",async()=>{
 clean();const a=app({compose:async()=>{throw Error("斷線")}});a.view().onNewIssue();a.view().onThemeChange("明天");await a.view().onStart();const v=a.view();assert.equal(v.phase,"user");v.onUserInputChange("打了一半");await a.view().onWrap();const after=a.view();assert.equal(after.userInput,"打了一半");assert.ok(after.canContinue||after.phase==="user");
});
test("IN66 同次連按送出會重跑兩輪追問",async()=>{
 clean(draft("d",false));const a=app();a.open().onUserInputChange("明天");const v=a.view();await Promise.all([v.onSubmitUserAnswer(),v.onSubmitUserAnswer()]);assert.equal(a.log.answer.length,1);
});
test("IN67 重複送出慢回來的舊問題覆蓋較新的答案",async()=>{
 clean(draft("d",false));const x=wait();let n=0;const a=app({ask:(p:any)=>p.target!=="character"?null:n++?{question:"新的"}:x.pending});a.open().onUserInputChange("明天");const v=a.view();const p=v.onSubmitUserAnswer();await v.onSubmitUserAnswer();if(n===1){x.finish({question:"舊的"});await p;assert.equal(a.log.answer.length,1);return}assert.match(JSON.stringify(a.view().messages),/新的的答覆/);x.finish({question:"舊的"});await p;assert.match(JSON.stringify(a.view().messages),/新的的答覆/);
});
test("IN68 沒手選身分，換掉唯一嘉賓後身分沒跟綁定走",()=>{
 clean();const a=app();a.view().onNewIssue();a.view().onCharacterToggle("a");a.view().onCharacterToggle("b");assert.equal(a.view().selectedUserIdentityId,"v");
});
test("IN69 已刪的錄製身分自動改寫成第一位",()=>{
 clean({...draft(),userIdentityId:"old",userName:"阿檸"});const a=app();a.open();a.view().onAbort();assert.notEqual(db.loadInterviewDrafts()[0].userIdentityId,"u");
});
test("IN70 舊刊只有單人編號隱藏失效",()=>{
 clean();db.saveInterviewIssue({...issue(),characterIds:undefined});const a=app({hidden:["a"]});assert.equal(a.view().issues.length,0);
});
test("IN71 所有舊刊隱藏後 05 期還寫第一期",()=>{
 clean();db.saveInterviewIssue(issue("i",4));const a=app({hidden:["a"]});const p=a.view();assert.equal(p.nextIssueNumber,5);const n=a.part("HomeScreen").render(p);assert.doesNotMatch(JSON.stringify(n),/策劃第一期/);
});
test("IN72 隱藏已選嘉賓後仍能開始錄製",()=>{
 clean();const a=app();a.view().onNewIssue();a.view().onThemeChange("回家");a.hidden.add("a");const p=a.view();assert.deepEqual(p.characters.map((c:any)=>c.id),["b"]);const action=footer(a.part("SetupScreen").render(p));assert.ok(action.props.disabled);
});
test("對照 往期導覽，動效開和關",()=>{
 for(const off of [false,true]){
  clean();db.saveInterviewIssue(issue());db.saveInterviewIssue(issue("older",2));
  const a=app(),n=a.part("HomeScreen").render(a.view());const calls:any[]=[];
  const body={closest:()=>off?{}:null,scrollBy:(p:any)=>calls.push(p),getBoundingClientRect:()=>({top:16}),parentElement:{querySelector:()=>({clientHeight:38})}};
  cls(n,"interview-sheet interview-back-issues").ref.current={closest:()=>body,getBoundingClientRect:()=>({top:300})};
  footer(n)[1].props.onClick();assert.deepEqual(calls,[{top:246,behavior:off?"auto":"smooth"}]);
 }
});
test("對照 回答按鈕、組字、換行、各種文字、離開重開",async()=>{
 clean(draft("d",false));const a=app(),v=a.open(),page=a.part("InterviewScreen");let n=0;
 for(const text of [""," \n ","0","-1","3.2","1,234","３２","啊".repeat(5000),"🎤"," 前後　","字\n第二行"]){
  const tree=page.render({...v,userInput:text,onSubmitUserAnswer:()=>n++});
  const [ta,b]=footer(tree).props.children[0].props.children;assert.equal(b.props.disabled,!text.trim());ta.props.onChange({target:{value:text}});assert.equal(a.view().userInput,text);
  const key=(isComposing:boolean,shiftKey:boolean)=>ta.props.onKeyDown({key:"Enter",nativeEvent:{isComposing},shiftKey,preventDefault(){}});
  key(true,false);key(false,true);assert.equal(n,0);if(text.trim()){key(false,false);assert.equal(n,1);n=0}
 }
 a.close();const other=app();assert.equal(other.open().userInput,"字\n第二行");await other.view().onSubmitUserAnswer();assert.equal(other.log.ask[0].transcript.at(-1).content,"字\n第二行");
});
test("對照 錄製回合上限、失敗不計入、無摘要不計入",async()=>{
 for(const n of [1,2,3,4,6,7]){
  clean({...draft(),characterIds:Array.from({length:n},(_,i)=>String.fromCharCode(97+i))});const a=app();assert.equal(a.open().maxCharacterTurns,n===1?3:n===2?4:6);
 }
 clean(draft());const a=app({article:{...article,memorySummary:""},compose:()=>{if(a.log.compose.length===1)throw Error("斷線")}});
 await a.open().onWrap();assert.equal(db.loadInterviewIssues().length,0);assert.equal(ms.getEventCounter("a"),0);await a.view().onWrap();assert.equal(db.loadInterviewIssues().length,1);assert.equal(ms.getEventCounter("a"),0);
});
test("IN73 關動效錄音仍要求平滑捲動",async()=>{
 clean(draft("d",false));const a=app({calm:true}),v=a.open(),calls:any[]=[];
 v.scrollRef.current={scrollHeight:890,closest:()=>({}),scrollTo:(p:any)=>calls.push(p)};
 v.onUserInputChange("回答");await a.view().onSubmitUserAnswer();a.view();assert.equal(calls[0].behavior,"auto");
});
test("IN74 封面採 Q&A 有引言，內頁沒印",()=>{
 clean();const a=app();const i={...issue(),article:{...article,qa:[{q:"好嗎",a:answer.content}]}};
 assert.equal(q.getIssueQuote(i).quoted,true);const n=a.part("ArticleScreen").render({issue:i});assert.ok(n.some(o=>o.type==="blockquote"));
});
test("IN75 首尾只有半邊引用符號被移除",()=>{
 const text="「他」是誰";const n=mount(cover,"CoverQuote",{}).render({text,quoted:false});assert.equal(n[0].props["aria-label"],text);
});
test("IN76 不支援斷詞時標題切壞表情",()=>{
 const a=mount(cover,"CoverTitle",{},{Intl:{}});for(let i=4;i<32;i++){
 const n=a.render({text:"🍁".repeat(i)});for(const line of n.filter(o=>o.type==="span"))assert.doesNotMatch(line.props.children,/[\ud800-\udfff]/u);
 }
});
test("IN77 同一份摘要存給沒有發言的人",async()=>{
 clean({...draft(),characterIds:["a","b"],characterNames:["甲","乙"]});const a=app();await a.open().onWrap();assert.ok(mem.loadInterviewMagazineProjectionEntries("a").length);assert.equal(mem.loadInterviewMagazineProjectionEntries("b").length,0);
});
test("對照 等主持人時失敗保留一次回答和錯誤",async()=>{
 clean();const a=app({ask:()=>{throw Error("斷線")}});a.view().onNewIssue();a.view().onThemeChange("今晚");await a.view().onStart();a.view();const d=db.loadInterviewDrafts()[0];assert.equal(d.characterRounds,1);assert.equal(d.status,"error");
});
test("IN78 同名兩位的實錄只用名字",()=>{
 const second={...answer,speakerCharacterId:"b",content:"另一個人的回答"};const text=engine.formatInterviewTranscript([answer,second],"甲","小滿",{a:"甲",b:"甲"});
 assert.notEqual(text.split("\n")[0].split("：")[0],text.split("\n").filter(Boolean).at(-1)?.split("：")[0]);
});
test("對照 暫停後退出只有一份草稿",()=>{
 clean();const a=app({open:()=>new Promise(()=>{})});a.view().onNewIssue();a.view().onThemeChange("今晚");void a.view().onStart();a.view().onPause();const v=a.view();v.onAbort();assert.equal(db.loadInterviewDrafts().length,1);
});

test("IZ01 先存下一半文字再刪空，另一頁重開",()=>{
 clean(draft("d",false));const a=app();a.open().onUserInputChange("暫不想說");a.view();a.settle();
 assert.equal(db.loadInterviewDrafts()[0].userInput,"暫不想說");a.view().onUserInputChange("");a.view();a.settle();const b=app();assert.equal(b.open().userInput??"","");
});
test("IZ02 另一處刪稿後仍在寫的回答",()=>{
 clean(draft("d",false));const a=app();a.open();db.deleteInterviewDraft("d");a.view().onUserInputChange("還沒講完");a.view();a.settle();a.close();
 assert.ok(db.loadInterviewDrafts().some(t=>t.userInput==="還沒講完"));
});
test("IZ03 舊頁結稿前其他地方已刪稿",async()=>{
 clean(draft());const a=app(),v=a.open();db.deleteInterviewDraft("d");await v.onWrap();assert.equal(db.loadInterviewIssues().length,0);
});
test("IZ04 雙頁排版時另一頁改了相同長度的實錄",async()=>{
 clean(draft());const d=wait(),a=app({compose:()=>d.pending}),p=a.open().onWrap();a.view();
 const copy=db.loadInterviewDrafts()[0];db.saveInterviewDraft({...copy,transcript:[...copy.transcript.slice(0,-1),engine.makeInterviewMessage("user","先別刊出")]});
 d.finish();await p;assert.ok(db.loadInterviewDrafts().some(t=>t.transcript.at(-1)?.content==="先別刊出"));
});
