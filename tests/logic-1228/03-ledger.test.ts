import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {localFn} from "./extract";
import * as numberDraft from "../../lib/number-draft";
import {summarizeMonth,loadLedger,saveLedger,shiftMonth,LEDGER_ENTRY_CAP,INCOME_CATEGORY} from "../../lib/ledger";
const f="components/ledger/ledger-app.tsx";
const item=(amount:number,i=0)=>({amount,date:"2024-02-29",id:String(i),type:"expense" as const,category:"餐飲",note:""});
function edit(amount:string,op="add",entries:any[]=[]){
 let data={budget:1500,entries},focus=false;
 const nop=()=>{};
 const commit=localFn(f,"commit",{setData:(v:any)=>{data=v},saveLedger});
 const doIt=localFn(f,op,{...numberDraft,setAmountNote:nop,setBudgetNote:nop,setBudgetText:nop,data,amount,amountRef:{current:{focus:()=>focus=true}},budgetText:amount,kind:"expense",note:" 前\n🙂 ",category:"餐飲",date:"2024-02-29",commit,INCOME_CATEGORY,setEditingBudget:nop,setNote:nop,setAmount:nop,setAddedId:nop,setMonth:nop});
 doIt();return {...data,focus};
}
test("L01 千分位預算不可清空舊值",()=>{
 edit("2,000","saveBudget");assert.ok([1500,2000].includes(loadLedger().budget),"重讀 "+loadLedger().budget);
});
test("L02 支出接受畫面顯示的千分位格式或給格式提示",()=>{
 const v=edit("1,200");assert.deepEqual(v.entries.map(x=>x.amount),[1200]);
});
test("L03 最小金額不可存成零",()=>assert.deepEqual(edit("0.001").entries.map(x=>x.amount),[]));
test("L04 0.10 加 0.20 剛好花完 0.30",()=>{
 const {spent}=summarizeMonth([item(.1),item(.2,1)],"2024-02");
 assert.equal(localFn(f,"percentText")(spent,.3),"100%");
});
test("L05 同日新支出應在舊支出上方",()=>{
 assert.deepEqual(summarizeMonth([item(5,1),item(8,2)],"2024-02").list.map(x=>x.id),["2","1"]);
});
test("L06 達到上限再新增一筆，重開前後的筆數應一致",()=>{
 const full=Array.from({length:LEDGER_ENTRY_CAP},(_,i)=>item(1,i));
 const {entries}=edit("1","add",full);assert.equal(entries.length,loadLedger().entries.length);
});
test("L07 有限大數換算成分溢位不能寫入",()=>{
 const v=edit("1e307");assert.ok(v.entries.every(x=>Number.isFinite(x.amount)),String(v.entries[0]?.amount));
});
test("control 正常小數、無效輸入、跨年、閏日、空月",()=>{
 assert.deepEqual(edit(" 125.50 ").entries.map(x=>[x.amount,x.note]),[[125.5,"前\n🙂"]]);
 for(const s of [""," ","0","-1","🙂","字".repeat(20000)])assert.equal(edit(s).entries.length,0);
 assert.equal(shiftMonth("2025-01",-1),"2024-12");assert.equal(summarizeMonth([item(1)],"2024-03").list.length,0);
});
test("L08 純數字極大金額不能轉成無限大",()=>{
 const result=edit("1"+"0".repeat(307));
 assert.ok(result.entries.every(x=>Number.isFinite(x.amount)),String(result.entries[0]?.amount));
});
test("L09 1.005 元應四捨五入為 1.01",()=>assert.equal(edit("1.005").entries[0]?.amount,1.01));
