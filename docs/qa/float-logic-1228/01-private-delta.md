# 私聊 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 4 例，另列懷疑 6 例，通過 4 例。原失敗案例中有 169 例本次通過。

Evan，優先看 V01、V02、V04。記憶進度已轉成 UTC，換版本時仍以字串比對。重試失敗的還原把同角色所有少掉的信都放回來，包含等待時主動刪掉的別封信。這些可直接在本機儲存層重現。建議只復原這次撤下的信，同時讓中斷恢復和正常失敗走同一套處理。

沿用[私聊檔案表](01-private-files.md)、[聊天更新](01-chat-manual.md)和[前次回歸](01-private-recheck.md)。本次逐段核對長按換版、生成與記憶的銜接、日期與同輪歸屬、群私聊共用提示與世界書掃描、角色卡、圖片、撤回、金錢、輸入和斷線處理。新測試呼叫原儲存和版本程式，V04–07 擷取原元件函式，用可控檔案和生成回呼。V03 預覽時間、上限五版、收回後未選中版本的引用、一般失敗還信、追問秒數及跨 App 寫作規則對照通過。[聊天更新](01-chat-manual.md) C01–08 這次都過了，包含「拜託不要取消明天的約會」。無實際模型或付費請求。

V05、V06、V10、V11 用插入事件或中斷恢復函式重現，仍需確認同頁實際操作時機及程序重啟。V08、V09 是非標準文字的辨識結果，待確認實際通話紀錄來源。P351 早先已改正測試欄位 use_regex，本輪沿用。

已在上方版本單獨重跑整組私聊。11 份舊測試因相依模組與事件引用變動，改用表中 -new 檔。保留原案例，補入現版依賴與狀態。P108 原先會產生 0.001 轉帳卡，現在解析即回空陣列，測試也接受這個拒絕結果。P306 額外核對普通句子有傳入，P335 核對記憶查詢只收到普通句，兩者都通過。P308 先確認有生成，等待回覆狀態切換為睡覺後仍拿到舊快取。請以此頁取代先前暫時排除測試的結論。

