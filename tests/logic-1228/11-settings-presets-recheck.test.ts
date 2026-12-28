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
import * as built from "../../lib/builtin-preset";
import * as tags from "../../lib/content-tag-utils";
import * as groups from "../../lib/custom-app-tag-profiles";
import * as params from "../../lib/generation-parameters";
import * as migrate from "../../lib/preset-factory-compat";
import * as ent from "../../lib/preset-entry-import";
const prompt=(identifier:string,content=identifier)=>({identifier,content,name:identifier,injection_depth:0,role:"system",enabled:true});
const parse=(obj:any)=>store.parsePresetFromJson(JSON.stringify(obj))!;
const man=file("preset-manager");
const displayed=localFn(man,"buildDisplayedPrompts",{});
const assembled=localFn("lib/llm-prompt-assembler.ts","buildProcessingOrder",{});
const name=(nodes:any[],s:string)=>nodes.find(n=>n.type==="button"&&[n.props.children].flat().some(c=>c?.trim?.()===s||c?.props?.children===s))?.props;
function manager(obj:any={prompts:[prompt("一","手寫內容"),prompt("二")]}) {
 let list:any[]=[parse({...obj,name:"測試"})],back:any;
 const win=Object.assign(new EventTarget(),{setTimeout:()=>{}});
 const readers:any[]=[];const downloads:any[]=[];
 class Reader{readAsText(){readers.push(this)}}
 const ctx={setOverrideBack:(fn:any)=>back=fn?.(),setSubpageTitle:()=>{},setSubpageRightAction:()=>{}};
 const m=mount(man,"PresetManager",{
  "@/lib/settings-storage":{...store,loadPresets:()=>list,savePresets:(x:any)=>list=x},
  "@/lib/builtin-preset":built,"@/lib/content-tag-utils":tags,"@/lib/generation-parameters":params,"@/lib/custom-app-tag-profiles":groups,
  "@/lib/custom-app-storage":{loadInstalledCustomApps:()=>[]},"../phone-settings-app":{SettingsContext:{val:ctx}},
  "@/lib/use-touch-sort":{useTouchSort:()=>({containerRef:{current:null}})},
  "@/components/ui/swipe-actions":{useSwipeActions:()=>({consumeClickSuppression:()=>false,close:()=>{}})},
  "@/lib/download-utils":{downloadFile:async(blob:Blob)=>downloads.push(JSON.parse(await blob.text()))}
 },{window:win,FileReader:Reader});
 const draw=()=>m.render({});draw();aria(draw(),"編輯 測試").onClick();draw();
 const first=()=>list[0],edit=()=>cls(draw(),"flex justify-between items-start gap-2 cursor-pointer").onClick();
 const start=(i=1)=>draw().filter(n=>n.props.type==="file")[i].props.onChange({target:{files:[{name:"t.json"}]}});
 const replace=()=>{draw().find(n=>n.props.actions).props.actions.props.children[1].props.onClick();start()};
 const fill=(field:string,value:string)=>win.dispatchEvent(new CustomEvent("mascot-fill-field",{detail:{field,value}}));
 return {draw,first,edit,start,replace,fill,downloads,back:()=>back(),readers,
  append:()=>{name(draw(),"新增條目").onClick();name(draw(),"從 JSON 檔案匯入").onClick();start()},
  finish:(v:any,i=0)=>readers[i].onload({target:{result:JSON.stringify(v)}}),
  refresh:(v:any)=>{list=v;win.dispatchEvent(new Event("settings-presets-updated"))},
  rename:(value:string)=>draw().find(n=>n.props.placeholder==="預設名稱…").props.onChange({target:{value}})};
}
test("SET66 同名不同內容無識別碼，組裝與編輯應看到相同內容",()=>{
 const p=parse({prompts:[{name:"相同",content:"UNIQUE_A"},{name:"相同",content:"UNIQUE_B"}]});
 newChar();
 const messages=assemblePromptPayload({character:loadCharacters()[0],history:[],userName:"小明",appTags:["chat","text"],preset:p,worldBooks:[],regexes:[],timeAware:false,skipAiSelfBlock:true} as any);
 const rendered=messages.flatMap(m=>m.content.match(/UNIQUE_[AB]/g)??[]);
 assert.deepEqual(rendered,assembled(p).map((q:any)=>q.content));
 assert.deepEqual(rendered,displayed(p).map((q:any)=>q.content));
});
test("SET67 改名經過日程兩個字，不該把原文永遠清空",()=>{
 const m=manager();m.edit();
 for(const value of ["日程","日程規則"])m.draw().find(n=>n.props.placeholder?.startsWith("提示詞名稱")).props.onChange({target:{value}});
 assert.equal(m.first().prompts[0].content,"手寫內容");
});
test("SET68 預設條目整包檔案誤用替換不應抹掉舊內容",()=>{
 const m=manager();m.replace();m.finish({name:"整包",prompts:[prompt("甲"),prompt("乙")]});assert.equal(m.first().prompts[0].content,"手寫內容");
});
test("SET69 替換應避免默默捨棄其餘條目",()=>{
 const m=manager();m.replace();m.finish([prompt("甲"),prompt("乙")]);assert.equal(m.first().prompts[0].content,"手寫內容");
});
test("SET70 多選批次匯出應依目前排序",async()=>{
 const m=manager({prompts:[prompt("一"),prompt("二")],prompt_order:[{identifier:"二"},{identifier:"一"}]});
 name(m.draw(),"多選").onClick();name(m.draw(),"全選可見").onClick();await name(m.draw(),"匯出").onClick();
 assert.deepEqual(m.downloads[0].map((q:any)=>q.identifier),["二","一"]);
});
test("SET71 勾選已停用的項目匯出不能變啟用",async()=>{
 const m=manager({prompts:[prompt("一")],prompt_order:[{identifier:"一",enabled:false}]});
 assert.equal(cls(m.draw(),"ui-mini-toggle-track").checked,false);
 name(m.draw(),"多選").onClick();name(m.draw(),"全選可見").onClick();await name(m.draw(),"匯出").onClick();
 assert.equal(m.downloads[0][0].enabled,false);
});
test("SET72 匯入條目期間改名不應還原舊名",()=>{
 const m=manager();m.append();m.rename("新名稱");m.finish(prompt("新條目"));assert.equal(m.first().name,"新名稱");
});
test("SET73 匯入時目標已刪除不應重新新增",()=>{
 const m=manager();m.append();m.refresh([]);m.draw();m.finish(prompt("新條目"));assert.equal(m.first(),undefined);
});
test("SET74 讀取條目檔錯誤需要提示",()=>{
 const m=manager();m.append();m.readers[0].onerror?.(Error("read"));assert.ok(m.draw().some(n=>n.props.title==="匯入失敗"));
});
test("SET75 匯入整份預設的讀取失敗需要提示",()=>{
 const m=manager();m.back();m.start(0);m.readers[0].onerror?.(Error("read"));assert.ok(m.draw().some(n=>n.props.title==="匯入失敗"));
});
test("SET76 刪掉正在看的預設應回清單",()=>{
 const m=manager();m.refresh([]);assert.ok(m.draw().some(n=>n.props.children==="沒有預設"));
});
test("SET77 回清單後晚到的填欄不應改動舊預設",()=>{
 const m=manager();m.back();m.draw();m.fill("preset_name","晚到");assert.equal(m.first().name,"測試");
});
test("SET78 只改提示內容不應重新指定系統條目",()=>{
 const m=manager({prompts:[prompt("一"),{...prompt("二"),system_prompt:true}]});m.fill("prompt_1_content","新文");assert.deepEqual(m.first().prompts.map((q:any)=>q.system_prompt),[false,true]);
});
test("SET79 條目順序沒寫開關不能把明確停用的改成啟用",()=>{
 const m=manager({prompts:[{...prompt("一"),enabled:false}],prompt_order:[{identifier:"一"}]});assert.equal(cls(m.draw(),"ui-mini-toggle-track").checked,false);
});
test("SET80 插入單條目時重複排序不可複製文字",()=>{
 const p=parse({prompts:[prompt("一")],prompt_order:[{identifier:"一"},{identifier:"一"}]});
 assert.equal(ent.insertPromptAfter(p,"一",prompt("二") as any).prompts.length,2);
});
test("SET81 包成單筆陣列的整份預設不該當成空條目",()=>{
 assert.equal(ent.parseSinglePromptEntry(JSON.stringify([{name:"整份",prompts:[prompt("一"),prompt("二")]}])).ok,false);
});
test("SET82 群聊條目自行接寫的句子應原樣保留",()=>{
 const v=migrate.PREV_GROUP_TENSION_RULE+"但他從不這樣。";assert.equal(migrate.adaptGroupChatFactoryText(v),v);
});
test("SET83 朋友圈編輯過的那行應原樣保留",()=>{
 const v="<moments_comment_instruction>\n"+migrate.LEGACY_MOMENTS_COMMENT_TONE_RULE+"，僅限老朋友";assert.equal(migrate.adaptMomentsCommentFactoryText(v),v);
});
test("SET84 只有日程缺長期記憶時，套用排列說明不應承諾搬兩條",()=>{
 const m=manager({prompts:[prompt("calendarSchedule"),prompt("shortTermMemory")]});
 assert.ok(!m.draw().some(n=>n.type==="p"&&String(n.props.children).includes("兩條移到")));
});
test("SET85 同 App 兩組自訂標籤，按 App 篩選應找到第二組",()=>{
 const [group]=groups.buildCustomAppTagGroups([{id:"a",name:"a",manifest:{primaryTags:["red","blue"]}} as any]);
 const p={...prompt("一"),tags:["blue"]};assert.equal(groups.findTagGroupForTags([group],p.tags),group);
 assert.equal(localFn(man,"matchesSelectedAppTags",{getPromptTags:tags.getPromptTags,findTagGroupForTags:groups.findTagGroupForTags,CONTENT_SCOPE_TAG_GROUPS:[group]})(p,new Set([group.tags[0]])),true);
});
test("對照 正常單筆、多筆拒絕、同 ID 追加保留順序、新舊群聊規則",()=>{
 assert.equal(ent.parseSinglePromptEntry(JSON.stringify(prompt("一"))).ok,true);assert.equal(ent.parseSinglePromptEntry(JSON.stringify([prompt("一"),prompt("二")])).ok,false);
 const m=manager();m.append();m.finish([prompt("一"),prompt("二")]);assert.deepEqual(m.first().prompt_order.map((q:any)=>q.identifier),["一","二","一_1","二_1"]);
 assert.equal(migrate.adaptGroupChatFactoryText(migrate.PREV_GROUP_TENSION_RULE),migrate.GROUP_TENSION_RULE);
});
import {loadCharacters} from "../../lib/character-storage";
import {assembleGroupPromptPayload,assemblePromptPayload} from "../../lib/llm-prompt-assembler";
function payload(kind:string,mode:string,off="",spectator=false){
 newChar();const character=loadCharacters()[0],preset=built.createBuiltinPreset();preset.story_summary_tag="digest";
 for(const p of [...preset.prompts,...preset.prompt_order!])if(p.identifier===off)p.enabled=false;
 const args:any={character,history:[],userName:"小明",appTags:[kind,mode,...(spectator?["spectator"]:[])],preset,worldBooks:[],regexes:[],timeAware:false,skipAiSelfBlock:true,
   members:[{character,worldBooks:[]}],groupName:"讀書",memberNames:character.name,offlineSummaryTag:"digest"};
 const messages=kind==="group_chat"?assembleGroupPromptPayload(args):assemblePromptPayload(args);
 return messages.map(m=>m.content).join("\n");
}
function paired(v:string,tag:string){
 assert.equal(v.split("<"+tag+">").length-1,v.split("</"+tag+">").length-1);
}
test("SET86 私聊停用可選動作不能連主格式的結尾一起拿掉",()=>paired(payload("chat","text","chat_optional_actions"),"chat_output_format"));
test("SET87 群聊只關掉可選動作應保留格式結尾",()=>paired(payload("group_chat","text","group_chat_optional_actions"),"group_chat_format"));
test("SET88 私聊停用主格式但留下可選動作，不該多出結尾",()=>paired(payload("chat","text","chat_output_format"),"chat_output_format"));
test("SET89 圍觀者不在場，群聊線下不應仍要求以他為鏡頭焦點",()=>{
 const v=payload("group_chat","offline","",true);assert.ok(v.includes("不得出現在場景中"));assert.ok(!v.includes("以 小明 為中心"));
});
test("SET90 同群是否算認識，角色與 NPC 的朋友圈規則應有一致解釋",()=>{
 const a=payload("moments","comment"),b=payload("moments","npc");assert.ok(!(a.includes("同一個群")&&b.includes("群聊裡也不代表互相認識")));
});
test("SET91 自訂劇情摘要名稱時範例應跟著變",()=>{
 const v=payload("story","text");assert.ok(v.includes("<story_output_format>"));assert.ok(v.includes("<digest>"));
});
test("SET92 自訂預設手動建立棲所標記應能補齊識別碼",()=>{
 const m=manager();m.edit();const dwelling=built.createBuiltinPreset().prompts.find(q=>q.identifier==="dwellingContext")!;
 m.draw().find(n=>n.props.placeholder?.startsWith("提示詞名稱")).props.onChange({target:{value:dwelling.name}});
 assert.equal(m.first().prompts[0].identifier,dwelling.identifier);
});
test("對照 出廠預設各項順序唯一、主格式成對、線下摘要自訂名稱",()=>{
 const p=built.createBuiltinPreset(),ids=p.prompts.map(q=>q.identifier);assert.equal(ids.length,new Set(ids).size);
 assert.deepEqual(p.prompt_order!.map(q=>q.identifier).sort(),ids.sort());
 for(const k of ["chat","group_chat"]){
  const t=payload(k,"text"),tag=k==="chat"?"chat_output_format":"group_chat_format";assert.ok(t.includes("<"+tag+">"));paired(t,tag);
  assert.ok(payload(k,"offline").includes("<digest>"));
 }
});
