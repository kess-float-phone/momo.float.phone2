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

import * as w from "../../lib/real-world/weather";
import {buildWeatherWidgetView as widget} from "../../lib/real-world/weather-widget";
import {myWeather} from "../../components/real-world/weather-page";
import {saveCharacters} from "../../lib/character-storage";
const geoKey="float_real_world_geocode_cache_v2",key="float_real_world_weather_cache_v1";
const city="臺北市",user={city},set=(extra:any={})=>configure({city},{user,weatherEnabled:true,...extra});
const group=()=>prompt.buildRealWorldGroupBlock([{id:"a",name:"小禾"}],"小滿");
const cwa=(sections:Record<string,unknown>)=>w.parseCwaForecast({records:{location:[{locationName:city,weatherElement:Object.entries(sections).map(([elementName,v])=>({elementName,time:[{parameter:{parameterName:v}}]}))}]}},city);
const geo={name:city,country_code:"TW",latitude:25,longitude:121,timezone:"Asia/Taipei"};
const wttr={current_condition:[{temp_C:"25",weatherCode:"113"}],weather:[{maxtempC:"31",mintempC:"15",hourly:[{chanceofrain:"68"}]}]};
const cache=(data:any)=>kvSet(key,JSON.stringify({[city]:{...w.parseWttr(wttr,city,Date.now()),timezone:"Asia/Taipei",...data}}));
let calls:string[]=[];
const reply=(forecast:any,geoInfo=geo)=>{globalThis.fetch=async url=>{
 calls.push(String(url));return Response.json(String(url).includes("geocoding")?{results:[geoInfo]}:String(url).includes("wttr")?wttr:forecast)
}};
test.beforeEach(()=>{kvRemove(geoKey);kvRemove(key);calls=[];set();reply({current:{temperature_2m:26,weather_code:1}})});
for(const [id,field,value] of [["RL44","MaxT"," "],["RL45","MinT",null],["RL46","PoP",""],["RL47","PoP","--"],["RL48","PoP","120"]])test(id+" 缺值或超界 "+field,()=>{
 const data=cwa({Wx:"陰",MaxT:23,MinT:12,PoP:14,[field as string]:value});if(!data)return;
 const n=field==="MaxT"?data.maxC:field==="MinT"?data.minC:data.rainChance;assert.ok(!Number.isFinite(n),String(n));
});
test("RL49 空氣象回應當連線成功",async()=>{reply({current:{}});assert.equal((await w.testWeatherSource("openmeteo",city)).ok,false)});
test("RL50 空結果不退第二來源",async()=>{reply({current:{}});await w.refreshRealWorldWeather();assert.equal(w.readWeatherCache(city)?.tempC,25)});
test("RL51 群聊氣溫是 null",async()=>{reply({current:{weather_code:2}});await w.refreshRealWorldWeather();assert.doesNotMatch(group(),/null°C/)});
test("RL52 午夜跨年高低溫和整天降雨",()=>{
 const now=Date.now;try{Date.now=()=>Date.parse("2027-01-01T00:01:00+08:00");cache({fetchedAt:Date.now()-120000});
 const view=widget({settings:load(),location:null,now:Date.now(),readWeather:w.readWeatherCache});
 assert.ok(view.status==="ready"&&view.maxC===null);assert.doesNotMatch(turn(),/今天 15–31°C|今天最高降雨機率 68%/)}finally{Date.now=now}
});
test("RL53 桌面過期，天氣頁仍當現在",()=>{cache({fetchedAt:Date.now()-25*3600000});assert.doesNotMatch(myWeather(load()).line,/25°C/)});
for(const [id,fn] of [["RL54",turn],["RL55",group]] as const)test(id+" 未來資料當現在",()=>{
 cache({fetchedAt:Date.now()+86400000});assert.doesNotMatch(fn(),/25°C/);
});
test("RL56 未來資料阻止刷新",async()=>{cache({fetchedAt:Date.now()+86400000});assert.equal((await w.refreshRealWorldWeather()).updated,1)});
test("RL57 wttr 優先，台灣節日",async()=>{
 set({weatherSource:"wttr",holidaysEnabled:true});await w.refreshRealWorldWeather();assert.match(turn({now:Date.parse("2027-01-01T03:00Z")}),/元旦/)
});
test("RL58 天氣測試宣稱不存",async()=>{await w.testWeatherSource("openmeteo",city);assert.equal(w.readGeoCache(city),null)});
test("RL59 只有整天機率卻標六小時",async()=>{
 reply({current:{temperature_2m:10},hourly:{time:[Math.floor(Date.now()/1000)+12*3600],precipitation_probability:[80]},daily:{precipitation_probability_max:[80]}});
 await w.refreshRealWorldWeather();assert.doesNotMatch(turn(),/接下來 6 小時降雨機率 80%/)
});
test("RL60 原先逐時已過期",()=>{
 const n=Date.now();cache({rainHourly:[[n-7200000,90]],rainChance:90,fetchedAt:n-7200000});assert.doesNotMatch(turn(),/接下來 6 小時降雨機率 90%/)
});
test("RL61 同時刷新新城市",async()=>{
 let resume!:()=>void;const p=new Promise<void>(r=>resume=r);set({weatherSource:"wttr"});globalThis.fetch=async()=>{await p;return Response.json(wttr)};
 const first=w.refreshRealWorldWeather();set({user:{city:"基隆市"},weatherSource:"wttr"});const next=w.refreshRealWorldWeather({force:true});
 resume();await Promise.all([first,next]);assert.ok(w.readWeatherCache("基隆市"))
});
test("RL62 關天氣後仍查下一個城市",async()=>{
 let resume!:()=>void;const p=new Promise<void>(r=>resume=r);set({weatherSource:"wttr",user:{city:"基隆市"}});globalThis.fetch=async url=>{calls.push(String(url));await p;return Response.json(wttr)};
 const first=w.refreshRealWorldWeather();set({weatherEnabled:false});resume();await first;assert.equal(calls.length,1);
});
test("RL63 移除角色後的城市",async()=>{saveCharacters([{id:"a",name:"小禾"} as any]);set({user:{}});saveCharacters([]);await w.refreshRealWorldWeather();assert.equal(calls.length,0)});
test("對照 使用者和角色分屬紐約與台灣，關時間",()=>{
 kvSet(geoKey,JSON.stringify({[city]:{countryCode:"TW",timezone:"Asia/Taipei"}}));set({holidaysEnabled:true,user:{city,timeZone:"America/New_York"}});
 const at=Date.parse("2026-12-31T17:00Z");assert.doesNotMatch(turn({now:at,timeAware:false}),/元旦/);assert.match(turn({now:at}),/你這邊今天：元旦/);
});
test("RL65 氣象署結果缺值",()=>{cache({source:"cwa",rainChance:null});assert.doesNotMatch(turn(),/null%/)});
test("RL66 同名城選人口最多",async()=>{
 globalThis.fetch=async url=>String(url).includes("geocoding")?Response.json({results:[{...geo,population:50},{...geo,name:"臺北市近郊",population:500}]}):Response.json({current:{temperature_2m:9}});
 await w.refreshRealWorldWeather();assert.equal(w.readGeoCache(city)?.name,city);
});
test("RL67 使用 wttr 時並未找到天氣時區",()=>{
 const t=Date.parse("2027-01-01T00:10:00+08:00");const view=widget({settings:norm({weatherEnabled:true,user:{city,timeZone:"America/New_York"}}),location:null,now:t,readWeather:()=>w.parseWttr(wttr,city,t-1200000)});
 assert.ok(view.status==="ready"&&view.maxC===null)
});
test("對照 天氣開關、跨時區節日、未來一分鐘上界",async()=>{
 set({holidaysEnabled:true});await w.refreshRealWorldWeather();assert.match(turn({now:Date.parse("2027-01-01T01:00Z")}),/元旦/);
 assert.match(turn({now:Date.now()+60000}),/26°C/);assert.doesNotMatch(turn({now:Date.now()+62000}),/26°C/);
 set({weatherEnabled:false});assert.doesNotMatch(turn(),/26°C/)
});
test("對照 30 分鐘、3 小時、24 小時界線，零度、負數、小數、降雨 0",async()=>{
 const now=Date.now,n=now();try{Date.now=()=>n;cache({fetchedAt:n-1800000});assert.equal((await w.refreshRealWorldWeather()).updated,1);
 for(const age of [3*3600000,3*3600000+1,86400000,86400001]){
 cache({fetchedAt:n-age});const v=widget({settings:load(),location:null,now:n,readWeather:w.readWeatherCache});
 assert.equal(v.status==="ready",age<=86400000);assert.equal(turn().includes("25°C"),age<=3*3600000)}
 const item=w.parseWttr({current_condition:[{temp_C:"-0",FeelsLikeC:"-5.7"}],weather:[{hourly:[{chanceofrain:"0"}]}]},city,n)!;
 assert.deepEqual([item.tempC,item.feelsC,item.rainChance],[0,-6,0])
 }finally{Date.now=now}
});
test("對照 斷線失敗不清快取，同一城市共用工作",async()=>{
 cache({});globalThis.fetch=async()=>{throw Error("離線")};const [a,b]=await Promise.all([w.refreshRealWorldWeather({force:true}),w.refreshRealWorldWeather({force:true})]);
 assert.equal(a,b);assert.equal(a.failed,1);assert.equal(w.readWeatherCache(city)?.tempC,25)
});
