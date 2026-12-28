# 攻略本 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 10 例，另列懷疑 0 例，通過 4 例。原失敗案例中有 43 例本次通過。

Evan，請跑 09-strategy-recheck 取代舊版。用測試模型控制輸出，讀取實際存檔，元件以事件替身測試。ST37 模擬刪除流程的兩個標記，單純清空名單仍會被當成尚未載入。ST45–49 有效作答帶角色，已在輸入就不再點開。ST53 接受另存原文。九項回歸涵蓋數字邊界、跨年閏日、50 局、雙擊及兩份快照、規則、計分、角色、收回及斷線。ST19–25 原拒絕情境及 ST36、52 等待記憶時撤回或關閉私聊分享已過。SX06 普通晚安、08 全不選、13 明確選 B、14 刪角後仍有別人都通過。下列結局測例用滿分最後一回，模型回『他們在一起了』或表中替換文字。猜題起始 30，A 加 10、B 加 0。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[SX01](../../../tests/logic-1228/09-strategy-recheck.test.ts#L364)|高|抱歉被當成擁抱<br>[lib/strategy-book.ts:1082-1091](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1082-L1091)<br>[lib/strategy-book.ts:1174-1176](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1174-L1176)|前回說我不想跟你交往，這回只說抱歉，再見|「抱」命中，存成交往並結束|拒絕仍有效，擋下這篇結局|
|[SX02](../../../tests/logic-1228/09-strategy-recheck.test.ts#L365)|高|謝謝你喜歡我被視為改口<br>[lib/strategy-book.ts:1082-1091](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1082-L1091)<br>[lib/strategy-book.ts:1174-1176](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1174-L1176)|同上，末回說謝謝你喜歡我，再見|存成交往|道謝沒有接受，保留原局|
|[SX03](../../../tests/logic-1228/09-strategy-recheck.test.ts#L366)|高|希望天晴影響另半句<br>[lib/strategy-book.ts:1097-1104](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1097-L1104)<br>[lib/strategy-book.ts:1174-1176](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1174-L1176)|拒絕交往，結局寫大家都希望天晴，兩人正式交往了|整句被略過，結局存成功|後半句明確交往應擋|
|[SX04](../../../tests/logic-1228/09-strategy-recheck.test.ts#L367)|高|願意搬書等同願意交往<br>[lib/strategy-book.ts:1062-1071](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1062-L1071)<br>[lib/strategy-book.ts:1174-1176](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1174-L1176)|回答我不想跟你交往。我願意跟你一起搬書|存成交往|願意幫忙不撤銷拒絕|
|[SX05](../../../tests/logic-1228/09-strategy-recheck.test.ts#L368)|高|不久後被當成否定<br>[lib/strategy-book.ts:1097-1104](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1097-L1104)<br>[lib/strategy-book.ts:1174-1176](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1174-L1176)|拒絕交往，結局寫兩人不久後正式交往了|放行存檔|時間副詞不影響交往的事實|
|[SX07](../../../tests/logic-1228/09-strategy-recheck.test.ts#L370)|中|單段突破前情上限<br>[lib/strategy-book.ts:750-783](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L750-L783)<br>[components/strategy/strategy-app.tsx:702-705](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/strategy/strategy-app.tsx#L702-L705)|單段回應貼 40001 個風，組前情|退到最後一段就停，仍超過 40000|最終文字含標頭符合上限|
|[SX09](../../../tests/logic-1228/09-strategy-recheck.test.ts#L379)|中|未決也算一次<br>[lib/strategy-book.ts:389-397](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L389-L397)<br>[lib/strategy-book.ts:1007-1014](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1007-L1014)|模型回我選 A 或者 B|寫入一回|沒有唯一答案就保留原題|
|[SX10](../../../tests/logic-1228/09-strategy-recheck.test.ts#L380)|中|計分採用已改掉的答案<br>[lib/strategy-book.ts:389-397](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L389-L397)<br>[lib/strategy-book.ts:1007-1014](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1007-L1014)|模型回原本想選 A，最後我選 B|存 A，變 40|存 B，維持 30|
|[SX11](../../../tests/logic-1228/09-strategy-recheck.test.ts#L381)|中|否定選擇仍推進<br>[lib/strategy-book.ts:389-397](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L389-L397)<br>[lib/strategy-book.ts:1007-1014](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1007-L1014)|模型回我不會挑 A|仍寫入一回|不能替他選 A，應保留題目|
|[SX12](../../../tests/logic-1228/09-strategy-recheck.test.ts#L382)|低|大小寫混用漏掉明確答案<br>[lib/strategy-book.ts:379-397](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L379-L397)<br>[lib/strategy-book.ts:1007-1014](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts#L1007-L1014)|模型回不是 A，我選 b|回報沒選好|與大寫 B 一致存 B，維持 30|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](09-strategy-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 50 個通過，12 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[09-strategy-recheck](../../../tests/logic-1228/09-strategy-recheck.test.ts)|ST01、ST02、ST03、ST04、ST05、ST06、ST07、ST08、ST09、ST10、ST11、ST12、ST14、ST15、ST16、ST17、ST18、ST19、ST20、ST21、ST22、ST23、ST24、ST25、ST27、ST28、ST30、ST31、ST32、ST33、ST34、ST36、ST37、ST40、ST43、ST44、ST45、ST47、ST48、ST50、ST52、ST53、ST55|ST13、ST26、ST29、ST35、ST38、ST39、ST41、ST42、ST46、ST49、ST51、ST54|50|

## 已讀與未讀

原逐行清單沿用，以下補讀 2 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/strategy/strategy-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/strategy/strategy-app.tsx)，與 #409 比對
- 變更 [lib/strategy-book.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/strategy-book.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/09-strategy-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
