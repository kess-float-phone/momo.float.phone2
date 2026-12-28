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
import * as s from "../../lib/story-storage";
import * as c from "../../lib/story-continuity";
import * as f from "../../lib/story-file";
import * as w from "../../lib/story-world";
import * as q from "../../lib/story-scripts";
import * as t from "../../lib/story-tail";
import * as p from "../../lib/story-parser";
import * as e from "../../lib/story-engine";
import {kvSet,kvGet} from "../../lib/kv-db";
import {loadBindingConfig,loadWorldBooks,saveBindingConfig,saveWorldBooks} from "../../lib/settings-storage";
const {replaceStoryMessages:seed,loadStoryMessages:read,deleteStoryMessagesFrom:cut,editStoryMessage:edit,deleteStoryMessage:del,createOrGetStorySession:session,pushStoryMessage:push,loadStorySessions:sessions}=s;
const row=(sessionId:string,id:string,createdAt="2026-12-31T16:00:00Z",rawContent="那一面紅磚牆")=>({sessionId,id,role:"assistant" as const,rawContent,storySummary:"紅磚牆",createdAt});
const sd=(id:string)=>sessions().find(x=>x.id===id)!;
const before="2027-01-01T00:10:00+08:00",later="2026-12-31T23:30:00Z";
test("對照 前次 R01–04 同分與跨會話刪除、重編摘要、最後一筆清空",()=>{
 seed("c",[row("c","c1"),row("c","c2")]);cut("c","c2");assert.deepEqual(read("c").map(m=>m.id),["c1"]);
 seed("d",[row("d","d1")]);seed("e",[row("e","e1")]);cut("e","d1");assert.equal(read("e").length,1);
 seed("f",[row("f","f1")]);edit("f1","街角有白榕");edit("f1","街角有白榕。");assert.doesNotMatch(c.currentSummary(read("f")[0]),/紅磚/);
 const z=session("check");const m=push({sessionId:z.id,role:"user",rawContent:"舊文字"});del(m.id);
 assert.equal(read(z.id).length,0);assert.ok(!sd(z.id).lastMessagePreview);
});
test("RY01 跨年與時差排錯",()=>{
 seed("tz",[row("tz","1",before),row("tz","2",later)]);assert.deepEqual(read("tz").map(m=>m.id),["1","2"]);
});
test("RY02 跨年刪除以下",()=>{
 seed("tz",[row("tz","1",before),row("tz","2",later)]);cut("tz","2");assert.deepEqual(read("tz").map(m=>m.id),["1"]);
});
test("RY03 時間軸摘要順序",()=>{
 const z=session("r3");seed(z.id,[row(z.id,"3a",before),row(z.id,"3b",later)]);
 assert.deepEqual(s.loadStoryProjectionEntries("r3").map(x=>x.timestamp),[before,later]);
});
test("RY04 清單實際較晚的應在前",()=>{
 const a=session("r4a"),b=session("r4b");s.updateStorySession(a.id,{updatedAt:before});s.updateStorySession(b.id,{updatedAt:later});
 assert.deepEqual(sessions().filter(x=>x.id===a.id||x.id===b.id).map(x=>x.id),[b.id,a.id]);
});
test("RY05 恢復原文後會話預覽",()=>{
 const z=session("r5");const m=push({sessionId:z.id,role:"assistant",rawContent:"最後一段"});del(m.id);seed(z.id,[m]);assert.equal(sd(z.id).lastMessagePreview,m.rawContent);
});
test("RY06 改成否定後不能繼續記為答應",()=>{
 const z=session("r6");const m=push({sessionId:z.id,role:"assistant",rawContent:"答應去海邊",storySummary:"答應去海邊"});
 edit(m.id,"沒答應去海邊");assert.match(s.loadStoryProjectionEntries("r6")[0].content,/沒答應/);
});
test("RY07 修改正文仍記舊承諾",()=>{
 const z=session("r7");const m=push({sessionId:z.id,role:"assistant",rawContent:"答應去海邊",fileOps:[{t:"add",id:"p",kind:"said",text:"答應去海邊"}]});
 edit(m.id,"拒絕去山上");assert.ok(!f.buildStoryFile(read(z.id)).some(x=>x.text==="答應去海邊"));
});
test("RY08 修改正文仍帶舊位置",()=>{
 const z=session("r8");const m=push({sessionId:z.id,role:"assistant",rawContent:"阿澈到機場",worldOps:[{t:"set",id:"p",kind:"person",who:"阿澈",to:"在哪",text:"機場"}]});
 edit(m.id,"阿澈到咖啡店");assert.ok(!w.buildStoryWorld(read(z.id)).items.some(x=>x.text==="機場"));
});
test("RY09 建組時去空白後是同一人",()=>{
 assert.throws(()=>s.createStoryGroup(["r9"," r9 "]),/至少需要/);
});
test("RY10 改群成員仍給移除的人看記憶",()=>{
 const g=s.createStoryGroup(["r10","r10b","r10c"]);const z=session("r10",{ownerType:"group",ownerId:g.id,participantIds:g.characterIds});
 s.updateStoryGroup(g.id,{characterIds:["r10","r10c"]});push({sessionId:z.id,role:"assistant",rawContent:"新進展",storySummary:"離開後的密碼"});
 assert.equal(s.loadStoryProjectionEntries("r10b").length,0);
});
test("RY11 64 字截掉半個表情",()=>{
 const z=session("r11");push({sessionId:z.id,role:"user",rawContent:"夜".repeat(63)+"🙂"});assert.ok(sd(z.id).lastMessagePreview?.isWellFormed());
});
test("RY12 自訂文風包含舊版片段",()=>{
 const text="以下是反例，請避免。貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡。以對話為主。";
 assert.equal(s.upgradeStoryProsePrompt(text),text);
});
test("RY13 首次使用刪掉每日方案又回來",()=>{
 const repo=s.loadStorySchemeRepository();kvSet("float_story_daily_scheme_added_v1","");
 s.saveStorySchemeRepository({...repo,proseStyleSchemes:repo.proseStyleSchemes.filter(x=>x.id!=="style-daily")});
 assert.equal(s.loadStorySchemeRepository().proseStyleSchemes.some(x=>x.id==="style-daily"),false);
});
test("對照 獨立劇情、手動收錄、時間門檻、主線不可誤刪",()=>{
 const z=session("r14",{branchId:"new",independentStory:true});seed(z.id,[row(z.id,"r14",later)]);
 assert.equal(s.loadStoryProjectionEntries("r14").length,0);s.updateStorySession(z.id,{includedInMemoryAt:new Date().toISOString()});
 assert.equal(s.loadStoryProjectionEntries("r14",{afterTimestamp:before}).length,1);
 assert.equal(s.loadStoryProjectionEntries("r14",{afterTimestamp:later}).length,0);
 const m=session("r14");s.deleteStorySessions([m.id]);assert.ok(sd(m.id));
});
const names={char:"明",user:"小晴"};
let seq=0;const uid=()=>String(++seq);
const op=(line:string,shown:any[]=[])=>f.parseStoryFileOps(line,shown,uid);
const files=(line:string)=>f.buildStoryFile([{role:"assistant",fileOps:op(line)}]);
const world=(block:string,shown:any[]=[])=>w.parseStoryWorldOps(block,shown,uid);
const turn=(worldOps:any[],createdAt=before,id=uid())=>({role:"assistant",id,worldOps,createdAt});
const result=(line:string)=>w.buildStoryWorld([turn(world(line))]);
const items=Array.from({length:12},(_,i)=>({id:String(i+1),kind:"said" as const,text:"約定"+(i+1)}));
test("RY14 負數檔案編號",()=>assert.equal(op("更新｜-1｜取消",items).length,0));
test("RY15 小數檔案編號",()=>assert.equal(op("更新｜1.2｜取消",items).length,0));
test("RY16 全形編號",()=>assert.equal(op("更新｜１｜取消",items).length,1));
test("RY17 承諾反向",()=>assert.equal(files("說過｜她答應週六去看海\n說過｜她沒答應週六去看海").length,2));
test("RY18 同職業不同人",()=>assert.equal(files("人物｜小山，二十歲的便利商店店員\n人物｜小雨，二十歲的便利商店店員").length,2));
test("RY19 第一次握手不等於牽手",()=>assert.notEqual(f.firstKey("握手致意"),f.firstKey("牽手")));
test("RY20 親家",()=>assert.notEqual(f.firstKey("見親家"),"親吻"));
test("RY21 搬行李",()=>assert.notEqual(f.firstKey("抱著旅行箱"),"擁抱"));
test("RY22 有幾天不等於提問",()=>assert.equal(f.asOpenQuestion("還有幾天就到週末了"),""));
test("RY23 新增相反秘密",()=>{
 const x=result("秘密｜我打算離開｜甲\n秘密｜我不打算離開｜乙").items;assert.deepEqual(x.map(i=>[i.who,i.text]),[["我打算離開","甲"],["我不打算離開","乙"]]);
});
test("RY24 小數點不是同一筆錢",()=>assert.equal(result("未了｜還款1.20元｜甲\n未了｜還款120元｜乙").items.length,2));
test("RY25 以符號區分的兩位角色",()=>assert.equal(result("人物｜月🌙｜在哪｜家\n人物｜月🌞｜在哪｜公司").items.length,2));
test("RY26 世界狀態負號",()=>assert.equal(world("結束｜-1",result("未了｜看書｜未完").items)[0]?.t,"check"));
test("RY27 結束欄帶有矛盾內容",()=>assert.equal(world("結束｜1｜先不要刪",result("未了｜看書｜未完").items)[0]?.t,"check"));
test("RY28 世界狀態全形數字",()=>assert.equal(world("更新｜１｜書店",result("場景｜地點｜公園").items)[0]?.t,"set"));
test("RY29 跨區編輯與新內容先後",()=>{
 const turns=[turn(world("場景｜地點｜機場"),later)];
 const edits=[{kind:"scene" as const,who:"地點",text:"公園",mine:true,id:"manual",at:before}];
 assert.equal(w.buildStoryWorld(turns,edits).items[0].text,"機場");
});
test("對照 手動刪除後完全相同的狀態未重現",()=>{
 const a=turn(world("場景｜地點｜機場"),"2026-01-01T00:00Z");
 const city=w.buildStoryWorld([a]).items[0];const b=turn(world("更新｜1｜公園",[city]),"2026-01-01T00:01Z");
 const current=w.buildStoryWorld([a,b]).items[0];const edits=w.removeStoryWorldItem([],current,"2026-01-01T00:02Z");
 const laterTurn=turn(world("更新｜1｜公園",[city]),"2026-01-01T00:03Z");
 assert.equal(w.buildStoryWorld([a,b,laterTurn],edits).items.length,0);
});
test("RY31 刪掉問題最初所在段落，已解問題復活",()=>{
 const item=files("未解｜鑰匙在哪？")[0];const edits=f.editStoryFileItem([],item,"我的鑰匙在哪裡？");
 const input={role:"assistant",fileOps:[{t:"add" as const,...item}]};
 const resolved={role:"assistant",fileOps:op("解開｜1",f.buildStoryFile([input],edits))};
 assert.equal(f.storyFileForPrompt(f.buildStoryFile([input,resolved],edits)).length,f.storyFileForPrompt(f.buildStoryFile([resolved],edits)).length);
});
test("RY32 手寫問題收到解開仍在",()=>{
 const edits=f.addStoryFileItem([],"open","鑰匙在哪？");const shown=f.buildStoryFile([],edits);
 const done={role:"assistant",fileOps:op("解開｜1",shown)};assert.equal(f.storyFileForPrompt(f.buildStoryFile([done],edits)).length,0);
});
test("RY33 更新被同義去重，原本兩版同時出現",()=>{
 const x=[{t:"add",id:"a",kind:"person",text:"王小雨，設計師"},{t:"add",id:"b",kind:"person",text:"王小雨，設計師"}];
 const all=f.buildStoryFile([{role:"assistant",fileOps:[...x,{t:"set",kind:"person",target:"b",text:"王小雨，畫家"}] as any}]);
 assert.equal(all.length,1);
});
test("對照 檔案與世界上限，編號 0，鎖定、同名與方向",()=>{
 for(const n of [0,1,12,13,24,25,40,41]){
  const ids=Array.from({length:n},(_,i)=>i);
  assert.equal(op(ids.map(i=>"說過｜約"+i).join("\n")).length,Math.min(n,12));
  assert.equal(world(ids.map(i=>"物品｜書"+i+"｜甲").join("\n")).length,Math.min(n,24));
  assert.equal(w.storyWorldForPrompt(ids.map(i=>({kind:"item",who:"書"+i,text:"家",id:"id"+i,turn:i}))).length,Math.min(n,40));
 }
 assert.equal(op("更新｜0｜誰",items).length,0);assert.equal(world("結束｜0",[])[0].t,"check");
 const state=result("人物｜雨（同事）｜在哪｜家\n人物｜雨（同學）｜在哪｜車站\n人物｜雨｜在哪｜美術館");
 assert.equal(state.checks.length,1);assert.equal(state.items.length,2);
 assert.equal(world("更新｜1｜台北",[{...state.items[0],locked:true}]).length,0);
 assert.equal(result("關係｜甲｜乙｜喜歡\n關係｜乙｜甲｜討厭").items.length,2);
});
test("RY30 刪掉原本的更新目標後再寫入",()=>{
 const a=turn(world("場景｜地點｜機場"),"2026-01-01T00:00Z");
 const city=w.buildStoryWorld([a]).items[0];
 const edits=w.removeStoryWorldItem([],city,"2026-01-01T00:02Z");
 const b=turn(world("更新｜1｜公園",[city]),"2026-01-01T00:03Z");
 assert.equal(w.buildStoryWorld([a,b],edits).items.length,0);
});
test("RY34 把取消的關鍵句截去",()=>{
 const content="前".repeat(90)+"原訂約會已取消"+"後".repeat(90);
 assert.match(c.keptWords({role:"user",content},"晴")!,/取消/);
});
test("RY35 遺漏場外指示",()=>{
 assert.equal(c.keptWords({role:"user",content:"（不要再讓角色靠近）"},"晴")?.includes("晴說"),false);
});
test("RY36 角色名把我改掉",()=>{
 const real=q.storyScriptPrompt({bookId:"mystery",answers:{doubt:"迴避視線"},pace:"slow"},{char:"忘我",user:"晴"});
 assert.ok(!real.includes("忘晴哪裡可疑"));
});
test("RY37 劇本輸入截斷半字",()=>assert.ok(q.cleanScriptAnswer("山".repeat(119)+"🌞").isWellFormed()));
test("RY38 暗號英文引號",()=>assert.deepEqual(c.fixedLines(['暗號是"山風吹過"']),["山風吹過"]));
test("RY39 影子名字留下控制字",()=>{
 const text=c.usedPhrasesNote({texts:["像明一樣安靜。"],names});assert.doesNotMatch(text,/\u0001/);
});
test("RY40 舊尾端漏掉半字",()=>assert.ok(c.storyTail("前面🙂"+"花".repeat(199)).isWellFormed()));
test("RY41 兩個空欄合在一起變有效",()=>assert.ok(t.isBlankStoryTail("時間｜無  地點｜無")));
test("RY42 只有圖示的情緒",()=>assert.equal(t.isBlankStoryTail("心情｜😭"),false));
test("RY43 一個時間的冒號不等於標籤",()=>assert.equal(t.isBlankStoryTail("12:--"),false));
const parse=(text:string,opts:any={})=>p.parseStoryResponse(text,[],{foldTags:"think,thinking,story_status,story_theater",...opts});
test("RY44 內文中的替換記號",()=>assert.ok(parse("<content>風</content><story_status>價格｜$$10</story_status>").renderedText.includes("$$10")));
test("RY45 自訂摘要與舊標籤相容",()=>assert.equal(parse("<content>風</content><summary>舊式摘要</summary>",{foldTags:"think,summary",summaryTag:"digest"}).summaryText,"舊式摘要"));
test("RY46 未關閉的思考欄",()=>assert.notEqual(parse("<think>構思<summary>假約定</summary>").summaryText,"假約定"));
test("RY47 附屬段落寫在思考前當正文",()=>{
 const out=f.extractStoryExtras("<content>故事</content><his_side>悄悄去買花</his_side><think>回頭整理</think>",{shown:[],canEnd:false,newId:uid});
 assert.equal(out.hisSide,"悄悄去買花");
});
test("RY48 世界狀態尾端漏關標籤吞掉摘要",()=>{
 const out=w.extractStoryWorld("<content>故事</content><story_world>場景｜地點｜街角<summary>歸家</summary>",{shown:[],finished:true,newId:uid});
 assert.ok(out.text.includes("歸家"));
});
test("RY49 兩段世界狀態",()=>{
 const raw="<story_world>場景｜地點｜公園</story_world><story_world>場景｜時間｜清晨</story_world>";
 assert.equal(w.extractStoryWorld(raw,{shown:[],finished:true,newId:uid}).worldOps?.length,2);
});
test("RY50 摘要受思考樣本影響",()=>assert.equal(c.storyProseOf("<think>參考<content>錯範例</content></think><content>真正正文</content>"),"真正正文"));
test("RY51 拆分正文與旁白的括號",()=>assert.ok(f.isStoryAside("（把那張（舊的）照片收起來）")));
test("RY52 先同意後取消在檔案只剩同意",()=>{
 const old=files("說過｜答應去看海")[0];
 const ed=f.editStoryFileItem([],old,"改成去看山");
 const later=f.buildStoryFile([{role:"assistant",fileOps:op("說過｜沒答應去看海")}],ed);
 assert.ok(later.some(x=>x.text.includes("沒答應")));
});
test("對照 三檔劇情結局臨界、隨機四項、換行空白、合法折疊及解析",()=>{
 for(const pace of q.STORY_PACES){
  const script={bookId:"historical",answers:{},pace:pace.id};const blank=Array.from({length:pace.minTurns-2},()=>({role:"assistant"}));
  assert.equal(f.storyCanEnd(blank,script),false);blank.push({role:"assistant"});assert.equal(f.storyCanEnd(blank,script),true);
  assert.equal(f.storyCanEnd([...blank,{role:"assistant",ending:{title:"結",text:"完"}}],script),false);
 }
 assert.equal(q.rollStoryDice(()=>0).length,4);assert.equal(q.cleanScriptAnswer(" \n -1.5 ０ 1,000  \n 🌞 \n"),"-1.5 ０ 1,000 🌞");
 assert.equal(t.isBlankStoryTail("地點｜無\n時間｜無"),true);
 assert.equal(parse("<think><summary>範例</summary></think><content>風</content><summary>真</summary>").summaryText,"真");
});
const current=(sessionId:string,rawContent:string,role="user",i=0)=>({...row(sessionId,uid(),new Date(Date.now()-(100-i)*1000).toISOString(),rawContent),storySummary:undefined,role} as s.StoryMessage);
const all=(ms:any[])=>ms.map(m=>m.content).join("\n");
const response="<content>他正等車。</content><summary>等車。</summary>";
async function generate(id:string,history:s.StoryMessage[],options:any={},output:any=response){
 setModel(()=>output);return e.generateStoryCompletion(id,history,{storyMemory:{independent:true},...options});
}
test("RY53 自訂範圍最近 10 則",async()=>{
 const {id}=newChar({},{skipSummarizedRaw:false,contextMessageLimit:10,contextRangeMigrated:true});
 const history=Array.from({length:11},(_,i)=>current("branch",i?"下一句"+i:"第十一則門牌","user",i));
 assert.equal(db.loadMemoryConfig().contextMessageLimit,10);
 const output=await generate(id,history);assert.equal(all(output.promptMessages).includes("第十一則門牌"),false);
});
test("RY54 聊天接入關閉但逐字稿還是送入",async()=>{
 const {id}=newChar();const output=await generate(id,[current("branch","【線上聊天 · 12月】\n我：隱藏門牌","system"),current("branch","你好")],{settings:{floatingPhoneInContext:false}});
 assert.equal(all(output.promptMessages).includes("隱藏門牌"),false);
});
test("RY55 系統失敗訊息被帶入下回",async()=>{
 const {id}=newChar();const output=await generate(id,[current("fail","服務端錯誤代碼雨果","system"),current("fail","你好")]);
 assert.equal(all(output.promptMessages).includes("錯誤代碼雨果"),false);
});
test("RY56 獨立劇本沿用小手機私聊",async()=>{
 const {id}=newChar();const output=await generate(id,[current("script","開始")],{settings:{floatingPhoneInContext:true},script:{bookId:"historical",answers:{},pace:"slow"},floatingChatContext:"私密聯絡代碼789"});
 assert.equal(all(output.promptMessages).includes("私密聯絡代碼789"),false);
});
test("RY57 只有狀態原文的回覆露出秘密",async()=>{
 const {id}=newChar();const out=await generate(id,[current("case","早安")],{world:{}},
 "<story_world>秘密｜隔壁老張有鑰匙｜李伯</story_world>");
 assert.ok(!out.renderedText.includes("老張有鑰匙"));
});
test("RY58 輸出摘要只有內文空白",async()=>{
 const {id}=newChar();const out=await generate(id,[current("case","早安")],{},"<summary>模型沒有寫過的約會</summary>");
 assert.ok(!out.storySummary||out.renderedText.trim());
});
test("RY59 中斷在小劇場",async()=>{
 const {id}=newChar();const out=await generate(id,[current("case","早安")],{},{truncated:"<content>雨停了。</content><story_theater>驚喜藏在橋下"});
 const next=await generate(id,[current("case",out.rawText,"assistant"),current("case","然後")]);
 assert.equal(all(next.promptMessages).includes("驚喜藏在橋下"),false);
});
test("RY60 改稿後摘要在下一輪原文回流",async()=>{
 const {id}=newChar(),z=session(id);const m=push({sessionId:z.id,role:"assistant",rawContent:"<content>在紅磚牆邊相遇</content><summary>在紅磚牆邊相遇</summary>",storySummary:"在紅磚牆邊相遇"});
 edit(m.id,"<content>在樹下相遇</content><summary>在紅磚牆邊相遇</summary>");
 assert.ok(read(z.id)[0].summaryStale);const next=await generate(id,[...read(z.id),current(z.id,"然後")]);
 assert.equal(all(next.promptMessages).includes("紅磚牆"),false);
});
test("RY61 預覽漏掉已打開的懸浮聊天",async()=>{
 const {id}=newChar(),z=session(id,{branchId:"b",independentStory:true});const settings={floatingPhoneInContext:true,floatingPhoneEnabled:true};
 s.updateStorySession(z.id,{settings});const h=[current(z.id,"繼續")];
 const out=await generate(id,h,{settings,floatingChatContext:"暗號深秋"});const preview=await e.previewStoryPromptPayload(id,h);
 assert.ok(all(out.promptMessages).includes("暗號深秋"));assert.ok(all(preview.messages).includes("暗號深秋"));
});
test("RY62 同段重複狀態",()=>{
 const raw="<story_status>舊地點</story_status>\n<story_status>新地點</story_status>";
 assert.ok(!e.keepLatestStoryStatus([{role:"assistant",content:raw}])[0].content.includes("舊地點"));
});
test("RY63 回覆中被截斷的思考內容下回重送",async()=>{
 const {id}=newChar();const next=await generate(id,[current("case","<think>把假對白偷偷記下","assistant"),current("case","然後")]);
 assert.equal(all(next.promptMessages).includes("把假對白偷偷記下"),false);
});
import {loadCharacters,saveCharacters} from "../../lib/character-storage";
function worldCase(){
 const {id}=newChar({name:"天海遙",persona:"總把船票夾在字典裡"},{contextMessageLimit:10,contextRangeMigrated:true});
 const base={uid:1,key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:false,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100};
 saveWorldBooks([{id:"ry",name:"劇情書",entries:[
 {...base,constant:true},{...base,uid:2,key:"靜海",content:"石階往碼頭",scanDepth:1},{...base,uid:3,key:"靜海",disable:true,content:"停用花園"},
 {...base,uid:4,key:"天海遙",content:"未設深度的姓氏規則"},{...base,uid:5,key:"天海遙",content:"深度一的姓氏規則",scanDepth:1},
 {...base,uid:6,key:"雪塔",content:"雪塔指向北方"}]}] as any);
 const b=loadBindingConfig();b.globalDefaults={...b.globalDefaults,worldBookIds:["ry"]};saveBindingConfig(b);
 return id;
}
async function wire(id:string,h:s.StoryMessage[],opts:any={}){
 const old=globalThis.fetch;let request:any;
 globalThis.fetch=async(url,init)=>{request=JSON.parse(String(init?.body));return old(url,init)};
 try{await generate(id,h,opts);return all(request.messages)}finally{globalThis.fetch=old}
}
test("對照 送給模型的角色卡與常駐、停用、深度一、前後空白、同名另一人",async()=>{
 const id=worldCase();const [main]=loadCharacters();const other={...main,id:"other",persona:"鷺鷥的畫像"};
 saveCharacters([main,other]);const h=[current("h","　靜海 \n")];
 const sent=await wire(id,h);for(const line of ["總把船票夾在字典裡","藍莓格子襯衫","石階往碼頭"])assert.equal(sent.split(line).length,2,line);
 assert.doesNotMatch(sent,/停用花園|鷺鷥的畫像/);assert.ok(!(await wire(id,[...h,current("h","早安")])).includes("石階往碼頭"));
 const multi=await wire(id,h,{participantIds:[id,other.id]});assert.ok(multi.includes("鷺鷥的畫像"));
 assert.match(await wire(id,h,{settings:{minChars:-1,maxChars:0}}),/禁止少於 50 字.*最多 50 字/);
 assert.match(await wire(id,h,{settings:{minChars:10001,maxChars:10002}}),/禁止少於 10000 字.*最多 10000 字/);
});
test("RY110 世界書名字命中看是否有深度",async()=>{
 const id=worldCase();const sent=await wire(id,[current("h","<content>早安</content>","assistant")]);
 assert.ok(sent.includes("深度一的姓氏規則"));assert.ok(sent.includes("未設深度的姓氏規則"));
});
test("RY111 劇情的思考標籤有屬性會觸發世界書",async()=>{
 const id=worldCase();const sent=await wire(id,[current("h",'<think lang="zh">雪塔</think><content>窗邊</content>',"assistant"),current("h","然後")]);
 assert.equal(sent.includes("雪塔指向北方"),false);
});
test("對照 標準排除欄未經接續提醒重現",async()=>{
 const id=worldCase();const sent=await wire(id,[current("h","<content>他說了晚安。<private>私藏一句古詩。</private></content>","assistant"),current("h","繼續")],{sessionContextExcludedTags:"private"});
 assert.equal(sent.includes("私藏一句古詩"),false);
});
test("RY112 次要角色有性格就讀不到角色卡",async()=>{
 const id=worldCase();const [main]=loadCharacters();const other={...main,id:"other",name:"雪",persona:"雪完全不懂英文",personality:"文靜"};
 saveCharacters([main,other]);const sent=await wire(id,[current("h","早安")],{participantIds:[id,other.id]});
 assert.ok(sent.includes("文靜"));assert.ok(sent.includes("雪完全不懂英文"));
});
test("RY113 停用小劇場進上下文，仍能經世界書觸發內容",async()=>{
 const id=worldCase();const sent=await wire(id,[current("h",'<content>天亮了</content><story_theater title="插曲">雪塔</story_theater>',"assistant"),current("h","繼續")]);
 assert.equal(sent.includes("雪塔指向北方"),false);
});

