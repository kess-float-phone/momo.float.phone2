# 時光信 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 7 例，另列懷疑 1 例，通過 1 例。原失敗案例中有 42 例本次通過。

請執行 07-letters-recheck，接回新版數字與時間函式，toneAfter 用原字串通過，原 80 項另加 9 項。LE38 等記憶時收回、LE40 只掃最近一則、LE63 切回寫自己的信都已過。LE45 的舊預期已過時，損壞時間會回算，測試日已過回算時刻，雖有紅燈也不當缺陷。TX06 才是另一封信真的受阻。TX05、09 是等候期間用儲存函式換成同 id 的另一位收件人，已實際讀取錯放的續文和回信次數，不推論一般切換角色會發生。TX01、02 影響角色會不會再問有沒有收到信。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[TX01](../../../tests/logic-1228/07-letters-recheck.test.ts#L396)|中|線下點名他人仍算談過自己的信<br>[lib/letter-notices.ts:108-119](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-notices.ts#L108-L119)|阿生、阿明在群裡，線下使用者說阿明你的信收到了|阿生也得到已提及|只算阿明|
|[TX02](../../../tests/logic-1228/07-letters-recheck.test.ts#L401)|中|單字名字被略過<br>[lib/letter-notices.ts:112-117](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-notices.ts#L112-L117)|一般群訊息點名晴，說你的信收到了|阿生也算談過|僅晴|
|[TX03](../../../tests/logic-1228/07-letters-recheck.test.ts#L405)|中|拒答薪水連信件提醒一起停<br>[lib/letter-notices.ts:126-129](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-notices.ts#L126-L129)|信到後說別問我薪水了|判成禁止問信|應分開處理|
|[TX04](../../../tests/logic-1228/07-letters-recheck.test.ts#L408)|低|空欄位被當信<br>[lib/future-letters.ts:159-172](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/future-letters.ts#L159-L172)|輸出三行標題、寄達日、標題，各只接冒號|接受正文「標題：」|拒絕空正文保留輸入|
|[TX05](../../../tests/logic-1228/07-letters-recheck.test.ts#L411)|高|續文串到另一個人<br>[lib/future-letters.ts:573-586](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/future-letters.ts#L573-L586)|甲半篇只有早安，等續寫時存入同編號乙的半篇也叫早安|乙的回信變早安甲的日記秘密|核對人物與原信再合併|
|[TX06](../../../tests/logic-1228/07-letters-recheck.test.ts#L418)|高|壞日期卡住整批回信<br>[lib/future-letters.ts:127-130](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/future-letters.ts#L127-L130)<br>[lib/future-letters.ts:531-546](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/future-letters.ts#L531-L546)<br>[lib/letter-post.ts:61-77](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-post.ts#L61-L77)|先存一封 2025-02-29 且 deliveredAt 與 replyDueAt 無效的待寄稿，再存正常到期信，執行投遞|拋 Invalid time value|隔離壞資料並繼續投遞|
|[TX09](../../../tests/logic-1228/07-letters-recheck.test.ts#L433)|高|替換同編號後仍送請求並記到新人<br>[lib/future-letters.ts:502-520](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/future-letters.ts#L502-L520)|等待召回時把甲慢信換成乙同編號待回信|發 1 次請求，乙的次數變 1|已換信即停止，乙不記次|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[TX07](../../../tests/logic-1228/07-letters-recheck.test.ts#L425)|低|未來訊息算已回應<br>[lib/letter-notices.ts:113-118](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-notices.ts#L113-L118)|讀到標成 2099 年的我看到那封信了|當成提過|若是匯入的未來資料應忽略。可能涉及裝置時鐘修改，列待確認|

## 原測試回歸

沿用[上次逐項報告](07-letters-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 50 個通過，30 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[07-letters-recheck](../../../tests/logic-1228/07-letters-recheck.test.ts)|LE01、LE02、LE05、LE06、LE07、LE08、LE09、LE10、LE11、LE12、LE14、LE16、LE18、LE19、LE20、LE21、LE23、LE24、LE29、LE30、LE32、LE35、LE36、LE37、LE38、LE39、LE40、LE43、LE44、LE47、LE48、LE49、LE51、LE53、LE55、LE56、LE57、LE58、LE59、LE63、LE65、LE66|LE03、LE04、LE13、LE15、LE22、LE25、LE26、LE27、LE28、LE31、LE33、LE34、LE41、LE42、LE45、LE46、LE50、LE52、LE54、LE60、LE61、LE62、LE64、LE67、LE68、LE69、LE70、LE71、LE72、LE73|50|

## 已讀與未讀

原逐行清單沿用，以下補讀 8 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/letters/letter-envelope.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/letters/letter-envelope.tsx)，與 #409 比對
- 變更 [components/letters/letter-write.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/letters/letter-write.tsx)，與 #409 比對
- 變更 [components/letters/letters-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/letters/letters-app.tsx)，與 #409 比對
- 變更 [lib/future-letters.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/future-letters.ts)，與 #409 比對
- 變更 [lib/his-letters.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/his-letters.ts)，與 #409 比對
- 變更 [lib/letter-notices.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-notices.ts)，與 #409 比對
- 變更 [lib/letter-post.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-post.ts)，與 #409 比對
- 變更 [lib/letter-tag.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/letter-tag.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/07-letters-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
