# 專注 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 2 例，另列懷疑 2 例，通過 2 例。原失敗案例中有 15 例本次通過。

Evan，請執行 recheck 取代 manual，接回實際刪角和文字工具，模擬分鐘重繪。FO03、FO30 接受補記時間直接寫在文字。近七天 201 筆完整保留，FO17 避開無效請求通過。沿用時長、跨日、歷史筆數、連點和多分頁、暫停、計數、刪角、私聊歸屬、存取失敗九項，另測同編號換名用新名和重試不重複計入歷史，兩項都通過。模型和存取用替身。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[FZ02](../../../tests/logic-1228/13-focus-recheck.test.ts#L280)|中|讀取背景失敗也消耗台詞額度<br>[lib/focus.ts:214-233](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/focus.ts#L214-L233)<br>[lib/focus.ts:251-267](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/focus.ts#L251-L267)|開始後觸發過半台詞，讓讀取角色背景拋錯|模型沒收到請求，calls 卻為 1|確定送出才計次|
|[FZ06](../../../tests/logic-1228/13-focus-recheck.test.ts#L297)|中|儲存失敗反覆重試無提示<br>[components/focus/focus-app.tsx:214-222](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/focus/focus-app.tsx#L214-L222)|讓歷史寫入失敗，倒數到期後連跑四輪計時更新|保留工作階段，只有主控台警告，畫面沒有錯誤提示|顯示尚未存妥和重試辦法|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[FZ01](../../../tests/logic-1228/13-focus-recheck.test.ts#L276)|中|暫停後直接送遲來的完成事件仍給分鐘<br>[lib/focus.ts:289-296](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/focus.ts#L289-L296)<br>[components/focus/focus-app.tsx:210-217](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/focus/focus-app.tsx#L210-L217)|25 分鐘到第 1 分暫停，直接以原到期時間呼叫完成|計入 25 分，正常畫面 tick 有暫停防護，未重現實際入口|過期事件略過|
|[FZ03](../../../tests/logic-1228/13-focus-recheck.test.ts#L284)|低|跨年補記無年份<br>[lib/focus.ts:276-281](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/focus.ts#L276-L281)|2024 年完成，366 天後補記|只有 3/1 00:00 做完，跨年格式需求未定|跨年補上年份|

## 原測試回歸

沿用[上次逐項報告](13-focus-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 19 個通過，16 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[13-focus-recheck](../../../tests/logic-1228/13-focus-recheck.test.ts)|FO01、FO02、FO03、FO04、FO09、FO10、FO11、FO17、FO19、FO20、FO21、FO22、FO24、FO30、FO31|FO05、FO06、FO07、FO08、FO12、FO13、FO14、FO15、FO16、FO18、FO23、FO25、FO26、FO27、FO28、FO29|19|

## 已讀與未讀

原逐行清單沿用，以下補讀 2 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/focus/focus-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/focus/focus-app.tsx)，與 #413 比對
- 變更 [lib/focus.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/focus.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/13-focus-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
