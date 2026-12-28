import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/weather-widget.test";
import {saveWidgets,loadWidgets,canPlaceWidget as fits,buildOccupancyGrid as grid} from "../../lib/widget-storage";
import {validateMenstrualSettings as check,startCurrentPeriod as start,finishCurrentPeriod as end,loadMenstrualConfig,saveMenstrualConfig} from "../../lib/menstrual-storage";
const w={id:"w",page:1,type:"clock",size:"1x1",row:1,col:1} as any;
test("control 空格、占用、越界與頁面隔離",()=>{
 const g=grid([],[w],1);assert.ok(!fits(g,"1x1",1,1));assert.ok(fits(g,"1x1",g.length,g[0].length));
 assert.ok(!fits(g,"1x1",0,1));assert.ok(!fits(g,"1x1",g.length+1,1));assert.ok(fits(grid([],[w],2),"1x1",1,1));
});
test("control 日曆共用模組的週期界線、閏日及重複結束",()=>{
 for(const cycleLength of [21,60])assert.equal(check({cycleLength,periodLength:2}),null);
 start("2024-02-29");assert.equal(end("2024-02-28").saved,false);assert.ok(end("2024-03-01").saved);assert.ok(!end("2024-03-01").saved);
});
test("DS1 老資料中未知的小工具尺寸不能讓排版拋錯",()=>{
 saveWidgets([w,{...w,id:"bad",size:"bad"}]);
 assert.doesNotThrow(()=>grid([],loadWidgets(),1));
});
test("DS2 小數列號不能導致整頁無法產生格線",()=>{
 saveWidgets([w,{...w,id:"bad2",row:1.5}]);assert.doesNotThrow(()=>grid([],loadWidgets(),1));
});
test("DS3 全形週期不可無提示寫成最小天數",()=>{
 const values={cycleLength:Number("２８"),periodLength:5};
 if(!check(values))assert.equal(saveMenstrualConfig({...loadMenstrualConfig(),...values}).cycleLength,28);
});