test("RX01 省略整數的小數編號",()=>assert.equal(op("更新｜.1｜取消",items).length,0));
test("RX02 全形小數編號",()=>assert.equal(op("更新｜．１｜取消",items).length,0));
test("RX03 否定指令不能變成更新",()=>assert.equal(op("更新｜不要改1｜取消",items).length,0));
test("RX04 全形日期只有時間",()=>assert.equal(files("日子｜１２月３１日").length,0));
test("RX05 還沒答應和答應",()=>assert.equal(files("說過｜他還沒答應週六去看海\n說過｜他答應週六去看海").length,2));
test("RX06 氣溫負號",()=>assert.equal(f.sameStoryThing("室外溫度為-10度","室外溫度為10度"),false));
test("RX07 半形日期無事件",()=>assert.equal(files("日子｜12月31日").length,0));
test("RX08 雙重思考第二段未結尾",()=>assert.notEqual(parse("<think>前言</think><think>考慮<summary>舊地址</summary>").summaryText,"舊地址"));
test("RX09 世界項目小數結束",()=>assert.equal(world("結束｜.1",result("未了｜借錢｜一百").items).some((x:any)=>x.t==="done"||x.t==="end"),false));
test("RX10 全形數字正常使用",()=>assert.equal(op("更新｜第１條｜取消",items).length,1));
