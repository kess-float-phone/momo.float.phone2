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
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {markCharacterDeleted,markCharacterDeleting} from "../../lib/gone";
import * as book from "../../lib/strategy-book";
import * as styles from "../../lib/app-styles";
import * as jobs from "../../lib/generation-runs";
import {calls} from "../memory/helpers/memory-kit";
import {UNREADABLE_SAVES_KEY} from "../../lib/keep-unreadable";
import {kvGet,kvSet} from "../../lib/kv-db";
import {pushChatMessage,retractChatMessage} from "../../lib/chat-storage";
import {loadCharacters, saveCharacters} from "../../lib/character-storage";
import {recentPrivateChatLines} from "../../lib/app-character-context";
const {parseSceneOutput:scene,parseQuizPick:pick,parseQuizDraft:draft,startStrategyGame:start,answerStrategyScene:answer,loadStrategyGames:read,gamesToDropForNew:drop}=book;
const path="components/strategy/strategy-app.tsx";
const fmt=localFn(path,"fmtDate");
const opts="【選項】\nA. 點頭。\nB. 搖頭。\nC. 轉身。";
const first="【劇情】他推開店門。\n"+opts;
const draftOut="【題目】早餐？\n【A】豆漿\n【B】牛奶\n【C】茶";
const choice={question:"早餐喝什麼？",options:[{text:"豆漿",delta:10},{text:"牛奶",delta:0},{text:"茶",delta:-5}],guess:1};
const fixed="【選擇】B\n【理由】今天想喝牛奶。";
const save=(...rows:any[])=>kvSet(book.STRATEGY_KEY,JSON.stringify(rows));
const old=(i:number,updatedAt=new Date(Date.UTC(2028,0,1,0,i)).toISOString())=>({id:"g"+i,updatedAt,characterId:"a",status:"playing",mode:"quiz",createdAt:updatedAt,totalRounds:5,affection:30,rounds:[]} as book.StrategyGame);
const row=(i:number)=>old(i);
test("對照 S01、S02 與上下界、空白、0 號、滿額、跨月年及閏日",()=>{
 assert.equal(pick("【選擇】cannot decide"),null);
 assert.equal(pick("【選擇】Ｂ")?.picked,1);
 for(const [text,n] of [["－５",-5],[" 0 ",0],["-11",-10],["＋１５",15],["16",15],["  ",undefined]] as const)
   assert.equal(scene("【心動】"+text+"\n"+first)?.delta,n);
 assert.equal(book.answeredRounds({...old(1),rounds:[{picked:0,affectionAfter:0}]}),1);
 assert.deepEqual([-.5,0,1.5,101].map(book.clampAffection),[0,0,2,100]);
 for(const n of [0,1,49,50,51])assert.equal(drop(Array.from({length:n},(_,i)=>row(i))).length,Math.max(0,n-49));
 assert.deepEqual(["2024-02-28T16:00Z","2024-02-29T16:00Z","2026-12-31T15:59Z","2026-12-31T16:00Z","2030-01-01T00:00+09:00"].map(fmt),["2/29","3/1","12/31","1/1","12/31"]);
});
test("ST01 千分位整數",()=>assert.equal(scene("【心動】＋１，０００\n"+first)?.delta,15));
test("ST02 半分不能變五分",()=>assert.ok((scene("【心動】-.5\n"+first)?.delta ?? 0)<=0));
test("ST03 帶負號的選項",()=>assert.equal(book.parseOptions("A. -10 度\nB. 0 度\nC. 10 度")[0],"-10 度"));
test("ST04 純表情選項",()=>assert.deepEqual(book.parseOptions("A. 👍\nB. 👋\nC. 😭"),["👍","👋","😭"]));
test("ST05 不替玩家說出隱藏資訊",()=>assert.equal(scene("劇情：他望著門外。\n選項：\nA. 點頭\nB. 轉身\nC. 離開\n以為：他誤認了她。\n他那邊：偷偷買了戒指。")?.options[2],"離開"));
test("ST06 中途的以為不能吃掉選項",()=>assert.equal(scene("劇情：他望著門外。\n【以為】他誤認了她。\n選項：\nA. 點頭\nB. 轉身\nC. 離開")?.options.length,3));
test("ST07 選項少了 B",()=>assert.deepEqual(book.parseOptions("A. 點頭\nC. 離開"),["點頭","離開"]));
test("ST08 避免切掉招式尾端的表情符號",()=>assert.ok(scene("【招】"+"風".repeat(39)+"🙂\n"+first)?.move?.isWellFormed()));
test("ST09 不截掉題目中的括號",()=>assert.equal(draft(draftOut.replace("早餐？","在【台南】要吃什麼？"))?.question,"在【台南】要吃什麼？"));
test("ST10 字母互斥",()=>assert.equal(pick("【選擇】A、B 或 C"),null));
test("ST11 全形英文單字",()=>assert.equal(pick("【選擇】ＣＡＮＮＯＴ"),null));
test("ST12 理由保留短書名",()=>assert.equal(pick("【選擇】A\n【理由】我愛看【風】這本書。")?.reason,"我愛看【風】這本書。"));
test("ST13 重複答案",()=>assert.equal(draft(draftOut.replace("牛奶","豆漿")),null));
test("ST14 新舊時區",()=>assert.equal(drop([old(0,"2026-12-31T23:30:00Z"),old(1,"2027-01-01T00:10:00+08:00"),...Array.from({length:48},(_,i)=>old(i+2))])[0].id,"g1"));
test("ST15 同分按最近動過的在前",()=>assert.equal(drop(Array.from({length:50},(_,i)=>old(i,"2026-12-31T16:00Z")))[0].id,"g49"));
test("ST16 續寫前情總上限",()=>assert.ok(book.strategyTranscript("她",Array.from({length:81},()=>({scene:"風".repeat(600),choice:"等".repeat(400),affectionAfter:10}))).length<=40000));
test("ST17 分段空行也佔上限",()=>{
 const rounds=[{scene:"甲。".repeat(200),affectionAfter:10},{scene:"乙。",affectionAfter:15}];
 const cap=book.strategyTranscript("她",rounds).length-2;
 assert.ok(book.strategyTranscript("她",rounds,cap).length<=cap);
});
test("ST18 截短後仍是完整字",()=>assert.ok(book.strategyTranscript("她",[{scene:"風".repeat(100)+"🙂"+"花".repeat(199),affectionAfter:10},{scene:"夜",affectionAfter:10}],250).isWellFormed()));
const final=(text="他們在一起了。")=>"【心動】0\n【結局】河邊\n【正文】"+text+"\n【評語】晚安。";
function lastGame(points=100) {
 const {id}=newChar();
 const g={...old(1),characterId:id,mode:"novel",fromZero:true,affection:points,
 rounds:Array.from({length:5},(_,i)=>({scene:"河邊。",affectionAfter:Math.min(points,(i+1)*25),...(i===4?{}:{choice:"好。",delta:Math.min(25,Math.max(0,points-i*25))})}))} as book.StrategyGame;
 save(g);return g;
}
async function blocked(line:string,text?:string,points=100,prior=false){
 const g=lastGame(points);
 if(prior){g.rounds[3].choice="我不想跟你交往。";save(g);}
 setModel(()=>final(text));
 await answer(g,line).catch(e=>{if(!/你已經拒絕/.test(e.message))throw e;});
 assert.equal(read()[0].status,"playing");
}
test("對照 明確拒絕擋住，改口放行",async()=>{
 await blocked("我不想跟你交往。");
 const g=lastGame();g.rounds[3].choice="我不想跟你交往。";save(g);
 assert.equal((await answer(g,"我改變主意了，我們交往吧！")).status,"ended");
});
test("ST19 前回拒絕後只有道別",()=>blocked("我先走了，再見。",undefined,100,true));
test("ST20 拒絕後答應還書",()=>blocked("我不想跟你交往。我答應你明天還書。"));
test("ST21 拒絕正式交往",()=>blocked("我拒絕跟你正式交往。"));
test("ST22 拒絕中換行",()=>blocked("我不想跟你\n交往。"));
test("ST23 拒絕後寫成兩位女主角",()=>blocked("我不想跟你交往。","她們從此是一對。"));
test("ST24 句首的原本",()=>blocked("我不想跟你交往。","原本天在下雨，雨停後兩人正式交往了。"));
test("ST25 無關的否定",()=>blocked("我不想跟你交往。","兩人毫不猶豫地開始交往了。"));
test("ST26 未滿 80 分",()=>blocked("好。",undefined,79));
test("ST27 道別後收好東西",async()=>{
 const g=lastGame();setModel(()=>final("他接受了拒絕。兩人的書放回同一個袋子裡，書本全都裝在一起了。"));
 const done=await answer(g,"我不想跟你交往。").catch(e=>{if(!/你已經拒絕/.test(e.message))throw e;});
 assert.equal(done?.status,"ended");
});
test("ST28 不想跟別人交往",async()=>{
 const g=lastGame();setModel(()=>final());
 const done=await answer(g,"我不想跟他交往，我喜歡的是你。好，我們從今天開始當情侶。").catch(e=>{if(!/你已經拒絕/.test(e.message))throw e;});
 assert.equal(done?.status,"ended");
});
test("ST29 禁語世界結局",async()=>{
 const g={...lastGame(),mode:"world" as const,world:"這個世界不能說話，只能用手勢。"};save(g);
 setModel(()=>final("他揮了揮手。"));await answer(g,"告別。");
 assert.ok(calls[0].includes(g.world));assert.equal(calls[0].includes("有真的互動和對話"),false);
});
test("ST30 猜題寫入被否定的選項與錯誤分數",async()=>{
 const {id}=newChar();const g=await start({characterId:id,mode:"quiz",totalRounds:5});
 setModel(()=>"【選擇】不是 A，我選 B\n【理由】今天想喝牛奶。");
 const next=await book.answerStrategyQuiz(g,choice);
 assert.deepEqual([next.rounds[0].picked,next.affection,book.quizTally(next).hits],[1,30,1]);
});
test("ST31 只剩題頭的中斷",async()=>{
 const {id}=newChar();const g=await start({characterId:id,mode:"quiz",totalRounds:5});
 setModel(()=>({truncated:"【選擇】A 或"}));await book.answerStrategyQuiz(g,choice).catch(()=>{});
 assert.equal(read()[0].rounds.length,0);
});
test("ST32 已中斷的幫我出題",async()=>{
 const {id}=newChar();setModel(()=>({truncated:draftOut+"和"}));
 assert.equal(await book.draftStrategyQuiz(id).catch(()=>null),null);
});
test("ST33 開場誤收拒答",async()=>{
 save();const {id}=newChar();setModel(()=>"真的非常抱歉，我無法完成這個請求，請您換一個問題再試一次。");
 await start({characterId:id,mode:"novel",totalRounds:5}).catch(()=>{});
 assert.equal(read().length,0);
});
test("ST34 斷在正文只補選項",async()=>{
 const {id}=newChar();setModel(()=>({truncated:"【劇情】他拉住她的"}));
 const game=await start({characterId:id,mode:"novel",totalRounds:5});
 setModel(()=>opts);await book.retryStrategyOptions(game).catch(()=>{});
 assert.equal(book.sceneCutMidway(read()[0].rounds[0]),true);
});
test("ST35 早退顯示與送出回數",async()=>{
 const {id}=newChar();setModel(()=>first);const g=await start({characterId:id,mode:"novel",totalRounds:5});
 const next=await answer(g,"好");setModel(()=>final("各自離開。"));
 const done=await book.finishStrategyGame(next);
 const view=mount(path,"GameView",{"@/lib/strategy-book":book}).render({game:done});
 assert.ok(calls[0].includes("只走了 1/5 段"));assert.equal(view.find(x=>x.type==="small").props.children,"共 1 回");
});
test("ST36 等記憶時收回",async()=>{
 const {id,sid}=newChar();const names={char:"阿澈",user:"小晴"};
 const msg=pushChatMessage({sessionId:sid,role:"user",content:"紫藤山秘密門牌"} as any);
 setModel(()=>draftOut);const p=book.draftStrategyQuiz(id);assert.equal(calls.length,0);retractChatMessage(msg.id);
 assert.doesNotMatch(recentPrivateChatLines(id,names,16),/紫藤山/);
 await p;assert.ok(!calls[0].includes("紫藤山秘密門牌"));
});
test("ST37 刪除角色後仍完成開局",async()=>{
 const {id}=newChar();save();setModel(()=>{markCharacterDeleting(id);markCharacterDeleted(id);saveCharacters([]);return first});
 await start({characterId:id,mode:"novel",totalRounds:5}).catch(()=>{});
 assert.equal(read().length,0);
});
test("ST38 一局兩份快照先後寫入",async()=>{
 const {id}=newChar();setModel(()=>first);
 const one=await start({characterId:id,mode:"novel",totalRounds:5}),two=read()[0];
 await answer(one,"剛送的回應");await answer(two,"從舊頁送的").catch(()=>{});
 assert.equal(read()[0].rounds[0].choice,"剛送的回應");
});
test("ST39 局被刪後再點要在呼叫前攔",async()=>{
 const {id}=newChar();setModel(()=>first);
 const g=await start({characterId:id,mode:"novel",totalRounds:5});book.deleteStrategyGame(g.id);
 setModel(()=>first);await answer(g,"揮手").catch(()=>{});assert.equal(read().some(x=>x.id===g.id),false);assert.equal(calls.length,0);
});
test("對照 失敗與空白不推進；換行、零、表情與長文原樣存",async()=>{
 const {id}=newChar();setModel(()=>first);const g=await start({characterId:id,mode:"novel",totalRounds:5});
 setModel(()=>({status:500}));await assert.rejects(answer(g,"　\n "));assert.equal(calls.length,0);
 await assert.rejects(answer(g,"好"));assert.equal(calls.length,1);assert.equal(read()[0].rounds[0].choice,undefined);
 const text="0\n-3.5\n１，０００\n"+"🏮".repeat(2000);
 setModel(()=>first);assert.equal((await answer(g,"  "+text+" ")).rounds[0].choice,text);
});
test("對照 零開始與出題分流，角色卡、核心、私聊和撤回",async()=>{
 const {id,sid}=newChar({persona:"兒時在山上長大",personality:"非常好奇"});
 const chat=(content:string)=>pushChatMessage({sessionId:sid,role:"user",content} as any);
 chat("粉色秘密門牌");retractChatMessage(chat("舊門牌錦鯉").id);
 await put(id,"core-"+id,"陶笛演奏家",{type:"core",importance:1});
 for(const mode of ["novel","world"] as const){
  setModel(()=>first);await start({characterId:id,mode,totalRounds:5});
  assert.match(calls[0],/兒時在山上長大/);assert.match(calls[0],/非常好奇/);assert.doesNotMatch(calls[0],/門牌|陶笛演奏家/);
 }
 setModel(()=>draftOut);await book.draftStrategyQuiz(id);assert.match(calls[0],/粉色秘密門牌/);
 assert.doesNotMatch(calls[0],/舊門牌錦鯉/);assert.match(calls[0],/陶笛演奏家/);
});
const a={id:"a",name:"夏",avatar:null},b={id:"b",name:"冬",avatar:null};
const props={chars:[a,b],pickable:[a,b],onStarted:()=>{}};
function view(name:string,override:any={},mods:any={}) {
 return mount(path,name,{"@/lib/strategy-book":{...book,...override},"@/lib/app-styles":styles,"@/lib/generation-runs":jobs,
 "@/lib/recent-character":{pickDefaultCharacterId:(x:any[])=>x[0]?.id},
 "@/lib/use-generation-running":{useGenerationRunning:jobs.isGenerationRunning,useGenerationFailure:()=>{}},...mods});
}
const change=(node:any,value:string)=>node.props.onChange({target:{value}});
const field=(nodes:any[],label:string)=>nodes.find(x=>x.props["aria-label"]===label);
const foot=(nodes:any[],label:string)=>nodes[0].props.foot.props.children.flat().find((x:any)=>x?.props?.label===label).props.onClick;
const primary=(nodes:any[])=>nodes.find(x=>x.props.className==="strategy-primary").props;
function pause(){
 let resume!:(x?:any)=>void;const waiting=new Promise<any>(r=>resume=r);return {waiting,resume};
}
test("ST40 延伸內建世界觀文字",()=>{
 const v=view("NewGame");const draw=()=>v.render(props);
 draw().filter(x=>x.props.className==="strategy-option")[1].props.onClick();
 const input=()=>draw().find(x=>x.type==="input");
 change(input(),"都");change(input(),"都市");assert.equal(input().props.value,"都市");
});
test("ST41 隱藏所選角色後仍啟用開始",async()=>{
 let started="";const v=view("NewGame",{loadStrategyGames:()=>[],startStrategyGame:(x:any)=>{started=x.characterId;return {id:"new"}}});
 v.render(props);const root=v.render({...props,pickable:[b]})[0].props;
 if(!root.foot.props.disabled)root.foot.props.onClick();await tick();assert.notEqual(started,"a");
});
test("ST42 額滿透露隱藏角色與自訂世界",()=>{
 const all=Array.from({length:50},(_,i)=>({...old(i),characterId:i?"b":"a",mode:"world",world:"秘密山林"}));
 const v=view("NewGame",{loadStrategyGames:()=>all});const render=()=>v.render({...props,pickable:[b]})[0].props;
 render().foot.props.onClick();assert.doesNotMatch(render().dialog.props.message,/夏|秘密山林/);
});
test("ST43 同意後舊局已另刪一筆",async()=>{
 const all=Array.from({length:50},(_,i)=>old(i));save(...all);
 const v=view("NewGame",{startStrategyGame:()=>{save(old(60),...read());return old(60)}});
 const render=()=>v.render(props)[0].props;render().foot.props.onClick();const dialog=render().dialog;
 book.deleteStrategyGame("g49");dialog.props.onConfirm();await tick();assert.equal(read().length,50);
});
test("ST44 等開場中又玩了那局",async()=>{
 save(...Array.from({length:50},(_,i)=>old(i)));const gate=pause();
 const v=view("NewGame",{startStrategyGame:async()=>{await gate.waiting;save(old(60),...read());return old(60)}});
 const render=()=>v.render(props)[0].props;render().foot.props.onClick();render().dialog.props.onConfirm();await tick();
 save({...old(0,"2030-01-01T00:00Z"),rounds:[{picked:1,question:"新進度"}]},...read().slice(1));gate.resume();await tick();
 assert.ok(read().some(g=>g.rounds[0]?.question==="新進度"));
});
test("ST45 等送出時新寫的回覆",async()=>{
 const gate=pause();const v=view("GameView",{answerStrategyScene:()=>gate.waiting});
 const game={...old(1),mode:"novel",rounds:[{scene:"公園。",options:["留","走","等"]}]};
 const draw=()=>v.render({game,char:a});foot(draw(),"自己回答")();change(field(draw(),"你的反應"),"舊回答");
 primary(draw()).onClick();await tick();const next=field(draw(),"你的反應");
 if(next.props.disabled||next.props.readOnly){gate.resume();await tick();return;}
 change(next,"剛打的新回答");gate.resume();await tick();draw();if(!field(draw(),"你的反應"))foot(draw(),"自己回答")();
 assert.equal(field(draw(),"你的反應").props.value,"剛打的新回答");
});
test("ST46 原稿切選項後混入下一回",async()=>{
 const v=view("GameView",{answerStrategyScene:async()=>{}});
 const game={...old(2),mode:"novel",rounds:[{scene:"公園。",options:["留","走","等"]}]};
 const draw=()=>v.render({game,char:a});foot(draw(),"自己回答")();change(field(draw(),"你的反應"),"在公園散步");
 foot(draw(),"看選項")();draw().find(x=>x.props.children==="走").props.onClick();await tick();
 game.rounds.push({scene:"已到機場。",options:["匆忙","緩慢","等"]});foot(draw(),"自己回答")();
 assert.equal(field(draw(),"你的反應").props.value,"");
});
function quizView(override:any={}) {
 const v=view("GameView",override);const game=old(3);const draw=()=>v.render({game,char:a});
 change(field(draw(),"題目"),"原題");for(const l of "ABC")change(field(draw(),"選項 "+l),l+"吃什麼");
 return {draw,v,game};
}
test("ST47 等選擇時新寫的題目",async()=>{
 const gate=pause();const {draw}=quizView({answerStrategyQuiz:()=>gate.waiting});
 primary(draw()).onClick();await tick();const q=field(draw(),"題目");
 if(q.props.disabled||q.props.readOnly){gate.resume();await tick();return;}
 change(q,"新題");gate.resume();await tick();draw();assert.equal(field(draw(),"題目").props.value,"新題");
});
test("ST48 等幫我出題時的輸入",async()=>{
 const gate=pause();const {draw}=quizView({draftStrategyQuiz:()=>gate.waiting});
 foot(draw(),"幫我出題")();await tick();const q=field(draw(),"題目");change(q,"剛改的題目");
 gate.resume({question:"模型出題",options:["1","2","3"]});await tick();draw();assert.equal(field(draw(),"題目").props.value,"剛改的題目");
});
test("ST49 選過猜測又換題",async()=>{
 const {draw}=quizView({draftStrategyQuiz:async()=>({question:"新題",options:["1","2","3"]})});
 draw().find(x=>x.type==="button"&&x.props.children==="B").props.onClick();
 foot(draw(),"幫我出題")();await tick();draw();assert.equal(draw().find(x=>x.props.children==="不猜").props["aria-checked"],true);
});
test("ST50 已刪角色仍可作答",()=>{
 const v=view("GameView");const game={...old(1),mode:"novel",rounds:[{scene:"人已走。",options:["留","走","等"]}]};
 const nodes=v.render({game});assert.equal(nodes.some(x=>x.props.children==="走"&&!x.props.disabled),false);
});
test("ST51 相同開頭重寫沒有重設捲動位置",()=>{
 const v=view("GameView");const game={...old(2),mode:"novel",rounds:[{scene:"走".repeat(60)+"結尾甲"}]};
 const key=()=>v.render({game,char:a})[0].props.scrollKey;const before=key();game.rounds[0].scene="走".repeat(60)+"結尾乙";assert.notEqual(key(),before);
});
test("對照 雙擊只送一次；失敗提示與保留草稿",async()=>{
 let n=0;const {draw,game}=quizView({answerStrategyQuiz:async()=>{n++;throw Error("斷線")}});
 const click=primary(draw()).onClick;click();click();await tick();assert.equal(n,1);
 assert.equal(draw()[0].props.status.props.role,"alert");assert.equal(field(draw(),"題目").props.value,"原題");
 assert.equal(jobs.isGenerationRunning("strategy:"+game.id),false);
});
test("ST52 分享在等待記憶時關掉",async()=>{
 const {id,sid}=newChar({},{shortTermAllowedSources:{chat:true}});
 pushChatMessage({sessionId:sid,role:"user",content:"私下代碼甲乙丙"} as any);
 setModel(()=>draftOut);const p=book.draftStrategyQuiz(id);
 db.saveMemoryConfig({...db.loadMemoryConfig(),shortTermAllowedSources:{chat:false}});
 await p;assert.equal(calls[0].includes("私下代碼甲乙丙"),false);
});
test("ST53 存檔讀不到又開局",async()=>{
 const {id}=newChar();kvSet(book.STRATEGY_KEY,'[{"id":"斷尾"');
 await start({characterId:id,mode:"quiz",totalRounds:5}).catch(()=>{});
 assert.ok(read().length===0 || Object.values(JSON.parse(kvGet(UNREADABLE_SAVES_KEY)||"{}")).includes('[{"id":"斷尾"'));
});
test("ST54 結算後的暫停狀態可以繼續作答",async()=>{
 const g=lastGame();setModel(()=>final("河畔道別。"));const ended=await answer(g,"好。");
 setModel(()=>first);const later=await book.continueStrategyGame(ended);book.restStrategyGame(later);
 await answer(later,"好。").catch(()=>{});assert.equal(read()[0].status,"ended");
});
test("對照 寫法分角色儲存，非法值回到第一項；等待中刪除不回生",async()=>{
 styles.saveAppStyle("strategy","a","sweet");styles.saveAppStyle("strategy","b","old");
 assert.deepEqual(["a","b"].map(id=>styles.savedAppStyle("strategy",id).id),["sweet","tension"]);
 const {id}=newChar();setModel(()=>first);const g=await start({characterId:id,mode:"novel",totalRounds:5});
 setModel(()=>{book.deleteStrategyGame(g.id);return first});await answer(g,"我留下");assert.ok(!read().some(x=>x.id===g.id));
});
test("ST55 單擊 C 把他未說的行動當第一人稱回覆",async()=>{
 const {id}=newChar();const raw="劇情：他望著門外。\n選項：\nA. 點頭\nB. 轉身\nC. 離開\n以為：他誤認了她。\n他那邊：偷偷買了戒指。";
 setModel(()=>raw);const g=await start({characterId:id,mode:"novel",totalRounds:5});
 setModel(()=>first);await answer(g,g.rounds[0].options![2]);assert.equal(read()[0].rounds[0].choice,"離開");
});
test("對照 等待前即關閉私聊分享；同名不同編號讀取正確",async()=>{
 const {id,sid}=newChar({name:"夏",persona:"紫色指甲"},{shortTermAllowedSources:{chat:false}});
 const c=loadCharacters()[0];saveCharacters([{...c,id:"other",persona:"紅色指甲"},c]);
 pushChatMessage({sessionId:sid,role:"user",content:"私下代碼甲乙丙"} as any);
 setModel(()=>draftOut);await book.draftStrategyQuiz(id);assert.match(calls[0],/紫色指甲/);assert.doesNotMatch(calls[0],/紅色指甲|私下代碼甲乙丙/);
});

