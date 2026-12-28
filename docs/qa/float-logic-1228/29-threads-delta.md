# 脆 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 3 例，另列懷疑 3 例，通過 2 例。原失敗案例中有 4 例本次通過。

Evan，TR12、13 已經通過。解除連結後舊貼文留在裝置，角色的兩個讀取端都不會直接取用。請接著看 TZ02–04，這次用新的讀取函式把 TR05–07 追到查手機和角色時間軸。重新連結同一個人及名稱不同且有歸屬的帳號都做了對照。TZ01 另列懷疑，角色自己的回覆是否保留需確認。

九項沿用原表，含空白、全形、千分位、貼上與表情，三日和七天、閏年跨週跨年及時差，0、1、20、21、25、26 筆與同分，重按、斷線、重開、刷新和解除的先後，同名不同編號、角色刪除、可見性與失敗保稿。此 App 無金額，計重試和重複生成。TR47–49 加入同帳號連結前提，避免空結果誤判。測試只用自造帳號、離線代理與本機資料，通過跨 App 函式核對準備給角色的文字，未送真模型、未驗證官方服務是否允許相同名稱交接。 離線 Chromium 正常、省電均測。兩頁共用 Web Locks 對照初跑點擊逾時，原樣重跑通過，第一次逾時不列產品錯誤。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[TZ02](../../../tests/logic-1228/29-threads-linked.test.ts#L38)|高|無主舊貼文變成新人的近況<br>[lib/threads-client.ts:128-136](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L128-L136)<br>[lib/threads-client.ts:168-171](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L168-L171)<br>[lib/peek-phone.ts:191-195](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/peek-phone.ts#L191-L195)|只有舊貼文、沒有 owner 或連結，接新帳號後在重抓前查手機|查手機和時間軸出現上個人的住址|新帳戶首次取文前不給無主快取|
|[TZ03](../../../tests/logic-1228/29-threads-linked.test.ts#L41)|高|同名新編號接走舊文<br>[app/api/threads/route.ts:12-13](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/app/api/threads/route.ts#L12-L13)<br>[lib/threads-client.ts:126-134](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L126-L134)<br>[lib/cross-app-timeline.ts:98-113](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cross-app-timeline.ts#L98-L113)|透過本機路由用編號 111 取貼文，解除後以同名 222 連結，尚未重抓時讀|查手機和時間軸顯示 111 的私人日程|用穩定帳號編號確認快取歸屬|
|[TZ04](../../../tests/logic-1228/29-threads-linked.test.ts#L47)|高|缺名仍讀甲文<br>[lib/threads-client.ts:126-137](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L126-L137)<br>[lib/threads-client.ts:168-171](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L168-L171)|連過甲後解除，另一帳戶個人資料只有 id，立刻查手機|連結成功，摘要讀到甲的舊文|認不出歸屬先不要提供快取|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[TZ01](../../../tests/logic-1228/29-threads-linked.test.ts#L35)|中|斷開後由角色回覆重現<br>[lib/cross-app-timeline.ts:114-125](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/cross-app-timeline.ts#L114-L125)<br>[lib/threads-client.ts:168-171](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L168-L171)|甲的本機回覆引用舊文，解除後再組時間軸|直接貼文已空，但角色回覆的引用還在|若斷開代表停用所有脆內容，引用也應隔離|
|[TZ05](../../../tests/logic-1228/29-threads-linked.test.ts#L48)|中|全空白仍算連結<br>[lib/threads-client.ts:61-64](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L61-L64)<br>[lib/threads-client.ts:168-171](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L168-L171)|用測試存檔寫入全形空白、空格與換行|角色端可讀一篇，未證實正常入口可存成此格式|空白當成無有效連結|
|[TZ06](../../../tests/logic-1228/29-threads-linked.test.ts#L49)|中|空白續期回應<br>[lib/threads-client.ts:145-156](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L145-L156)<br>[lib/threads-client.ts:168-171](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts#L168-L171)|模擬續期只回空白字串|覆蓋舊值，連結判斷仍放行，未驗證外部回應|不完整的續期結果應保留原值|

## 原測試回歸

沿用[上次逐項報告](29-threads-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 26 個通過，79 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[29-threads-engine](../../../tests/logic-1228/29-threads-engine.test.ts)|—|TR50、TR51、TR52、TR53、TR54、TR55、TR56、TR57、TR58、TR59、TR60、TR61、TR62、TR63、TR64、TR65、TR66、TR67、TR68、TR69|5|
|[29-threads-recheck](../../../tests/logic-1228/29-threads-recheck.test.ts)|TR12、TR13、TR47、TR48|TR01、TR02、TR03、TR04、TR05、TR06、TR07、TR08、TR09、TR10、TR11、TR14、TR15、TR16、TR17、TR18、TR19、TR20、TR21、TR22、TR23、TR24、TR25、TR26、TR27、TR28、TR29、TR30、TR31、TR32、TR33、TR34、TR35、TR36、TR37、TR38、TR39、TR40、TR41、TR42、TR43、TR44、TR45、TR46、TR49|15|
|[29-threads-screen](../../../tests/logic-1228/29-threads-screen.test.ts)|—|TR70、TR71、TR72、TR73、TR74、TR75、TR76、TR77、TR78、TR79、TR80、TR81、TR82、TR83|6|

## 已讀與未讀

原逐行清單沿用，以下補讀 1 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [lib/threads-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/threads-client.ts)，與 #415 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/29-threads-engine.test.ts tests/logic-1228/29-threads-linked.test.ts tests/logic-1228/29-threads-recheck.test.ts tests/logic-1228/29-threads-screen.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
