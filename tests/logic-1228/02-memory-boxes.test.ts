import {newChar,put,setModel} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/memory-storage";
import {runUnbox} from "../../lib/memory-unbox";
import {restoreLastUnbox,unboxBoxes} from "../../lib/memory-unbox-runner";
import {recallPool,expandRecalledBoxes} from "../../lib/memory-boxes";
import {integrateBox} from "../../lib/memory-box-runner";
import {withMemoryDate} from "../../lib/memory-date-edit";
import {buildTextMergeRecord,planTextMergeUndo,loadTextMergeRecords,saveTextMergeRecords} from "../../lib/memory-text-dedupe";
import {parseCalibrationResult} from "../../lib/memory-calibration";
import {howKnownNote,settleHowKnown} from "../../lib/memory-how-known";
async function group(){
 const {id}=newChar({},{vectorRecallEnabled:false}),boxId=id+"box";
 const a=await put(id,id+"a","密語甲",{metadata:{boxId}}),b=await put(id,id+"b","乙",{metadata:{boxId}});
 const ids=[a.id,b.id];
 const box=await put(id,boxId,"12/1 密語甲和乙",{embedding:[1,0],metadata:{origin:"box",memberIds:ids,integratedIds:ids,integratedCount:1,integratedAt:a.createdAt}});
 const load=()=>db.loadMemoryEntries(id);
 const recalled=async()=>recallPool(await load()).map(e=>e.content).join("");
 return {id,box,a,b,boxId,load,recalled};
}
test("對照 原盒可用，直接刪除成員即停用，備份失敗不動原盒",async()=>{
 const {box,boxId,a,load,recalled}=await group();
 assert.equal(await recalled(),box.content);
 await assert.rejects(runUnbox([boxId],{load,backup:async()=>{throw Error("full")},remove:db.deleteMemoryEntries,save:db.saveMemoryEntry}));
 assert.equal((await load()).length,3);
 await db.deleteMemoryEntry(a.id);assert.equal(await recalled(),"乙");
});
test("ME101 拆盒後刪一條再復原不可召回已刪密語",async()=>{
 const {id,boxId,a,recalled}=await group();
 await unboxBoxes(id,[boxId]);await db.deleteMemoryEntry(a.id);await restoreLastUnbox(id);
 assert.doesNotMatch(await recalled(),/密語甲/);
});
test("ME102 拆盒後全刪不能召回空盒的經過",async()=>{
 const {id,boxId,a,b,recalled}=await group();
 await unboxBoxes(id,[boxId]);await db.deleteMemoryEntries([a.id,b.id]);await restoreLastUnbox(id);
 assert.equal(await recalled(),"");
});
test("ME103 成員寫入回 false 不可刪盒回成功",async()=>{
 const {load,boxId}=await group();
 const result=await runUnbox([boxId],{load,backup:async()=>{},remove:db.deleteMemoryEntries,save:async()=>false}).catch(()=>null);
 assert.deepEqual([result?.boxes||0,(await load()).length],[0,3]);
});
test("ME104 拆盒等備份時刪成員，結束後不能復活",async()=>{
 const {load,boxId,a}=await group();
 await runUnbox([boxId],{load,backup:()=>db.deleteMemoryEntry(a.id),remove:db.deleteMemoryEntries,save:db.saveMemoryEntry});
 assert.equal((await load()).some(e=>e.id===a.id),false);
});
test("ME105 整合結果改了不能沿用舊向量",async()=>{
 const {id,boxId,load}=await group();setModel(()=>"整段重寫");
 const result=await integrateBox(id,"阿澈",boxId);assert.equal(result.success,true);
 assert.equal((await load()).find(e=>e.id===boxId)?.embedding,undefined);
});
test("ME106 整合途中更改日期，舊日期不應寫回",async()=>{
 const {id,boxId,a,recalled}=await group();
 setModel(async()=>{await db.saveMemoryEntry(withMemoryDate(a,"2024-03-01","Asia/Taipei",new Date().toISOString()));return "過期的舊日期"});
 await integrateBox(id,"阿澈",boxId);assert.doesNotMatch(await recalled(),/過期的舊日期/);
});
test("ME107 重複 ID 不應重複展開",async()=>{
 const {box,a}=await group();const copy={...box,metadata:{...box.metadata,memberIds:[a.id,a.id]}};
 assert.equal(expandRecalledBoxes([copy],[copy,a],null,100,s=>s.length).filter(e=>e.id===a.id).length,1);
});
function merge(a:any){
 return buildTextMergeRecord({target:a,mergedTarget:a,item:{content:"第二條",importance:0.5,howKnown:"guess",tags:[]} as never,now:Date.now(),timeSpan:"",sourceApp:"chat"});
}
test("ME108 拆盒後分開合併，不能重新附上舊盒 ID",async()=>{
 const {id,boxId,a,load}=await group();const record=merge(a);await unboxBoxes(id,[boxId]);
 assert.equal(planTextMergeUndo(record,(await load()).find(e=>e.id===a.id),id,Date.now()).restoredTarget?.metadata?.boxId,undefined);
});
test("ME109 分開被併掉的猜測要保留來源",async()=>{
 const {id,a}=await group();assert.equal(planTextMergeUndo(merge(a),a,id,Date.now()).revived.metadata?.howKnown,"guess");
});
test("ME110 同批重複合併備份不應占兩格",async()=>{
 const {id,a}=await group();await saveTextMergeRecords(id,[merge(a),merge(a)]);assert.equal(loadTextMergeRecords(id).length,1);
});
test("ME111 校準的空 JSON 物件不能當正文",()=>assert.equal(parseCalibrationResult("{}"),null));
test("ME112 故事主角名有夢，仍要附上故事警告",async()=>{
 const {id}=newChar();assert.match(howKnownNote(await put(id,"x","小夢答應出席",{metadata:{howKnown:"story"}})),/故事/);
});
test("ME113 沒有使用者來源不應直接標親口說",()=>{
 assert.notEqual(settleHowKnown({said:"user",content:"她喜歡游泳",story:false,proof:[],sources:[],events:[{id:"a",content:"我去游泳",sourceApp:"chat",byUser:false}],names:["她"]}),"user");
});
test("對照 校準空白、上限、超長、換行、引號與實際故事",()=>{
 for(const [input,out] of [["   ",null],["「甲\n乙」","甲\n乙"],["字".repeat(600),"字".repeat(600)],["字".repeat(601),null]])assert.equal(parseCalibrationResult(input),out);
 assert.equal(howKnownNote({content:"故事裡的角色",metadata:{howKnown:"story"}} as never),"");
});
