import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {kvGet,kvSet,kvRemove} from "../../lib/kv-db";
import {normalizeRealWorldSettings as norm,saveRealWorldSettings as save,loadRealWorldSettings as load} from "../../lib/real-world/types";
import * as loc from "../../lib/real-world/location";
import * as prompt from "../../lib/real-world/prompt";
const input={characterId:"a",characterName:"小禾",userName:"小滿",timeAware:true};
const turn=(extra:any={})=>prompt.buildRealWorldPromptBlock({...input,...extra});
const configure=(ch:any={},other:any={})=>save(norm({characters:{a:ch},...other}));
const place=(city:string,country="台灣")=>({kind:"place" as const,city,district:"",country,at:Date.now()});

const pause=()=>{let done!:(x:any)=>void;const p=new Promise<any>(r=>done=r);return {p,done}};
const tick=()=>new Promise(r=>setImmediate(r));
const pos=(latitude=10,accuracy=10)=>({coords:{latitude,longitude:20,accuracy}});
const z=(i:number)=>({id:"Z"+i,lat:i,lng:20,radiusM:500,name:"家"});
let urls:string[]=[],reads=0;
const set=(x:any={},u:any={})=>configure({}, {location:{enabled:true,...x},user:u});
const gps=(fn:any=(ok:any)=>ok(pos()),permissions:any={query:async()=>({state:"granted"})})=>{
 Object.defineProperties(navigator,{permissions:{configurable:true,value:permissions},geolocation:{configurable:true,value:{getCurrentPosition(...args:any[]){reads++;fn(...args)}}}})
};
const response=()=>Response.json({city:"花蓮市",countryName:"台灣",locality:"東區"});
test.beforeEach(()=>{
 urls=[];reads=0;localStorage.clear();loc.resetLocationStateForTests();gps();
 globalThis.fetch=async url=>{urls.push(String(url));return response()};set();
});
test("RL23 手機回前景，關掉後才收到座標",async()=>{
 const p=pause();gps((ok:any)=>p.p.then(ok));const task=loc.locateOnForeground();await tick();assert.equal(reads,1);
 set({enabled:false});p.done(pos());await task;assert.deepEqual(urls,[]);
});
for(const [id,key] of [["RL24","reads"],["RL25","urls"],["RL26","memory"]])test(id+" 等權限時關掉 "+key,async()=>{
 const p=pause();gps(undefined,{query:()=>p.p});const task=loc.refreshUserLocation();
 set({enabled:false});p.done({state:"granted"});await task;
 if(key==="reads")assert.equal(reads,0);else if(key==="urls")assert.deepEqual(urls,[]);else assert.equal(loc.getLocationResult(),null);
});
for(const [id,key] of [["RL27","off"],["RL28","delete"],["RL29","write"]])test(id+" 第一個隱藏圈等待時改設定 "+key,async()=>{
 const p=pause();set({zones:[z(1),z(2)]});globalThis.fetch=async url=>{urls.push(String(url));await p.p;return response()};
 const task=loc.fillZoneCities();assert.equal(urls.length,1);set({enabled:key==="delete",zones:key==="delete"?[z(1)]:[z(1),z(2)]});p.done(null);await task;
 if(key==="write")assert.equal(load().location.zones[0].city,undefined);else assert.equal(urls.length,1)
});
test("RL30 兩個家第二個天氣",async()=>{
 set({zones:[{...z(1),city:"花蓮市"},{...z(10),city:"高雄市"}]});const r=await loc.refreshUserLocation();assert.equal(r?.kind,"zone");assert.equal(loc.locatedWeatherCity(load(),r),"高雄市")
});
test("RL31 台北和新北以外的包含關係",()=>{
 set({}, {city:"台南市"});assert.equal(loc.awayFromHome(load(),place("台南市")).away,false);
 set({}, {city:"York"});assert.equal(loc.awayFromHome(load(),place("New York","United States")).away,true)
});
test("RL32 同一城市中英文名觸發解除虛擬名",()=>{
 set({}, {city:"Taipei",virtualName:"月港"});kvSet("float_real_world_geocode_cache_v2",JSON.stringify({taipei:{country:"台灣",name:"臺北市",countryCode:"TW"}}));
 assert.doesNotMatch(turn({includeLocation:true,location:place("臺北市")}),/臺北市|在外地/);
});
test("對照 只留出門，關閉位置",async()=>{
 set({zones:[z(10)],share:{outings:true}});await loc.refreshUserLocation();gps((ok:any)=>ok(pos(11)));
 const r=await loc.refreshUserLocation();assert.match(loc.buildUserLocationLine(load(),"a","小滿",r),/家附近/)
});
test("RL34 誤差碰圈後確定離家",async()=>{
 set({zones:[z(10)]});gps((ok:any)=>ok(pos(10.01,900)));const r=await loc.refreshUserLocation();assert.equal((r as any).maybe,true);
 gps((ok:any)=>ok(pos(11)));const next=await loc.refreshUserLocation();assert.doesNotMatch(loc.buildUserLocationLine(load(),"a","小滿",next),/剛離開家/)
});
test("RL35 拒絕後在無 Permissions 的環境再次跳出",async()=>{
 gps((_:any,fail:any)=>fail({code:1}),{});await loc.locateOnForeground();await loc.locationForTurn("a");assert.equal(reads,1);
});
test("RL36 無權限 API 背景定位",async()=>{gps(undefined,{});await loc.refreshUserLocation({background:true});assert.equal(reads,0)});
test("RL37 設定只要天氣但全關",async()=>{
 set({share:{where:false,weather:false,trips:false,outings:false}});await loc.locationForTurn("a");assert.equal(reads,0);
});
test("RL38 關掉天氣仍須跟定位說城市",()=>{
 set({share:{where:true,weather:false}}, {city:"台北市"});assert.doesNotMatch(turn({includeLocation:true,location:place("台南市")}),/小滿所在地：台北市/)
});
test("RL39 手動重新定位改區域失效",async()=>{
 const p=pause();gps((ok:any)=>p.p.then(ok));const first=loc.refreshUserLocation();await tick();
 set({precision:"district"});const second=loc.refreshUserLocation({fresh:true});p.done(pos());await first;assert.equal((await second)?.kind,"place");
});
test("RL40 跨裝置還原，壞的第一個圈擠走第八個有效圈",()=>{
 set({zones:[null,...Array.from({length:8},(_,i)=>z(i))]});assert.equal(load().location.zones.length,8);
});
test("RL41 重新允許定位之前的紀錄",async()=>{
 await loc.refreshUserLocation();gps(undefined,{query:async()=>({state:"denied"})});assert.equal(await loc.locationForTurn("a"),null)
});
test("RL42 時鐘逆跳一天，失敗應不用昨天的未來位置",async()=>{
 const now=Date.now;try{Date.now=()=>now()+86400000;await loc.refreshUserLocation()}finally{Date.now=now}
 gps((_:any,fail:any)=>fail({code:2}));assert.equal(await loc.locationForTurn("a"),null)
});
test("RL43 地點同名被當同一段停留",async()=>{
 set({zones:[z(10),z(11)]});await loc.refreshUserLocation();gps((ok:any)=>ok(pos(11)));await loc.refreshUserLocation();
 assert.notEqual(JSON.parse(localStorage.getItem("float-location-presence-v1")!).from,null)
});
test("對照 RW1 RW2、零、邊緣、精度、負值、小數、千分位、全形、上限",()=>{
 const zones=(...zones:any[])=>norm({location:{zones}}).location.zones;
 for(const lat of [" ",null,"１","1,000",-91,90.1])assert.equal(zones({lat,lng:0}).length,0);
 const list=zones({lat:0,lng:0,radiusM:" "});assert.equal(list[0].radiusM,500);assert.equal(loc.matchPrivacyZone(list,0,0,500)?.maybe,false);assert.equal(loc.matchPrivacyZone(list,0,0,501)?.maybe,true);
 assert.equal(zones({lat:-10.5,lng:2,radiusM:102.5})[0].radiusM,103);
 assert.deepEqual(zones(...Array.from({length:9},(_,i)=>z(i))).map(x=>x.id),Array.from({length:8},(_,i)=>"Z"+i));
});
test("對照 精度 1000/1001，圈內不反查，關閉名單，非私聊不取即時位置",async()=>{
 set({zones:[z(10)]});await loc.refreshUserLocation();assert.equal(urls.length,0);
 set({visibleTo:[]});assert.equal(await loc.locationForTurn("a"),null);assert.equal(reads,1);
 set();gps((ok:any)=>ok(pos(10,1001)));assert.equal((await loc.refreshUserLocation())?.kind,"fail");assert.equal(urls.length,0);
 gps((ok:any)=>ok(pos(10,1000)));const r=await loc.refreshUserLocation();assert.equal(urls.length,1);assert.match(turn({includeLocation:true,location:r}),/花蓮/);assert.doesNotMatch(turn({location:r}),/花蓮/);
});
test("對照 同時兩輪、續用快取與手動重查，隱藏名單",async()=>{
 set({visibleTo:["a"]});await Promise.all([loc.locationForTurn("a"),loc.locationForTurn("a")]);assert.equal(reads,1);
 await loc.locationForTurn("a");assert.equal(urls.length,1);await loc.refreshUserLocation({fresh:true});assert.equal(urls.length,2);
 assert.equal(loc.buildUserLocationLine(load(),"b","小滿",place("花蓮")),"");
});
test("對照 收回可見資格後才回來",async()=>{
 const p=pause();gps((ok:any)=>p.p.then(ok));const task=loc.locationForTurn("a");await tick();set({visibleTo:[]});p.done(pos());assert.equal(await task,null);assert.equal(urls.length,0)
});
