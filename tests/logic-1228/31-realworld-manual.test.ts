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

import * as rel from "../../lib/real-world/relationship";
import * as money from "../../lib/real-world/money";
import * as tone from "../../lib/real-world/tone-samples";
import * as profile from "../../lib/real-world/self-profile";
import {resolveCharacterEra,ancientHourLabel} from "../../lib/real-world/era";
import {recordAiSelfActualModel} from "../../lib/real-world/ai-self-model";
import {composeRealWorldMessage,insertRealWorldMessage,dropLinesAlreadySent} from "../../lib/real-world/chat-hint";
import {formatPromptEventLabel,stripPromptEventTimestamps,formatPromptTimestamp} from "../../lib/prompt-time";
import {localDateIso} from "../../lib/real-world/holidays";
import {getSystemTimeZone} from "../../lib/character-time";
import {importWeatherAppData} from "../../lib/real-world/migration";
for(const [id,worldView] of [["RL01","parallel"],["RL02","aware_fiction"]]) test(id+" 預設見面一致",()=>{
 configure({worldView});assert.equal(rel.getMeetMode("a").mode,"yes");assert.doesNotMatch(turn(),/無法真的見面/);
});
for(const [id,relationNote] of [["RL03","只是朋友，不會交往"],["RL04","前男友，早已分手"],["RL05","純同事，拒絕了他的告白"],["RL06","只是朋友，不是男女朋友"],["RL07","純朋友，從沒在一起過，他有女朋友"],["RL08","很好的朋友，並無曖昧關係，非戀愛關係，非情侶，不談戀愛"]])test(id+" "+relationNote,()=>{
 configure({relations:["朋友"],relationNote});assert.equal(rel.isRomanticRelationship("a"),false);
});
test("RL09 同名成員關係可分辨",()=>{
 save(norm({characters:{a:{relations:["伴侶"]},b:{relations:["同事"]}}}));
 const names=[{id:"a",name:"小禾"},{id:"b",name:"小禾"}];
 const block=rel.buildRelationshipGroupBlock(names,"小滿");
 assert.ok(!block.includes("伴侶")||new Set([...block.matchAll(/^- (.+?)：和/gm)].map(m=>m[1])).size===2);
});
test("RL10 平行明選能見面，群聊仍限手機",()=>{
 configure({worldView:"parallel",meetMode:"yes"});assert.match(turn(),/可以實際見面/);
 assert.doesNotMatch(prompt.buildRealWorldGroupBlock([{id:"a",name:"小禾"}],"小滿"),/只靠手機/);
});
test("RL11 只設定使用者所在地",()=>{
 configure({}, {user:{city:"台中"}});assert.match(prompt.buildRealWorldGroupBlock([{id:"a",name:"小禾"}],"小滿"),/台中/);
});
test("RL12 特殊方式空白",()=>{
 configure({worldView:"same",meetMode:"special",meetNote:"  "});assert.match(turn(),/特殊/);
});
test("RL13 200 字截斷表情",()=>{tone.addToneSample("a","字".repeat(199)+"😃");assert.ok(tone.buildToneSamplesBlock("a").isWellFormed())});
test("RL14 交接檔案截斷表情",()=>{profile.saveAiSelfProfile("a","字".repeat(1199)+"😃");assert.ok(profile.buildAiSelfProfileLine("a").isWellFormed())});
test("RL15 同前綴不同語氣被當重複",()=>{
 const start="字".repeat(200);tone.addToneSample("b",start+"🥰");assert.ok(tone.addToneSample("b",start+"😡"));
});
test("RL16 句尾否定被截掉",()=>{tone.addToneSample("c","字".repeat(197)+"我願意才怪");assert.doesNotMatch(tone.buildToneSamplesBlock("c"),/我願意$/)});
test("RL17 斷行清理後重複",()=>{tone.addToneSample("d","明天\n再去");tone.addToneSample("d","明天 再去");assert.equal(tone.buildToneSamplesBlock("d").split("明天 再去").length,2)});
test("RL18 交接沒有自我檔案",()=>{configure({worldView:"ai_self"});profile.saveAiSelfProfile("a","");recordAiSelfActualModel("a","A");recordAiSelfActualModel("a","B");assert.doesNotMatch(turn(),/先讀你的自我檔案/)});
test("RL19 匯入覆蓋授權碼",()=>{configure({}, {cwaAuthCode:"CWA-TEST-new"});importWeatherAppData({found:true,cities:[],hasAuthCode:true,authCode:"CWA-TEST-old"});assert.equal(load().cwaAuthCode,"CWA-TEST-new")});
test("RL20 時間感知關閉，帶括號紀年",()=>{
 configure({worldView:"parallel",eraName:"星(東)",eraYear:52,eraAnchor:2026});
 const label=formatPromptEventLabel("私聊","2026-01-01T16:00Z",true,{era:resolveCharacterEra("a")!});
 assert.equal(stripPromptEventTimestamps(label),"[私聊]");
});
test("RL21 時區指定後預設時間戳",()=>{
 configure({}, {user:{timeZone:"America/New_York"}});assert.equal(getSystemTimeZone(),"America/New_York");
 assert.equal(formatPromptTimestamp("2026-12-31T17:00Z"),"(2026-12-31 12:00)");
});
test("RL22 系統示範錯誤句子不該消去正式設定",()=>{
 const text="你和小滿的關係：同事。照這個關係互動。";assert.deepEqual(dropLinesAlreadySent([text],[{role:"system",content:"禁止說「"+text+"」"}]),[text])
});
test("對照 金錢卡、預設、偶爾、遠距、不能見面",()=>{
 for(const [v,m,allowed] of [["default","",true],["same","no",false],["same_far","",true],["parallel","yes",false],["ai_self","yes",false],["aware_fiction","special",false]]){
 configure({worldView:v,meetMode:m});assert.equal(money.canSendRealMoney("a"),allowed);
 assert.equal(money.dropCrossWorldMoneyParts(["transfer","red_packet","payment_request","text"].map(mediaType=>({mediaType})),"a").length,allowed?4:1)
 }
});
test("對照 同句、插入順序、改模型一次、空白刪除、想像不帶檔案",()=>{
 const msgs=[{role:"system",content:"### 此刻"}];const text=composeRealWorldMessage([" 可見 ",""],["  "]);
 assert.ok(insertRealWorldMessage(msgs,text,content=>({role:"system",content})));
 assert.equal(msgs[0].content,text);assert.equal(insertRealWorldMessage(msgs,text,()=>msgs[0]),false);
 assert.deepEqual(dropLinesAlreadySent(["可以見面"],[{role:"system",content:"不可以見面"}]),["可以見面"]);
 configure({worldView:"ai_self"});profile.saveAiSelfProfile("a","只對自己說");recordAiSelfActualModel("a","舊");recordAiSelfActualModel("a","新");
 assert.match(turn(),/交接/);assert.match(turn(),/只對自己說/);assert.doesNotMatch(prompt.buildAppRealWorldBlock({...input,imaginative:true}),/只對自己說/);
 recordAiSelfActualModel("a","新");assert.doesNotMatch(turn(),/交接/);profile.saveAiSelfProfile("a","   ");assert.equal(profile.getAiSelfProfile("a"),undefined);
});
test("對照 語氣 0/1/5/6、空白、重複、刪除",()=>{
 assert.deepEqual(tone.getToneSamples("x"),[]);assert.equal(tone.addToneSample("x","   \n "),false);
 for(let i=0;i<6;i++)assert.ok(tone.addToneSample("x"," "+i+" "));
 assert.equal(tone.addToneSample("x","5"),false);assert.deepEqual(tone.getToneSamples("x"),["5","4","3","2","1"]);
 tone.removeToneSample("x",1);assert.deepEqual(tone.getToneSamples("x"),["5","3","2","1"]);
});
test("對照 跨年、星期天到星期一、閏日、子時、跨月",()=>{
 for(const [stamp,tw,ny] of [["2026-12-31T16:00Z","2027-01-01","2026-12-31"],["2024-02-29T16:00Z","2024-03-01","2024-02-29"],["2026-12-27T16:00Z","2026-12-28","2026-12-27"]]){
 assert.equal(localDateIso("Asia/Taipei",new Date(stamp)),tw);assert.equal(localDateIso("America/New_York",new Date(stamp)),ny)}
 assert.equal(ancientHourLabel(23),"子時初");assert.equal(ancientHourLabel(0),"子時正")
});
