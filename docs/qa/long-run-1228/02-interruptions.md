# 2　資料滿了、斷線、關閉與連按

[回總表](README.md) · Chromium 以原始引擎加測試回呼執行。假端點每進一次 fetch 算一次嘗試，測試回覆不送網路。數字不含雲端代發、工具、向量及背景整理。**有第二次請求代表可能多付費，是否實際扣款取決於服務商。**

## 故障矩陣

|操作與假回覆|請求數|資料與提示|證據|
|---|---:|---|---|
|一般私聊回正常 JSON|1|得到一段回覆|lib/chat-engine.ts:3387–3407|
|私聊 HTTP 200，content 空字串或三個空格|各 1|報模型回空白，無回覆片段|lib/chat-engine.ts:1112–1141|
|送出後 fetch 拋 Failed to fetch，或 200 的 body 只有 `{"choices":[`|各 1|保留原輸入訊息，未產出片段。兩者都顯示連線失敗，未區分回應格式損壞|lib/chat-engine.ts:1100–1168|
|私聊 400、429，body 均寫 context length exceeded|各 1|均指向內容過長，無自動重送。此 429 不能代表正常限流文案|lib/provider-error-text.ts:70–100|
|私聊非串流 finish_reason=length|1|已收文字有交付，global-notice 提醒內容可能不完整|lib/llm-cut.ts:8–15,32–41|
|串流讀取拋錯，有內容／零字|各 1|有內容交出前段並通知中斷，零字報錯。另測無錯誤的提早結束見 258|tests/memory/generation-once.test.ts:116–137|
|查手機一批半截、單項空白或壞資料|各 1|保留完成項，未完成項不連累同批。23 個子項另測|tests/memory/checkphone-once.test.ts:12–59|
|線下正常正文，補摘要回 500|2|仍有正文。補摘要回正常卻持續漏欄位見 262|tests/memory/generation-once.test.ts:158–171|
|行程串流空白、429、503、零字斷線|各 1|原行程不被空結果取代。400 進一般入口後仍可能用串流，見 264|tests/memory/generation-once.test.ts:172–187、calendar-batch.test.ts:110–119|
|生成中重新載入，已有部分／尚無可用文字|1 + 恢復 0|一般情況有前段和提示，零字只有提示。容量及尾段限制見 256、257|lib/generation-recovery.ts:59–82,123–148|
|同分頁同鍵尚未完成就連觸發|1 次進入工作函式|第二次被擋，未實際付費。跨頁例外見 259|lib/generation-runs.ts:144–152|
|清出空間後在同頁重試|0 模型|模擬表測試通過，舊值不蓋新值，小筆可先存|tests/memory/storage-durability.test.ts:46–104|

## 256　高｜儲存滿時，聊天預覽和訊息本體不一致，備份也沒警告

**重現**　獨立瀏覽器先存 3 則訊息，再只讓 `chatDb.messages.put` 拋 `QuotaExceededError`，保留會話表可寫。透過 `pushChatMessage` 加一則「空間滿的新訊息」，等 300 ms，查 pendingWriteCount，匯出聊天 ZIP，檢查 `modules/chat/000.json` 內各表，再重載。

**結果**　記憶體 4、待寫 1、磁碟 3。ZIP 的 sessions 含新預覽，messages 只有 3 筆且沒有新字串，匯出 warnings 為空。重開後待寫 0，聊天剩 3 筆。全域儲存提示與匯出檢查是兩件事，這裡核對的是匯出結果。

**定位與修法**　`lib/chat-storage.ts:1577–1597`、`lib/durable-table.ts:89–108,156–175`、`lib/data-management/backup.ts:359–400,538`、`components/settings/data-management.tsx:479–495`。匯出前也等寫入完成，仍有欠寫要標「不完整」和筆數，允許另存未寫入的救援檔。未提交的訊息顯示待存，別讓預覽先宣告成功。

**交叉測試**　用假字串實際塞滿隔離來源的 localStorage，保持 IndexedDB 可讀，重做 257 的長串流。雖已有 96 字到達回呼，找不到底稿，重開恢復 0，沒重送。`lib/generation-journal.ts:35–42` 寫失敗會被吞掉。建議一次性提醒「目前無法保存中途回覆」，保留 dirty 狀態並嘗試另一儲存區。這沒有灌滿實體裝置。

