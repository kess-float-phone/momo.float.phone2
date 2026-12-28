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
import * as tags from "../../lib/content-tag-utils";
import * as groups from "../../lib/custom-app-tag-profiles";
import * as asm from "../../lib/llm-prompt-assembler";
import {loadCharacters} from "../../lib/character-storage";
const name=(nodes:any[],s:string)=>nodes.find(n=>n.type==="button"&&[n.props.children].flat().some(c=>c?.trim?.()===s||c?.props?.children===s))?.props;
const field=(nodes:any[],s:string)=>nodes.find(n=>n.props.placeholder===s)?.props;
const check=(nodes:any[],s:string)=>nodes.find(n=>n.type==="label"&&Array.isArray(n.props.children)&&n.props.children.some(c=>c?.trim?.()===s)).props.children[0].props;
const rule=(patch:any={})=>({id:"r1",scriptName:"更名",findRegex:"薄荷",replaceString:"紅茶",placement:[2],disabled:false,...patch});
const group=(rs=[rule()],name="甲")=>({...store.createRegexGroup(name),rules:rs});
const rm=file("regex-manager");
function regex(rs=[rule()]){
 let list:any[]=[group(rs),group([rule()],"乙")],back:any,reads:any[]=[],saved=0;
 const win=Object.assign(new EventTarget(),{setTimeout:()=>{}});
 class Reader{readAsText(){reads.push(this)}}
 const ctx={setOverrideBack:(fn:any)=>back=fn?.(),setSubpageTitle:()=>{},setSubpageRightAction:()=>{}};
 const m=mount(rm,"RegexManager",{
  "@/lib/settings-storage":{...store,loadRegexes:()=>list,saveRegexes:(x:any)=>{list=x;saved++;win.dispatchEvent(new Event("settings-regexes-updated"))}},
  "@/lib/llm-prompt-assembler":asm,"@/lib/content-tag-utils":tags,"@/lib/custom-app-tag-profiles":groups,
  "@/lib/custom-app-storage":{loadInstalledCustomApps:()=>[]},"../phone-settings-app":{SettingsContext:{val:ctx}},
  "@/components/ui/swipe-actions":{useSwipeActions:()=>({consumeClickSuppression:()=>false,close:()=>{}})}
 },{window:win,FileReader:Reader});
 const draw=()=>m.render({}),open=(s:string)=>{aria(draw(),"編輯 "+s).onClick();draw()};
 draw();open("甲");
 const start=(i=1)=>draw().filter(n=>n.props.type==="file")[i].props.onChange({target:{files:[{name:"t.json"}]}});
 const action=(i:number)=>draw().find(n=>n.props.actions).props.actions.props.children[i].props.onClick();
 return {draw,open,reads,start,action,back:()=>back(),list:()=>list,saved:()=>saved,
  edit:()=>cls(draw(),"flex gap-3 flex-1 bg-none border-none text-left cursor-pointer p-0").onClick(),
  append:()=>{name(draw(),"新增條目").onClick();name(draw(),"從 JSON 檔案匯入").onClick();start()},
  finish:(v:any,i=0)=>reads[i].onload({target:{result:JSON.stringify(v)}}),
  refresh:(v:any)=>{list=v;win.dispatchEvent(new Event("settings-regexes-updated"))},
  preview:()=>{name(draw(),"整組測試").onClick();field(draw(),"在這裡貼上 AI 原始回覆文字…").onChange({target:{value:"薄荷"}});return cls(draw(),"ui-code-block").children}};
}
function history(rs:any[]){
 newChar();return asm.assemblePromptPayload({history:[{role:"user",content:"薄荷",createdAt:1,id:"u"}],appTags:["chat","text"],character:loadCharacters()[0],
  preset:{prompts:[{identifier:"shortTermMemory",enabled:true,marker:true,role:"system",content:""}]},regexes:rs,worldBooks:[],timeAware:false,skipAiSelfBlock:true} as any).map(m=>m.content).join("\n");
}
test("SET93 複製被拒時不顯示已複製",()=>{
 const m=mount(rm,"CopyCodeButton",{},{window:{setTimeout(){}},document:{createElement:()=>({style:{},focus(){},select(){}}),body:{appendChild(){},removeChild(){}},execCommand:()=>false},navigator:{}});
 const draw=()=>m.render({text:"測試"});draw()[0].props.onClick({stopPropagation(){}});assert.equal(draw().some(n=>n.props.children==="已複製"),false);
});
test("SET94 正則詳情的最後一組移除後可新增",()=>{
 const r=regex();r.refresh([]);assert.ok(name(r.draw(),"新增正則組"));
});
test("SET95 確認刪除的組已消失，不能刪掉另一組裡同 ID 的條目",()=>{
 const r=regex();r.action(3);r.refresh(r.list().slice(1));r.draw().find(n=>n.props.confirmLabel==="確認刪除").props.onConfirm();assert.equal(r.list()[0].rules.length,1);
});
test("SET96 開另一組不應直接顯示上組測試內容",()=>{
 const r=regex();r.preview();r.back();r.open("乙");assert.ok(!field(r.draw(),"在這裡貼上 AI 原始回覆文字…")?.value);
});
test("SET97 整組測試不能同時套聊天和劇情專用規則",()=>{
 const r=regex([rule({tags:["chat","text"]}),rule({id:"r2",tags:["story"],findRegex:"紅茶",replaceString:"咖啡"})]);
 const real=[["chat","text"],["story"]].map(activeTags=>asm.applyAllOutputRegex("薄荷",r.list().slice(0,1),{activeTags}));
 assert.deepEqual(real,["紅茶","薄荷"]);assert.ok(real.includes(r.preview()));
});
test("SET98 整組測試應呈現語法錯誤",()=>{
 const b=rule({findRegex:"["}),r=regex([b]);r.preview();const msg=asm.testRegexRule(b,"薄荷").error;assert.ok(msg);
 assert.ok(r.draw().some(n=>String(n.props.children).includes(msg)));
});
test("SET99 關掉所有作用位置，單條與整組再匯入應相同",()=>{
 const r=regex(),b=rule({placement:[]});r.append();r.finish(b);
 assert.deepEqual(r.list()[0].rules[1].placement,store.parseRegexFromJson(JSON.stringify({rules:[b]}))!.rules[0].placement);
});
test("SET100 匯入歷史規則，鎖定的勾選與儲存位置相同",()=>{
 const r=regex();r.append();r.finish(rule({historyOnly:true,promptOnly:true}));const c=check(r.draw(),"使用者輸入");assert.ok(c.disabled&&c.checked);assert.deepEqual(r.list()[0].rules[1].placement,[1]);
});
test("SET101 勾僅歷史訊息之後應能遮掉送給模型的歷史文字",()=>{
 const r=regex([rule({placement:[1]})]);r.edit();check(r.draw(),"僅歷史訊息").onChange({target:{checked:true}});
 assert.equal(r.list()[0].rules[0].historyOnly,true);assert.ok(!history([r.list()[0]]).includes("薄荷"));
});
test("SET102 編輯期間完成的匯入不應復原組名",()=>{
 const r=regex();r.append();field(r.draw(),"正則組名稱…").onChange({target:{value:"新組名"}});r.finish(rule());assert.equal(r.list()[0].name,"新組名");
});
test("SET103 整組讀取比另一筆匯入慢，兩個匯入都要在",()=>{
 const r=regex();r.back();r.start(0);r.start(0);r.finish({name:"快",rules:[]},1);r.finish({name:"慢",rules:[]});assert.equal(r.list().length,4);
});
test("SET104 單條選檔讀取失敗要提示",()=>{
 const r=regex();r.append();r.reads[0].onerror?.();assert.ok(r.draw().some(n=>n.props.title==="匯入失敗"));
});
test("SET105 整組選檔讀取失敗要提示",()=>{
 const r=regex();r.back();r.start(0);r.reads[0].onerror?.();assert.ok(r.draw().some(n=>n.props.title==="匯入失敗"));
});
test("SET106 同 ID 匯入兩條，只刪一條應留一條",()=>{
 const rs=store.parseRegexFromJson(JSON.stringify({rules:[rule(),rule({scriptName:"保留"})]}))!.rules;
 const r=regex(rs);r.action(3);r.draw().find(n=>n.props.confirmLabel==="確認刪除").props.onConfirm();assert.equal(r.list()[0].rules.length,1);
});
test("SET107 替換規則選到多筆應先詢問",()=>{
 const r=regex();r.action(1);r.start();r.finish([rule({scriptName:"一"}),rule({scriptName:"二"})]);assert.equal(r.list()[0].rules[0].scriptName,"更名");
});
test("SET108 正則無變動時只開啟不應重寫",()=>assert.equal(regex().saved(),0));
test("對照 僅提示詞一起勾可遮歷史、一般輸出試算與引擎相同",()=>{
 const r=regex([rule({placement:[1]})]);r.edit();for(const v of ["僅歷史訊息","僅提示詞"])check(r.draw(),v).onChange({target:{checked:true}});
 assert.ok(history([r.list()[0]]).includes("紅茶"));const q=regex();assert.equal(q.preview(),asm.applyOutputRegex("薄荷",[q.list()[0]]))
});
test("對照 正常選檔、單筆替換及 JSON 壞檔提示",()=>{
 const r=regex();r.action(1);r.start();r.finish(rule({scriptName:"新規則"}));assert.equal(r.list()[0].rules[0].scriptName,"新規則");
 r.append();r.reads[1].onload({target:{result:"{"}});assert.ok(r.draw().some(n=>n.props.title==="匯入失敗"));
});
import * as nai from "../../lib/novelai-image-config";
import * as binding from "../../lib/image-generation-binding";
import * as google from "../../lib/google-image-api";
import {filterLikelyImageModels} from "../../lib/image-generation-service";
const change=(value:string)=>({target:{value}});
function pictures(patch:any={},images:any={},actors:any[]=[{id:"a",name:"甲"},{id:"b",name:"乙"}]){
 newChar();
 const old=store.DEFAULT_IMAGE_GENERATION_SETTINGS;
 store.saveImageGenerationSettings({...old,apiKey:"dummy",size:"auto",novelai:{...old.novelai,apiKey:"example"},...patch} as any);
 const win=Object.assign(new EventTarget(),{requestAnimationFrame:()=>0,cancelAnimationFrame(){}});
 const pics:any[]=[],inputs:any[]=[],calls:any[]=[],removed:any[]=[];
 const document={createElement:(tag:string)=>{const o={click(){},files:[{}]};(tag==="img"?pics:inputs).push(o);return o}};
 const models=wait(),generation=wait();
 const m=mount(file("image-generation-settings"),"ImageGenerationSettings",{
  "@/lib/settings-storage":store,"@/lib/novelai-image-config":nai,
  "@/lib/character-storage":{loadCharacters:()=>actors},"@/lib/character-view":{orderCharacters:(x:any)=>x},
  "@/lib/chat-asset-storage":{getChatImageFromIndexedDB:async(k:string)=>images[k]||null,saveChatImageToIndexedDB:async(o:any)=>o.id||"新圖"},
  "@/lib/image-generation-service":{filterLikelyImageModels,fetchNovelAiModels:()=>models.pending,fetchImageGenerationModels:()=>models.pending,generateImageFromConfiguredApi:(x:any)=>{calls.push(x);return generation.pending}},
  "@/lib/theme-storage":{deleteThemeAsset:async(k:string)=>removed.push(k),describeAssetSaveError:(e:any)=>e.message}
 },{window:win,URL:{createObjectURL:()=>"blob:test",revokeObjectURL(){}},document,HTMLElement:class {}});
 const draw=()=>m.render({});draw();draw();
 const upload=(id="新圖")=>{(name(draw(),"選擇參考圖")??name(draw(),"更換參考圖")).onClick();const input=inputs.at(-1);input.files=[{id}];return input.onchange()};
 return {draw,upload,images,pics,models,generation,calls,removed,read:store.loadImageGenerationSettings,
  provider:(s:string)=>draw().find(n=>n.props.onChange&&["openai","novelai"].includes(n.props.value)).props.onChange(change(s)),
  text:(s:string)=>draw().some(n=>typeof n.props.children==="string"&&n.props.children.includes(s)),
  feature:(s:string)=>draw().find(n=>n.props.placeholder?.startsWith("例：黑色")).props.onChange(change(s)),
  prompt:(s:string)=>field(draw(),"會和角色輸出的圖片描述一起傳送給生圖模型。").onChange(change(s)),
  choose:(i:number)=>draw().filter(n=>n.props.className?.startsWith("menu-item w-full text-left"))[i].props.onClick(),
  confirm:(s:string)=>draw().find(n=>n.props.confirmLabel===s).props.onConfirm()};
}
test("SET109 允許手動刪除比例提示，重開後應保留刪除",()=>{
 const p=pictures({size:"1024x1024"});p.prompt("只畫小狗");assert.equal(p.read().extraPrompt,"只畫小狗");
 const q=pictures(p.read());assert.equal(q.read().extraPrompt,"只畫小狗");
});
test("SET110 補充提示中間自己打的畫面比例不能整段被砍",()=>{
 const s="我想要【畫面比例】由畫家決定，旁邊加隻貓\n下雪";const p=pictures({extraPrompt:s});assert.equal(p.read().extraPrompt,s);
});
test("SET111 上傳圖期間輸入的特徵不應消失",async()=>{
 const p=pictures();const done=p.upload();p.feature("粉紅色頭髮");assert.equal(p.read().characterReferences.a.featurePrompt,"粉紅色頭髮");p.pics[0].onload();await done;
 assert.equal(p.read().characterReferences.a.featurePrompt,"粉紅色頭髮");
});
test("SET112 已撤回圖床授權不能因慢上傳恢復",async()=>{
 const p=pictures({imageHosting:{...store.DEFAULT_IMAGE_GENERATION_SETTINGS.imageHosting,provider:"imgbb",allowMascotUpload:true}});
 const done=p.upload();p.draw().filter(n=>n.props.className==="settings-toggle-control")[1].props.onChange(false);
 assert.equal(p.read().imageHosting.allowMascotUpload,false);p.pics[0].onload();await done;assert.equal(p.read().imageHosting.allowMascotUpload,false);
});
test("SET113 兩角色接連上傳，甲後完成不能蓋掉乙",async()=>{
 const p=pictures();const a=p.upload("甲圖");p.choose(1);const b=p.upload("乙圖");p.pics[1].onload();await b;assert.equal(p.read().characterReferences.b.assetId,"乙圖");
 p.pics[0].onload();await a;assert.equal(p.read().characterReferences.b?.assetId,"乙圖");
});
test("SET114 同一角色重選，最早的圖不能反蓋最後選擇",async()=>{
 const p=pictures();const a=p.upload("第一次"),b=p.upload("第二次");p.pics[1].onload();await b;p.pics[0].onload();await a;assert.equal(p.read().characterReferences.a.assetId,"第二次");
});
test("SET115 選取臉部不應默默打開已停用的圖",async()=>{
 const p=pictures({characterReferences:{a:{assetId:"1",enabled:false}}},{"1":"圖"});await tick();name(p.draw(),"選取臉部").onClick();p.confirm("儲存選區");assert.equal(p.read().characterReferences.a.enabled,false);
});
test("SET116 測試帶參考圖，選甲但甲已關閉時不能無預告改用乙",async()=>{
 const p=pictures({characterReferences:{a:{assetId:"1",enabled:false},b:{assetId:"2",enabled:true}}},{"1":"甲圖","2":"乙圖"});await tick();
 name(p.draw(),"測試帶參考圖")?.onClick();assert.notEqual(p.calls[0]?.characterId,"b");
});
test("SET117 換端點後不應顯示舊端點的模型",async()=>{
 const p=pictures();const done=name(p.draw(),"抓取模型").onClick();field(p.draw(),"https://api.example.com/v1").onChange(change("https://second.invalid"));
 p.models.finish(["gpt-image-2"]);await done;assert.ok(!aria(p.draw(),"選擇抓取到的模型"));
});
test("SET118 清空 Token 後不應被舊的驗證結果標有效",async()=>{
 const p=pictures({provider:"novelai"});const done=name(p.draw(),"驗證 Token").onClick();field(p.draw(),"pst-...").onChange(change(""));
 p.models.finish(["demo"]);await done;assert.equal(p.text("Token 有效"),false);
});
test("SET119 無效模型不應顯示甲卻用預設送出",async()=>{
 const p=pictures({provider:"novelai"});const label="nai-diffusion-4-curated-preview";field(p.draw(),label).onChange(change("自定 １２３"));
 name(p.draw(),"測試生圖").onClick();assert.equal(p.calls[0]?.settings.novelai.presets[0].model??field(p.draw(),label).value,field(p.draw(),label).value);
});
test("SET120 刪掉 NovelAI 選擇的舊資料不能跨提供方取預設",()=>{
 const p=pictures({provider:"novelai"});const s:any=p.read();s.novelai.activePresetId="removed";assert.equal(binding.getActiveImageGenerationBindingId(s),"novelai:"+s.novelai.presets[0].id);
});
test("SET121 換引擎後先前測試成功不能算給新引擎",async()=>{
 const p=pictures();const done=name(p.draw(),"測試生圖").onClick();p.provider("novelai");p.generation.finish({blob:{}});await done;assert.ok(!p.text("測試生圖成功")||p.text("換引擎前測的"));
});
test("對照 關閉最後一張圖不可測、移除保留特徵且共用圖不刪",async()=>{
 const p=pictures({characterReferences:{a:{assetId:"1",enabled:false,featurePrompt:"綠髮"},b:{assetId:"1",enabled:false}}},{"1":"圖"});await tick();
 assert.ok(!name(p.draw(),"測試帶參考圖"));name(p.draw(),"移除參考圖").onClick();p.confirm("移除");
 assert.equal(p.read().characterReferences.a.featurePrompt,"綠髮");assert.equal(p.read().characterReferences.a.assetId,undefined);assert.deepEqual(p.removed,[]);
});
test("對照 空角色、設定讀回補齊失效的方案、尺寸和小數、跳過草圖",()=>{
 const p=pictures({provider:"novelai",novelai:{activePresetId:"removed"}},{},[]);assert.ok(p.text("還沒有角色"));
 assert.ok(binding.getActiveImageGenerationBindingId(p.read())?.startsWith("novelai:"));
 assert.deepEqual([0,-1,1,50,51,1.9].map(nai.normalizeNovelAiSteps),[1,1,1,50,50,1]);
 assert.deepEqual([0,1,1.27,30,31].map(nai.normalizeNovelAiScale),[1,1,1.3,30,30]);
 assert.equal(google.googleAspectRatio(" 1024 × 1536 "),"2:3");assert.equal(google.googleAspectRatio("0x2"),undefined);
 assert.equal(google.parseGoogleImageResponse({candidates:[{content:{parts:[{thought:true,inlineData:{data:"草圖"}},{inline_data:{data:"成圖"}}]}}]}).b64,"成圖");
});
