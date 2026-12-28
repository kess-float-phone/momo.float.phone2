# 私聊 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 4 例，另列懷疑 6 例，通過 4 例。原失敗案例中有 63 例本次通過。

Evan，優先看 V01、V02、V04。記憶進度已轉成 UTC，換版本時仍以字串比對。重試失敗的還原把同角色所有少掉的信都放回來，包含等待時主動刪掉的別封信。這些可直接在本機儲存層重現。建議只復原這次撤下的信，同時讓中斷恢復和正常失敗走同一套處理。

沿用[私聊檔案表](01-private-files.md)、[聊天更新](01-chat-manual.md)和[前次回歸](01-private-recheck.md)。本次逐段核對長按換版、生成與記憶的銜接、日期與同輪歸屬、群私聊共用提示與世界書掃描、角色卡、圖片、撤回、金錢、輸入和斷線處理。新測試呼叫原儲存和版本程式，V04–07 擷取原元件函式，用可控檔案和生成回呼。V03 預覽時間、上限五版、收回後未選中版本的引用、一般失敗還信、追問秒數及跨 App 寫作規則對照通過。[聊天更新](01-chat-manual.md) C01–08 這次都過了，包含「拜託不要取消明天的約會」。無實際模型或付費請求。

V05、V06、V10、V11 用插入事件或中斷恢復函式重現，仍需確認同頁實際操作時機及程序重啟。V08、V09 是非標準文字的辨識結果，待確認實際通話紀錄來源。P351 早先已改正測試欄位 use_regex，本輪沿用。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[V01](../../../tests/logic-1228/01-private-versions.test.ts#L30)|高|已整理的版本仍可換<br>[lib/reply-versions.ts:51-58](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions.ts#L51-L58)<br>[lib/memory-storage.ts:599-604](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/memory-storage.ts#L599-L604)|舊回覆 3/1 00:01 +08，記憶進度 2/29 16:01Z，重新生成|沒有 memory 鎖|相同時刻已整理，鎖定|
|[V02](../../../tests/logic-1228/01-private-versions.test.ts#L37)|中|尚未整理就被鎖<br>[lib/reply-versions.ts:51-58](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions.ts#L51-L58)|舊回覆 2/29 22:00 -05，進度 3/1 01:00Z，重生|回覆其實較晚，仍顯示 memory 鎖|按實際時刻放行|
|[V04](../../../tests/logic-1228/01-private-versions.test.ts#L50)|高|重生失敗還原別封信<br>[components/chat/chat-room.tsx:5150-5172](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-room.tsx#L5150-L5172)|角色另有一封使用者寄的信。等重試時從信箱刪除，讓生成沒有回覆|原訊息回來，刪掉的信也回來|只還原本輪撤掉的信|
|[V07](../../../tests/logic-1228/01-private-versions.test.ts#L75)|中|改對方頭像取消自己的<br>[components/chat/chat-settings-panel.tsx:647-683](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-settings-panel.tsx#L647-L683)|先選自己的慢圖，再選角色快圖|角色更新，自己的回呼直接離開|兩個欄位各自套用最後一次選擇|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[V05](../../../tests/logic-1228/01-private-versions.test.ts#L56)|高|目標消失時撤了信<br>[components/chat/chat-room.tsx:5141-5157](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-room.tsx#L5141-L5157)|等待播放完畢時移除重試目標，另有待送信|沒啟動重試，信已消失|先確認能開始再撤|
|[V06](../../../tests/logic-1228/01-private-versions.test.ts#L61)|高|中途重開少了信<br>[components/chat/chat-room.tsx:5150-5172](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-room.tsx#L5150-L5172)<br>[lib/reply-versions.ts:215-225](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions.ts#L215-L225)|重生一直未回，執行下次啟動的恢復程式|原訊息已還，待送信未還|中斷也恢復當次信|
|[V08](../../../tests/logic-1228/01-private-versions.test.ts#L85)|低|連續兩段誤認撥號<br>[lib/call-marker.ts:5-6](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/call-marker.ts#L5-L6)|傳入 [轉述][我發起了語音通話]|true|整則只能有一組方括號|
|[V09](../../../tests/logic-1228/01-private-versions.test.ts#L86)|低|取消活動誤認為掛斷<br>[lib/call-marker.ts:8-9](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/call-marker.ts#L8-L9)|傳入 [活動取消了][稍後通話]|true|false|
|[V10](../../../tests/logic-1228/01-private-versions.test.ts#L87)|高|重生失敗沖掉前半更正<br>[lib/reply-versions.ts:157-163](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions.ts#L157-L163)|同批甲乙，從乙重來，改甲為更正甲，失敗|更正甲又變回甲|保留更正，只還原被撤下的部分|
|[V11](../../../tests/logic-1228/01-private-versions.test.ts#L97)|高|換舊版帶回已刪前半<br>[lib/reply-versions-store.ts:69-74](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions-store.ts#L69-L74)<br>[lib/reply-versions.ts:193-206](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions.ts#L193-L206)|同批甲乙，從乙重來，刪甲，新乙完成後切回舊版|甲重新出現|同步清除已刪內容或停用切換|

## 原測試回歸

沿用[上次逐項報告](01-private-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 213 個通過，14 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　01-private-actions、01-private-audio、01-private-bubble、01-private-daily、01-private-invites、01-private-more、01-private-panel、01-private-profile、01-private-room、01-private-shared、01-private-signal。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[01-private-actions](../../../tests/logic-1228/01-private-actions.test.ts)|暫不判讀|—|—|
|[01-private-alive](../../../tests/logic-1228/01-private-alive.test.ts)|P122、P123、P124、P125、P126、P127、P128、P129、P130、P131、P132、P133、P134、P135、P136、P137、P140|P141、P142|22|
|[01-private-audio](../../../tests/logic-1228/01-private-audio.test.ts)|暫不判讀|—|—|
|[01-private-background](../../../tests/logic-1228/01-private-background.test.ts)|P67、P68、P69、P73、P74、P75、P76、P77、P78、P80|P70|16|
|[01-private-bubble](../../../tests/logic-1228/01-private-bubble.test.ts)|暫不判讀|—|—|
|[01-private-calls](../../../tests/logic-1228/01-private-calls.test.ts)|—|—|18|
|[01-private-cards](../../../tests/logic-1228/01-private-cards.test.ts)|—|—|19|
|[01-private-context](../../../tests/logic-1228/01-private-context.test.ts)|P32、P37|P36|12|
|[01-private-daily](../../../tests/logic-1228/01-private-daily.test.ts)|暫不判讀|—|—|
|[01-private-engine](../../../tests/logic-1228/01-private-engine.test.ts)|P53、P54、P57、P60、P61、P62、P64|P52、P63、P65|15|
|[01-private-entry](../../../tests/logic-1228/01-private-entry.test.ts)|P49|—|16|
|[01-private-friends](../../../tests/logic-1228/01-private-friends.test.ts)|—|—|18|
|[01-private-invites](../../../tests/logic-1228/01-private-invites.test.ts)|暫不判讀|—|—|
|[01-private-more](../../../tests/logic-1228/01-private-more.test.ts)|暫不判讀|—|—|
|[01-private-offset](../../../tests/logic-1228/01-private-offset.test.ts)|—|PX01、PX02|2|
|[01-private-panel](../../../tests/logic-1228/01-private-panel.test.ts)|暫不判讀|—|—|
|[01-private-plugins](../../../tests/logic-1228/01-private-plugins.test.ts)|P219、P220、P223、P224、P225、P226、P227、P228、P229|—|15|
|[01-private-profile](../../../tests/logic-1228/01-private-profile.test.ts)|暫不判讀|—|—|
|[01-private-prompt](../../../tests/logic-1228/01-private-prompt.test.ts)|P50、P51|P44、P45|10|
|[01-private-retry](../../../tests/logic-1228/01-private-retry.test.ts)|—|—|8|
|[01-private-room](../../../tests/logic-1228/01-private-room.test.ts)|暫不判讀|—|—|
|[01-private-shared](../../../tests/logic-1228/01-private-shared.test.ts)|暫不判讀|—|—|
|[01-private-signal](../../../tests/logic-1228/01-private-signal.test.ts)|暫不判讀|—|—|
|[01-private-stickers](../../../tests/logic-1228/01-private-stickers.test.ts)|P230、P236、P237、P238、P239、P242、P243|P240、P241|15|
|[01-private-storage](../../../tests/logic-1228/01-private-storage.test.ts)|—|P11|15|
|[01-chat-update](../../../tests/logic-1228/01-chat-update.test.ts)|C01、C02、C03、C04、C05、C06、C07、C09|—|12|

## 已讀與未讀

原逐行清單沿用，以下補讀 64 個檔案的新版差異，另核對 6 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/call-marker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/call-marker.ts)
- 全文 [lib/follow-up-marks.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/follow-up-marks.ts)
- 全文 [lib/no-copy-rule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/no-copy-rule.ts)
- 全文 [lib/reply-versions-store.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions-store.ts)
- 全文 [lib/reply-versions.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-versions.ts)
- 全文 [lib/tool-flow-message.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/tool-flow-message.ts)
- 變更 [components/chat/char-goals-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/char-goals-section.tsx)，與 #409 比對
- 變更 [components/chat/character-computer-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/character-computer-page.tsx)，與 #409 比對
- 變更 [components/chat/chat-plugin-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-plugin-manager.tsx)，與 #409 比對
- 變更 [components/chat/chat-plugin-page-boundary.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-plugin-page-boundary.tsx)，與 #409 比對
- 變更 [components/chat/chat-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-room.tsx)，與 #409 比對
- 變更 [components/chat/chat-screen-effect.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-screen-effect.tsx)，與 #409 比對
- 變更 [components/chat/chat-settings-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-settings-panel.tsx)，與 #409 比對
- 變更 [components/chat/chat-sound-editor.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/chat-sound-editor.tsx)，與 #409 比對
- 變更 [components/chat/contact-card-generate-flow.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/contact-card-generate-flow.tsx)，與 #409 比對
- 變更 [components/chat/custom-status-frame.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/custom-status-frame.tsx)，與 #409 比對
- 變更 [components/chat/emoji-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/emoji-panel.tsx)，與 #409 比對
- 變更 [components/chat/float-invite-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/float-invite-section.tsx)，與 #409 比對
- 變更 [components/chat/global-chat-info-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/global-chat-info-settings.tsx)，與 #409 比對
- 變更 [components/chat/message-bubble.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/message-bubble.tsx)，與 #409 比對
- 變更 [components/chat/message-menu.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/message-menu.tsx)，與 #409 比對
- 變更 [components/chat/now-moment-chip.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/now-moment-chip.tsx)，與 #409 比對
- 變更 [components/chat/onboarding-checklist.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/onboarding-checklist.tsx)，與 #409 比對
- 變更 [components/chat/peek-phone-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/peek-phone-section.tsx)，與 #413 比對
- 變更 [components/chat/rich-input-modals.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/rich-input-modals.tsx)，與 #409 比對
- 變更 [components/chat/screen-effect-settings-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/screen-effect-settings-modal.tsx)，與 #409 比對
- 變更 [components/chat/sticker-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/sticker-manager.tsx)，與 #409 比對
- 變更 [components/chat/user-profile-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/user-profile-panel.tsx)，與 #409 比對
- 變更 [components/chat/watch-together-view.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/chat/watch-together-view.tsx)，與 #409 比對
- 變更 [lib/action-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/action-parser.ts)，與 #409 比對
- 變更 [lib/char-goals.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-goals.ts)，與 #409 比對
- 變更 [lib/char-presence.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-presence.ts)，與 #409 比對
- 變更 [lib/char-routine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-routine.ts)，與 #409 比對
- 變更 [lib/character-chat-cleanup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/character-chat-cleanup.ts)，與 #413 比對
- 變更 [lib/chat-alive.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-alive.ts)，與 #409 比對
- 變更 [lib/chat-delete-confirm.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-delete-confirm.ts)，與 #409 比對
- 變更 [lib/chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-engine.ts)，與 #409 比對
- 變更 [lib/chat-offline-bridge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-offline-bridge.ts)，與 #409 比對
- 變更 [lib/chat-offline-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-offline-storage.ts)，與 #409 比對
- 變更 [lib/chat-plugin-runtime.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-plugin-runtime.ts)，與 #409 比對
- 變更 [lib/chat-plugin-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-plugin-storage.ts)，與 #409 比對
- 變更 [lib/chat-screen-effects.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-screen-effects.ts)，與 #409 比對
- 變更 [lib/chat-search-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-search-text.ts)，與 #409 比對
- 變更 [lib/chat-sound.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-sound.ts)，與 #409 比對
- 變更 [lib/chat-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/chat-storage.ts)，與 #409 比對
- 變更 [lib/companion-line.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/companion-line.ts)，與 #413 比對
- 變更 [lib/custom-sticker-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/custom-sticker-storage.ts)，與 #409 比對
- 變更 [lib/float-invites.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/float-invites.ts)，與 #409 比對
- 變更 [lib/follow-up-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/follow-up-service.ts)，與 #409 比對
- 變更 [lib/idle-reconnect-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/idle-reconnect-storage.ts)，與 #409 比對
- 變更 [lib/late-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/late-messages.ts)，與 #409 比對
- 變更 [lib/llm-prompt-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/llm-prompt-assembler.ts)，與 #409 比對
- 變更 [lib/llm-provider-adapter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/llm-provider-adapter.ts)，與 #409 比對
- 變更 [lib/now-moment.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/now-moment.ts)，與 #409 比對
- 變更 [lib/npc-generator.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/npc-generator.ts)，與 #412 比對
- 變更 [lib/persona-anchor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/persona-anchor.ts)，與 #409 比對
- 變更 [lib/reply-hold.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/reply-hold.ts)，與 #409 比對
- 變更 [lib/rested-topics.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/rested-topics.ts)，與 #409 比對
- 變更 [lib/rich-message-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/rich-message-parser.ts)，與 #409 比對
- 變更 [lib/short-term-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/short-term-assembler.ts)，與 #409 比對
- 變更 [lib/state-value-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/state-value-parser.ts)，與 #409 比對
- 變更 [lib/stream-preview.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/stream-preview.ts)，與 #409 比對
- 變更 [lib/tone-rule-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/tone-rule-text.ts)，與 #415 比對
- 變更 [lib/voice-emotion.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/voice-emotion.ts)，與 #409 比對
- 變更 [lib/watch-captions.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/watch-captions.ts)，與 #409 比對
- 變更 [lib/watch-together.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/watch-together.ts)，與 #409 比對
- 變更 [lib/pace-mark.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/pace-mark.ts)，與 #409 比對
- 變更 [lib/char-life.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/char-life.ts)，與 #409 比對
- 變更 [lib/feeling-aftermath.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/feeling-aftermath.ts)，與 #409 比對
- 變更 [lib/feeling-mark.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/feeling-mark.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/01-private-*.test.ts tests/logic-1228/01-chat-update.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
