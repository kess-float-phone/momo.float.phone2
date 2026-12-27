# 小手機長期使用 QA ｜ 12 月 28 日

**基準**　`origin/main` [be407327](https://github.com/kess-float-phone/momo.float.phone2/commit/be4073271f462627fe8c67a11f2f4c11b768a58a) · 報告分支 `gpt/long-run-1228` · 台北時間 2026-12-28。只交付報告與 38 張 PNG。未改產品或測試檔，未合併。

**優先處理群聊隱私、日記上限及備份完整性。** 寫入完成後，整份備份 5,496 筆還原並重開，比對相同。但儲存空間不足時，最新聊天可能只有預覽進入備份。即使少了聊天內檔，匯入也可能報零錯誤。按次計費最直接可省的是工坊已有完整 JSON 仍送第二次。

## 六題結果

|報告|問題編號|本次看到的結果|
|---|---|---|
|[1　記憶、時間、私聊與重複](01-memory.md)|251–255、266|五人 90 天，4,950 則聊天、150 回線下、劇情、日記、行程各 450。另一組反查 2,395 件事實，舊事追問命中 75/76|
|[2　容量、關閉、網路、空白、截斷、雙擊](02-interruptions.md)|256–260|日記同鍵快速連點只送 1 次，碰到定時生成可送 2 次。串流中斷有無結尾標記會影響提示，重開也可能少掉尾段|
|[3　逐 App 備份還原](03-backup.md)|261、278|完整 ZIP 的 37 個非空表和本機鍵都相同。另測缺檔、連續大量寫入未等完成就重載，兩項都有缺資料風險|
|[4　逐 App 請求次數與合批建議](04-api.md)|262–265|一般私聊、五人群聊各 1 次。線下漏摘要最多 3 次，工坊與日曆在特定回覆下各 2 次。逐項標明攔截、既有測試或程式推算|
|[5　fork、Vercel、Supabase 文件走讀](05-setup.md)|267–272|建議新手先走 main 的單機路徑。帳號站要先準備可用啟用碼，整合 SQL 本身沒有提供第一個碼|
|[6　三種尺寸與深淺色截圖](06-mobile.md)|273–277|375×667 日曆會誤觸、深色劇情標題難讀。另有棲所對比不足及部分能捲動看全的文字|

## 六個高嚴重度項目

|編號|最值得先做的事|驗收條件|
|---|---|---|
|[251](01-memory.md)|隔離群聊請求裡的私人原文|一般群聊整包不含私人測試字串，故意讓乙引用甲的回覆也無法取得甲的私聊|
|[255](01-memory.md)|取消跨角色日記無提示裁切|存第 501 篇時前 500 篇仍可讀，或讓使用者先匯出和取消|
|[256](02-interruptions.md)|把尚未存好的訊息列入匯出檢查|訊息表拒寫時，即使會話表能寫，也不能宣告備份完整|
|[261](03-backup.md)|匯入前檢查每個模組的來源和筆數|拿掉聊天檔後，在寫入前明確指出缺了聊天資料|
|[263](04-api.md)|工坊沿用第一次完整答案|正常 SSE 和完整 JSON 都只送 1 次，429 不立刻再送|
|[269](05-setup.md)|把首位站點使用者的啟用碼步驟移入主流程|新手讀完主說明就知道如何建立第一個帳號，無須先有管理員|

**分級**　高表示私人資訊跨人、內容可能無提示消失、完整回答仍有重複費用風險，或新手主流程被阻斷。中表示特定條件會錯誤、誤觸、缺少內容或額外請求。低表示有直接替代操作、易讀性或測試穩定性問題。共 28 項，其中高 6、中 16、低 6。包含可重現問題、設計限制、文件缺口與測試本身的問題，嚴重度按影響評估，未量使用者發生率。

## 驗證方式和邊界

- 首次抓取後上游有更新。重新 fetch 並將分支快轉到上方提交，使用同步後的隔離副本重跑五人資料、故障、備份、API、手機畫面與相關測試。交付前再查遠端 main。檔案行號均以此提交為準，第一題另標的三人補充資料沿用前一輪。
- Node.js 24.22.3、Next.js 15.5.12 開發模式、Chromium 156.0.8078.79。測試資料、使用者、識別字、金鑰和模型內容全部為假。以本機攔截模擬模型及其他後端，未向真實模型送出請求。只有隔離測試來源執行清空。
- 假鐘加速 90 天，沒有連續掛機三個月。記憶比對主要檢查落盤、取回、送往模型的內容和解析結果。強制違規的假回覆可證明防線有缺口，不能估算真模型出錯率。費用只數請求嘗試，未查真實帳單。合批對寫作品質的影響需另評。
- 備份對帳有兩種深度，核心項目使用業務資料，其他項目使用對應表或鍵的辨識記號。手機用瀏覽器直向模擬，未測實機鍵盤、Safari 或每個操作。部署只依版本庫走讀，沒有建帳號、執行雲端 SQL 或部署。
- 測試用的臨時入口和執行器放在版本庫之外。六份報告提供假資料、操作順序、結果、檔案行號及修法，未附程式碼。沒有執行全專案完整測試或生產建置。

<details>
<summary>既有測試明細，Asia/Taipei 時區下 50 個測試檔通過 50 個</summary>

使用 Node 測試執行器和 tsx 載入器，並行度 2。以下皆為 `tests/memory/` 內的 `.test.ts` 檔名主體。此處計檔案數，另以 UTC 單跑 prompt-audit-apps 的 3 個失敗斷言見 266。

- anthropic-sampling、api-order、app-batch-fixes、apps-long、audit-114-129、audit-cut、backup-registry
- calendar-alive、calendar-batch、calendar-checkphone-tap-guard、calendar-edit-keep、calendar-week-detail、chat-session-index
- checkphone-audit-fixes、checkphone-batch、checkphone-label-compat、checkphone-money、checkphone-once、diary-photo、diary-timer
- dream-edit、dream-long、dream-no-quote、dream-no-reality、dream-oddness、dream-prose-reminder、dream-variety、dream-wake、dream-worldbook、dream-write
- dwelling-prompts、game-prompts、generation-once、group-continue、group-private、house-prose、inner-thought-repeat、large-data-reads、letters-reply
- memory-simulation、mixology-once、offline-long、phone-apps-prompts、prompt-audit-apps、qa-prompts、storage-durability、story-apps-prompts、story-cut-resume、story-long、story-meet

</details>