## 257　中｜中途關閉時，已收到的串流尾段沒進底稿

**重現**　用 `beginGenerationJournal("chat","s")` 接 `onStreamDelta`，與聊天室接法相同。假 SSE 只送完整一個 delta，不關流，等 900 ms 後重新導覽同源頁，重新水合再跑 `recoverInterruptedGenerations`。

- 先送「保留一半的測試false。」短句，底稿存在但沒有文字，開回來只說還沒收到。
- 改送「保留一半的測試。」20 次，160 字。進入回呼及恢復的均只有 96 字，另 64 字未進底稿。兩例都只請求 1 次，恢復沒有再請求。

**定位與修法**　`lib/chat-engine.ts:758–780,824–848,884–896` 為清除時間戳保留尾端，正常結束才 flush，遇到附近括號可保留更多。`components/chat/chat-room.tsx:4148,4358–4365`、`lib/generation-journal.ts:45–67,86–104` 只能保存已交付部分。建議將暫存尾段另放底稿，復原只做文字清理與去重，不執行半截動作。這是重新載入測試，未測作業系統強制殺程序。

## 258　中｜串流正常關閉卻沒有結束標記，半句被當成完整回覆

**重現**　OpenAI 相容私聊開串流。只回一行 SSE，delta.content 為「明天就約在七點，記得帶」，空行後直接 EOF，沒有 finish_reason 和 [DONE]。計數 onInterrupted 及 global-notice。

**結果**　請求 1，parts 收到半句，兩個通知都是 0。與 reader.read 拋錯的路徑不同。

**定位與修法**　`lib/chat-engine.ts:860–905,3384–3385`、`lib/llm-cut.ts:8–15`。沿用 `lib/llm-stream-collect.ts:159–197` 對結束訊號和相容站的區分，保留文字並標記「可能未收完」，不自動補發。測正常 stop、只給 [DONE]、無標記、網路例外四組。

## 259　中｜另一分頁仍在生成，再按一次可以繞過鎖

**重現**　同源兩個分頁用相同鍵呼叫 `runGenerationOnce`，工作函式計次並保持未完成。A 連兩下只進入 1 次。B 馬上連按，進入 0 次，會提示另頁正在寫。等 1.2 秒再試 B，A 還沒放鎖，B 已進入 1 次。

**影響與修法**　`lib/generation-runs.ts:82–101,111–135,144–152` 允許 1–60 秒內再次嘗試以解除疑似卡鎖。這是有提示的設計，無法保證跨頁只扣一次。將強制重送獨立為顯示費用的明確按鈕，預設操作只查進度。計的是能進入模型工作的次數，未跑兩台裝置。

## 260　中｜同角色手動寫日記和定時寫日記撞期會各送一次

**重現**　單一假角色，模型延遲 200 ms，回同一份有 title、body 的日記 JSON。並行呼叫 `generateDiaryEntryForCharacter`，參數分別為 manual、timer。兩次均成功，實測 2 POST。只跑一次則 1 POST。

**定位與修法**　`components/diary/diary-entries-app.tsx:302–319,1269`、`lib/diary-entry-timer-service.ts:32–57`、`lib/diary-generating-tracker.ts:19–27`、`lib/diary-entry-engine.ts:104–129`。介面有忙碌狀態，定時器另有 running，底層 Set 只追蹤。用角色和時段共用鎖，手動在跑時讓定時器跳過或等結果，指定唯一存檔者。這組未把兩份草稿都存入日記。

**對照**　375×667 觸控模擬，開手記 → 讓 TA 寫 → 選測試甲，連續兩次輕觸同一確認鍵中心，假端點延遲 800 ms。等待 2.9 秒，只有 1 個 POST、1 篇假日記。見 `components/diary/diary-entries-app.tsx:1269–1286,1307–1319`。

**未覆蓋**　真實供應商扣款、iOS PWA 被系統移除、服務工作執行緒離線快取、網路切換時雲端接手、並行工具副作用及每個 App 逐鍵雙擊。模擬斷網是 fetch 拋錯及讀串流錯誤。