P118 先前用孤立的 pending，和目前「只顯示本次開啟仍在跑的任務」不符。已改為執行實際重生函式，用延遲回應核對元件重掛前後、失敗後和舊狀態，均通過。P275 先前直接寫入第 101 條，忽略了 [個人面板的上限提示](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/user-profile-panel.tsx#L1299-L1328)。這次呼叫畫面處理函式，新增會被擋，同角色更新仍可存。兩個舊結論都撤回。P70 仍依 #409 列懷疑。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[V01](../../../tests/logic-1228/01-private-versions.test.ts#L30)|高|已整理的版本仍可換<br>[lib/reply-versions.ts:51-58](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions.ts#L51-L58)<br>[lib/memory-storage.ts:599-604](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/memory-storage.ts#L599-L604)|舊回覆 3/1 00:01 +08，記憶進度 2/29 16:01Z，重新生成|沒有 memory 鎖|相同時刻已整理，鎖定|
|[V02](../../../tests/logic-1228/01-private-versions.test.ts#L37)|中|尚未整理就被鎖<br>[lib/reply-versions.ts:51-58](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions.ts#L51-L58)|舊回覆 2/29 22:00 -05，進度 3/1 01:00Z，重生|回覆其實較晚，仍顯示 memory 鎖|按實際時刻放行|
|[V04](../../../tests/logic-1228/01-private-versions.test.ts#L50)|高|重生失敗還原別封信<br>[components/chat/chat-room.tsx:5150-5172](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-room.tsx#L5150-L5172)|角色另有一封使用者寄的信。等重試時從信箱刪除，讓生成沒有回覆|原訊息回來，刪掉的信也回來|只還原本輪撤掉的信|
|[V07](../../../tests/logic-1228/01-private-versions.test.ts#L75)|中|改對方頭像取消自己的<br>[components/chat/chat-settings-panel.tsx:647-683](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-settings-panel.tsx#L647-L683)|先選自己的慢圖，再選角色快圖|角色更新，自己的回呼直接離開|兩個欄位各自套用最後一次選擇|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[V05](../../../tests/logic-1228/01-private-versions.test.ts#L56)|高|目標消失時撤了信<br>[components/chat/chat-room.tsx:5141-5157](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-room.tsx#L5141-L5157)|等待播放完畢時移除重試目標，另有待送信|沒啟動重試，信已消失|先確認能開始再撤|
|[V06](../../../tests/logic-1228/01-private-versions.test.ts#L61)|高|中途重開少了信<br>[components/chat/chat-room.tsx:5150-5172](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-room.tsx#L5150-L5172)<br>[lib/reply-versions.ts:215-225](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions.ts#L215-L225)|重生一直未回，執行下次啟動的恢復程式|原訊息已還，待送信未還|中斷也恢復當次信|
|[V08](../../../tests/logic-1228/01-private-versions.test.ts#L85)|低|連續兩段誤認撥號<br>[lib/call-marker.ts:5-6](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/call-marker.ts#L5-L6)|傳入 [轉述][我發起了語音通話]|true|整則只能有一組方括號|
|[V09](../../../tests/logic-1228/01-private-versions.test.ts#L86)|低|取消活動誤認為掛斷<br>[lib/call-marker.ts:8-9](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/call-marker.ts#L8-L9)|傳入 [活動取消了][稍後通話]|true|false|
|[V10](../../../tests/logic-1228/01-private-versions.test.ts#L87)|高|重生失敗沖掉前半更正<br>[lib/reply-versions.ts:157-163](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions.ts#L157-L163)|同批甲乙，從乙重來，改甲為更正甲，失敗|更正甲又變回甲|保留更正，只還原被撤下的部分|
|[V11](../../../tests/logic-1228/01-private-versions.test.ts#L97)|高|換舊版帶回已刪前半<br>[lib/reply-versions-store.ts:69-74](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions-store.ts#L69-L74)<br>[lib/reply-versions.ts:193-206](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions.ts#L193-L206)|同批甲乙，從乙重來，刪甲，新乙完成後切回舊版|甲重新出現|同步清除已刪內容或停用切換|

## 原測試回歸

沿用[上次逐項報告](01-private-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 430 個通過，35 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[01-private-actions-new](../../../tests/logic-1228/01-private-actions-new.test.ts)|P271、P272、P275、P276|P261、P262、P273、P274|15|
|[01-private-alive](../../../tests/logic-1228/01-private-alive.test.ts)|P122、P123、P124、P125、P126、P127、P128、P129、P130、P131、P132、P133、P134、P135、P136、P137、P140|P141、P142|22|
|[01-private-audio-new](../../../tests/logic-1228/01-private-audio-new.test.ts)|P188、P189、P190、P191、P200、P201、P202、P203|—|18|
|[01-private-background](../../../tests/logic-1228/01-private-background.test.ts)|P67、P68、P69、P73、P74、P75、P76、P77、P78、P80|P70|16|
|[01-private-bubble-new](../../../tests/logic-1228/01-private-bubble-new.test.ts)|P107、P108、P111、P112、P113、P114、P115、P116、P117、P118、P119、P120、P121|—|22|
|[01-private-calls](../../../tests/logic-1228/01-private-calls.test.ts)|—|—|18|
|[01-private-cards](../../../tests/logic-1228/01-private-cards.test.ts)|—|—|19|
|[01-private-context](../../../tests/logic-1228/01-private-context.test.ts)|P32、P37|P36|12|
|[01-private-daily-new](../../../tests/logic-1228/01-private-daily-new.test.ts)|P244、P245、P246、P248、P259、P260|P247|19|
|[01-private-engine](../../../tests/logic-1228/01-private-engine.test.ts)|P53、P54、P57、P60、P61、P62、P64|P52、P63、P65|15|
|[01-private-entry](../../../tests/logic-1228/01-private-entry.test.ts)|P49|—|16|
|[01-private-friends](../../../tests/logic-1228/01-private-friends.test.ts)|—|—|18|
|[01-private-invites-new](../../../tests/logic-1228/01-private-invites-new.test.ts)|P297、P298、P299、P301、P302、P303、P304、P305、P307、P309、P310、P311、P312、P313、P314、P315、P317、P318|P300、P308、P316|29|
|[01-private-more-new](../../../tests/logic-1228/01-private-more-new.test.ts)|P348、P349、P350、P352、P353、P354、P357、P361、P362、P363、P364、P368、P369、P370、P371、P372、P373、P374、P375|P351、P359、P360|30|
|[01-private-offset](../../../tests/logic-1228/01-private-offset.test.ts)|—|PX01、PX02|2|
|[01-private-panel-new](../../../tests/logic-1228/01-private-panel-new.test.ts)|P176、P177、P178、P179、P180、P181、P182、P183、P184、P185、P186|P187|13|
|[01-private-plugins](../../../tests/logic-1228/01-private-plugins.test.ts)|P219、P220、P223、P224、P225、P226、P227、P228、P229|—|15|
|[01-private-profile-new](../../../tests/logic-1228/01-private-profile-new.test.ts)|P277、P278、P279、P285、P286、P287、P288、P289、P290、P292、P293|—|20|
|[01-private-prompt](../../../tests/logic-1228/01-private-prompt.test.ts)|P50、P51|P44、P45|10|
|[01-private-retry](../../../tests/logic-1228/01-private-retry.test.ts)|—|—|8|
|[01-private-room-new](../../../tests/logic-1228/01-private-room-new.test.ts)|P84、P85、P86、P87、P92、P93、P94、P96、P97、P99、P101|P81、P82、P95、P100、P102|20|
|[01-private-shared-new](../../../tests/logic-1228/01-private-shared-new.test.ts)|—|—|17|
|[01-private-signal-new](../../../tests/logic-1228/01-private-signal-new.test.ts)|P333、P336、P337、P338、P342|P339、P340、P341、P347|14|
|[01-private-stickers](../../../tests/logic-1228/01-private-stickers.test.ts)|P230、P236、P237、P238、P239、P242、P243|P240、P241|15|
|[01-private-storage](../../../tests/logic-1228/01-private-storage.test.ts)|—|P11|15|
|[01-chat-update](../../../tests/logic-1228/01-chat-update.test.ts)|C01、C02、C03、C04、C05、C06、C07、C09|—|12|

## 已讀與未讀

原逐行清單沿用，以下補讀 64 個檔案的新版差異，另核對 6 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/call-marker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/call-marker.ts)
- 全文 [lib/follow-up-marks.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/follow-up-marks.ts)
- 全文 [lib/no-copy-rule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/no-copy-rule.ts)
- 全文 [lib/reply-versions-store.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions-store.ts)
- 全文 [lib/reply-versions.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-versions.ts)
- 全文 [lib/tool-flow-message.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/tool-flow-message.ts)
- 變更 [components/chat/char-goals-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/char-goals-section.tsx)，與 #409 比對
- 變更 [components/chat/character-computer-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/character-computer-page.tsx)，與 #409 比對
- 變更 [components/chat/chat-plugin-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-plugin-manager.tsx)，與 #409 比對
- 變更 [components/chat/chat-plugin-page-boundary.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-plugin-page-boundary.tsx)，與 #409 比對
- 變更 [components/chat/chat-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-room.tsx)，與 #409 比對
- 變更 [components/chat/chat-screen-effect.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-screen-effect.tsx)，與 #409 比對
- 變更 [components/chat/chat-settings-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-settings-panel.tsx)，與 #409 比對
- 變更 [components/chat/chat-sound-editor.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/chat-sound-editor.tsx)，與 #409 比對
- 變更 [components/chat/contact-card-generate-flow.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/contact-card-generate-flow.tsx)，與 #409 比對
- 變更 [components/chat/custom-status-frame.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/custom-status-frame.tsx)，與 #409 比對
- 變更 [components/chat/emoji-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/emoji-panel.tsx)，與 #409 比對
- 變更 [components/chat/float-invite-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/float-invite-section.tsx)，與 #409 比對
- 變更 [components/chat/global-chat-info-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/global-chat-info-settings.tsx)，與 #409 比對
- 變更 [components/chat/message-bubble.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/message-bubble.tsx)，與 #409 比對
- 變更 [components/chat/message-menu.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/message-menu.tsx)，與 #409 比對
- 變更 [components/chat/now-moment-chip.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/now-moment-chip.tsx)，與 #409 比對
- 變更 [components/chat/onboarding-checklist.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/onboarding-checklist.tsx)，與 #409 比對
- 變更 [components/chat/peek-phone-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/peek-phone-section.tsx)，與 #413 比對
- 變更 [components/chat/rich-input-modals.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/rich-input-modals.tsx)，與 #409 比對
- 變更 [components/chat/screen-effect-settings-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/screen-effect-settings-modal.tsx)，與 #409 比對
- 變更 [components/chat/sticker-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/sticker-manager.tsx)，與 #409 比對
- 變更 [components/chat/user-profile-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/user-profile-panel.tsx)，與 #409 比對
- 變更 [components/chat/watch-together-view.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/watch-together-view.tsx)，與 #409 比對
- 變更 [lib/action-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/action-parser.ts)，與 #409 比對
- 變更 [lib/char-goals.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-goals.ts)，與 #409 比對
- 變更 [lib/char-presence.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-presence.ts)，與 #409 比對
- 變更 [lib/char-routine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-routine.ts)，與 #409 比對
- 變更 [lib/character-chat-cleanup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/character-chat-cleanup.ts)，與 #413 比對
- 變更 [lib/chat-alive.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-alive.ts)，與 #409 比對
- 變更 [lib/chat-delete-confirm.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-delete-confirm.ts)，與 #409 比對
- 變更 [lib/chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-engine.ts)，與 #409 比對
- 變更 [lib/chat-offline-bridge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-offline-bridge.ts)，與 #409 比對
- 變更 [lib/chat-offline-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-offline-storage.ts)，與 #409 比對
- 變更 [lib/chat-plugin-runtime.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-plugin-runtime.ts)，與 #409 比對
- 變更 [lib/chat-plugin-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-plugin-storage.ts)，與 #409 比對
- 變更 [lib/chat-screen-effects.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-screen-effects.ts)，與 #409 比對
- 變更 [lib/chat-search-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-search-text.ts)，與 #409 比對
- 變更 [lib/chat-sound.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-sound.ts)，與 #409 比對
- 變更 [lib/chat-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-storage.ts)，與 #409 比對
- 變更 [lib/companion-line.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/companion-line.ts)，與 #413 比對
- 變更 [lib/custom-sticker-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/custom-sticker-storage.ts)，與 #409 比對
- 變更 [lib/float-invites.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/float-invites.ts)，與 #409 比對
- 變更 [lib/follow-up-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/follow-up-service.ts)，與 #409 比對
- 變更 [lib/idle-reconnect-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/idle-reconnect-storage.ts)，與 #409 比對
- 變更 [lib/late-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/late-messages.ts)，與 #409 比對
- 變更 [lib/llm-prompt-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/llm-prompt-assembler.ts)，與 #409 比對
- 變更 [lib/llm-provider-adapter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/llm-provider-adapter.ts)，與 #409 比對
- 變更 [lib/now-moment.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/now-moment.ts)，與 #409 比對
- 變更 [lib/npc-generator.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/npc-generator.ts)，與 #412 比對
- 變更 [lib/persona-anchor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/persona-anchor.ts)，與 #409 比對
- 變更 [lib/reply-hold.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reply-hold.ts)，與 #409 比對
- 變更 [lib/rested-topics.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/rested-topics.ts)，與 #409 比對
- 變更 [lib/rich-message-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/rich-message-parser.ts)，與 #409 比對
- 變更 [lib/short-term-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/short-term-assembler.ts)，與 #409 比對
- 變更 [lib/state-value-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/state-value-parser.ts)，與 #409 比對
- 變更 [lib/stream-preview.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/stream-preview.ts)，與 #409 比對
- 變更 [lib/tone-rule-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/tone-rule-text.ts)，與 #415 比對
- 變更 [lib/voice-emotion.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/voice-emotion.ts)，與 #409 比對
- 變更 [lib/watch-captions.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/watch-captions.ts)，與 #409 比對
- 變更 [lib/watch-together.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/watch-together.ts)，與 #409 比對
- 變更 [lib/pace-mark.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/pace-mark.ts)，與 #409 比對
- 變更 [lib/char-life.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-life.ts)，與 #409 比對
- 變更 [lib/feeling-aftermath.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/feeling-aftermath.ts)，與 #409 比對
- 變更 [lib/feeling-mark.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/feeling-mark.ts)，與 #409 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/01-private-actions-new.test.ts tests/logic-1228/01-private-alive.test.ts tests/logic-1228/01-private-audio-new.test.ts tests/logic-1228/01-private-background.test.ts tests/logic-1228/01-private-bubble-new.test.ts tests/logic-1228/01-private-calls.test.ts tests/logic-1228/01-private-cards.test.ts tests/logic-1228/01-private-context.test.ts tests/logic-1228/01-private-daily-new.test.ts tests/logic-1228/01-private-engine.test.ts tests/logic-1228/01-private-entry.test.ts tests/logic-1228/01-private-friends.test.ts tests/logic-1228/01-private-invites-new.test.ts tests/logic-1228/01-private-more-new.test.ts tests/logic-1228/01-private-offset.test.ts tests/logic-1228/01-private-panel-new.test.ts tests/logic-1228/01-private-plugins.test.ts tests/logic-1228/01-private-profile-new.test.ts tests/logic-1228/01-private-prompt.test.ts tests/logic-1228/01-private-retry.test.ts tests/logic-1228/01-private-room-new.test.ts tests/logic-1228/01-private-shared-new.test.ts tests/logic-1228/01-private-signal-new.test.ts tests/logic-1228/01-private-stickers.test.ts tests/logic-1228/01-private-storage.test.ts tests/logic-1228/01-private-versions.test.ts tests/logic-1228/01-chat-update.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
