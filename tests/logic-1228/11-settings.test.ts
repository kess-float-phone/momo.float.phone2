import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/memory-kit";
import {parseWorldBookFromJson as parse} from "../../lib/settings-storage";
import {savePowerSave,readPowerSave,isPowerSaving} from "../../lib/power-save";
import {settleNumberDraft as number} from "../../lib/number-draft";
const entry=(e:object)=>parse(JSON.stringify({name:"匯入測試",entries:[{key:"雨",content:"下雨",...e}]}))?.entries[0];
test("control 正常與省電來回、寫入失敗",()=>{
 const attrs=new Set<string>();(globalThis as any).document={documentElement:{hasAttribute:(k:string)=>attrs.has(k),toggleAttribute:(k:string,b:boolean)=>b?attrs.add(k):attrs.delete(k)}};
 const original=localStorage.setItem;
 try{for(const b of [false,true,true,false])assert.deepEqual([savePowerSave(b),readPowerSave(),isPowerSaving()],[true,b,b]);
 localStorage.setItem=()=>{throw Error("quota")};assert.equal(savePowerSave(true),false);assert.equal(isPowerSaving(),false);
 }finally{localStorage.setItem=original;delete (globalThis as any).document}
});
test("control 0 機率、關閉條目與數字上下限",()=>{
 assert.equal(entry({uid:"0",probability:0})?.probability,0);assert.equal(entry({enabled:false})?.disable,true);
 assert.deepEqual(["","   ","0","1,000","９","🙂","1\n2","-2","4.8"," 88 "].map(t=>number(t,6,{min:0,max:50,integer:true})),[6,6,0,6,6,6,6,0,4,50]);
});
test("F01 世界書保留數值零編號",()=>assert.equal(entry({uid:0})?.uid,"0"));
test("F02 空白機率使用缺省值",()=>assert.equal(entry({probability:"  "})?.probability,100));
test("F03 排序欄不能寫入 NaN",()=>assert.ok(Number.isFinite(entry({insertion_order:"１"})?.insertion_order)));
