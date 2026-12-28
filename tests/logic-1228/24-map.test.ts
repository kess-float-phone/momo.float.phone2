import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/map-dm-parse.test";
import {settleRound} from "../../lib/map-round";
const base={hp:10,director:{mainArc:{currentStage:0,stageResults:[]},keyItems:[]},mainQuestStage:0,agents:["a","b"].map(characterId=>({characterId,hp:10})),discoveredNodes:[],visitedNodes:[],journal:[]};
const round=(event:any,main=false)=>settleRound(base as any,event,{mainQuestEvent:main,mainQuestStageCount:2,nodes:[{name:"城",id:"c",regionIdx:1} as any],actionText:"",playerName:"我",nameOf:()=>"月"}).save;
test("control 主線、去重和扣血下界",()=>{
 const r=round({advanceMainQuest:true,gained:["鑰匙","鑰匙"],lost:["HP-15"]},true);assert.deepEqual([r.hp,r.mainQuestStage,r.director.mainArc.currentStage,r.director.keyItems],[0,1,1,["鑰匙"]]);
});
test("MP1 支線收到推進指令時兩個進度欄應一致",()=>{
 const r=round({advanceMainQuest:true});assert.equal(r.mainQuestStage,r.director.mainArc.currentStage);
});
test("MP2 同名角色不能一起扣血",()=>assert.ok(round({lost:["月:HP-3"]}).agents.some(a=>a.hp===10)));
test("MP3 不存在的人移動不能替玩家解鎖區域",()=>assert.deepEqual(round({moveTo:{陌生人:"城"}}).discoveredNodes,[]));
