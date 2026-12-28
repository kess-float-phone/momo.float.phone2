# 音樂 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 4 例，另列懷疑 0 例，通過 1 例。原失敗案例中有 10 例本次通過。

Evan，原測試重跑輸入及組字、日期與時區、清單及佇列上限、切換與等待、狀態判斷、次數、快取一致、換帳號可見性、斷線與草稿。新測試用假資料及計時器控制元件的完成順序，不連外、不取音訊、不使用真實帳號。MZ05 關閉設定後舊取碼不會啟動輪詢。MZ03 只驗證請求次數。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[MZ01](../../../tests/logic-1228/17-music-picker.test.ts#L112)|中|新登入顯示舊暱稱<br>[components/music/music-app.tsx:1645-1654](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-app.tsx#L1645-L1654)<br>[components/music/music-app.tsx:1700-1715](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-app.tsx#L1700-L1715)|開設定查甲狀態還沒回，掃碼成功顯示乙，最後回甲資料|變回甲，未驗證帳號權限有改變|保留最新登入乙的暱稱|
|[MZ02](../../../tests/logic-1228/17-music-picker.test.ts#L117)|中|過期又顯示已掃碼<br>[components/music/music-app.tsx:1699-1724](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-app.tsx#L1699-L1724)|兩次輪詢重疊，後次先回過期，前次才回已掃碼|輪詢已停卻要使用者在手機確認|維持過期和重試提示|
|[MZ03](../../../tests/logic-1228/17-music-picker.test.ts#L122)|中|收藏請求重送<br>[components/music/music-player.tsx:297-305](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-player.tsx#L297-L305)<br>[components/music/music-player.tsx:665](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-player.tsx#L665)|按喜歡，未回應時連按相同歌單兩次|送兩次相同請求|進行中只送一次|
|[MZ04](../../../tests/logic-1228/17-music-picker.test.ts#L127)|中|上一首收藏完成關掉下一首選單<br>[components/music/music-player.tsx:297-305](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-player.tsx#L297-L305)<br>[components/music/music-player.tsx:650-655](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-player.tsx#L650-L655)|收藏甲等待中關掉選單，換乙開新收藏選單，甲才回來|乙選單消失|保留乙的操作|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](17-music-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 20 個通過，81 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[17-music-manual](../../../tests/logic-1228/17-music-manual.test.ts)|MS32、MS46、MS55、MS56、MS71、MS72、MS75、MS76、MS77、MS78|MS01、MS02、MS03、MS04、MS05、MS06、MS07、MS08、MS09、MS10、MS11、MS12、MS13、MS14、MS15、MS16、MS17、MS18、MS19、MS20、MS21、MS22、MS23、MS24、MS25、MS26、MS27、MS28、MS29、MS30、MS31、MS33、MS34、MS35、MS36、MS37、MS38、MS39、MS40、MS41、MS42、MS43、MS44、MS45、MS47、MS48、MS49、MS50、MS51、MS52、MS53、MS54、MS57、MS58、MS59、MS60、MS61、MS62、MS63、MS64、MS65、MS66、MS67、MS68、MS69、MS70、MS73、MS74、MS79、MS80、MS81、MS82、MS83、MS84、MS85、MS86、MS87、MS88、MS89、MS90、MS91|20|

## 已讀與未讀

原逐行清單沿用，以下補讀 3 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/music/music-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-app.tsx)，與 #413 比對
- 變更 [components/music/music-comments.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-comments.tsx)，與 #413 比對
- 變更 [components/music/music-player.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/music/music-player.tsx)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/17-music-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
