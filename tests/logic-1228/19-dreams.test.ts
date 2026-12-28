import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/dream-edit.test";
import {newDreamStory,saveDreamStory as save,loadDreamStories as read,deleteDreamStory as remove,editDreamStoryTurn as edit} from "../../lib/dream-story";
import {saveDreamReadPosition as mark,resolveDreamReadPosition as position} from "../../lib/dream-read-position";
const sample=()=>({...newDreamStory("a","河邊"),turns:["甲","乙"].map(text=>({role:"char" as const,text,at:1}))});
test("DR1 另一頁刪掉後，舊編輯不應復活整場夢",()=>{
 const d=sample();save(d);remove(d.id);assert.ok(!read().some(x=>x.id===d.id));
 try{edit(d,0,"修改")}catch{}
 assert.ok(!read().some(x=>x.id===d.id));
});
test("DR2 兩頁改不同段，不能把先存那段還原",()=>{
 const d=sample();save(d);edit(d,0,"新的甲");edit(d,1,"新的乙");
 assert.equal(read().find(x=>x.id===d.id)?.turns[0].text,"新的甲");
});
test("DR3 閱讀位置同毫秒滿 60 筆要保留新存的第 61 筆",()=>{
 const old=Date.now;try{Date.now=()=>1;for(let i=0;i<=60;i++)mark("d"+i,{turn:0,ratio:.5})}finally{Date.now=old}
 assert.equal(position("d60",3).ratio,.5);
});
