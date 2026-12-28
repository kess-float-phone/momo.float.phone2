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
  const modules:Record<string,any>={"@/lib/story-voice-groups":voice,"@/lib/user-pronouns":pron,"@/lib/clip-text":clip,react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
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
    close(){for(const slot of slots) slot?.cleanup?.();slots.length=0;}
  };
}
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import * as story from "../../lib/story-storage";
import * as file from "../../lib/story-file";
import * as scripts from "../../lib/story-scripts";
import * as phone from "../../lib/story-phone-group";
import * as failures from "../../lib/story-failure";
import * as runs from "../../lib/generation-runs";
import * as cuts from "../../lib/llm-cut";
import {flattenCompletionResult} from "../../lib/chat-engine";
import {parseAIResponse} from "../../lib/rich-message-parser";
import {parseStoryResponse} from "../../lib/story-parser";
import {generateStoryCompletion} from "../../lib/story-engine";
import * as pron from "../../lib/user-pronouns";
import * as clip from "../../lib/clip-text";
import * as voice from "../../lib/story-voice-groups";
const path="components/story/story-app-base.tsx";
const dialog=(nodes:any[],label:string)=>nodes.find(n=>n.props["aria-label"]===label)?.props;
const button=(nodes:any[],label:string)=>nodes.find(n=>n.type==="button"&&n.props.children===label)?.props;
const byClass=(n:any[],c:string)=>n.find(x=>x.props.className===c)?.props;
const menu=(nodes:any[])=>nodes.find(n=>n.props.draftKey)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
const response={rawText:"回覆",renderedText:"回覆",storySummary:"已回覆",regexSignature:"r",parserVersion:10};
let seq=0;
async function setup(initial:string[]=[],group=false,opts:any={}) {
 const a="a"+(++seq),b="b"+seq;const chars=[{id:a,name:"夏"},{id:b,name:"冬"}];
 const owner=group?story.createStoryGroup([a,b],"小組"):undefined;
 const z=story.createOrGetStorySession(a,owner?{ownerType:"group",ownerId:owner.id,participantIds:[a,b]}:{});
 story.updateStorySession(z.id,{settings:{floatingPhoneEnabled:true},...opts});
 const rows=()=>story.loadStoryMessages(z.id);
 const add=(role:string,rawContent:string)=>story.pushStoryMessage({sessionId:z.id,role,rawContent,renderedContent:rawContent,regexSignature:"r",parserVersion:10} as any);
 for(const value of initial) add(value[0]==="!"?"system":value[0]==="?"?"user":"assistant",value.slice(1));
 const kv=new Map([["story-last-active-character-id",a],["story-last-active-target-v1",JSON.stringify({ownerType:group?"group":"single",ownerId:owner?.id??a})]]);
 const chats:any[]=group?[{id:"one",groupName:"一群",participantIds:[a,b],isGroup:true},{id:"two",groupName:"二群",participantIds:[a,b],isGroup:true}]
 :[{id:"one",contactId:a},{id:"two",contactId:b}];
 const platform=new EventTarget() as any;Object.assign(platform,{innerWidth:390,innerHeight:844,setTimeout,clearTimeout});
 const env={a,b,owner,z,rows,add,chats,sent:[] as any[],messages:[] as any[],read:[] as string[],counts:[] as string[],exports:[] as Blob[],stories:[] as any[],say:"好的。",
  hydrate:async()=>{},reply:async():Promise<any>=>response,blocked:"",lock:true};
 const chat={hydrateChatStorage:()=>env.hydrate(),loadChatSessions:()=>chats,createOrGetSession:(id:string)=>chats.find(x=>x.contactId===id),
  loadChatMessages:(id:string)=>env.messages.filter(m=>m.sessionId===id),isReadingDiscussMessage:()=>false,
  pushChatMessage:(m:any)=>{env.sent.push(m);env.messages.push({...m,id:seq++,createdAt:new Date().toISOString()});return m},
  markChatSessionRead:(id:string)=>env.read.push(id)};
 const mods:any={
  "@/lib/story-storage":{ ...story,isStoryHydrated:()=>true,hydrateStoryStorage:async()=>{},storyJustLaunched:()=>false},"@/lib/story-scripts":scripts,"@/lib/story-phone-group":phone,"@/lib/story-failure":failures,"@/lib/story-file":file,
  "@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/character-view":{visibleCharacters:()=>chars,visibleIdIn:(_:string,id:string)=>id,allHiddenIn:()=>false},
  "@/components/ui/use-character-view":{useVisibleCharacters:()=>chars},"@/lib/settings-storage":{resolveBinding:()=>({}),loadBindingConfig:()=>({}),loadPresets:()=>[],resolveUserIdentity:()=>({name:"小晴"})},
  "@/lib/chat-storage":chat,"@/lib/kv-db":{kvGet:(k:string)=>kv.get(k),kvSet:(k:string,v:string)=>kv.set(k,v),registerKvMigration:()=>{}},
  "@/lib/llm-cut":cuts,"@/lib/story-engine":{getStoryRenderSignature:()=>({regexSignature:"r",parserVersion:10,regexes:[]}),
   rebuildStorySessionRenderCache:(_:any,id:string)=>story.loadStoryMessages(id),generateStoryCompletion:(...args:any[])=>{env.stories.push(args);return env.reply()}},
  "@/lib/group-admin":{groupSpeakBlock:()=>env.blocked},"@/lib/rich-message-parser":{parseAIResponse},
  "@/lib/chat-engine":{generateChatCompletion:async()=>({parts:[{text:env.say}]}),flattenCompletionResult},
  "@/lib/group-chat-engine":{generateGroupChatCompletion:async()=>[{responseText:env.say,characterName:"冬",characterId:b}]},
  "@/lib/chat-line-notes":{withActorName:(text:string)=>text,withDeliveryNote:(_:any,text:string)=>text},
  "@/lib/short-term-assembler":{directMessageBody:(m:any)=>m.content??"",isPromptHiddenChatMessage:(m:any)=>m.hidden},
  "@/lib/generation-runs":{...runs,claimAcrossTabs:async()=>env.lock?()=>{}:null},
  "@/lib/generation-journal":{beginGenerationJournal:()=>({end(){}}),takeRecoveredInput:()=>null},
  "@/lib/memory-storage":{incrementEventCounter:(id:string)=>env.counts.push(id)},"@/lib/memory-summarizer":{maybeRunSummarization:async()=>{}},
  "@/lib/download-utils":{downloadFile:async(b:Blob)=>{env.exports.push(b)}}
 };
 const v=mount(path,"StoryApp",mods,{window:platform,document:platform,requestAnimationFrame:()=>0});
 const draw=()=>v.render({onClose:()=>{}});draw();await tick();draw();const composer=()=>menu(draw());
 const open=()=>dialog(draw(),"開啟懸浮小手機").onClick();
 const input=()=>draw().find(n=>n.type==="textarea"&&n.props.rows===1)?.props;
 const enter=(value:string)=>input().onChange({target:{value}});
 const send=()=>dialog(draw(),"傳送訊息").onClick();
 const close=()=>byClass(draw(),"story-mini-phone-overlay").onClick();
 const cfg=()=>{dialog(draw(),"更多").onClick();button(draw(),"劇情設定").onClick();return draw().find(x=>x.props.onCharacterChange)?.props};
 const ctx=(index:number)=>{draw().filter(x=>x.type==="article")[index].props.onContextMenu({preventDefault(){},clientX:20,clientY:40});return draw()};
 const sheet=()=>draw().find(x=>x.props.onShelve)?.props;
 const end=()=>v.close();
 return {env,v,draw,composer,open,input,enter,send,close,cfg,ctx,sheet,end,mods};
}
test("對照 0、1、10、11 則和檢視更多；一則失敗後留稿重送不重複",async()=>{
 for(const n of [0,1,10,11]){
  const h=await setup(Array.from({length:n},(_,i)=>"?"+i));
  assert.equal(h.draw().filter(x=>x.type==="article").length,Math.min(n,10));
  if(n>10){byClass(h.draw(),"story-load-more-btn").onClick();assert.equal(h.draw().filter(x=>x.type==="article").length,n)}
  h.end();
 }
 const h=await setup();h.env.reply=async()=>{throw Error("斷線")};h.composer().onSend(" 0\n🌞 ");await tick();
 assert.deepEqual(h.env.rows().map(m=>m.rawContent),["0\n🌞","斷線"]);h.env.reply=async()=>response;
 button(h.draw(),"再試一次").onClick();await tick();assert.deepEqual(h.env.rows().map(m=>m.rawContent),["0\n🌞","回覆"]);h.end();
});
test("RY64 單人換角色帶出未送的私聊草稿",async()=>{
 const h=await setup();h.open();h.enter("只想告訴夏的事");h.close();const props=h.cfg();props.onCharacterChange(h.env.b);props.onClose();
 story.updateStorySession(story.createOrGetStorySession(h.env.b).id,{settings:{floatingPhoneEnabled:true}});
 h.open();assert.equal(h.input().value,"");h.end();
});
test("RY65 群選單切換會直接送往另一群",async()=>{
 const h=await setup([],true);h.open();h.enter("只給第一群");h.draw().find(n=>n.type==="select").props.onChange({target:{value:"two"}});
 if(!dialog(h.draw(),"傳送訊息").disabled)h.send();await tick();
 assert.equal(h.env.sent.some(x=>x.sessionId==="two"&&x.content==="只給第一群"),false);
});
test("RY66 懸浮輸入法 Enter 選字",async()=>{
 const h=await setup();h.open();h.enter("打字中");h.input().onKeyDown({key:"Enter",isComposing:true,keyCode:229,nativeEvent:{isComposing:true},preventDefault(){}});
 await tick();assert.equal(h.env.sent.length,0);
});
test("RY67 懸浮聊天還沒讀好就斷線",async()=>{
 const h=await setup();h.env.hydrate=async()=>{throw Error("讀取失敗")};h.open();h.enter("還沒送出的字");h.send();await tick();
 assert.equal(h.input().value,"還沒送出的字");
});
test("RY68 懸浮重複觸發",async()=>{
 const h=await setup();h.open();h.enter("只發一則");const fn=dialog(h.draw(),"傳送訊息").onClick;fn();fn();await tick();
 assert.equal(h.env.sent.filter(x=>x.role==="user").length,1);
});
test("RY69 小手機把內心當私聊",async()=>{
 const h=await setup();h.env.say="[內心]千萬別讓她知道[/內心]";h.open();h.enter("在嗎");h.send();await tick();
 assert.equal(h.env.sent.some(x=>x.role==="assistant"&&x.content.includes("千萬別讓她知道")),false);
});
test("RY70 小手機把內心當群聊",async()=>{
 const h=await setup([],true);h.env.say="[內心]不想公開的話[/內心]";h.open();h.enter("在嗎");h.send();await tick();
 assert.equal(h.env.sent.some(x=>x.role==="assistant"&&x.content.includes("不想公開")),false);
});
test("RY71 小手機關閉後仍把回覆標已讀",async()=>{
 const h=await setup(),g=wait();h.env.hydrate=()=>g.pending;h.open();h.enter("等一下");h.send();h.close();h.draw();
 g.finish();await tick();assert.equal(h.env.read.length,0);
});
test("RY72 聊天開關關閉仍寫入逐字稿給下輪",async()=>{
 const h=await setup();h.open();h.enter("私聊內容黃花");h.send();await tick();h.close();h.composer().onSend("翻書");await tick();
 const [id,messages,options]=h.env.stories[0];assert.ok(!options.settings.floatingPhoneInContext);
 const actor=newChar();setModel(()=>"<content>劇情</content><summary>摘要</summary>");
 const result=await generateStoryCompletion(actor.id,messages,{...options,storyMemory:{independent:true}});
 assert.equal(JSON.stringify(result.promptMessages).includes("私聊內容黃花"),false);
});
test("RY73 點續寫刪掉最新懸浮聊天",async()=>{
 const h=await setup([".上一段"]);h.open();h.enter("剛寫的話");h.send();await tick();h.close();
 assert.ok(h.env.rows().some(m=>m.rawContent.includes("剛寫的話")));
 h.composer().onContinue();await tick();assert.ok(h.env.rows().some(m=>m.rawContent.includes("剛寫的話")));
});
test("RY74 續寫沒有把剛剛的線上聊天帶入",async()=>{
 const h=await setup([".上一段","!【線上聊天 · 16:00】\n我：新約定"]);h.composer().onContinue();await tick();
 assert.ok(h.env.stories[0][1].some((m:any)=>m.rawContent.includes("新約定")));
});
test("RY75 主送失敗後再試成功沒有記憶次數",async()=>{
 const h=await setup();h.env.reply=async()=>{throw Error("失敗")};h.composer().onSend("早");await tick();
 assert.equal(h.env.counts.length,0);h.env.reply=async()=>response;button(h.draw(),"再試一次").onClick();await tick();
 assert.equal(h.env.counts.length,2);
});
test("RY76 生成中刪除使用者起因",async()=>{
 const h=await setup(),g=wait();h.env.reply=()=>g.pending;h.composer().onSend("收回");await tick();
 button(h.ctx(0),"刪除").onClick();h.draw().find(n=>n.props.confirmLabel==="刪除").props.onConfirm();
 g.finish(response);await tick();assert.equal(h.env.rows().length,0);
});
test("RY77 等待中刪掉該分線",async()=>{
 const h=await setup(),g=wait(),props=h.cfg();props.onBranchCreate({name:"海上",inheritRecentMemory:true,independentStory:false});props.onClose();
 const id=h.composer().draftKey;h.env.reply=()=>g.pending;h.composer().onSend("海鷗");await tick();
 h.cfg().onBranchDelete([id]);g.finish(response);await tick();assert.equal(story.loadStoryMessages(id).length,0);
});
test("RY78 改顏色蓋掉 CSS 草稿",async()=>{
 const h=await setup();dialog(h.draw(),"頁面樣式").onClick();byClass(h.draw(),"story-css-box").onChange({target:{value:".story {color:red}"}});
 dialog(h.draw(),"切換到手帳主題").onClick();assert.equal(byClass(h.draw(),"story-css-box").value,".story {color:red}");
});
test("RY79 清空再儲存時無提示就退出編輯",async()=>{
 const h=await setup(["?原句"]);button(h.ctx(0),"編輯").onClick();
 h.draw().find(n=>n.type==="textarea").props.onInput({currentTarget:{value:"　\n"}});
 button(h.draw(),"儲存").onClick();assert.ok(byClass(h.draw(),"story-inline-edit")||h.draw().some(n=>n.props.role==="alert"));
});
test("RY80 刪第一本後再開同一劇本名稱重複",async()=>{
 const h=await setup();const script={bookId:"mystery",answers:{},pace:"normal"};h.sheet().onStart(script);const a=h.composer().draftKey;await tick();h.sheet().onStart(script);h.draw();await tick();
 story.deleteStorySessions([a]);h.sheet().onStart(script);await tick();const list=story.loadStorySessionsForOwner("single",h.env.a).filter(x=>x.script);
 assert.equal(new Set(list.map(x=>x.branchName)).size,list.length);
});
test("RY81 匯出塞入折疊思考",async()=>{
 const h=await setup();const raw="<think>秘密的構思</think><content>正文</content>";const {renderedText}=parseStoryResponse(raw,[],{foldTags:"think"});
 story.pushStoryMessage({sessionId:h.env.z.id,role:"assistant",rawContent:raw,renderedContent:renderedText});
 h.cfg().onExportAll();assert.ok(!(await h.env.exports[0].text()).includes("秘密的構思"));
});
test("RY82 撤回後小手機逐字稿還留著",async()=>{
 const h=await setup();h.open();h.enter("紫苑密語");h.send();await tick();h.close();
 h.env.messages[0].isRetracted=true;h.open();assert.equal(h.draw().some(n=>n.type==="p"&&n.props.children==="紫苑密語"),false);
 assert.ok(!h.env.rows().some(m=>m.rawContent.includes("紫苑密語")));
});
test("對照 按兩下、換角色後舊回覆回原頁、已讀取不到的禁言情況保留稿",async()=>{
 const h=await setup(),g=wait();h.env.reply=()=>g.pending;const submit=h.composer().onSend;submit("夏");submit("夏");await tick();
 assert.equal(h.env.stories.length,1);const cfg=h.cfg();cfg.onCharacterChange(h.env.b);cfg.onClose();g.finish(response);await tick();
 assert.equal(h.env.rows().at(-1)?.rawContent,"回覆");assert.equal(h.draw().filter(n=>n.type==="article").length,0);
 assert.equal(h.env.counts.length,2);h.end();
 const k=await setup([],true);k.env.blocked="已禁言";k.open();k.enter("群聊");k.send();await tick();assert.equal(k.input().value,"群聊");k.end();
});
test("RY83 快捷選項置中拆壞單個表情",()=>{
 let draft="";const lastSelectionRef:any={current:null};
 const insert=(s:string)=>localFn(path,"insertQuickOption",{storyMiddleOf:localFn(path,"storyMiddleOf"),draft,lastSelectionRef,quickInputCursor:"middle",setDraft:(v:string)=>draft=v,requestAnimationFrame:()=>{}})(s);
 insert("🙂");insert("也");assert.equal(draft,"🙂也");
});
test("RY84 離開後重開同頁仍在生成卻可送出，按下會清空沒送出去的稿",async()=>{
 const h=await setup(),g=wait();h.env.reply=()=>g.pending;h.composer().onSend("上句");await tick();
 assert.ok(h.composer().isGenerating);h.end();h.draw();await tick();const props=h.composer();
 let draft="第二句";if(!props.isGenerating)localFn(path,"submit",{...props,draft,setDraft:(s:string)=>draft=s,requestAnimationFrame:()=>{}})();
 g.finish(response);await tick();assert.ok(draft==="第二句"||h.env.rows().some(m=>m.rawContent==="第二句"));
});
test("RY85 自動開場斷線照提示按續寫",async()=>{
 const h=await setup();h.env.reply=async()=>{throw "連線斷了"};const line="在操場的欄杆邊等我";
 story.updateStorySession(h.env.z.id,{autoStartPrompt:line});h.draw();await tick();assert.ok(h.env.stories[0][1].some((m:any)=>m.rawContent===line));
 assert.match(h.env.rows()[0].rawContent,/續寫/);h.env.reply=async()=>response;h.composer().onContinue();await tick();
 assert.ok(h.env.stories[1][1].some((m:any)=>m.rawContent===line));
});
test("RY86 另一分頁占用生成，仍加了一段",async()=>{
 const h=await setup();h.env.lock=false;h.composer().onSend("等一下");await tick();assert.equal(h.env.stories.length,0);
 assert.equal(h.env.rows().length,0);
});
import * as world from "../../lib/story-world";
const scriptPages="components/story/story-script-pages.tsx";
function worldPage(line:string) {
 const msg={role:"assistant",id:"m",rawContent:"正文",worldOps:world.parseStoryWorldOps(line,[],()=>"w")};
 const props:any={messages:[msg],session:{worldOn:true},hideSpoilers:true,onWorld:(x:any)=>Object.assign(props.session,x)};
 const app=mount(scriptPages,"WorldPage",{"@/lib/story-world":world});const draw=()=>app.render(props);
 return {draw,props};
}
test("RY87 鎖住時悄悄還原地點",()=>{
 const {draw,props}=worldPage("場景｜地點｜機場");byClass(draw(),"story-sheet-line").onClick();
 draw().find(n=>n.props.label==="現在在哪裡、什麼時候")!.props.onChange("車站");
 button(draw(),"鎖住").onClick();assert.equal(props.session.worldEdits[0].text,"車站");
});
test("RY88 劇透關閉仍在待核對看到秘密",()=>{
 const {draw}=worldPage("【秘密】｜我準備離開｜只有夏知道");assert.ok(!JSON.stringify(draw()).includes("我準備離開"));
});
test("RY89 自己對自己與模型輸入校驗不同",()=>{
 const {draw}=worldPage("關係｜夏｜夏｜防備");
 byClass(draw(),"story-sheet-line").onClick();assert.ok(button(draw(),"記下來").disabled);
});
test("RY90 兩筆數字貼在劇本欄",()=>{
 let result="";mount(scriptPages,"GrowField",{}).render({value:"",onChange:(s:string)=>result=s})
 .find(n=>n.type==="textarea")!.props.onChange({target:{value:"1\n2"}});assert.equal(result,scripts.cleanScriptAnswer("1\n2"));
});
const pager="components/story/story-pagination-manager.tsx";
function catalog(read:Function=async()=>"圖"){
 const a={id:"ax",name:"夏"},b={id:"bx",name:"冬"};
 const main={id:"one",storyAvatar:"現在"};const props:any={characters:[a,b],pickable:[a,b],activeCharacterId:a.id,sessions:[main],groups:[],view:"all",onSessionUpdate:(_:any,v:any)=>Object.assign(main,v)};
 const session=mount(pager,"StoryPaginationManager",{"@/lib/user-avatar-image":{fileToUserAvatarDataUrl:read}});
 return {draw:()=>session.render(props),main,props};
}
const upload=(n:any[],file:any)=>n.find(x=>x.props.type==="file").props.onChange({target:{files:[file]}});
test("RY91 重設後舊頭像又出現",async()=>{
 const g=wait(),{draw,main}=catalog(()=>g.pending);upload(draw(),{});button(draw(),"恢復預設").onClick();assert.equal(main.storyAvatar,undefined);
 g.finish("舊圖");await tick();assert.equal(main.storyAvatar,undefined);
});
test("RY92 取消可選的人仍能加入多人組",()=>{
 const {draw,props}=catalog();byClass(draw(),"story-group-heading").onClick();let ids:string[]=[];props.onGroupCreate=(v:string[])=>ids=v;
 for(const box of draw().filter(x=>x.props.type==="checkbox")) box.props.onChange({target:{checked:true}});
 props.pickable=props.characters.slice(0,1);const go=button(draw(),"建立多人組");if(!go.disabled)go.onClick();assert.ok(!ids.includes("bx"));
});
test("RY93 目錄選字時按 Enter",()=>{
 const {props,draw,main}=catalog();props.view="catalog";const add=()=>draw().find(n=>n.props.placeholder==="新增標籤")!.props;
 add().onChange({target:{value:"zh"}});add().onKeyDown({key:"Enter",nativeEvent:{isComposing:true},preventDefault(){}});
 assert.equal((main as any).catalogTags?.length??0,0);
});
test("RY94 讀庫失敗後新建主線，再讀成功舊主線被擠掉",async()=>{
 const h=await setup();h.end();
 let offline=true;
 let sessions:any[]=[{id:"old-main",characterId:h.env.a,updatedAt:"2025-02-28T16:00:00Z"}];
 const stored=[{id:"yesterday",sessionId:"old-main",rawContent:"老家",createdAt:"2025-02-28T16:00:00Z"}];
 class FakeDexie {version(){return {stores:()=>{Object.assign(this,{sessions:{toArray:async()=>sessions.slice()},messages:{toArray:async()=>stored.slice()}})}}}}
 class Table {async put(row:any){sessions.push(row)} async replaceAll(rows:any[]){sessions=rows.slice()}}
 const db=unit("lib/story-storage.ts",{"dexie":{default:FakeDexie},"./durable-table":{DurableTable:Table,readWithReopen:(_:any,fn:Function)=>{if(offline)throw Error("第一次讀失敗");return fn()}},
 "./kv-db":{...h.mods["@/lib/kv-db"],hydrateKvDb:async()=>{}}},{window:{}});
 Object.assign(h.mods["@/lib/story-storage"],db);h.draw();await tick();h.draw();assert.ok(!db.isStoryHydrated());
 offline=false;await db.hydrateStoryStorage();assert.ok(db.isStoryHydrated());
 assert.ok(db.loadStorySessions().some((x:any)=>x.id==="old-main"));
});
const page="components/story/story-settings-page.tsx";
function prefs() {
 const files:any[]=[],alerts:string[]=[];
 class Reader {constructor(){files.push(this)} readAsDataURL(){}}
 const v=mount(page,"StorySettingsPage",{"@/lib/story-storage":story},{FileReader:Reader,window:{alert:(s:string)=>alerts.push(s)}});
 const props:any={settings:{},uiPrefs:{},activeSessionId:"a",schemeRepo:story.loadStorySchemeRepository(),onUiPrefsChange:(p:any)=>props.uiPrefs={...props.uiPrefs,...p},onSettingsChange:(s:any)=>props.settings=s};
 const draw=()=>v.render({...props});
 const font=(name:string,size=42)=>upload(draw(),{name,size,type:"font/ttf"});
 const load=(i:number)=>{files[i].result="data:font/ttf;base64,"+i;files[i].onload()};
 return {font,files,load,alerts,draw,props};
}
test("對照 字型 8MB 與多一位元組、字數上下限及閏日午夜",()=>{
 const h=prefs();h.font("a.ttf",8388608);h.font("b.ttf",8388609);assert.equal(h.files.length,1);assert.equal(h.alerts.length,1);
 h.load(0);assert.equal(h.props.uiPrefs.customFontName,"a.ttf");
 const date=localFn(path,"formatStoryTime");
 assert.equal(date("2024-02-29T15:59:00Z"),"2月29日 23:59");assert.equal(date("2024-02-29T16:00:00Z"),"3月1日 00:00");
 assert.equal(date("2026-12-31T16:00:00Z"),"1月1日 00:00");
 const field=mount("components/ui/char-limit-input.tsx","CharLimitInput",{});let value=500;
 const render=()=>field.render({value,onCommit:(n:number)=>value=n}).find(n=>n.type==="input")!.props;
 for(const [text,want] of [["",500],["0",0],["-2",-2],["50.8",50],["10000",10000],["10001",10001]]) {
  render().onFocus();render().onChange({target:{value:text}});render().onBlur();assert.equal(value,want);render();
 }
});
test("RY95 換字型蓋掉後面開的語音",()=>{
 const h=prefs();h.font("a.ttf");h.draw().find(n=>n.props.title==="開啟語音")!.props.onChange(true);assert.equal(h.props.uiPrefs.voiceEnabled,true);
 h.load(0);assert.equal(h.props.uiPrefs.voiceEnabled,true);
});
test("RY96 舊字型讀得慢蓋新字型",()=>{
 const h=prefs();h.font("a.ttf");h.font("b.ttf");h.load(1);h.load(0);assert.equal(h.props.uiPrefs.customFontName,"b.ttf");
});
test("RY97 字型讀取失敗無提示",()=>{
 const h=prefs();h.font("a.ttf");h.files[0].onerror?.();assert.ok(h.alerts.length||h.draw().some(x=>x.props.role==="alert"));
});
test("RY98 預設原本關閉的條目在劇情打勾不生效",()=>{
 const h=prefs();const item={identifier:"extra",content:"試試看",name:"額外",enabled:false};h.props.boundPreset={prompts:[item]};
 const checkbox=()=>h.draw().find(x=>x.props.type==="checkbox")!.props;
 checkbox().onChange({target:{checked:true}});assert.ok(checkbox().checked);
 const resolve=localFn("lib/story-engine.ts","selectStoryPresetPrompts");assert.ok(resolve(h.props.boundPreset,h.props.settings.enabledPresetPromptIds).prompts[0].enabled);
});
function schemes(){
 const alerts:string[]=[];let saved:any[]=[];
 const v=mount(page,"SchemeEditor",{}, {alert:(msg:string)=>alerts.push(msg)});
 const props={schemes:[{id:"s",name:"範本",prompt:"早"}],activeId:"s",tag:"story_status",label:"狀態列方案",onChange:(s:any)=>saved=s};
 const draw=()=>v.render({...props});byClass(draw(),"story-tail-editor-entry").onClick();
 return {draw,send:(d:any)=>upload(draw(),{text:async()=>JSON.stringify(await d)}),save:()=>{button(draw(),"儲存並啟用").onClick();return saved},alerts};
}
test("對照 狀態列方案拒絕錯種類及空內容，單次重名加序號",async()=>{
 const h=schemes();h.send({kind:"theater",name:"x"});await tick();h.send([{name:"　",prompt:" "}]);await tick();assert.equal(h.alerts.length,2);
 h.send([{name:"範本"},{name:"範本"}]);await tick();assert.deepEqual(h.save().map(x=>x.name),["範本","範本 2","範本 3"]);
});
test("RY99 方案名稱截半個表情",async()=>{
 const h=schemes();h.send({name:"天".repeat(39)+"🌞"});await tick();assert.ok(h.save().at(-1).name.isWellFormed());
});
test("RY100 重疊匯入撞名",async()=>{
 const h=schemes(),g=wait();h.send(g.pending);h.send({name:"星"});await tick();g.finish({name:"星"});await tick();const names=h.save().map(x=>x.name);
 assert.equal(new Set(names).size,names.length);
});
test("RY101 陣列中的小劇場可匯進狀態列",async()=>{
 const h=schemes();h.send([{kind:"theater",name:"不同型別",prompt:"輸出小劇場"}]);await tick();assert.equal(h.save().length,1);
});
import {marked} from "marked";
import * as mark from "../../lib/story-styled-mark";
import * as tail from "../../lib/story-tail";
const htmlPage="components/ui/story-html-renderer.tsx";
const htmlMods={marked:{marked},"@/lib/story-styled-mark":mark,"@/lib/story-tail":tail};
function html(content:string,voice=true) {
 const view=mount(htmlPage,"MarkdownSegment",htmlMods);
 return view.render({content,scopeClass:"my",voiceIdPrefix:voice?"chapter":undefined})[0].props.dangerouslySetInnerHTML.__html as string;
}
test("對照 語音區分對白、環境聲、夾頁與舊格式",()=>{
 const out=html("「你好」 “雨” <story_slip>明\n「簡訊」</story_slip>⌈夏：早⌋");
 assert.equal(out.match(/data-story-voice-play=/g)?.length,2);assert.match(out,/story-slip/);assert.ok(out.includes("簡訊"));
});
test("RY102 自訂標籤裡的對白顯示代碼",()=>assert.match(html("<story_card>「晚安」</story_card>"),/晚安/));
test("RY103 強調對白留下代碼",()=>assert.match(html("~「不要走」~"),/不要走/));
test("RY104 場景裡的對白留下代碼",()=>assert.match(html("【「春」咖啡店】"),/春/));
test("RY105 對白中的雙錢號",()=>assert.ok(html("「那是$$100」").includes("$$100")));
test("RY106 開語音就把格式朗讀",()=>{
 const out=html("「**重要**」");assert.equal(voice.storySpeechText(decodeURIComponent(out.match(/data-story-voice-text="([^"]*)"/)![1])),"重要");
});
test("RY107 更新內容仍顯示上次翻譯",async()=>{
 const view=mount(htmlPage,"StoryFoldBlock",{...htmlMods,"@/lib/reasoning-translate":{translateReasoningText:async()=>({content:"舊翻譯"})}});
 const draw=(content:string)=>view.render({content,label:"think",scopeClass:"a"});
 await dialog(draw("previous"),"翻譯").onClick({preventDefault(){},stopPropagation(){}});assert.ok(draw("previous").some(n=>n.props.content==="舊翻譯"));
 assert.ok(!draw("new").some(n=>n.props.content==="舊翻譯"));
});
test("RY108 連續六次增高再切新內容時仍被裁切",()=>{
 const win=Object.assign(new EventTarget(),{innerHeight:800});const view=mount(htmlPage,"HtmlPageSegment",htmlMods,{window:win});
 const frame=(html:string)=>view.render({html,htmlPageMode:"auto"})[0].props;
 const element=frame("舊");element.ref.current={contentWindow:null,closest:()=>({clientHeight:600})};
 const size=(h:number)=>win.dispatchEvent(new MessageEvent("message",{data:{type:"_rhr",h}}));
 for(const h of [200,300,400,500,600,700])size(h);
 frame("新");size(1300);assert.equal(frame("新").style.height,1300);
});
test("RY109 截壞的字不應讓對白整段拋錯",()=>assert.doesNotThrow(()=>html("「\ud83d」")));

test("RX11 新字型讀取時恢復預設",()=>{
 const h=prefs();h.font("a.ttf");h.load(0);h.font("b.ttf");button(h.draw(),"恢復預設字型").onClick();h.load(1);
 assert.equal(h.props.uiPrefs.customFontName,undefined);
});
test("RX12 新網址被舊字型蓋掉",()=>{
 const h=prefs();h.font("a.ttf");const url="https://example.test/b.woff2";
 h.draw().find(n=>n.props.placeholder?.startsWith("https://")).props.onChange({target:{value:url}});
 button(h.draw(),"套用字型網址").onClick();h.load(0);assert.equal(h.props.uiPrefs.customFontUrl,url);
});
test("RX13 跨行不併讀",()=>assert.equal(new Set([...html("「你好」\n「晚安」").matchAll(/data-story-voice-group="([^"]+)"/g)].map(x=>x[1])).size,2));
test("RX14 兩人不同的對白不併讀",()=>assert.equal(new Set([...html("她說：「你好。」他說：「早。」").matchAll(/data-story-voice-group="([^"]+)"/g)].map(x=>x[1])).size,2));
test("RX15 懸浮群聊等回覆時切到另一群",async()=>{
 const h=await setup([],true),g=wait();h.env.hydrate=()=>g.pending;h.open();
 const select=(id:string)=>h.draw().find(n=>n.type==="select").props.onChange({target:{value:id}});
 select("one");h.enter("第一群的事");h.send();select("two");h.draw();
 g.finish();await tick();if(!h.env.sent.some(x=>x.role==="assistant"&&x.sessionId==="one"))throw Error("第一群沒有收到");
 assert.ok(!h.env.read.includes("one"));h.end();
});
test("RX16 刪分線後懸浮聊天逐字稿不應重建",async()=>{
 const h=await setup(),g=wait(),props=h.cfg();props.onBranchCreate({name:"海上",inheritRecentMemory:true,independentStory:false});props.onClose();
 const id=h.composer().draftKey;story.updateStorySession(id,{settings:{floatingPhoneEnabled:true}});
 h.env.hydrate=()=>g.pending;h.open();h.enter("晚到的信");h.send();h.close();h.cfg().onBranchDelete([id]);h.draw();
 if(story.loadStorySessions().some(x=>x.id===id))throw Error("未刪分線");g.finish();await tick();
 assert.equal(story.loadStoryMessages(id).length,0);h.end();
});
