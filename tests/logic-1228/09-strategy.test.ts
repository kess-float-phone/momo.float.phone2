import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/memory-kit";
import {parseQuizPick as pick,parseSceneOutput as scene,clampAffection as clamp,gamesToDropForNew as drop,answeredRounds} from "../../lib/strategy-book";
const games=Array.from({length:51},(_,i)=>({id:String(i),updatedAt:new Date(1e12+i).toISOString()} as any));
test("control 49/50/51 局、0 號答案、四捨五入與負號",()=>{
 for(const n of [0,1,49,50,51])assert.equal(drop(games.slice(0,n)).length,Math.max(0,n-49));
 assert.deepEqual([-.5,0,1.5,101].map(clamp),[0,0,2,100]);
 assert.equal(answeredRounds({mode:"quiz",rounds:[{picked:0},{}]} as any),1);
 assert.equal(pick("【選擇】Ｂ")?.picked,1);assert.equal(scene("【心動】－5\n【劇情】冬天到了。")?.delta,-5);
});
test("S01 選擇內英文單字 cannot 不是 C",()=>assert.equal(pick("【選擇】cannot decide"),null));
test("S02 全形心動分數和半形相同",()=>assert.equal(scene("【心動】－５\n【劇情】冬天到了。")?.delta,-5));
