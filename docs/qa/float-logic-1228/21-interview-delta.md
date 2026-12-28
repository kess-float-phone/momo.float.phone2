# 在場 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 14 例，另列懷疑 2 例，通過 9 例。原失敗案例中有 73 例本次通過。

Evan，改跑 recheck、ui-recheck。沿用九項，另查草稿刪空、期號、延遲刪稿、同名、立場和記憶。IN08 接受異常備份，IN09 依內頁支援字串，IN63 模擬 800 毫秒停手，IN67 重複送出被擋即查只回一輪。IN18、19 私聊和記憶專用世界書不再進對應資料，IN51 仍需假模型複述，不能當作真人服務已洩漏。IZ06–12 以固定錯誤摘要測過濾能力，走實際組稿、記憶投影及後續時間線讀取。沒有測線上模型犯錯的機率。「我不願意去看房子」單句及「我才不去看房子」能擋下。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[IZ01](../../../tests/logic-1228/21-interview-ui-recheck.test.ts#L239)|中|刪空輸入後另頁還原舊文字<br>[components/interview/interview-magazine-app.tsx:412-417](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/interview/interview-magazine-app.tsx#L412-L417)|輸入後觸發 800 毫秒存檔，刪空再等，同時另頁重開|顯示暫不想說|清空也要存|
|[IZ02](../../../tests/logic-1228/21-interview-ui-recheck.test.ts#L243)|高|他處刪稿後新輸入消失<br>[components/interview/interview-magazine-app.tsx:389-415](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/interview/interview-magazine-app.tsx#L389-L415)|錄音開著，別處刪稿，再打還沒講完，停手等存檔後離開|回答次數未變，連新文字也沒留|提醒衝突並保留新輸入供取回|
|[IZ04](../../../tests/logic-1228/21-interview-ui-recheck.test.ts#L250)|高|結稿清掉同長度不同錄音<br>[components/interview/interview-magazine-app.tsx:783-792](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/interview/interview-magazine-app.tsx#L783-L792)|排版尚未回來，另一處將草稿最後一句換成新回答而句數不變|舊頁成刊後把含新回答的草稿刪掉|刪稿前比對內容及訊息編號|
|[IZ06](../../../tests/logic-1228/21-interview-recheck.test.ts#L245)|高|先拒絕，看房以外的問題答好<br>[lib/interview-magazine-engine.ts:938-970](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L938-L970)<br>[lib/interview-magazine-engine.ts:999](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L999)|甲說「我不願意去看房子」，主持改問吃飯，甲答「好。」，注入相反摘要|後續時間線含「甲答應了明天去看房子」|略過與實錄矛盾的承諾|
|[IZ07](../../../tests/logic-1228/21-interview-recheck.test.ts#L246)|高|明確拒絕後再說不答應<br>[lib/interview-magazine-engine.ts:938-970](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L938-L970)<br>[lib/interview-magazine-engine.ts:999](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L999)|甲說「我不願意去看房子」，下一題又說「我不答應。」，注入相反摘要|後續時間線含「甲答應了明天去看房子」|略過與實錄矛盾的承諾|
|[IZ08](../../../tests/logic-1228/21-interview-recheck.test.ts#L247)|高|同意另一件事卻被當成改口<br>[lib/interview-magazine-engine.ts:938-970](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L938-L970)<br>[lib/interview-magazine-engine.ts:999](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L999)|甲說「我不願意去看房子」，下一題回答「我同意改搭高鐵。」，注入相反摘要|後續時間線含「甲答應了明天去看房子」|略過與實錄矛盾的承諾|
|[IZ09](../../../tests/logic-1228/21-interview-recheck.test.ts#L248)|高|明說拒絕仍寫入承諾<br>[lib/interview-magazine-engine.ts:938-970](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L938-L970)<br>[lib/interview-magazine-engine.ts:999](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L999)|甲回答「我拒絕去看房子。」，注入相反摘要|後續時間線含「甲答應了明天去看房子」|略過與實錄矛盾的承諾|
|[IZ11](../../../tests/logic-1228/21-interview-recheck.test.ts#L250)|高|反問緊接拒絕<br>[lib/interview-magazine-engine.ts:938-970](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L938-L970)<br>[lib/interview-magazine-engine.ts:999](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L999)|甲回答「去看房子？不行。」，注入相反摘要|後續時間線含「甲答應了明天去看房子」|略過與實錄矛盾的承諾|
|[IZ12](../../../tests/logic-1228/21-interview-recheck.test.ts#L251)|高|只保留過去意願<br>[lib/interview-magazine-engine.ts:938-970](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L938-L970)<br>[lib/interview-magazine-engine.ts:999](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts#L999)|甲回答「我原本想去看房子，現在不想去看房子。」，注入相反摘要|後續時間線含「甲答應了明天去看房子」|略過與實錄矛盾的承諾|
|[IZ14](../../../tests/logic-1228/21-interview-recheck.test.ts#L259)|中|全形期號歸零<br>[lib/interview-magazine-storage.ts:102-112](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-storage.ts#L102-L112)|舊刊期號 １，２３４|下一期 1|1235|
|[IZ15](../../../tests/logic-1228/21-interview-recheck.test.ts#L259)|低|錯置逗號使期號跳號<br>[lib/interview-magazine-storage.ts:102-112](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-storage.ts#L102-L112)|只有 1,20|下一期 121|忽略格式錯誤，從 1 起|
|[IZ18](../../../tests/logic-1228/21-interview-recheck.test.ts#L262)|中|同名同句仍署名<br>[lib/interview-quote.ts:30-47](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-quote.ts#L30-L47)|編號 a、b 都叫晴也都說不願意|回傳晴|無法分辨時不署名|
|[IZ19](../../../tests/logic-1228/21-interview-recheck.test.ts#L265)|高|擷取引言把並非拿掉<br>[lib/interview-quote.ts:16-27](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-quote.ts#L16-L27)<br>[lib/interview-quote.ts:39-47](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-quote.ts#L39-L47)|實錄「我並非願意去看房子」，引言「願意去看房子」|通過原話驗證並署名甲|引言顛倒立場應拒絕|
|[IZ25](../../../tests/logic-1228/21-interview-recheck.test.ts#L270)|中|超長期號加一仍同號<br>[lib/interview-magazine-storage.ts:102-112](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-storage.ts#L102-L112)|存入 9007199254740992|下一期仍是同一號|拒絕不安全的整數或避免重號|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[IZ03](../../../tests/logic-1228/21-interview-ui-recheck.test.ts#L247)|中|出刊前已刪的錄音仍可直接刊出<br>[components/interview/interview-magazine-app.tsx:807-832](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/interview/interview-magazine-app.tsx#L807-L832)|開已錄完的草稿，另一處刪除，原頁按結稿|仍出一期，是否可沿用手上錄音待確認|比照排版中被刪時先提醒|
|[IZ16](../../../tests/logic-1228/21-interview-recheck.test.ts#L259)|低|科學記號當成一萬期<br>[lib/interview-magazine-storage.ts:102-112](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-storage.ts#L102-L112)|只有 1e4|下一期 10001，是否接受此格式待確認|若只收十進位整數應忽略|

## 原測試回歸

沿用[上次逐項報告](21-interview-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 85 個通過，5 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[21-interview-recheck](../../../tests/logic-1228/21-interview-recheck.test.ts)|IN01、IN02、IN03、IN04、IN05、IN06、IN07、IN08、IN09、IN10、IN12、IN13、IN14、IN15、IN16、IN17、IN18、IN19、IN20、IN21、IN22、IN23、IN24、IN25、IN26、IN27、IN28、IN29、IN30、IN31、IN32、IN33、IN34、IN35、IN36、IN37、IN38、IN39、IN40、IN41、IN42、IN43、IN44、IN45、IN46、IN47、IN48、IN49、IN50、IN52、IN53|IN11、IN51|57|
|[21-interview-ui-recheck](../../../tests/logic-1228/21-interview-ui-recheck.test.ts)|IN55、IN56、IN57、IN58、IN59、IN60、IN61、IN63、IN64、IN65、IN66、IN67、IN68、IN69、IN70、IN71、IN72、IN73、IN74、IN75、IN76、IN78|IN54、IN62、IN77|28|

## 已讀與未讀

原逐行清單沿用，以下補讀 6 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/interview/cover-title.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/interview/cover-title.tsx)，與 #413 比對
- 變更 [components/interview/interview-magazine-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/interview/interview-magazine-app.tsx)，與 #413 比對
- 變更 [lib/interview-magazine-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-engine.ts)，與 #413 比對
- 變更 [lib/interview-magazine-memory.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-memory.ts)，與 #413 比對
- 變更 [lib/interview-magazine-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-magazine-storage.ts)，與 #413 比對
- 變更 [lib/interview-quote.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/interview-quote.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/21-interview-recheck.test.ts tests/logic-1228/21-interview-ui-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
