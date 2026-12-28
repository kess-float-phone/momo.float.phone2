# 棲所 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 4 例，另列懷疑 1 例，通過 1 例。原失敗案例中有 18 例本次通過。

Evan，改跑 recheck、ui-recheck，依新版補上佈局參數、組合編號、整間替換的寫入替身和實際儲存錯誤工具。沿用輸入及輸出、日期、邊界與重複編號、連按與慢讀、配對、呼叫計數、跨頁、刪角殘留、失敗保留九項，圖片與模型不連外。DH52、53 刪除或整間重建已能擋舊探索，DH62 重建失敗保留房間，HZ03 明確空清單可清空物品。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[HZ01](../../../tests/logic-1228/20-dwelling-recheck.test.ts#L194)|中|空物件被視為有效物品<br>[lib/dwelling-regenerate.ts:19-24](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-regenerate.ts#L19-L24)<br>[lib/dwelling-regenerate.ts:50-59](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-regenerate.ts#L50-L59)|整理原有兩件信件的書桌，物品欄回 [{}]|原本物品換成一件沒名稱的物品|整列無效應保留原物品|
|[HZ02](../../../tests/logic-1228/20-dwelling-recheck.test.ts#L197)|中|巢狀空陣列蓋掉物品<br>[lib/dwelling-regenerate.ts:19-24](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-regenerate.ts#L19-L24)<br>[lib/dwelling-regenerate.ts:50-59](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-regenerate.ts#L50-L59)|同一桌回 [[]]|舊物品消失，只剩沒有名稱的物品|無效列不能當有效資料|
|[HZ04](../../../tests/logic-1228/20-dwelling-ui-recheck.test.ts#L250)|中|整理後自動打開已不存在的舊物品<br>[components/dwelling/dwelling-app.tsx:228-233](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dwelling/dwelling-app.tsx#L228-L233)<br>[components/dwelling/dwelling-app.tsx:389-411](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dwelling/dwelling-app.tsx#L389-L411)|探索舊信時整理物品，確認改成新編號的杯子才回傳舊信|打開舊信詳情|先查物品仍在，否則放棄結果|
|[HZ06](../../../tests/logic-1228/20-dwelling-ui-recheck.test.ts#L260)|中|不完整家具加空列使整間讀不到<br>[lib/dwelling-storage.ts:91-96](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-storage.ts#L91-L96)<br>[lib/dwelling-storage.ts:132-143](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-storage.ts#L132-L143)|測試資料庫一桌含兩件有效物品及 null，另一桌缺 items|清理時對不存在的 items 呼叫 filter，讀取失敗|略過壞列，保留兩件有效物品|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[HZ05](../../../tests/logic-1228/20-dwelling-ui-recheck.test.ts#L256)|中|舊格式跨房重讀同一份詳情<br>[lib/dwelling-storage.ts:213-224](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-storage.ts#L213-L224)|建立舊鍵 old_hall_east_letter，分別讀 hall_east 的 letter 和 hall 的 east_letter|兩個都讀到書房信件，只能證實碰撞，無法確定當初存哪一件|歧義時不要分給兩件|

## 原測試回歸

沿用[上次逐項報告](20-dwelling-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 26 個通過，61 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[20-dwelling-recheck](../../../tests/logic-1228/20-dwelling-recheck.test.ts)|DH05、DH18、DH19、DH20、DH21、DH22、DH24|DH01、DH02、DH03、DH04、DH06、DH07、DH08、DH09、DH10、DH11、DH12、DH13、DH14、DH15、DH16、DH17、DH23、DH25、DH26、DH27、DH28、DH29、DH30、DH31、DH32、DH33、DH34、DH35、DH36、DH37、DH38、DH39、DH40、DH41、DH42、DH43、DH44、DH45|13|
|[20-dwelling-ui-recheck](../../../tests/logic-1228/20-dwelling-ui-recheck.test.ts)|DH51、DH52、DH53、DH58、DH61、DH62、DH74、DH75、DH77、DH78、DH79|DH46、DH47、DH48、DH49、DH50、DH54、DH55、DH56、DH57、DH59、DH60、DH63、DH64、DH65、DH66、DH67、DH68、DH69、DH70、DH71、DH72、DH73、DH76|13|

## 已讀與未讀

原逐行清單沿用，以下補讀 6 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/dwelling/dwelling-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dwelling/dwelling-app.tsx)，與 #413 比對
- 變更 [components/dwelling/room-view.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dwelling/room-view.tsx)，與 #413 比對
- 變更 [lib/dwelling-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-engine.ts)，與 #413 比對
- 變更 [lib/dwelling-image.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-image.ts)，與 #413 比對
- 變更 [lib/dwelling-regenerate.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-regenerate.ts)，與 #413 比對
- 變更 [lib/dwelling-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dwelling-storage.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/20-dwelling-recheck.test.ts tests/logic-1228/20-dwelling-ui-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
