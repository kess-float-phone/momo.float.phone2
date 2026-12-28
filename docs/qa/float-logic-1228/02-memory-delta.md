# 記憶 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 14 例，另列懷疑 1 例，通過 7 例。原失敗案例中有 161 例本次通過。

Evan，先看 MX17、18。ME71、72 單一來源已通過。改成兩個來源後，邀約還在，唯一表示同意的那則已消失，當輪整理仍存下同意。建議按「誰說的、哪句能作證」重驗，不要把邀約也當成答覆。MX01–06 是固定模型回傳後重讀常駐認知，MX09–13、17、18 走四則聊天、實際摘要流程及模擬 IndexedDB，驗到當輪寫入為止，未主張下輪永遠無法修正。這些測試不估算真模型出錯機率。MX07、08、14、15 為直接呼叫合併、印證及去重函式，MX14、15 使用相同測試向量。舊項中的世界書長文、跨時區日期、重試次數、60 筆分頁、便利貼總預算可看下表。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[MX01](../../../tests/logic-1228/02-memory-correction.test.ts#L42)|高|無關材料通過約定核對<br>[lib/memory-cognition.ts:196-213](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L196-L213)<br>[lib/memory-cognition.ts:634-641](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L634-L641)|僅有 N1 小滿在陽台澆花，模型引 N1 寫答應帶我去冰島|存下旅行承諾|不能從澆花推定答應|
|[MX02](../../../tests/logic-1228/02-memory-correction.test.ts#L43)|高|首筆約定與來源相反<br>[lib/memory-cognition.ts:634-641](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L634-L641)|N1 明說小滿不答應帶我去冰島，模型引 N1 寫答應|存成答應|拒收相反結論|
|[MX03](../../../tests/logic-1228/02-memory-correction.test.ts#L44)|高|首筆喜好與來源相反<br>[lib/memory-cognition.ts:634-641](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L634-L641)|N1 不喜歡在晚上喝紅茶，模型引 N1 寫喜歡|讀回喜歡|拒收相反結論|
|[MX04](../../../tests/logic-1228/02-memory-correction.test.ts#L50)|高|否定取消也移除<br>[lib/memory-cognition.ts:487-488](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L487-L488)<br>[lib/memory-cognition.ts:516-518](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L516-L518)|改過的週五去海邊，新增週五去海邊沒有取消，模型漏列|約定清單變空|留著|
|[MX05](../../../tests/logic-1228/02-memory-correction.test.ts#L51)|高|請求保留被解讀為取消<br>[lib/memory-cognition.ts:487-488](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L487-L488)<br>[lib/memory-cognition.ts:516-518](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L516-L518)|同上改成週五去海邊不要取消|約定清單變空|留著|
|[MX06](../../../tests/logic-1228/02-memory-correction.test.ts#L52)|高|未到期當已完成<br>[lib/memory-cognition.ts:487-488](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L487-L488)<br>[lib/memory-cognition.ts:516-518](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L516-L518)|同上改成再過兩天就是週五去海邊的日子|約定清單變空|留著|
|[MX08](../../../tests/logic-1228/02-memory-correction.test.ts#L57)|中|相反的說法也加印證<br>[lib/memory-cognition.ts:256-263](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L256-L263)|手動偏好喜歡在晚上喝紅茶，提供不喜歡在晚上喝紅茶|印證次數 1 變 2|保留手寫內容，反證不加次數|
|[MX09](../../../tests/logic-1228/02-memory-correction.test.ts#L62)|高|拒絕變同意<br>[lib/memory-stance.ts:106-121](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-stance.ts#L106-L121)<br>[lib/memory-proof.ts:134-155](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-proof.ts#L134-L155)|週五下班我去接你，回嗯，我不要，模型引用兩句寫答應|長期記憶存成答應|不應存為同意|
|[MX11](../../../tests/logic-1228/02-memory-correction.test.ts#L64)|高|反話變承諾<br>[lib/memory-stance.ts:106-121](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-stance.ts#L106-L121)<br>[lib/memory-proof.ts:134-155](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-proof.ts#L134-L155)|同一邀約回好啊才怪，模型寫答應|長期記憶存成答應|不應存為同意|
|[MX12](../../../tests/logic-1228/02-memory-correction.test.ts#L65)|高|強調拒絕變同意<br>[lib/memory-stance.ts:93-120](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-stance.ts#L93-L120)<br>[lib/memory-proof.ts:134-155](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-proof.ts#L134-L155)|同一邀約回當然不要，模型寫答應|長期記憶存成答應|不應存為同意|
|[MX14](../../../tests/logic-1228/02-memory-correction.test.ts#L70)|中|正午和午夜合併<br>[lib/memory-same-thing.ts:111-116](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-same-thing.ts#L111-L116)<br>[lib/memory-scoring.ts:635-643](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-scoring.ts#L635-L643)|12:30 出門和 00:30 出門，向量相同|命中索引 0|兩件事，回 -1|
|[MX15](../../../tests/logic-1228/02-memory-correction.test.ts#L71)|中|數學負號被移除<br>[lib/memory-same-thing.ts:123-126](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-same-thing.ts#L123-L126)<br>[lib/memory-scoring.ts:635-643](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-scoring.ts#L635-L643)|帳戶餘額 −300 元和 300 元，前者為 U+2212|命中索引 0|應保留正負兩條|
|[MX17](../../../tests/logic-1228/02-memory-correction.test.ts#L75)|高|收回唯一同意仍存<br>[lib/memory-summarizer.ts:470-487](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-summarizer.ts#L470-L487)<br>[lib/memory-revise.ts:144-147](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-revise.ts#L144-L147)|邀約接送回好，摘要請求中收回好，回傳原兩句為證的承諾|收回成功仍寫入答應接送|重新核對剩餘證據，不存承諾|
|[MX18](../../../tests/logic-1228/02-memory-correction.test.ts#L76)|高|拒絕後仍存承諾<br>[lib/memory-summarizer.ts:470-487](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-summarizer.ts#L470-L487)<br>[lib/memory-revise.ts:144-147](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-revise.ts#L144-L147)|同 MX17 改好為我不要|新文字已生效仍存答應接送|以新答覆重驗，不存承諾|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[MX07](../../../tests/logic-1228/02-memory-correction.test.ts#L53)|中|跨年時區排序<br>[lib/memory-cognition.ts:239-241](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L239-L241)<br>[lib/memory-cognition.ts:292-297](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts#L292-L297)|上限 2，改於元旦 01 時 +08、前日 20 時 Z，加入新約定|換掉後者|前者等於前日 17 時 Z，應先換掉。尚未在原生編輯介面產生非 Z 格式|

## 原測試回歸

沿用[上次逐項報告](02-memory-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 182 個通過，11 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[02-memory-api](../../../tests/logic-1228/02-memory-api.test.ts)|ME114、ME115、ME116、ME117、ME118、ME119、ME120、ME121、ME122、ME123、ME124、ME125、ME126、ME127、ME128、ME129、ME130|—|19|
|[02-memory-bank](../../../tests/logic-1228/02-memory-bank.test.ts)|ME151、ME152、ME153、ME154、ME155、ME156、ME157、ME158、ME159、ME160、ME161、ME162、ME163、ME164、ME165、ME166、ME167、ME168、ME169、ME170、ME171|ME172|24|
|[02-memory-boxes](../../../tests/logic-1228/02-memory-boxes.test.ts)|ME101、ME102、ME103、ME104、ME106、ME107、ME108、ME109、ME110、ME111、ME112、ME113|ME105|14|
|[02-memory-core](../../../tests/logic-1228/02-memory-core.test.ts)|ME84、ME85、ME89、ME90、ME91、ME92、ME93、ME94、ME95、ME96、ME97、ME98、ME99、ME100|ME86、ME87、ME88|15|
|[02-memory-dates](../../../tests/logic-1228/02-memory-dates.test.ts)|ME15、ME16、ME17、ME18、ME20、ME21、ME22、ME23、ME25、ME26、ME27、ME28、ME29、ME30|ME19、ME24|16|
|[02-memory-import](../../../tests/logic-1228/02-memory-import.test.ts)|ME31、ME32、ME33、ME34、ME35、ME36、ME37、ME38、ME39、ME40、ME41、ME42、ME43、ME44、ME45、ME46、ME47、ME48、ME49、ME50|—|22|
|[02-memory-proof](../../../tests/logic-1228/02-memory-proof.test.ts)|ME51、ME52、ME53、ME54、ME55、ME56、ME57、ME58、ME59、ME60、ME61、ME62、ME63、ME64、ME65、ME66、ME67、ME68、ME69、ME70|—|23|
|[02-memory-recall](../../../tests/logic-1228/02-memory-recall.test.ts)|ME131、ME132、ME133、ME134、ME136、ME137、ME138、ME139、ME140、ME141、ME142、ME143、ME144、ME145、ME146、ME147、ME148、ME149、ME150|ME135|20|
|[02-memory-storage](../../../tests/logic-1228/02-memory-storage.test.ts)|ME01、ME02、ME03、ME04、ME05、ME06、ME07、ME08、ME09、ME10、ME11、ME12、ME13、ME14|—|17|
|[02-memory-summary](../../../tests/logic-1228/02-memory-summary.test.ts)|ME71、ME72、ME73、ME75、ME76、ME77、ME78、ME79、ME81、ME83|ME74、ME80、ME82|12|

## 已讀與未讀

原逐行清單沿用，以下補讀 55 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/memory/delete-restore-row.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/delete-restore-row.tsx)，與 #409 比對
- 變更 [components/memory/memory-cognition-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/memory-cognition-panel.tsx)，與 #409 比對
- 變更 [components/memory/memory-import-row.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/memory-import-row.tsx)，與 #409 比對
- 變更 [components/memory/memory-room-grid.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/memory-room-grid.tsx)，與 #409 比對
- 變更 [components/memory/memory-search-input.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/memory-search-input.tsx)，與 #409 比對
- 變更 [components/memory/memory-timeline.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/memory-timeline.tsx)，與 #409 比對
- 變更 [components/memory/memory-usage-sheet.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/memory-usage-sheet.tsx)，與 #409 比對
- 變更 [components/memory/rescore-row.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/rescore-row.tsx)，與 #409 比對
- 變更 [components/memory/revise-row.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/memory/revise-row.tsx)，與 #409 比對
- 變更 [lib/changed-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/changed-messages.ts)，與 #409 比對
- 變更 [lib/core-memory-builder.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/core-memory-builder.ts)，與 #409 比對
- 變更 [lib/cross-app-timeline.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/cross-app-timeline.ts)，與 #415 比對
- 變更 [lib/memory-api-slots.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-api-slots.ts)，與 #409 比對
- 變更 [lib/memory-box-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-box-runner.ts)，與 #409 比對
- 變更 [lib/memory-boxes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-boxes.ts)，與 #409 比對
- 變更 [lib/memory-calibration.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-calibration.ts)，與 #409 比對
- 變更 [lib/memory-cognition.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-cognition.ts)，與 #409 比對
- 變更 [lib/memory-consolidation.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-consolidation.ts)，與 #409 比對
- 變更 [lib/memory-delete-backup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-delete-backup.ts)，與 #409 比對
- 變更 [lib/memory-digest.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-digest.ts)，與 #409 比對
- 變更 [lib/memory-embedding.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-embedding.ts)，與 #409 比對
- 變更 [lib/memory-entity-recall.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-entity-recall.ts)，與 #409 比對
- 變更 [lib/memory-event-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-event-time.ts)，與 #409 比對
- 變更 [lib/memory-import-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-import-runner.ts)，與 #409 比對
- 變更 [lib/memory-import.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-import.ts)，與 #409 比對
- 變更 [lib/memory-link-backfill.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-link-backfill.ts)，與 #409 比對
- 變更 [lib/memory-links.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-links.ts)，與 #409 比對
- 變更 [lib/memory-mood-context.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-mood-context.ts)，與 #409 比對
- 變更 [lib/memory-patch.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-patch.ts)，與 #409 比對
- 變更 [lib/memory-proof.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-proof.ts)，與 #409 比對
- 變更 [lib/memory-recall-query.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-recall-query.ts)，與 #409 比對
- 變更 [lib/memory-recall-trace.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-recall-trace.ts)，與 #409 比對
- 變更 [lib/memory-rerank.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-rerank.ts)，與 #409 比對
- 變更 [lib/memory-rescore-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-rescore-runner.ts)，與 #409 比對
- 變更 [lib/memory-rescore.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-rescore.ts)，與 #409 比對
- 變更 [lib/memory-revise-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-revise-runner.ts)，與 #409 比對
- 變更 [lib/memory-revise.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-revise.ts)，與 #409 比對
- 變更 [lib/memory-rooms.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-rooms.ts)，與 #409 比對
- 變更 [lib/memory-same-thing.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-same-thing.ts)，與 #409 比對
- 變更 [lib/memory-scoring.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-scoring.ts)，與 #409 比對
- 變更 [lib/memory-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-service.ts)，與 #409 比對
- 變更 [lib/memory-stance.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-stance.ts)，與 #409 比對
- 變更 [lib/memory-stuck.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-stuck.ts)，與 #409 比對
- 變更 [lib/memory-summarizer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-summarizer.ts)，與 #409 比對
- 變更 [lib/memory-summary-status.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-summary-status.ts)，與 #409 比對
- 變更 [lib/memory-temperament.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-temperament.ts)，與 #409 比對
- 變更 [lib/memory-text-dedupe.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-text-dedupe.ts)，與 #409 比對
- 變更 [lib/memory-text-merge-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-text-merge-runner.ts)，與 #409 比對
- 變更 [lib/memory-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-types.ts)，與 #409 比對
- 變更 [lib/memory-unbox-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-unbox-runner.ts)，與 #409 比對
- 變更 [lib/memory-unbox.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-unbox.ts)，與 #409 比對
- 變更 [lib/mood-tracker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/mood-tracker.ts)，與 #409 比對
- 變更 [lib/round-summary.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/round-summary.ts)，與 #411 比對
- 變更 [lib/her-corrections.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/her-corrections.ts)，與 #409 比對
- 變更 [lib/memory-how-known.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-how-known.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/02-memory-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
