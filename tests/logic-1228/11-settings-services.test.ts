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
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
import * as auto from "../../lib/auto-api";
import * as tasks from "../../lib/custom-app-host-api";
import * as length from "../../lib/length-limits";
import * as nv from "../../lib/number-draft";
import * as view from "../../lib/character-view";
import * as line from "../../lib/line-list";
const file=(s:string)=>"components/settings/"+s+".tsx";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as vm from "../../lib/voice-models";
import * as machine from "../../lib/agent-computer";
const name=(nodes:any[],s:string)=>nodes.find(n=>n.type==="button"&&[n.props.children].flat().some(c=>c?.trim?.()===s||c?.props?.children===s))?.props;
const field=(nodes:any[],s:string)=>nodes.find(n=>n.props.placeholder===s)?.props;
const change=(value:string)=>({target:{value}});
const dummy={id:"a",name:"甲",provider:"Minimax",baseUrl:"https://api.minimaxi.com/v1",model:"speech-2.8-turbo",defaultVoice:"male-qn-qingse",apiKey:"example",enableTTS:true};
function voice(list:any[]=[dummy]){
 newChar();store.saveVoiceConfigs(list);
 let plus:any;
 const speech=wait(),reply=wait(),models=wait(),urls:string[]=[],players:any[]=[],posts:any[]=[],warnings:any[]=[],requests:any[]=[];
 class Audio {onerror:any;onended:any;playing=false;constructor(){players.push(this)}async play(){this.playing=true}pause(){this.playing=false}}
 const m=mount(file("voice-settings"),"VoiceSettings",{
  "@/lib/settings-storage":store,"@/lib/settings-drafts":drafts,"@/lib/settings-delete-notice":{describeDeleteImpact:()=>""},
  "@/lib/voice-models":{...vm,fetchVoiceModels:()=>models.pending},"@/lib/tts-service":{synthesizeSpeech:(t:any,c:any)=>{requests.push(c);return speech.pending}},
  "../phone-settings-app":{SettingsContext:{val:{setSubpageRightAction:(_:any,v:any)=>plus=v}}}
 },{Audio,alert:(x:any)=>warnings.push(x),URL:{createObjectURL:()=>{urls.push("blob:test");return urls[0]},revokeObjectURL:()=>urls.pop()},
 fetch:async(url:string,args:any)=>{posts.push([url,args]);return url.endsWith("files/upload")?Response.json({file_id:123}):reply.pending}});
 const draw=()=>m.render({}),read=()=>store.loadVoiceConfigs();draw();draw();
 const open=(x="甲")=>{aria(draw(),"編輯 "+x).onClick();draw()};if(aria(draw(),"編輯 甲"))open();
 const run=(s:string)=>name(draw(),s).onClick();
 const close=()=>{aria(draw(),"取消").onClick();draw()};
 const save=()=>{aria(draw(),"儲存").onClick();draw()};
 const preview=()=>draw().find(n=>n.type==="button"&&typeof n.props["data-active"]==="boolean").props.onClick();
 const clone=(size=1)=>{
  run("上傳音訊複製音色");field(draw(),"例：voice_xxx").onChange(change("my_test_voice"));
  draw().find(n=>n.props.type==="file").props.onChange({target:{files:[new File([new Uint8Array(size)],"test.mp3")]}});
  return run("開始複製並寫入 Voice ID");
 };
 return {draw,read,run,open,close,save,preview,clone,posts,speech,reply,models,urls,players,warnings,requests,leave:()=>m.close(),add:()=>plus.props.onClick(),
  provider:()=>draw().find(n=>n.type==="select").props.onChange(change("OpenAI")),
  sync:()=>run("同步音色列表"),finish:()=>reply.finish(Response.json({voices:[{id:"new",name:"新音色"}]})),
  key:(v:string)=>field(draw(),"輸入金鑰…").onChange(change(v))};
}
test("SET122 取消編輯後晚到的同步不應改原資料",async()=>{
 const q=voice();q.key("another");const done=q.sync();q.close();q.finish();await done;assert.equal(q.read()[0].customVoices,undefined);
});
test("SET123 同步中切服務商，不應把舊音色寫到新方案",async()=>{
 const q=voice();const done=q.sync();q.provider();q.draw();q.finish();await done;q.save();assert.equal(q.read()[0].customVoices,undefined);
});
test("SET124 切服務商後試聽不能沿用上家的金鑰",()=>{
 const q=voice();q.provider();q.preview();assert.equal(q.requests[0].provider,"OpenAI");assert.notEqual(q.requests[0].apiKey,dummy.apiKey);
});
test("SET125 改金鑰後到的模型不能存入新帳戶",async()=>{
 const q=voice();q.run("更新模型清單");q.key("second");q.draw();q.models.finish(["speech-demo"]);await tick();q.save();assert.equal(q.read()[0].customModels,undefined);
});
test("SET126 關掉試聽頁面不應才開始播放",async()=>{
 const q=voice();const done=q.preview();q.close();q.leave();q.speech.finish({});await done;assert.equal(q.players.length,0);
});
test("SET127 離開仍在播放的試聽應停止",async()=>{
 const q=voice();const done=q.preview();q.speech.finish({});await done;q.leave();assert.equal(q.players[0].playing,false);
});
test("SET128 按暫停釋放舊試聽連結",async()=>{
 const q=voice();q.speech.finish({});await q.preview();await q.preview();assert.equal(q.players[0].playing,false);assert.deepEqual(q.urls,[]);
});
test("SET129 壞掉的音訊應顯示試聽失敗",async()=>{
 const q=voice();q.speech.finish({});await q.preview();q.players[0].onerror();assert.ok(q.warnings.length||q.draw().some(n=>n.props.variant==="danger"));
});
test("SET130 複製回應無法解析不能選成預設音色",async()=>{
 const q=voice();q.reply.finish(new Response("not JSON"));await q.clone();q.save();assert.equal(q.read()[0].defaultVoice,dummy.defaultVoice);
});
test("SET131 零位元組的樣本不能上傳",async()=>{
 const q=voice();q.reply.finish(Response.json({base_resp:{status_code:0}}));await q.clone(0);assert.equal(q.posts.length,0);
});
test("SET132 只進語音頁不應刪掉無法編輯的舊方案",()=>{
 const q=voice([dummy,{...dummy,id:"b",provider:"Legacy"}]);assert.equal(q.read().length,2);
});
test("SET133 編輯中的舊語音設定被移除後不應復活",()=>{
 const q=voice();store.saveVoiceConfigs([]);q.save();assert.equal(q.read().length,0);
});
test("SET134 非 JSON 的同步成功回應要有提示",async()=>{
 const q=voice();q.reply.finish(new Response("not JSON"));await q.sync();assert.ok(q.draw().some(n=>n.props.variant==="danger"));
});
test("對照 試聽取消、取消草稿、同步期間另改名稱仍保留",async()=>{
 const q=voice();const done=q.preview();await q.preview();q.speech.finish({});await done;assert.equal(q.players.length,0);
 q.key("changed");q.close();assert.equal(q.read()[0].apiKey,dummy.apiKey);q.open();const sync=q.sync();
 field(q.draw(),"例：我的語音助手").onChange(change("乙"));q.save();q.finish();await sync;assert.equal(q.read()[0].name,"乙");assert.equal(q.read()[0].customVoices?.[0].id,"new");
});
test("對照 語音上限含 20MB，超一位元組拒絕；新方案空金鑰先提醒",async()=>{
 const q=voice();q.reply.finish(Response.json({base_resp:{status_code:0}}));await q.clone(20*1024*1024);assert.equal(q.posts.length,2);
 await q.clone(20*1024*1024+1);assert.equal(q.posts.length,2);const x=voice();x.close();x.add();x.save();assert.equal(x.read().length,1);x.save();assert.equal(x.read().length,2);
});
function computer(){
 newChar();machine.saveAgentComputerConfig({endpoint:"https://test.invalid",token:"dummy",workshopEnabled:true});
 const pending=wait();const notices:string[]=[];
 const m=mount(file("agent-computer-settings"),"AgentComputerSettings",{
  "@/lib/agent-computer":{...machine,testAgentComputer:()=>pending.pending},
  "@/lib/internal-capability-storage":{getInternalCapability:()=>undefined}
 });
 const draw=()=>m.render({onNotice:(s:string)=>notices.push(s)});
 return {draw,notices,start:()=>name(draw(),"連線測試並儲存").onClick(),finish:async(ok=true)=>{pending.finish({ok,mode:"fs-only",error:"斷線"});await tick()},
  endpoint:(s:string)=>field(draw(),"https://ai-phone-agent-computer.xxx.workers.dev").onChange(change(s)),
  off:()=>draw().filter(n=>typeof n.props.checked==="boolean").at(-1)?.props.onChange(false)};
}
test("SET135 工坊關閉後按測試儲存不可重開",async()=>{
 const q=computer();q.off();assert.equal(machine.isWorkshopComputerEnabled(),false);q.start();await q.finish();assert.equal(machine.isWorkshopComputerEnabled(),false);
});
test("SET136 等候測試期間斷開，舊成功結果不能重新連線",async()=>{
 const q=computer();q.start();name(q.draw(),"斷開連線").onClick();q.draw().find(n=>n.props.confirmLabel==="斷開").props.onConfirm();assert.equal(machine.isAgentComputerConfigured(),false);
 await q.finish();assert.equal(machine.isAgentComputerConfigured(),false);
});
test("SET137 測試不能洗掉新填的地址",async()=>{
 const q=computer();q.start();q.endpoint("https://new.invalid");await q.finish();assert.equal(field(q.draw(),"https://ai-phone-agent-computer.xxx.workers.dev").value,"https://new.invalid");
});
test("SET138 地址清空仍有連線應可斷開",()=>{
 const q=computer();q.endpoint("");assert.ok(machine.isAgentComputerConfigured());assert.ok(name(q.draw(),"斷開連線"));
});
test("SET139 編輯地址後不應延用已連線標示",async()=>{
 const q=computer();q.start();await q.finish();q.endpoint("https://new.invalid");assert.ok(!q.draw().some(n=>String(n.props.children).includes("✓ 已連線")));
});
test("對照 連線失敗保留可改文字並報錯，空白拒絕",async()=>{
 const q=computer();q.endpoint("  ");q.start();assert.ok(q.notices[0].includes("先填"));q.endpoint("https://second.invalid");q.start();await q.finish(false);
 assert.ok(q.draw().some(n=>String(n.props.children).includes("斷線")));assert.equal(field(q.draw(),"https://ai-phone-agent-computer.xxx.workers.dev").value,"https://second.invalid");assert.equal(machine.loadAgentComputerConfig().endpoint,"https://test.invalid");
});
