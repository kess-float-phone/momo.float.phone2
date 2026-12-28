import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {settleRound,joinPlayerAction,splitPlayerAction,FREE_MODE_STARTED_TEXT,freeModeDeclarations} from "../../lib/map-round";
import {parseDmScene} from "../../lib/map-dm-parse";
import {addAgentToSave,createInitialSave} from "../../lib/map-storage";
import {generateMap} from "../../lib/map-engine";
import {travelledRoutes} from "../../lib/map-ink";
import * as e from "../../lib/map-rpg-engine";
const setup=()=>addAgentToSave(addAgentToSave(createInitialSave("w","a"),"a",""),"b","");
const doRound=(ev:any,save=setup(),main=false)=>settleRound(save,ev,{mainQuestStageCount:1,mainQuestEvent:main,actionText:"走",playerName:"小滿",nameOf:()=>"月",nodes:["城","塔","花園"].map((name,i)=>({id:"abc"[i],name,regionIdx:i,type:"l1"}))});
const parse=(p:any)=>parseDmScene(JSON.stringify({narration:"風鈴",...p}));
test("對照 MP1–3 已修、下界和去重",()=>{
 const v=doRound({advanceMainQuest:true,lost:["月:HP-3"],moveTo:{陌生人:"塔"}}).save;
 assert.equal(v.mainQuestStage,v.director.mainArc.currentStage);assert.deepEqual(v.agents.map(x=>x.hp),[97,100]);assert.deepEqual(v.discoveredNodes,["a"]);
 const m=doRound({advanceMainQuest:true,gained:["鑰匙","鑰匙"],lost:["HP-135"]},setup(),true).save;assert.deepEqual([m.hp,m.mainQuestStage,m.director.mainArc.currentStage,m.director.keyItems],[0,1,1,["鑰匙"]]);
});
test("對照 說做、符號、邊界、D100、午夜",()=>{
 for(const x of ["","0","-1","1.50","1,000","１２３"," 🌸 ","很長".repeat(6000),"走\n過去"]){const text=x.trim();assert.deepEqual(splitPlayerAction(joinPlayerAction(text,"看")), {speech:text,action:"看"})}
 const old=Math.random;try{for(const [roll,level] of [[12,"crit"],[13,"hard"],[30,"hard"],[31,"success"],[60,"success"],[61,"fail"],[95,"fail"],[96,"fumble"]] as const){Math.random=()=>(roll-.5)/100;assert.equal(e.rollD100(60).level,level)}Math.random=()=>0.15;assert.equal(e.shouldTriggerEncounter(true),false)}finally{Math.random=old}
 assert.deepEqual(e.advanceTime("night"),{time:"morning",newDay:true});assert.equal(e.advanceTime("night",0).time,"night");
});
test("AV118 末段再次推進",()=>{const once=doRound({advanceMainQuest:true},setup(),true).save;const v=doRound({advanceMainQuest:true},once,true).save;assert.equal(v.director.mainArc.currentStage,v.mainQuestStage)});
test("AV119 玩家名字扣血",()=>assert.equal(doRound({lost:["小滿:HP-5"]}).save.hp,95));
test("AV120 重複物品重複顯示",()=>assert.equal(doRound({gained:["鑰匙","鑰匙"]}).notes[0].text,"獲得：鑰匙"));
test("AV121 並無這項物品",()=>assert.equal(doRound({lost:["銀幣"]}).notes.length,0));
test("AV122 重複傷害",()=>assert.equal(doRound({lost:["HP-10","HP-10"]}).save.hp,90));
test("AV123 體質只降一點卻報五",()=>{const s=setup();s.playerStats.con=2;assert.equal(doRound({lost:["體質-5"]},s).notes[0].text,"體質 -1")});
test("AV124 空白造名字",()=>assert.deepEqual(parse({gained:"藥草 、 水"}).gained,["藥草","水"]));
test("AV125 無的陣列",()=>assert.deepEqual(parse({gained:["無"]}).gained,[]));
test("AV126 逗號數字",()=>assert.deepEqual(parse({gained:"金幣1,000枚"}).gained,["金幣1,000枚"]));
test("AV127 模型原文的反引號",()=>{const q="請輸入"+String.fromCharCode(96).repeat(3)+"json";assert.equal(parse({narration:q}).narration,q)});
test("AV128 角秒被換掉",()=>assert.equal(parse({narration:"東經120°20′10″"}).narration,"東經120°20′10″"));
test("AV129 未完成外框以內層結尾",()=>{const result=parseDmScene('{"narration":"等等","move_to":{"月":"塔"}');assert.ok(result.choices.length)});
test("AV130 角色台詞充當交流分隔",()=>{const a=freeModeDeclarations([{type:"system",text:FREE_MODE_STARTED_TEXT},{type:"player",speaker:"小滿",text:"等等"},{type:"character",speaker:"月",text:FREE_MODE_STARTED_TEXT}] as any,"小滿",["月"]);assert.equal(a[0].speech,"等等")});
test("AV131 動作包含分隔",()=>{const a="念出「走」\n做：轉身";assert.equal(splitPlayerAction(joinPlayerAction("等等",a)).speech,"等等")});
test("AV132 全形數字扣血",()=>assert.equal(doRound({lost:["HP-５"]}).save.hp,95));
test("AV133 負步數",()=>assert.equal(e.advanceTime("morning",-1).time,"night"));
test("AV134 小數步數",()=>assert.ok(e.advanceTime("morning",0.5).time));
const data=JSON.parse(readFileSync("public/countries.geo.json","utf8"));
function build(seed=123,geo=data){return generateMap({seed,map_settings:{title:"山",header:"圖"},regions:["a","b","c"].map((id,i)=>({id,l1_name_cn:id,l1_name_en:id,river_count:0,geography:"plains",adjacent_to:i===1?["a","c"]:["b"],l2_nodes:["森林","古塔"],l3_nodes:["井"]}))},geo)}
test("對照 同種子及可達性",()=>{const a=build();assert.deepEqual(a,build());const ids=new Set(["a"]);for(let i=0;i<a.edges.length;i++)for(const [x,y] of a.edges){if(ids.has(x))ids.add(y);if(ids.has(y))ids.add(x)}assert.equal(ids.size,12)});
test("AV135 幹道寫兩遍",()=>{const a=build();assert.equal(a.trunkRoutes.length,new Set(a.trunkRoutes.map(r=>r.path)).size)});
test("AV136 空地形所有點重合",()=>{const a=build(1,{features:[]});assert.equal(new Set(a.l1Nodes.map(n=>n.x+","+n.y)).size,3)});
test("AV137 非相鄰也鄰接",()=>{const a=build();assert.equal(e.getAdjacentNodeIds("a",a).length,a.edges.filter(edge=>edge.includes("a")).length)});
test("AV138 折返後路線連錯",()=>{const map=build();const s=setup();s.visitedNodes=["a","b"];s.currentNodeId="b";const back=doRound({moveTo:"城"},s).save;const after=doRound({moveTo:"花園"},back).save;const ab="M 0 0 L 8 0",ac="M 0 0 L 8 8",bc="M 8 0 L 8 8";const m={...map,l1Nodes:["a","b","c"].map((id,i)=>({id,x:i?8:0,y:i===2?8:0,nameCn:id,nameEn:id})),edges:[["a","b"],["b","c"],["a","c"]],trunkRoutes:[ab,ac,bc].map(path=>({path}))} as any;assert.equal(travelledRoutes(m,after.visitedNodes).at(-1),ac)});
