# 私聊閱讀紀錄

基準 [main · 97d4c39d](https://github.com/kess-float-phone/momo.float.phone2/tree/97d4c39d5ff9a70a2a88d350e26416382d652927)。逐行看過全檔才列在第一區。抽看、用測試載入、上一輪程式掃描都不算讀完。從前輪聊天清單加回聊天目錄與交叉依賴，後續循呼叫補列。以本次私聊交付時為準。

## 已逐行讀完 290 檔，共 83,509 行

|檔案|全檔行數|讀取內容|
|---|---:|---|
|[components/chat/phone-chat-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/phone-chat-app.tsx)|425|啟動、切換、已讀、分享與房間掛載|
|[lib/chat-share.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-share.ts)|38|分享型別與事件|
|[lib/chat-notification-events.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-notification-events.ts)|36|通知事件|
|[lib/chat-session-merge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-session-merge.ts)|158|重複判定、來源移交、移除與置頂|
|[lib/chat-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts)|2921|訊息與會話全檔，含匯入、刪除、重試、頭像、預覽及狀態排序|
|[lib/chat-db.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-db.ts)|260|三表遷移、讀取重試與分塊寫入|
|[lib/chat-avatar-intent.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts)|145|意圖、圖文配對、時間窗與接受拒絕|
|[lib/chat-line-notes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-line-notes.ts)|78|角色、截斷、送達及引用標註|
|[lib/chat-search-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-search-text.ts)|15|搜尋匹配、顯示及收回處理|
|[lib/letter-notices.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/letter-notices.ts)|120|私聊信件通知與回應條件（交叉依賴）|
|[lib/retracted-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/retracted-messages.ts)|43|收回當時是否已讀與提示詞|
|[lib/chat-record-transfer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-record-transfer.ts)|195|記錄 JSON、媒體與 ID 取代、匯入重試|
|[lib/chat-text-import.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts)|128|文字前綴、時間、說話者、匯入|
|[components/chat/chat-text-import-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-text-import-dialog.tsx)|163|角色預設、預覽與成功清空|
|[lib/durable-table.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/durable-table.ts)|614|待寫、超時、補寫、重開救援與分頁共用|
|[lib/storage-health.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/storage-health.ts)|97|寫入錯誤分類、提示及恢復條件|
|[lib/chat-session-remove.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-session-remove.ts)|43|刪除會話的附屬設定清理|
|[lib/chat-asset-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-asset-storage.ts)|24|聊天圖片及提示音的資產讀寫|
|[lib/chat-delete-confirm.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-delete-confirm.ts)|61|刪除筆數、重試說明與確認條件|
|[lib/chat-draft-keeper.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-draft-keeper.ts)|74|#405 草稿期效、恢復與放棄|
|[lib/keyboard-auto-send-config.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/keyboard-auto-send-config.ts)|92|會話級觸發及毫秒數夾值|
|[lib/timed-wake-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/timed-wake-storage.ts)|73|排程依會話取代和刪除|
|[lib/chat-status-region.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-status-region.ts)|224|狀態列契約、私聊繼承與宏|
|[lib/chat-offline-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts)|286|線下輪次排序、解析、投影、摘要|
|[lib/chat-offline-bridge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts)|605|線下轉線上、寫作格式、場景時間窗及文字上限|
|[lib/user-pronouns.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/user-pronouns.ts)|7|性別與代稱|
|[components/chat/keyboard-auto-send-debounce-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/keyboard-auto-send-debounce-item.tsx)|78|等待秒數輸入、儲存與顯示|
|[components/chat/use-keyboard-dismiss-auto-send.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-keyboard-dismiss-auto-send.ts)|282|失焦與視口事件、自動觸發前條件|
|[lib/character-chat-cleanup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-chat-cleanup.ts)|70|刪除角色時保留與清理範圍|
|[lib/chat-day-stamps.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-day-stamps.ts)|15|日期膠囊跨日及倒序|
|[lib/chat-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-time.ts)|72|#405 無年份日期、星期、昨天與氣泡時刻|
|[lib/chat-input-keyboard.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-input-keyboard.ts)|19|輸入法組字與送出快捷鍵|
|[lib/chat-info-return.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-info-return.ts)|40|回到設定頁及捲動位置|
|[lib/chat-memory-settle.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-memory-settle.ts)|26|已存回覆與記憶整理計次|
|[lib/changed-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/changed-messages.ts)|91|改回原文、收回、重試和上限|
|[lib/late-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/late-messages.ts)|61|補入較早訊息、整理中與已結算|
|[components/chat/chat-day.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-day.tsx)|76|過午夜刷新及浮動日期|
|[lib/short-term-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts)|1990|短期時間軸、世界書、整理進度、截斷與共用條件|
|[lib/context-range.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/context-range.ts)|81|手動、自動、遷移與硬上限|
|[lib/chat-money.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-money.ts)|111|私聊紅包、轉帳、退款與有效金額|
|[lib/example-dialogue.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/example-dialogue.ts)|24|角色卡示例來源與口吻段落|
|[lib/worldbook-scenes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-scenes.ts)|58|世界書場合、預設與快取|
|[lib/number-draft.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/number-draft.ts)|60|金額和一般數字整理規則|
|[lib/user-macro.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/user-macro.ts)|27|名字代換與卡片文字|
|[lib/worldbook-chain.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-chain.ts)|82|連鎖觸發、隨機巨集與字數上限|
|[lib/worldbook-groups.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-groups.ts)|110|分組、整本、未知條目可見性|
|[lib/llm-prompt-assembler.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts)|2720|世界書、角色卡、歷史和提示詞組裝，含群聊共用段落|
|[lib/macro-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/macro-engine.ts)|375|巢狀巨集、最近對話、同名角色、時間與空值|
|[lib/character-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-time.ts)|221|裝置與角色時區、星期與跨日提示|
|[components/chat/rich-input-modals.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx)|567|照片、紅包及轉帳、位置、文字圖片、指令與錄音|
|[components/chat/voice-input-platform.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-input-platform.ts)|13|Android 與 iOS 偵測|
|[components/chat/call-stt-warning-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/call-stt-warning-dialog.tsx)|58|語音辨識失敗的提示與關閉|
|[components/chat/room-sheet.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/room-sheet.tsx)|17|彈窗門戶與掛載位置|
|[lib/chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts)|4049|完整生成、工具、串流與中斷、角色狀態、追問與預覽|
|[lib/llm-http.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-http.ts)|51|直連、代理、訊號與取樣重試|
|[lib/llm-stream-collect.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-stream-collect.ts)|202|串流轉整份、拒收與未收完的計次|
|[lib/llm-cut.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-cut.ts)|71|截斷分類、通知冷卻與續寫|
|[lib/sse-json.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sse-json.ts)|85|分段拼接、斷行與緩衝上限|
|[lib/llm-activity.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-activity.ts)|10|最近請求與重整間隔|
|[lib/llm-json.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-json.ts)|41|畸形回覆、包裹與 JSON 修復|
|[lib/llm-provider-adapter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts)|1024|模型轉換、圖片與工具、顯示文字和用量|
|[lib/generation-parameters.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-parameters.ts)|47|新舊預設取樣值的啟用條件|
|[lib/anthropic-sampling.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/anthropic-sampling.ts)|79|參數相容與重送條件|
|[lib/api-helpers.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts)|500|端點、背景請求、回應擷取與日期標記|
|[lib/next-paint.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/next-paint.ts)|16|畫面更新與背景超時|
|[lib/save-gate.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/save-gate.ts)|29|寫入失敗與重按條件|
|[lib/follow-up-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts)|1395|主動訊息、連發與取消、背景存檔及收款|
|[lib/state-value-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/state-value-parser.ts)|67|狀態擷取、合併與覆寫|
|[lib/generation-journal.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-journal.ts)|210|生成途中暫存、刷新及接回輸入|
|[lib/generation-runs.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-runs.ts)|176|同房並行、跨分頁鎖及連點界線|
|[lib/generation-recovery.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-recovery.ts)|185|未完成回覆、殘留內容回填與去重|
|[lib/rich-message-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts)|772|富媒體指令、內心、備註、數值與回覆分段|
|[lib/chat-bubble-split.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-bubble-split.ts)|81|換行、段落、列表與成對標點|
|[lib/plain-bubble-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/plain-bubble-text.ts)|12|氣泡純文字判別|
|[components/chat/chat-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx)|7733|私聊與共用聊天室全檔，含生成、重試、媒體、事件、引用、通話摺疊、刪除、線下及浮層|
|[lib/call-notice.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/call-notice.ts)|26|通話主詞、結束和跨日期連續判斷|
|[lib/chat-row-deps.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-row-deps.ts)|11|列渲染依賴比較|
|[components/chat/scroll-hold.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scroll-hold.ts)|75|離底、圖片載入、列錨點、計時與解除|
|[lib/reasoning-translate.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reasoning-translate.ts)|77|翻譯、取消、快取上限及未完判定|
|[lib/chat-plugin-hooks.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-hooks.ts)|223|插件優先度、回傳、逾時、連續失敗與事件廣播|
|[lib/chat-plugin-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-types.ts)|359|取消、設定、變數作用域及介面契約|
|[components/chat/message-bubble.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx)|2584|聊天文字、邀請、名片、紅包轉帳代付、分享卡、圖片、語音與合成|
|[lib/wallet-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/wallet-storage.ts)|500|私聊扣款、領取與退回的依賴，整檔已讀，錢包 App 仍待另查|
|[lib/media-cache-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/media-cache-storage.ts)|177|檔案偵測、儲存、讀回與清理|
|[lib/generated-image-retry.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generated-image-retry.ts)|199|生圖待處理、替換和失敗狀態|
|[lib/voice-emotion.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/voice-emotion.ts)|81|合成情緒固定 neutral 的設計與舊音訊判定|
|[lib/bilingual-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/bilingual-text.ts)|108|單行、多行、分段及翻譯切分|
|[lib/chat-alive.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts)|486|私聊提示規則、間隔、內心與計畫續問|
|[lib/chat-rhythm.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-rhythm.ts)|123|對話輪次、情緒長度訊號、連續開頭判斷|
|[lib/reply-hold.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts)|199|延後回覆、叫醒判定及時間記錄|
|[lib/rested-topics.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rested-topics.ts)|180|禁提、重啟、常用詞及重複話題|
|[lib/persona-anchor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/persona-anchor.ts)|123|人設口吻、關係和衝突摘要|
|[lib/who-does-what.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/who-does-what.ts)|5|互動主客與第三人協助規則|
|[lib/plain-talk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/plain-talk.ts)|34|說話與整理記憶的事實邊界規則|
|[lib/proactive-timing.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/proactive-timing.ts)|106|主動時段、連續安靜時段與跨時區|
|[lib/char-routine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-routine.ts)|562|作息、跨日、情緒、日程與回話時間|
|[lib/char-presence.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-presence.ts)|102|狀態、地點及主動限制|
|[components/chat/reply-hold-banner.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/reply-hold-banner.tsx)|87|延後橫幅、硬叫與到期喚醒|
|[components/chat/char-routine-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-routine-section.tsx)|134|作息編輯、星期切換、產生與清除|
|[lib/tone-rule-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tone-rule-text.ts)|2|內建口氣規則|
|[lib/tone-rule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tone-rule.ts)|14|台灣用語設定及重複注入檢查|
|[lib/user-now-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/user-now-text.ts)|20|使用者時區、時間感知與非法日期|
|[lib/character-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-types.ts)|38|角色卡、語氣、筆跡與時區欄位|
|[lib/character-worldbook-transfer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts)|204|角色攜帶世界書、重用、上限與位置還原|
|[lib/sillytavern-worldbook.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts)|214|世界書形狀與關鍵字、旗標、次要條件轉換|
|[lib/character-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts)|509|角色快取、清理、JSON 與 PNG 匯入匯出|
|[lib/settings-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/settings-types.ts)|499|世界書、角色、預設、生成設定與工具欄位|
|[lib/settings-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/settings-storage.ts)|1387|綁定層級、角色與世界書匯入、預設、API 和追發|
|[components/settings/worldbook-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx)|1586|私聊依賴的世界書開關、條目匯入替換、覆蓋及刪除|
|[lib/batch-import.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/batch-import.ts)|78|同名衝突決策、複製與統計|
|[lib/add-friend.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/add-friend.ts)|28|加回好友、問候與系統紀錄|
|[lib/friend-search.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-search.ts)|18|帳號與名稱精準、模糊和好友分流|
|[lib/friend-request-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-storage.ts)|103|申請儲存、狀態與過期過濾|
|[lib/friend-request-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-engine.ts)|201|刪除、拒絕、接受、申請次數及回覆解析|
|[components/chat/add-friend-candidates.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/add-friend-candidates.tsx)|62|新增候選與已是好友的入口|
|[lib/contact-card.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/contact-card.ts)|70|同世界名片比對與摘錄對話|
|[components/chat/contact-card-generate-flow.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/contact-card-generate-flow.tsx)|151|建檔預覽、生成與寫入前查重|
|[lib/npc-generator.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/npc-generator.ts)|329|推薦語境、世界、記憶與配角寫入|
|[lib/hidden-blocks.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/hidden-blocks.ts)|247|完整、錯誤、未收尾與串流中的內心、狀態列|
|[components/chat/name-initial.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/name-initial.tsx)|4|名字首字|
|[components/chat/chat-fallback-avatar.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-fallback-avatar.tsx)|14|預設頭像|
|[components/chat/chat-contacts-list.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx)|615|拼音索引、延遲載入、申請及問候傳送|
|[lib/character-world-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-world-storage.ts)|383|同世界角色、雙向關係與提示詞可見範圍|
|[lib/letter-tag.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/letter-tag.ts)|86|夾信解析、殘缺標記、標題與日期|
|[components/chat/chat-settings-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx)|2348|完整補讀私聊資訊、搜尋、角色備註、封鎖、頭像、提示詞、狀態列與清理|
|[lib/bilingual-prompt-defaults.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/bilingual-prompt-defaults.ts)|135|雙語作用範圍、舊版替換與禁用|
|[lib/char-language.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-language.ts)|52|語言選取與提示詞|
|[components/chat/chat-info-sky.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-info-sky.tsx)|50|私聊設定背景套用|
|[components/chat/chat-history-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-history-room.tsx)|46|搜尋樣式繼承與觀察器|
|[components/chat/use-discard-guard.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-discard-guard.tsx)|23|未存返回與確認|
|[components/chat/chat-rules-update-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-rules-update-item.tsx)|64|補聊天規則|
|[components/chat/offline-rules-update-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/offline-rules-update-item.tsx)|67|線下寫法補入與復原|
|[components/chat/mood-track-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/mood-track-item.tsx)|36|心情狀態更新與開關|
|[components/chat/custom-status-frame.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/custom-status-frame.tsx)|98|狀態文字、預覽、量高與回傳動作|
|[components/chat/global-chat-info-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/global-chat-info-settings.tsx)|423|全域設定、聲音、頭像、背景、狀態列與見面卡|
|[components/chat/chat-message-list.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-message-list.tsx)|764|私聊列表、標籤、未讀、問候、重複會話與排序|
|[components/chat/onboarding-checklist.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/onboarding-checklist.tsx)|99|新手進度、第一則回覆與新增|
|[components/chat/chat-art-icons.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-art-icons.tsx)|63|各列表圖示|
|[components/chat/chat-page-header.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-page-header.tsx)|25|工具列插槽|
|[components/chat/use-chat-entrance.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-chat-entrance.ts)|19|進場與重開標記|
|[components/chat/use-chat-viewport.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-chat-viewport.ts)|394|鍵盤、平移、座標、監聽和自動捲動|
|[components/chat/use-ios-keyboard-dock.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-ios-keyboard-dock.ts)|4|舊停用檔|
|[components/chat/use-ios-visual-viewport-track.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-ios-visual-viewport-track.ts)|4|舊停用檔|
|[components/chat/use-chat-bottom-reserve.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-chat-bottom-reserve.ts)|88|底欄高度、距底門檻及觀察|
|[components/chat/use-call-keyboard-offset.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-call-keyboard-offset.ts)|140|通話鍵盤、方向、可見高度和焦點|
|[components/chat/chat-viewport-diagnostics.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-viewport-diagnostics.ts)|176|座標快照與誤差|
|[components/chat/chat-viewport-build-label.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-viewport-build-label.tsx)|83|診斷複製、提示和特定模式|
|[lib/bubble-fit.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/bubble-fit.ts)|144|換行寬度、長字、監聽與清除|
|[lib/chat-room-art.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-room-art.ts)|39|寬度、樣式暫停與回復|
|[lib/chat-room-motion.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-room-motion.ts)|66|新訊息、批次及低動態|
|[components/chat/room-own-css.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/room-own-css.tsx)|99|房間階層、樣式更新與背景|
|[components/chat/use-chat-sky.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-chat-sky.ts)|86|彈窗與捲動區域|
|[components/chat/use-photo-tone.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-photo-tone.ts)|95|圖片等待、暗色與清理|
|[components/chat/use-cover-tone.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-cover-tone.ts)|55|同目錄封面色調與視窗|
|[components/chat/media-preview-motion.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/media-preview-motion.ts)|34|縮圖、放大、收起與計時|
|[components/chat/media-preview-overlay.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/media-preview-overlay.tsx)|111|預覽、下載與重生按鈕|
|[components/chat/message-menu.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-menu.tsx)|113|長按選單、位置、欄數與點擊|
|[lib/chat-sound.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-sound.ts)|236|試聽、來電、連續通知、事件與消音|
|[components/chat/chat-sound-editor.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-sound-editor.tsx)|97|音訊網址、上傳、清除與試聽|
|[components/chat/session-chat-sounds.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/session-chat-sounds.tsx)|200|全域或專屬模式及通知設定|
|[components/chat/call-volume-control.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/call-volume-control.tsx)|83|通話音量、靜音提示及計時|
|[lib/call-vibration.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/call-vibration.ts)|33|振動支援、重複與停止|
|[components/chat/use-hold-to-talk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts)|141|按下、鬆開、取消、轉寫和卸載|
|[components/chat/call-sky.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/call-sky.tsx)|69|通話字幕捲動、位置與背景|
|[lib/voice-models.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/voice-models.ts)|49|語音模型篩選、排序與更新|
|[lib/chat-tag-display.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-tag-display.ts)|16|轉帳及紅包易讀文字|
|[lib/stt-cloud.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stt-cloud.ts)|174|辨識設定、錄音釋放與秒數限制|
|[lib/tts-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tts-service.ts)|470|語音綁定、合成、音量、共用播放、逾時與取消|
|[components/chat/voice-call-screen.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx)|1096|私聊語音撥號、接聽、語音辨識、語音合成、暫停和掛斷|
|[components/chat/video-call-screen.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx)|1125|視訊通話鏡頭、切換、識別、靜音、結束及事件|
|[lib/stt-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stt-service.ts)|122|瀏覽器語音辨識事件、終止與無聲重試|
|[components/chat-plugin-bootstrap.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat-plugin-bootstrap.tsx)|38|啟動與問題外掛的停用條件|
|[components/chat/chat-plugin-page-boundary.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-page-boundary.tsx)|97|複製錯誤、進安全模式與清空|
|[components/chat/chat-plugin-slot.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-slot.tsx)|71|顯示區域註冊與卸載|
|[components/chat/chat-plugin-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-manager.tsx)|449|安裝、檔案選擇、覆寫、設定、日誌與退出安全模式|
|[lib/chat-plugin-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-storage.ts)|250|外掛檢查、資料、提示片段與版本覆寫|
|[lib/chat-plugin-loader.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-loader.ts)|66|載入、校驗與同 ID 更新|
|[lib/chat-plugin-docs.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-docs.ts)|171|外掛開發說明、範例與設定欄位約定|
|[lib/chat-plugin-runtime.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts)|628|啟停、設定同步、顯示區域、事件及外掛模型請求|
|[lib/app-call-limiter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/app-call-limiter.ts)|90|插件請求並行數、時間窗與歸還|
|[lib/kv-db.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/kv-db.ts)|290|聊天與插件共用底層快取、寫入、恢復與舊資料搬移|
|[lib/custom-sticker-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts)|372|圖集、綁定、貼圖增刪與網址解析|
|[lib/sticker-data.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sticker-data.ts)|119|內建清單與角色貼圖可用性|
|[lib/theme-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/theme-storage.ts)|381|貼圖素材讀寫、動圖體積與錯誤分類|
|[components/chat/sticker-image.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-image.tsx)|66|留白、尺寸與圖片快取|
|[components/chat/sticker-search-suggest.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-search-suggest.tsx)|155|輸入聯想、同名去重與傳送|
|[components/chat/sticker-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx)|1036|圖集設定、單張與批次新增、刪除與綁定|
|[components/chat/emoji-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/emoji-panel.tsx)|217|分類、特效、圖集選擇及傳送|
|[components/chat/screen-effect-settings-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/screen-effect-settings-modal.tsx)|158|特效設定、預覽與規則刪改|
|[components/chat/chat-screen-effect.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-screen-effect.tsx)|223|表情雨、骰面、粒子和結束回呼|
|[components/chat/chat-screen-fireworks.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-screen-fireworks.tsx)|303|煙火時間、上限、省電和卸載|
|[lib/chat-screen-effects.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-screen-effects.ts)|205|觸發詞與提示詞開關|
|[components/chat/gift-picker-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/gift-picker-modal.tsx)|191|搜尋、篩選、預設選擇和送出條件|
|[components/chat/transfer-target-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/transfer-target-modal.tsx)|52|收款人的 ID、名單和取消|
|[components/chat/scan-pay-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx)|54|收款圖生成、換網址與複製|
|[components/chat/auto-schedule-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/auto-schedule-section.tsx)|95|自動排程入口、切換與返回|
|[components/chat/char-wallet-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-wallet-section.tsx)|94|聊天資訊頁角色餘額和 15 筆近期明細|
|[components/chat/char-goals-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-goals-section.tsx)|152|長中短期輸入、生成及完成|
|[lib/char-goals.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts)|171|人設補目標、成就、提示詞與排程用途|
|[lib/char-wallet.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts)|210|私聊角色餘額、聊天收款、行程結算與個人提示|
|[lib/shopping-gift-utils.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-gift-utils.ts)|110|已送禮物、訂單到貨時間和逐件數量|
|[lib/gone.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/gone.ts)|37|刪除中與已刪除的判定|
|[lib/summary-api-first.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/summary-api-first.ts)|16|角色目標與錢包所用 API 決定方式|
|[lib/auto-schedule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/auto-schedule.ts)|137|自動生成篩選、日期、次數及暫停|
|[lib/character-deeplink.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-deeplink.ts)|18|從聊天跳到特定角色|
|[lib/auto-api-pause.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/auto-api-pause.ts)|30|自動請求暫停與掛單同步|
|[lib/real-world/money.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/money.ts)|44|可否轉帳及卡片過濾|
|[lib/real-world/prompt.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/prompt.ts)|337|私聊世界觀、時區、天氣、定位及本體角色資訊|
|[components/chat-reasoning-visibility-controller.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat-reasoning-visibility-controller.tsx)|213|隱藏推理設定的插入、事件與回復|
|[components/offline-push-revamp-announcement.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/offline-push-revamp-announcement.tsx)|65|舊使用者判定、延遲和已讀|
|[lib/offline-shortcut-capability.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/offline-shortcut-capability.ts)|210|離線選單、通道、續跑及可用條件|
|[lib/offline-prompt-builder.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/offline-prompt-builder.ts)|73|線下回合、歷史摘要與時間|
|[lib/stream-preview.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stream-preview.ts)|80|串流預覽文字清理和分段|
|[lib/idle-reconnect-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/idle-reconnect-storage.ts)|101|冷場規則及重試、停止、連發計數|
|[lib/action-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts)|517|私聊動作格式、派送、作者與可見內容比對|
|[lib/app-character-context.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/app-character-context.ts)|121|跨 App 的私聊、世界書與回憶資料來源|
|[lib/companion-line.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/companion-line.ts)|60|角色短句長度、示例、身分與中斷|
|[lib/companion-context.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/companion-context.ts)|30|陪伴短句的時間、關係和使用者資料|
|[lib/text-tool-protocol.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/text-tool-protocol.ts)|91|工具標頭、括號、巢狀引號與範圍|
|[lib/simplified-normalizer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/simplified-normalizer.ts)|303|結構詞、簡繁字表與比對邏輯|
|[lib/abort-utils.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/abort-utils.ts)|73|取消、氣泡延時與離開|
|[components/chat/user-profile-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx)|1689|身分及頭像、顯示數字、設定、推送與規則|
|[lib/push-bailout-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts)|747|推送重掛、撤銷與提示詞快照|
|[lib/push-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-client.ts)|339|訂閱與安靜時段|
|[lib/push-cloud-cap.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-cloud-cap.ts)|84|雲端上限、時區和跨日提示|
|[lib/push-idle-chain.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-idle-chain.ts)|121|後續喚醒、時區和作息判定|
|[lib/user-avatar-image.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/user-avatar-image.ts)|25|頭像縮放與錯誤處理|
|[lib/real-world/chat-hint.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/chat-hint.ts)|63|現實世界與此刻段落去重|
|[lib/custom-app-chat-directives.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-app-chat-directives.ts)|217|自訂動作、語法辨識和去重|
|[components/chat/character-computer-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/character-computer-page.tsx)|225|資料夾、預覽與下載路徑|
|[components/chat/forget-memories-option.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/forget-memories-option.tsx)|32|刪除時的記憶計數和取消|
|[components/chat/generated-image-error-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/generated-image-error-dialog.tsx)|59|失敗提示與設定入口|
|[components/chat/listen-together-chip.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/listen-together-chip.tsx)|81|顯隱、播放和定時更新|
|[components/chat/state-values-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/state-values-panel.tsx)|73|狀態值排序、顏色與高值閾值|
|[components/chat/float-invite-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-card.tsx)|43|邀請狀態與事件更新|
|[components/chat/float-invite-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-section.tsx)|111|主動間隔與輸入|
|[lib/float-invites-scheduler.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites-scheduler.tsx)|16|邀請排程|
|[lib/float-invites.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts)|397|邀請資格、生成內容、日曆同步|
|[lib/spoken-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/spoken-time.ts)|46|口語約定時間與排除句|
|[lib/recent-character.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/recent-character.ts)|27|最近聊天排序|
|[lib/real-world/relationship.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/relationship.ts)|99|世界觀預設與關係判斷|
|[lib/world-setting-priority.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/world-setting-priority.ts)|52|見面與角色卡優先規則|
|[components/chat/now-moment-chip.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/now-moment-chip.tsx)|199|此刻顯示、計時與讀取順序|
|[lib/now-moment.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts)|318|最近狀態、提示詞與快取|
|[lib/schedule-now.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/schedule-now.ts)|92|跨日行程及可見範圍|
|[components/chat/peek-phone-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/peek-phone-section.tsx)|256|查手機、回播與停止|
|[lib/peek-phone.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/peek-phone.ts)|310|分享來源、解析、儲存和回填|
|[components/chat/watch-together-view.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/watch-together-view.tsx)|412|播放、送出、字幕、校時與離開|
|[lib/watch-together.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-together.ts)|199|連結、歷史、快取與聊天提示詞|
|[lib/watch-captions.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-captions.ts)|235|資料源、編號、分頁與字幕軌|
|[components/chat/mascot-chat-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/mascot-chat-room.tsx)|1358|助手傳送、停止、工具清除、切換與圖片|
|[lib/mascot-chat-store.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts)|769|助手工具結果、停止與會話上限|
|[components/chat/wallet-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/wallet-panel.tsx)|589|聊天內錢包面板操作、卡片鎖定與金額|
|[components/chat/moments-compose.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx)|414|同目錄發表頁、選圖與可見範圍|
|[components/chat/moments-feed.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-feed.tsx)|710|同目錄動態頁、讀寫、通知與留言|
|[components/chat/moment-post-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moment-post-card.tsx)|890|同目錄貼文卡、重試、雙語與回覆|
|[lib/api-log-store.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-log-store.ts)|170|背景與對話日誌、截斷與容量|
|[lib/content-tag-utils.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/content-tag-utils.ts)|297|聊天、追發與群聊標籤匹配|
|[lib/date-anchors.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/date-anchors.ts)|83|相對與絕對日期、跨年換日|
|[lib/forget-with-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/forget-with-messages.ts)|30|依訊息刪除記憶的範圍和備份|
|[lib/gemini-safety.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/gemini-safety.ts)|49|模型設定與失敗原因|
|[lib/length-limits.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/length-limits.ts)|81|線下字數範圍及提示|
|[lib/model-wrap.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/model-wrap.ts)|26|外層標記與回覆清理|
|[lib/mood-tracker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts)|135|心情基調、冷淡判定與更新|
|[lib/memory-mood-context.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/memory-mood-context.ts)|53|情緒用的長期記憶選材與上限|
|[lib/plan-cooldown.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/plan-cooldown.ts)|114|主動提約定的次數與跨日|
|[lib/prompt-now.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/prompt-now.ts)|16|組裝時間與未來判定|
|[lib/prompt-sanitizer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/prompt-sanitizer.ts)|11|狀態與內心清除|
|[lib/prompt-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/prompt-time.ts)|109|事件標籤、時區與關閉時間|
|[lib/prose-segments.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/prose-segments.ts)|36|線下正文分段|
|[lib/round-summary.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/round-summary.ts)|67|線下摘要與私密分段|
|[lib/shopping-payment-request.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-payment-request.ts)|195|代付歷史、結算與配送時間|
|[lib/shortcut-continuation-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shortcut-continuation-client.ts)|115|快捷接續、釋放與取消|
|[lib/taiwan-phrasing.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/taiwan-phrasing.ts)|11|口吻開關與人設|
|[lib/token-counter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/token-counter.ts)|29|長度估計與保留量|
|[lib/tool-prompt.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-prompt.ts)|263|工具提示、群內角色與參數|
|[lib/tool-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-storage.ts)|671|工具來源開關、分組與舊設定|
|[components/chat/typing-speed-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/typing-speed-section.tsx)|171|預覽、專屬與全域切換、延遲儲存|
|[lib/typing-speed.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/typing-speed.ts)|118|字數、間隔、上限、表情和雙語速度|
|[lib/pace-mark.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/pace-mark.ts)|101|節奏指令與標記配對、同句的先後關係|
|[lib/reveal-queue.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reveal-queue.ts)|102|逐則顯示、跳過與刪除、分頁切換|
|[lib/time-order.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/time-order.ts)|6|時區排序和無效時間後備|
|[lib/character-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-view.ts)|152|排序、隱藏與刪除後清理|
|[lib/clip-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/clip-text.ts)|4|標題字元截斷|
|[lib/worldbook-keys.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-keys.ts)|18|括號、跳脫、正則旗標|
|[components/ui/use-character-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/ui/use-character-view.ts)|14|顯示訂閱與清單重算|
|[components/ui/no-one-here.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/ui/no-one-here.tsx)|10|空名單和全部隱藏的區分|
|[lib/tool-executor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts)|5363|1–5363 文字動作、組合、內建能力、確認、排程、回傳與錯誤|
|[lib/memory-request-cards.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/memory-request-cards.ts)|6|待確認記憶卡提取|
|[lib/music-control-bridge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/music-control-bridge.ts)|35|播放器結果與佇列合約|

## 部分讀取，尚未完成

私聊清單沒有部分讀取檔。


## 仍待逐檔通讀（含共用與同目錄子頁），0 檔


## 群聊專屬，排在私聊之後，16 檔

- `components/chat/group-call-screen.tsx`（870 行）
- `components/chat/group-create-modal.tsx`（163 行）
- `components/chat/group-extras-section.tsx`（129 行）
- `components/chat/group-topic-item.tsx`（120 行）
- `lib/group-action-target.ts`（31 行）
- `lib/group-admin.ts`（358 行）
- `lib/group-aftertalk.ts`（211 行）
- `lib/group-chat-engine.ts`（1617 行）
- `lib/group-continue.ts`（52 行）
- `lib/group-extras.ts`（118 行）
- `lib/group-membership.ts`（47 行）
- `lib/group-now.ts`（142 行）
- `lib/group-private-gap.ts`（63 行）
- `lib/group-topic-boxes.ts`（350 行）
- `lib/group-topic-share-runner.ts`（65 行）
- `lib/group-topic-share.ts`（123 行）

## 跨 App 與通用依賴，這輪未列入私聊已讀

下列為聊天元件、chat- 系列及提示組裝直接引用的其他模組。非遞迴清單。各 App 的完整清單還要補查新增檔案。

- components/app-market/custom-app-failure.tsx　34-market
- components/app-market/custom-app-runner.tsx　34-market
- components/crash-boundary.tsx　40-shell
- components/letters/his-letters-toggle.tsx　07-letters
- components/letters/letter-envelope.tsx　07-letters
- components/memory/memory-usage-sheet.tsx　02-memory
- components/settings/day-range.tsx　11-settings
- components/settings/user-identity.tsx　11-settings
- components/ui/after-paint.tsx　40-shell
- components/ui/art-backdrop.tsx　40-shell
- components/ui/css-scheme-picker.tsx　40-shell
- components/ui/error-text.tsx　40-shell
- components/ui/form.tsx　40-shell
- components/ui/index.ts　40-shell
- components/ui/modal.tsx　40-shell
- components/ui/own-css.tsx　40-shell
- components/ui/page-shell.tsx　40-shell
- components/ui/session-custom-css.tsx　40-shell
- lib/agent-computer.ts　40-shell
- lib/browser-notification.ts　40-shell
- lib/calendar-storage.ts　05-calendar
- lib/calendar-types.ts　05-calendar
- lib/canvas-encode.ts　40-shell
- lib/cloud-deploy-status.ts　11-settings
- lib/connection-error-text.ts　40-shell
- lib/cross-app-timeline.ts　02-memory
- lib/css-examples.ts　39-theme
- lib/css-scheme-storage.ts　39-theme
- lib/currency.ts　04-wallet
- lib/custom-app-storage.ts　34-market
- lib/custom-app-types.ts　34-market
- lib/debug-store.ts　11-settings
- lib/dom-scroll.ts　40-shell
- lib/download-utils.ts　40-shell
- lib/dwelling-engine.ts　20-dwelling
- lib/dwelling-storage.ts　20-dwelling
- lib/future-letters.ts　07-letters
- lib/his-letters.ts　07-letters
- lib/home-glass-sides.ts　39-theme
- lib/house-prose.ts　10-story
- lib/image-generation-service.ts　11-settings
- lib/internal-capability-storage.ts　40-shell
- lib/mascot-context.ts　38-mascot
- lib/mascot-engine.ts　38-mascot
- lib/mascot-events.ts　38-mascot
- lib/mascot-settings.ts　38-mascot
- lib/memory-injector.ts　02-memory
- lib/memory-service.ts　02-memory
- lib/memory-storage.ts　02-memory
- lib/memory-summarizer.ts　02-memory
- lib/memory-types.ts　02-memory
- lib/memory-usage-log.ts　02-memory
- lib/moments-autopost.ts　08-moments
- lib/moments-comment-threading.ts　08-moments
- lib/moments-engine.ts　08-moments
- lib/moments-storage.ts　08-moments
- lib/moments-types.ts　08-moments
- lib/music-action-queue.ts　17-music
- lib/music-context.tsx　17-music
- lib/music-lyrics.ts　17-music
- lib/music-service.ts　17-music
- lib/music-storage.ts　17-music
- lib/own-ink.ts　40-shell
- lib/personal-push-cloud.ts　40-shell
- lib/photo-tone.ts　40-shell
- lib/plain-error.ts　40-shell
- lib/power-save.ts　11-settings
- lib/preset-factory-compat.ts　11-settings
- lib/provider-error-text.ts　11-settings
- lib/real-world/ai-self-model.ts　31-realworld
- lib/real-world/era.ts　31-realworld
- lib/real-world/location.ts　31-realworld
- lib/real-world/tone-samples.ts　31-realworld
- lib/real-world/types.ts　31-realworld
- lib/story-continuity.ts　10-story
- lib/story-meet.ts　10-story
- lib/story-storage.ts　10-story
- lib/theme-types.ts　39-theme
- lib/ui-accent-colors.ts　39-theme
- lib/usage-log.ts　11-settings
- lib/use-visible-timer.ts　40-shell
- lib/use-weixin-bridge.ts　40-shell
- lib/wallet-types.ts　04-wallet
- lib/weixin-cloud-sync.ts　40-shell
