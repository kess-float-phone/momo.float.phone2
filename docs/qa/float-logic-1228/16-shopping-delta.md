# 購物 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 6 例，另列懷疑 0 例，通過 2 例。原失敗案例中有 32 例本次通過。

Evan，請改跑 recheck 及 market-recheck。完整重跑輸入、配送與劇場日期、訂單和草稿上限、等待及重入、身分判定、價格次數、跨頁一致、收回與刪角、斷線與保存。用購物車存檔測確認付款、請 TA 代付及測試錢包，無實際金流或模型。黑市接回角色判斷、接受新版拒絕過期場次的錯誤後查實際存檔，聚焦欄位依新版處理。舊 SO37 在 81 筆都保留時即通過。BM13 真實刪角後回應遭拒，未重建投影。SO14 的 0 元現在註解明訂可結帳，是否也允許請人代付需確認，暫列懷疑。全形小數和普通全形負號對照通過。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[SZ01](../../../tests/logic-1228/16-shopping-recheck.test.ts#L356)|高|負價格變正扣款<br>[lib/shopping-price-display.ts:10-24](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/shopping-price-display.ts#L10-L24)<br>[components/shopping/shopping-app.tsx:1077-1084](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/shopping-app.tsx#L1077-L1084)|購物車價格 NT$−８，數學負號 U+2212，確認付款|1000 變 992|拒絕負價格，餘額不變|
|[SZ02](../../../tests/logic-1228/16-shopping-recheck.test.ts#L359)|高|未定價商品照件數扣款<br>[lib/shopping-price-display.ts:10-24](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/shopping-price-display.ts#L10-L24)<br>[components/shopping/shopping-app.tsx:1077-1084](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/shopping-app.tsx#L1077-L1084)|價格欄「2 入，價格未定」，確認付款|扣 2 元|無售價時阻擋|
|[SZ03](../../../tests/logic-1228/16-shopping-recheck.test.ts#L362)|高|錯誤千分位直接去逗號<br>[lib/shopping-price-display.ts:10-24](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/shopping-price-display.ts#L10-L24)<br>[components/shopping/shopping-app.tsx:1077-1084](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/shopping-app.tsx#L1077-L1084)|價格欄 NT$1,20，確認付款|扣 120 元|格式無效時告知，避免誤扣|
|[SZ04](../../../tests/logic-1228/16-shopping-recheck.test.ts#L365)|中|不贈送也變成贈品<br>[lib/shopping-price-display.ts:17-24](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/shopping-price-display.ts#L17-L24)<br>[components/shopping/shopping-app.tsx:1011-1021](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/shopping-app.tsx#L1011-L1021)|價格欄「不贈送，售價洽詢」，請 TA 代付|仍送出零元代付卡|沒有明確標示免費或金額應攔截|
|[BZ01](../../../tests/logic-1228/16-shopping-market-recheck.test.ts#L449)|中|慢匯入蓋掉新標題<br>[components/shopping/black-market-app.tsx:1850-1865](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/black-market-app.tsx#L1850-L1865)|選草稿，讀取期間改標題，再讓檔案讀完|手打新標題被舊稿取代|保留輸入或確認覆蓋|
|[BZ02](../../../tests/logic-1228/16-shopping-market-recheck.test.ts#L455)|中|先選的檔案覆蓋後選檔<br>[components/shopping/black-market-app.tsx:1850-1865](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/black-market-app.tsx#L1850-L1865)|依序選兩份，第二份先讀完，確認標題，再完成第一份|回到第一份標題|保留最後選擇|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](16-shopping-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 41 個通過，96 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[16-shopping-recheck](../../../tests/logic-1228/16-shopping-recheck.test.ts)|SO12、SO13、SO15、SO17、SO26、SO27、SO34、SO35、SO37、SO38、SO41|SO01、SO02、SO03、SO04、SO05、SO06、SO07、SO08、SO09、SO10、SO11、SO14、SO16、SO18、SO19、SO20、SO21、SO22、SO23、SO24、SO25、SO28、SO29、SO30、SO31、SO32、SO33、SO36、SO39、SO40、SO42、SO43、SO44、SO45、SO46、SO47、SO48、SO49、SO50、SO51、SO52、SO53、SO54、SO55、SO56、SO57、SO58、SO59|15|
|[16-shopping-market-recheck](../../../tests/logic-1228/16-shopping-market-recheck.test.ts)|BM01、BM02、BM04、BM08、BM09、BM10、BM11、BM12、BM13、BM15、BM27、BM30、BM31、BM32、BM33、BM39、BM40、BM48、BM52、BM59、BM69|BM03、BM05、BM06、BM07、BM14、BM16、BM17、BM18、BM19、BM20、BM21、BM22、BM23、BM24、BM25、BM26、BM28、BM29、BM34、BM35、BM36、BM37、BM38、BM41、BM42、BM43、BM44、BM45、BM46、BM47、BM49、BM50、BM51、BM53、BM54、BM55、BM56、BM57、BM58、BM60、BM61、BM62、BM63、BM64、BM65、BM66、BM67、BM68|26|

## 已讀與未讀

原逐行清單沿用，以下補讀 4 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/shopping/black-market-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/black-market-app.tsx)，與 #413 比對
- 變更 [components/shopping/shopping-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/shopping/shopping-app.tsx)，與 #413 比對
- 變更 [lib/shopping-price-display.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/shopping-price-display.ts)，與 #413 比對
- 變更 [lib/shopping-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/shopping-storage.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/16-shopping-market-recheck.test.ts tests/logic-1228/16-shopping-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
