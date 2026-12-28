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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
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
  const source=readFileSync("components/chat/"+file,"utf8");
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
import {newChar} from "../memory/helpers/memory-kit";
import {localFn} from "./extract";
import {loadCharacters,saveCharacters} from "../../lib/character-storage";
import * as db from "../../lib/chat-storage";
import * as admin from "../../lib/group-admin";
import * as topic from "../../lib/group-topic-boxes";
import {presenceIn,noteMemberChange,sawTopic} from "../../lib/group-membership";
import {parseGroupChatResponse,groupTopicLines,buildEditableGroupRoundText} from "../../lib/group-chat-engine";
import {appendChatOfflineTurn,loadChatOfflineProjectionEntries} from "../../lib/chat-offline-storage";
import {findMemberGroupByName} from "../../lib/group-action-target";
import {buildMemberPrivateSection} from "../../lib/group-private-gap";
import {isGroupContinuation,buildGroupContinuationPrompt} from "../../lib/group-continue";
const base=Date.parse("2024-02-29T23:50:00+08:00");
const at=(i:number)=>new Date(base+i*60000).toISOString();
const group=(names=["甲","乙"])=>{
 const {id}=newChar({name:names[0]});const c=loadCharacters()[0];
 const members=names.map((name,i)=>({...c,name,id:i?id+"-"+i:id}));
 saveCharacters(members);const ids=members.map(c=>c.id);const g=db.createGroupSession("測試",ids);
 return {g,ids,members};
};
test("對照 完整群名與成員須同時吻合，兩個同名群不自動選",()=>{
 const g={id:"g",groupName:"第 １ 群",isGroup:true,participantIds:["a"]};
 assert.equal(findMemberGroupByName([g],"a","「第 1 群」"),g);
 assert.equal(findMemberGroupByName([g],"b","第 1 群"),null);
 assert.equal(findMemberGroupByName([g,{...g,id:"g2"}],"a","第 1 群"),null);
});
test("G06 管理動作遇到同名成員應拒絕猜測",()=>{
 const {g}=group(["同名","同名"]);assert.equal(admin.resolveGroupMemberKeyByName(g,"同名","我"),null);
});
test("G07 沒有這個角色也不能邀請",()=>{
 const {g}=group();assert.equal(admin.canGroupAdminAct(g,"self","invite","gone"),false);
});
test("G08 兩個舊畫面各邀一位不能蓋掉已經加進來的",()=>{
 const {g,ids}=group(["甲","乙","丙","丁"]);const s={...g,participantIds:ids.slice(0,2)};
 db.saveChatSessions([s]);const a=structuredClone(s),b=structuredClone(s);
 admin.applyGroupAdminAction(a,"invite","self",ids[2]);admin.applyGroupAdminAction(b,"invite","self",ids[3]);
 assert.deepEqual(db.loadChatSessions()[0].participantIds,ids);
});
test("對照 禁言截止的那一刻就能說話，之前一毫秒還不能說",()=>{
 const {g}=group();g.groupMutes={self:at(0)};assert.equal(admin.isGroupMuted(g,"self",base),false);
 assert.equal(admin.isGroupMuted(g,"self",base-1),true);
});
test("G09 跨時區比較加入時間，不把入群後的話擋掉",()=>{
 const present=presenceIn({memberChanges:[{id:"a",at:"2025-01-01T00:00:00+08:00",type:"join"}]},[],"a","甲");
 assert.equal(present("2024-12-31T17:00:00.000Z"),true);
});
test("G10 保留 200 筆變動不能讓晚進群的人看到入群前內容",()=>{
 const s:any={participantIds:["a"],memberChanges:[{id:"a",type:"join",at:at(1)}]};
 for(let i=2;i<=201;i++){
  const add=i%2===0;s.memberChanges=noteMemberChange(s,"b",add?"join":"leave",at(i));s.participantIds=add?["a","b"]:["a"];
 }
 assert.equal(s.memberChanges.length,200);assert.equal(presenceIn(s,[],"a","甲")(at(0)),false);
});
test("對照 中間退群再回來不能得到整盒話題",()=>{
 const {g,ids:[a]}=group();g.memberChanges=[{id:a,type:"leave",at:at(1)},{id:a,type:"join",at:at(2)}];
 assert.equal(sawTopic(g,a,"甲",{from:at(0),to:at(3)}),false);
});
function offline(names:string[],allowed:string){
 const {g,ids}=group(names);
 appendChatOfflineTurn({sessionId:g.id,userContent:"開始",assistantContent:"散會",summary:"散會",summaryTag:"summary",
  rawText:'<summary_private 知道的人="'+allowed+'">測試密語</summary_private>'});
 return ids.map(id=>loadChatOfflineProjectionEntries(id).some(e=>e.content.includes("測試密語")));
}
test("對照 一般姓名與分隔符號只讓指定者收到私下摘要",()=>assert.deepEqual(offline(["甲","乙","丙"],"甲、乙"),[true,true,false]));
test("G11 姓名中的和不是分隔符號，私下摘要不能分送給另兩人",()=>{
 assert.deepEqual(offline(["宇和明","宇","明"],"宇和明"),[true,false,false]);
});
test("G12 群員同名不該讓兩個人一起收到單人私密摘要",()=>{
 assert.equal(offline(["小夏","小夏"],"小夏").filter(Boolean).length,0);
});
const parse=(s:string)=>parseGroupChatResponse(s,new Map([["甲","a"],["乙","b"]]),"小夏");
test("對照 已知全形標頭、普通冒號、使用者和離群者",()=>{
 assert.deepEqual(parse("【甲】：早\n[離群]: 不收\n小夏：別代言\n乙：安").map(x=>x.responseText),["早","安"]);
});
test("G13 全形的離群者發言不能黏到上一個人",()=>assert.deepEqual(parse("[甲]: 早\n【離群】：不同意").map(x=>x.responseText),["早"]));
test("G14 空白回覆不能被配給第一個成員",()=>assert.deepEqual(parse(" \n  "),[]));
test("對照 編輯回覆不能留下已能解析的簡體動作指令",()=>{
 assert.doesNotMatch(buildEditableGroupRoundText(parse('[甲]: 好\n[甲执行动作:示例({})]')),/执行动作/);
});
test("G16 未讀就收回的新話不該阻止成員自己續聊",()=>{
 const h:any=[{role:"assistant",createdAt:at(0)},{role:"user",createdAt:at(1),isRetracted:true,retractedUnseen:true}];
 assert.equal(isGroupContinuation(h),true);
});
test("對照 59 分鐘接著聊，剛好一小時重新開口，跨閏日／月",()=>{
 const run=(i:number)=>buildGroupContinuationPrompt({userName:"我",now:new Date(base+i*60000),history:[{role:"assistant",createdAt:at(0)}]});
 assert.match(run(59),/接著往下聊/);assert.match(run(60),/重新開口/);
});
test("G17 未來的私聊不能說成剛聊過",()=>{
 assert.doesNotMatch(buildMemberPrivateSection({userName:"我",entries:[],lastAt:base+86400000,nowMs:base}),/剛私聊過/);
});
const lines=(n:number)=>Array.from({length:n},(_,i)=>({id:"m"+i,at:at(i),text:"第"+i+"句"}));
const box=(id="b",to=at(0))=>({id,from:to,to,title:"標題",summary:"社團聚會",tags:[],count:1,createdAt:to});
test("對照 40 則以外自動 100、手動 10、每批至多 150、最多保留 60 盒",()=>{
 assert.deepEqual([0,1,139,140,191].map(n=>topic.nextTopicBatch(lines(n),undefined).length),[0,0,0,100,150]);
 assert.deepEqual([49,50].map(n=>topic.nextTopicBatch(lines(n),undefined,{manual:true}).length),[0,10]);
 assert.equal(topic.capTopicBoxes(lines(61).map(l=>box(l.id,l.at))).length,60);
});
test("G18 同一毫秒跨分批邊界，不能漏掉下一筆",()=>{
 const list=lines(191);list[150].at=list[149].at;
 const first=topic.nextTopicBatch(list,at(-1));assert.equal(first.length,150);
 assert.deepEqual(topic.pendingTopicLines(list,first.at(-1)!.at).map(l=>l.id),["m150"]);
});
test("G19 首次手動補舊批時不能重複整理同毫秒的另一筆",()=>{
 const list=lines(191);list[1].at=list[0].at;
 const plan=topic.planTopicBatch(list,{boxes:[]})!;
 const next=topic.planTopicBatch(list,plan.apply({boxes:[]}),true)!;
 assert.deepEqual(next.batch.map(l=>l.id),["m0"]);
});
test("G20 話題保留排序應按實際時刻跨年比較",()=>{
 assert.equal(topic.capTopicBoxes([box("早","2025-01-01T00:00:00+08:00"),box("晚","2024-12-31T17:00:00Z")],1)[0].id,"晚");
});
test("G21 成員回憶不能補入明天的群話題",()=>{
 assert.equal(topic.memberTopicLines([{groupName:"群",boxes:[box("未來",at(1440))]}],"",base),"");
});
test("G22 摘要是物件時不該變成成功的話題盒",()=>{
 assert.equal(topic.parseTopicBoxes('[{"summary":{}}]',lines(100),base,()=>"id"),null);
});
test("G23 話題摘要 300 字切點不能截半顆表情",()=>{
 const x=topic.parseTopicBoxes(JSON.stringify([{summary:"字".repeat(299)+"😀"}]),lines(100),base,()=>"id");
 assert.equal(x![0].summary.isWellFormed(),true);
});
test("G24 群聊公共話題的素材不該含角色內心原文",()=>{
 const {g,ids}=group();const msg:any={id:"priv",sessionId:g.id,content:"晚安[內心:測試密語]",role:"assistant",senderCharacterId:ids[0],createdAt:at(0)};
 assert.doesNotMatch(groupTopicLines([msg],ids,"我")[0].text,/測試密語/);
});
import {prepareGroupShortTermContext} from "../../lib/short-term-assembler";
import {assembleGroupPromptPayload} from "../../lib/llm-prompt-assembler";
test("G15 共用群聊時間線不應因順序改變就露出某成員的私下摘要",()=>{
 const {g,ids}=group();
 appendChatOfflineTurn({sessionId:g.id,userContent:"開始",assistantContent:"散會",summary:"散會",summaryTag:"summary",
  rawText:'<summary_private 知道的人="乙">黑色雨傘私語</summary_private>'});
 const timeline=(a:string[])=>prepareGroupShortTermContext(a,[],{excludeGroupSessionId:g.id,currentGroupSessionId:g.id,userName:"我"}).wbActivationContext;
 const x=timeline(ids),y=timeline([...ids].reverse());
 if(!x.includes("散會")||!y.includes("散會"))throw Error("fixture");
 assert.deepEqual([x.includes("黑色雨傘私語"),y.includes("黑色雨傘私語")],[false,false]);
});
test("G31 群提示近期區塊末筆有正文時不應重複",()=>{
 const {members}=group();const payload=assembleGroupPromptPayload({members:members.map(character=>({character,worldBooks:[]})),
  memberNames:"甲、乙",userName:"我",groupName:"測試",history:[],regexes:[],preset:{prompts:[{identifier:"shortTermMemory",role:"system",enabled:true,marker:true,content:""}]},
  recentBlocks:[{tag:"recent_events",content:"獨立測試字樣"}]} as any);
 assert.equal(JSON.stringify(payload).split("獨立測試字樣").length-1,1);
});
test("G32 新增群成員時另一畫面已刪角色，不能送出不存在的成員",()=>{
 const {members,ids}=group();let list=members,created:string[][]=[];
 const view=mount("group-create-modal.tsx","GroupCreateModal",{
  "@/lib/chat-storage":{loadChatContacts:()=>ids.map(characterId=>({characterId}))},"@/lib/character-storage":{loadCharacters:()=>list},
  "@/lib/character-view":{orderCharacters:(xs:any)=>xs}}, {});
 const show=()=>view.render({onCreate:(_:string,x:string[])=>created.push(x)});
 for(const n of show().filter(n=>n.props.className==="chat-contact-item"))n.props.onClick();
 show().find(n=>n.type==="button"&&n.props.className.includes("success")).props.onClick();
 list=members.slice(0,1);const make=show().find(n=>n.props.children==="建立");if(make&&!make.props.disabled)make.props.onClick();
 assert.deepEqual(created,[]);
});
test("G33 建群未填名且圍觀時，連按兩次建立只能送一次",()=>{
 const {members,ids}=group();const created:any[]=[];
 const view=mount("group-create-modal.tsx","GroupCreateModal",{
  "@/lib/chat-storage":{loadChatContacts:()=>ids.map(characterId=>({characterId}))},"@/lib/character-storage":{loadCharacters:()=>members},
  "@/lib/character-view":{orderCharacters:(xs:any)=>xs}}, {});
 const show=()=>view.render({onCreate:(name:string)=>created.push(name)});
 for(const n of show().filter(n=>n.props.className==="chat-contact-item"))n.props.onClick();
 show().find(n=>n.type==="button"&&n.props.className.includes("success")).props.onClick();
 show().find(n=>n.props.type==="checkbox").props.onChange({target:{checked:true}});
 const make=show().find(n=>n.props.children==="建立").props.onClick;make();make();assert.deepEqual(created,["甲、乙"]);
});
import * as extras from "../../lib/group-extras";
const extra=(i:number)=>({id:"extra_"+i,name:"路"+i,intro:""});
function editor(){
 const {g}=group();g.groupExtras=[extra(1),extra(2)];let ready:any;
 const view=mount("group-extras-section.tsx","GroupExtrasSection",{"@/lib/group-extras":extras,"@/lib/chat-storage":db},{});
 const show=()=>view.render({session:g,pickAvatar:()=>new Promise(resolve=>ready=resolve)});
 const edit=()=>show().find(n=>n.type==="button"&&n.props.style?.paddingLeft===72).props.onClick();
 const start=()=>show().find(n=>n.props.type==="file").props.onChange({target:{files:[{}]}});
 const image=()=>show().find(n=>n.props.className==="group-extra-face").props.children.props.src;
 return {show,edit,start,finish:(s:string)=>ready(s),image};
}
test("G34 路人甲的舊照片不能貼到剛打開的乙",async()=>{
 const e=editor();e.edit();const wait=e.start();e.edit();e.finish("甲的頭像");await wait;assert.equal(e.image(),undefined);
});
test("G35 路人頭像兩次選圖應以最後一次為準",async()=>{
 // 分開保留每個讀檔完成函式，讓第二張先回來
 const {g}=group();g.groupExtras=[extra(1)];const replies:Function[]=[];
 const view=mount("group-extras-section.tsx","GroupExtrasSection",{"@/lib/group-extras":extras,"@/lib/chat-storage":db},{});
 const show=()=>view.render({session:g,pickAvatar:()=>new Promise(resolve=>replies.push(resolve))});
 show().find(n=>n.props.style?.paddingLeft===72).props.onClick();
 const start=()=>show().find(n=>n.props.type==="file").props.onChange({target:{files:[{}]}});
 const a=start(),b=start();replies[1]("二");await b;replies[0]("一");await a;
 assert.equal(show().find(n=>n.props.className==="group-extra-face").props.children.props.src,"二");
});
test("G36 等生成時被補到八個路人，新增數應等於真正新增數",async()=>{
 const {g}=group();g.groupExtras=Array.from({length:7},(_,i)=>extra(i));
 let saved=[structuredClone(g)],finish:any;
 const mod=unit("lib/group-extras.ts",{
  "./chat-storage":{loadChatSessions:()=>saved,saveChatSessions:(s:any)=>saved=s},"./character-storage":{loadCharacters:()=>[]},
  "./settings-storage":{resolveBinding:()=>({apiConfigId:"x"}),loadApiConfigs:()=>[{id:"x"}],loadBindingConfig:()=>({}),resolveUserIdentity:()=>null},
  "./hidden-blocks":{isHiddenBlockName:()=>false},"./tone-rule":{toneRule:()=>""},"./api-helpers":{simpleLLMCall:()=>new Promise(r=>finish=r)}});
 const r=mod.suggestGroupExtras(g);saved[0].groupExtras!.push(extra(7));finish({content:"旅人｜住附近"});
 assert.equal((await r).added,saved[0].groupExtras!.filter(x=>x.name==="旅人").length);
});
test("對照 路人空白和同名被拒，0 和全形數字可作名稱",()=>{
 const {g}=group();for(const s of [" ","甲","  乙\n"])assert.ok(extras.extraNameProblem(s,g));
 for(const s of ["0","１２","1,000","-1","0.5","😀"])assert.equal(extras.extraNameProblem(s,g),null);
});
test("G37 睡覺的成員不應因明天的時間戳被判還醒著",()=>{
 const m=unit("lib/group-now.ts",{"./char-routine":{getRoutineState:()=>({kind:"sleep"})}});
 assert.doesNotMatch(m.describeMemberNow({routine:{},timeZone:"Asia/Taipei"},new Date(base),base+86400000),/還醒著/);
});
test("G38 已刪群聊後晚回的記憶載入不能繼續存新群話題",async()=>{
 const {g,ids:[a]}=group();let present=true;const calls:any[]=[];
 const mod=unit("lib/group-topic-share-runner.ts",{
  "./memory-storage":{loadMemoryConfig:()=>({}),loadMemoryEntriesByType:async()=>{present=false;return []},saveMemoryEntry:async(e:any)=>{calls.push(e);return true}},
  "./chat-storage":{loadChatSessions:()=>present?[g]:[]},"./character-storage":{loadCharacters},
  "./memory-links":{addLinks(){},buildAutoLinks:()=>[]},"./gone":{isCharacterGone:()=>false},
  "./group-membership":{sawTopic},"./memory-busy":{isMemoryBusy:()=>false},"./group-topic-boxes":{markTopicsShared(){}},
  "./group-topic-share":await import("../../lib/group-topic-share")});
 await mod.shareTopicsToMembers({id:g.id,name:"測試"},[a],[box()]);assert.equal(calls.length,0);
});
import {stripStateAndInnerForPrompt} from "../../lib/prompt-sanitizer";
import * as actions from "../../lib/action-parser";
import * as aborts from "../../lib/abort-utils";
import * as calls from "../../lib/tool-executor";
function after(count=12,quiet=10){
 const clock=Date.parse("2025-01-01T00:03:00+08:00"),last=clock-quiet*60000;
 const history=Array.from({length:count},(_,i)=>({id:"m"+i,role:i<2?"user":"assistant",senderCharacterId:i<2?undefined:"a",
  createdAt:new Date(last-(count-1-i)*60000).toISOString(),content:"群聊"+i,sessionId:"g"}));
 const direct:any[]=[];const g:any={id:"g",isGroup:true,participantIds:["a","b"],updatedAt:new Date(last).toISOString()};
 let raw="",shared="";const mod=unit("lib/group-aftertalk.ts",{
  "./auto-api-pause":{isAutoApiPaused:()=>false},"./char-presence":{getPresence:()=>null},
  "./character-storage":{loadCharacters:()=>[{id:"a",name:"甲"}]},
  "./chat-storage":{getActiveChatSessionId:()=>null,loadAllFollowUpSchedules:()=>[],loadChatMessages:(id:string,n:number)=>id==="g"?history:direct.slice(-n),
   loadChatSessions:()=>[g,{id:"s",contactId:"a"}]},
  "./prompt-sanitizer":{stripStateAndInnerForPrompt},"./generation-runs":{isGenerationRunning:()=>false},
  "./gone":{isCharacterGone:()=>false},"./group-extras":extras,"./group-membership":{presenceIn},
  "./kv-db":{kvGet:()=>raw,kvSet:(_:string,v:string)=>raw=v,registerKvMigration(){}},
  "./proactive-timing":{characterRestingAt:()=>false},"./push-client":{isWithinPushQuietHours:()=>false},
  "./settings-storage":{loadApiConfigs:()=>[{id:"x"}],resolveBinding:()=>({apiConfigId:"x"}),loadBindingConfig:()=>({}),resolveUserIdentity:()=>({name:"我"})},
  "./group-chat-engine":{groupTopicLines}
 },{window:{localStorage:{getItem:()=>shared,setItem:(_:string,s:string)=>shared=s}}});
 mod.setAftertalkOn("a",true);
 return {mod,clock,history,direct,g,plan:()=>mod.planAftertalk(clock)};
}
test("對照 群後私訊含 10 分和 3 小時，11 句不排，圍觀不排，當日滿額不排",()=>{
 assert.deepEqual([9,10,180,181].map(n=>!!after(12,n).plan()),[false,true,true,false]);
 assert.equal(after(11).plan(),null);const x=after();x.g.isSpectator=true;assert.equal(x.plan(),null);
 x.g.isSpectator=false;x.mod.setAftertalkCap(1);x.mod.markAftertalkUsed({groupId:"另一群",characterId:"a",at:x.clock});assert.equal(x.plan(),null);
});
test("對照 收回使公開只剩十一句，群後私訊取消",async()=>{
 const x=after(),p=x.plan();Object.assign(x.history[3],{isRetracted:true});assert.equal(await x.mod.aftertalkPromptFor(p,x.clock),"");
});
test("G39 跨年零點沒有新群話題，不能重用剛才同一段",()=>{
 const x=after(12,20);x.mod.markAftertalkUsed({groupId:"g",characterId:"a",at:x.clock-4*60000});assert.equal(x.plan(),null);
});
test("G40 排定後改為旁觀，送出前要重新核對",async()=>{
 const x=after(),p=x.plan();const wait=x.mod.aftertalkPromptFor(p,x.clock);x.g.isSpectator=true;assert.equal(await wait,"");
});
test("G41 排定後關閉角色的群後私訊，送出前要停",async()=>{
 const x=after(),p=x.plan();const wait=x.mod.aftertalkPromptFor(p,x.clock);x.mod.setAftertalkOn("a",false);assert.equal(await wait,"");
});
test("G42 私聊最後仍欠使用者回覆，不能被 40 筆系統列遮掉",()=>{
 const x=after();x.direct.push({role:"user",content:"你在嗎",createdAt:at(0)},...Array.from({length:40},()=>({role:"system",content:"通知"})));
 assert.equal(x.plan(),null);
});
test("G43 同一段的名額不能被只有內心的空公開訊息湊滿",()=>{
 const x=after();x.history[3].content="[內心]我沒說話[/內心]";assert.equal(x.plan(),null);
});
test("G44 群後私訊載入模組時，剛收回的內容不能留在提示裡",async()=>{
 const x=after(13);x.history[4].content="不可見";
 const wait=x.mod.aftertalkPromptFor(x.plan(),x.clock);
 x.history[4]={...x.history[4],isRetracted:true} as any;
 assert.doesNotMatch(await wait,/不可見/);
});
const enginePath="lib/group-chat-engine.ts";
function engine(text:string,mods:any={}){
 const executed:string[]=[],dispatched:any[]=[];
 const names=new Map([["甲","a"],["乙","b"]]);let turns=0;
 const fn=localFn(enginePath,"generateGroupChatCompletion",{
  buildGroupChatPromptMessages:async()=>({llmMessages:[],config:{},nameToId:names,memberNames:[...names.keys()],enabledTools:[],userName:"我",appTags:["group_chat","text"]}),
  loadCharacters:()=>[],extrasTalk:()=>false,nativeToolProtocolForConfig:()=>false,isSessionStreamingEnabled:()=>false,
  sendLLMRequest:async()=>turns++===0?text:"[甲]: 完成",stripPresetTexts:(s:string)=>s,
  parseToolFetches:calls.parseToolFetches,parseToolCalls:calls.parseToolCalls,stripStateAndInnerForPrompt,
  throwIfAborted:aborts.throwIfAborted,parseGroupChatResponse,onlyExtraWords:extras.onlyExtraWords,
  parseActionTags:actions.parseActionTags,dispatchActions:async(a:any)=>dispatched.push(a),
  resolveGroupToolActor:localFn(enginePath,"resolveGroupToolActor"),attachGroupToolActor:localFn(enginePath,"attachGroupToolActor"),
  executeToolCalls:async([c]:any[])=>{executed.push(c.name);return [{...c,success:true,data:"完成"}]},
  formatToolResults:calls.formatToolResults,createToolExecutionId:()=>"id",...mods
 });
 return {run:(o:any={})=>fn({id:"g",isGroup:true,participantIds:["a","b"]},[],{},{skipMemorySummarization:true,...o}),executed,dispatched};
}
const directive='[甲執行動作:假動作({})]';
test("對照 群裡不存在的執行角色不分派",async()=>{
 const e=engine(directive.replace("甲","丙"));await e.run();assert.deepEqual(e.executed,[]);
});
test("G45 群聊關閉工具時不能分派文字動作",async()=>{
 const e=engine(directive);await e.run({disableTools:true});assert.deepEqual(e.executed,[]);
});
test("G46 群員只在內心想過的動作不能真的交給執行器",async()=>{
 const e=engine("[甲]: 先不用\n[內心]"+directive+"[/內心]");await e.run();assert.deepEqual(e.executed,[]);
});
test("G47 群摘要途中收回原文，回來後不能照舊寫入話題",async()=>{
 const {g,ids}=group();const msgs=lines(140).map((l,i)=>db.pushChatMessage({role:"user",content:i===0?"即將收回":"早",sessionId:g.id,createdAt:l.at}));
 const run=localFn(enginePath,"runGroupTopicBoxes",{
  ...topic,resolveAuxiliaryApiConfig:()=>({}),loadChatMessages:db.loadChatMessages,loadChatSessions:db.loadChatSessions,
  existingChatMessageIds:db.existingChatMessageIds,groupTopicLines,loadMemoryConfig:()=>({autoSummarizeEnabled:false}),
  simpleLLMCall:async(_:any,p:any)=>{if(!p[0].content.includes("即將收回"))throw Error("fixture");
   db.retractChatMessage(msgs[0].id);return {content:'[{"title":"測試","summary":"即將收回"}]'}}
 });
 const result=await run(g,"我");if(result.error||!db.loadChatMessages(g.id).find(m=>m.id===msgs[0].id)?.isRetracted)throw Error("fixture");
 assert.equal(topic.loadGroupTopics(g.id).boxes.length,0);
});
test("對照 同群忙碌、斷線、重讀、失敗冷卻到期",async()=>{
 const id=group().g.id;let n=0,clock=base,stop:any;
 const run=()=>topic.runGroupTopicBatch(id,"群",lines(140),async()=>{
  n++;if(n===1)await new Promise((_,reject)=>stop=reject);
  return {content:'[{"summary":"恢復"}]'};
 },{now:()=>clock});
 const w=run();assert.equal((await run()).running,true);
 stop(new Error("斷線"));assert.equal((await w).error,"斷線");
 const s=topic.loadGroupTopics(id);assert.deepEqual([s.through,s.failures,s.boxes.length],[undefined,1,0]);
 clock+=299999;assert.equal((await run()).added,0);clock++;assert.equal((await run()).added,1);
 assert.equal(topic.loadGroupTopics(id).failures,0);assert.equal(n,2);
});
test("對照 群後私訊次數與取消占用、設定上下限",()=>{
 const x=after();const use={groupId:"g",characterId:"a",at:x.clock};
 for(const v of [0,-1,1.5,11])x.mod.setAftertalkCap(v);assert.equal(x.mod.getAftertalkCap(),2);
 x.mod.setAftertalkCap(10);assert.equal(x.mod.getAftertalkCap(),10);
 x.mod.markAftertalkUsed(use);assert.equal(x.mod.aftertalkUsedLately(7,x.clock),1);assert.equal(x.plan(),null);
 x.mod.unmarkAftertalkUsed(use);assert.equal(x.mod.aftertalkUsedLately(7,x.clock),0);assert.ok(x.plan());
});
