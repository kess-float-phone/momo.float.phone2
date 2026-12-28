import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/music-queue.test";
import {parseLrc as parse,mergeTranslation as merge,findLyricIndex as find,setListenTogetherOff as set,isListenTogetherOff as off} from "../../lib/music-lyrics";
test("control 空、多時標、精確邊界和場次隔離",()=>{
 assert.equal(find([],0),-1);const lines=parse("[00:03][00:01] A ");assert.deepEqual([.9,1,3].map(t=>find(lines,t)),[-1,0,1]);
 set("a",true);assert.ok(off("a")&&!off("b"));set("a",false);
});
test("MU1 相隔 20ms 的文字也要配對",()=>assert.equal(merge(parse("[00:01.24]A"),"[00:01.26]B")[0].trans,"B"));
test("MU2 同半秒內精確對上的第一筆不能被第二筆蓋掉",()=>{
 assert.deepEqual(merge(parse("[00:01.01]A\n[00:01.10]B"),"[00:01.01]X\n[00:01.10]Y").map(x=>x.trans),["X","Y"]);
});
test("MU3 明寫正號和省略正號的偏移量相同",()=>assert.deepEqual(parse("[offset:+200]\n[00:01]A"),parse("[offset:200]\n[00:01]A")));
