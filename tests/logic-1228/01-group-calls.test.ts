import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
// 執行檔內真正的元件與事件處理函式。只做單層 JSX 展開，手動驅動換 props、effects 和下一次 render。
// 沒有 DOM、手勢、Strict Mode 或實機時序。讀取儲存庫裡受信任的本機原始碼。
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
  Function("exports","require",...Object.keys(env),js)(out,(id:string)=>modules[id]??fallback,...Object.values(env));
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

import * as parser from "../../lib/rich-message-parser";
import * as bilingual from "../../lib/bilingual-text";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
function phone(kind:string,mode="web",last="",camera?:any) {
  const video=kind==="video",opts:any={session:{id:"s",contactId:"c"},characters:[{id:"c",name:"甲"},{id:"d",name:"乙"}],type:kind,initiatorName:"甲",initiator:"character",onEnd(){}};
  const s:any={heard:0,plays:0,sent:0,writes:[],synth:0};
  const jobs=new Map<any,number>();
  const later=(fn:any,t:number)=>{jobs.set(fn,t);return fn};
  const clear=(fn:any)=>jobs.delete(fn);
  const c=mount("group-call-screen.tsx","GroupCallScreen",{
    "@/lib/chat-storage":{loadChatMessages:()=>last?[{role:"user",content:last}]:[],pushChatMessage:(m:any)=>{
      s.writes.push(m);return {...m,id:String(s.writes.length)};
    },getLatestCharacterStateValues:()=>[],resolveChatUserAvatar:()=>null},
    "@/lib/settings-storage":{resolveUserIdentity:()=>({name:"我"})},
    "@/lib/rich-message-parser":parser,"@/lib/bilingual-text":bilingual,
    "@/lib/group-chat-engine":{generateGroupChatCompletion:async()=>{s.sent++;return [{characterId:"c",characterName:"甲",responseText:"早安"}]},flattenCompletionResult:(x:string)=>x},
    "@/lib/stt-cloud":{isCallRecordingSupported:()=>mode==="hold",resolveCloudSttConfig:()=>({})},
    "@/lib/stt-service":{createSTTSession:(cb:any)=>{s.stt=cb;return {isSupported:true,start:()=>s.heard++,abort(){}}}},
    "./voice-input-platform":{isIOSDevice:()=>false,isAndroidBrowser:()=>mode==="text"},
    "./use-hold-to-talk":{useHoldToTalk:(cb:any)=>{s.hold=cb;return {recState:"idle",pressHandlers:{}}}},
    "@/lib/tts-service":{resolveVoiceConfig:()=>({}),setCallAudioSessionActive(){},
      synthesizeSpeech:()=>new Promise(resolve=>{s.synth++;s.finish=()=>resolve(new Blob(["a"]))}),
      playAudioBlobViaMediaElement:()=>{s.plays++;return {promise:Promise.resolve(),abort(){}}}},
  },{navigator:{mediaDevices:{getUserMedia:camera}},setTimeout:later,clearTimeout:clear,setInterval:later,clearInterval:clear,
    window:{setTimeout:later,clearTimeout:clear}});
  const draw=()=>s.nodes=c.render(opts);
  const btn=(label:string)=>s.nodes.find((n:any)=>n.props["aria-label"]===label)?.props;
  const cls=(what:string)=>s.nodes.find((n:any)=>n.props.className?.includes?.(what)).props;
  const click=(label:string)=>{const result=btn(label).onClick();draw();return result};
  const mute=()=>{(cls("ui-call-btn-muted")).onClick();draw()};
  const hang=()=>{cls("ui-call-btn-danger").onClick();draw()};
  const fire=(ms:number)=>{for(const [fn,t] of jobs) if(t===ms){jobs.delete(fn);fn()}};
  const input=(text:string)=>{s.nodes.find((n:any)=>n.type==="input").props.onChange({target:{value:text}});draw();
    s.nodes.find((n:any)=>n.type==="form").props.onSubmit({preventDefault(){}});draw()};
  const mini=(v=true)=>{opts.minimized=v;draw()};
  draw();cls("ui-call-btn-success").onClick();draw();
  return {draw,s,btn,click,mute,hang,fire,input,mini,close:c.close};
}
function retry(kind:string,action:string){
  const p=phone(kind);p.fire(500);p.s.stt.onNoSpeech();p.draw();
  if(action==="mute")p.mute();else if(action==="text")p.click("切換到文字輸入");else p.mini();
  p.fire(300);return p.s.heard;
}
const both=["voice","video"];
test("對照 接通後自動聆聽一次，取消時不寫入新句",()=>{
 for(const kind of both){const p=phone(kind);p.fire(500);assert.equal(p.s.heard,1);p.hang();p.fire(500);assert.equal(p.s.sent,0);p.close()}
});
test("G25 群通話無聲倒數後不能越過靜音重啟",()=>assert.deepEqual(both.map(k=>retry(k,"mute")),[1,1]));
test("G26 群通話切到文字要取消辨識重試",()=>assert.deepEqual(both.map(k=>retry(k,"text")),[1,1]));
test("G27 群通話掛斷後才收到的轉寫不應送出",()=>{
 const result=both.map(kind=>{const p=phone(kind,"hold");p.s.hold.onRecordingStart();p.draw();p.s.hold.onTranscribeStart();p.draw();
 p.hang();p.s.hold.onTranscript("晚到的私語");p.close();return [p.s.sent,p.s.writes.some((m:any)=>m.content==="晚到的私語")]});
 assert.deepEqual(result,[[0,false],[0,false]]);
});
test("G28 群通話接通後卸載也要有結束紀錄",()=>{
 const p=phone("video");p.close();assert.match(p.s.writes.at(-1).content,/結束通話/);
});
test("G29 平常文字聊到發起通話不能吞掉真正的群通話開頭",()=>{
 const p=phone("voice","web","她昨天發起了語音通話嗎？");p.close();assert.ok(p.s.writes.some((m:any)=>m.content.includes("向群聊發起了")));
});
test("G30 同一通電話的掛斷回呼重入不重複寫入",()=>{
 const p=phone("voice","hold");const hang=p.btn("結束通話").onClick;hang();hang();p.close();
 assert.equal(p.s.writes.filter((m:any)=>m.content.includes("結束通話")).length,1);
});
