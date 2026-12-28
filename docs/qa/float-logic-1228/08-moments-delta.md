# 朋友圈 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 2 例，另列懷疑 5 例，通過 2 例。原失敗案例中有 57 例本次通過。

Evan，這版請跑 08-moments-recheck，取代 manual。接回 compareTime、clipText、照片任務，MO22、23、71 接受「看不到」的明確拒絕，MO48 比照呼叫端帶留言編號，MO69 核對請求次數與下載失敗。九項沿用，重點重跑日期順序、空輸入、五次上限、切換身分、斷線、照片重試與排隊權限。用替身控制模型回覆、儲存和元件事件。FX07 重複按讚、FX09 刪整篇後的遲到留言通過。FX01、02、05 和舊 MO21 的可見名單條件能在儲存層重現，尚未找到發文後直接變更名單的介面，列懷疑。FX03、04 也只在直接呼叫函式重現，選角介面會先用 Set 去重並擋空清單。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[FX06](../../../tests/logic-1228/08-moments-recheck.test.ts#L551)|中|原貼文已刪仍送出並丟草稿<br>[components/chat/moments-feed.tsx:300-325](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/moments-feed.tsx#L300-L325)<br>[lib/moments-storage.ts:153-159](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-storage.ts#L153-L159)<br>[lib/moments-storage.ts:173-181](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-storage.ts#L173-L181)|打開一級留言寫「寫到一半」，同一資料層刪原貼文，按送出|仍存一筆孤立留言，輸入框關掉|提示貼文已刪、保留文字且不寫入|
|[FX08](../../../tests/logic-1228/08-moments-recheck.test.ts#L565)|高|編輯後舊地址被留言貼回<br>[components/chat/moment-post-card.tsx:206-220](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/moment-post-card.tsx#L206-L220)<br>[lib/moments-engine.ts:854-884](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L854-L884)|發「我家在海路八號」，留言請求中改成「我回家了」，模擬回「海路八號嗎？」|編輯後仍新增含舊地址的留言|貼文已變更時跳過舊回覆或用新內容重新生成|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[FX01](../../../tests/logic-1228/08-moments-recheck.test.ts#L525)|中|延後按讚未重查名單<br>[lib/moments-engine.ts:829-835](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L829-L835)<br>[lib/moments-engine.ts:1747-1751](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L1747-L1751)|只按讚機率設 1，發文後儲存層清空可見名單再跑工作|原角色多一讚|跳過不再可見的工作|
|[FX02](../../../tests/logic-1228/08-moments-recheck.test.ts#L532)|高|等待時撤權仍寫入留言<br>[lib/moments-engine.ts:854-881](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L854-L881)|發文後等模型，儲存層清空名單，再回「我看到你家了」|仍存一則留言|寫入前確認仍可見|
|[FX03](../../../tests/logic-1228/08-moments-recheck.test.ts#L539)|中|批次內重複 ID<br>[lib/moments-engine.ts:191-195](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L191-L195)<br>[components/chat/user-profile-panel.tsx:901-914](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/user-profile-panel.tsx#L901-L914)|立即發文傳兩次 a|兩次請求|同批同角色只發一次|
|[FX04](../../../tests/logic-1228/08-moments-recheck.test.ts#L542)|低|空工作也報成功<br>[lib/moments-engine.ts:164-195](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L164-L195)|傳空陣列給立即發文|顯示朋友圈已發文|沒工作就略過|
|[FX05](../../../tests/logic-1228/08-moments-recheck.test.ts#L545)|高|舊工作執行前未重新查名單<br>[lib/moments-engine.ts:1714-1739](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L1714-L1739)<br>[lib/moments-engine.ts:856-880](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts#L856-L880)|排入留言，儲存層撤掉名單，再執行|仍送出一次模型請求|撤權後不送內容|

## 原測試回歸

沿用[上次逐項報告](08-moments-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 63 個通過，14 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[08-moments-recheck](../../../tests/logic-1228/08-moments-recheck.test.ts)|MO01、MO02、MO03、MO07、MO08、MO09、MO10、MO11、MO12、MO14、MO15、MO16、MO18、MO22、MO23、MO25、MO26、MO28、MO29、MO30、MO31、MO32、MO33、MO34、MO35、MO36、MO37、MO38、MO39、MO40、MO41、MO42、MO43、MO44、MO45、MO46、MO47、MO48、MO49、MO50、MO55、MO56、MO57、MO58、MO59、MO60、MO61、MO62、MO63、MO64、MO65、MO66、MO67、MO68、MO69、MO70、MO71|MO04、MO05、MO06、MO13、MO17、MO19、MO20、MO21、MO24、MO27、MO51、MO52、MO53、MO54|63|

## 已讀與未讀

原逐行清單沿用，以下補讀 8 個檔案的新版差異，另核對 1 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/moment-photo-runs.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moment-photo-runs.ts)
- 變更 [components/chat/moment-post-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/moment-post-card.tsx)，與 #409 比對
- 變更 [components/chat/moments-compose.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/moments-compose.tsx)，與 #409 比對
- 變更 [components/chat/moments-feed.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/moments-feed.tsx)，與 #409 比對
- 變更 [lib/moments-comment-threading.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-comment-threading.ts)，與 #409 比對
- 變更 [lib/moments-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-engine.ts)，與 #409 比對
- 變更 [lib/moments-reply-target.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-reply-target.ts)，與 #409 比對
- 變更 [lib/moments-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-storage.ts)，與 #409 比對
- 變更 [lib/moments-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/moments-types.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/08-moments-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
