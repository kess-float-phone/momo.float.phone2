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
  const js=ts.transpileModule(source.replace('<section className="xhs-app cp-xhs-module">','<section className="xhs-app cp-xhs-module" data-qa={Object.assign(probe,{state,shownNotes,shownNotifications,dmThreads,openNote,setDraft,handlePublish,handleDeleteNote,handleDeleteComment,submitUserComment,handleGenerateDmReply,handleOpenDmThread,setDmDraft,dmDraft,setSelectedDmThreadId,handleOpenMessagePanel,setSelectedTab,handleClearAllContent,generateCharacterActivityState,setReplyTarget,handleMentionCharacter,findMentionCharacterInText,formatNotificationPreview,handleToggleLike,handleToggleSave,selectedNote,busy,error,commentDraft,setCommentDraft,discoverNotes,profileNotes,setProfileTab,handleSaveProfile,profileDraft,setProfileDraft,handleSaveSettings,settingsDraft,setSettingsDraft})} >'),{fileName:file,compilerOptions:{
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
import * as e from "../../lib/xiaohongshu-engine";
import * as db from "../../lib/xiaohongshu-storage";
import * as m from "../../lib/xiaohongshu-memory";
import * as ids from "../../lib/xiaohongshu-comment-ids";
import {mergeXiaohongshuGenerated as merge} from "../../lib/xiaohongshu-merge";

const fresh=db.createDefaultXiaohongshuState,save=db.saveXiaohongshuState,load=db.loadXiaohongshuState;
const note=(a:any={}):any=>db.normalizeXiaohongshuNote({id:"n",title:"茶",body:"我喝茶",authorId:"user",authorName:"小滿",source:"user",...a})!;
const com=(a:any={}):any=>db.normalizeXiaohongshuComment({id:"c",noteId:"n",authorName:"小滿",authorType:"user",authorId:"user",text:"地址",...a})!;
const ch=(id="a",name="晴"):any=>({id,name});
test.beforeEach(()=>{m.clearXiaohongshuProjectionEvents();const s=fresh();s.profile.nickname="小滿";save(s)});

import * as bi from "../../lib/bilingual-text";
import * as types from "../../lib/xiaohongshu-types";
import * as digits from "../../lib/number-draft";
const file="components/xiaohongshu/xiaohongshu-app.tsx";
const named=()=>com({authorType:"character",authorId:"a",authorName:"晴",text:"舊地址"});
const notice=(v:any={})=>db.makeXiaohongshuNotification({type:"comment",actorName:"晴",noteId:"n",text:"舊地址",unread:true,...v});
const dm=(v:any={})=>notice({type:"dm",direction:"incoming",threadName:"晴",threadId:"dm:晴",...v});
const acc=(id="a",name="晴")=>({id,name,type:"character",followedAt:new Date().toISOString()});
function rig(changes:any={},over:any={},hidden:string[]=[],chars=[ch(),ch("b","雲")]){
 const p:any={},count:string[]=[],msg:string[]=[];
 save({...load(),notes:[note()],settings:{...load().settings,participantCharacterIds:["a"],sendToCharacterProbability:100},...changes});
 const r=mount(file,"XiaohongshuApp",{
  "@/lib/xiaohongshu-engine":{...e,generateXiaohongshuNpcReplyToUserComment:async()=>({comments:[]}),generateXiaohongshuNpcReactionForUserPost:async()=>e.parseXiaohongshuNpcReaction("","n"),generateXiaohongshuCharacterReactionToUserPost:async()=>null,...over},
  "@/lib/xiaohongshu-storage":db,"@/lib/xiaohongshu-types":types,"@/lib/xiaohongshu-comment-ids":ids,"@/lib/xiaohongshu-merge":{mergeXiaohongshuGenerated:merge},"@/lib/xiaohongshu-memory":m,
  "@/lib/xiaohongshu-character-profile":{resolveCharacterXiaohongshuDisplayName:(c:any)=>c.name},
  "@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/number-draft":digits,
  "@/lib/character-view":{hiddenIdsIn:()=>hidden,isHiddenIn:(_:any,id:string)=>hidden.includes(id),orderByCharacter:(items:any)=>items},
  "@/components/ui/use-character-view":{useVisibleCharacters:(_:any,c:any[])=>c.filter(x=>!hidden.includes(x.id)),useCharacterView:()=>0},
  "@/lib/memory-storage":{incrementEventCounter:(id:string)=>count.push(id)},"@/lib/memory-summarizer":{maybeRunSummarization:async()=>{}},
  "@/lib/bilingual-text":bi
 },{probe:p,window:{addEventListener(){},removeEventListener(){}}});
 const render=()=>{for(let i=0;i<3;i++)r.render({onClose(){},onNotice:(s:string)=>msg.push(s)})};
 render();return {p,render,count,msg,open(){p.openNote("n");render()},draft(){p.setDraft({title:"秘密",body:"秘密地址",tags:[]});render()}};
}
const events=()=>m.loadXiaohongshuProjectionEntries("a");
const response={comment:"好啊",followedAuthor:true,liked:true,saved:true};
async function afterPublish(){
 const gate=wait(),seen:string[]=[];
 const {p,draft,render,count}=rig({notes:[]},{generateXiaohongshuNpcReactionForUserPost:()=>gate.pending,generateXiaohongshuCharacterReactionToUserPost:async(_:any,n:any)=>{seen.push(n.body);return response}});
 draft();const sent=p.handlePublish();render();const id=p.state.notes[0].id;p.handleDeleteNote(id);render();
 gate.finish(e.parseXiaohongshuNpcReaction("#使用者筆記互動\n[新增關注]1\n[關注使用者1]路人",id));await sent;render();assert.ifError(p.error||null);return {seen,count,s:load(),id};
}
test("對照 已刪筆記本體",async()=>assert.equal((await afterPublish()).s.notes.length,0));
test("XS74 已刪仍送角色",async()=>assert.deepEqual((await afterPublish()).seen,[]));
test("XS75 刪後通知",async()=>assert.deepEqual((await afterPublish()).s.notifications,[]));
test("XS76 刪後記憶",async()=>{await afterPublish();assert.deepEqual(events(),[])});
test("XS77 刪後計次",async()=>assert.deepEqual((await afterPublish()).count,[]));
test("XS78 刪後新增粉絲",async()=>assert.deepEqual((await afterPublish()).s.socialGraph.followers,[]));
const role=()=>note({source:"character",authorName:"晴",authorId:"a"});
async function late(removeNote=false){
 const gate=wait(),seen:string[]=[];
 const {p,open,render}=rig({notes:[role()]},{generateXiaohongshuCharacterReplyToUserComment:()=>gate.pending,generateXiaohongshuNpcReplyToUserComment:async(_:any,c:any)=>{seen.push(c.text);return {comments:[]}}});
 open();const sent=p.submitUserComment({textOverride:"我家在石頭路"});render();
 if(removeNote)p.handleDeleteNote("n");else p.handleDeleteComment(p.selectedNote.comments[0]);
 render();gate.finish(response);await sent;render();assert.ifError(p.error||null);return {s:load(),seen};
}
test("XS79 已刪回覆殘留",async()=>assert.deepEqual((await late()).s.notes[0].comments,[]));
test("XS80 刪留言後引用",async()=>{await late();assert.ok(!JSON.stringify(events()).includes("石頭路"))});
test("XS81 刪留言後交給網友",async()=>assert.deepEqual((await late()).seen,[]));
test("XS82 刪整篇後交給網友",async()=>assert.deepEqual((await late(true)).seen,[]));
test("XS83 等待時刪角色貼文",async()=>{await late(true);assert.deepEqual(events(),[])});
async function activity(mode:string){
 const gate=wait(),seen:any[]=[];
 const {p,render,count}=rig({notes:mode==="hidden"?[note({...role(),authorId:"b",authorName:"雲"})]:[note()]},{generateXiaohongshuCharacterActivity:(_:any,notes:any[])=>{seen.push(...notes);return gate.pending}},["b"]);
 if(mode==="clear"){p.handleClearAllContent();render()}
 const sent=p.generateCharacterActivityState(p.state,p.state.settings);
 if(mode==="deleted")p.handleDeleteNote("n");
 gate.finish({comments:[{noteId:"n",text:"我好喜歡",liked:false,saved:false}]});await sent;
 return {count,seen,s:load()};
}
test("XS84 隱藏角色的文章",async()=>assert.deepEqual((await activity("hidden")).seen,[]));
test("XS85 清空後的文章",async()=>assert.deepEqual((await activity("clear")).seen,[]));
test("XS86 刪除後的首頁記憶",async()=>{await activity("deleted");assert.deepEqual(events(),[])});
test("XS87 刪除後首頁計次",async()=>assert.deepEqual((await activity("deleted")).count,[]));
test("XS88 隱藏角色仍可回評",async()=>{const seen:string[]=[];const {p,open,render}=rig({notes:[note({comments:[named()]})]},{generateXiaohongshuCharacterReplyToUserComment:async(id:string)=>{seen.push(id);return null}},["a"]);open();p.setReplyTarget(p.selectedNote.comments[0]);render();await p.submitUserComment({textOverride:"地址"});assert.deepEqual(seen,[])});
test("XS89 已刪角色文章",()=>{const {p}=rig({notes:[role()]},{},[],[]);assert.equal(p.discoverNotes.length,0)});
test("XS90 同名隱藏誤擋網友私信",()=>{const {p}=rig({notifications:[dm()]},{},["a"]);assert.equal(p.dmThreads.length,1)});
test("XS91 隱藏內容被讀",()=>{const {p}=rig({notifications:[notice()]},{},["a"]);assert.equal(p.shownNotifications.length,0);p.handleOpenMessagePanel("comment");assert.ok(load().notifications[0].unread)});
test("XS92 名稱帶一般標點",()=>{const {p}=rig();assert.doesNotThrow(()=>p.formatNotificationPreview(notice({actorName:"晴("})))});
test("XS93 刪評論仍有通知",()=>{const {p}=rig({notes:[note({comments:[named()]})],notifications:[notice()]});p.handleDeleteComment(named());assert.ok(!JSON.stringify(load().notifications).includes("舊地址"))});
test("XS94 刪整串後我的評論",()=>{const {p,render}=rig({notes:[note({comments:[named(),com({id:"r",replyToCommentId:"c"})]})],userInteractions:{...load().userInteractions,commentedNoteIds:["n"]}});p.handleDeleteComment(named());p.setProfileTab("comments");render();assert.equal(p.profileNotes.length,0)});
test("XS95 私信只丟開頭",()=>{const {p}=rig({notifications:[dm({noteId:undefined,direction:"outgoing",text:"好的"}),dm()]});p.handleDeleteNote("n");assert.equal(load().notifications.length,2)});
test("XS96 退出私信後晚到回覆",async()=>{const gate=wait();const {p,render}=rig({notifications:[dm()]},{generateXiaohongshuNpcDmReply:()=>gate.pending});p.setSelectedTab("messages");render();p.handleOpenDmThread(p.dmThreads[0]);render();p.setDmDraft("今天呢");render();const pending=p.handleGenerateDmReply(p.dmThreads[0]);p.setSelectedDmThreadId(null);render();gate.finish({messages:["下雨"]});await pending;render();assert.ifError(p.error||null);assert.equal(load().notifications.find(n=>n.text==="下雨")?.unread,true)});
test("XS97 私信時間相同",()=>{const createdAt="2026-12-27T15:59:59.000Z";const {p}=rig({notifications:[dm({text:"後發",createdAt}),dm({text:"先發",createdAt})]});assert.equal(p.dmThreads[0].latest.text,"後發")});
test("XS98 首頁不同時區跨週",()=>{const {p}=rig({notes:[note({createdAt:"2026-12-27T23:59:59Z"}),note({id:"b",createdAt:"2026-12-28T00:00:00+08:00"})]});assert.equal(p.discoverNotes[0].id,"n")});
test("XS99 兩頁先讚後存",()=>{const first=rig(),second=rig();first.p.handleToggleLike(first.p.state.notes[0]);assert.equal(load().notes[0].liked,true);second.p.handleToggleSave(second.p.state.notes[0]);assert.equal(load().notes[0].liked,true)});
test("XS100 零機率",async()=>{const calls:string[]=[];const {p,draft}=rig({settings:{...load().settings,participantCharacterIds:["a"],sendToCharacterProbability:0}},{generateXiaohongshuCharacterReactionToUserPost:async(id:string)=>{calls.push(id);return null}});draft();const rand=Math.random;try{Math.random=()=>0;await p.handlePublish()}finally{Math.random=rand}assert.deepEqual(calls,[])});
test("XS101 只按讚",async()=>{const {p,draft}=rig({},{generateXiaohongshuCharacterReactionToUserPost:async()=>({...response,comment:""})});draft();await p.handlePublish();assert.equal(load().notes[0].likeCount,1)});
test("XS102 同名選第二位",async()=>{const calls:string[]=[];const {p,open,render}=rig({socialGraph:{followers:[],following:[acc(),acc("b")]}},{generateXiaohongshuCharacterMentionReply:async(id:string)=>{calls.push(id);return null}},[],[ch(),ch("b")]);open();p.handleMentionCharacter("晴");render();await p.submitUserComment();assert.deepEqual(calls,["b"])});
test("XS103 電郵誤觸",()=>{const {p}=rig({socialGraph:{followers:[],following:[acc("a","mail")]}},{},[],[ch("a","mail")]);assert.equal(p.findMentionCharacterInText("回我 x@mail.com"),undefined)});
test("XS104 提及部分相符",()=>{const {p}=rig({socialGraph:{followers:[],following:[acc()]}});assert.equal(p.findMentionCharacterInText("請找 @晴天"),undefined)});
test("XS105 留言連送兩次",async()=>{let calls=0;const {p,open}=rig({},{generateXiaohongshuNpcReplyToUserComment:async()=>{calls++;return {comments:[]}}});open();const opts={textOverride:"嗨"};await Promise.all([p.submitUserComment(opts),p.submitUserComment(opts)]);assert.equal(calls,1)});
test("對照 切筆記不帶草稿，切回保留",()=>{const {p,render,open}=rig({notes:[note(),note({id:"b"})]});open();p.setCommentDraft(" 留著\n😀");render();p.openNote("b");render();assert.equal(p.commentDraft,"");open();assert.equal(p.commentDraft," 留著\n😀")});
test("對照 發表後網路斷線",async()=>{const {p,draft,render}=rig({notes:[]},{generateXiaohongshuNpcReactionForUserPost:async()=>{throw new Error("離線")}});draft();await p.handlePublish();render();assert.deepEqual([p.busy,p.error,load().notes[0].body],["idle","離線","秘密地址"])});
test("對照 空白不送",async()=>{const {p,open}=rig();open();await p.submitUserComment({textOverride:" \n "});assert.equal(load().notes[0].comments.length,0)});
