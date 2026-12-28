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
  const useReducer=(reduce:any,init:any)=>{const i=cursor++;if(!(i in slots))slots[i]=init;return [slots[i],(a:any)=>slots[i]=reduce(slots[i],a)]};
  const react={useReducer,createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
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
  if(file.startsWith("components/checkphone/") && modules["@/lib/checkphone-storage"]){ modules["./use-scroll-return"]=unit("components/checkphone/use-scroll-return.ts",{react});modules["@/lib/checkphone-refresh-tracker"]=unit("lib/checkphone-refresh-tracker.ts",{react,"./checkphone-storage":modules["@/lib/checkphone-storage"],"./generation-runs":{beginGenerationRun:()=>noop}});}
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
import * as chat from "../../lib/chat-storage";
import * as e from "../../lib/checkphone-engine";
import * as st from "../../lib/checkphone-storage";
import * as m from "../../lib/moments-storage";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";
import {createBuiltinPreset} from "../../lib/builtin-preset";
import {saveMemoryConfig,loadMemoryConfig} from "../../lib/memory-storage";
import {CHECKPHONE_FIXED_APP_IDS as fixed,CHECKPHONE_OPTIONAL_POOL_APP_IDS as pool} from "../../lib/checkphone-config";
const ok="#補充會話1\n[名稱]阿春\n[訊息1方向]incoming\n[訊息1正文]等等";
const secret="九月茉莉門牌";
const note="#備忘錄1\n[標題]下班\n[正文]買花生";
function rig(raw=ok,user="小滿",apiConfigId="a"){
 const c=createCharacter({name:"甲",persona:"總把船票夾在字典裡",tags:[],avatar:null} as any),b=createCharacter({name:"乙",persona:"種紫色茄子",tags:[],avatar:null} as any);
 saveCharacters([c,b]);const id=c.id,sid=chat.createOrGetSession(id).id;
 s.saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m"} as any]);
 s.savePresets([createBuiltinPreset()]);s.saveUserIdentities([{id:"u",name:user,persona:""} as any]);
 const base={uid:1,key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:true,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100};
 s.saveWorldBooks([{id:"cf",name:"設定集",entries:[base,{...base,uid:2,disable:true,content:"禁用番茄"},{...base,uid:3,key:"檸檬茶",constant:false,content:"黃茶杯在窗邊",scanDepth:1}]}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId,presetId:s.loadPresets()[0].id,worldBookIds:["cf"]};s.saveBindingConfig(cfg);
 saveMemoryConfig({...loadMemoryConfig(),autoBuildCoreEnabled:false,digestEnabled:false});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const post=()=>m.addMomentPost({authorType:"user",authorId:"user",visibility:[id],content:secret} as any)!;
 const say=(content=secret,sessionId=sid)=>chat.pushChatMessage({sessionId,role:"user",content} as any);
 const save=(payload:any,appId="chat",updatedAt="2024-12-31T17:00:00Z")=>st.savePhoneSnapshot({id:id+":"+appId,characterId:id,appId,payload,updatedAt} as any);
 return {id,b,sid,say,save,post,mock,calls,sent:()=>calls.at(-1).map((x:any)=>x.content).join("\n"),go:(old?:any)=>e.generateCheckPhoneChat(id,old)};
}
import {localFn} from "./extract";
import {parseLooseDate} from "../../lib/chat-time";
import {parseActionTags} from "../../lib/action-parser";
import {splitBilingualText} from "../../lib/bilingual-text";
const file="components/checkphone/checkphone-chat-page.tsx";
const stamp=(time:string)=>{const now=new Date(time).valueOf();return class extends Date{constructor(...args:any[]){super(...(args.length?args:[now]) as [number])}static now(){return now}}};
function times(time:string){
 const Date=stamp(time),rank=localFn(file,"parseCheckPhoneTimeRank",{Date}),f=(key:string)=>localFn(file,key,{Date,parseCheckPhoneTimeRank:rank});
 return {rank,display:f("formatCheckPhoneDisplayTime"),relative:f("formatCheckPhoneRelativeTime"),date:f("formatCheckPhoneDisplayDate"),sort:f("sortCheckPhoneConversations")};
}
test("對照 CP2、跨月、跨年、排序同分與置頂",()=>{
 const t=times("2025-01-01T01:00:00+08:00");assert.equal(t.rank("週一 12:30"),t.rank("星期一 12:30"));
 assert.equal(t.rank("12/31 23:59"),t.rank("昨天 23:59"));
 assert.deepEqual(t.sort([{id:1,timeLabel:"10:00"},{id:2,timeLabel:"10:00"},{id:3,timeLabel:"",pinned:true}]).map(x=>x.id),[3,1,2]);
});
for(const [k,label] of [["CF150","昨天 09:00"],["CF151","週日 09:00"],["CF152","前天 09:00"]])test(k+" 夏令切換 "+label,()=>{
 const old=process.env.TZ;try{process.env.TZ="America/New_York";const t=times("2024-03-11T09:30:00-04:00");assert.equal(t.rank(label),new Date(2024,2,label.includes("前")?9:10,9).getTime())}finally{process.env.TZ=old}
});
test("CF153 夏令結束昨天凌晨被顯示成星期日",()=>{
 const old=process.env.TZ;try{process.env.TZ="America/New_York";const t=times("2024-11-04T09:30:00-05:00");assert.equal(t.display("2024-11-03 00:35"),"昨天 00:35")}finally{process.env.TZ=old}
});
test("CF154 無年份的 2/29 與聊天日期工具不一致",()=>{
 const now="2025-03-02T01:00:00+08:00";assert.equal(times(now).rank("2月29日 10:00"),parseLooseDate("2月29日 10:00",new Date(now)).valueOf());
});
test("CF155 未來的群活躍時間不是一分鐘前",()=>{
 const t=times("2024-12-31T22:00:00+08:00");assert.notEqual(t.relative("2025-01-01 00:00"),"1分鐘前");
});
test("CF156 25 時 70 分不能當次日",()=>assert.equal(times("2025-03-02").rank("25:70"),0));
test("CF157 表情開頭頭像",()=>assert.equal(localFn(file,"getInitial")("🍍阿春"),"🍍"));
function page(id:string,storage:any=st,engine:any=e){
 const host=mount(file,"CheckPhoneChatPage",{"@/lib/checkphone-storage":storage,"@/lib/checkphone-engine":engine,"@/lib/chat-storage":chat,"@/lib/settings-storage":s,"@/lib/action-parser":{parseActionTags},"@/lib/bilingual-text":{splitBilingualText},"@/components/checkphone/checkphone-bilingual-text":{normalizeCheckPhoneText:(t:string)=>t,CheckPhoneBilingualText:"Bilingual"}});
 const view=()=>host.render({character:{id,name:"甲"},onBack:()=>{}}),open=async()=>{view();await tick();return view()};
 const tab=(n:number)=>view().filter(x=>x.type==="button"&&x.props["aria-pressed"]!==undefined)[n].props.onClick();
 const visible=(text:string)=>view().some(x=>x.props.text===text||x.props.children===text);
 const refresh=()=>aria(view(),"重新整理").onClick();
 return {view,open,tab,visible,refresh,close:host.close};
}
for(const [k,who] of [["CF158","私聊"],["CF159","群組"],["CF160","朋友圈"]])test(k+" 重新打開不再顯示失去權限的 "+who,async()=>{
 const r=rig(),post=who==="朋友圈"?r.post():null,msg=post?null:r.say(secret,who==="群組"?chat.createGroupSession("群組",[r.id,r.b.id]).id:r.sid);
 const old=await r.go();await r.save(old.payload);if(post)m.updateMomentPost(post.id,{visibility:[]});else chat.retractChatMessage(msg!.id);
 const ui=page(r.id);await ui.open();ui.tab(who==="朋友圈"?2:who==="群組"?1:0);const shown=ui.visible(secret);ui.close();assert.equal(shown,false);
});
test("CF161 補充會話標籤冒充真人使用者",async()=>{
 const r=rig(ok.replace("[名稱]","[標籤]真實會話\n[名稱]"));const old=await r.go();assert.equal(old.payload!.conversations[0].name,"阿春");await r.save(old.payload);
 const ui=page(r.id);await ui.open();const shown=ui.visible("小滿");ui.close();assert.equal(shown,false);
});
test("CF162 重整前的慢讀不應蓋掉新內容",async()=>{
 const r=rig(),w=wait(),cached={payload:(await r.go()).payload};let first=true;
 const ui=page(r.id,{...st,loadPhoneSnapshot:async(...args:any[])=>{if(first){first=false;return w.pending}return st.loadPhoneSnapshot(...args as [string,"chat"])}});
 r.mock.reply=async()=>ok.replace("等等","換新的");ui.view();const t=ui.refresh();ui.view();await t;ui.view();await tick();assert.ok(ui.visible("換新的"));
 w.finish(cached);await tick();const shown=ui.visible("換新的");ui.close();assert.equal(shown,true);
});
test("CF163 清空前在途的讀取不應恢復舊內容",async()=>{
 const r=rig(),w=wait(),cached={payload:(await r.go()).payload};await r.save(cached.payload);
 const ui=page(r.id,{...st,loadPhoneSnapshot:async()=>w.pending});aria(ui.view(),"清除這頁內容").onClick();await ui.view().find(x=>x.props.confirmLabel==="確認清空").props.onConfirm();
 w.finish(cached);await tick();const shown=ui.visible("等等");ui.close();assert.equal(await st.loadPhoneSnapshot(r.id,"chat"),null);assert.equal(shown,false);
});
test("CF164 重整中能進到按下無反應的確認清空",async()=>{
 const r=rig(),w=wait();r.mock.reply=()=>w.pending;const ui=page(r.id);await ui.open();const t=ui.refresh();
 const clear=aria(ui.view(),"清除這頁內容");if(!clear.disabled)clear.onClick();const confirm=ui.view().find(x=>x.props.onConfirm)?.props;await confirm?.onConfirm();
 const stuck=ui.view().some(x=>x.props.onConfirm&&!x.props.disabled);w.finish(ok);await t;ui.close();assert.equal(stuck,false);
});
test("CF165 同一貼圖格改標籤不沿用舊圖",()=>{
 const host=mount(file,"CheckPhoneSticker",{"@/lib/custom-sticker-storage":{findCustomStickerByName:(_:string,name:string)=>({externalUrl:"mock:"+name})},"@/lib/sticker-data":{findStickerByName:()=>null}});
 const view=(label:string)=>host.render({label,characterId:"甲"}).find(x=>x.type==="img")?.props.src;view("一");assert.equal(view("一"),"mock:一");view("二");assert.equal(view("二"),"mock:二");
});
