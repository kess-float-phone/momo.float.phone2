# 私聊回歸核對

[main · 6179e496](https://github.com/kess-float-phone/momo.float.phone2/tree/6179e4964b4790b0f62f576cae3c77c344484813)　原 375 個失敗斷言有 173 個轉為通過，202 個仍失敗。原有 86 個通過案例繼續通過。本表是測試結果。不同案例可能來自同一個原因。原報告的操作、嚴重程度、檔案位置和「懷疑」分類仍以受測版本為準。

本次合併私聊 P 和 [聊天更新 C](01-chat-manual.md) 的原測試，另加 2 個失敗和 2 個通過，總計 204 個失敗、261 個通過。P103–106 代付、P109–110 引用、P192–199 錄音這次都通過。C01、C02 刪除與收回後仍帶進情緒，C07 把「拜託不要取消明天的約會」當成取消，都仍失敗。

## 新重現

|測試|嚴重程度|檔案與行|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[PX01](../../../tests/logic-1228/01-private-offset.test.ts#L9)|低|[lib/chat-text-import.ts 31–45](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-text-import.ts#L31-L45)|匯入 `2024-02-29T23:59:59.999-01:00 阿晴：晚安`，看解析值|得到 1709254799000，毫秒被吃掉|保留 1709254799999|
|[PX02](../../../tests/logic-1228/01-private-offset.test.ts#L13)|中|[lib/chat-text-import.ts 38–45](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-text-import.ts#L38-L45)|匯入 `2025-01-01T00:00:00+00:90 阿晴：晚安`|把無效偏移分鐘換成前一年 12 月 31 日 22:30 UTC|和非法日期一樣回傳無有效時間|

## 懷疑及測試更正

- **P70 降為懷疑**。舊案例直接清空清單仍失敗，但 [deleteChatSession 對照](../../../tests/logic-1228/01-private-offset.test.ts#L20) 通過。這條路會記下已刪編號，背景回覆沒有留下訊息。Node 只替代 Dexie 索引刪除。沒有證據證明正常刪除入口會重現。
- 7 份測試補上新版依賴和畫面狀態後重跑。錄音補短錄提示，氣泡、目標、錢包和心情接實際數字處理，聊天室提供當時訊息，心情和貼圖接新版過濾與裁字。首跑載入錯誤不計。P351 沿用上次已修正的 use_regex，仍出現落差。
- [私聊逐檔](01-private-files.md)與 [#408 補讀](01-chat-manual.md)之外，這次新增並讀完 call-marker.ts 和 tool-flow-message.ts。其他 App 的變更只看過差異時不計為讀完。

## 原測試逐檔結果

[查看原報告](01-private-manual.md)。只列前次失敗的編號，通過總數也含對照。失敗全部是預期值與實際值的差異。

|測試檔|本次轉為通過|仍失敗（含原報告懷疑）|本次通過總數|
|---|---|---|---:|
|[01-private-actions](../../../tests/logic-1228/01-private-actions.test.ts)|P263、P264、P265、P266、P267、P268、P269、P270|P261、P262、P271、P272、P273、P274、P275、P276|11|
|[01-private-alive](../../../tests/logic-1228/01-private-alive.test.ts)|P138、P139|P122、P123、P124、P125、P126、P127、P128、P129、P130、P131、P132、P133、P134、P135、P136、P137、P140、P141、P142|5|
|[01-private-audio](../../../tests/logic-1228/01-private-audio.test.ts)|P192、P193、P194、P195、P196、P197、P198、P199|P188、P189、P190、P191、P200、P201、P202、P203|10|
|[01-private-background](../../../tests/logic-1228/01-private-background.test.ts)|P71、P72、P79|P67、P68、P69、P70、P73、P74、P75、P76、P77、P78、P80|6|
|[01-private-bubble](../../../tests/logic-1228/01-private-bubble.test.ts)|P103、P104、P105、P106、P109、P110|P107、P108、P111、P112、P113、P114、P115、P116、P117、P118、P119、P120、P121|9|
|[01-private-calls](../../../tests/logic-1228/01-private-calls.test.ts)|P204、P205、P206、P207、P208、P209、P210、P211、P212、P213、P214、P215、P216、P217、P218|—|18|
|[01-private-cards](../../../tests/logic-1228/01-private-cards.test.ts)|P143、P144、P145、P146、P147、P148、P149、P150、P151、P152、P153、P155、P156、P157、P158、P159|—|19|
|[01-private-context](../../../tests/logic-1228/01-private-context.test.ts)|P27、P28、P29、P30、P31、P33、P34、P35|P32、P36、P37|10|
|[01-private-daily](../../../tests/logic-1228/01-private-daily.test.ts)|P249、P250、P251、P252、P253、P254、P255、P256、P257、P258|P244、P245、P246、P247、P248、P259、P260|13|
|[01-private-engine](../../../tests/logic-1228/01-private-engine.test.ts)|P55、P56、P58、P59、P66|P52、P53、P54、P57、P60、P61、P62、P63、P64、P65|8|
|[01-private-entry](../../../tests/logic-1228/01-private-entry.test.ts)|P13、P14、P15、P16、P17、P18、P19、P20、P46、P47、P48|P49|15|
|[01-private-friends](../../../tests/logic-1228/01-private-friends.test.ts)|P160、P161、P162、P163、P164、P165、P166、P167、P168、P169、P170、P171、P172|—|18|
|[01-private-invites](../../../tests/logic-1228/01-private-invites.test.ts)|P294、P295、P296、P306|P297、P298、P299、P300、P301、P302、P303、P304、P305、P307、P308、P309、P310、P311、P312、P313、P314、P315、P316、P317、P318|11|
|[01-private-more](../../../tests/logic-1228/01-private-more.test.ts)|P355、P356、P358、P365、P366、P367|P348、P349、P350、P351、P352、P353、P354、P357、P359、P360、P361、P362、P363、P364、P368、P369、P370、P371、P372、P373、P374、P375|11|
|[01-private-panel](../../../tests/logic-1228/01-private-panel.test.ts)|—|P176、P177、P178、P179、P180、P181、P182、P183、P184、P185、P186、P187|2|
|[01-private-plugins](../../../tests/logic-1228/01-private-plugins.test.ts)|P221、P222|P219、P220、P223、P224、P225、P226、P227、P228、P229|6|
|[01-private-profile](../../../tests/logic-1228/01-private-profile.test.ts)|P280、P281、P282、P283、P284、P291|P277、P278、P279、P285、P286、P287、P288、P289、P290、P292、P293|9|
|[01-private-prompt](../../../tests/logic-1228/01-private-prompt.test.ts)|P38、P39、P41、P42、P43|P44、P45、P50、P51|8|
|[01-private-retry](../../../tests/logic-1228/01-private-retry.test.ts)|P21、P22、P23、P24、P25、P26|—|8|
|[01-private-room](../../../tests/logic-1228/01-private-room.test.ts)|P83、P88、P89、P90、P91、P98|P81、P82、P84、P85、P86、P87、P92、P93、P94、P95、P96、P97、P99、P100、P101、P102|9|
|[01-private-shared](../../../tests/logic-1228/01-private-shared.test.ts)|P319、P320、P324、P325、P326、P327、P328、P329、P330、P331、P332|—|17|
|[01-private-signal](../../../tests/logic-1228/01-private-signal.test.ts)|P334、P335、P343、P344、P345、P346|P333、P336、P337、P338、P339、P340、P341、P342、P347|9|
|[01-private-stickers](../../../tests/logic-1228/01-private-stickers.test.ts)|P231、P232、P233、P234、P235|P230、P236、P237、P238、P239、P240、P241、P242、P243|8|
|[01-private-storage](../../../tests/logic-1228/01-private-storage.test.ts)|P01、P02、P03、P04、P05、P06、P07、P08、P09、P10、P12|P11|15|
|[01-chat-update](../../../tests/logic-1228/01-chat-update.test.ts)|—|C01、C02、C03、C04、C05、C06、C07、C09|4|

## 閱讀範圍

前次全檔閱讀清單沿用。此次補讀下列檔案的變動與新檔全文，本 App 清單無其他變更。未讀的跨 App 依賴見原報告。無實體裝置、付費生成或正式資料。

- [components/chat/char-wallet-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/char-wallet-section.tsx)
- [components/chat/character-computer-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/character-computer-page.tsx)
- [components/chat/chat-contacts-list.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-contacts-list.tsx)
- [components/chat/chat-message-list.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-message-list.tsx)
- [components/chat/chat-plugin-page-boundary.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-plugin-page-boundary.tsx)
- [components/chat/chat-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-room.tsx)
- [components/chat/chat-settings-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-settings-panel.tsx)
- [components/chat/chat-text-import-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-text-import-dialog.tsx)
- [components/chat/message-bubble.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/message-bubble.tsx)
- [components/chat/moments-compose.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/moments-compose.tsx)
- [components/chat/phone-chat-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/phone-chat-app.tsx)
- [components/chat/rich-input-modals.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/rich-input-modals.tsx)
- [components/chat/scan-pay-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/scan-pay-card.tsx)
- [components/chat/use-hold-to-talk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/use-hold-to-talk.ts)
- [components/chat/user-profile-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/user-profile-panel.tsx)
- [components/chat/video-call-screen.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/video-call-screen.tsx)
- [components/chat/voice-call-screen.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/voice-call-screen.tsx)
- [components/chat/wallet-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/wallet-panel.tsx)
- [components/chat/watch-together-view.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/watch-together-view.tsx)
- [components/settings/worldbook-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/settings/worldbook-manager.tsx)
- [lib/action-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/action-parser.ts)
- [lib/add-friend.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/add-friend.ts)
- [lib/api-helpers.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/api-helpers.ts)
- [lib/call-marker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/call-marker.ts)
- [lib/char-routine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/char-routine.ts)
- [lib/char-wallet.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/char-wallet.ts)
- [lib/character-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/character-storage.ts)
- [lib/character-world-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/character-world-storage.ts)
- [lib/character-worldbook-transfer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/character-worldbook-transfer.ts)
- [lib/chat-avatar-intent.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-avatar-intent.ts)
- [lib/chat-db.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-db.ts)
- [lib/chat-draft-keeper.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-draft-keeper.ts)
- [lib/chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-engine.ts)
- [lib/chat-money.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-money.ts)
- [lib/chat-offline-bridge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-offline-bridge.ts)
- [lib/chat-offline-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-offline-storage.ts)
- [lib/chat-plugin-runtime.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-plugin-runtime.ts)
- [lib/chat-plugin-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-plugin-storage.ts)
- [lib/chat-record-transfer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-record-transfer.ts)
- [lib/chat-search-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-search-text.ts)
- [lib/chat-session-remove.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-session-remove.ts)
- [lib/chat-status-region.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-status-region.ts)
- [lib/chat-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-storage.ts)
- [lib/chat-text-import.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-text-import.ts)
- [lib/contact-card.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/contact-card.ts)
- [lib/custom-sticker-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/custom-sticker-storage.ts)
- [lib/durable-table.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/durable-table.ts)
- [lib/float-invites.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/float-invites.ts)
- [lib/follow-up-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/follow-up-service.ts)
- [lib/friend-request-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/friend-request-engine.ts)
- [lib/generation-journal.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/generation-journal.ts)
- [lib/idle-reconnect-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/idle-reconnect-storage.ts)
- [lib/llm-prompt-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/llm-prompt-assembler.ts)
- [lib/llm-provider-adapter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/llm-provider-adapter.ts)
- [lib/llm-stream-collect.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/llm-stream-collect.ts)
- [lib/mascot-chat-store.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/mascot-chat-store.ts)
- [lib/memory-request-cards.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/memory-request-cards.ts)
- [lib/mood-tracker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/mood-tracker.ts)
- [lib/now-moment.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/now-moment.ts)
- [lib/number-draft.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/number-draft.ts)
- [lib/push-bailout-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/push-bailout-client.ts)
- [lib/retracted-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/retracted-messages.ts)
- [lib/rich-message-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/rich-message-parser.ts)
- [lib/settings-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/settings-storage.ts)
- [lib/shopping-payment-request.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/shopping-payment-request.ts)
- [lib/sillytavern-worldbook.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/sillytavern-worldbook.ts)
- [lib/stt-cloud.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/stt-cloud.ts)
- [lib/timed-wake-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/timed-wake-storage.ts)
- [lib/tool-executor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/tool-executor.ts)
- [lib/tool-flow-message.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/tool-flow-message.ts)
- [lib/wallet-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/wallet-storage.ts)

## 重跑方式

沿用原報告隔離目錄步驟，將 main 工作樹鎖在 6179e4964b4790b0f62f576cae3c77c344484813，從 QA 分支取 tests/logic-1228，Node 24 安裝專案相依套件後分檔跑。

```sh
for f in tests/logic-1228/01-private-*.test.ts tests/logic-1228/01-chat-update.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
