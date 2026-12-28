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
import * as hall from "../../lib/game-hall-client";
import * as leave from "../../lib/game-leave";
import * as limit from "../../lib/app-call-limiter";
const tick=()=>new Promise<void>(r=>setImmediate(r));
const input={id:"a",authorId:"me",gameId:"a",userId:"me",favorited:true,commentId:"c"};
for(const [k,fn] of [
 ["GM100",()=>hall.fetchGameHallTemplates()],["GM101",()=>hall.fetchInstalledGameHallTemplates()],
 ["GM102",()=>hall.deleteGameTemplate(input)],["GM103",()=>hall.toggleGameLike(input)],["GM104",()=>hall.setGameFavorite(input)],
 ["GM105",()=>hall.fetchGameComments("a")],["GM106",()=>hall.deleteGameComment(input)]
] as const)test(k+" 非 JSON 成功碼",async()=>{globalThis.fetch=async()=>new Response("<html>連線中斷</html>");await assert.rejects(fn())});
test("GM107 無法查狀態",async()=>{globalThis.fetch=async url=>String(url).endsWith("state")?new Response("斷線",{status:503}):Response.json({ok:true,games:[{id:"a",likedByMe:true}]});const [x]=await hall.fetchGameHallTemplates();assert.ok(x.likedByMe)});
test("對照 503 不當刪除成功",async()=>{globalThis.fetch=async()=>new Response("斷線",{status:503});await assert.rejects(hall.deleteGameTemplate(input))});
const me={userId:"me",name:"我",joinedAt:1},host={userId:"host",name:"房主",joinedAt:2};
function room(options:any={}){
 const handlers:any={},sent:any[]=[],closed:any[]=[],players:any[]=[],states:any[]=[],received:any[]=[],backend:any[]=[];
 let present:any[]=[me,host],n=0,t=0,calls=0;const timers=new Map<number,{due:number,fn:Function}>();
 const window={setTimeout:(fn:Function,ms:number)=>{timers.set(++n,{fn,due:t+ms});return n},clearTimeout:(i:number)=>timers.delete(i)};
 const advance=(ms:number)=>{const end=t+ms;for(;;){const next=[...timers.entries()].sort((a,b)=>a[1].due-b[1].due)[0];if(!next||next[1].due>end)break;timers.delete(next[0]);t=next[1].due;next[1].fn()}t=end};
 const channel:any={on(_:any,{event}:any,cb:Function){handlers[event]=cb;return this},subscribe(cb:Function){handlers.status=cb;void cb("SUBSCRIBED")},async track(){if(!options.slow)handlers.sync();return options.track??"ok"},presenceState:()=>({peers:present}),async send(p:any){sent.push(p);if(options.offline)throw Error("斷線");return options.result??"ok"},unsubscribe(){}};
 const fetch=async(url:string,init:any)=>{
 if(url.endsWith("config")){if(!calls++&&options.config)return options.config;return Response.json({configured:true,supabaseUrl:"https://example.invalid",anonKey:"test"})}
 const body=JSON.parse(init.body);backend.push(body);if(options.offline)throw Error("斷線");
 return Response.json({ok:true,room:{isHost:body.action==="create",hostUserId:body.action==="create"?"me":"host",id:"r",code:"one",maxPlayers:2}});
 };
 const x=unit("lib/online-room-client.ts",{
 "@supabase/realtime-js":{RealtimeClient:class {channel(){return channel}disconnect(){}}},
 "./account-client":{fetchCurrentAccount:async()=>({ok:true,account:{id:"me",displayName:"我"}})}
 },{fetch,window,Date:{now:()=>t}});
 const events={onMessage:(v:any)=>received.push(v),onState:(v:any)=>states.push(v),onClosed:(v:any)=>closed.push(v),onPlayers:(v:any)=>players.push(v)};
 const open=(host=false)=>x.OnlineRoomConnection[host?"create":"join"]({namespace:"game:a",code:"one"},events);
 return {open,online:x.isOnlinePlayAvailable,players,closed,sent,backend,received,states,handlers,advance,sync:(...a:any[])=>{present=a;handlers.sync()}};
}
for(const [k,status] of [["GM108",503],["GM109",200]] as const)test(k+" 設定重試",async()=>{const r=room({config:new Response("離線",{status})});assert.equal(await r.online(),false);assert.equal(await r.online(),true)});
for(const [k,track] of [["GM110","error"],["GM111","timed out"]])test(k+" 報到失敗",async()=>{const r=room({track});await assert.rejects(r.open())});
test("GM112 報到卡住",async()=>{const r=room({track:new Promise(()=>{})});let settled=false;r.open().then(()=>settled=true,()=>settled=true);await tick();r.advance(60000);await tick();assert.equal(settled,true)});
test("GM113 首次同步沒到",async()=>{const r=room({slow:true});const p=r.open();await tick();r.advance(3000);const c=await p;r.sync(me,host,{...me,userId:"third"});assert.ok(c.isClosed||c.players().length<=2)});
test("GM114 房主離線",async()=>{const r=room();await r.open();r.sync(me);r.advance(30001);assert.deepEqual(r.closed,["host_left"])});
test("對照 短暫離線恢復及50秒",async()=>{const r=room();await r.open();r.sync(me);r.advance(19000);r.sync(me,host);r.advance(60000);assert.deepEqual(r.closed,[]);r.sync(me);r.advance(50000);assert.deepEqual(r.closed,["host_left"])});
test("GM115 無人同步永不結束",async()=>{const r=room({slow:true});const p=r.open();await tick();r.advance(3000);await p;r.advance(60000);assert.deepEqual(r.closed,["host_left"])});
test("GM116 通道失敗後無通知",async()=>{const r=room();await r.open();await r.handlers.status("CHANNEL_ERROR");r.advance(120000);assert.ok(r.closed.includes("connection_lost"))});
test("GM117 舊玩家換名",async()=>{const r=room();const c=await r.open();r.sync(me,{...host,name:"新暱稱"});assert.deepEqual(r.players.at(-1),c.players())});
test("GM118 名單被外部改動",async()=>{const r=room();const c=await r.open();c.players()[0].name="新名";assert.equal(c.players()[0].name,"我")});
test("GM119 離開後收到訊息",async()=>{const r=room();const c=await r.open();c.leave();r.handlers.msg({payload:{from:host,payload:"舊"}});assert.equal(r.received.length,0)});
test("GM120 離開後收到狀態",async()=>{const r=room();const c=await r.open();c.leave();r.handlers.state({payload:{from:"host",state:{n:1}}});assert.equal(r.states.length,0)});
for(const [k,result] of [["GM121","error"],["GM122","timed out"]])test(k+" 傳送失敗",async()=>{const c=await room({result}).open();await assert.rejects(c.send("走一步"))});
test("GM123 廣播失敗",async()=>{const c=await room({result:"error"}).open(true);await assert.rejects(c.setState({n:1}))});
test("GM124 失敗未還原",async()=>{const o:any={};const c=await room(o).open(true);await c.setState({n:1});o.offline=true;await assert.rejects(c.setState({n:2}));assert.deepEqual(c.state(),{n:1})});
test("GM125 狀態參照",async()=>{const c=await room().open(true);const data={n:1};await c.setState(data);data.n=2;assert.equal(c.state().n,1)});
test("GM126 失敗計次",async()=>{const o:any={};const c=await room(o).open(true);o.offline=true;for(let i=0;i<25;i++)await assert.rejects(c.send(1));o.offline=false;await assert.doesNotReject(c.send(2))});
test("GM127 空間上限",async()=>{const c=await room().open();await assert.doesNotReject(c.send("好".repeat(16000)))});
test("對照 每秒25次及跨窗",async()=>{const r=room();const c=await r.open();for(let i=0;i<25;i++)await c.send(0);await assert.rejects(c.send(0));r.advance(1000);await c.send(0)});
test("GM128 關閉斷線",async()=>{const o:any={};const c=await room(o).open(true);o.offline=true;await assert.rejects(c.close())});
test("GM129 重複離開",async()=>{const r=room();const c=await r.open(true);c.leave();c.leave();assert.equal(r.backend.filter(x=>x.action==="close").length,1)});
test("GM130 失敗遊戲額度",async()=>{const rule=limit.GAME_LLM_LIMIT,l=limit.createCallLimiter(rule,()=>1);for(let i=0;i<40;i++)await assert.rejects(limit.runWithCallLimit(l,rule,"x",async()=>{throw Error("送出前斷線")}));assert.ok(l.tryAcquire("x").ok)});
test("對照 同時上限和歸還",()=>{const l=limit.createCallLimiter(limit.GAME_LLM_LIMIT,()=>1);const a=l.tryAcquire("x");assert.ok(a.ok&&l.tryAcquire("x").ok);assert.ok(!l.tryAcquire("x").ok);a.release();a.release();assert.ok(l.tryAcquire("x").ok);assert.ok(!l.tryAcquire("x").ok)});
test("GM131 暫存同分",()=>assert.deepEqual(leave.heldGamesToDrop(["a","b"].map(key=>({key,writing:false,settledAt:1})),10001),["a"]));
test("GM132 呼叫最晚時間",()=>assert.ok(leave.GAME_CALL_MAX_MS<=limit.gameBridgeTimeoutMs("callLLM")));
