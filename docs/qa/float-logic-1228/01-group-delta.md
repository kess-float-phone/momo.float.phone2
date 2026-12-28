# 群聊 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 5 例，另列懷疑 1 例，通過 4 例。原失敗案例中有 44 例本次通過。

Evan，G11、G12、G15、G47 這次都通過。私下摘要的姓名含「和」、同名分送、私人內容進共用世界書觸發，以及等待整理時收回的案例都已改善。另補讀共用提示、可見範圍和私聊銜接，見[私聊新版](01-private-delta.md)。新測試集中在同一毫秒的補整理、發話歸屬、刪除與建群。不連模型，實際呼叫群話題整理函式，以測試回覆記錄送出的內容和次數。

舊 G18 沒傳新版 throughIds，只能說明缺舊進度編號時的行為。GX01、02、06 經過新的進度傳遞，仍會把最後 40 則拿去補整理。舊 room 測試把「我」傳給新增的編號參數。改用 room-new，依現版傳入代付與紅包的訊息清單和角色編號，並另外對照只知道群外名稱和有群外編號的情況。這次於上方版本重跑整組。GX05 模擬兩次渲染間的刪除，是否會在按確認前收到更新還要真機驗證。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[GX01](../../../tests/logic-1228/01-group-boundary.test.ts#L26)|中|手動補舊資料吃進最近 40 則<br>[lib/group-topic-boxes.ts:304-325](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L304-L325)|200 則同一毫秒，連續手動整理至無待處理|取得 200 個不同 ID|只整理最舊 160 則|
|[GX02](../../../tests/logic-1228/01-group-boundary.test.ts#L35)|中|同批重送摘要<br>[lib/group-topic-boxes.ts:310-324](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L310-L324)<br>[lib/group-topic-boxes.ts:349-368](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L349-L368)|同上透過 runGroupTopicBatch 手動整理 4 次，數送出含句子0的請求|同一則送了兩次|送一次，不重複計次|
|[GX03](../../../tests/logic-1228/01-group-boundary.test.ts#L42)|中|群外角色全形首行錯掛第一人<br>[lib/group-chat-engine.ts:224-253](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts#L224-L253)|現有陳星不在群，回覆只有【陳星】：不同意|整段算甲說的|跟半形一樣不分給群內角色|
|[GX04](../../../tests/logic-1228/01-group-boundary.test.ts#L46)|中|群外角色名字有數字遭併入<br>[lib/group-chat-engine.ts:182-194](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts#L182-L194)<br>[lib/group-chat-engine.ts:227-230](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts#L227-L230)|甲說早，下一行【陳星2】：不同意。已有角色陳星2但不在群|甲的話包含群外回覆|甲只說早|
|[GX06](../../../tests/logic-1228/01-group-boundary.test.ts#L29)|中|同時間僅一則越界也誤收<br>[lib/group-topic-boxes.ts:305-326](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L305-L326)|191 則中前 152 則同時，其餘較晚。第一次整理後手動補舊|取到 m0 和保留區的 m151|只取 m0|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[GX05](../../../tests/logic-1228/01-group-boundary.test.ts#L58)|低|群名殘留已刪角色<br>[components/chat/group-create-modal.tsx:41-67](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/group-create-modal.tsx#L41-L67)|選三人，進命名後刪甲，留空按兩次建立|只建一次且成員正確，群名仍含甲|用有效兩人和本人重算預設|

## 原測試回歸

沿用[上次逐項報告](01-group-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 63 個通過，2 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[01-group-calls](../../../tests/logic-1228/01-group-calls.test.ts)|G25、G26、G27、G28、G29、G30|—|7|
|[01-group-logic](../../../tests/logic-1228/01-group-logic.test.ts)|G06、G07、G08、G09、G10、G11、G12、G14、G15、G16、G17、G19、G20、G21、G22、G23、G24、G31、G32、G33、G34、G35、G36、G37、G38、G39、G40、G41、G42、G43、G44、G45、G46、G47|G13、G18|48|
|[01-group-room-new](../../../tests/logic-1228/01-group-room-new.test.ts)|G01、G02、G04、G05|—|8|

## 已讀與未讀

原逐行清單沿用，以下補讀 14 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/chat/group-call-screen.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/group-call-screen.tsx)，與 #409 比對
- 變更 [components/chat/group-create-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/group-create-modal.tsx)，與 #409 比對
- 變更 [components/chat/group-extras-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/group-extras-section.tsx)，與 #409 比對
- 變更 [components/chat/group-topic-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/group-topic-item.tsx)，與 #409 比對
- 變更 [lib/group-admin.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-admin.ts)，與 #409 比對
- 變更 [lib/group-chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts)，與 #409 比對
- 變更 [lib/group-continue.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-continue.ts)，與 #409 比對
- 變更 [lib/group-extras.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-extras.ts)，與 #409 比對
- 變更 [lib/group-membership.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-membership.ts)，與 #412 比對
- 變更 [lib/group-now.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-now.ts)，與 #409 比對
- 變更 [lib/group-private-gap.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-private-gap.ts)，與 #409 比對
- 變更 [lib/group-topic-boxes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts)，與 #409 比對
- 變更 [lib/group-topic-share-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-share-runner.ts)，與 #409 比對
- 變更 [lib/group-aftertalk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-aftertalk.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/01-group-boundary.test.ts tests/logic-1228/01-group-calls.test.ts tests/logic-1228/01-group-logic.test.ts tests/logic-1228/01-group-room-new.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
