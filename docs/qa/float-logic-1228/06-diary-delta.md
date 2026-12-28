# 日記 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 7 例，另列懷疑 1 例，通過 1 例。原失敗案例中有 40 例本次通過。

先核對 DX01、02、04、05。短期事件重讀了，傳給世界書的字串仍是舊的。DX01 用前後兩份時間軸替身，取出真正送到組裝器的參數，再跑專案的世界書掃描和啟動函式。DX02 用日記儲存與匯入函式，檢查送到模型替身的正文。DX03、04、06 核對閱讀器取用的段落，不推斷真模型會怎樣回答。DX03 只少問號，仍有「嗎」。生圖與文字生成沒用外部帳戶。請跑 06-diary-recheck，含 74 項原測試、9 項新測試，補入 keepUnreadableSave，DI23 改為接受另存原文，與新版設計一致。便籤牆仍按原報告的隱藏入口評估。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[DX01](../../../tests/logic-1228/06-diary-recheck.test.ts#L419)|高|收回後舊關鍵字仍觸發<br>[lib/diary-entry-engine.ts:76-87](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-engine.ts#L76-L87)<br>[lib/diary-entry-engine.ts:98-103](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-engine.ts#L98-L103)<br>[lib/llm-prompt-assembler.ts:1519-1524](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/llm-prompt-assembler.ts#L1519-L1524)|開始時近況有飛砂路三十號，等待召回時移除，繼續生成|近況已無地址，飛砂路仍觸發條目|使用重讀後的關鍵字|
|[DX02](../../../tests/logic-1228/06-diary-recheck.test.ts#L428)|高|改正日記後送出舊正文<br>[lib/diary-entry-engine.ts:84-103](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-engine.ts#L84-L103)|等記憶時匯入同編號「改去買花」覆蓋「摘草莓」|存檔已更新，送出的過往日記仍為摘草莓|帶新內容或略過|
|[DX03](../../../tests/logic-1228/06-diary-recheck.test.ts#L435)|低|句末問號被漏掉<br>[lib/diary-entry-utils.ts:163-169](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L163-L169)|正文我答應他了嗎？分段少問號|閱讀段落也沒問號|保留標點|
|[DX04](../../../tests/logic-1228/06-diary-recheck.test.ts#L439)|高|摘要段落反轉原文<br>[lib/diary-entry-utils.ts:163-169](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L163-L169)|正文小滿沒有答應，分段小滿答應|閱讀器顯示小滿答應|正文、分段不一致且意思相反時保留完整正文|
|[DX05](../../../tests/logic-1228/06-diary-recheck.test.ts#L443)|高|刪除線內容當成新事實<br>[lib/diary-entry-utils.ts:134-143](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L134-L143)<br>[lib/diary-entry-utils.ts:199-213](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L199-L213)<br>[lib/diary-entry-utils.ts:234-243](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L234-L243)|只給段落，劃掉「她答應了」未提供替換，下一句我應該再問問|下一輪上下文標題和正文含未標示刪除的她答應了|排除或保留刪除語意|
|[DX06](../../../tests/logic-1228/06-diary-recheck.test.ts#L447)|低|段落邊界漏表情<br>[lib/diary-entry-utils.ts:77-81](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L77-L81)<br>[lib/diary-entry-utils.ts:163-169](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts#L163-L169)|正文和分段同為 900 字再接一個笑臉|正文有，顯示段落沒有|保留正文尾端|
|[DX07](../../../tests/logic-1228/06-diary-recheck.test.ts#L451)|中|新編號的空白備份仍存<br>[lib/diary-entry-storage.ts:88-116](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-storage.ts#L88-L116)<br>[lib/diary-entry-storage.ts:199-209](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-storage.ts#L199-L209)|清單為空，匯入正文空白且無段落的日記|新增 1 篇空手記|拒收或隔離並提示|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[DX08](../../../tests/logic-1228/06-diary-recheck.test.ts#L454)|低|照片被還原仍回成功<br>[lib/diary-photo.ts:50-56](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-photo.ts#L50-L56)<br>[lib/diary-photo.ts:104-112](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-photo.ts#L104-L112)<br>[components/diary/diary-photo.tsx:76](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/diary/diary-photo.tsx#L76)|生成中從程式呼叫還原，舊圖晚到|照片未留，生成結果仍回成功|標示已被取代。選單在生成中會鎖，尚未重現手動操作|

## 原測試回歸

沿用[上次逐項報告](06-diary-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 49 個通過，25 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[06-diary-recheck](../../../tests/logic-1228/06-diary-recheck.test.ts)|DI01、DI02、DI03、DI04、DI05、DI06、DI07、DI08、DI09、DI10、DI11、DI12、DI13、DI14、DI16、DI17、DI18、DI20、DI23、DI24、DI25、DI26、DI27、DI28、DI29、DI30、DI32、DI36、DI37、DI41、DI43、DI44、DI45、DI46、DI47、DI48、DI49、DI50、DI51、DI52|DI15、DI19、DI21、DI22、DI31、DI33、DI34、DI35、DI38、DI39、DI40、DI42、DI53、DI54、DI55、DI56、DI57、DI58、DI59、DI60、DI61、DI62、DI63、DI64、DI65|49|

## 已讀與未讀

原逐行清單沿用，以下補讀 8 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/diary/diary-entries-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/diary/diary-entries-app.tsx)，與 #408 比對
- 變更 [components/diary/diary-photo.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/diary/diary-photo.tsx)，與 #408 比對
- 變更 [components/diary/note-wall-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/diary/note-wall-app.tsx)，與 #408 比對
- 變更 [lib/diary-entry-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-engine.ts)，與 #408 比對
- 變更 [lib/diary-entry-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-storage.ts)，與 #408 比對
- 變更 [lib/diary-entry-timer-plan.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-timer-plan.ts)，與 #408 比對
- 變更 [lib/diary-entry-utils.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-entry-utils.ts)，與 #408 比對
- 變更 [lib/diary-photo.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/diary-photo.ts)，與 #408 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/06-diary-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
