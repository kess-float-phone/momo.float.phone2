# 日曆與行程 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 8 例，另列懷疑 0 例，通過 2 例。原失敗案例中有 64 例本次通過。

Evan，CX01、02 是開著第二週那筆，編輯或刪除卻拿了第一週的原件。取消比對已分週，行程編輯器還是跨週只找編號。CX03 另測只有跨夜和截斷行的隔天。CX05 只跑到多人共用提示，沒有宣稱其他角色一定會說出口。CX06 是生成後判讀，不要求模型一定產生這個錯誤標記。請執行 05-calendar-recheck，一份含 98 個舊情境及 10 個新情境。舊版測試沒有提供經期資料讀寫新用的 unreadableRows，這裡接回專案函式後，原經期對照與 CA70、71 都通過。原測試的閏年、時區、切角色、收回、世界書、次數及 API 失敗判定仍依逐項報告。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[CX01](../../../tests/logic-1228/05-calendar-recheck.test.ts#L572)|高|修改第二週卻刪除第一週<br>[components/calendar-app.tsx:398-408](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/calendar-app.tsx#L398-L408)<br>[components/calendar-app.tsx:426-431](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/calendar-app.tsx#L426-L431)|同一角色 2/29、3/4 各有 id=m，打開 3/4 改標題並存檔|2/29 消失|保留第一週|
|[CX02](../../../tests/logic-1228/05-calendar-recheck.test.ts#L576)|高|刪錯週<br>[components/calendar-app.tsx:465-473](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/calendar-app.tsx#L465-L473)|同 CX01，改按刪除並確認|刪除 2/29，3/4 仍在|只刪 3/4|
|[CX03](../../../tests/logic-1228/05-calendar-recheck.test.ts#L580)|高|跨夜後截斷，隔天舊行程被覆蓋<br>[lib/calendar-engine.ts:393-415](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-engine.ts#L393-L415)<br>[lib/calendar-engine.ts:652-657](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-engine.ts#L652-L657)|3/1 有晚餐，重排 2/29 晚上睡到隔天七點，下一行只有 3/1 日期和星期即截斷|3/1 晚餐消失|壞行不算有效新行程，應留晚餐|
|[CX04](../../../tests/logic-1228/05-calendar-recheck.test.ts#L585)|中|整批被擋仍消掉未完事件<br>[lib/calendar-engine.ts:657-664](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-engine.ts#L657-L664)<br>[lib/schedule-threads.ts:47-53](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/schedule-threads.ts#L47-L53)|前天記了複習英文，生成唯一一筆被手動值班完全擋掉|回傳 blocked，未完清單清空|沒有採用安排，保留未完事項|
|[CX05](../../../tests/logic-1228/05-calendar-recheck.test.ts#L593)|高|一字名字的私事進共用提示<br>[lib/schedule-user-plan.ts:40-47](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/schedule-user-plan.ts#L40-L47)<br>[lib/calendar-batch.ts:214-231](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-batch.ts#L214-L231)|身分月，甲有未完事件「月的私人診斷結果」，甲乙一起排程|共用輸入含該事件|不送使用者相關內容|
|[CX06](../../../tests/logic-1228/05-calendar-recheck.test.ts#L597)|中|代買誤當約好同行<br>[lib/schedule-user-plan.ts:94-101](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/schedule-user-plan.ts#L94-L101)|生成標記約好，標題跟同事逛街順便替小滿買便當|認成與小滿約好|同事才是同行人|
|[CX08](../../../tests/logic-1228/05-calendar-recheck.test.ts#L602)|低|上午和 19 時互相矛盾<br>[lib/spoken-time.ts:18-25](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/spoken-time.ts#L18-L25)<br>[lib/spoken-time.ts:34-47](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/spoken-time.ts#L34-L47)|讀取「上午 我們 19:30 見」|回 19:30|不確定則不自動設定|
|[CX09](../../../tests/logic-1228/05-calendar-recheck.test.ts#L603)|低|年份被空白隔開就失效<br>[lib/plan-cooldown.ts:67-71](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/plan-cooldown.ts#L67-L71)|今天 2024-03-01，讀 2023年加兩個空白再接 3月1日出發|判定今天到期|年份不同，維持未到期|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](05-calendar-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 75 個通過，23 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[05-calendar-recheck](../../../tests/logic-1228/05-calendar-recheck.test.ts)|CA01、CA02、CA03、CA04、CA05、CA08、CA09、CA10、CA11、CA12、CA13、CA14、CA15、CA16、CA17、CA18、CA20、CA21、CA22、CA23、CA24、CA25、CA26、CA27、CA28、CA29、CA31、CA32、CA33、CA35、CA41、CA46、CA47、CA48、CA49、CA50、CA52、CA53、CA55、CA56、CA57、CA58、CA59、CA61、CA62、CA63、CA64、CA65、CA66、CA68、CA69、CA70、CA71、CA73、CA74、CA75、CA76、CA77、CA78、CA79、CA82、CA84、CA85、CA88|CA06、CA07、CA19、CA30、CA34、CA36、CA37、CA38、CA39、CA40、CA42、CA43、CA44、CA45、CA51、CA54、CA60、CA67、CA72、CA81、CA83、CA86、CA87|75|

## 已讀與未讀

原逐行清單沿用，以下補讀 14 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/calendar-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/calendar-app.tsx)，與 #408 比對
- 變更 [components/calendar/detail-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/calendar/detail-page.tsx)，與 #408 比對
- 變更 [components/calendar/event-edit-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/calendar/event-edit-modal.tsx)，與 #408 比對
- 變更 [lib/auto-schedule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/auto-schedule.ts)，與 #408 比對
- 變更 [lib/calendar-batch.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-batch.ts)，與 #408 比對
- 變更 [lib/calendar-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-engine.ts)，與 #408 比對
- 變更 [lib/calendar-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/calendar-storage.ts)，與 #408 比對
- 變更 [lib/plan-cooldown.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/plan-cooldown.ts)，與 #408 比對
- 變更 [lib/plan-wakes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/plan-wakes.ts)，與 #408 比對
- 變更 [lib/schedule-relations.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/schedule-relations.ts)，與 #408 比對
- 變更 [lib/schedule-threads.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/schedule-threads.ts)，與 #408 比對
- 變更 [lib/schedule-user-plan.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/schedule-user-plan.ts)，與 #408 比對
- 變更 [lib/spoken-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/spoken-time.ts)，與 #408 比對
- 變更 [lib/cancelled-plans.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/cancelled-plans.ts)，與 #408 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/05-calendar-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
