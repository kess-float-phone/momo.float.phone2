import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {recordInterviewMagazineProjectionEvent as add,loadInterviewMagazineProjectionEntries as read,deleteInterviewMagazineProjectionEventForIssue as del} from "../../lib/interview-magazine-memory";
const sample={issueId:"i",issueNumber:1,title:"測試",theme:"花",userName:"乙",characterNames:["甲"],characterIds:["A","A"],timestamp:"2025-01-01T00:01:00+08:00",summary:"雨傘"};
test("control 空白、重複角色與刪刊",()=>{
 assert.equal(add({...sample,summary:"  "}),null);add(sample);add(sample);assert.equal(read("A").length,1);
 assert.equal(read("B").length,0);del("i");assert.equal(read("A").length,0);
});
test("I01 跨時區比對不得把較早的訪談重算",()=>{
 add(sample);assert.equal(read("A",{afterTimestamp:"2024-12-31T23:30:00Z"}).length,0);
});
test("I02 同一期改受訪者後，舊受訪者不應殘留紀錄",()=>{
 add(sample);add({...sample,characterIds:["B"],characterNames:["丙"]});assert.equal(read("A").length,0);
});
