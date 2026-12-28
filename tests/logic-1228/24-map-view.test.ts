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
  Object.assign(react,{default:react,useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>{if(props.ref && typeof props.ref==="object" && !props.ref.current)props.ref.current=env.attach?.(props)??null;return {type,props}};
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
        nodes.push(node); walk(node.props.children); if(node.props.rightAction)walk(node.props.rightAction);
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
import * as db from "../../lib/map-storage";
import * as e from "../../lib/map-rpg-engine";
import * as tp from "../../lib/map-types";
import * as round from "../../lib/map-round";
import * as gr from "../../lib/generation-runs";
const api={id:"api",apiKey:"stub",defaultModel:"m",baseUrl:"https://example.invalid",provider:"openai"} as any;
test.before(async()=>await db.hydrateMapStorage());
const edit=(el:any,value:string)=>el.onChange({target:{value}});
const button=(a:any[],label:string)=>a.find(n=>n.type==="button"&&(n.props.children===label||Array.isArray(n.props.children)&&n.props.children.some((c:any)=>c===label||c?.props?.children===label)))?.props;
const event=(patch:any={})=>({dialogues:[{speaker:"narrator",text:"有腳步聲"}],choices:[{label:"轉身"}],...patch});
function rig(options:any={}){
 const worldId=db.generateWorldId(),start="a";
 const city={id:"a",nameCn:"石城",regionIdx:0},end={id:"z",nameCn:"西城",regionIdx:1};
 const nodes=[{name:"古塔",regionIdx:0},{name:"西城小屋",regionIdx:1}];
 const regions=[{id:"r1",geography:"plains",l2_nodes:[{name:"古塔"}],l3_nodes:[]},{id:"r2",geography:"plains",l2_nodes:[{name:"西城小屋"}],l3_nodes:[]}];
 const mainQuest={id:"mq",title:"鎮魂",synopsis:"救回鎮民",stages:[{locationHint:"石城",brief:"開門"},{locationHint:"西城",brief:"收尾"}]};
 const skeleton={world:{name:"霧鎮",lore:"森林"},richRegions:regions,mapInput:{regions},sideQuests:[{id:"q",title:"塔",synopsis:"撿書",triggerRegion:"r1",stages:[{locationHint:"古塔"}]}],npcs:[],encounterPool:[{id:"k",locationTypes:["plains"],locationNode:"西城小屋",brief:"小屋的祕密"}],mainQuest,...options.skeleton};
 const world:any={id:worldId,skeleton,renderedMap:{l1Nodes:[city,end],l2Nodes:nodes,l3Nodes:[],edges:[["a","z"],["a","l2_0"]],...options.map},updatedAt:new Date().toISOString()};db.saveMapWorld(world);
 const people=options.people??[{id:"A",name:"甲",avatar:"avatar-a"},{id:"B",name:"乙",avatar:"avatar-b"}];
 const initial=()=>{let v=db.createInitialSave(world.id,start);for(const a of options.team??[])v=db.addAgentToSave(v,a,"");v.playerStats.str=60;return v};
 let save:any={...initial(),discoveredNodes:["a","z","l2_0"],...options.save};
 if(options.pending)save.pendingEvent={inEvent:true,eventMeta:{type:"main_quest"},eventContext:JSON.stringify({worldLore:"森林",recentJournal:[],companionNames:[],playerName:"小滿",eventType:"main_quest",pacing:"normal",style:"old"}),choices:[{label:"轉身"}],...options.pending};
 if(options.remote)save.agents.at(-1).currentNodeId="z";
 db.saveGame(save);
 let backs=0,theme:any={},busy=false;const tasks=new Map<any,number>(),intervals=new Map<any,number>(),files:any[]=[],frames=new Set<Function>();
 const sent:any[]=[],judged:any[]=[],decls:any[]=[],summaries:any[]=[],ends:any[]=[];
 const mock:any={open:async()=>event(),resolve:async()=>event({choices:[],journalEntry:"已轉身"}),talk:async(id:string)=>({speaker:people.find((x:any)=>x.id===id)?.name||id,speech:"好"+id,action:"跟隨隊伍",affinityDelta:1}),ending:async()=>({paragraphs:["散場"],closing:"再會"}),encounter:false,auto:false,account:api,roll:{level:"success",roll:60}};
 const M=Object.create(Math);M.random=()=>.999;
 const ui=mount("components/map/map-view.tsx","MapView",{
 "@/lib/map-storage":{...db,loadWorldTheme:()=>theme,saveWorldTheme:(_:any,t:any)=>theme=t},"@/lib/map-round":round,"@/lib/map-types":tp,
 "@/lib/generation-runs":gr,"@/lib/character-storage":{loadCharacters:()=>people},
 "@/lib/app-styles":{appStyle:(_:string,s:string)=>({id:s||"old"})},
 "@/lib/settings-storage":{resolveBinding:()=>({}),loadApiConfigs:()=>mock.account?[mock.account]:[],loadBindingConfig:()=>({}),resolveUserIdentity:()=>options.identity===null?null:{name:"小滿",avatarUrl:"user"},resolveAuxiliaryApiConfig:()=>mock.account},
 "@/lib/provider-error-text":{NO_API_MESSAGE:"缺 API"},"./map-text-stream":{ADVENTURE_THEMES:[{name:"白"},{name:"綠"}]},
 "@/lib/map-rpg-engine":{...e,rollD100:()=>mock.roll,shouldTriggerEncounter:()=>mock.encounter,
 expandEvent:(ctx:any)=>{sent.push(ctx);return mock.open(ctx)},resolveRound:(ctx:any,ds:any)=>{judged.push({ctx,ds});return mock.resolve(ctx,ds)},
 companionDeclare:(id:string,_:any,history:any[])=>{decls.push({id,history});return mock.talk(id)},
 shouldAutoSummarize:()=>mock.auto,generateAdventureSummary:async(v:any)=>{summaries.push(v);return "摘要"},generateEnding:(ctx:any)=>{ends.push(ctx);return mock.ending(ctx)}},
 },{
   Math:M,FileReader:class{readAsDataURL(){files.push(this)}},FontFace:class{async load(){return this}},
   document:{fonts:{add(){},delete(){}}},window:{devicePixelRatio:1},
   setTimeout:(f:Function,m:number)=>{tasks.set(f,m);return f},clearTimeout:(f:Function)=>tasks.delete(f),
   setInterval:(f:Function,m:number)=>{intervals.set(f,m);return f},clearInterval:(f:Function)=>intervals.delete(f),
   requestAnimationFrame:(f:Function)=>{frames.add(f);return f},cancelAnimationFrame:(f:Function)=>frames.delete(f)
 });
 const update=(s:any)=>save=s;
 const v=()=>ui.render({world,save,onSaveUpdate:update,onBack:()=>backs++,onBusyChange:(b:boolean)=>busy=b});
 const settle=async()=>{for(let i=0;i<4;i++){v();await tick()}return v()};
 const clock=async(m:number)=>{for(const [f,ms] of Array.from(tasks))if(ms===m){tasks.delete(f);f()}await settle()};
 const press=(s:string)=>button(v(),s).onClick();
 const hit=(s:string)=>aria(v(),s).onClick();
 const say=(s:string,mode="說")=>{edit(aria(v(),mode),s);hit("傳送行動")};
 const stream=()=>v().find(n=>n.props.messages)?.props;
 const menu=(s:string)=>{hit("更多冒險操作");press(s)};
 const free=()=>{hit("開啟事件操作");cls(v(),"adv-option").onClick()};
 const select=(id:string)=>{hit("打開地圖");v().find(n=>n.props.onNodeClick).props.onNodeClick(id)};
 const move=(id="z")=>{select(id);press("前往")};
 const restore=()=>{menu("存檔管理");press("回到存檔點")};
 const choose=()=>v().find(n=>n.props["data-missing"]!==undefined).props.onClick();
 const stats=()=>{hit("打開地圖");press("狀態")};
 v();v();v();
 return {ui,v,world,stream,settle,clock,press,hit,menu,say,free,select,move,restore,choose,stats,sent,judged,decls,summaries,ends,mock,files,frames,intervals,theme:()=>theme,save:()=>save,backs:()=>backs,busy:()=>busy};
}
test("對照 休息、野營、跨日、零筆狀態、手動移動和 3 次搜尋門檻",async()=>{const r=rig({save:{hp:25,gameTime:"night",searchedNodes:{a:3}}});assert.ok(!button(r.v(),"搜尋周圍"));r.press("休息");await r.settle();assert.deepEqual([r.save().gameDay,r.save().gameTime,r.save().hp],[2,"morning",100]);r.move("l2_0");assert.equal(r.save().currentNodeId,"l2_0");r.press("紮營");assert.equal(r.save().hp,100);assert.equal(r.save().gameDay,3)});
test("對照 普通選項連點同輪送一次，只有使用者未重複發言",async()=>{const r=rig({pending:{}});const a=r.v().find(n=>n.props["data-missing"]===false).props;a.onClick();a.onClick();await r.settle();assert.equal(r.judged.length,1);assert.equal(r.save().keyChoices.length,1)});
test("AV01 搜尋成功有日誌卻沒計次",async()=>{const r=rig({save:{searchedNodes:{a:2}}});r.mock.open=async()=>event({choices:[],journalEntry:"找到信"});r.press("搜尋周圍");await r.settle();assert.equal(r.save().journal.at(-1).text,"找到信");assert.equal(r.save().searchedNodes.a,3)});
test("AV02 搜尋斷線扣掉最後次數",async()=>{const r=rig({save:{searchedNodes:{a:2}}});r.mock.open=async()=>{throw Error("斷線")};r.press("搜尋周圍");await r.settle();assert.ok(cls(r.v(),"adv-retry"));assert.equal(r.save().searchedNodes.a,2)});
test("AV03 觸發偶遇回到原點",async()=>{const r=rig();r.mock.encounter=true;r.move();await r.settle();assert.ok(r.stream().messages.some((x:any)=>x.text.includes("西城")));assert.equal(r.save().currentNodeId,"z")});
test("AV04 偶遇請求使用出發點",async()=>{const r=rig();r.mock.encounter=true;r.move();await r.clock(300);assert.equal(r.sent[0].currentLocation,"西城")});
test("AV05 其他節點專屬的偶遇",async()=>{const r=rig();r.mock.encounter=true;r.move("l2_0");await r.clock(300);assert.ok(!r.sent.some(x=>x.eventBrief==="小屋的祕密"))});
test("AV06 斷線仍消耗偶遇",async()=>{const r=rig();r.mock.encounter=true;r.mock.open=async()=>{throw Error("斷線")};r.move();await r.clock(300);assert.deepEqual(r.save().usedEncounterIds,[])});
test("AV07 暫離後才發出偶遇",async()=>{const r=rig();r.mock.encounter=true;r.move();r.hit("返回");r.press("儲存並離開");r.ui.close();await r.clock(300);assert.equal(r.sent.length,0)});
test("AV08 等偶遇按搜尋，兩份開場一起跑",async()=>{const r=rig();const d=wait();r.mock.encounter=true;r.mock.open=()=>d.pending;r.move();r.press("搜尋周圍");await r.clock(300);d.finish(event());await r.settle();assert.equal(r.sent.length,1)});
test("AV09 開場給予物品卻不能用",async()=>{const r=rig();r.mock.open=async()=>event({gained:["鑰匙"],choices:[{label:"開門",requires:"鑰匙"}],journalEntry:"拿到鑰匙"});r.press("主線：鎮魂");await r.settle();assert.equal(r.v().find(n=>n.props["data-missing"]!==undefined).props["data-missing"],false)});
for(const [id,key,want] of [["AV10","hp",85],["AV11","mainQuestStage",1],["AV12","currentNodeId","z"],["AV13","completed",true]] as const)test(id+" 開場 "+key,async()=>{const r=rig();r.mock.open=async()=>event({choices:[],lost:["HP-15"],advanceMainQuest:true,moveTo:"西城",ending:true});r.press("主線：鎮魂");await r.settle();assert.equal(r.save()[key],want)});
test("AV14 古塔任務在主城可觸發",async()=>{const r=rig();if(button(r.v(),"支線：塔"))r.press("支線：塔");await r.settle();assert.equal(r.sent.length,0)});
test("AV15 空地點主線到處可觸發",()=>{const r=rig({skeleton:{mainQuest:{title:"鎮魂",stages:[{locationHint:"",brief:"出門"}]}}});assert.ok(!button(r.v(),"主線：鎮魂"))});
test("AV16 部分匹配主線地點",()=>{const r=rig({skeleton:{mainQuest:{title:"鎮魂",stages:[{locationHint:"石城小屋"}]}}});assert.ok(!button(r.v(),"主線：鎮魂"))});
const npc=(name:string,locationNode="石城",region="r1")=>({name,id:"npc_"+name,locationNode,locationRegion:region,personality:"設定"+name});
test("AV17 點和小月交談卻找月",async()=>{const r=rig({skeleton:{npcs:[npc("月","古塔"),npc("小月")]}});r.press("和小月交談");await r.settle();assert.equal(r.sent[0].npcName,"小月")});
test("AV18 同名地點的另一區 NPC 出現",()=>{const r=rig({skeleton:{npcs:[npc("魚","石城","r2")]}});assert.ok(!button(r.v(),"和魚交談"))});
test("AV19 秘密依名字儲存但查編號",async()=>{const r=rig({skeleton:{npcs:[npc("小月")],dmDossier:{npcSecrets:{小月:"隱文"}}}});r.press("和小月交談");await r.settle();assert.equal(r.sent[0].npcSecret,"隱文")});
const team=["A","B"], fail=async()=>{throw Error("斷線")};
test("AV20 分隊後遠方的人仍收到此地對話",async()=>{const r=rig({team,remote:true,pending:{}});r.say("石城密語");await r.settle();assert.deepEqual(r.judged[0].ctx.companionNames,["甲"]);assert.equal(r.decls.some(x=>x.id==="B"&&JSON.stringify(x.history).includes("石城密語")),false)});
test("AV21 同名好感要各算一次",async()=>{const r=rig({team,people:team.map(id=>({id,name:"小月"})),pending:{}});r.choose();await r.settle();assert.deepEqual(r.save().agents.map((a:any)=>a.affinity),[16,16])});
test("AV22 同名蓋過玩家頭像",async()=>{const r=rig({team:["A"],people:[{id:"A",name:"小滿",avatar:"A圖"}],pending:{}});r.say("有事");await r.settle();assert.equal(r.stream().avatarMap.小滿,"user")});
async function retry(){
 const r=rig({team,pending:{}});const ok=r.mock.talk;
 r.mock.talk=async(id:string)=>id==="A"?ok(id):{speaker:"乙",failed:true};r.choose();await r.settle();r.mock.talk=ok;
 cls(r.v(),"adv-retry").onClick();await r.settle();return r;
}
test("對照 甲成功乙失敗僅補乙",async()=>assert.deepEqual((await retry()).decls.map(x=>x.id),["A","B","B"]));
test("AV23 補回覆漏好感",async()=>assert.deepEqual((await retry()).save().agents.map((a:any)=>a.affinity),[16,16]));
test("AV24 補回覆漏宣告",async()=>{const r=await retry();assert.ok(r.judged[0].ctx.previousDialogue.includes("好A"));assert.deepEqual(r.judged[0].ds.map((d:any)=>d.speaker),["小滿","甲","乙"])});
test("AV25 失敗後改說別的也略過甲",async()=>{const r=rig({team:["A"],pending:{}});r.mock.resolve=fail;r.say("帶我去古塔");await r.settle();r.mock.resolve=async()=>event();r.say("我不去了");await r.settle();assert.equal(r.judged.length,2);assert.equal(r.decls.length,2)});
test("AV26 斷線也觸發摘要",async()=>{const r=rig({pending:{}});r.mock.resolve=fail;r.mock.auto=true;r.choose();await r.settle();assert.equal(r.summaries.length,0)});
test("AV27 有選項沒有台詞",async()=>{const r=rig({pending:{}});r.mock.resolve=async()=>event({dialogues:[],choices:[{label:"開門"}]});r.choose();await r.settle();assert.ok(button(r.v(),"開門"))});
test("AV28 結局漏最後場景",async()=>{const r=rig({pending:{}});r.mock.resolve=async()=>event({ending:true,choices:[],dialogues:[{speaker:"narrator",text:"最後一人沒有上船"}]});r.choose();await r.settle();assert.equal(r.save().completed,true);assert.match(r.ends[0].previousDialogue||"",/最後一人沒有上船/)});
test("AV29 已完成還能移動",async()=>{const r=rig({save:{completed:true}});r.select("z");button(r.v(),"前往")?.onClick();await r.settle();assert.equal(r.save().currentNodeId,"a")});
test("AV30 放棄冒險重進",async()=>{const r=rig({pending:{}});r.mock.resolve=async()=>event({lost:["HP-100"],choices:[]});r.choose();await r.settle();r.press("放棄冒險");const s=db.getLatestSave(r.world.id)!;assert.equal(s.hp,0);const q=rig({save:s});assert.ok(!button(q.v(),"休息")||button(q.v(),"放棄冒險"))});
test("AV31 損毀的存檔點關閉死亡彈窗",async()=>{const r=rig({pending:{},save:{checkpoint:"{"}});r.mock.resolve=async()=>event({lost:["HP-100"]});r.choose();await r.settle();r.press("回到存檔點");await r.settle();assert.equal(r.save().hp,0);assert.ok(button(r.v(),"放棄冒險"))});
test("AV32 擲骰判定後沒有成長",async()=>{const r=rig({pending:{choices:[{label:"開門",statCheck:{stat:"str",who:"小滿"}}]}});r.choose();r.press("擲骰子");await r.settle();await r.clock(1000);await r.clock(1200);assert.ok(r.judged[0].ctx.previousDialogue.includes("D100 = 60"));assert.equal(r.save().playerStats.str,70)});
test("AV33 缺道具仍用掉一次生成",async()=>{const r=rig({pending:{choices:[{label:"開門",requires:"鑰匙"}]}});r.choose();await r.settle();assert.equal(r.judged.length,0)});
for(const [k,mode] of [["AV34","說"],["AV35","做"]])test(k+" 組字確認 "+mode,async()=>{const r=rig({pending:{}});edit(aria(r.v(),mode),"ㄅ");aria(r.v(),mode).onKeyDown({key:"Enter",isComposing:true,nativeEvent:{isComposing:true}});await r.settle();assert.equal(r.judged.length,0)});
test("AV36 事件外斷線再進",async()=>{const r=rig();r.mock.open=fail;r.say("先不要進城");await r.settle();assert.ok(cls(r.v(),"adv-retry"));r.hit("返回");r.press("儲存並離開");const q=rig({save:db.getLatestSave(r.world.id)});assert.ok(JSON.stringify([q.stream().messages,q.save().pendingEvent,aria(q.v(),"說")?.value]).includes("先不要進城"))});
test("AV37 交流中提前結算",async()=>{const r=rig({pending:{},team});const d=wait();r.mock.talk=()=>d.pending;r.free();r.say("一起去嗎");r.press("甲");await r.settle();const b=button(r.v(),"裁決");if(b&&!b.disabled)b.onClick();await r.settle();d.finish({speaker:"甲",speech:"不去"});await r.settle();assert.ok(!r.judged.length||JSON.stringify(r.judged[0].ds).includes("不去"))});
test("AV38 交流未加好感",async()=>{const r=rig({pending:{},team});r.free();r.say("好");r.press("甲");await r.settle();r.press("裁決");await r.settle();assert.equal(r.save().agents[0].affinity,16)});
test("AV39 交流裁決斷線無重試",async()=>{const r=rig({pending:{},team});r.free();r.say("好");r.mock.resolve=fail;r.press("裁決");await r.settle();assert.ok(cls(r.v(),"adv-retry")||button(r.v(),"裁決"))});
test("AV40 交流成功未觸發摘要",async()=>{const r=rig({pending:{},team});r.free();r.say("好");r.mock.auto=true;r.press("裁決");await r.settle();assert.equal(r.save().journal.length,2);assert.equal(r.summaries.length,1)});
for(const [k,key,val] of [["AV41","pacing","fast"],["AV42","style","new"]])test(k+" 事件中更新 "+key,async()=>{const r=rig({pending:{}});r.stats();if(key==="style")r.v().find(n=>n.props.app==="adventure").props.onChange(val);else r.press("緊湊");r.hit("回到故事");r.choose();await r.settle();assert.equal(r.save()[key],val);assert.equal(r.judged[0].ctx[key],val)});
const font=(r:any,name:string)=>r.v().find((n:any)=>n.props.type==="file").props.onChange({target:{files:[{name}]}});
test("AV43 讀字型時改文字大小",async()=>{const r=rig();r.menu("主題設定");font(r,"a.ttf");edit(aria(r.v(),"文字大小"),"1.5");assert.equal(r.theme().fontScale,1.5);r.files[0].result="a";r.files[0].onload();await r.settle();assert.equal(r.theme().fontScale,1.5)});
test("AV44 舊字型較晚到",async()=>{const r=rig();r.menu("主題設定");font(r,"a.ttf");font(r,"b.ttf");for(const i of [1,0]){r.files[i].result=String(i);r.files[i].onload();await r.settle()}assert.equal(r.theme().customFontName,"b.ttf")});
test("AV45 回溯留在自由交流",async()=>{const r=rig({team,pending:{}});r.menu("存檔管理");r.press("儲存");r.free();r.restore();await r.settle();assert.ok(button(r.v(),"轉身"))});
test("AV46 回溯時還在等上一輪",async()=>{const r=rig({pending:{}});const d=wait();r.menu("存檔管理");r.press("儲存");r.mock.resolve=()=>d.pending;r.choose();await r.settle();r.restore();await r.settle();assert.ok(button(r.v(),"轉身"));d.finish(event({journalEntry:"回溯後不該存在"}));await r.settle();assert.equal(r.save().journal.length,1)});
test("AV47 刪世界後的遲到結果",async()=>{const r=rig({pending:{}});const d=wait();r.mock.resolve=()=>d.pending;r.choose();await r.settle();r.hit("返回");r.press("儲存並離開");db.deleteMapWorld(r.world.id);assert.equal(db.getLatestSave(r.world.id),null);d.finish(event({journalEntry:"仍活著"}));await r.settle();assert.equal(db.getLatestSave(r.world.id)?.journal.length??0,0)});
const debugLog=(r:any)=>r.v().filter((n:any)=>n.type==="pre").map((n:any)=>n.props.children).join("\n");
const fake=(s:string)=>new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({narration:s})},finish_reason:"stop"}]}),{headers:{"Content-Type":"application/json"}});
const dm=()=>e.dmScene({eventType:"talk",eventBrief:"聽雨",companionNames:[],recentJournal:[],keyChoices:[],currentLocation:"城",worldLore:"雪",gameTime:"清晨"} as any,api);
test("AV139 背景中甲世界的回覆落到乙世界除錯記錄",async()=>{const a=rig();const started=wait(),pending=wait();globalThis.fetch=async()=>{started.finish();await pending.pending;return fake("只有甲世界的人知道的暗號")};a.mock.open=async()=>event({dialogues:[{speaker:"narrator",text:(await dm()).narration}]});a.press("搜尋周圍");await started.pending;await a.settle();assert.ok(a.busy());a.hit("返回");a.press("儲存並離開");const b=rig();pending.finish();await a.settle();await b.settle();b.menu("除錯記錄");assert.ok(!debugLog(b).includes("甲世界的人知道的暗號"))});
test("AV140 卸載另一局讓當前除錯停止",async()=>{const a=rig(),b=rig();a.ui.close();globalThis.fetch=async()=>fake("山谷提燈");await dm();await b.settle();b.menu("除錯記錄");assert.ok(debugLog(b).includes("山谷提燈"))});
test("AV141 已連通的第十一點",()=>{const ns=Array.from({length:11},(_,i)=>({name:"塔"+i,regionIdx:0}));const ids=ns.map((_,i)=>"l2_"+i);const r=rig({map:{l2Nodes:ns,edges:ids.map(id=>["a",id])},save:{discoveredNodes:["a",...ids]}});r.select("l2_9");assert.ok(button(r.v(),"前往"));r.v().find(n=>n.props.onNodeClick).props.onNodeClick("l2_10");assert.ok(button(r.v(),"前往"))});
test("AV142 世界事件讀檔回溯殘留",async()=>{const r=rig({pending:{}});r.menu("存檔管理");r.press("儲存");r.mock.resolve=async()=>event({worldEvents:["沉船"]});r.choose();await r.settle();assert.ok(cls(r.v(),"adv-news"));r.restore();await r.settle();assert.ok(!cls(r.v(),"adv-news"))});
