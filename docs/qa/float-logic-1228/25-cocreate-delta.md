# 共創 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 10 例，另列懷疑 4 例，通過 4 例。原失敗案例中有 5 例本次通過。

Evan，這次用離線 Chromium 360×660，兩種模式都跑。CW90、91 甲書晚回覆已經不會寫進乙書，CW111、118、119 也通過。CW92–97 仍失敗，尤其「總結」和「回覆」要分開驗。新的 WZ05–08 用觸控與真實輸入框，改寫失敗後，下一句會被當成舊句重寫，切書則讓改稿消失。留在原作且沒有繼續打字的對照有還稿，刪整本後的晚回覆沒有復活，也沒有搶走目前作品。

九項承原報告，重查空白、表情、長文、換行和組字，時區與時間分界，清單、刪章、同名、重送、歸檔、提示、角色卡和記憶投影。共創無金額與週起始，計生成與重試次數。screen-recheck 補入新版合併函式。WZ01–04、11–14 以同一頁的正式存取函式在中間寫入另一份資料，確認存檔衝突處理，並未驗證瀏覽器如何同步兩個獨立分頁。WZ11、12 需確認對並行修改的預期。模型和儲存底層用替身。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[WZ01](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|正常・等待時改過的句子遭覆蓋<br>[lib/cocreate-keep.ts:9-15](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L9-L15)<br>[components/cocreate/cocreate-app.tsx:1438-1449](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1438-L1449)|甲書送出後切乙書，在儲存層將甲的第一句改成不同意，讓甲完成|已改的不同意又變成提議|只替換本輪主動編輯的句子|
|[WZ02](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|省電・等待時改過的句子遭覆蓋<br>[lib/cocreate-keep.ts:9-15](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L9-L15)<br>[components/cocreate/cocreate-app.tsx:1438-1449](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1438-L1449)|甲書送出後切乙書，在儲存層將甲的第一句改成不同意，讓甲完成|已改的不同意又變成提議|只替換本輪主動編輯的句子|
|[WZ05](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|正常・斷線後把下一句當成改稿<br>[components/cocreate/cocreate-app.tsx:1702-1732](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1702-L1732)<br>[components/cocreate/cocreate-app.tsx:2567-2585](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L2567-L2585)|原文提議和老回應，編輯提議並重送，等待時打下一個問題，斷線後直接送|第二次請求只剩下一個問題，當成從頭改寫|保留前兩句，新問題接在後面|
|[WZ06](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|省電・斷線後把下一句當成改稿<br>[components/cocreate/cocreate-app.tsx:1702-1732](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1702-L1732)<br>[components/cocreate/cocreate-app.tsx:2567-2585](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L2567-L2585)|原文提議和老回應，編輯提議並重送，等待時打下一個問題，斷線後直接送|第二次請求只剩下一個問題，當成從頭改寫|保留前兩句，新問題接在後面|
|[WZ07](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|正常・切書後遺失改稿<br>[components/cocreate/cocreate-app.tsx:1695-1705](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1695-L1705)<br>[components/cocreate/cocreate-app.tsx:1726-1732](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1726-L1732)|改提議為重寫的話，送出後去乙書，甲書斷線再回甲|輸入框空白，沒有改寫的字|改稿回到甲書供重試|
|[WZ08](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|省電・切書後遺失改稿<br>[components/cocreate/cocreate-app.tsx:1695-1705](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1695-L1705)<br>[components/cocreate/cocreate-app.tsx:1726-1732](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1726-L1732)|改提議為重寫的話，送出後去乙書，甲書斷線再回甲|輸入框空白，沒有改寫的字|改稿回到甲書供重試|
|[WZ09](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|中|正常・甲書的錯誤提示出現在乙書<br>[components/cocreate/cocreate-app.tsx:1657-1669](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1657-L1669)|甲書提問後切乙書，模擬甲請求拒絕並帶專屬文字|乙書畫面出現甲書的私密錯誤|錯誤歸屬甲書|
|[WZ10](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|中|省電・甲書的錯誤提示出現在乙書<br>[components/cocreate/cocreate-app.tsx:1657-1669](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1657-L1669)|甲書提問後切乙書，模擬甲請求拒絕並帶專屬文字|乙書畫面出現甲書的私密錯誤|錯誤歸屬甲書|
|[WZ13](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|正常・一般送出失敗也蓋回舊稿<br>[components/cocreate/cocreate-app.tsx:1657-1669](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1657-L1669)<br>[lib/cocreate-keep.ts:9-15](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L9-L15)|在甲書正常送出，第一句另外存為改成拒絕，讓生成失敗|改成拒絕又變回提議|失敗只更新這輪記錄|
|[WZ14](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|省電・一般送出失敗也蓋回舊稿<br>[components/cocreate/cocreate-app.tsx:1657-1669](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1657-L1669)<br>[lib/cocreate-keep.ts:9-15](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L9-L15)|在甲書正常送出，第一句另外存為改成拒絕，讓生成失敗|改成拒絕又變回提議|失敗只更新這輪記錄|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[WZ03](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|正常・回覆解除舊訊息的隱藏<br>[lib/cocreate-keep.ts:10-12](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L10-L12)<br>[components/cocreate/cocreate-app.tsx:709](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L709)|等待時把第一句存為 promptHidden 後完成|隱藏旗標消失，尚未驗證介面能在此時更改旗標|以最新隱藏狀態為準|
|[WZ04](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|省電・回覆解除舊訊息的隱藏<br>[lib/cocreate-keep.ts:10-12](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L10-L12)<br>[components/cocreate/cocreate-app.tsx:709](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L709)|等待時把第一句存為 promptHidden 後完成|隱藏旗標消失，尚未驗證介面能在此時更改旗標|以最新隱藏狀態為準|
|[WZ11](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|正常・重寫範圍內新編輯被刪<br>[components/cocreate/cocreate-app.tsx:1721-1727](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1721-L1727)<br>[lib/cocreate-keep.ts:9-15](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L9-L15)|改首句重寫後切走，另一處同 ID 末句另存「另一頁剛寫完」，讓重寫完成|新版末句也被舊刪除清單丟掉|偵測衝突或保留新版|
|[WZ12](../../../tests/logic-1228/25-cocreate-keep.test.ts#L71)|高|省電・重寫範圍內新編輯被刪<br>[components/cocreate/cocreate-app.tsx:1721-1727](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx#L1721-L1727)<br>[lib/cocreate-keep.ts:9-15](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts#L9-L15)|改首句重寫後切走，另一處同 ID 末句另存「另一頁剛寫完」，讓重寫完成|新版末句也被舊刪除清單丟掉|偵測衝突或保留新版|

## 原測試回歸

沿用[上次逐項報告](25-cocreate-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 23 個通過，143 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[25-cocreate-engine](../../../tests/logic-1228/25-cocreate-engine.test.ts)|—|CW53、CW54、CW55、CW56、CW57、CW58、CW59、CW60、CW61、CW62、CW63、CW64、CW65、CW66、CW67、CW68、CW69、CW70、CW71、CW72、CW73、CW74、CW75、CW76、CW77、CW78、CW79、CW80、CW81、CW82、CW83、CW84、CW85|7|
|[25-cocreate-screen-recheck](../../../tests/logic-1228/25-cocreate-screen-recheck.test.ts)|CW90、CW91、CW111、CW118、CW119|CW86、CW87、CW88、CW89、CW92、CW93、CW94、CW95、CW96、CW97、CW98、CW99、CW100、CW101、CW102、CW103、CW104、CW105、CW106、CW107、CW108、CW109、CW110、CW112、CW113、CW114、CW115、CW116、CW117、CW120、CW121、CW122、CW123、CW124、CW125、CW126、CW127、CW128、CW129|7|
|[25-cocreate-storage](../../../tests/logic-1228/25-cocreate-storage.test.ts)|—|CW130、CW131、CW132、CW133、CW134、CW135、CW136、CW137、CW138、CW139、CW140、CW141、CW142、CW143、CW144、CW145、CW146、CW147、CW148|5|
|[25-cocreate-tools](../../../tests/logic-1228/25-cocreate-tools.test.ts)|—|CW01、CW02、CW03、CW04、CW05、CW06、CW07、CW08、CW09、CW10、CW11、CW12、CW13、CW14、CW15、CW16、CW17、CW18、CW19、CW20、CW21、CW22、CW23、CW24、CW25、CW26、CW27、CW28、CW29、CW30、CW31、CW32、CW33、CW34、CW35、CW36、CW37、CW38、CW39、CW40、CW41、CW42、CW43、CW44、CW45、CW46、CW47、CW48、CW49、CW50、CW51、CW52|4|

## 已讀與未讀

原逐行清單沿用，以下補讀 2 個檔案的新版差異，另核對 1 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/cocreate-keep.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-keep.ts)
- 變更 [components/cocreate/cocreate-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/cocreate/cocreate-app.tsx)，與 #414 比對
- 變更 [lib/cocreate-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cocreate-storage.ts)，與 #414 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/25-cocreate-engine.test.ts tests/logic-1228/25-cocreate-keep.test.ts tests/logic-1228/25-cocreate-screen-recheck.test.ts tests/logic-1228/25-cocreate-storage.test.ts tests/logic-1228/25-cocreate-tools.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
