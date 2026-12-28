# 記帳 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 3 例，另列懷疑 2 例，通過 43 例。舊套件未納入統計，詳下。

本頁請跑 03-ledger-recheck。舊測試缺新版金額、語氣及回覆處理依賴，另複製 41 個原情境補齊依賴，並讓 LD04 辨識錯誤時預算編輯框繼續開著。原 34 個失敗情境只有 LD21 仍失敗，保留原編號列懷疑。加上 7 個新案例，共 48 個，涵蓋空值、千分位、全形、小數、重按、跨午夜及跨年、跨月刪除、同日排序、60 筆邊界、斷線、同名角色、隱私備註及兩種動效。LX01 用兩個元件共用同一個記憶體儲存區，未測瀏覽器跨分頁的同步時間。LX03 改用畫面實際格式檢驗，十筆合法上限顯示正確。回顧測試只檢查傳給模型的境況和儲存流程，語氣與模型已替代。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[LX01](../../../tests/logic-1228/03-ledger-recheck.test.ts#L303)|中|顯示和輸入的預算不同<br>[components/ledger/ledger-app.tsx:165-181](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L165-L181)<br>[components/ledger/ledger-app.tsx:323-334](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L323-L334)|兩頁開啟時預算 50，第二頁改 61，第一頁記 3，打開預算欄|標籤 61，輸入欄 50|沒在編輯時應同步成 61|
|[LX02](../../../tests/logic-1228/03-ledger-recheck.test.ts#L309)|中|全是無效帳仍生成回顧<br>[components/ledger/ledger-app.tsx:248-257](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L248-L257)<br>[lib/ledger.ts:100-110](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/ledger.ts#L100-L110)|只留 2 月 31 日一筆，按請 TA 說說這個月|計入 0 筆仍呼叫一次|沒有可計入的帳時停用或明示|
|[LX06](../../../tests/logic-1228/03-ledger-recheck.test.ts#L329)|低|重複編號的分辨方式也會重複<br>[components/ledger/ledger-app.tsx:67-76](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L67-L76)<br>[components/ledger/ledger-app.tsx:407-419](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L407-L419)|同日匯入編號 a、a、a#2，按第一列選單|同時開兩個刪除按鈕|只開該列|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[LX04](../../../tests/logic-1228/03-ledger-recheck.test.ts#L321)|中|貼上斷行和小數點<br>[lib/number-draft.ts:33-39](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/number-draft.ts#L33-L39)<br>[lib/number-draft.ts:61-66](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/number-draft.ts#L61-L66)|解析 100 換行 .50|兩行合為 100.50|若是兩個金額應拒絕。單行原生欄位的貼上尚待核對|
|[LD21](../../../tests/logic-1228/03-ledger-recheck.test.ts#L210)|中|這個月的預算影響別月<br>[components/ledger/ledger-app.tsx:213-220](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L213-L220)<br>[components/ledger/ledger-app.tsx:331-334](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx#L331-L334)|二月 99，切三月改 88 再回二月|二月也變 88|若是固定額應明示所有月共用，若按月應留 99|

## 原測試回歸

沿用[上次逐項報告](03-ledger-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 0 個通過，0 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　03-ledger-manual。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[03-ledger-manual](../../../tests/logic-1228/03-ledger-manual.test.ts)|暫不判讀|—|—|

## 已讀與未讀

原逐行清單沿用，以下補讀 3 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/ledger/ledger-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-app.tsx)，與 #409 比對
- 變更 [components/ledger/ledger-ring.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ledger/ledger-ring.tsx)，與 #409 比對
- 變更 [lib/ledger.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/ledger.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/03-ledger-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
