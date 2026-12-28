import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={},expose="") {
  const js=ts.transpileModule(readFileSync(path,"utf8")+"\n"+expose,{fileName:path,compilerOptions:{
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
import * as auto from "../../lib/moments-autopost";
import * as target from "../../lib/moments-reply-target";
import * as threading from "../../lib/moments-comment-threading";
import * as hide from "../../lib/hidden-blocks";
import * as modelWrap from "../../lib/model-wrap";
import * as simplified from "../../lib/simplified-normalizer";
import {parseActionTags} from "../../lib/action-parser";
import * as order from "../../lib/time-order";
import * as runs from "../../lib/moment-photo-runs";
import * as clip from "../../lib/clip-text";
const day=86400000, hour=3600000;
const before="2025-01-01T00:01:00+08:00",after="2024-12-31T23:30:00Z";
const items=[{id:"a",content:"好",createdAt:before},{id:"b",content:"好",createdAt:after}];
const noop=()=>{};
function gate(){
  let release!:(s:any)=>void;const promise=new Promise<any>(r=>release=r);
  return {promise,release};
}
function build(opt:any={}){
 const map=new Map<string,string>();
 const window=Object.assign(new EventTarget(),{setTimeout,clearTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame:noop});
 const data:any={chars:[{id:"a",name:"甲",persona:"怕雷"},{id:"b",name:"乙"},{id:"z",name:"丙"}],
   contacts:["a","b"],paused:false,response:"早安",api:true,
   calls:[],actions:[],notices:[],counts:[],recall:[],assembled:[],updates:0,early:[],...opt};
 const kv={kvGet:(k:string)=>map.get(k)??null,kvSet:(k:string,v:string)=>map.set(k,v),registerKvMigration:noop};
 const base={"./time-order":order,"./kv-db":kv,"./character-storage":{loadCharacters:()=>data.chars},
   "./chat-storage":{loadChatContacts:()=>data.contacts.map((characterId:string)=>({characterId})),loadChatSessions:()=>[]}};
 const world=unit("lib/character-world-storage.ts",base,{window});
 world.saveCharacterWorldGroups([{id:"world_default",name:"預設",memberIds:["a","b"]},{id:"other",name:"別處",memberIds:["z"]}]);
 const s=unit("lib/moments-storage.ts",{...base,"./moments-autopost":auto,"./character-world-storage":world,
   "./bilingual-prompt-defaults":{},"./moments-db":{initMomentsDb:()=>data.db.promise,dbPutPost:(p:any)=>data.early.push(p),
   dbPutComment:noop,dbDeletePost:noop,dbDeleteCommentsByPost:noop,dbDeleteComment:noop,dbReplacePosts:noop}},{window});
 function config(patch:any){s.saveMomentsConfig({...s.loadMomentsConfig(),...patch})}
 config({commentProb:1,likeProb:0});
 const sys={"./moment-photo-runs":runs,"./time-order":order,"./moments-storage":s,"./character-world-storage":world,"./moments-comment-threading":threading,
   "./moments-autopost":auto,"./moments-reply-target":target,"./model-wrap":modelWrap,"./hidden-blocks":hide,
   "./simplified-normalizer":simplified,"./next-paint":{nextPaint:async()=>{}},
   "./memory-usage-log":{recordAppRecall:(_:any,r:any)=>data.recall.push(r)},
   "./memory-storage":{loadMemoryConfig:()=>({}),incrementEventCounter:(id:string)=>data.counts.push(id)},
   "./memory-service":{retrieveCoreMemoriesForPrompt:async()=>[],retrieveMemoriesForPrompt:async()=>["想起的事"]},
   "./memory-injector":{formatCoreMemories:()=>"",formatLongTermMemories:()=>""},
   "./memory-summarizer":{maybeRunSummarization:async()=>{}},
   "./auto-api-pause":{isAutoApiPaused:()=>data.paused},"./gone":{isCharacterGone:(id:string)=>!data.chars.some((c:any)=>c.id===id)},
   "./browser-notification":{sendBrowserNotification:(_:any,n:any)=>data.notices.push(n.body)},
   "./llm-prompt-assembler":{assemblePromptPayload:(v:any)=>{data.assembled.push(v);return data.assemble?.(v)??[]}},
   "./settings-storage":{loadBindingConfig:()=>({}),resolveBinding:()=>({apiConfigId:"api",worldBookIds:["b"]}),
      loadApiConfigs:()=>data.api?[{id:"api",enableImageRecognition:!!data.vision}]:[],loadPresets:()=>data.presets??[],loadWorldBooks:()=>data.books??[{id:"b",enabled:true,entries:[]}],
      loadRegexes:()=>[],resolveUserIdentity:(_:any,app:any)=>({name:app==="moments"?"圈名":"小滿"})},
   "./bilingual-prompt-defaults":{resolveBilingualPrompt:()=>""},
   "./short-term-assembler":{prepareShortTermContext:()=>({wbActivationContext:"",recallEvents:[],unifiedRecentItems:[],recentBlocks:[]})},
   "./calendar-storage":{buildCalendarScheduleMarker:()=>""},"./char-routine":{characterWeekStart:()=>""},
   "./custom-sticker-storage":{getCustomStickerNames:()=>[],getCustomStickerExample:()=>""},
   "./moments-care":{momentsRules:()=>"",momentsCareBlock:()=>"",noteMomentsMention:noop},
   "./chat-engine":{previewMessagesForApi:(_:any,_p:any,m:any)=>m,sendLLMRequest:async(_:any,_p:any,m:any)=>{
     data.calls.push(m);if(data.response instanceof Error)throw data.response;return typeof data.response==="function"?data.response():data.response}},
   "./action-parser":{parseActionTags,dispatchActions:async(a:any,c:any)=>data.actions.push({a,c})},
   "./character-time":{getSystemTimeZone:()=>"UTC",normalizeTimeZone:()=>"UTC"},"./real-world/types":{loadRealWorldSettings:()=>({user:{}})},
   "./real-world/prompt":{isAiSelfCharacter:()=>false},"./moments-now":{buildMomentsNowBlock:()=>""},
   "./chat-asset-storage":{getChatImageFromIndexedDB:async()=>data.asset,saveChatImageToIndexedDB:async(v:any)=>v},
   "./image-generation-service":{generateImageFromConfiguredApi:async()=>data.picture,describeEmptyImageResult:()=>"空圖"},
   "./abort-utils":{throwIfAborted:noop,isAbortError:()=>false},"./bg-timer":{bgSetInterval:(cb:any,ms:number)=>{data.timer={cb,ms};return noop}}
 };
 window.addEventListener("moments-updated",()=>data.updates++);
 window.addEventListener("global-notice",(e:any)=>data.notices.push(e.detail));
 const e=unit("lib/moments-engine.ts",{...base,...sys},{window},
   "export {triggerAIPost,generateAIComment,generateNPCReactionsViaLLM,generateTargetedNPCReply,triggerCharacterReply,executeReactionTask,pollPendingReactions,buildMomentUiSnapshot};");
 const post=(patch:any={})=>s.addMomentPost({authorType:"user",authorId:"user",visibility:["a"],content:"門牌567",...patch});
 const own=(patch:any={})=>post({authorType:"character",authorId:"a",...patch});
 const say=(p:any,patch:any={})=>s.addMomentComment({postId:p.id,authorType:"user",authorId:"user",content:"好",...patch});
 const comments=(p:any)=>s.loadMomentComments(p.id);
 const comment=(p:any)=>e.generateAIComment(p,data.chars[0]);
 const npc=(p:any)=>e.generateNPCReactionsViaLLM(p,data.chars[0]);
 const task=(p:any,patch:any={})=>({type:"ai_comment",fireAt:0,postId:p.id,characterId:"a",...patch});
 return {sys,data,e,s,window,post,own,say,comments,comment,task,npc,config,kv,world,base};
}
test("對照 舊 P01、P02、群組不同世界、只看我的名單",()=>{
 assert.equal(target.extractScopedReplies("[回覆 『好』]🙂[/回覆]",items).replies[0]?.comment.id,"b");
 assert.equal(target.resolveScopedComment("好",items)?.id,"b");
 const b=build(),p=b.post();assert.equal(b.s.getVisiblePosts("z").length,0);
 assert.equal(b.s.getVisiblePosts("b").length,0);assert.equal(b.s.getVisiblePosts("a")[0],p);
 assert.equal(b.world.areCharactersInSameWorld("a","z"),false);
});
test("MO01 跨年留言依實際時刻排列",()=>{
 const b=build(),p=b.post();for(const c of items)b.say(p,{createdAt:c.createdAt});
 assert.equal(b.comments(p)[0].createdAt,before);
});
test("MO02 畫面根留言跨時區排序",()=>assert.equal(threading.buildTwoLevelMomentThreads(items)[0].root.id,"a"));
test("MO03 同毫秒中間夾他人回覆也應父在先",()=>{
 const withId=(id:string,parent?:string)=>({id,createdAt:after,replyToCommentId:parent});
 const ids=threading.buildTwoLevelMomentThreads([withId("r"),withId("c","p"),withId("x","r"),withId("p","r")])[0].replies.map(a=>a.id);
 assert.ok(ids.indexOf("p")<ids.indexOf("c"),ids.join());
});
test("MO04 首次載入時新增的貼文保留",async()=>{
 const b=build({db:gate()}),load=b.s.hydrateMomentsStorage(),p=b.post();
 b.data.db.release({posts:[],comments:[]});await load;assert.equal(b.s.loadMomentPosts()[0]?.id,p.id);
});
test("MO05 讀取慢於刪除不應把被刪貼文放回",async()=>{
 const b=build({db:gate()}),load=b.s.hydrateMomentsStorage();b.s.deleteMomentPost("x");
 b.data.db.release({posts:[{id:"x"}],comments:[]});await load;assert.equal(b.s.loadMomentPosts().length,0);
});
test("MO06 刪除貼文後同步清除排隊工作",()=>{
 const b=build(),p=b.post();b.e.onUserPost(p);b.s.deleteMomentPost(p.id);assert.equal(b.s.loadPendingReactions().length,0);
});
test("MO07 刪留言不能刪別篇貼文的回覆",()=>{
 const b=build(),a=b.post(),z=b.post(),parent=b.say(a);b.say(z,{replyToCommentId:parent.id});
 b.s.deleteMomentCommentThread(parent.id);assert.equal(b.comments(z).length,1);
});
test("MO08 時鐘校正前留下的未來動態不能擋目前發文",()=>{
 const b=build(),p=b.own();b.s.updateMomentPost(p.id,{createdAt:new Date(Date.now()+day*7).toISOString()});assert.ok(b.own());
});
test("MO09 從舊到新存回仍須防重",()=>{
 const b=build(),p=b.own();b.s.saveMomentPosts([{...p,id:"old",createdAt:"2020-01-01T00:00Z"},p]);assert.equal(b.own(),null);
});
test("MO10 系統時間回調後不應反覆跳出未來通知",()=>{
 const b=build(),p=b.post();b.say(p,{authorType:"character",authorId:"a",createdAt:new Date(Date.now()+day).toISOString()});
 b.s.saveMomentsLastSeen();assert.equal(b.s.getUnreadMomentsNotifications().length,0);
});
test("MO11 非日期的通知不能永遠未讀",()=>{
 const b=build(),p=b.post();b.say(p,{authorType:"character",authorId:"a",createdAt:"bad"});
 b.s.saveMomentsLastSeen();assert.equal(b.s.getUnreadMomentsNotifications().length,0);
});
test("MO12 設一天一則只差一小時到期時不可再延數小時",()=>{
 const now=Date.parse("2024-03-01T00:30:00Z"),last=now-23*hour;
 assert.ok(auto.pickNextPostAt({min:1,max:1},last,now,()=>.8)<=last+day);
});
test("MO13 舊設定清單中一個 null 不應替所有人啟用自動發文",()=>{
 assert.equal(auto.resolveAutoPostDefaultOn({autoPostDisabledCharacterIds:[null]}),false);
});
test("對照 1 和 70、負數零小數、首發、1 小時刷新差一毫秒、同分、手動最多一人",()=>{
 const b=build(),s=b.s;
 for(const i of [-1,0,.5,71])assert.equal(s.saveAutoPostDays(["a"],{min:i,max:70}),false);
 for(const i of [1,70])assert.equal(s.saveAutoPostDays(["a"],{min:i,max:i}),true);
 const cfg=s.loadMomentsConfig();assert.deepEqual(auto.getAutoPostDays(cfg,"a"),{min:70,max:70});
 assert.equal(auto.pickNextPostAt({min:1,max:1},0,day),day*2);
 const now=day*4;assert.deepEqual(auto.pickRefreshPostCandidates(["a","b","z"],cfg,new Map([["a",now-hour+1],["b",now-hour],["z",now-hour]]),now),["b"]);
});
test("MO14 按讚 100% 留言 0% 還能按讚",async()=>{
 const b=build();b.config({commentProb:0,likeProb:1});const p=b.post();b.e.onUserPost(p);
 for(const task of b.s.loadPendingReactions())await b.e.executeReactionTask(task);
 assert.deepEqual(p.likes.map((l:any)=>l.authorId),["a"]);
});
test("MO15 已按讚重放工作不可取消讚",async()=>{
 const b=build();b.config({likeProb:1});const p=b.post();
 await b.e.executeReactionTask(b.task(p));await b.e.executeReactionTask(b.task(p));assert.equal(p.likes.length,1);
});
test("MO16 空白留言但成功按讚也要刷新畫面",async()=>{
 const b=build({response:"  "});b.config({likeProb:1});const p=b.post();await b.e.executeReactionTask(b.task(p));
 assert.equal(p.likes.length,1);assert.ok(b.data.updates>0);
});
test("MO17 斷線的留言任務不能當作成功直接丟棄",async()=>{
 const b=build({response:new Error("offline")});const p=b.post();b.s.addPendingReaction(b.task(p));b.e.pollPendingReactions();await tick();
 assert.equal(b.data.calls.length,1);assert.ok(b.s.loadPendingReactions().length||b.data.notices.length);
});
test("MO18 沒有 API 的手動發文不應改寫最後成功時間",async()=>{
 const b=build({api:false});b.s.getOrCreateSchedule("a");assert.equal(await b.e.triggerAIPost("a"),false);
 assert.equal(b.s.getOrCreateSchedule("a").lastPostTime,0);
});
test("MO19 等發文時關閉自動發帖應取消尚未發出的貼文",async()=>{
 const g=gate(),b=build({response:g.promise});b.s.saveAutoPostEnabled("a",true);
 b.s.saveAIMomentSchedule([{characterId:"a",lastPostTime:0,nextPostAfter:0}]);b.e.pollPendingReactions();await tick();
 b.s.saveAutoPostEnabled("a",false);g.release("好餓");await tick();assert.equal(b.s.getAllPosts().length,0);
});
test("MO20 兩個輪詢分頁讀同一份工作不能都送出模型請求",async()=>{
 const g=gate(),a=build({response:g.promise}),b=build({response:g.promise});
 const p=a.post();b.s.saveMomentPosts([structuredClone(p)]);a.s.addPendingReaction(a.task(p));
 b.s.savePendingReactions(a.s.loadPendingReactions());
 a.e.pollPendingReactions();b.e.pollPendingReactions();await tick();g.release("早");await tick();assert.equal(a.data.calls.length+b.data.calls.length,1);
});
test("MO21 舊任務不可把已取消可見的內容交給角色",async()=>{
 const b=build(),p=b.post({visibility:[]});await b.e.executeReactionTask(b.task(p));
 assert.doesNotMatch(JSON.stringify(b.data.calls),/門牌567/);
});
test("MO22 留言預覽也應尊重可見名單",async()=>{
 const b=build(),p=b.post();assert.doesNotMatch(JSON.stringify(await b.e.previewMomentsCommentPrompt("z",p.id).catch((e:Error)=>{if(!e.message.includes('看不到'))throw e;return {blocked:true}})),/門牌567/);
});
test("MO23 未授權預覽不能把貼圖交給辨識",async()=>{
 const b=build({vision:true,asset:"data:image/png;base64,SECRET"}),p=b.post({photoUrl:"asset://fake"});
 assert.doesNotMatch(JSON.stringify(await b.e.previewMomentsReplyPrompt("b",p.id).catch((e:Error)=>{if(!e.message.includes('看不到'))throw e;return {blocked:true}})),/SECRET/);
});
test("MO24 朋友圈的身分不該被私聊覆蓋",async()=>{
 const b=build();await b.e.previewMomentsPostPrompt("a");assert.equal(b.data.assembled[0].userIdentity.name,"圈名");
});
test("MO25 沒有附圖時快照不能說見附圖",async()=>{
 const b=build(),p=b.post({photoUrl:"asset://照片",photoDescription:"海邊"});
 const result=await b.e.previewMomentsCommentPrompt("a",p.id);
 assert.doesNotMatch(JSON.stringify(result.messages),/見附圖/);
});
test("MO26 失效的圖應保留文字描述",async()=>{
 const b=build({vision:true}),p=b.post({photoUrl:"asset://gone",photoDescription:"小島"});
 await b.comment(p);assert.match(JSON.stringify(b.data.calls),/小島/);
});
test("MO27 模型沒設定時不應計入記憶使用",async()=>{
 const b=build({api:false});await b.comment(b.post());assert.equal(b.data.recall.length,0);
});
test("MO28 等回覆時刪帖不能新增孤兒留言",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.post();const r=b.comment(p);await tick();b.s.deleteMomentPost(p.id);
 g.release("路上小心");await r;assert.equal(b.comments(p).length,0);
});
test("MO29 刪角後晚到留言不能再加記憶計數",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.post();const r=b.comment(p);await tick();b.data.chars=[];g.release("到了");
 await r;assert.deepEqual([b.data.counts.length,b.comments(p).length],[0,0]);
});
test("MO30 模型回覆一半刪留言，不可把它回到已刪留言下",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.own(),c=b.say(p);const r=b.e.triggerCharacterReply(p,"a",[c]);
 await tick();b.s.deleteMomentCommentThread(c.id);g.release("[回覆 c1]晚安[/回覆]");await r;assert.equal(b.comments(p).length,0);
});
test("MO31 已有四次回覆時不可一口氣寫到六次",async()=>{
 const b=build({response:"[回覆 c1]晚安[/回覆]\n[回覆 c2]明早見[/回覆]"}),p=b.own(),a=b.say(p),c=b.say(p);
 for(let i=0;i<4;i++)b.say(p,{authorType:"character",authorId:"a",replyToCommentId:a.id});
 await b.e.triggerCharacterReply(p,"a",[a,c]);assert.equal(b.comments(p).length,7);
});
test("對照 剛好五次不再打模型、公開字串不含私聊",async()=>{
 const b=build(),p=b.own(),a=b.say(p);
 for(let i=0;i<5;i++)b.say(p,{authorType:"character",authorId:"a",replyToCommentId:a.id});
 await b.e.triggerCharacterReply(p,"a",[a]);assert.equal(b.data.calls.length,0);
 const pub=b.e.publicMomentsOnly({recentBlocks:[{tag:"recent_chat",text:"秘密"}],unifiedRecentItems:[{kind:"event",sourceApp:"moments",text:"散步"},{kind:"event",sourceApp:"chat",text:"秘密"}]});
 assert.equal(pub.wbActivationContext,"散步");assert.doesNotMatch(JSON.stringify(pub),/秘密/);
});
test("MO32 內心的回覆標籤不能當真",async()=>{
 const b=build({response:"[內心][回覆 c1]不能說的事[/回覆][/內心][不回覆]"}),p=b.own(),c=b.say(p);
 await b.e.triggerCharacterReply(p,"a",[c]);assert.equal(b.comments(p).length,1);
});
test("MO33 使用者貼文底下不該留下不回覆標記",async()=>{
 const b=build({response:"[不回覆]"}),p=b.post();await b.comment(p);assert.equal(b.comments(p).length,0);
});
test("MO34 舊暱稱語法不可讓角色自己回自己",async()=>{
 const b=build({response:"[回覆 甲]收到[/回覆]"}),p=b.own();b.say(p,{authorType:"character",authorId:"a"});
 const c=b.say(p);await b.e.triggerCharacterReply(p,"a",[c]);assert.equal(b.comments(p).length,2);
});
test("MO35 舊暱稱語法不得替不存在的路人做回覆",async()=>{
 const b=build({response:"[回覆 豆花]好[/回覆]"}),p=b.own(),c=b.say(p);await b.e.triggerCharacterReply(p,"a",[c]);
 assert.equal(b.comments(p).length,1);
});
test("MO36 人物回覆不能以同名 NPC 的編號冒充使用者",async()=>{
 const b=build({response:"[回覆 小滿]好[/回覆]"}),p=b.post();
 const c=b.say(p,{authorType:"npc",authorId:"npc1",authorName:"小滿"});
 await b.comment(p);const r=b.comments(p).find((x:any)=>x.replyToCommentId===c.id);assert.notEqual(r?.replyToAuthorType,"user");
});
test("MO37 NPC 回覆中夾私信不能以貼文主人身分派發",async()=>{
 const b=build({response:"[私信]我私下跟你說[/私信]\n[不回覆]"}),p=b.own(),c=b.say(p,{replyToAuthorType:"npc"});
 await b.e.generateTargetedNPCReply(p,b.data.chars[0],c,"阿花");assert.deepEqual(b.data.actions,[]);
});
test("MO38 自動留言中夾在內心的私信不可派發",async()=>{
 const b=build({response:"[內心][私信]別發出去[/私信][/內心]\n路上小心"});await b.comment(b.post());assert.deepEqual(b.data.actions,[]);
});
test("MO39 路人評論內的空回覆不能存成空留言",async()=>{
 const b=build({response:"[NPC評論]\n花：嗨\n茶：[回覆 花][/回覆]\n[/NPC評論]"}),p=b.own();
 await b.npc(p);assert.deepEqual(b.comments(p).map((x:any)=>x.content),["嗨"]);
});
test("MO40 路人不得冒用使用者名字讓其他人回覆到假帳號",async()=>{
 const b=build({response:"[NPC評論]\n小滿：嗨\n茶 回覆 小滿：好\n[/NPC評論]"}),p=b.own();await b.npc(p);
 assert.equal(b.s.getUnreadMomentsNotifications().length,0);
});
test("MO41 不能讓沒權限看原帖的角色按讚",async()=>{
 const b=build({response:"[NPC點讚]乙[/NPC點讚]"}),p=b.own({visibility:["a"]});
 assert.equal(b.world.canCharacterSeeMomentPost(p,"b"),false);await b.npc(p);assert.equal(p.likes.length,0);
});
test("MO42 同名角色按讚應能分辨世界",async()=>{
 const b=build({response:"[NPC點讚]乙[/NPC點讚]"}),p=b.own({visibility:["a","b"]});
 b.data.chars.unshift({id:"z2",name:"乙"});b.world.moveCharacterToWorld("z2","other");await b.npc(p);
 assert.deepEqual(p.likes.map((x:any)=>x.authorId),["b"]);
});
test("MO43 路人的第二則回覆不應在刪掉第一則後寫入",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.own(),c=b.say(p,{replyToAuthorType:"npc"});
 const r=b.e.generateTargetedNPCReply(p,b.data.chars[0],c,"路人");await tick();b.s.deleteMomentCommentThread(c.id);g.release("好");
 await r;assert.equal(b.comments(p).length,0);
});
test("MO44 不同世界的角色回覆同世界的人，不能因此看見跨世界作者的字",()=>{
 const b=build(),p=b.post({visibility:["a","b","z"]});b.say(p,{authorType:"character",authorId:"z",content:"丙的秘密",replyToAuthorId:"a",replyToAuthorType:"character"});
 assert.equal(b.s.getVisibleComments(p.id,"b").length,0);
});
test("MO45 角色主貼內心不能直接存成可見正文",async()=>{
 const b=build({response:"[內心]私下想的[/內心]\n今天好冷"});await b.e.triggerAIPost("a");
 assert.doesNotMatch(b.s.getAllPosts()[0].content,/私下想的/);
});
test("MO46 等舊圖時換描述，不該把舊圖掛在新描述",async()=>{
 const g=gate(),b=build({picture:g.promise}),p=b.own({photoDescription:"海"});
 b.e.attachMomentPhotoInBackground(p.id,"海","a",false);await tick();b.s.updateMomentPost(p.id,{photoDescription:"山"});
 g.release({blob:"海"});await tick();assert.equal(b.s.getAllPosts()[0].photoUrl,undefined);
});
test("MO47 已取消的貼文刪除後不要再彈出它的錯誤",async()=>{
 const g=gate(),b=build({picture:g.promise}),p=b.own();let count=0;
 b.window.addEventListener(b.e.MOMENT_PHOTO_GENERATION_FAILED_EVENT,()=>count++);
 b.e.attachMomentPhotoInBackground(p.id,"海","a",false);b.s.deleteMomentPost(p.id);g.release(null);await tick();assert.equal(count,0);
});
test("MO48 時間回調後『最新留言』不能錯認未來的 NPC",()=>{
 const b=build(),p=b.own();const stale=b.say(p,{authorType:"npc",authorId:"n",createdAt:new Date(Date.now()+day).toISOString()});
 const fresh=b.say(p);b.e.onUserComment(p.id,fresh.id);assert.deepEqual(b.s.loadPendingReactions()[0].triggeringCommentIds,[fresh.id]);
});
test("MO49 連按立即發文不應對同一個人打兩次模型",async()=>{
 const g=gate(),b=build({response:g.promise});b.e.triggerImmediatePost("a");b.e.triggerImmediatePost("a");await tick();g.release("好");await tick();assert.equal(b.data.calls.length,1);
});
test("MO50 兩份同時到期的回覆不應讓四則增加到六則",async()=>{
 const b=build({response:"[回覆 c1]好[/回覆]"}),p=b.own(),a=b.say(p),c=b.say(p);
 for(let i=0;i<4;i++)b.say(p,{authorType:"character",authorId:"a",replyToCommentId:a.id});
 await Promise.all([b.e.triggerCharacterReply(p,"a",[a]),b.e.triggerCharacterReply(p,"a",[c])]);
 assert.equal(b.comments(p).length,7);
});
function ui(opt:any={}){
 const b=build(opt);
 const imgs:any[]=[],revoked:any[]=[],notices:any[]=[];
 class Image{width=4;height=3;constructor(){imgs.push(this)}}
 const URL={createObjectURL:(file:any)=>file.id,revokeObjectURL:(v:any)=>revoked.push(v)};
 const document=Object.assign(new EventTarget(),{documentElement:{getAttribute:()=>null},querySelector:()=>null,querySelectorAll:()=>[],body:{},
   createElement:()=>{let image:any;return {getContext:()=>opt.noCtx?null:{drawImage:(x:any)=>image=x},toBlob:(fn:any)=>fn(opt.noBlob?null:{id:image.src})}}});
 const globals={window:b.window,Image,URL,document,MutationObserver:class{observe(){}disconnect(){}}};
 const mods={"@/lib/clip-text":clip,"@/lib/moments-storage":b.s,"@/lib/chat-storage":b.base["./chat-storage"],"@/lib/kv-db":b.kv,
   "@/lib/character-storage":b.base["./character-storage"],"@/lib/moments-engine":b.e,"@/lib/character-view":{orderByCharacter:(x:any)=>x},
   "@/lib/settings-storage":{resolveUserIdentity:()=>({name:"小滿"}),USER_IDENTITIES_UPDATED_EVENT:"users"},
   "@/lib/moments-comment-threading":threading,"react-dom":{createPortal:(v:any)=>v},"@/lib/storage-health":{noticeSaveError:(e:any)=>notices.push(e)},
   "@/lib/image-generation-service":{hasCharacterReferenceImage:()=>true},"@/lib/chat-asset-storage":{
     saveChatImageToIndexedDB:async(f:any)=>f.id,getChatImageFromIndexedDB:async(id:string)=>opt.load?opt.load(id):id}};
 function mountView(which:string,name:string,props:any){
  const v=mount("components/chat/"+which+".tsx",name,mods,globals);
  const nodes=()=>v.render(props);nodes();
  return nodes;
 }
 const compose=()=>mountView("moments-compose","MomentsCompose",{onPublished:noop,onClose:()=>notices.push("close")});
 const feed=()=>mountView("moments-feed","MomentsFeed",{onCloseApp:noop});
 const card=(post:any)=>mountView("moment-post-card","MomentPostCard",{post,onUpdate:noop});
 const file=(v:any,id:string)=>v().find((n:any)=>n.props.type==="file").props.onChange({target:{files:[{id}]}});
 const count=()=>notices.length+b.data.notices.length;
 return {...b,imgs,compose,file,revoked,notices,count,feed,card};
}
const tree=(n:any):any[]=>Array.isArray(n)?n.flatMap(tree):n?.props?[n,...tree(n.props.children)]:[];
const prop=(v:any,key:string,value:any)=>v().find((n:any)=>n.props[key]===value)?.props;
const label=(v:any,l:string)=>prop(v,"aria-label",l);
const cls=(v:any,c:string)=>prop(v,"className",c);
const change=(n:any,value:string)=>n.onChange({target:{value}});
const write=(v:any,value:string)=>change(cls(v,"compose-textarea"),value);
const click=(n:any)=>n.onClick({stopPropagation:noop});
const nav=(v:any,i:number)=>click(v().filter((n:any)=>n.props.className==="compose-nav-row")[i].props);
const footer=(v:any)=>()=>tree(prop(v,"title","朋友圈").footer);
test("MO51 取消好友後不能保留舊的可見權限",()=>{
 const b=ui(),v=b.compose();b.data.contacts=["b"];write(v,"早安");click(label(v,"發表"));
 assert.deepEqual(b.s.getAllPosts()[0].visibility,["b"]);
});
test("MO52 聯絡人數相同換成新人，不能顯示全部公開",()=>{
 const b=ui(),v=b.compose();b.data.contacts=["b","z"];write(v,"嗨");
 assert.notEqual(v().filter((n:any)=>n.props.className==="compose-nav-value")[2].props.children,"公開");
});
test("MO53 提醒的人已被取消可見應提醒或清掉標記",()=>{
 const b=ui(),v=b.compose();write(v,"晚上");nav(v,1);click(cls(v,"chat-contact-item"));nav(v,1);nav(v,2);
 click(v().filter((n:any)=>n.props.className==="chat-contact-item")[1].props);click(label(v,"發表"));
 const p=b.s.getAllPosts()[0];assert.ok(!p||!p.content.includes("@甲")||b.count()>0);
});
test("MO54 同次發表事件連按只新增一次",()=>{
 const b=ui(),v=b.compose();write(v,"晚上");const send=label(v,"發表");click(send);click(send);assert.equal(b.s.getAllPosts().length,1);
});
test("MO55 畫布建立失敗應提示",()=>{
 const b=ui({noCtx:true}),v=b.compose();b.file(v,"pic");b.imgs[0].onload();assert.ok(b.count()>0);
});
test("MO56 取不到照片資料應提示",()=>{
 const b=ui({noBlob:true}),v=b.compose();b.file(v,"pic");b.imgs[0].onload();assert.ok(b.count()>0);
});
test("MO57 選圖中離開也應問是否放棄",()=>{
 const b=ui(),v=b.compose();b.file(v,"pic");click(label(v,"取消"));assert.equal(b.count(),0);
});
test("對照 文字、長文與換行，地點中文組字未送出，讀圖期間鎖定",async()=>{
 const b=ui(),v=b.compose();for(const text of ["","  \n","0","-1",".5","1,000","１２","  🍎\n"+"長".repeat(12000)]){
 write(v,text);assert.equal(label(v,"發表").disabled,!text.trim())}
 nav(v,0);change(cls(v,"compose-location-input")," 台北 ");cls(v,"compose-location-input").onKeyDown({key:"Enter",nativeEvent:{isComposing:true}});
 assert.ok(cls(v,"compose-location-input"));b.file(v,"pic");assert.equal(label(v,"發表").disabled,true);
 b.imgs[0].onload();await tick();click(label(v,"發表"));const p=b.s.getAllPosts()[0];
 assert.equal(p.photoUrl,"asset://pic");assert.equal(p.location,"台北");assert.equal(p.content,"🍎\n"+"長".repeat(12000));
});
test("MO58 新封面先解碼，舊圖不能蓋回去",async()=>{
 const b=ui(),v=b.feed();b.file(v,"old");b.file(v,"new");b.imgs[1].onload();await tick();b.imgs[0].onload();await tick();
 assert.equal(b.kv.kvGet("moments_cover_asset_id"),"new");
});
test("MO59 開頁讀取舊封面慢，不可覆蓋剛選的封面",async()=>{
 const g=gate(),b=ui({load:(id:string)=>id==="old"?g.promise:id});b.kv.kvSet("moments_cover_asset_id","old");
 const v=b.feed();b.file(v,"new");b.imgs[0].onload();await tick();g.release("old");await tick();
 assert.equal(cls(v,"feed-cover-image").src,"new");
});
test("MO60 通知截斷不能切壞表情",()=>{
 const b=ui(),p=b.post();b.say(p,{authorType:"character",authorId:"a",content:"a".repeat(99)+"🍎"});
 const v=b.feed();click(cls(v,"feed-notif-banner"));const copy=v().find(n=>Array.isArray(n.props.children)&&String(n.props.children[0]).startsWith("aaaa"));
 assert.ok(copy);assert.ok(copy!.props.children[0].isWellFormed());
});
test("MO61 同名同刻的兩個讚也要用各自的頭像",()=>{
 const b=ui();b.data.chars=[{id:"a",name:"同名",avatar:"a"},{id:"b",name:"同名",avatar:"b"}];
 b.post({});const p=b.s.getAllPosts()[0];p.likes=["a","b"].map(authorId=>({authorId,authorType:"character",createdAt:after}));
 const v=b.feed();click(cls(v,"feed-notif-banner"));
 assert.deepEqual(v().filter(n=>n.type==="img").map(n=>n.props.src).sort(),["a","b"]);
});
function reply(b:any,p:any,c:any){
 const v=b.feed();v().find((n:any)=>n.props.post===p).props.onOpenReplyComposer(p,c,c.authorName||"甲");
 const f=footer(v);change(cls(f,"feed-comment-modal-input"),"寫到一半");return {v,f};
}
test("MO62 回覆 NPC 必須保留可顯示的名字",()=>{
 const b=ui(),p=b.own(),c=b.say(p,{authorId:"n",authorType:"npc",authorName:"蘭"});const {f}=reply(b,p,c);
 click(cls(f,"feed-comment-modal-send"));assert.equal(b.comments(p)[1].replyToAuthorName,"蘭");
});
test("MO63 組字中 Ctrl Enter 不可送出半成品",()=>{
 const b=ui(),p=b.own(),c=b.say(p);const {f}=reply(b,p,c);
 cls(f,"feed-comment-modal-input").onKeyDown({key:"Enter",ctrlKey:true,isComposing:true,nativeEvent:{isComposing:true},preventDefault:noop});
 assert.equal(b.comments(p).length,1);
});
test("MO64 已刪父留言不能還送出舊回覆",()=>{
 const b=ui(),p=b.own(),c=b.say(p);const {f}=reply(b,p,c);
 b.s.deleteMomentCommentThread(c.id);b.window.dispatchEvent(new Event("moments-updated"));click(cls(f,"feed-comment-modal-send"));assert.equal(b.comments(p).length,0);
});
test("MO65 換成不存在的圖片也應能用描述重試",async()=>{
 const b=ui({load:()=>null}),p=b.own({photoUrl:"asset://gone",photoDescription:"山谷"});const v=b.card(p);await tick();
 assert.ok(v().some(n=>n.props.text==="山谷"||n.props.onRegenerate));
});
test("MO66 編輯中的留言被刪除，儲存失敗要留原稿或提示",()=>{
 const b=ui(),p=b.own(),c=b.say(p),v=b.card(p);click(label(v,"1 則留言"));click(label(v,"編輯留言"));
 change(prop(v,"placeholder","輸入留言內容"),"原稿");b.s.deleteMomentComment(c.id);
 click(prop(v,"children","儲存"));assert.ok(prop(v,"placeholder","輸入留言內容")?.value==="原稿"||b.count());
});
test("MO67 改重畫選項再點到外面不應遺失選擇",()=>{
 const b=ui(),p=b.own({photoDescription:"花朵"}),v=b.card(p);
 click(v().find(n=>String(n.props.className).includes("feed-post-photo-description"))!.props);
 v().find(n=>n.props.onRegenerate)!.props.onRegenerate();prop(v,"type","checkbox").onChange({target:{checked:true}});
 click(prop(v,"data-ui","modal"));assert.ok(prop(v,"type","checkbox")?.checked);
});
test("MO68 24.5 小時已經跨兩個日期不能還寫昨天",()=>{
 const fmt=localFn("components/chat/moment-post-card.tsx","formatTimeAgo",{Date:class extends Date{static now(){return +new Date("2025-01-02T00:15:00+08:00")}}});
 assert.notEqual(fmt("2024-12-31T23:45:00+08:00"),"昨天");
});
test("對照 0、1、10 與 11 筆，展開後第 11 篇可到達",()=>{
 const b=ui();const v=b.feed();const cards=()=>v().filter(n=>n.props.post).length;
 assert.equal(cards(),0);for(let i=1;i<=11;i++){b.post();b.window.dispatchEvent(new Event("moments-updated"));assert.equal(cards(),Math.min(i,10))}
 click(cls(v,"chat-sys-msg chat-load-more-button"));assert.equal(cards(),11);
});
test("MO69 已拿到圖網址但下載失敗不可自動再送一次生圖",async()=>{
 const sent:string[]=[];
 const api=unit("lib/image-generation-service.ts",{"./abort-utils":{throwIfAborted:noop},"./google-image-api":{isGoogleImageBaseUrl:()=>false}},
 {process:{env:{}},fetch:async(url:string,opt:any)=>{
 if(opt.method==="POST")sent.push(url);
 if(url==="/api/image-generation")return Response.json({b64:"AA=="});
 if(url.endsWith("png"))throw new TypeError("download");
 return Response.json({data:[{url:"https://mock.invalid/first.png"}]});
 }},"export {generateImageViaServerOrProxy};");
 await assert.rejects(api.generateImageViaServerOrProxy({settings:{apiKey:"fake",baseUrl:"https://mock.invalid",model:"test"},prompt:"海邊",referenceImageDataUrls:[]}),/不讓瀏覽器下載/);
 assert.equal(sent.length,1);
});
test("MO70 首次生圖晚於手動重畫，不可把成功的第二張蓋回去",async()=>{
 const g=gate(),b=build({picture:g.promise}),p=b.own({photoDescription:"海",photoGenerationStatus:"pending"});
 b.e.attachMomentPhotoInBackground(p.id,"海","a",false);await tick();
 const retry=unit("lib/generated-image-retry.ts",{...b.sys,"./image-generation-service":{generateImageFromConfiguredApi:async()=>({blob:"山",prompt:"山"})}},{window:b.window});
 await retry.retryMomentGeneratedPhoto(p,"山");g.release({blob:"海"});await tick();assert.equal(b.s.getAllPosts()[0].photoUrl,"asset://山");
});
import {assemblePromptPayload} from "../../lib/llm-prompt-assembler";
function books(){
 const prompts=["charDescription","worldInfoAfter"].map(identifier=>({identifier,enabled:true,marker:true,role:"system",content:""}));
 return build({assemble:assemblePromptPayload,presets:[{builtIn:true,prompts}],books:[{id:"b",enabled:true,entries:[
   {uid:1,position:1,content:"{{char}}在海邊長大",key:"海風"},{uid:2,position:1,key:"海風",content:"不應進入",disable:true},
   {uid:3,position:1,key:"海風",content:"零機率",constant:true,useProbability:true,probability:0}]}]});
}
test("對照 角色卡與當前貼文觸發世界書、停用和零機率不帶、預覽不計召回",async()=>{
 const b=books(),p=b.post({content:"吹海風"});const out=JSON.stringify(await b.e.previewMomentsCommentPrompt("a",p.id));
 assert.match(out,/怕雷/);assert.match(out,/甲在海邊長大/);assert.doesNotMatch(out,/不應進入|零機率/);assert.equal(b.data.recall.length,0);
});
test("MO71 沒有可見權限的貼文不可在預覽觸發世界書",async()=>{
 const b=books(),p=b.post({content:"吹海風"});const out=JSON.stringify(await b.e.previewMomentsCommentPrompt("b",p.id).catch((e:Error)=>{if(!e.message.includes('看不到'))throw e;return {blocked:true}}));
 assert.doesNotMatch(out,/乙在海邊長大/);
});

