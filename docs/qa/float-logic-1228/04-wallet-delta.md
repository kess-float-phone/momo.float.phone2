# 錢包 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新版套件重現 9 例（含原 WA21），另列懷疑 5 例，通過 53 例。

請執行 04-wallet-recheck，補舊測試缺的 clipText，WA31 也照現在群聊的呼叫傳角色編號。原 58 例有 52 例通過，6 例仍失敗，沿用原編號。加上 9 例合計 67 例。下表同時收錄新版重現和更新過測試的舊項。另核對 lib/wallet-storage.ts 相對 #409 的變更，與購物共用。測試用暫存資料、替代聊天讀寫及固定 API 回覆，呼叫真正的錢包函式。WY01–02 從同扣款或同訂單的兩份訊息開始，未主張一般單則連按就能發生。WY03–05 直接傳兩個可辨識的編號。未操作實際帳戶。WX01 仍列懷疑，貼上換行經過單行輸入框前後的結果待確認。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[WY01](../../../tests/logic-1228/04-wallet-recheck.test.ts#L379)|高|退款判重在第 301 筆失效<br>[lib/chat-money.ts:50-57](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts#L50-L57)<br>[lib/wallet-storage.ts:128-140](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/wallet-storage.ts#L128-L140)|先退 5，放入 300 筆較新的交易，再退同扣款的匯入副本|餘額又加 5。只有 299 筆較新的則不會|退款識別應獨立於可見歷史|
|[WY02](../../../tests/logic-1228/04-wallet-recheck.test.ts#L380)|高|同單兩則代付各扣一次<br>[lib/chat-money.ts:112-124](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts#L112-L124)<br>[lib/wallet-storage.ts:483-512](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/wallet-storage.ts#L483-L512)|兩則待代付訊息綁同一 shoppingOrderId，分別接受 5 元|餘額 10000 變 9990|第二次應沿用第一筆扣款|
|[WY03](../../../tests/logic-1228/04-wallet-recheck.test.ts#L386)|中|同名不同編號不能各領一份<br>[lib/chat-money.ts:67-79](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts#L67-L79)|兩份共 5 元，甲乙都叫晴，甲先領 2.5，乙再領|乙回空值|以編號分開，乙可領剩下 2.5|
|[WY04](../../../tests/logic-1228/04-wallet-recheck.test.ts#L391)|中|同名者拒收會擋領<br>[lib/chat-money.ts:67-71](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts#L67-L71)<br>[lib/chat-money.ts:171-179](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts#L171-L179)|甲拒領，乙用另一編號同名找紅包|無候選|乙仍可領|
|[WY05](../../../tests/logic-1228/04-wallet-recheck.test.ts#L397)|中|收款人與發款人同名<br>[lib/chat-money.ts:171-179](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts#L171-L179)|發款人叫晴，指定另一位晴且收款編號符合|找不到該筆|區分兩人|
|[WY06](../../../tests/logic-1228/04-wallet-recheck.test.ts#L401)|高|改完行程仍扣舊估價<br>[lib/char-wallet.ts:159-160](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L159-L160)<br>[lib/char-wallet.ts:194-209](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L194-L209)|等模型時把百貨購物改成在家免費取贈品，標題時間不變|100 變 90，該行程結清|地點和說明都參與估價，變更後重估|
|[WY07](../../../tests/logic-1228/04-wallet-recheck.test.ts#L407)|中|行程入帳突破上限<br>[lib/char-wallet.ts:109-115](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L109-L115)<br>[lib/char-wallet.ts:185-209](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L185-L209)|餘額剛好為 MONEY_MAX，行程收入 1|存下超過上限的新餘額|與聊天入帳同樣檢查總額|
|[WY08](../../../tests/logic-1228/04-wallet-recheck.test.ts#L411)|中|交易內金額壞了沒留底<br>[lib/wallet-storage.ts:104-124](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/wallet-storage.ts#L104-L124)<br>[lib/wallet-storage.ts:207-226](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/wallet-storage.ts#L207-L226)|明細金額為 8,8,8，載入後另存|原文消失|和主餘額一樣保留異常原文|
|[WA21](../../../tests/logic-1228/04-wallet-recheck.test.ts#L158)|低|明細只能看到 60 筆<br>[components/chat/wallet-panel.tsx:163-164](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/wallet-panel.tsx#L163-L164)<br>[components/chat/wallet-panel.tsx:396](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/wallet-panel.tsx#L396)<br>[components/chat/wallet-panel.tsx:474-495](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/wallet-panel.tsx#L474-L495)|載入 61 筆|標示 61，列表 60，無更多|標示上限或讓人繼續看|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[WA08](../../../tests/logic-1228/04-wallet-recheck.test.ts#L108)|中|訂單雙扣<br>[lib/wallet-storage.ts:483-512](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/wallet-storage.ts#L483-L512)|同一訂單付款函式呼叫兩次各 1|10000 變 9998|應為 9999，購物實際是否會重送待查|
|[WA46](../../../tests/logic-1228/04-wallet-recheck.test.ts#L317)|中|行程可超支<br>[lib/char-wallet.ts:128-129](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L128-L129)<br>[lib/char-wallet.ts:187-207](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L187-L207)|餘額 100 估 -49999|剩 -49899|確認是否允許負債|
|[WA47](../../../tests/logic-1228/04-wallet-recheck.test.ts#L320)|中|午夜跨日跳過最後一筆<br>[lib/char-wallet.ts:145-152](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L145-L152)<br>[lib/char-routine.ts:196-201](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-routine.ts#L196-L201)|閏日 23:40 結算，另一筆 23:50 結束，23:55 與隔天 00:15 再查|晚間未結算|若需完整記帳則補查前一天|
|[WA48](../../../tests/logic-1228/04-wallet-recheck.test.ts#L325)|低|跨年重用行程編號<br>[lib/char-wallet.ts:147-152](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L147-L152)|12/31 和 1/1 用同一編號|只扣一次|確認實際能否重用|
|[WA51](../../../tests/logic-1228/04-wallet-recheck.test.ts#L338)|低|截斷尾端有換行<br>[lib/char-wallet.ts:176-185](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts#L176-L185)|截斷回覆僅有第一筆 -1 後接換行|仍扣 1|確認換行能否視為完整一筆|

## 原測試回歸

沿用[上次逐項報告](04-wallet-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 0 個通過，1 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　04-wallet-manual。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[04-wallet-manual](../../../tests/logic-1228/04-wallet-manual.test.ts)|暫不判讀|—|—|
|[04-wallet-multiline](../../../tests/logic-1228/04-wallet-multiline.test.ts)|—|WX01|0|

## 已讀與未讀

原逐行清單沿用，以下補讀 5 個檔案的新版差異，另核對 1 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/clip-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/clip-text.ts)
- 變更 [components/chat/char-wallet-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/char-wallet-section.tsx)，與 #409 比對
- 變更 [components/chat/scan-pay-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/scan-pay-card.tsx)，與 #409 比對
- 變更 [components/chat/wallet-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/wallet-panel.tsx)，與 #409 比對
- 變更 [lib/char-wallet.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-wallet.ts)，與 #409 比對
- 變更 [lib/chat-money.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-money.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/04-wallet-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
