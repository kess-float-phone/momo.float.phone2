import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/package-track.test";
import {saveParcels,loadParcels,isPlausibleTrackingNumber as valid,latestSnapshot} from "../../lib/package-storage";
const good={id:"a",trackingNumber:"A1234567",snapshots:{}} as any;
test("control 單號 7/8/64/65 和空白",()=>{
 assert.deepEqual([7,8,64,65].map(n=>valid("a".repeat(n))),[false,true,true,false]);assert.ok(valid(" 1234\n5678 "));assert.ok(!valid("１２３４５６７８"));
});
test("PK1 一筆數字型末端單號不能害其他包裹消失",()=>{
 saveParcels([good,{...good,id:"b",lastMileNumber:12345678}]);assert.ok(loadParcels().some(x=>x.id==="a"));
});
test("PK2 不相關舊單號快照不能當成現有單號結果",()=>assert.equal(latestSnapshot({...good,snapshots:{B1234567:{status:"delivered"}}}),null));