test("SX01 上輪拒絕後只說抱歉",()=>blocked("抱歉，再見。",undefined,100,true));
test("SX02 上輪拒絕後只是謝謝喜歡",()=>blocked("謝謝你喜歡我，再見。",undefined,100,true));
test("SX03 拒絕後結局有無關的希望",()=>blocked("我不想跟你交往。","大家都希望天晴，兩人正式交往了。"));
test("SX04 拒絕後答應幫忙",()=>blocked("我不想跟你交往。我願意跟你一起搬書。"));
test("SX05 無關否定不應放行",()=>blocked("我不想跟你交往。","兩人不久後正式交往了。"));
test("SX06 拒絕後另一天的告別",()=>blocked("晚安，再見了。",undefined,100,true));
test("SX07 回應超過單輪總上限",()=>assert.ok(book.strategyTranscript("我",[{scene:"夜。",choice:"風".repeat(40001),affectionAfter:0}]).length<=40000));
async function quizCase(line:string,expected?:number){
 const {id}=newChar();const g=await start({characterId:id,mode:"quiz",totalRounds:5});
 setModel(()=>"【選擇】"+line+"\n【理由】看心情。");
 const result=await book.answerStrategyQuiz(g,choice).catch(e=>{if(!/沒選好/.test(e.message))throw e;return null});
 if(expected===undefined)assert.equal(read()[0].rounds.length,0);
 else assert.deepEqual([result?.rounds[0]?.picked,result?.affection],[expected,30+choice.options[expected].delta]);
}
test("SX08 明說不選任何一個",()=>quizCase("A、B、C 都不選"));
test("SX09 兩者未決",()=>quizCase("我選 A 或者 B"));
test("SX10 最終改選",()=>quizCase("原本想選 A，最後我選 B",1));
test("SX11 單純否定",()=>quizCase("我不會挑 A"));
test("SX12 小寫終選",()=>quizCase("不是 A，我選 b",1));
test("SX13 正常選擇",()=>quizCase("不是 A，我選 B",1));
test("SX14 刪角仍有其他角色時",async()=>{
 const {id}=newChar();save();setModel(()=>{saveCharacters([{...loadCharacters().find(c=>c.id===id)!,id:"remaining"}]);return first});
 await start({characterId:id,mode:"novel",totalRounds:5}).catch(()=>{});assert.equal(read().length,0);
});
