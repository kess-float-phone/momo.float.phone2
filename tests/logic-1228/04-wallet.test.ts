import test from "node:test";
import assert from "node:assert/strict";
import {newChar} from "../memory/helpers/memory-kit";
import {loadWalletState,payWithWalletBalance,creditWalletBalance} from "../../lib/wallet-storage";
import {deleteChatMessagesByIds,loadChatMessages,pushChatMessage} from "../../lib/chat-storage";
import {settleTransfer,retractMessage,redPacketShare,parseMoneyInput} from "../../lib/chat-money";
const balance=()=>loadWalletState().balance;
function send(){
 const {sid}=newChar();
 const paid=payWithWalletBalance({title:"測試",amount:5,detail:"測試",category:"測試"});
 assert.ok(paid.transaction);
 return pushChatMessage({sessionId:sid,content:"",role:"user",mediaType:"transfer",mediaData:{amount:5,status:"pending",count:1,walletTransactionId:paid.transaction.id}});
}
test("control 未刪除時重複退回只退一次，餘額不足不扣款",()=>{
 const start=balance(),m=send();
 settleTransfer(m,false);settleTransfer(m,false);assert.equal(balance(),start);
 assert.equal(payWithWalletBalance({amount:start+100,detail:"測試",title:"試算",category:"測試"}).ok,false);assert.equal(balance(),start);
});
test("W01 已退回並刪除，再處理舊訊息不能多退一次",()=>{
 const start=balance(),m=send();assert.ok(settleTransfer(m,false));assert.equal(balance(),start);
 assert.ok(deleteChatMessagesByIds(m.sessionId,[m.id]));
 assert.equal(loadChatMessages(m.sessionId).length,0);
 retractMessage(m);assert.equal(balance()-start,0);
});
test("W02 紅包總額換算後不能為無限大",()=>{
 const {amount,error}=parseMoneyInput("1"+"0".repeat(307));
 assert.ok(error||Number.isFinite(amount),String(amount));
});
test("control 金額格式、零錢與末位分配",()=>{
 for(const s of [""," ","0","-1","1,000","１","🙂","1\n2","0.001"])assert.equal(parseMoneyInput(s).amount,0);
 assert.equal(parseMoneyInput(" 0.02 ",2).amount,0.02);assert.ok(parseMoneyInput(".01",2).error);
 assert.equal(redPacketShare({amount:.03,count:2,claimedBy:["甲"],claimedAmounts:{"甲":.01}}),.02);
});
test("W03 虛擬錢包入帳溢位不能清空原有餘額",()=>{
 const before=balance();assert.ok(before>0);const result=creditWalletBalance(1e307,"測試","極大值");
 assert.deepEqual([result.ok,balance()],[false,before]);
});
