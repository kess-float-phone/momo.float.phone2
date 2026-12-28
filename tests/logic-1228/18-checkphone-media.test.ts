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
import {pinyin} from "pinyin-pro";
import {localFn} from "./extract";
import * as time from "../../lib/chat-time";
import * as config from "../../lib/checkphone-config";
import * as money from "../../lib/checkphone-money";
import * as compat from "../../lib/checkphone-text-compat";
import * as bilingual from "../../lib/bilingual-text";
const path=(name:string)=>"components/checkphone/checkphone-"+name.toLowerCase()+"-page.tsx";
const empty=(name:string)=>({id:"甲:"+name.toLowerCase(),characterId:"甲",appId:name.toLowerCase(),updatedAt:"2024-02-29T12:00:00Z"});
const now=(at:string)=>class extends Date{constructor(...args:any[]){super(...(args.length?args:[Date.parse(at)]) as [number])}static now(){return Date.parse(at)}};
function page(name:string,initial:any=null,next:any=initial,delay=false,env:any={},character:any={id:'甲',name:'甲',persona:'女性'}){
 let cache:any=initial?{...empty(name),payload:initial}:null,first=true;
 const old=cache,w=wait(),storage={
  loadPhoneSnapshot:async()=>{if(first&&delay){first=false;return w.pending}return cache},
  savePhoneSnapshot:async(s:any)=>{cache=s},clearPhoneSnapshot:async()=>{cache=null},
 };
 const engine={["generateCheckPhone"+name]:async()=>({payload:next,summary:"生成成功"})};
 const host=mount(path(name),"CheckPhone"+name+"Page",{
  "@/lib/checkphone-storage":storage,"@/lib/checkphone-engine":engine,"@/lib/checkphone-config":config,"@/lib/checkphone-money":money,"@/lib/currency":{resolveCharacterCurrency:()=>({symbol:"$"})},
  "@/lib/chat-time":time,"@/lib/checkphone-text-compat":compat,"@/lib/bilingual-text":bilingual,"@/components/checkphone/checkphone-bilingual-text":{CheckPhoneBilingualText:"BT",normalizeCheckPhoneText:(v:string)=>v},
  "@/lib/kv-db":{kvGet,kvSet},"pinyin-pro":{pinyin},"lucide-react":new Proxy({},{get:(_,key)=>String(key)}),
 },{requestAnimationFrame:(fn:Function)=>{fn();return 1},cancelAnimationFrame:()=>{},...env});
 const view=()=>host.render({character,onBack:()=>{}}),open=async()=>{view();await tick();return view()};
 const refresh=async()=>{const b=aria(view(),"重新整理");if(b.disabled)return;const t=b.onClick();view();await t;view();await tick()};
 return {view,refresh,open,release:async()=>{w.finish(old);await tick()},cache:()=>cache,close:host.close};
}
async function race(name:string,payload:any){
 const ui=page(name,null,payload,true);ui.view();await ui.refresh();if(!ui.cache()){ui.close();return}
 assert.ok(!ui.view().some(x=>x.props.className?.includes?.("cp-empty-copy")),"重整後已經顯示內容");
 await ui.release();const lost=ui.view().some(x=>x.props.className?.includes?.("cp-empty-copy"));ui.close();assert.equal(lost,false);
}
const note={id:"A",title:"筆記",body:"",tags:[],comments:[],likeCount:12,saveCount:13,commentCount:0,authorName:"🍍甲",videoDescription:"傍晚"};
const people={name:"🍍甲",handle:"myuser",followingCount:0,followerCount:0,likedAndSavedCount:0};
const threads=["初","次"].map((name,i)=>({id:"th"+i,name,type:"direct",messages:[{id:"msg",text:"嗨",direction:"incoming",timeLabel:"昨天",authorName:name}]}));
const wb={profile:people,homePosts:[{id:"a",body:"主文",authorName:"🍍甲",commentCount:12,comments:[]}],myPosts:[],trendingTopics:[],messageThreads:threads};
const xp={profile:people,posts:[{id:"p",body:"主文",createdAt:"2024-02-29T12:00:00Z",note:"心聲"}],replies:[],likes:[]};
const xhs={profile:people,homeNotes:[note],videoNotes:[{...note,id:"V1",title:"片一"},{...note,id:"V2",title:"片二"}],myNotes:[],messageThreads:threads,messageOverview:{likesAndSavesCount:0,newFollowersCount:0,commentsAndMentionsCount:0}};
const youtube={watchHistory:[{id:"w",title:"短片",createdAt:"2024-02-29T12:00:00Z",progressLabel:"50%",durationLabel:"5:00"}],watchLater:[],likedVideos:[]};
const wbtab=(v:any[],s:string)=>v.find(x=>x.type==="button"&&x.props.children?.[1]?.props?.children===s).props;
const tab=(v:any[],s:string)=>v.find(x=>x.type==="button"&&x.props.children?.props?.children?.[0]?.props?.children===s).props;
test("CF247 微博舊讀取",()=>race("Weibo",wb));
test("CF248 X 舊讀取",()=>race("X",xp));
test("CF249 小紅書舊讀取",()=>race("Xiaohongshu",xhs));
test("CF250 YouTube 舊讀取",()=>race("Youtube",youtube));
for(const [name,fn] of [["Weibo","orderWeiboCommentsForDisplay"],["Xiaohongshu","orderCommentsForDisplay"]])test("對照 "+name+" 回覆循環和孤兒留言沒有漏或重複",()=>{
 const cs=[{id:"b",replyToCommentId:"c"},{id:"c",replyToCommentId:"b"},{id:"a",replyToCommentId:"d"}];
 assert.deepEqual(localFn(path(name),fn)(cs).map((x:any)=>x.id).sort(),["a","b","c"]);
});
test("CF251 微博顯示有留言又說沒有",async()=>{
 const ui=page("Weibo",wb);const row=(await ui.open()).find(x=>x.props.post);assert.equal(row.props.post.commentCount,12);
 row.props.onOpen();assert.ok(!cls(ui.view(),"cp-weibo-mini-empty")?.children?.includes("沒有評論"));
});
test("CF252 微博頭像破字",async()=>{
 const ui=page("Weibo",wb);wbtab(await ui.open(),"我").onClick();assert.ok(ui.view().find(x=>x.props.style?.width==="62px").props.children.isWellFormed());
});
test("CF253 X 頭像破字",async()=>assert.equal(cls(await page("X",xp).open(),"cp-x-profile-avatar").children,"🍍"));
test("CF254 X 十三月顯示成十二月",()=>assert.doesNotMatch(localFn(path("X"),"getJoinLabel")("2024年13月加入"),/Dec/));
test("CF255 X 明年作今天",()=>assert.doesNotMatch(localFn(path("X"),"formatXTime",{...time,Date:now("2024-12-31T23:00+08:00")})("2025-01-01T01:00+08:00"),/今天/));
test("對照 X 空格展開，切回覆再回貼文已收起",async()=>{
 const ui=page("X",xp);cls(await ui.open(),"cp-x-tweet").onKeyDown({key:" ",preventDefault(){}});assert.ok(cls(ui.view(),"cp-x-note-panel"));
 btn(ui.view(),"回覆").onClick();btn(ui.view(),"貼文").onClick();assert.ok(!cls(ui.view(),"cp-x-note-panel"));
});
const newXhs=(window:any={},character?:any)=>page("Xiaohongshu",xhs,xhs,false,{window},character);
test("CF256 女性角色個人頁也顯示男性",async()=>{
 const ui=newXhs();tab(await ui.open(),"我").onClick();assert.ok(!ui.view().some(x=>x.props.children==="♂"));
});
test("CF257 小紅書改名連帳號編號都變",async()=>{
 async function id(name:string){const ui=newXhs({},{id:"甲",name});tab(await ui.open(),"我").onClick();return ui.view().find(x=>x.props.children?.[0]==="小紅書號：").props.children[1]}
 assert.equal(await id("以前"),await id("現在"));
});
test("CF258 小紅書個人頭像破字",async()=>{
 const ui=newXhs();tab(await ui.open(),"我").onClick();assert.equal(cls(ui.view(),"cp-xhs-profile-avatar").children,"🍍");
});
const readKey="checkphone:xiaohongshu:readThreads:甲:"+empty("Xiaohongshu").updatedAt;
async function inbox(){
 const ui=newXhs();tab(await ui.open(),"訊息").onClick();
 const click=(index:number)=>ui.view().filter(x=>x.props.className==="cp-xhs-thread-card")[index].props.onClick();
 return {...ui,click};
}
test("對照 同分頁已讀重開",async()=>{
 kvSet(readKey,"[]");(await inbox()).click(0);const ui=await inbox();assert.equal(cls(ui.view(),"cp-xhs-tab-badge").children,"1");
});
test("CF259 兩個分頁讀不同對話，第一筆又變未讀",async()=>{
 kvSet(readKey,"[]");const a=await inbox(),b=await inbox();a.click(0);b.click(1);
 const c=await inbox();assert.equal(cls(c.view(),"cp-xhs-tab-badge")?.children??"0","0");
});
test("CF260 清掉小紅書仍留下已讀編號",async()=>{
 kvSet(readKey,"[]");const a=await inbox();a.click(0);aria(a.view(),"返回").onClick();aria(a.view(),"清除這頁內容").onClick();
 await a.view().find(x=>x.props.onConfirm).props.onConfirm();assert.equal(a.cache(),null);assert.ok(!kvGet(readKey)?.includes("th0"));
});
async function viewer(){
 const timers=new Map<number,Function>();
 const win={innerHeight:800,clearTimeout:(id:number)=>timers.delete(id),setTimeout:(fn:Function)=>{timers.set(1,fn);return 1}};
 const ui=newXhs(win);tab(await ui.open(),"影片").onClick();ui.view().find(x=>x.props.displayMode==="video").props.onOpen();ui.view();
 const layer=()=>cls(ui.view(),"cp-xhs-video-detail-screen");
 const start=()=>layer().onTouchStart({touches:[{clientX:70,clientY:400}]});
 const move=()=>layer().onTouchMove({touches:[{clientX:70,clientY:300}],preventDefault(){}});
 const end=(d:number)=>layer().onTouchEnd({changedTouches:[{clientX:70,clientY:400-d}]});
 const flush=()=>{for(const fn of timers.values())fn();timers.clear();ui.view()};
 const title=()=>ui.view().find(x=>x.type==="BT"&&x.props.text.startsWith("片"))?.props.text;
 return {ui,start,move,end,flush,layer,title};
}
test("CF261 返回後小紅書影片自己重開",async()=>{
 const p=await viewer();p.start();p.move();p.end(100);aria(p.ui.view(),"返回").onClick();assert.ok(!p.layer());p.flush();assert.ok(!p.layer());
});
test("CF262 系統取消觸控殘留預覽",async()=>{
 const p=await viewer();p.start();p.move();p.layer().onTouchCancel?.({});p.flush();assert.ok(!cls(p.ui.view(),"cp-xhs-video-moving-layer cp-xhs-video-moving-layer--preview"));
});
test("對照 滑動 55 和 56 像素的分界",async()=>{
 const p=await viewer();p.start();p.end(55);p.flush();assert.equal(p.title(),"片一");p.start();p.end(56);p.flush();assert.equal(p.title(),"片二");
});
test("CF263 在第一支向上滾到邊界後立刻反向",async()=>{
 const p=await viewer();for(const deltaY of [-60,60])p.layer().onWheel({deltaX:0,deltaY,preventDefault(){}});p.flush();assert.equal(p.title(),"片二");
});
test("CF264 小紅書按下留言後被未完成的換片關閉",async()=>{
 const p=await viewer();p.start();p.end(100);aria(p.ui.view(),"打開留言").onClick();assert.ok(aria(p.ui.view(),"關閉留言"));p.flush();assert.ok(aria(p.ui.view(),"關閉留言"));
});
const yt=path("Youtube"),pct=localFn(yt,"getYoutubeProgressPercent",{clampYoutubeProgress:localFn(yt,"clampYoutubeProgress"),parseYoutubeTimeSeconds:localFn(yt,"parseYoutubeTimeSeconds")});
for(const [id,progressLabel] of [["對照 正常","05:00 / 10:00"],["CF265 否定","還沒看完 05:00 / 10:00"],["CF266 英文","unfinished 05:00 / 10:00"],["CF267 全形百分比","５０％"],["CF268 全形時間","０５:００"],["對照 單位","5分鐘 / 10分鐘"],["CF269 未完成","incomplete 05:00 / 10:00"]])test(id+" 觀看進度",()=>assert.equal(pct({progressLabel,durationLabel:"10:00"}),50));
test("CF270 負進度變正數",()=>assert.equal(pct({progressLabel:"-20%",durationLabel:"10:00"}),0));
test("CF271 從首頁直接開稍後觀看，返回沒有回首頁",async()=>{
 const ui=page("Youtube",youtube);cls(await ui.open(),"cp-youtube-playlist-card").onClick();assert.equal(cls(ui.view(),"cp-youtube-view-title").children,"Watch later");
 aria(ui.view(),"返回").onClick();assert.ok(cls(ui.view(),"cp-youtube-brand"));
});
test("對照 播放清單進稍後觀看正確返回",async()=>{
 const ui=page("Youtube",youtube);(await ui.open()).filter(x=>x.props.className==="cp-youtube-section-heading")[1].props.onClick();
 cls(ui.view(),"cp-youtube-playlist-row").onClick();aria(ui.view(),"返回").onClick();assert.ok(cls(ui.view(),"cp-youtube-playlists-page"));
});
test("CF272 YouTube 未來影片顯示今天",()=>assert.doesNotMatch(localFn(yt,"formatYoutubeTime",{...time,Date:now("2024-02-29T23:00:00+08:00")})("2024-03-01T00:30:00+08:00"),/今天/));
