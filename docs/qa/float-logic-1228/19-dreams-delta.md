# 夢境劇場 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 5 例，另列懷疑 3 例，通過 1 例。原失敗案例中有 14 例本次通過。

Evan，ui 改跑 ui-recheck，DM51、52 按新版以故事編號找底稿。沿用輸入、跨日和時區、60 筆上限、等待和雙頁、醒來與斷點、請求次數、設定、角色卡及世界書和私聊範圍、失敗還稿九項。DZ02–06 在引擎入口用存檔函式模擬別處更新，沒有證實兩個正常介面能同時取得生成鎖，也沒做線上備份還原。模型為替身。DZ07 證實偷看醒來的提示為 200～300 字。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[DZ01](../../../tests/logic-1228/19-dreams-ui-recheck.test.ts#L196)|中|同場退回的舊稿消失<br>[components/dreams/dream-writer.tsx:80-90](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dreams/dream-writer.tsx#L80-L90)|開既有夢先輸入新文字，再讓背景失敗退還「收好第一場的門票」|新文字在，舊稿已從退稿區取走也沒顯示|保留兩份供選擇|
|[DZ02](../../../tests/logic-1228/19-dreams-turn.test.ts#L51)|中|已醒仍追加夢中情節<br>[lib/dream-story.ts:429-433](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts#L429-L433)<br>[lib/dream-story.ts:460-483](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts#L460-L483)|續寫請求途中用存檔函式將結尾設成醒來|最後一段又變成角色夢中正文|寫入時重查已醒|
|[DZ03](../../../tests/logic-1228/19-dreams-turn.test.ts#L55)|中|同場有兩個醒來結尾<br>[lib/dream-story.ts:460-483](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts#L460-L483)|醒來請求等候時先存入醒來段落|第二個醒來也寫進去|結尾只留一次|
|[DZ04](../../../tests/logic-1228/19-dreams-turn.test.ts#L59)|中|斷點補完仍會再補<br>[lib/dream-story.ts:465-475](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts#L465-L475)|接著寫等候中先存入已補完且無 cut 的同段|晚到的文字接在完整結尾後|檢查斷點版本已變則放棄|
|[DZ09](../../../tests/logic-1228/19-dreams-turn.test.ts#L76)|低|截斷醒來段切壞表情<br>[lib/dream-theatre.ts:213-218](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-theatre.ts#L213-L218)|479 個字後接 🎒 和句點|傳回不合法的 UTF-16|保留完整表情或整個略過|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[DZ05](../../../tests/logic-1228/19-dreams-turn.test.ts#L63)|高|同編號換人後乙的夢被寫回甲<br>[lib/dream-story.ts:461-484](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts#L461-L484)|甲等待回覆時注入同故事編號、角色為乙的資料|乙的段落併入甲，需同編號跨角資料|核對故事和角色兩個編號|
|[DZ06](../../../tests/logic-1228/19-dreams-turn.test.ts#L67)|高|舊頁輸入被轉到另一人<br>[lib/dream-story.ts:422-437](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts#L422-L437)|先以乙的同編號存檔替換甲的夢，再在甲舊頁送「只想對甲說」|用替換後故事送出一次請求，同編號來源待確認|角色不符時不送|
|[DZ08](../../../tests/logic-1228/19-dreams-turn.test.ts#L74)|低|醒來段可超過提示上限<br>[lib/dream-wake.ts:14-18](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-wake.ts#L14-L18)<br>[lib/dream-theatre.ts:211-219](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-theatre.ts#L211-L219)|清理 380 字加句點|381 字原樣保留，提示上限是否為硬限制待確認|若為硬限制應在 300 字內收尾|

## 原測試回歸

沿用[上次逐項報告](19-dreams-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 23 個通過，44 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[19-dreams-manual](../../../tests/logic-1228/19-dreams-manual.test.ts)|DM03、DM04、DM15、DM16、DM17、DM18、DM20、DM31|DM01、DM02、DM05、DM06、DM07、DM08、DM09、DM10、DM11、DM12、DM13、DM14、DM19、DM21、DM22、DM23、DM24、DM25、DM26、DM27、DM28、DM29、DM30、DM32、DM33、DM34、DM35、DM36、DM37|14|
|[19-dreams-ui-recheck](../../../tests/logic-1228/19-dreams-ui-recheck.test.ts)|DM39、DM40、DM41、DM42、DM51、DM52|DM38、DM43、DM44、DM45、DM46、DM47、DM48、DM49、DM50、DM53、DM54、DM55、DM56、DM57、DM58|9|

## 已讀與未讀

原逐行清單沿用，以下補讀 7 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/dreams/dream-theatre.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dreams/dream-theatre.tsx)，與 #413 比對
- 變更 [components/dreams/dream-writer.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/dreams/dream-writer.tsx)，與 #413 比對
- 變更 [lib/dream-story.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-story.ts)，與 #413 比對
- 變更 [lib/dream-theatre.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-theatre.ts)，與 #413 比對
- 變更 [lib/dream-variety.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-variety.ts)，與 #413 比對
- 變更 [lib/dream-wake.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/dream-wake.ts)，與 #413 比對
- 變更 [lib/keep-unreadable.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/keep-unreadable.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/19-dreams-manual.test.ts tests/logic-1228/19-dreams-turn.test.ts tests/logic-1228/19-dreams-ui-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