test("FX01 只按讚的延後工作未重驗權限",async()=>{
 const b=build(),p=b.post();b.config({commentProb:0,likeProb:1});
 b.e.onUserPost(p);
 const task=b.s.loadPendingReactions().find((t:any)=>t.type==="ai_like");if(!task)throw Error("未排到");
 b.s.updateMomentPost(p.id,{visibility:[]});await b.e.executeReactionTask(task);
 assert.equal(b.s.loadMomentPosts()[0].likes.length,0);
});
test("FX02 模型在等時取消可見，結果不能再寫入",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.post();b.e.onUserPost(p);
 const task=b.s.loadPendingReactions().find((t:any)=>t.type==="ai_comment");
 const request=b.e.executeReactionTask(task);await tick();if(!b.data.calls.length)throw Error("沒有請求");
 b.s.updateMomentPost(p.id,{visibility:[]});g.release("我看到你家了");await request;
 assert.equal(b.comments(p).length,0);
});
test("FX03 一批內同編號兩次不能發兩次請求",async()=>{
 const b=build();b.e.triggerImmediatePost(["a","a"]);await tick();await tick();assert.equal(b.data.calls.length,1);
});
test("FX04 沒有選角色不能宣告成功",async()=>{
 const b=build();b.e.triggerImmediatePost([]);await tick();assert.ok(!b.data.notices.includes("朋友圈已發文"));
});
test("FX05 私密名單被收回後不能給角色發模型請求",async()=>{
 const b=build(),p=b.post();b.e.onUserPost(p);const queued=b.s.loadPendingReactions();
 b.s.updateMomentPost(p.id,{visibility:[]});
 for(const t of queued)await b.e.executeReactionTask(t);
 assert.equal(b.data.calls.length,0);
});
test("FX06 在貼文消失後送一級留言不應丟草稿",()=>{
 const b=ui(),p=b.own(),v=b.feed();
 const card=v().find((n:any)=>n.props.post===p).props;
 card.onOpenCommentComposer(p);
 const f=footer(v);change(cls(f,"feed-comment-modal-input"),"寫到一半");
 b.s.deleteMomentPost(p.id);click(cls(f,"feed-comment-modal-send"));
 assert.deepEqual([b.comments(p).length,cls(f,"feed-comment-modal-input")?.value],[0,"寫到一半"]);
});
test("FX07 同時的訊息不應重複按讚",async()=>{
 const b=build(),p=b.post(),t=b.task(p,{type:"ai_like"});
 await b.e.executeReactionTask(t);await b.e.executeReactionTask(t);
 assert.deepEqual([p.likes.length,b.data.notices.length],[1,1]);
});

test("FX08 留言生成中更正貼文，舊地址不該被重貼",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.post({content:"我家在海路八號"});b.e.onUserPost(p);
 const task=b.s.loadPendingReactions().find((t:any)=>t.type==="ai_comment");
 const req=b.e.executeReactionTask(task);await tick();if(!b.data.calls.length)throw Error("沒送出");
 b.s.updateMomentPost(p.id,{content:"我回家了"});g.release("海路八號嗎？");await req;
 assert.doesNotMatch(JSON.stringify(b.comments(p)),/海路八號/);
});
test("FX09 等待時整篇刪除，回來不能產生留言",async()=>{
 const g=gate(),b=build({response:g.promise}),p=b.post();b.e.onUserPost(p);
 const task=b.s.loadPendingReactions().find((t:any)=>t.type==="ai_comment");
 const req=b.e.executeReactionTask(task);await tick();if(!b.data.calls.length)throw Error("沒送出");
 b.s.deleteMomentPost(p.id);g.release("要去哪裡呢？");await req;
 assert.equal(b.comments(p).length,0);
});
