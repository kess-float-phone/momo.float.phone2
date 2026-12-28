# 包裹 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 3 例，另列懷疑 1 例，通過 2 例。原失敗案例中有 31 例本次通過。

Evan，recheck 補上文件事件替身，依最新分段欄位及獨立的異常備份鍵檢查。沿用單號、時區日期、清單、等待、轉運條件、查詢次數、頁面一致、雲端範圍、失敗與草稿九項，供應商及雲端皆模擬。PZ05 舊資料兩號相同只改暱稱能存，PZ06 兩件共用單號只查一次且兩件都有結果。

補正 PA39。先前路由測試漏傳新版共用的 PACKAGE_KEY_MAX，201 字元輸入誤入供應商替身。接上實際常數後整份重跑，確認未送出並提示金鑰最多 200 字元。PA39 撤回。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[PZ01](../../../tests/logic-1228/15-package-recheck.test.ts#L346)|中|改暱稱清除失敗原因<br>[components/package/package-app.tsx:452-470](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/package/package-app.tsx#L452-L470)|更新失敗，確認單號有錯誤，編輯只改暱稱|同一單號的錯誤消失|保留到同號成功或換號|
|[PZ02](../../../tests/logic-1228/15-package-recheck.test.ts#L351)|中|共用單號時誤報全部更新<br>[components/package/package-app.tsx:348-362](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/package/package-app.tsx#L348-L362)<br>[components/package/package-app.tsx:382-403](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/package/package-app.tsx#L382-L403)|兩件同號全部更新，等待時第二件改號，第一件查詢成功|第二件沒有快照卻顯示 2 個包裹已更新|分開報 1 件成功和 1 件已改號|
|[PZ03](../../../tests/logic-1228/15-package-recheck.test.ts#L357)|高|舊編輯頁只改暱稱覆寫新單號<br>[components/package/package-app.tsx:420-434](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/package/package-app.tsx#L420-L434)<br>[components/package/package-app.tsx:452-470](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/package/package-app.tsx#L452-L470)|開兩個元件，第一處輸入暱稱，第二處換成 CCC12345 存好，第一處再存|已存的新單號被改回 AAA12345|合併未碰過的欄位或提醒衝突|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[PZ04](../../../tests/logic-1228/15-package-recheck.test.ts#L361)|中|末端已送達仍說待取<br>[lib/package-storage.ts:190-205](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/package-storage.ts#L190-L205)|主段較早標為待取，末端隔日送達|回傳主段待取，兩段矛盾時採用哪邊尚待確認|避免引導重複取貨，標出兩段差異|

## 原測試回歸

沿用[上次逐項報告](15-package-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 35 個通過，19 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[15-package-recheck](../../../tests/logic-1228/15-package-recheck.test.ts)|PA01、PA02、PA03、PA04、PA06、PA07、PA08、PA09、PA10、PA11、PA13、PA14、PA15、PA17、PA18、PA19、PA22、PA23、PA24、PA26、PA27、PA28、PA29、PA30、PA36、PA39、PA45、PA47、PA48、PA49、PA50|PA05、PA12、PA16、PA20、PA21、PA25、PA31、PA32、PA33、PA34、PA35、PA37、PA38、PA40、PA41、PA42、PA43、PA44、PA46|35|

## 已讀與未讀

原逐行清單沿用，以下補讀 3 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/package/package-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/package/package-app.tsx)，與 #413 比對
- 變更 [lib/package-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/package-storage.ts)，與 #413 比對
- 變更 [lib/package-tracking.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/package-tracking.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/15-package-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
