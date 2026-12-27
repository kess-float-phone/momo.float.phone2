# 3　匯出、清空、還原、重開

[回總表](README.md) · **完整檔通過，少一份內檔的 ZIP 會漏報成功，見 261。** 建議先排除 256、261 再依賴備份換機。

## 實際操作

1. 只在拋棄式 Chromium 來源執行。用 [A 的五人資料](01-memory.md) 等到 `chatDb.messages.count()` 為 4,950，重新載入確認。其他 App 逐一放入可辨認的假鍵值、假紀錄。資料庫若尚未建立，以相應表名與主鍵建測試表，附假 Blob，值為「假資料＋庫名＋表名」。另加一個未分類鍵及本機偏好。
2. 獨立列舉 IndexedDB 各庫、表，getAll 取值及 localStorage 全鍵。走正式 `createBackupBlob(undefined,{includeCloudCredentials:true})`，沒有填真憑證。所有模組、媒體不排除、不限制天數。同一份記憶體 ZIP 供還原，沒有經過系統分享面板。
3. `clearModules` 帶 DATA_MODULES 全部 ID，確認所有表零列、本機鍵空，再 `importBackupBlob(blob,undefined,{overwrite:true})`。重新載入水合，重讀所有表和本機鍵，Blob 比對其測試文字，JSON 正規化後逐表深比對，再驗五人時間軸及假請求。
4. 實作在 `lib/data-management/backup.ts:359–450,530–610`、`lib/data-management/idb.ts:320–458,635–775,776–834`。ZIP 381,446 bytes，warnings 空。清掉 5,496，匯入新增 5,496，跳過、覆蓋、錯誤各 0。37 個非空表及 localStorage 比對無差異。模組計的是儲存紀錄，一個 KV 可包數百篇日記。

|模組|chat|settings|characters|desktop|memory|social|apps|resource_hub|creative|cache|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|ZIP 筆數|4,973|16|1|5|3|5|16|1|472|4|

### 逐 App 對帳

以下每列都經過「有資料 → 清空 → 重開後與原值相同」。**內容**指用正式儲存函式及業務資料讀回。**記號**指在對應鍵或表放測試值，驗證能帶回該儲存位置，不保證該 App 每個欄位、關聯、二級索引都能正常操作。行號均指 `lib/data-management/modules.ts`。分組跟桌面名稱不同，單選一個模組不會自動包含其他模組。

|App|比對的資料|層次|行|
|---|---|---|---|
|角色|5 張假卡及 ID|內容|202–216|
|聊天|私聊 4,500，與群共用 6 會話、5 聯絡人。媒體 entries 另 1 筆|內容＋記號|47–60|
|群聊|同庫 450 則，含發言角色|內容|47–56|
|線下|5 個 ai_phone_chat_offline_turns 前綴鍵，各 30 回|內容|99–108|
|劇情|AiPhoneStoryDB，5 條主線、450 筆正文含摘要|內容|433–441|
|手記|日記鍵 450 篇|內容|357–360|
|日曆|計畫鍵 450 項，經期紀錄另放記號|內容＋記號|354–356,365–367|
|設定|假 API、綁定、鍵盤偏好，presets 2、worldBooks 1、regexes 1|內容＋記號|116–139,181–198|
|時光信|float_future_letters_v1|記號|63|
|專注|float_focus_history_v1|記號|75–76|
|記帳|float_ledger_v1|記號|77–78|
|背單字|float_vocab_v1|記號|79|
|工坊|AiPhoneQaDB/qa|記號|55|
|現實世界|float_real_world_v1|記號|148|
|包裹|ai_phone_package_parcels_v1|記號|159–160|
|iOS 現實橋|ai_phone_reality_bridge_feed_v1|記號|161–168|
|主題、桌面|主題設定、圖示、元件、主題 assets|記號|220–260|
|桌寵|AiPhoneMascotDB/chat|記號|226|
|資源庫|記憶 memories、漫卷資料另見創作模組|記號|264–274,438–457|
|夢境劇場|float_dreams_v1|記號|274|
|熱點|float_hotnews_reads_v1，不含新聞來源|記號|274|
|朋友圈|posts、comments 各 1|記號|318|
|脆|float_threads_posts_v1，不含登入權杖|記號|319–336|
|小紅書|ai_phone_xiaohongshu_state_v1|記號|319–336|
|閱讀|books、chapters、progress、annotations、rawFiles、原檔 files、外觀 assets 各 1|記號|346–348|
|音樂|tracks、audio_blobs 各 1，純假文字 Blob|記號|349|
|攻略本|float_strategy_games_v1|記號|355|
|購物、錢包|購物狀態、錢包狀態各一鍵|記號|361–362|
|應用市場|已安裝 App 清單，不含站端市集|記號|389–403|
|資源集市|ai_phone_resource_hub_profile_v1|記號|409–428|
|漫卷、播放、章節|sessions、messages、config 各 1|記號|438–440|
|冒險|worlds、saves、themeBlobs 各 1|記號|440–442|
|棲所|layouts、itemHtml 各 1|記號|441–443|
|查手機|manifests、snapshots 各 1|記號|443|
|築境|scenes、models 各 1|記號|444–445|
|在場|ai_phone_interview_magazine_issues_v1|記號|463–466|
|共創|ai_phone_cocreate_library_v1|記號|467–468|
|遊戲|ai_phone_game_state_v1|記號|472–473|
|黑市|ai_phone_black_market_state_v1|記號|474–477|
|獨家特調|mixology_sessions_v1|記號|478–482|

