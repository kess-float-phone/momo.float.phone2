import "../memory/helpers/env";
import {isToolFlowMessage} from "../../lib/tool-flow-message";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
// 執行檔內真正的元件與事件處理函式。只做單層 JSX 展開，手動驅動換 props、effects 和下一次 render。
// 沒有 DOM、手勢、Strict Mode 或實機時序。讀取儲存庫裡受信任的本機原始碼。
function mount(file:string, name:string, imports:Record<string,any>) {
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
  Function("exports","require",js)(out,(id:string)=>modules[id]??fallback);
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

import {newChar} from "../memory/helpers/memory-kit";
import {localFn} from "./extract";
import * as chat from "../../lib/chat-storage";
import * as chars from "../../lib/character-storage";
import * as settings from "../../lib/settings-storage";
import {computeChatViewportGeometry} from "../../components/chat/use-chat-viewport";
import {playAudioBlobViaMediaElement,synthesizeSpeech} from "../../lib/tts-service";
import {installChatSoundListener} from "../../lib/chat-sound";
const noop=()=>{},tick=()=>new Promise(r=>setImmediate(r));
function progress(){return localFn("components/chat/onboarding-checklist.tsx","readProgress",{isToolFlowMessage,...chat,...chars,...settings})().chat}
test("P188 新手已收到首句，後續自傳 50 則不能變成未聊過",()=>{
 const {sid}=newChar();chat.pushChatMessage({sessionId:sid,role:"assistant",content:"嗨"});
 for(let i=0;i<49;i++)chat.pushChatMessage({sessionId:sid,role:"user",content:String(i)});
 assert.equal(progress(),true);chat.pushChatMessage({sessionId:sid,role:"user",content:"再一則"});
 assert.equal(progress(),true);
});
test("P189 只有隱藏工具還沒得到第一句回覆",()=>{
 const {sid}=newChar();chat.pushChatMessage({sessionId:sid,role:"assistant",mediaType:"tool_call",content:"測試"});
 assert.equal(progress(),false);
});
test("對照 兩種鍵盤座標，距底 120 及 121 的開啟邊界",()=>{
 for(const fixedOriginTop of [0,-340]){
 const g=computeChatViewportGeometry({innerHeight:812,vvHeight:472,vvWidth:390,offsetTop:340,offsetLeft:0,baseline:874,editing:true,keyboardWasOpen:false,fixedOriginTop,fixedOriginLeft:0});
 assert.equal(g.wallpaperScreenTop,0);assert.equal(g.y+g.height,812)}
 for(const d of [120,121]) assert.equal(computeChatViewportGeometry({innerHeight:800,vvHeight:800-d,vvWidth:390,offsetTop:0,offsetLeft:0,baseline:800,editing:true,keyboardWasOpen:false,fixedOriginTop:0,fixedOriginLeft:0}).keyboardOpen,d>120);
});
function soundEditor(initial="https://example.invalid/a"){
 let config:any={sourceType:"url",value:initial};
 const view=mount("chat-sound-editor.tsx","ChatSoundSourceEditor",{});
 const nodes=()=>view.render({config,onPatch:(patch:any)=>config={...config,...patch},onPreview:noop});
 const input=()=>nodes().find(n=>n.props.inputMode==="url").props;
 return {input,nodes,config:()=>config};
}
test("P190 清空已存的音訊網址，不應馬上又填回",()=>{
 const s=soundEditor();s.input().onChange({target:{value:""}});assert.equal(s.input().value,"");
});
test("P191 按清除音訊後，剛使用的網址也要清掉",()=>{
 const s=soundEditor();s.input().onChange({target:{value:"https://example.invalid/b"}});
 s.nodes().find(n=>n.props.children==="使用").props.onClick();
 s.nodes().find(n=>n.props.title==="清除音訊").props.onClick();assert.equal(s.config().value,undefined);
 assert.equal(s.input().value,"");
});
function hold(){
 let resolve!:(r:any)=>void,finish!:(r:any)=>void,clean!:()=>void;
 let now=1000;let allowed=true;
 const log:string[]=[];
 const start=new Promise(r=>resolve=r),stop=new Promise(r=>finish=r);
 const fake={stop:()=>{log.push("stop");return stop},cancel:()=>log.push("cancel")};
 const hook=localFn("components/chat/use-hold-to-talk.ts","useHoldToTalk",{
    Date:{now:()=>now},useEffect:(fn:any)=>{clean=fn()},useState:(s:string)=>[s,(n:string)=>log.push(n)],useRef:(current:any)=>({current}),useCallback:(fn:any)=>fn,
    MIN_RECORDING_MS:400,TOO_SHORT_MESSAGE:"說話時間太短，請按住說完再鬆開",startCallRecording:()=>start,resolveCloudSttConfig:()=>({}),transcribeAudioBlob:async()=>{log.push("upload");return "收到"}});
 const p=hook({canStart:()=>allowed,onTranscript:(s:string)=>log.push(s)}).pressHandlers;
 const e={preventDefault:noop,target:{},pointerId:1};p.onPointerDown(e);
 return {log,begin:async()=>{resolve(fake);await tick()},release:(ms=400,id=1)=>{now+=ms;p.onPointerUp({...e,pointerId:id})},
   cancel:()=>{now+=400;p.onPointerCancel(e)},done:async()=>{finish(new Blob(["fake"]));await tick()},leave:()=>clean(),disable:()=>allowed=false};
}
test("對照 399ms 丟棄，400ms 正常轉寫，開始前卸載會釋放",async()=>{
 for(const ms of [399,400]){const h=hold();await h.begin();h.release(ms);await h.done();assert.equal(h.log.includes("收到"),ms===400)}
 const h=hold();h.leave();await h.begin();assert.ok(h.log.includes("cancel"));
});
test("P192 麥克風慢開，鬆手後才成功時應立即取消",async()=>{
 const h=hold();h.release();await h.begin();assert.ok(h.log.includes("cancel"),h.log.join());
});
test("P193 系統取消按住不能當成使用者確認傳送",async()=>{
 const h=hold();await h.begin();h.cancel();await h.done();assert.ok(!h.log.includes("upload"),h.log.join());
});
test("P194 錄音停止未交回資料前離開，不能再開始轉寫",async()=>{
 const h=hold();await h.begin();h.release();h.leave();await h.done();assert.ok(!h.log.includes("upload"),h.log.join());
});
test("P195 另一根手指鬆開不能結束原錄音",async()=>{
 const h=hold();await h.begin();h.release(500,2);await h.done();assert.ok(!h.log.includes("stop"),h.log.join());
});
test("P196 等開麥期間通話不再可錄，不能開始",async()=>{
 const h=hold();h.disable();await h.begin();assert.ok(!h.log.includes("recording"),h.log.join());
});
function recorder(mode:string){
 let closed=false,timeout!:()=>void;const stream={getTracks:()=>[{stop:()=>closed=true}]};
 class Recorder{
  static isTypeSupported=()=>true;ondataavailable!:Function;onstop!:Function;
  constructor(){if(mode==="ctor")throw Error("無法建立")}
  start(){if(mode==="start")throw Error("無法啟動")}
  stop(){this.ondataavailable({data:new Blob(["範例"])});this.onstop()}
 }
 const open=localFn("lib/stt-cloud.ts","startCallRecording",{isCallRecordingSupported:()=>true,MediaRecorder:Recorder,navigator:{mediaDevices:{getUserMedia:async()=>stream}},
  window:{setTimeout:(fn:any)=>{timeout=fn;return 1},clearTimeout:noop},MAX_RECORDING_MS:60000});
 return {open,closed:()=>closed,expire:()=>timeout()};
}
test("P197 麥克風開啟但錄音器建構失敗仍應釋放",async()=>{
 const r=recorder("ctor");await assert.rejects(r.open(),/無法建立/);assert.ok(r.closed());
});
test("P198 錄音器開始失敗立即釋放",async()=>{
 const r=recorder("start");await assert.rejects(r.open(),/無法啟動/);assert.ok(r.closed());
});
test("P199 達時間上限仍應能取出已錄片段",async()=>{
 const r=recorder("ok"),active=await r.open();r.expire();assert.ok(r.closed());assert.ok((await active.stop())?.size);
});
async function speak(provider:string,payload:Response){
 const old=globalThis.fetch;
 try{globalThis.fetch=async()=>payload;return await synthesizeSpeech("好",{provider,apiKey:"local"} as never).catch(()=>null)}
 finally{globalThis.fetch=old}
}
test("P200 語音服務回傳空白 200 不可當成成功 mp3",async()=>{
 assert.equal(await speak("OpenAI",new Response("")),null);
});
test("P201 合成的音訊內容為非十六進位資料不應產出檔案",async()=>{
 assert.equal(await speak("Minimax",Response.json({data:{audio:"ZZZZ"}})),null);
});
const played:string[]=[];
class FakeAudio{
 src="";setAttribute=noop;removeAttribute=noop;load=noop;pause=noop;
 constructor(s=""){this.src=s}async play(){played.push(this.src)}
}
test("P202 同一段新訊息第一次播放失敗，第二則不能當成已通知",async()=>{
 const {sid}=newChar();const ss=chat.loadChatSessions();
 ss[0].sounds={newMessage:{enabled:true,sourceType:"url",value:"https://example.invalid/a",notifyOncePerBurst:true}};chat.saveChatSessions(ss);
 let tries=0;const prior=globalThis.Audio;(globalThis as any).Audio=class extends FakeAudio{async play(){tries++;throw Error("中斷")}};
 const off=installChatSoundListener();
 try{for(let i=0;i<2;i++){chat.pushChatMessage({sessionId:sid,role:"assistant",content:"回覆"+i});await tick()}assert.equal(tries,2)}
 finally{off();globalThis.Audio=prior}
});
test("P203 共用播放器換到第二段後第一段應有結束結果",async()=>{
 const prior=globalThis.Audio;(globalThis as any).Audio=FakeAudio;
 const a=playAudioBlobViaMediaElement(new Blob(["A"]));await tick();
 const b=playAudioBlobViaMediaElement(new Blob(["B"]));b.abort();await b.promise;
 try{assert.equal(await Promise.race([a.promise.then(()=>true),tick().then(()=>false)]),true)}
 finally{a.abort();globalThis.Audio=prior}
});
