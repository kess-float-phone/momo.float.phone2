# 背單字 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 4 例，另列懷疑 0 例，通過 2 例。原失敗案例中有 22 例本次通過。

Evan，改跑 recheck。虛擬角色用同一份名單判斷是否在場，真實刪角案例接 lib/gone，VB30 同時接受新版通知父層的 onFail。舊項涵蓋輸入及音標、跨日與時區、上限與排序、切角色和雙頁、分格、計次、錯題本、私聊與失敗。新增兩個共享資料的元件實例模擬分頁交錯，直接令第二次送出時能讀到新值，不含瀏覽器本身的資料同步。VZ05、06 確認超限、格式錯誤及讀取失敗時保留貼上原文。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[VZ01](../../../tests/logic-1228/14-vocab-recheck.test.ts#L278)|中|已刪的字仍結算<br>[components/vocab/vocab-app.tsx:407-423](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/vocab/vocab-app.tsx#L407-L423)|兩個分頁只有一個 cat，甲刪掉，乙仍在舊題按記住了|庫裡沒有字，卻發出已完成一題的鼓勵請求|略過已刪字，不把它算進本輪|
|[VZ02](../../../tests/logic-1228/14-vocab-recheck.test.ts#L281)|中|記住了按下沒有回饋<br>[components/vocab/vocab-app.tsx:288-292](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/vocab/vocab-app.tsx#L288-L292)<br>[components/vocab/vocab-app.tsx:407-410](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/vocab/vocab-app.tsx#L407-L410)|模擬未讀到存檔令 saveVocab 回 false，按記住了|分格沒改，畫面沒有提示|保留題目並提示尚未存及如何重試|
|[VZ03](../../../tests/logic-1228/14-vocab-recheck.test.ts#L285)|中|刪除失敗確認狀態消失<br>[components/vocab/vocab-app.tsx:370-376](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/vocab/vocab-app.tsx#L370-L376)|同樣模擬沒讀到存檔，單字庫按刪除再確認|字還在，確認取消，沒有提示|告知刪除失敗|
|[VZ04](../../../tests/logic-1228/14-vocab-recheck.test.ts#L289)|中|同一題能連升兩格<br>[components/vocab/vocab-app.tsx:407-410](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/vocab/vocab-app.tsx#L407-L410)<br>[lib/vocab.ts:140-146](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/vocab.ts#L140-L146)|兩頁打開唯一待答字，兩邊都按記住了|從 1 變 3，第二次處理已排到未來的題目|重新檢查是否到期，當日同一題只升到 2|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](14-vocab-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 26 個通過，15 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[14-vocab-recheck](../../../tests/logic-1228/14-vocab-recheck.test.ts)|VB01、VB02、VB04、VB07、VB08、VB09、VB10、VB11、VB14、VB16、VB17、VB18、VB20、VB23、VB24、VB25、VB26、VB27、VB30、VB33、VB35、VB36|VB03、VB05、VB06、VB12、VB13、VB15、VB19、VB21、VB22、VB28、VB29、VB31、VB32、VB34、VB37|26|

## 已讀與未讀

原逐行清單沿用，以下補讀 3 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/vocab/vocab-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/vocab/vocab-app.tsx)，與 #413 比對
- 變更 [lib/vocab-speech.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/vocab-speech.ts)，與 #413 比對
- 變更 [lib/vocab.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/vocab.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/14-vocab-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
