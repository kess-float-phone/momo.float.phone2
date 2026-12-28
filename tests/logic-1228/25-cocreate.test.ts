import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/memory-kit";
import {recordCoCreateProjectionEvent as add,loadCoCreateProjectionEntries as read,deleteCoCreateProjectionEntriesBySession as del} from "../../lib/cocreate-memory";
const put=(characterId:string,sessionId:string,chapterId:string,memory="舊")=>add({characterId,sessionId,chapterId,memory,timestamp:"2024-02-29T12:30:00Z",title:"書",partnerName:"甲",userName:"乙"});
test("control 同章更新、空文字、刪除與隔離",()=>{
 put("a","1","2");put("a","1","2","新");assert.equal(read("a")[0].memory,"新");assert.equal(put("a","1","3","  "),null);
 assert.equal(del("a","1"),1);assert.equal(del("a","1"),0);
});
test("CO1 第 41 筆和前 40 筆同分時不應丟新記憶",()=>{
 for(let i=0;i<41;i++)put("b","1",String(i));assert.ok(read("b").some(x=>x.chapterId==="40"));
});
test("CO2 不同作品章節合成的鍵不得互蓋",()=>{
 put("c","a_b","c");put("c","a","b_c");assert.equal(read("c").length,2);
});
