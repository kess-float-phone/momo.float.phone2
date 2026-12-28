# 角色與世界書 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 7 例，另列懷疑 2 例，通過 2 例。原失敗案例中有 76 例本次通過。

Evan，請用 board-recheck、npc-recheck 取代原兩組，其他照舊。補回刪除通知、同名提示、刪角檢查與名字處理，CH33 接受忙碌時鎖住操作，CH39、40 依現在規則允許提醒後建立。測試元件事件及實際儲存邏輯，以同一資料層兩套狀態模擬晚到的舊頁，不代表測過兩台裝置。配角用模型和記憶替身。九項包含組合表情、跨年時差、30 份上限、切頁與慢讀、同名和空清單、計數、刪除殘留、世界書與跨世界留言、取消及讀檔失敗。CH11 仍保留舊簡介但現有提醒。CH56 的其他 App 組裝和劇情世界書路徑分開判斷。BX05 還原 V1 沒重建快照，因清空後預設版本就是 1，換 V2 卻會復活。BX06 兩欄合併後的現行卡正確。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[BX01](../../../tests/logic-1228/12-character-board-recheck.test.ts#L185)|高|清單空時舊頁把已刪兩人寫回<br>[components/phone-character-app.tsx:371-385](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-character-app.tsx#L371-L385)<br>[lib/character-storage.ts:535-538](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-storage.ts#L535-L538)|編輯甲，另一處用 saveCharacters 刪光甲乙，再從原頁儲存甲|清單從 0 變 2|辨認有效空清單，阻止存檔|
|[BX02](../../../tests/logic-1228/12-character-board-recheck.test.ts#L188)|高|新增一人復活兩人<br>[components/phone-character-app.tsx:283-288](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-character-app.tsx#L283-L288)<br>[lib/character-storage.ts:535-538](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-storage.ts#L535-L538)|照片牆原有甲乙，清空後原頁放置丙|得到甲乙丙|只新增丙|
|[BX04](../../../tests/logic-1228/12-character-board-recheck.test.ts#L196)|中|角色已刪仍報切換成功<br>[components/phone-character-app.tsx:396-408](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-character-app.tsx#L396-L408)|角色頁保有 V1，另一處刪甲與歷史，仍有乙，舊頁按還原|提示已切換，角色仍不在|提示已刪，不報成功|
|[BX07](../../../tests/logic-1228/12-character-board-recheck.test.ts#L208)|中|兩處同時改卡，備份有舊名<br>[components/phone-character-app.tsx:371-386](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-character-app.tsx#L371-L386)|甲頁編輯人設，另一處先改名字，再選備份並儲存|卡是新名，修改前備份卻存甲|以儲存前最新那張卡備份|
|[BX08](../../../tests/logic-1228/12-character-npc-recheck.test.ts#L191)|低|動態裡的表情在配角提示截半<br>[lib/npc-generator.ts:127-129](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/npc-generator.ts#L127-L129)|主角貼文為 119 個風接 🌞，生成配角|送模型的字串有孤立代理字元|整個保留或整個移除|
|[BX09](../../../tests/logic-1228/12-character-npc-recheck.test.ts#L194)|低|留言裡的表情也截半<br>[lib/npc-generator.ts:134-144](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/npc-generator.ts#L134-L144)|同世界角色留言 59 個雲接 🌞，生成配角|提示字串有孤立代理字元|切在完整字元邊界|
|[BX11](../../../tests/logic-1228/12-character-board-recheck.test.ts#L212)|高|角色已刪切回 V2 留下舊資料<br>[components/phone-character-app.tsx:396-408](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-character-app.tsx#L396-L408)<br>[lib/character-version-storage.ts:123-144](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-version-storage.ts#L123-L144)|先建 V1、V2，保留 V2 選項，另一處刪甲與歷史，再點回 V2|已清空的歷史重新出現一份角色快照|確認角色與目標版本都還在才能寫入|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[BX03](../../../tests/logic-1228/12-character-board-recheck.test.ts#L191)|低|跨時區版本排序<br>[lib/character-version-storage.ts:80-89](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-version-storage.ts#L80-L89)|存 V1 2/29 23:50Z、V2 3/1 00:10+08，讀版本|V2 在前|實際較晚的 V1 在前，待核對匯入含時差的來源|
|[BX10](../../../tests/logic-1228/12-character-npc-recheck.test.ts#L197)|中|等待記憶時角色卡被覆蓋<br>[lib/npc-generator.ts:198-235](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/npc-generator.ts#L198-L235)|開始生成配角，等讀取時以相同 ID 換名字與人設|舊卡的私有記憶仍進請求|若覆蓋被視為換人，應核對卡片版本後重取。若視為同一人則需定義沿用規則|

## 原測試回歸

沿用[上次逐項報告](12-character-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 85 個通過，4 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[12-character-board-recheck](../../../tests/logic-1228/12-character-board-recheck.test.ts)|CH65、CH66、CH67、CH68、CH69、CH70、CH71、CH72、CH73、CH74、CH75、CH76、CH77、CH78、CH79、CH80|—|17|
|[12-character-manual](../../../tests/logic-1228/12-character-manual.test.ts)|CH01、CH02、CH03、CH04、CH05、CH06、CH07、CH08、CH09、CH10、CH12、CH14|CH11、CH13|14|
|[12-character-npc-recheck](../../../tests/logic-1228/12-character-npc-recheck.test.ts)|CH31、CH32、CH33、CH34、CH35、CH36、CH37、CH38、CH39、CH40、CH41、CH42、CH43、CH44|—|16|
|[12-character-profile](../../../tests/logic-1228/12-character-profile.test.ts)|CH15、CH16、CH17、CH18、CH19、CH20、CH21、CH22、CH23、CH24、CH25、CH26、CH27、CH28、CH29、CH30|—|17|
|[12-character-world](../../../tests/logic-1228/12-character-world.test.ts)|CH45、CH47、CH48、CH49、CH50、CH51、CH52、CH53、CH54、CH55、CH57、CH58、CH59、CH60、CH61、CH62、CH63、CH64|CH46、CH56|21|

## 已讀與未讀

原逐行清單沿用，以下補讀 17 個檔案的新版差異，另核對 1 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/character-phone-data.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-phone-data.ts)
- 變更 [components/character/character-home.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/character/character-home.tsx)，與 #412 比對
- 變更 [components/character/delete-memories-option.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/character/delete-memories-option.tsx)，與 #412 比對
- 變更 [components/character/handwriting-sheet.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/character/handwriting-sheet.tsx)，與 #412 比對
- 變更 [components/character/world-tabs.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/character/world-tabs.tsx)，與 #412 比對
- 變更 [components/phone-character-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-character-app.tsx)，與 #412 比對
- 變更 [lib/brief-persona.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/brief-persona.ts)，與 #412 比對
- 變更 [lib/char-language.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-language.ts)，與 #412 比對
- 變更 [lib/character-board-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-board-view.ts)，與 #412 比對
- 變更 [lib/character-delete.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-delete.ts)，與 #415 比對
- 變更 [lib/character-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-storage.ts)，與 #412 比對
- 變更 [lib/character-version-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-version-storage.ts)，與 #412 比對
- 變更 [lib/character-world-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-world-storage.ts)，與 #412 比對
- 變更 [lib/macro-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/macro-engine.ts)，與 #412 比對
- 變更 [lib/sillytavern-worldbook.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/sillytavern-worldbook.ts)，與 #412 比對
- 變更 [lib/worldbook-delete-backup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/worldbook-delete-backup.ts)，與 #412 比對
- 變更 [lib/worldbook-docx.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/worldbook-docx.ts)，與 #412 比對
- 變更 [lib/worldbook-keys.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/worldbook-keys.ts)，與 #412 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/12-character-board-recheck.test.ts tests/logic-1228/12-character-manual.test.ts tests/logic-1228/12-character-npc-recheck.test.ts tests/logic-1228/12-character-profile.test.ts tests/logic-1228/12-character-world.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
