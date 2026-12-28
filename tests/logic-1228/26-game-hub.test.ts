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
  Function("exports","require",...Object.keys(env),js.replace("const hallShowing =", "probe({createTemplateFromDraft,parseBridgeMessages,normalizeAssignmentPayload,formatGameRelativeTime,initials,displayGameAuthorName,openCreatorPage,closeCreatorPage,leaveCreatorPage,creatorPageOpen,draft,drafts,editDraft,saveDraft,localTestDraft,updateDraft,publishDraft,setPublishAnonymously,publishAnonymously,editingDraftId,editPublished,importDraftIntoForm,uploadGameHtmlFile,notice,toggleLike,loadCommunityGames,communityGames,libraryCollections,requestDeleteCollectionFolder,confirmDeleteCollectionFolder,deleteCollectionTarget,createCollectionFolder,setNewCollectionName,openRuntime,closeRuntime,confirmAdvancedPermission,activeKey,handleBridgeRequest,sessions,gameRoomRef,confirmTask,state,syncCloudInstalledTemplates}); const hallShowing =")+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??fallback,...Object.values(env));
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
import * as db from "../../lib/game-storage";
import * as access from "../../lib/game-access";
import * as guide from "../../lib/game-creator-guide";
import * as built from "../../lib/game-builtins";
import * as leave from "../../lib/game-leave";
import * as limit from "../../lib/app-call-limiter";
const slot={id:"a",label:"甲",min:1,max:1,required:true};
const draft=(id="a",more:any={})=>({id,title:id,draft:{...db.createDefaultGameDraft(),title:id,gameHtml:"<p>"+id+"</p>",pickerHtml:"選"},...more});
const tmpl=(id="a",more:any={})=>db.normalizeGameTemplate({...draft(id).draft,id,authorId:"me",...more})!;
test.beforeEach(()=>{db.deleteAllGameData();db.saveGameHallProfile({displayName:"私人的暱稱",avatarUrl:"avatar.png"})});
async function hub(restore:any={},online:any={}){
 let h:any,counter=0;const calls:any[]=[],chars=[{id:"one",name:"同名"},{id:"two",name:"同名"}];
 const hall:any={fetchGameHallTemplates:async()=>[],fetchInstalledGameHallTemplates:async()=>[],fetchGameHallTemplate:async(id:string)=>tmpl(id),setGameFavorite:async()=>({favoriteCount:0}),
 publishGameTemplate:async(t:any)=>{calls.push(["POST",t]);return t},updateGameTemplate:async(t:any)=>{calls.push(["PUT",t]);return t},...restore};
 const app=mount("components/game/game-hub-app.tsx","GameHubApp",{
 "@/lib/game-storage":db,"@/lib/game-access":access,"@/lib/game-creator-guide":guide,"@/lib/game-builtins":built,"@/lib/game-leave":leave,"@/lib/app-call-limiter":limit,
 "@/lib/account-context":{useAccount:()=>({account:{id:"me"}})},"@/lib/game-hall-client":hall,"@/lib/online-room-client":{OnlineRoomConnection:online},"@/lib/generation-runs":{beginGenerationRun:()=>()=>{}},
 "@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/character-view":{visibleCharacters:(_:any,c:any)=>c.slice(0,1)},
 "@/lib/game-engine":{buildGameRolePackage:async(x:any)=>x},"@/lib/settings-storage":{resolveUserIdentity:()=>({name:"我"})},
 "@/lib/memory-storage":{incrementEventCounter:()=>++counter},"@/lib/memory-summarizer":{maybeRunSummarization:async()=>{}}
 },{window:Object.assign(new EventTarget(),{setInterval:()=>1,clearInterval:()=>{},setTimeout:()=>1,clearTimeout:()=>{}}),document:new EventTarget(),probe:(x:any)=>h=x});
 const view=()=>app.render({onClose:()=>{}});const render=()=>{view();return h};render();await tick();render();
 const open=(more:any={},id="a")=>{const item=db.installGameTemplate(tmpl(id,more)).installedGame!;render().openRuntime(item);if(render().sessions.at(-1).stage==="permission")h.confirmAdvancedPermission();render();return item};
 return {get h(){return h},view,render,open,calls,hall,chars,bridge:(a:string,p:any={})=>h.handleBridgeRequest(h.activeKey,a,p,()=>{}),count:()=>counter};
}
test("GM54 新建連存",async()=>{const r=await hub();r.h.openCreatorPage();r.render().saveDraft();r.render().updateDraft("title","第二版");r.render().saveDraft();assert.equal(db.loadGameDrafts().length,1)});
test("GM55 存後測試",async()=>{const r=await hub();r.h.openCreatorPage();r.render().saveDraft();r.render().localTestDraft();assert.equal(db.loadGameDrafts().length,1)});
test("GM56 存後發布",async()=>{const r=await hub();r.h.openCreatorPage();r.render().saveDraft();await r.render().publishDraft();assert.equal(db.loadGameDrafts()[0].publishedTemplateId,r.calls[0][1].id)});
async function linked(hall={}){db.saveGameDrafts([draft("a",{publishedTemplateId:"old"})] as any);const r=await hub(hall);r.h.editDraft(r.h.drafts[0]);r.render();return r}
test("GM57 更新匿名遊戲",async()=>{const r=await linked();await r.h.publishDraft();assert.deepEqual(r.calls.map(([method,t])=>[method,t.authorName,t.authorAvatar]),[["PUT","匿名",""]])});
for(const [k,field] of [["GM58","POST"],["GM59","link"]])test(k+" 離線重發",async()=>{const r=await linked({fetchGameHallTemplate:async()=>{throw Error("網路斷線")}});await r.h.publishDraft();if(field==="link")assert.equal(db.loadGameDrafts()[0].publishedTemplateId,"old");else assert.ok(!r.calls.some(([method])=>method==="POST"))});
test("GM60 連按發布",async()=>{const r=await hub();r.h.openCreatorPage();const go=r.render().publishDraft;await Promise.all([go(),go()]);assert.equal(r.calls.length,1)});
test("GM61 更新中再存草稿",async()=>{const g=wait();const r=await linked({updateGameTemplate:()=>g.pending});const p=r.h.publishDraft();await tick();r.h.updateDraft("title","新版");r.render().saveDraft();g.finish(tmpl("old"));await p;assert.equal(db.loadGameDrafts()[0].draft.title,"新版")});
test("GM62 發布回應關掉下一本",async()=>{const g=wait();const r=await linked({updateGameTemplate:()=>g.pending});const p=r.h.publishDraft();await tick();r.h.closeCreatorPage();r.render().openCreatorPage();r.render().updateDraft("title","新版");r.render();g.finish(tmpl("old"));await p;assert.equal(r.render().creatorPageOpen,true)});
for(const [k,extension] of [["GM63","html"],["GM64","json"]])test(k+" 遲到匯入",async()=>{const r=await hub();const g=wait();r.h.editDraft(draft("a"));const p=r.render().uploadGameHtmlFile({name:"old."+extension,text:()=>g.pending});r.h.closeCreatorPage();r.render().editDraft(draft("b"));r.render();g.finish(extension==="html"?"舊內容":JSON.stringify({type:"ai-phone-game-draft",draft:draft("a").draft}));await p;assert.equal(r.render().draft.gameHtml,draft("b").draft.gameHtml)});
for(const [k,value] of [["GM65",{}],["GM66",[]]] as const)test(k+" 空白匯入",async()=>{const r=await hub();r.h.editDraft(draft("a"));await r.render().importDraftIntoForm({text:async()=>JSON.stringify({type:"ai-phone-game-draft",draft:value})});assert.equal(r.render().notice.tone,"error")});
test("對照 純空白 HTML 留住原文字",async()=>{const r=await hub();r.h.editDraft(draft("a"));await r.render().uploadGameHtmlFile({name:"a.html",text:async()=>" \n"});assert.equal(r.render().notice.tone,"error");assert.equal(r.h.draft.gameHtml,draft("a").draft.gameHtml)});
test("GM67 壞槽位仍可發布",async()=>{const r=await hub();r.h.editDraft(draft());r.render().updateDraft("roleSlotsText","[{");await r.render().publishDraft();assert.equal(r.calls.length,0)});
test("GM68 同名預設分類",async()=>{const r=await hub();r.h.setNewCollectionName(" 角色互動 ");r.render().createCollectionFolder();assert.equal(r.render().libraryCollections.filter((x:any)=>x.name==="角色互動").length,1)});
test("GM69 只刪確認看過的遊戲",async()=>{db.saveGameCollectionFolders([{name:"自訂",id:"folder",gameIds:[]} as any]);db.installGameTemplate(tmpl());const r=await hub();r.h.requestDeleteCollectionFolder(r.h.libraryCollections[0]);assert.equal(r.render().deleteCollectionTarget.games.length,1);db.installGameTemplate(tmpl("b"));r.h.confirmDeleteCollectionFolder();assert.ok(db.loadGameState().installedGames.some(x=>x.remoteTemplateId==="b"))});
test("GM70 尚存最後一個分類",async()=>{db.saveGameCollectionFolders([{name:"自訂",id:"folder",gameIds:[]} as any]);const r=await hub();r.h.requestDeleteCollectionFolder(r.h.libraryCollections[0]);r.render();db.saveGameCollectionFolders([]);r.h.confirmDeleteCollectionFolder();assert.ok(r.render().libraryCollections.length>0)});
for(const [k,fail] of [["GM71",false],["GM72",true]] as const)test(k+" 先按的讚後回",async()=>{const g=wait();const r=await hub({toggleGameLike:({gameId}:any)=>gameId==="a"?g.pending:Promise.resolve({liked:true,likeCount:1})});const p=r.h.toggleLike(tmpl("a"));await r.render().toggleLike(tmpl("b"));g.finish(fail?Promise.reject(Error("斷線")):{liked:true,likeCount:1});await p;assert.ok(db.loadGameState().likedGameIds.includes("b"))});
test("GM73 舊版雲端回填",async()=>{db.installGameTemplate(tmpl("a",{version:2}));const r=await hub();r.h.syncCloudInstalledTemplates([tmpl("a",{version:1})]);assert.equal(db.loadGameState().installedGames[0].templateSnapshot.version,2)});
test("GM74 刪除後慢同步",async()=>{const i=db.installGameTemplate(tmpl()).installedGame!;const g=wait();const r=await hub({fetchInstalledGameHallTemplates:()=>g.pending});db.deleteInstalledGame(i.localId);g.finish([tmpl()]);await tick();assert.equal(db.loadGameState().installedGames.length,0)});
test("GM75 新舊大廳回應相反",async()=>{const g=wait();let i=0;const r=await hub({fetchGameHallTemplates:()=>i++?Promise.resolve([tmpl("b")]):g.pending});await r.h.loadCommunityGames(true);g.finish([tmpl("a")]);await tick();assert.equal(r.render().communityGames[0].id,"b")});
test("GM76 重複交選角",async()=>{const r=await hub();r.open({roleSlots:[slot]});const go=()=>r.bridge("submitRoleAssignments",{a:["one"]});await Promise.all([go(),go()]);assert.equal(db.loadGameState().installedGames[0].playCount,1)});
test("GM77 舊選角仍含已隱藏人選",async()=>{const r=await hub();r.open({roleSlots:[slot]});const available=await r.bridge("listAvailableCharacters");assert.deepEqual(available.map((x:any)=>x.id),["one"]);await assert.rejects(r.bridge("submitRoleAssignments",{a:["two"]}))});
test("GM78 重複允許",async()=>{const r=await hub();r.open();r.h.confirmAdvancedPermission();assert.equal(db.loadGameState().installedGames[0].playCount,1)});
test("GM79 必選下限0",async()=>{const r=await hub();r.open({roleSlots:[{...slot,min:0}]});await assert.rejects(r.bridge("submitRoleAssignments",{a:[]}))});
test("GM80 超過上限",async()=>{const r=await hub();r.open({roleSlots:[slot]});await assert.rejects(r.bridge("submitRoleAssignments",{a:["one","two"]}))});
test("GM81 相同槽名角色號",async()=>{const r=await hub();r.open({roleSlots:[{...slot,id:"one"}]});await r.bridge("submitRoleAssignments",{one:"two"});const pkg=await r.bridge("getRolePackage",{target:"one"});assert.equal(pkg.characterId,"one")});
const event=(r:any,eventId="a",summary="贏了",characterIds=["one"])=>r.bridge("recordGameEvent",{summary,eventId,characterIds});
test("對照 去重、空白失敗不計次",async()=>{const r=await hub();r.open();await assert.rejects(event(r,"a"," \n "));await event(r);await event(r);assert.equal(r.count(),1)});
test("GM82 長遊戲與角色號重試",async()=>{const r=await hub();const id="c".repeat(45);r.chars[0].id=id;const g=db.upsertLocalTestGame("d".repeat(40),tmpl()).installedGame!;r.h.openRuntime(g);r.render().confirmAdvancedPermission();r.render();for(let n=0;n<2;n++)await event(r,"e".repeat(80),"贏了",[id]);assert.equal(r.count(),1)});
test("GM83 第81字不同事件",async()=>{const r=await hub();r.open();for(const n of ["1","2"])await event(r,"e".repeat(80)+n);assert.equal(r.count(),2)});
test("GM84 摘要表情",async()=>{const r=await hub();r.open();await event(r,"a","字".repeat(1499)+"🦊");assert.ok(db.loadGameState().gameEvents[0].summary.isWellFormed())});
test("GM85 新局額度",async()=>{const r=await hub();const g=r.open();for(let i=0;i<20;i++)await event(r,"a"+i);r.h.closeRuntime();r.render().openRuntime(g);r.render().confirmAdvancedPermission();r.render();await assert.doesNotReject(event(r,"新局"))});
test("GM86 多人額度",async()=>{const r=await hub();r.open();for(let i=0;i<11;i++)await event(r,"a"+i,"贏了",["one","two"]);assert.ok(db.loadGameState().gameEvents.length<=20)});
test("GM87 限額錯誤提示",async()=>{const r=await hub();r.open();for(let i=0;i<20;i++)await event(r,"a"+i);await assert.rejects(event(r,"b"),/記憶|事件/)});
test("GM88 遲到連線",async()=>{const g=wait();const r=await hub({},{join:()=>g.pending});r.open();const p=r.bridge("room.join",{code:"aa"});r.h.closeRuntime();r.render();g.finish({info:{id:"aa"},players:()=>[],leave(){}});await p;assert.equal(r.h.gameRoomRef.current,null)});
test("GM89 新局不應取得前局房間",async()=>{const g=wait();const r=await hub({},{join:()=>g.pending});r.open();const p=r.bridge("room.join",{code:"aa"});r.h.closeRuntime();r.render();r.open({},"b");g.finish({info:{id:"aa"},players:()=>[],state:()=>({n:1}),leave(){}});await p;assert.equal(await r.bridge("room.current"),null)});
test("GM90 離開再刪除",async()=>{const r=await hub();const g=r.open();db.deleteInstalledGame(g.localId);r.render();assert.equal(r.h.sessions.length,0)});
test("GM91 161則最新指令",async()=>{const r=await hub();const a=Array(160).fill({role:"user",content:"同意"});const result=r.h.parseBridgeMessages([...a,{role:"user",content:"取消"}]);assert.equal(result.at(-1).content,"取消")});
test("GM92 非法發言人",async()=>{const r=await hub();assert.throws(()=>r.h.parseBridgeMessages([{role:"observer",content:"同意"}]))});
test("GM93 長句表情",async()=>{const r=await hub();assert.ok(r.h.parseBridgeMessages([{role:"user",content:"a".repeat(119999)+"🦊"}])[0].content.isWellFormed())});
test("GM94 名稱表情",async()=>{const r=await hub();assert.ok(r.h.initials("甲🦊").isWellFormed())});
test("GM95 暱稱空格",async()=>{const r=await hub();assert.equal(r.h.displayGameAuthorName(" @@甲 "),r.h.displayGameAuthorName("@@甲"))});
for(const [k,m,expected] of [["GM96",-1440,/後|2024|3月/],["GM97",0,/剛/],["GM98",59.5,/分鐘/],["GM99",1411,/23小時/]] as const)test(k+" 日期",async()=>{
 const r=await hub();const now=Date.parse("2024-03-01T00:00:00+08:00");assert.match(r.h.formatGameRelativeTime(new Date(now-m*60000).toISOString(),now),expected);
});
test("對照 上週日到週一、跨年、跨月閏日",async()=>{const r=await hub();for(const value of ["2024-03-01","2024-01-01","2024-03-04"]){const now=Date.parse(value+"T00:00:00+08:00");assert.equal(r.h.formatGameRelativeTime(new Date(now-60000).toISOString(),now),"1分鐘前")}});
