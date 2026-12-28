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
    useMemo:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={value:fn(),deps};return slots[i].value;},useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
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
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>{if(props.ref && typeof props.ref==="object" && !props.ref.current)props.ref.current=env.attach?.(props)??null;return {type,props}};
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  modules["@/lib/use-page-draft"]=unit("lib/use-page-draft.ts",{react});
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
import * as chLib from "../../lib/vn-chapter";
import * as db from "../../lib/vn-storage";
import * as parser from "../../lib/vn-parser";
import * as edits from "../../lib/vn-edit";
import * as t from "../../lib/vn-reply-tracker";
import * as gr from "../../lib/generation-runs";
import * as bl from "../../lib/bilingual-text";
const event={stopPropagation(){},preventDefault(){},clientX:150,clientY:150};
const raw='<scene>甲|"是我"</scene>';
const choice=raw+'<options>"要"|"不要"</options>';
const photo='<scene bg="海" sprite="雨">甲|"是我"</scene>';
const go=(a:any[],name:string)=>a.find(n=>n.props.title===name)?.props;
const change=(el:any,value:string)=>el.onChange({target:{value}});
test.before(async()=>{await db.hydrateVnStorage()});
function rig(initial:string[]=[],archive=false,same=false){
 const id="r"+Math.random(),sid=db.createOrGetVnSession(id).id;db.startNewChapter(sid,"初見");
 const chapter=()=>db.createOrGetVnSession(id).chapters[0];
 const read=()=>db.loadVnMessages(sid);
 const push=(rawContent:string,role="assistant")=>db.pushVnMessage({rawContent,role,sessionId:sid,chapterIndex:0} as any);
 for(const msg of initial)push(msg);
 if(archive)db.archiveChapter(sid,0);
 let calls:any[][]=[],speech:string[]=[],played:string[]=[],warnings:string[]=[],ends=0;
 const mock={reply:async()=>raw,voice:async()=>new Blob(["a"]),enabled:true,assetFailure:false,voiceId:"a",language:false};
 const tasks=new Map<any,number>(),clock=(m:number)=>{for(const [f,ms] of Array.from(tasks))if(ms===m){tasks.delete(f);f()}};
 const scenes=[{name:"海",id:"sea"},{name:"山",id:"land"}];
 const character={id,name:"甲",avatar:"actor"},user={name:same?"甲":"滿",avatarUrl:"reader"};
 const ui=mount("components/vn/vn-player.tsx","VnPlayer",{
   "@/lib/vn-chapter":chLib,"@/lib/vn-storage":{...db,loadVnConfig:()=>mock.language?"1":"0"},
   "@/lib/vn-reply-tracker":{...t,useVnReplyRunning:(k:string)=>gr.isGenerationRunning("vn-reply:"+k)},
   "@/lib/vn-parser":parser,"@/lib/vn-edit":edits,"@/lib/bilingual-text":bl,"@/lib/steady-tap":{steadyTap:{}},
   "@/lib/usage-log":{explainRequestFailure:(e:any)=>e.message},
   "@/lib/character-storage":{loadCharacters:()=>[character]},"@/lib/settings-storage":{resolveUserIdentity:()=>user},
   "@/lib/vn-asset-storage":{loadVnScenes:()=>scenes,findVnScene:(_:any,n:string)=>scenes.find(s=>s.name===n),
    getVnSceneLayout:()=>({}),getVnSpriteLayout:()=>({}),resolveVnAssetMap:async(names:string[],type:string)=>{
     if(mock.assetFailure&&names.length)throw Error("圖片讀取失敗");
     return Object.fromEntries(names.map(n=>[n,type+"-"+n]))}},
   "@/lib/vn-engine":{generateVnCompletion:async(_:string,h:any[])=>{calls.push(h);return parser.parseVnResponse(await mock.reply())}},
   "./vn-ui":{readVnTones:async()=>null,breakVnLine:(v:string)=>v},
   "@/lib/tts-service":{unlockAudioPlayback(){},resolveVoiceConfig:()=>({enableTTS:mock.enabled,id:mock.voiceId}),
    synthesizeSpeech:(text:string,c:any)=>{speech.push(c.id+":"+text);return mock.voice()},
    playAudioBlobViaMediaElement:()=>{played.push("play");return {abort(){},promise:Promise.resolve()}}}
 },{
   Image:class{set src(v:string){(this as any).onload()}},FileReader:class{result="data:audio/wav;base64,YQ==";readAsDataURL(){(this as any).onload()}},
   alert:(s:string)=>warnings.push(s),fetch:async()=>({blob:async()=>new Blob(["cached"])}),
   setTimeout:(f:Function,m:number)=>{tasks.set(f,m);return f},clearTimeout:(f:Function)=>tasks.delete(f),requestAnimationFrame:(f:Function)=>f()
 });
 const view=()=>ui.render({characterId:id,chapterIndex:0,onChapterEnd(){ends++},onClose(){ui.close()}});
 const settle=async()=>{for(let i=0;i<5;i++){view();await tick()}return view()};
 const title=(s:string)=>go(view(),s).onClick(event);
 const menu=(s:string)=>{aria(view(),"更多").onClick();const nodes=view();go(nodes,s).onClick(event);cls(nodes,"vn-menu-layer").onClick(event)};
 const history=()=>{if(cls(view(),"vn-history-overlay"))return;if(go(view(),"回顧"))title("回顧");else menu("回顧")};
 const act=(s:string,i=0)=>{history();view().filter(n=>n.props.className==="vn-history-msg")[i].props.onContextMenu(event);btn(view(),s).onClick()};
 const dialog=()=>view().find(n=>n.props.onConfirm)?.props;
 const dismiss=()=>aria(view(),"關閉").onClick();
 const add=(s:string)=>{change(cls(view(),"vn-input-field"),s);aria(view(),"新增").onClick()};
 const send=()=>aria(view(),"傳送").onClick();
 const advance=()=>cls(view(),"vn-shell").onClick();
 const shown=()=>view().find(n=>n.props.className?.startsWith("vn-text "))?.props.children;
 return {id,sid,chapter,read,push,calls,speech,played,warnings,ends:()=>ends,mock,clock,ui,view,settle,title,menu,history,act,dialog,dismiss,add,send,advance,shown,tasks,user};
}
test("對照 失敗有效提示，原句仍在，再試不重發使用者句",async()=>{const r=rig();await r.settle();r.mock.reply=async()=>{throw Error("offline")};r.add("  ０👋 ");await r.send();assert.ok(cls(r.view(),"vn-reply-failed"));assert.ok(r.read()[0].rawContent.includes("０👋"));r.mock.reply=async()=>raw;btn(r.view(),"再試一次").onClick();await r.settle();assert.deepEqual(r.read().map(x=>x.role),["user","assistant"]);assert.equal(r.calls.length,2)});
test("對照 重寫失敗保留原章",async()=>{const r=rig([raw]);await r.settle();r.mock.reply=async()=>{throw Error("斷線")};r.act("重試");await r.settle();assert.ok(btn(r.view(),"再試一次"));assert.equal(r.read()[0].rawContent,raw)});
test("VN106 連按選項",async()=>{const r=rig([choice]);await r.settle();r.advance();const a=btn(r.view(),"要");a.onClick();a.onClick();await r.settle();assert.equal(r.calls.length,1);assert.equal(r.read().filter(x=>x.role==="user").length,1)});
test("VN107 連按傳送",async()=>{const r=rig();await r.settle();r.add("你好");const a=aria(r.view(),"傳送");await Promise.all([a.onClick(),a.onClick()]);assert.equal(r.calls.length,1);assert.equal(r.read().filter(x=>x.role==="user").length,1)});
test("VN108 傳送只剩場景時沒有進度文字",async()=>{const r=rig();await r.settle();r.menu("切換場景");cls(r.view(),"vn-scene-picker-item").onClick();await r.settle();const p=r.send();const visible=r.view().some(n=>n.props.role==="status");await p;assert.ok(visible)});
test("VN109 場景排隊移除未還原",async()=>{const r=rig();await r.settle();r.menu("切換場景");cls(r.view(),"vn-scene-picker-item").onClick();await r.settle();aria(r.view(),"移除").onClick();assert.equal(cls(await r.settle(),"vn-scene").layerKey,"")});
test("VN110 同名立繪蓋掉場景",async()=>{const r=rig(['<scene bg="海" sprite="海">停</scene>']);const v=await r.settle();assert.equal(cls(v,"vn-scene").style.backgroundImage,"url(scene-海)")});
test("VN111 新立繪同場景名被當作已載入",async()=>{const r=rig();await r.settle();r.mock.reply=async()=>'<scene sprite="海">站住</scene>';r.add("走");await r.send();const v=await r.settle();assert.equal(cls(v,"vn-sprite").style.backgroundImage,"url(sprite-海)")});
test("VN112 空章歸檔再進去還能輸入",async()=>{const r=rig([],true);await r.settle();if(cls(r.view(),"vn-input-field")){r.add("闖入");await r.send()}assert.equal(r.read().length,0)});
test("VN113 歸檔後只剩切景也能輸入",async()=>{const r=rig([raw,'<scene bg="海"></scene>'],true);await r.settle();r.advance();assert.ok(!cls(r.view(),"vn-input-field"))});
test("VN114 等回應時歸檔，末句與內容不同",async()=>{const r=rig();await r.settle();const d=wait();r.mock.reply=()=>d.pending;r.add("走");const sent=r.send();r.menu("歸檔章節");const p=btn(r.view(),"確認").onClick();r.clock(600);await p;d.finish(raw);await sent;assert.equal(r.chapter().endMessageId,r.read().at(-1)?.id)});
test("VN115 等回應時移除提問",async()=>{const r=rig();await r.settle();const d=wait();r.mock.reply=()=>d.pending;r.add("走");const p=r.send();r.act("刪除");r.dialog().onConfirm();assert.equal(r.read().length,0);d.finish(raw);await p;assert.equal(r.read().length,0)});
test("VN116 圖片失敗後再試多存一個回答",async()=>{const r=rig();await r.settle();r.mock.reply=async()=>photo;r.mock.assetFailure=true;r.add("你好");await r.send();assert.equal(r.read().length,2);r.mock.assetFailure=false;btn(r.view(),"再試一次").onClick();await r.settle();assert.equal(r.read().length,2)});
test("VN117 重寫已換掉仍說原本在",async()=>{const r=rig([raw]);await r.settle();r.mock.assetFailure=true;r.mock.reply=async()=>photo;r.act("重試");await r.settle();assert.ok(cls(r.view(),"vn-reply-failed"));assert.equal(r.read()[0].rawContent,raw)});
test("VN118 刪除確認顯示一則但多刪",async()=>{const r=rig([raw]);await r.settle();r.act("刪除以下");const c=r.dialog();assert.match(c.message,/共 1 則/);r.push("後到");c.onConfirm();assert.equal(r.read().length,1)});
test("VN119 刪除訊息還能點舊選項",async()=>{const r=rig([choice]);await r.settle();r.act("刪除");r.dialog().onConfirm();r.dismiss();assert.equal(r.read().length,0);assert.ok(!btn(r.view(),"要"))});
test("VN120 刪除訊息仍見背景與立繪",async()=>{const r=rig([photo]);await r.settle();r.act("刪除");r.dialog().onConfirm();r.dismiss();const v=await r.settle();assert.deepEqual([cls(v,"vn-scene").layerKey,cls(v,"vn-sprite").layerKey],["",""])});
test("VN121 刪除已完成節點跳過未完成節點",async()=>{const r=rig();await r.settle();db.updateChapterBeats(r.sid,0,["前","中","後"].map(title=>({title,id:title})));db.setActiveBeatIndex(r.sid,0,1);r.menu("情節控制");aria(r.view(),"刪除節點").onClick(event);r.dialog().onConfirm();assert.equal(r.chapter().beats?.[r.chapter().activeBeatIndex!]?.title,"中")});
test("VN122 中文組字確認誤加節點",async()=>{const r=rig();await r.settle();r.menu("情節控制");change(cls(r.view(),"vn-beat-input"),"ㄨ");cls(r.view(),"vn-beat-input").onKeyDown({key:"Enter",isComposing:true,nativeEvent:{isComposing:true}});assert.equal(r.chapter().beats?.length??0,0)});
test("VN123 全空編輯儲存靜默關閉",async()=>{const r=rig([raw]);await r.settle();r.act("編輯");change(aria(r.view(),"甲說的話"),"  ");btn(r.view(),"儲存").onClick();assert.equal(r.read()[0].rawContent,raw);assert.ok(aria(r.view(),"甲說的話")||r.warnings.length)});
test("VN124 同名人物大頭貼互換",async()=>{const r=rig([raw],false,true);await r.settle();assert.equal(cls(r.view(),"vn-name").children[0].props.src,"actor")});
test("VN125 回放第一幕先看到結尾背景",async()=>{const r=rig([raw,photo]);await r.settle();r.title("回放");btn(r.view(),"確認").onClick();const v=await r.settle();assert.equal(cls(v,"vn-scene").layerKey,"")});
test("VN126 回放漏切景",async()=>{const r=rig([photo,'<scene bg="山"></scene>',raw]);await r.settle();r.title("回放");btn(r.view(),"確認").onClick();r.advance();r.advance();const v=await r.settle();assert.equal(cls(v,"vn-scene").layerKey,"山|1")});
test("VN127 等合成時離開仍播",async()=>{const r=rig([raw]);await r.settle();const d=wait();r.mock.voice=()=>d.pending;r.title("合成語音");assert.equal(r.speech.length,1);aria(r.view(),"返回").onClick();d.finish(new Blob(["a"]));await tick();assert.equal(r.played.length,0)});
test("VN128 關閉自動語音後仍播",async()=>{const r=rig();await r.settle();r.menu("開啟語音");const d=wait();r.mock.voice=()=>d.pending;r.add("你");await r.send();await r.settle();assert.equal(r.speech.length,1);r.menu("關閉語音");d.finish(new Blob(["a"]));await tick();assert.equal(r.played.length,0)});
test("VN129 綁定新聲音仍取舊快取",async()=>{const r=rig([raw]);await r.settle();r.title("合成語音");await r.settle();r.mock.voiceId="b";r.title("播放語音");await r.settle();assert.equal(r.played.length,2);assert.equal(r.speech.at(-1),"b:是我")});
test("VN130 已停用 TTS 仍播放快取",async()=>{const r=rig([raw]);await r.settle();r.title("合成語音");await r.settle();r.mock.enabled=false;r.title("播放語音");await r.settle();assert.equal(r.played.length,1)});
test("VN131 切幕才完成的手動語音仍播",async()=>{const r=rig([raw]);await r.settle();const d=wait();r.mock.voice=()=>d.pending;r.title("合成語音");r.advance();r.add("換句話");await r.send();await r.settle();d.finish(new Blob(["a"]));await tick();assert.equal(r.played.length,0)});
test("VN132 回覆太快，兩個打字動畫同時跑",async()=>{const r=rig();await r.settle();r.add("漫長的一段對話");r.add("另句");r.mock.reply=async()=>"<scene>雨</scene>";await r.send();await r.settle();r.clock(40);assert.equal(r.shown(),"雨")});
test("VN133 首格是半個表情",async()=>{const r=rig();await r.settle();r.add("看");r.mock.reply=async()=>"<scene>😃雨</scene>";await r.send();assert.ok(String(r.shown()).isWellFormed())});
test("VN134 離開後仍在處理打字計時器",async()=>{const r=rig();await r.settle();r.add("走");await r.send();r.view();r.ui.close();r.clock(40);assert.ok(!Array.from(r.tasks.values()).includes(40))});
for(const [id,mode] of [["VN135","回顧"],["VN136","隱藏"],["VN137","回放"]])test(id+" 自動在"+mode+"繼續推進",async()=>{const r=rig([raw]);await r.settle();r.title("自動");r.title(mode);r.clock(2000);if(mode==="回顧")r.dismiss();if(mode==="回放")btn(r.view(),"返回").onClick();assert.ok(!cls(r.view(),"vn-input-field"))});
test("VN138 離開後歸檔回調到達",async()=>{const r=rig([raw]);await r.settle();r.menu("歸檔章節");const p=btn(r.view(),"確認").onClick();aria(r.view(),"返回").onClick();r.clock(600);await p;assert.equal(r.ends(),0)});
test("VN139 點回顧的重試，等回應時又編輯",async()=>{const r=rig([raw]);await r.settle();const d=wait();r.mock.reply=()=>d.pending;r.act("重試");r.act("編輯");change(aria(r.view(),"甲說的話"),"剛改");btn(r.view(),"儲存").onClick();assert.match(r.read()[0].rawContent,/剛改/);d.finish("新句");await r.settle();assert.ok(r.read().some(m=>m.rawContent.includes("剛改")))});
test("VN140 已回答選項重開後又出現",async()=>{const r=rig([choice]);r.push("我答了","user");await r.settle();r.advance();assert.ok(btn(r.view(),"再試一次"));assert.ok(!btn(r.view(),"要"))});
test("VN141 首幕純切景空白停住",async()=>{const r=rig();await r.settle();r.add("走");r.mock.reply=async()=>'<scene bg="海"></scene><scene>下雨</scene>';await r.send();r.clock(40);await r.settle();assert.ok(r.shown()?.length)});
test("VN142 改名後回顧把舊訊息歸給新身分",async()=>{const r=rig();r.push('<scene>滿|"信物"</scene>',"user");r.user.name="其他人";await r.settle();r.history();assert.equal(cls(r.view(),"vn-history-msg-role").children,"滿")});
test("VN143 等待回答時按刪除以下，回答進來後多刪",async()=>{const r=rig();await r.settle();const d=wait();r.mock.reply=()=>d.pending;r.add("走");const p=r.send();r.act("刪除以下");assert.match(r.dialog().message,/共 1 則/);d.finish(raw);await p;await r.settle();r.dialog().onConfirm();assert.ok(r.read().length>0)});
test("VN144 已歸檔仍能重寫而不清記憶",async()=>{const r=rig([raw],true);db.updateChapterSummary(r.sid,0,"是我");await r.settle();r.mock.reply=async()=>"<scene>不是我</scene>";r.act("重試");await r.settle();assert.match(r.read()[0].rawContent,/不是我/);assert.ok(!r.chapter().summaryContent)});
test("對照 中文貼上，未加到佇列的字仍在",async()=>{const r=rig();await r.settle();r.add("一");change(cls(r.view(),"vn-input-field"),"兩個\n😃");await r.send();r.advance();r.advance();assert.equal(cls(r.view(),"vn-input-field").value,"兩個\n😃")});
function audioRig(){
 let rejected=false;const d=wait();const active=new Set<Function>();let signal:AbortSignal;
 class Audio{setAttribute(){}removeAttribute(){}pause(){}load(){}async play(){throw Error("禁止播放")}}
 const mod=unit("lib/tts-service.ts",{},{
 window:{addEventListener(){}},Audio,fetch:async(_:any,init:any)=>{signal=init.signal;return {ok:true,blob:()=>d.pending}},
 setTimeout:(f:Function)=>{active.add(f);return f},clearTimeout:(f:Function)=>active.delete(f)});
 return {mod,d,expired:()=>{for(const fn of active)fn();return signal.aborted}};
}
test("VN173 合成卡在回應本文時未逾時",async()=>{const r=audioRig();const p=r.mod.synthesizeSpeech("晚安",{provider:"OpenAI",apiKey:"stub"});await tick();const cancelled=r.expired();r.d.finish(new Blob(["a"]));await p.catch(()=>null);assert.ok(cancelled)});
test("VN174 音訊拒播仍以成功結束",async()=>{const r=audioRig();await assert.rejects(r.mod.playAudioBlobViaMediaElement(new Blob(["a"])).promise)});
test("VN175 按合成語音卻回空沒有提示",async()=>{const r=rig([raw]);r.mock.voice=async()=>null as any;await r.settle();r.title("合成語音");await r.settle();assert.ok(r.warnings.length>0)});
