import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/black-market-record-text.test";
import {loadBlackMarketState as read,saveBlackMarketState as save,checkInBlackMarket as check,purchaseBlackMarketTheater as buy,normalizeBlackMarketTheaterTemplate as parse} from "../../lib/black-market-storage";
const t=(id:string)=>parse({id,title:"檔案"+id,price:1,openingHtml:"文字",aiInstruction:"測試"})!;
function full(){
 const s=read();s.wallet.balance=500;
 s.ownedTheaters=Array.from({length:200},(_,i)=>({localId:"l"+i,remoteTemplateId:"r"+i,templateSnapshot:t("r"+i),purchasedAt:new Date().toISOString(),status:"unused",useCount:0}));
 save(s);assert.equal(read().ownedTheaters.length,200);
}
test("control 同日重簽和已擁有的檔案不重扣",()=>{
 assert.ok(check().ok);assert.ok(!check().ok);full();assert.equal(buy(t("r199")).ok,false);assert.equal(read().wallet.balance,500);
});
test("RS1 第 201 件不能讓原先已擁有的消失",()=>{
 full();buy(t("new"));assert.ok(read().ownedTheaters.some(x=>x.remoteTemplateId==="r199"));
});
test("RS2 被擠掉的檔案不能再次扣點",()=>{
 full();buy(t("new"));const before=read().wallet.balance;buy(t("r199"));assert.equal(read().wallet.balance,before);
});
