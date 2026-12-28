import "fake-indexeddb/auto";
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
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as kv from "../../lib/kv-db";
import * as st from "../../lib/music-storage";
import * as bg from "../../lib/music-bg";
import * as q from "../../lib/music-queue";
import * as ly from "../../lib/music-lyrics";
import * as bridge from "../../lib/music-control-bridge";
import * as defaults from "../../lib/music-api-defaults";
import * as color from "../../lib/cover-color";
import * as pos from "../../lib/float-position";
import {localFn} from "./extract";
const timeline=unit("lib/cross-app-timeline.ts",{"./kv-db":kv});
const recent=()=>timeline.loadCrossAppItems("A",{userName:"小滿",enabled:{music:true}});
const song=(id=1,name="測試"+id)=>({id,name,duration:60000,artists:"甲",album:"範例"});
const track=(id="a",over:any={})=>({id,title:"測試"+id,artist:"甲",liked:false,addedAt:"2024-02-29T16:00:00Z",duration:60,...over});
const many=(n:number)=>Array.from({length:n},(_,i)=>track(String(i)));
const content=(x:any):string=>Array.isArray(x)?x.map(content).join(""):x?.props?content(x.props.children):typeof x==="string"||typeof x==="number"?String(x):"";
const m="components/music/",page=m+"music-app.tsx",comment=m+"music-comments.tsx",screen=m+"music-player.tsx";
const press={stopPropagation(){},preventDefault(){},pointerId:1,clientX:10,clientY:5,target:{closest:()=>null,setPointerCapture(){}},currentTarget:{setPointerCapture(){}}};
const closed:Function[]=[];
const put=(field:any,value:string)=>field.onChange({target:{value}});
test.beforeEach(()=>{for(const key of ["music-","float_music","float_listen","ai_phone_music","ai_phone_track","ai_phone_netease"])for(const k of kv.kvKeysWithPrefix(key))kv.kvRemove(k)});
test.afterEach(()=>{for(const end of closed.splice(0))end();bridge.registerMusicControlBridge(null)});
const service=(data:any={},tracks:any[]=[])=>unit("lib/music-service.ts",{"./kv-db":kv,"./music-storage":{loadAllTracks:async()=>tracks},"./music-api-defaults":{...defaults,DEFAULT_NETEASE_API_BASE:"https://unit.invalid"}},{fetch:async(url:string)=>({ok:true,json:async()=>typeof data==="function"?data(url):data})});
function player(opts:any={}){
 let audio:any;const marked:string[]=[];
 class FakeAudio extends EventTarget {
  src="";paused=true;duration=0;currentTime=0;volume=0;
  constructor(){super();audio=this}
  pause(){this.paused=true;this.dispatchEvent(new Event("pause"))}
  async play(){if(opts.fail)throw Error("未播放");this.paused=false;this.dispatchEvent(new Event("play"))}
 }
 const host=mount("lib/music-context.tsx","MusicProvider",{
  "./music-control-bridge":bridge,"./music-queue":q,"./kv-db":kv,"./cross-app-timeline":timeline,
  "./music-storage":{getAudioBlob:opts.get??(async()=>new Blob([])),markTrackPlayed:async(id:string)=>{marked.push(id)}},
  "./music-service":{getNeteasePlayInfo:async()=>opts.info??{url:"unit:1"},getNeteasePlayUrl:async()=>opts.info?.url??"unit:1",
  getNeteaseSongDetail:async()=>null,getNeteaseLyricsWithTranslation:async()=>({lyrics:"[00:00]測試"})}
 },{Audio:FakeAudio});
 closed.push(host.close);
 const p=()=>host.render({})[1].props.value;const b=()=>{p();return bridge.getMusicControlBridge()!};
 p();return {audio,marked,p,b};
}
test("MS01 停止後遲到讀取又播放",async()=>{
 const d=wait(),r=player({get:()=>d.pending});r.p().playTrack(track());r.p().stop();d.finish(new Blob([]));await tick();assert.equal(r.p().isPlaying,false);
});
test("MS02 先點甲後點乙，甲慢讀蓋乙",async()=>{
 const d=wait(),r=player({get:async(id:string)=>id==="a"?d.pending:new Blob([])});r.p().playTrack(track());r.p().playTrack(track("b"));await tick();d.finish(new Blob([]));await tick();assert.equal(r.p().currentTrack.id,"b");
});
test("MS03 讀取中關閉浮窗不應偷偷播放",async()=>{
 const d=wait(),r=player({get:()=>d.pending});r.p().playUrl("unit:1",track("b"));r.p().playTrack(track());r.p().dismissFloat();d.finish(new Blob([]));await tick();assert.equal(r.p().isPlaying,false);
});
test("MS04 不可播放不能進跨 App 記憶",async()=>{
 const r=player({fail:true});r.p().playTrack(track());await tick();assert.equal(r.p().isPlaying,false);assert.equal(recent().length,0);
});
test("MS05 播放失敗也改了最後播放時間",async()=>{
 const r=player({fail:true});r.p().playTrack(track());await tick();assert.deepEqual(r.marked,[]);
});
test("MS06 線上直播漏記",async()=>{
 const r=player();r.p().playUrl("unit:1",track("netease_1"));await tick();assert.equal(r.p().isPlaying,true);assert.equal(recent().length,1);
});
test("MS07 檔案已刪仍回報正在播放",async()=>{
 const r=player({get:async()=>null});const res=await r.b().playTrack(track());await tick();assert.equal(res.ok,false);
});
test("MS08 已拒絕播放仍回報成功",async()=>{
 const r=player({fail:true});const res=await r.b().playTrack(track("netease_1"));assert.equal(res.ok,false);
});
test("MS09 停止後繼續出現無曲目播放",async()=>{
 const r=player();r.p().playUrl("unit:1",track("netease_1"));r.p().stop();r.b().resume();await tick();
 assert.equal(!r.p().currentTrack&&r.p().isPlaying,false);
});
test("MS10 換歌殘留上首長度",()=>{
 const r=player();r.p().playUrl("unit:1",track());r.audio.duration=300;r.audio.dispatchEvent(new Event("loadedmetadata"));
 r.audio.duration=NaN;r.p().playUrl("unit:2",track("b"));assert.notEqual(r.p().duration,300);
});
test("MS11 空列表單曲循環無效",async()=>{
 const r=player();r.p().setPlayMode("repeat-one");r.p().playUrl("unit:1",track());r.p();r.audio.pause();r.audio.dispatchEvent(new Event("ended"));await new Promise(ok=>setTimeout(ok,10));assert.equal(r.p().isPlaying,true);
});
test("MS12 停止之後下一首仍自動播放",async()=>{
 const r=player();r.p().setQueue([track(),track("b")]);r.p().playUrl("unit:1",track());r.audio.dispatchEvent(new Event("ended"));r.p().stop();await new Promise(ok=>setTimeout(ok,10));assert.equal(r.p().currentTrack,null);
});
test("MS13 重複兩筆顯示新增兩首",async()=>{
 const r=player(),res=await r.b().addToQueue([track(),track()]);assert.equal(res.queue.length,1);assert.match(res.message,/1 首/);
});
test("MS14 已滿顯示新增成功",async()=>{
 const r=player();r.p().setQueue(many(200));const res=await r.b().addToQueue([track()]);assert.equal(res.ok,false);
});
test("MS15 播放橋接繞過 200 上限",async()=>{
 const r=player();r.p().setQueue(many(200));await r.b().playTrack(track());await tick();assert.equal(r.p().queue.length,200);
});
test("MS16 兩個連續加入僅留下第二筆",async()=>{
 const r=player(),b=r.b();await Promise.all([b.addToQueue([track()]),b.addToQueue([track("b")])]);assert.equal(r.p().queue.length,2);
});
test("MS17 失敗也把不可播曲目插入隊首",async()=>{
 const r=player({info:{url:null,reason:"不可用"}});const res=await r.b().playTrack(track("netease_1"));assert.equal(res.ok,false);assert.equal(r.p().queue.length,0);
});
test("MS18 播放列表說有成功但首曲沒開始",async()=>{
 const r=player({info:{url:null,reason:"不可用"}});const res=await r.b().addToQueue([track("netease_1")],{playFirst:true});
 assert.ok(!res.ok||res.message.includes("不可用"));
});
test("MS19 同名忽略指定歌手",async()=>{
 const s=service({},[track("a",{title:"測試"}),track("b",{title:"測試",artist:"乙"})]);
 assert.equal((await s.findPlayableMatch("測試","乙")).result.artist,"乙");
});
test("MS20 空字串選到第一筆",async()=>assert.equal(await service({},[track()]).findPlayableMatch(""),null));
test("MS21 前後空白找不到",async()=>assert.ok(await service({},[track()]).findPlayableMatch(" 測試a ")));
test("MS22 同時指定歌名歌手找不到本機精確結果",async()=>assert.ok(await service({},[track()]).findBestMatch("測試a","甲")));
test("MS23 時間回撥跨月吞一起聽",()=>{
 timeline.recordListenTogether("甲",track(),"2024-03-01T00:01:00+08:00");timeline.recordListenTogether("甲",track(),"2024-02-29T00:01:00+08:00");assert.equal(timeline.loadListenTogetherRecords("甲").length,2);
});
test("MS24 未來的音樂紀錄壓掉目前這筆",()=>{
 timeline.recordMusicPlay(track(),"2027-01-01T00:00:00Z");timeline.recordMusicPlay(track(),"2026-12-31T10:00:00Z");
 assert.equal(timeline.loadCrossAppItems("甲",{userName:"小滿",enabled:{music:true},nowMs:Date.parse("2026-12-31T10:01Z")}).length,1);
});
test("MS25 同長度字幕修正後一起聽沿用舊內容",()=>{
 const r=player();r.p().playUrl("unit:1",track("cache",{lyrics:"[00:00]甲"}));r.p();assert.equal(ly.getListenTogetherNow()?.line,"甲");
 r.p().playUrl("unit:2",track("cache",{lyrics:"[00:00]乙"}));r.p();assert.equal(ly.getListenTogetherNow()?.line,"乙");
});
test("MS26 一起聽提示詞半個表情",()=>{
 const r=player();r.p().playUrl("unit:1",track("unicode",{lyrics:"[00:00]"+"字".repeat(59)+"🌺"}));r.p();assert.equal(ly.buildListenTogetherBlock("s").isWellFormed(),true);
});
test("MS27 同時標結尾空行遮住非空字幕",()=>{
 const lines=ly.parseLrc("[00:01]甲\n[00:01]");assert.equal(lines[ly.findLyricIndex(lines,1)].text,"甲");
});
test("對照 跨年不同時區播放紀錄排序",()=>{
 timeline.recordMusicPlay(track("a"),"2027-01-01T00:01:00+08:00");timeline.recordMusicPlay(track("b"),"2026-12-31T17:01:00Z");
 const rows=timeline.loadCrossAppItems("甲",{userName:"小滿",enabled:{music:true},nowMs:Date.parse("2026-12-31T17:02Z")});assert.match(rows[0].summary,/測試a/);
});
test("對照 200、201、同編號、播放跨年閏日 30 分鐘、角色隔離與場次關閉",async()=>{
 const list=many(201);assert.equal(q.buildPlayQueue([...list,list[0]],list[200]).length,200);assert.equal(q.buildPlayQueue(list,list[200]).at(-1)?.id,"200");
 for(const start of ["2024-02-29T23:45:00+08:00","2026-12-31T23:45:00-05:00"]){
  const at=Date.parse(start);for(const diff of [0,1799999,1800000])timeline.recordListenTogether(start,track(),new Date(at+diff).toISOString());
  assert.equal(timeline.loadListenTogetherRecords(start).length,2);
 }
 const p=player();p.p().playUrl("unit:1",track());p.p();ly.setListenTogetherOff("甲",true);assert.equal(ly.buildListenTogetherBlock("甲"),"");assert.match(ly.buildListenTogetherBlock("乙"),/測試a/);
});
test("對照 MU1–3 兩筆翻譯、正號偏移與邊界",()=>{
 const {mergeTranslation:merge,parseLrc:parse}=ly;assert.equal(merge(parse("[00:01.24]A"),"[00:01.26]B")[0].trans,"B");
 assert.deepEqual(merge(parse("[00:01.01]A\n[00:01.10]B"),"[00:01.01]X\n[00:01.10]Y").map(x=>x.trans),["X","Y"]);
 assert.deepEqual(parse("[offset:+200]\n[00:01]A"),parse("[offset:200]\n[00:01]A"));
});
function component(filename:string,name:string,props:any={},o:any={}){
 const pl=o.player??{currentTrack:null,queue:[],playMode:"sequence",isPlaying:false,currentTime:0,duration:0};
 const host=mount(filename,name,{"@/lib/music-context":{useMusicControls:()=>pl,useMusicPlayer:()=>pl,useMusicControlsOptional:()=>pl},
  "@/lib/music-storage":o.storage??st,"@/lib/music-service":{isNeteaseConfigured:()=>true,getUserPlaylists:async()=>[],getSongCommentPage:async()=>({total:0}),...o.api},
  "@/lib/music-queue":q,"@/lib/music-bg":{...bg,...o.bg},"@/lib/kv-db":kv,"@/lib/music-lyrics":ly,
  "@/lib/cover-color":color,"@/lib/float-position":pos,"@/lib/theme-storage":{readThemeProfile:()=>({})},
  "@/lib/chat-engine":o.chat??{}, "@/lib/storage-health":o.health??{}},o.env);
 closed.push(host.close);const render=()=>host.render(props);render();
 const c=(s:string)=>cls(render(),s);
 const all=(s:string)=>render().filter(n=>n.props.className===s).map(n=>n.props);
 const click=(s:string)=>{const obj=render().find(n=>n.type==="button"&&(content(n)===s||n.props.title===s||n.props["aria-label"]===s));if(!obj?.props.onClick||obj.props.disabled)throw Error("不可點 "+s);return obj.props.onClick(press)};
 return {render,c,all,click,pl,host};
}
const online=()=>track("netease_1");
function full(api:any={},t=online()){
 return component(screen,"MusicPlayer",{},{api:{getUserPlaylists:async()=>[{id:7,name:"本機測試",trackCount:1}],...api},player:{currentTrack:t,queue:[t],playMode:"sequence",duration:60,currentTime:12}});
}
test("MS28 本機按喜歡不落盤",async()=>{
 const t=track("fav");await st.saveTrack(t,new Blob([]));const r=full({},t);await r.click("喜歡");await tick();
 assert.equal((await st.loadAllTracks()).find(x=>x.id==="fav")?.liked,true);
});
test("MS29 取消選單仍然亮心",async()=>{
 const r=full();await r.click("喜歡");await tick();r.c("music-playlist-picker-close").onClick();assert.equal("data-liked" in r.c("mp-social-btn"),false);
});
test("MS30 收藏失敗沒復原",async()=>{
 const r=full({addTracksToPlaylist:async()=>({ok:false,message:"失敗"})});await r.click("喜歡");await tick();
 await r.c("music-playlist-picker-item").onClick();assert.equal("data-liked" in r.c("mp-social-btn"),false);
});
test("MS31 移除失敗不應抹掉本地關聯",async()=>{
 const s=service();s.recordTrackPlaylist(1,7);const r=full({...s,getSongCommentPage:async()=>({total:0}),removeTracksFromPlaylist:async()=>({ok:false,message:"失敗"})},{...online(),liked:true});r.render();await r.click("喜歡");assert.equal(s.getTrackPlaylistId(1),7);
});
test("MS32 收藏選單跨曲目誤加下一首",async()=>{
 const sent:any[]=[];const r=full({addTracksToPlaylist:async(_:any,ids:any[])=>{sent.push(...ids);return {ok:true}},recordTrackPlaylist:()=>{}});
 await r.click("喜歡");await tick();r.pl.currentTrack=track("netease_2");r.render();await r.c("music-playlist-picker-item")?.onClick();
 assert.equal(sent.includes(2),false);
});
test("MS33 點歌手後換歌仍打開上一位",async()=>{
 const d=wait(),r=full({getNeteaseSongDetail:()=>d.pending});const p=r.c("mp-artist").onClick();r.pl.currentTrack=track("netease_2");r.render();
 d.finish({artistList:[{id:9,name:"原歌手"}]});await p;assert.equal(r.render().some(x=>x.props.artistId===9),false);
});
test("MS34 指標取消不應跳播",()=>{
 const r=full();let seek=-1;r.pl.seek=(t:number)=>seek=t;const bar=r.c("mp-wave");bar.ref.current={getBoundingClientRect:()=>({width:100,left:0})};
 bar.onPointerDown(press);r.c("mp-wave").onPointerCancel({...press,clientX:50});assert.equal(seek,-1);
});
test("MS35 浮窗收到取消不應展開",()=>{
 const r=component(m+"music-float.tsx","MusicFloat",{},{player:{currentTrack:track()}});
 const f=r.c("music-float");f.onPointerDown(press);f.onPointerCancel(press);assert.equal("data-expanded" in r.c("music-float"),false);
});
test("MS36 小窗可拖到比手機寬",()=>{
 const r=component(m+"mini-app-window.tsx","MiniAppWindow");r.c("mini-app-window").ref.current={closest:()=>({clientWidth:390,clientHeight:844})};
 const f=r.c("mini-app-resize");f.onPointerDown(press);f.onPointerMove({...press,clientX:160});assert.ok(r.c("mini-app-window").style.width<=390);
});
test("MS37 播放頁上一首跳過三秒規則",async()=>{
 const r=full({getNeteasePlayInfo:async()=>({url:"unit:2"})});let call="";r.pl.prev=()=>call="prev";r.pl.playUrl=()=>call="url";r.pl.queue=[track("netease_2"),online()];
 r.all("music-player-ctrl-btn mp-ctrl")[0].onClick();await tick();assert.equal(call,"prev");
});
test("MS38 播放頁按下一首沒有帶回可用歌詞",async()=>{
 const r=full({getNeteasePlayInfo:async()=>({url:"unit:2"}),getNeteaseLyrics:async()=>"[00:00]測試"});let got:any;
 r.pl.playUrl=(_:any,t:any)=>got=t;r.pl.queue=[online(),track("netease_2")];r.all("music-player-ctrl-btn mp-ctrl")[1].onClick();await tick();assert.equal(got.lyrics,"[00:00]測試");
});
test("MS39 收藏已成功，重開播放器心消失",async()=>{
 const s=service();const r=full({addTracksToPlaylist:async()=>({ok:true}),recordTrackPlaylist:s.recordTrackPlaylist});
 await r.click("喜歡");await tick();await r.c("music-playlist-picker-item").onClick();assert.equal(s.getTrackPlaylistId(1),7);
 const b=full({getTrackPlaylistId:s.getTrackPlaylistId},r.pl.currentTrack);assert.ok("data-liked" in b.c("mp-social-btn"));
});
test("MS40 加入歌單外層成功遮住內層錯誤",async()=>assert.equal((await service({status:200,body:{code:502}}).addTracksToPlaylist(1,[1])).ok,false));
test("MS41 移除歌單外層成功遮住內層錯誤",async()=>assert.equal((await service({status:200,body:{code:400}}).removeTracksFromPlaylist(1,[1])).ok,false));
test("MS42 取消收藏回已收藏不應成功",async()=>{
 const s=service({code:501});s.saveNeteaseCookie("unit");assert.equal((await s.subscribePlaylist(1,false)).ok,false);
});
test("MS43 總榜和本週同時提供時取錯次數",async()=>{
 const row=(n:number)=>[{song:{id:1,name:"測試"},playCount:n}];
 const s=service({data:{profile:{userId:1}},weekData:row(1),allData:row(8)});assert.equal((await s.getUserRecordWithCounts(0))[0].playCount,8);
});
test("MS44 一筆空曲目讓整個週榜消失",async()=>{
 const s=service({data:{profile:{userId:1}},weekData:[{song:null},{song:{id:1,name:"測試"},playCount:1}]});assert.equal((await s.getUserRecordWithCounts(1)).length,1);
});
const empty={hotComments:[],comments:[],hasMore:false,total:0};
const note=(id:number)=>({id,userName:"甲",content:"字"+id,time:123456,likedCount:1});
function comments(api:any={}){
 const r=component(comment,"MusicCommentsPage",{songId:1,title:"測試",artist:"甲"},{api:{getSongCommentPage:async()=>empty,...api}});
 return {...r,input:()=>r.c("mcmt-input"),rows:()=>r.render().filter(n=>n.props.comment).map(n=>n.props.comment)};
}
test("MS45 送出評論期間打的下一則被清空",async()=>{
 const d=wait(),r=comments({postSongComment:()=>d.pending});await tick();put(r.input(),"前一則");const p=r.click("傳送");put(r.input(),"下一則");d.finish({ok:true,message:"成功"});await p;assert.equal(r.input().value,"下一則");
});
test("MS46 評論輸入法選字送出",async()=>{
 const sent:any[]=[];const r=comments({postSongComment:async(_:any,v:any)=>{sent.push(v);return {ok:true}}});await tick();put(r.input(),"字");await r.input().onKeyDown({key:"Enter",isComposing:true,nativeEvent:{isComposing:true}});assert.equal(sent.length,0);
});
test("MS47 慢載入吃掉已成功的新評論",async()=>{
 const d=wait(),r=comments({getSongCommentPage:()=>d.pending,postSongComment:async()=>({ok:true})});put(r.input(),"我剛寫的");await r.click("傳送");d.finish(empty);await tick();assert.equal(r.rows().length,1);
});
test("MS48 翻頁同頁重複沒有去重",async()=>{
 const r=comments({getSongCommentPage:async(_:any,offset:number)=>({...empty,hasMore:!offset,comments:offset?[note(2),note(2)]:[note(1)]})});await tick();r.click("最新");await r.click("載入更多評論");assert.equal(r.rows().length,2);
});
test("MS49 評論分頁斷線後不能重試",async()=>{
 const s=service(()=>{throw Error("斷線")});const r=comments({getSongCommentPage:async(id:number,offset:number)=>offset?s.getSongCommentPage(id,offset):{...empty,hasMore:true,comments:[note(1)]}});
 await tick();r.click("最新");await r.click("載入更多評論");assert.ok(r.c("mcmt-more"));
});
test("MS50 未來十天顯示剛剛",()=>assert.notEqual(localFn(comment,"formatCommentTime")(Date.now()+864000000),"剛剛"));
test("MS51 展開 21 則只拿 20",async()=>{
 const r=component(comment,"CommentItem",{songId:1,comment:{...note(1),replyCount:21}},{api:{getFloorComments:async(_:any,__:any,n:number)=>Array.from({length:Math.min(n,21)},(_,i)=>note(i))}});
 await r.c("mcmt-replies-toggle").onClick();assert.equal(r.all("mcmt-reply").length,21);
});
test("MS52 失敗評論仍套成功樣式",async()=>{
 const r=comments({postSongComment:async()=>({ok:false,message:"未登入"})});await tick();put(r.input(),"保留");await r.click("傳送");assert.equal(r.input().value,"保留");assert.ok(r.c("music-toast music-toast-err mcmt-toast"));
});
test("對照 空評論禁發、失敗留稿與 140 字限制",async()=>{
 const r=comments({postSongComment:async()=>({ok:false})});await tick();put(r.input(),"   ");assert.ok(r.c("mcmt-send").disabled);assert.equal(r.input().maxLength,140);
 put(r.input()," １２３,000 🥣\n字 ");await r.click("傳送");assert.equal(r.input().value," １２３,000 🥣\n字 ");
});
const list={id:7,name:"歌單",trackCount:8};
function mainPage(api:any={},opts:any={},onClose=()=>{}){
 const r=component(page,"MusicApp",{onClose},{storage:{...st,loadAllTracks:async()=>[]},api:{getNeteaseSongDetail:async()=>null,getNeteaseLyrics:async()=>"",...api},...opts});
 const find=(key:string)=>r.render().find(n=>key in n.props)?.props;
 const home=()=>find("onOpenDaily");
 const change=()=>{r.click("設定");const props=find("onSaved");props.onSaved();props.onBack()};
 return {...r,find,home,change};
}
test("MS53 切搜尋還叫每日推薦",()=>{
 const r=mainPage();r.home().onOpenDaily([song()]);r.click("搜尋");assert.equal(r.c("music-header-title").children,"搜尋");
});
test("MS54 歌單切搜尋後返回只會關閉隱藏頁",()=>{
 let count=0;const r=mainPage({}, {},()=>{count++});r.home().onOpenPlaylist(list);r.click("搜尋");r.click("返回");assert.equal(count,1);
});
test("MS55 換帳號後每日推薦仍是舊帳號",()=>{
 const r=mainPage();r.home().onOpenDaily([song()]);r.change();assert.equal(r.find("songs"),undefined);
});
test("MS56 換帳號舊歌單晚回寫覆蓋新歌單",async()=>{
 const d=wait();let count=0;const r=mainPage({getUserPlaylists:async()=>++count===1?d.pending:[{...list,id:8}]});
 r.change();await tick();d.finish([list]);await tick();r.click("我的");assert.equal(r.find("playlists").playlists[0]?.id,8);
});
test("MS57 清空歌單重開又看到八首",async()=>{
 const key="music-playlists-cache";kvSet(key,JSON.stringify([list]));const r=mainPage();await tick();r.host.close();
 const r2=mainPage({getUserPlaylists:()=>wait().pending});r2.click("我的");assert.deepEqual(r2.find("playlists").playlists,[]);
});
test("MS58 空檔無標題卻能加入",async()=>{
 const data:any[]=[];const r=mainPage({},{storage:{...st,loadAllTracks:async()=>[],getAudioDuration:async()=>0,saveTrack:async(x:any)=>data.push(x)}});
 r.click("裝置上");await r.find("accept").onChange({target:{files:[new File([],".mp3")]}});assert.deepEqual(data,[]);
});
test("MS59 刪除資料庫連不上卻顯示已刪",async()=>{
 const bad=unit("lib/music-storage.ts",{"./idb-open":{openIndexedDbAtLeast:async()=>{throw Error("關閉")}}},{console:{warn(){}}});
 const r=mainPage({},{storage:{loadAllTracks:async()=>[track()],deleteTrack:bad.deleteTrack},player:{currentTrack:null,removeFromQueue(){}}});
 await tick();r.click("裝置上");await r.find("onDelete").onDelete("a",press);assert.equal(r.find("onDelete")?.tracks.length,1);
});
test("MS60 讀取慢覆蓋剛匯入的新歌",async()=>{
 const d=wait(),r=mainPage({},{storage:{...st,loadAllTracks:()=>d.pending,getAudioDuration:async()=>1,saveTrack:async()=>{}}});
 r.click("裝置上");await r.find("accept").onChange({target:{files:[new File(["x"],"甲.mp3")]}});d.finish([]);await tick();assert.equal(r.find("onDelete")?.tracks.length,1);
});
test("MS61 線上點乙後甲才讀完，播放被改回",async()=>{
 const d=wait(),p=player(),r=mainPage({getNeteasePlayInfo:async(id:number)=>id===1?d.pending:{url:"unit:2"}},{player:p.p()});
 const old=r.home().onPlayNetease(song());await r.home().onPlayNetease(song(2));d.finish({url:"unit:1"});await old;assert.equal(p.p().currentTrack.id,"netease_2");
});
test("MS62 全部不可播也換掉原佇列",async()=>{
 const p=player();p.p().setQueue([track()]);const r=mainPage({getNeteasePlayInfo:async()=>({url:null})},{player:p.p()});await r.home().onPlayAll([song()]);assert.equal(p.p().queue[0].id,"a");
});
test("MS63 跳過首曲後沒有試聽提醒",async()=>{
 const p=player(),r=mainPage({getNeteasePlayInfo:async(id:number)=>({url:id===2?"unit:2":null,trial:true})},{player:p.p()});
 await r.home().onPlayAll([song(),song(2)]);assert.match(r.c("music-toast-chip").children,/試聽/);
});
test("MS64 第201首播放卻不在佇列",async()=>{
 const p=player(),r=mainPage({getNeteasePlayInfo:async(id:number)=>({url:id===201?"unit:2":null})},{player:p.p()});
 await r.home().onPlayAll(Array.from({length:201},(_,i)=>song(i+1)));assert.equal(p.p().currentTrack.id,"netease_201");assert.ok(p.p().queue.some((x:any)=>x.id==="netease_201"));
});
const searchTab=(searchNetease:any,initialQuery="")=>{
 const r=component(page,"OnlineSearchTab",{initialQuery,formatTime:String,player:{}},{api:{searchNetease}});
 return {...r,run:(q:string,isComposing=false)=>{put(r.c("music-search-input"),q);return r.c("music-search-input").onKeyDown({key:"Enter",nativeEvent:{isComposing},isComposing})}};
};
test("MS65 搜尋甲比乙晚回，乙輸入框出現甲結果",async()=>{
 const d=wait(),r=searchTab(async(q:string)=>q==="甲"?d.pending:[song(2)]);const a=r.run("甲");await r.run("乙");d.finish([song(1)]);await a;assert.equal(r.c("music-song-title").children,song(2).name);
});
test("MS66 組字中按 Enter 送查詢",async()=>{
 const calls:string[]=[],r=searchTab(async(q:string)=>{calls.push(q);return []});await r.run("ㄅ",true);assert.deepEqual(calls,[]);
});
test("MS67 斷線顯示查無歌曲",async()=>{
 const api=service(()=>{throw Error("離線")});const r=searchTab(api.searchNetease);await r.run("歌曲");assert.match(r.c("music-empty-text").children,/失敗|連線|重試/);
});
test("對照 空白、數字、負值、小數、千分位、全形、長文、表情及換行",async()=>{
 const calls:string[]=[],r=searchTab(async(q:string)=>{calls.push(q);return []}),input=["0","-1","1.5","1,000","３","字".repeat(5000),"😅","甲\n乙"];
 await r.run("  \n");for(const s of input)await r.run(" "+s+" ");assert.deepEqual(calls,input);
});
const playlist=(api:any={})=>component(page,"PlaylistsTab",{activePlaylist:list,formatTime:String,player:{},onToast(){}},{api:{getPlaylistDetail:async()=>({...list,trackCount:0}),getPlaylistTracks:async()=>[],subscribePlaylist:async()=>({ok:true}),...api}});
test("MS68 詳情零首仍顯示舊數量",async()=>{
 const r=playlist();await tick();assert.equal(content(r.c("music-pl-hero-meta").children),"0 首");
});
test("MS69 收藏成功被慢讀覆蓋",async()=>{
 const d=wait(),r=playlist({getPlaylistDetail:()=>d.pending});await r.click("收藏歌單");d.finish({...list,subscribed:false});await tick();assert.equal(r.c("music-pl-chip").title,"取消收藏");
});
test("MS70 空歌單舊曲目復活",async()=>{
 kvSet("music-playlist-tracks-7",JSON.stringify([song()]));const r=playlist();await tick();r.host.close();const r2=playlist({getPlaylistTracks:()=>wait().pending});assert.equal(r2.all("music-song").length,0);
});
const engine="lib/chat-engine.ts";
function settings(api:any={},chat:any={},background:any={}){
 const timers=new Map<number,Function>();let saved=0,id=0;
 const r=component(page,"MusicSettingsTab",{onSaved(){saved++},onBack(){}},{api:{...service(),checkLoginStatus:async()=>({loggedIn:false}),getQrKey:async()=>"unit",getQrImage:async()=>"unit:1",...api},chat,bg:background,
 env:{setInterval:(f:Function)=>{timers.set(++id,f);return id},clearInterval:(n:number)=>timers.delete(n)}});
 return {...r,timers,poll:()=>Array.from(timers.values())[0](),saved:()=>saved};
}
function mine(playlists:any[]=[],api:any={}){
 return component(page,"MineTab",{playlists,loading:false,formatTime:String},{api:{loadMusicApiConfig:()=>({baseUrl:"unit"}),getUserRecordWithCounts:async()=>[],getUserDetail:async()=>null,getRecentSongs:async()=>[],getDjSublist:async()=>[],getAlbumSublist:async()=>[],getUserEvents:async()=>[],...api}});
}
async function logout(){
 const bind={MUSIC_SYNC_KEY:"ai_phone_music_sync_v1",kvGet,kvSet},chat={clearMusicCloudSyncData:localFn(engine,"clearMusicCloudSyncData",{loadMusicSyncData:localFn(engine,"loadMusicSyncData",bind),saveMusicSyncData:localFn(engine,"saveMusicSyncData",bind)})};
 const prior=mine([],{getUserDetail:async()=>({nickname:"原帳號"}),getRecentSongs:async()=>[song(79)]});await tick();prior.host.close();
 const r=settings({checkLoginStatus:async()=>({loggedIn:true,nickname:"原帳號"})},chat);await tick();r.click("退出登入");assert.equal(r.saved(),1);
 const parent=mainPage();parent.change();parent.click("我的");const fresh=mine();await tick();return fresh;
}
test("MS71 登出後我的頁仍顯示舊暱稱",async()=>{
 const r=await logout();assert.equal(r.c("music-mine-name").children,"未登入");
});
test("MS72 登出後最近播放仍可見",async()=>{
 const r=await logout();assert.equal(r.render().some(n=>n.props.song?.id===79),false);
});
test("MS73 收藏的同名歌單變成自己建立的喜歡清單",async()=>{
 const r=mine([{...list,subscribed:true,name:"別人喜歡的音樂"}]);await tick();assert.ok(r.render().some(n=>n.type==="button"&&content(n)==="建立0"));
});
test("MS74 表情暱稱頭像只取一半",async()=>{
 const r=mine([],{getUserDetail:async()=>({nickname:"🐈甲"})});await tick();assert.ok(content(r.c("music-mine-ava").children).isWellFormed());
});
test("MS75 取碼期間退出仍啟動輪詢",async()=>{
 const d=wait(),r=settings({getQrKey:()=>d.pending});const task=r.click("掃碼登入");r.host.close();d.finish("ok");await task;assert.equal(r.timers.size,0);
});
test("MS76 連按兩次取碼再退出有計時器殘留",async()=>{
 const d=wait(),r=settings({getQrKey:()=>d.pending});const a=r.click("掃碼登入"),b=r.click("掃碼登入");d.finish("ok");await Promise.all([a,b]);r.host.close();assert.equal(r.timers.size,0);
});
test("MS77 關閉後慢回應仍寫登入",async()=>{
 const d=wait(),r=settings({checkQrStatus:()=>d.pending});await r.click("掃碼登入");const t=r.poll();r.host.close();d.finish({code:803,cookie:"dummy"});await t;assert.equal(service().loadNeteaseCookie(),"");
});
test("MS78 兩個重疊輪詢晚到的授權抵銷退出登入",async()=>{
 const d=wait();let i=0;const r=settings({checkQrStatus:async()=>++i===1?d.pending:{code:803,cookie:"dummy"}},{clearMusicCloudSyncData(){}});
 await r.click("掃碼登入");const t=r.poll();await r.poll();r.click("退出登入");assert.equal(service().loadNeteaseCookie(),"");d.finish({code:803,cookie:"dummy"});await t;assert.equal(service().loadNeteaseCookie(),"");
});
test("MS79 狀態查詢持續斷線仍提示掃碼",async()=>{
 const r=settings({checkQrStatus:async()=>({code:0,message:"斷線"})});await r.click("掃碼登入");for(let i=0;i<100;i++)await r.poll();assert.match(r.c("music-qr-status").children,/失敗|斷線|重試/);
});
test("MS80 授權沒有登入資料也說已登入",async()=>{
 const r=settings({checkQrStatus:async()=>({code:803})});await r.click("掃碼登入");await r.poll();assert.equal(r.saved(),0);
});
test("MS81 改伺服器顯示原先帳號",async()=>{
 const r=settings({checkLoginStatus:async(base:string)=>({loggedIn:!base.endsWith("two"),nickname:"原帳號"})});await tick();put(r.c("music-settings-input"),"https://unit.invalid/two");r.render();await tick();assert.equal(r.c("music-qr-nickname"),undefined);
});
test("MS82 舊連線測試顯示在新地址下",async()=>{
 const d=wait(),r=settings({testNeteaseConnection:()=>d.pending});const t=r.click("測試連線");put(r.c("music-settings-input"),"https://unit.invalid/two");d.finish({ok:true,message:"原地址連線成功"});await t;assert.doesNotMatch(content(r.render()[0]),/原地址連線成功/);
});
test("MS83 圖片上傳清掉播放頁新模式",async()=>{
 const d=wait(),r=settings({},{},{fileToCompressedDataUrl:()=>d.pending});r.render().find(n=>n.props.accept==="image/*").props.onChange({target:{files:[{}]}});r.click("獨立圖片");d.finish("data:image/png;base64,AA==");await tick();assert.equal(bg.loadMusicBg().playerMode,"custom");
});
test("對照 到期能重試，正常退出會停輪詢",async()=>{
 const r=settings({checkQrStatus:async()=>({code:800})});await r.click("掃碼登入");await r.poll();assert.match(r.c("music-qr-status").children,/過期/);await r.click("掃碼登入");assert.equal(r.timers.size,1);r.host.close();assert.equal(r.timers.size,0);
});
function artist(getNeteasePlayInfo:any){
 const p=player();const r=component(m+"music-artist.tsx","MusicArtistPage",{artistId:1,artistName:"甲"},{player:p.p(),api:{getArtistDetail:async()=>null,getArtistTopSongs:async()=>Array.from({length:21},(_,i)=>song(i+1)),getArtistAlbums:async()=>[],getNeteasePlayInfo,getNeteaseSongDetail:async()=>null,getNeteaseLyrics:async()=>""}});
 return {...r,p};
}
test("MS84 歌手頁先點歌曲的慢回應蓋掉新選擇",async()=>{
 const d=wait(),r=artist(async(id:number)=>id===1?d.pending:{url:"unit:2"});await tick();r.all("mart-song")[0].onClick();r.all("mart-song")[1].onClick();await tick();d.finish({url:"unit:1"});await tick();assert.equal(r.p.p().currentTrack.id,"netease_2");
});
test("MS85 歌手頁不提示試聽",async()=>{
 const r=artist(async()=>({url:"unit:1",trial:true}));await tick();r.c("mart-song").onClick();await tick();assert.match(content(r.render()[0]),/試聽/);
});
test("MS86 歌手頁21筆只能看20",async()=>{
 const r=artist(async()=>({}));await tick();assert.equal(r.all("mart-song").length,21);
});
const autoMessages=async(found:any)=>{
 const log:any[]=[];
 const play=localFn("components/chat/chat-room.tsx","autoPlayMusic",{getMusicControlBridge:()=>({playTrack:async()=>({ok:false,message:"拒絕"})}),findPlayableMatch:async()=>found,session:{id:"music-auto"},pushChatMessage:(msg:any)=>{log.push(msg);return msg},setMessages(){}});
 await play("測試","角色");return log;
};
test("MS87 未找到仍有播放成功訊息",async()=>assert.deepEqual((await autoMessages(null)).filter(x=>x.mediaType==="music_notify"),[]));
test("MS88 播放明確失敗仍回報播放成功",async()=>{
 const log=await autoMessages({result:{source:"local",localTrack:track()}});assert.deepEqual(log.filter(x=>x.mediaType==="music_notify"),[]);
});
test("MS89 佇列空切下一首工具也報成功",()=>{
 const f="lib/tool-executor.ts",r=player(),fn=localFn(f,"executeMusicSwitchTool",{getMusicBridgeResult:()=>({bridge:r.b()}),cleanToolString:String,musicToolSuccess:localFn(f,"musicToolSuccess",{truncate:String})});
 assert.equal(r.p().queue.length,0);assert.equal(fn({action:"next"}).success,false);
});
const reply=(core:Function)=>localFn(engine,"generateChatCompletion",{generateChatCompletionCore:core,isListenTogetherOff:ly.isListenTogetherOff,getListenTogetherNow:ly.getListenTogetherNow,recordListenTogether:timeline.recordListenTogether});
test("MS90 共同聽歌記錄從甲換乙",async()=>{
 const d=wait(),p=player();p.p().playUrl("unit:1",track("甲"));p.p();let block="";
 const gen=reply(async()=>{block=ly.buildListenTogetherBlock("私");return d.pending});const task=gen({id:"私",contactId:"甲角色"},[]);
 p.p().playUrl("unit:2",track("乙"));p.p();d.finish({});await task;assert.match(block,/測試甲/);assert.deepEqual(timeline.loadListenTogetherRecords("甲角色").map((x:any)=>x.title),["測試甲"]);
});
test("MS91 線下面對面不帶一起聽卻入共同回憶",async()=>{
 const p=player();p.p().playUrl("unit:1",track());p.p();await reply(async()=>({}))({id:"線下",contactId:"線下角色"},[],{appTags:["offline"]});assert.deepEqual(timeline.loadListenTogetherRecords("線下角色"),[]);
});
test("對照 群組、停用、生成失敗皆不寫共同記錄",async()=>{
 const p=player();p.p().playUrl("unit:1",track());p.p();const gen=reply(async()=>({}));const contactId="保留";
 await gen({id:"群",contactId,isGroup:true},[]);ly.setListenTogetherOff("停用",true);await gen({id:"停用",contactId},[]);
 await assert.rejects(reply(async()=>{throw Error("離線")})({id:"出錯",contactId},[]));assert.deepEqual(timeline.loadListenTogetherRecords(contactId),[]);
});
for(const saving of [false,true])test("對照 文字置中捲動 "+(saving?"省電":"正常"),()=>{
 const power=unit("lib/power-save.ts",{}, {document:{documentElement:{hasAttribute:(attr:string)=>attr==="data-power-save"&&saving}}});
 const {scrollElementWithinContainer:scroll}=unit("lib/dom-scroll.ts",{"./power-save":power});
 let result:any;scroll({getBoundingClientRect:()=>({top:0}),clientHeight:200,scrollHeight:600,scrollTop:0,scrollTo:(opt:any)=>result=opt},{getBoundingClientRect:()=>({top:300,height:40})},{behavior:"smooth",block:"center"});assert.deepEqual(result,{top:220,behavior:saving?"auto":"smooth"});
});
test("對照 兩個頁面讀取本機同一首、週日到週一跨午夜、併發切換兩次",async()=>{
 const tab2=unit("lib/music-storage.ts",{"./idb-open":await import("../../lib/idb-open")});
 await st.saveTrack(track("shared",{addedAt:"2026-12-27T15:59:59Z"}),new Blob(["x"]));
 await Promise.all([st.toggleLike("shared"),tab2.toggleLike("shared")]);await tab2.markTrackPlayed("shared","2026-12-27T16:00:00Z");
 const row=(await st.loadAllTracks()).find(x=>x.id==="shared");assert.equal(row?.liked,false);assert.equal(row?.lastPlayedAt,"2026-12-27T16:00:00Z");
});
