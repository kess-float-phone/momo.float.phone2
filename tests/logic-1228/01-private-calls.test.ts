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
  const video=kind==="video",opts:any={session:{id:"s",contactId:"c"},character:{id:"c",name:"甲"},initiator:"character",onEnd(){}};
  const s:any={heard:0,plays:0,sent:0,writes:[],synth:0};
  const jobs=new Map<any,number>();
  const later=(fn:any,t:number)=>{jobs.set(fn,t);return fn};
  const clear=(fn:any)=>jobs.delete(fn);
  const c=mount(kind+"-call-screen.tsx",video?"VideoCallScreen":"VoiceCallScreen",{
    "@/lib/chat-storage":{loadChatMessages:()=>last?[{role:"user",content:last}]:[],pushChatMessage:(m:any)=>{
      s.writes.push(m);return {...m,id:String(s.writes.length)};
    },getLatestCharacterStateValues:()=>[],resolveChatUserAvatar:()=>null},
    "@/lib/settings-storage":{resolveUserIdentity:()=>({name:"我"})},
    "@/lib/rich-message-parser":parser,"@/lib/bilingual-text":bilingual,
    "@/lib/chat-engine":{generateChatCompletion:async()=>{s.sent++;return "早安"},flattenCompletionResult:(x:string)=>x},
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
  const mute=()=>{(video?(btn("靜音麥克風")??btn("取消靜音麥克風")):cls("ui-call-btn-muted")).onClick();draw()};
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
test("P204 無聲倒數期間靜音後不能重啟辨識",()=>assert.deepEqual(["voice","video"].map(k=>retry(k,"mute")),[1,1]));
test("P205 切換到文字應取消舊無聲重試",()=>assert.deepEqual(["voice","video"].map(k=>retry(k,"text")),[1,1]));
test("P206 縮小後應取消舊無聲重試",()=>assert.deepEqual(["voice","video"].map(k=>retry(k,"mini")),[1,1]));
function pause(kind:string,action:string){
  const p=phone(kind);p.fire(500);p.s.stt.onInterim("還沒講完");p.draw();
  if(action==="mute"){p.mute();p.mute()}else {p.mini();p.mini(false)}
  p.fire(500);return p.s.heard;
}
test("P207 正在聆聽時靜音再解除要能繼續",()=>assert.deepEqual(["voice","video"].map(k=>pause(k,"mute")),[2,2]));
test("P208 正在聆聽時縮小再還原要能繼續",()=>assert.deepEqual(["voice","video"].map(k=>pause(k,"mini")),[2,2]));
async function playback(kind:string,action:string){
  const p=phone(kind,"text");p.input(" 👋 ０ ");await tick();p.draw();
  if(action==="mini")p.mini();else if(action==="hang")p.hang();
  p.s.finish();await tick();return [p.s.synth,p.s.plays];
}
test("P209 語音合成中縮小應靜默",async()=>assert.deepEqual(await playback("voice","mini"),[1,0]));
test("P210 視訊合成中縮小應靜默",async()=>assert.deepEqual(await playback("video","mini"),[1,0]));
test("對照 全屏可播放，掛斷後不播放",async()=>{
  for(const k of ["voice","video"]){assert.deepEqual(await playback(k,"play"),[1,1]);assert.deepEqual(await playback(k,"hang"),[1,0])}
});
function late(kind:string){
  const p=phone(kind,"hold");p.s.hold.onRecordingStart();p.draw();p.s.hold.onTranscribeStart();p.draw();
  p.hang();p.s.hold.onTranscript("晚到的私語");return [p.s.sent,p.s.writes.at(-1).content];
}
test("P211 語音掛斷後晚到的轉寫不得再送",()=>assert.deepEqual(late("voice"),[0,"[我結束通話了語音通話]"]));
test("P212 視訊掛斷後晚到的轉寫不得再送",()=>assert.deepEqual(late("video"),[0,"[我結束通話了視訊通話]"]));
test("P213 視訊接通後直接卸載應結束記錄",()=>{
  const p=phone("video");p.close();assert.equal(p.s.writes.at(-1).content,"[我結束通話了視訊通話]");
});
test("P214 一般文字的取消了不應干擾通話收尾",()=>{
  const p=phone("voice","text");p.input("活動取消了");p.close();assert.equal(p.s.writes.at(-1).content,"[我結束通話了語音通話]");
});
test("P215 普通文字談及發起通話仍要另寫本通開始",()=>{
  const counts=["voice","video"].map(k=>phone(k,"web","他昨天發起了"+(k==="voice"?"語音":"視訊")+"通話的測試").s.writes.length);
  assert.deepEqual(counts,[1,1]);
});
test("對照 正常掛斷再卸載只有一個結束記號，空白不送",()=>{
  for(const k of ["voice","video"]){const p=phone(k,"text");p.input(" \n ");p.hang();p.close();
    assert.equal(p.s.sent,0);assert.equal(p.s.writes.length,2);assert.match(p.s.writes[1].content,/結束通話/)}
});
function cam(){
  const track={stopped:false,stop(){this.stopped=true},getSettings:()=>({facingMode:"user"})};
  return {track,getTracks:()=>[track],getVideoTracks:()=>[track]};
}
test("P216 退出後才獲准的視訊軌要釋放",async()=>{
  const d=Promise.withResolvers<any>(), stream=cam(),p=phone("video","text","",()=>d.promise);
  const req=p.click("開啟鏡頭");p.hang();p.close();d.resolve(stream);await req;
  assert.equal(stream.track.stopped,true);
});
test("P217 連點開鏡頭，離開要釋放全部軌道",async()=>{
  const streams:any[]=[];const p=phone("video","text","",async()=>{const x=cam();streams.push(x);return x});
  await Promise.all([p.click("開啟鏡頭"),p.click("開啟鏡頭")]);p.draw();p.hang();p.close();
  assert.equal(streams.filter(x=>!x.track.stopped).length,0);
});
test("P218 後鏡頭不可用且只回傳前鏡頭時，重試應仍請求後鏡頭",async()=>{
  const requested:string[]=[];
  const p=phone("video","text","",async({video}:any)=>{
    const dir=video.facingMode.exact;if(dir)requested.push(dir);if(dir==="environment")throw Error("缺少後鏡頭");return cam();
  });
  await p.click("開啟鏡頭");p.draw();await p.click("切換前後鏡頭");p.draw();await p.click("切換前後鏡頭");
  assert.equal(requested.at(-1),"environment");
});
test("對照 已開啟鏡頭在正常掛斷時會釋放",async()=>{
  const stream=cam();const p=phone("video","text","",async()=>stream);await p.click("開啟鏡頭");p.draw();
  p.hang();assert.equal(stream.track.stopped,true);
});