## 261　高｜備份內聊天檔整份不見，匯入仍顯示成功

**重現**　空白來源只放一個會話及一則使用者訊息，水合後僅匯出 chat，清單顯示 3 筆（含遷移記號）。在測試副本用 JSZip 移除 `modules/chat/000.json`，保留 manifest 和其他檔案並重新壓縮。確認 `readBackupManifest` 仍報 3。只清測試用 chat，再匯入缺檔版。

**結果**　清掉 3 筆，新增 1 筆、跳過 0、覆蓋 0、errors 空，messages 實際為 0。設定頁依錯誤陣列走「匯入完成」分支（程式核對）。這是可正常解壓但內容不完整的 ZIP，未模擬整個檔案無法開啟。

**定位與修法**　`lib/data-management/backup.ts:359–386,530–541,556–593` 只遍歷現有 JSON，未比對清單宣告筆數，`components/settings/data-management.tsx:541–555` 只以錯誤陣列區分部分成功。建議在任何寫入前核對選取模組、來源清單與筆數，新版備份逐來源記錄相對檔名及完整性資訊。缺檔時列出受影響 App，預設中止。舊版依格式核對總數。

## 278　中｜大量寫入後立刻重開，五個人的改約都回到舊站

**重現**　沿用第一題 A。連續排入 90 天資料，每 5 天讓出 10 ms。在最後一筆後等 3.2 秒就讀取五人提示詞與群聊，再重新導覽同源測試頁。這次沒有等 messages.count() 讀到 4,950。重新水合各庫，重做同一組讀取。這一輪允許群聊背景整理，僅比較資料和提示詞內的改約記號。

|讀取時點|私聊總數|群聊|線下|劇情|日記|行程|改約記號|
|---|---:|---:|---:|---:|---:|---:|---|
|重載前快取|4,500|450|150|450|450|450|五人各有自己的新站|
|重載後|424|42|135|450|415|415|五人的舊站重現，新站消失|
|另一輪先等待提交後重載|4,500|450|150|450|450|450|五人各有自己的新站|

**範圍**　這是大量同步灌入後強制導覽的壓力測試，數量受機器和交易時序影響。只確認重開時的可讀資料，未確認是否永久遺失。未證實正常單則發送有相同機率。這輪沒有使用 ZIP，與 261 分開。

**定位與修法**　`lib/chat-storage.ts:1578–1587`、`lib/kv-db.ts:213–232`、`lib/durable-table.ts:59–65,156–175`。先更新快取，後台陸續寫入。待補寫數只反映失敗後的欠寫，不能代表執行中交易都已完成。批次匯入提供完成訊號和進度，已開始的交易也需納入離開提醒與匯出前檢查。在已正式提交的區段設可續接進度，重開後依 ID 補齊與去重。

## 邊界與未測項

- 早期測試用的冒險假存檔缺 agents，讀取時間軸會在 `lib/map-storage.ts:213` 失敗。正式對帳使用空陣列。未證實正常 UI 會產生該壞資料。
- 排除鍵和裝置偏好見 `lib/data-management/modules.ts:9–37,546–569`。沒有測真憑證、跨版本、雲端、不同裝置、既有值衝突合併、略過媒體、圖片期限、大型影音、檔案 MIME 或每個 App 還原後的全流程。
