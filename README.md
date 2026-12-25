# #246 補修驗收

以合入 #247 的版本為基準，402 × 874 Chromium 觸控模擬。使用隔離測試資料。圖示、桌布與曲目皆來自本機。


## 目標與新版

|項目|Float Atelier|淺色|深色|
|---|---|---|---|
|播放頁|![參照](ref-music.png)|![後-full-player-light](fix-後-full-player-light.jpg)|![後-full-player-dark](fix-後-full-player-dark.jpg)|
|日曆|![參照](ref-calendar.png)|![後-full-schedule-light](fix-後-full-schedule-light.jpg)|![後-full-schedule-dark](fix-後-full-schedule-dark.jpg)|

## 逐項改前改後

|項目|改前・淺|改後・淺|改前・深|改後・深|
|---|---|---|---|---|
|0 朋友圈|![前-full-feed-light](fix-前-full-feed-light.jpg)|![後-full-feed-light](fix-後-full-feed-light.jpg)|![前-full-feed-dark](fix-前-full-feed-dark.jpg)|![後-full-feed-dark](fix-後-full-feed-dark.jpg)|
|1 預設天空|![前-full-light-settings](fix-前-full-light-settings.jpg)|![後-full-light-settings](fix-後-full-light-settings.jpg)|![前-full-dark-settings](fix-前-full-dark-settings.jpg)|![後-full-dark-settings](fix-後-full-dark-settings.jpg)|
|2 播放頁|![前-full-player-light](fix-前-full-player-light.jpg)|![後-full-player-light](fix-後-full-player-light.jpg)|![前-full-player-dark](fix-前-full-player-dark.jpg)|![後-full-player-dark](fix-後-full-player-dark.jpg)|
|3 淺色霧面|![前-full-light-theme](fix-前-full-light-theme.jpg)|![後-full-light-theme](fix-後-full-light-theme.jpg)|![前-full-dark-theme](fix-前-full-dark-theme.jpg)|![後-full-dark-theme](fix-後-full-dark-theme.jpg)|
|4 輸入區|![前-full-room-light](fix-前-full-room-light.jpg)|![後-full-room-light](fix-後-full-room-light.jpg)|![前-full-room-dark](fix-前-full-room-dark.jpg)|![後-full-room-dark](fix-後-full-room-dark.jpg)|
|5 封面失效|![前-full-light-music](fix-前-full-light-music.jpg)|![後-full-light-music](fix-後-full-light-music.jpg)|![前-full-dark-music](fix-前-full-dark-music.jpg)|![後-full-dark-music](fix-後-full-dark-music.jpg)|
|6 空書架|![前-empty-light-reading](fix-前-empty-light-reading.jpg)|![後-empty-light-reading](fix-後-empty-light-reading.jpg)|![前-empty-dark-reading](fix-前-empty-dark-reading.jpg)|![後-empty-dark-reading](fix-後-empty-dark-reading.jpg)|
|6 書架標題|![前-full-light-reading](fix-前-full-light-reading.jpg)|![後-full-light-reading](fix-後-full-light-reading.jpg)|![前-full-dark-reading](fix-前-full-dark-reading.jpg)|![後-full-dark-reading](fix-後-full-dark-reading.jpg)|
|7 行程摘要|![前-full-schedule-light](fix-前-full-schedule-light.jpg)|![後-full-schedule-light](fix-後-full-schedule-light.jpg)|![前-full-schedule-dark](fix-前-full-schedule-dark.jpg)|![後-full-schedule-dark](fix-後-full-schedule-dark.jpg)|
|7 空行程|![前-full-light-calendar](fix-前-full-light-calendar.jpg)|![後-full-light-calendar](fix-後-full-light-calendar.jpg)|![前-full-dark-calendar](fix-前-full-dark-calendar.jpg)|![後-full-dark-calendar](fix-後-full-dark-calendar.jpg)|
|7 時間軸|![前-full-timeline-light](fix-前-full-timeline-light.jpg)|![後-full-timeline-light](fix-後-full-timeline-light.jpg)|![前-full-timeline-dark](fix-前-full-timeline-dark.jpg)|![後-full-timeline-dark](fix-後-full-timeline-dark.jpg)|
|8 最近記憶|![前-full-light-resources](fix-前-full-light-resources.jpg)|![後-full-light-resources](fix-後-full-light-resources.jpg)|![前-full-dark-resources](fix-前-full-dark-resources.jpg)|![後-full-dark-resources](fix-後-full-dark-resources.jpg)|
|8 無記憶|![前-empty-light-resources](fix-前-empty-light-resources.jpg)|![後-empty-light-resources](fix-後-empty-light-resources.jpg)|![前-empty-dark-resources](fix-前-empty-dark-resources.jpg)|![後-empty-dark-resources](fix-後-empty-dark-resources.jpg)|
|9 選擇角色|![前-full-memory-light](fix-前-full-memory-light.jpg)|![後-full-memory-light](fix-後-full-memory-light.jpg)|![前-full-memory-dark](fix-前-full-memory-dark.jpg)|![後-full-memory-dark](fix-後-full-memory-dark.jpg)|
|10 角色標題|![前-full-light-characters](fix-前-full-light-characters.jpg)|![後-full-light-characters](fix-後-full-light-characters.jpg)|![前-full-dark-characters](fix-前-full-dark-characters.jpg)|![後-full-dark-characters](fix-後-full-dark-characters.jpg)|
|10 無照片|![前-full-file-light](fix-前-full-file-light.jpg)|![後-full-file-light](fix-後-full-file-light.jpg)|![前-full-file-dark](fix-前-full-file-dark.jpg)|![後-full-file-dark](fix-後-full-file-dark.jpg)|
|11 現實橋|![前-full-light-realitybridge](fix-前-full-light-realitybridge.jpg)|![後-full-light-realitybridge](fix-後-full-light-realitybridge.jpg)|![前-full-dark-realitybridge](fix-前-full-dark-realitybridge.jpg)|![後-full-dark-realitybridge](fix-後-full-dark-realitybridge.jpg)|
|12 手記夾子|![前-full-paper-light](fix-前-full-paper-light.jpg)|![後-full-paper-light](fix-後-full-paper-light.jpg)|![前-full-paper-dark](fix-前-full-paper-dark.jpg)|![後-full-paper-dark](fix-後-full-paper-dark.jpg)|

朋友圈與對話的改前圖來自上一版同一組角色。改前播放器與清單使用無效封面網址，改後使用同一網址驗收載入失敗時的處理。

## 深色總覽

|項目|改前|改後|改前|改後|
|---|---|---|---|---|
|聊天 ／ 日曆|![前-full-dark-chat](fix-前-full-dark-chat.jpg)|![後-full-dark-chat](fix-後-full-dark-chat.jpg)|![前-full-dark-calendar](fix-前-full-dark-calendar.jpg)|![後-full-dark-calendar](fix-後-full-dark-calendar.jpg)|
|手記 ／ 音樂|![前-full-dark-diary](fix-前-full-dark-diary.jpg)|![後-full-dark-diary](fix-後-full-dark-diary.jpg)|![前-full-dark-music](fix-前-full-dark-music.jpg)|![後-full-dark-music](fix-後-full-dark-music.jpg)|
|閱讀 ／ 記帳|![前-full-dark-reading](fix-前-full-dark-reading.jpg)|![後-full-dark-reading](fix-後-full-dark-reading.jpg)|![前-full-dark-ledger](fix-前-full-dark-ledger.jpg)|![後-full-dark-ledger](fix-後-full-dark-ledger.jpg)|
|專注 ／ 角色|![前-full-dark-focus](fix-前-full-dark-focus.jpg)|![後-full-dark-focus](fix-後-full-dark-focus.jpg)|![前-full-dark-characters](fix-前-full-dark-characters.jpg)|![後-full-dark-characters](fix-後-full-dark-characters.jpg)|
|資源庫 ／ 應用市場|![前-full-dark-resources](fix-前-full-dark-resources.jpg)|![後-full-dark-resources](fix-後-full-dark-resources.jpg)|![前-full-dark-appmarket](fix-前-full-dark-appmarket.jpg)|![後-full-dark-appmarket](fix-後-full-dark-appmarket.jpg)|
|現實世界 ／ 現實橋|![前-full-dark-realworld](fix-前-full-dark-realworld.jpg)|![後-full-dark-realworld](fix-後-full-dark-realworld.jpg)|![前-full-dark-realitybridge](fix-前-full-dark-realitybridge.jpg)|![後-full-dark-realitybridge](fix-後-full-dark-realitybridge.jpg)|
|設定 ／ 外觀|![前-full-dark-settings](fix-前-full-dark-settings.jpg)|![後-full-dark-settings](fix-後-full-dark-settings.jpg)|![前-full-dark-theme](fix-前-full-dark-theme.jpg)|![後-full-dark-theme](fix-後-full-dark-theme.jpg)|

## 行程時間

|項目|320|375|402|
|---|---|---|---|
|寬度|![size-320](fix-size-320.jpg)|![size-375](fix-size-375.jpg)|![size-402](fix-size-402.jpg)|

## 人物桌布與自訂色票

|項目|淺色|深色|
|---|---|---|
|播放頁|![user-light](fix-user-light.jpg)|![user-dark](fix-user-dark.jpg)|

## 輸入列幾何尺寸

|項目|改前 x / y / 寬 / 高|改後 x / y / 寬 / 高|改前字色|改後字色|
|---|---|---|---|---|
|輸入列|0 / 782.6 / 402 / 91.4|0 / 782.6 / 402 / 91.4|rgb(243, 245, 252)|rgb(243, 245, 252)|
|輸入框|12 / 791.6 / 378 / 42.4|12 / 791.6 / 378 / 42.4|rgb(17, 17, 17)|rgb(241, 246, 255)|
|工具列|12 / 834 / 378 / 32|12 / 834 / 378 / 32|rgb(243, 245, 252)|rgb(243, 245, 252)|
|圖示 1|64 / 842 / 24 / 24|64 / 842 / 24 / 24|rgb(51, 51, 51)|rgb(214, 233, 255)|
|圖示 2|114 / 842 / 24 / 24|114 / 842 / 24 / 24|rgb(51, 51, 51)|rgb(214, 233, 255)|
|圖示 3|164 / 842 / 24 / 24|164 / 842 / 24 / 24|rgb(51, 51, 51)|rgb(214, 233, 255)|
|圖示 4|214 / 842 / 24 / 24|214 / 842 / 24 / 24|rgb(51, 51, 51)|rgb(214, 233, 255)|
|圖示 5|264 / 842 / 24 / 24|264 / 842 / 24 / 24|rgb(51, 51, 51)|rgb(214, 233, 255)|
|圖示 6|314 / 842 / 24 / 24|314 / 842 / 24 / 24|rgb(51, 51, 51)|rgb(214, 233, 255)|

## 檢查範圍

## #247 合入後的補修

- 主線已合入。保留朋友圈的空白提示、發布入口及現實橋「每輪回覆」的修正。「捷徑」沿用系統名稱。
- 預設天空改由上而下調整霧面，保留地平線與雲影。自訂照片仍有厚遮罩。播放頁的深色天空遮罩在雲層處為 15%，面板底色不透明度為 64%。本機清單、縮圖與播放頁在網址失效時使用內建天空，不覆寫原網址。沒有修改進度條。
- 聊天室只改深色輸入列的顏色。輸入列、文字框、工具列與六個按鈕的 x、y、寬和高逐項相等。測試涵蓋瀏覽器觸控模擬，未在實機鍵盤上驗證。
- 空書架與音樂共用天空意象。匯入按鈕開啟原本的選檔器。書架副標與右側三個操作按鈕分開。
- 日曆摘要改成單行，顯示已結束數／總數、狀態、完整起迄時間和標題，長行可橫捲。依要求移除重複的摘要新增，保留空白行程處和右下角新增。移除底部多餘紙層，保留線圈與翻頁。節日全名放在日期圓下方。
- 資源庫兩個入口在同一面板。最近記憶最多顯示五筆，以原有本機長期與核心記憶的建立日期排序，點選前往該角色記憶頁。沒有對外請求、改動資料或寫入記憶。記憶庫以頭像、姓名選角，保留檢視、篩選、刪除復原與設定。
- 角色使用標準標題與返回鍵，深色首字底板改深藍。現實橋新增按鈕與更多並排，四種建立流程沿用原處理。手記夾子改成銀白色。
- 使用上次提供的 Float Atelier 預覽作為音樂及日曆對照。本次訊息未另附可讀取的圖片。驗收支線只存測試畫面與說明，不合併。測試使用隔離資料，沒有連接真實帳號或付款。
- 截圖完成後再合入 #248，保留原有桌面、字型模式與轉場修正。這批驗收含 320／375／402 寬度的行程摘要，三者皆能看見完整起迄時間。另實測最近記憶可進入角色頁面、無效封面改讀 852 像素寬的本機天空圖。
- 合入 #248 後 33 項測試通過，涵蓋原始主線的用字、資料顯示、閱讀墨色、看板、搜尋、地圖、字型與頂欄顏色。


### 文字對比抽查

以較淡的內文色作為面板抽查基準，配對實際畫面中面板空白處的 7 × 7 中位色，按 WCAG 相對亮度計算。樣本涵蓋內文、輸入框與工具圖示。

|畫面|中心 x / y|前景|背景取樣|對比|
|---|---|---|---|---:|
|最近記憶・light|280 / 405|#505e76|#eaebef|5.50|
|最近記憶・dark|280 / 405|#c2cbdd|#273246|7.90|
|空書架・light|88 / 598|#505e76|#f2f3f7|5.91|
|空書架・dark|88 / 598|#c2cbdd|#232e42|8.36|
|日曆・light|86 / 260|#505e76|#f7f5f6|6.04|
|日曆・dark|86 / 260|#c2cbdd|#333a4d|6.95|
|播放器・light|318 / 515|#505e76|#dee3e9|5.08|
|播放器・dark|318 / 515|#d9e6f5|#1f2941|11.43|
|記憶庫・light|285 / 252|#505e76|#f8f7f3|6.11|
|記憶庫・dark|285 / 252|#c2cbdd|#343b4d|6.86|
|聊天室輸入框・light|120 / 815|#111111|#f0f0f0|16.57|
|聊天室輸入框・dark|120 / 815|#f1f6ff|#243853|10.97|
|聊天室工具・light|141 / 846|#333333|#f0f5fb|11.53|
|聊天室工具・dark|141 / 846|#d6e9ff|#0a1325|14.97|


---

# 首輪紀錄

下方為補修前的原始對照。請以頁首的補修驗收為準。

# 內建 App 驗收紀錄
截圖為 402 × 874 觸控模擬。點圖可看原尺寸。僅含隔離測試資料。


## 預覽比對

|畫面|Float Atelier|淺色|深色|
|---|---|---|---|
|音樂|![ref-music](ref-music.png)|![full-player-light](full-player-light.jpg)|![full-player-dark](full-player-dark.jpg)|
|日曆|![ref-calendar](ref-calendar.png)|![full-light-calendar](full-light-calendar.jpg)|![full-dark-calendar](full-dark-calendar.jpg)|

## 桌布、內容和主題

|畫面|有資料・淺|有資料・深|空白・淺|空白・深|人像・淺|人像・深|
|---|---|---|---|---|---|---|
|聊天|![full-light-chat](full-light-chat.jpg)|![full-dark-chat](full-dark-chat.jpg)|![empty-light-chat](empty-light-chat.jpg)|![empty-dark-chat](empty-dark-chat.jpg)|![photo-light-chat](photo-light-chat.jpg)|![photo-dark-chat](photo-dark-chat.jpg)|
|日曆|![full-light-calendar](full-light-calendar.jpg)|![full-dark-calendar](full-dark-calendar.jpg)|![empty-light-calendar](empty-light-calendar.jpg)|![empty-dark-calendar](empty-dark-calendar.jpg)|![photo-light-calendar](photo-light-calendar.jpg)|![photo-dark-calendar](photo-dark-calendar.jpg)|
|手記|![full-light-diary](full-light-diary.jpg)|![full-dark-diary](full-dark-diary.jpg)|![empty-light-diary](empty-light-diary.jpg)|![empty-dark-diary](empty-dark-diary.jpg)|![photo-light-diary](photo-light-diary.jpg)|![photo-dark-diary](photo-dark-diary.jpg)|
|音樂|![full-light-music](full-light-music.jpg)|![full-dark-music](full-dark-music.jpg)|![empty-light-music](empty-light-music.jpg)|![empty-dark-music](empty-dark-music.jpg)|![photo-light-music](photo-light-music.jpg)|![photo-dark-music](photo-dark-music.jpg)|
|閱讀|![full-light-reading](full-light-reading.jpg)|![full-dark-reading](full-dark-reading.jpg)|![empty-light-reading](empty-light-reading.jpg)|![empty-dark-reading](empty-dark-reading.jpg)|![photo-light-reading](photo-light-reading.jpg)|![photo-dark-reading](photo-dark-reading.jpg)|
|記帳|![full-light-ledger](full-light-ledger.jpg)|![full-dark-ledger](full-dark-ledger.jpg)|![empty-light-ledger](empty-light-ledger.jpg)|![empty-dark-ledger](empty-dark-ledger.jpg)|![photo-light-ledger](photo-light-ledger.jpg)|![photo-dark-ledger](photo-dark-ledger.jpg)|
|專注|![full-light-focus](full-light-focus.jpg)|![full-dark-focus](full-dark-focus.jpg)|![empty-light-focus](empty-light-focus.jpg)|![empty-dark-focus](empty-dark-focus.jpg)|![photo-light-focus](photo-light-focus.jpg)|![photo-dark-focus](photo-dark-focus.jpg)|
|角色|![full-light-characters](full-light-characters.jpg)|![full-dark-characters](full-dark-characters.jpg)|![empty-light-characters](empty-light-characters.jpg)|![empty-dark-characters](empty-dark-characters.jpg)|![photo-light-characters](photo-light-characters.jpg)|![photo-dark-characters](photo-dark-characters.jpg)|
|資源庫|![full-light-resources](full-light-resources.jpg)|![full-dark-resources](full-dark-resources.jpg)|![empty-light-resources](empty-light-resources.jpg)|![empty-dark-resources](empty-dark-resources.jpg)|![photo-light-resources](photo-light-resources.jpg)|![photo-dark-resources](photo-dark-resources.jpg)|
|應用市場|![full-light-appmarket](full-light-appmarket.jpg)|![full-dark-appmarket](full-dark-appmarket.jpg)|![empty-light-appmarket](empty-light-appmarket.jpg)|![empty-dark-appmarket](empty-dark-appmarket.jpg)|![photo-light-appmarket](photo-light-appmarket.jpg)|![photo-dark-appmarket](photo-dark-appmarket.jpg)|
|現實世界|![full-light-realworld](full-light-realworld.jpg)|![full-dark-realworld](full-dark-realworld.jpg)|![empty-light-realworld](empty-light-realworld.jpg)|![empty-dark-realworld](empty-dark-realworld.jpg)|![photo-light-realworld](photo-light-realworld.jpg)|![photo-dark-realworld](photo-dark-realworld.jpg)|
|iOS現實橋|![full-light-realitybridge](full-light-realitybridge.jpg)|![full-dark-realitybridge](full-dark-realitybridge.jpg)|![empty-light-realitybridge](empty-light-realitybridge.jpg)|![empty-dark-realitybridge](empty-dark-realitybridge.jpg)|![photo-light-realitybridge](photo-light-realitybridge.jpg)|![photo-dark-realitybridge](photo-dark-realitybridge.jpg)|
|設定|![full-light-settings](full-light-settings.jpg)|![full-dark-settings](full-dark-settings.jpg)|![empty-light-settings](empty-light-settings.jpg)|![empty-dark-settings](empty-dark-settings.jpg)|![photo-light-settings](photo-light-settings.jpg)|![photo-dark-settings](photo-dark-settings.jpg)|
|外觀|![full-light-theme](full-light-theme.jpg)|![full-dark-theme](full-dark-theme.jpg)|![empty-light-theme](empty-light-theme.jpg)|![empty-dark-theme](empty-dark-theme.jpg)|![photo-light-theme](photo-light-theme.jpg)|![photo-dark-theme](photo-dark-theme.jpg)|

## 入口與內頁

|畫面|淺色|深色|
|---|---|---|
|朋友圈|![full-feed-light](full-feed-light.jpg)|![full-feed-dark](full-feed-dark.jpg)|
|對話|![full-room-light](full-room-light.jpg)|![full-room-dark](full-room-dark.jpg)|
|行程|![full-schedule-light](full-schedule-light.jpg)|![full-schedule-dark](full-schedule-dark.jpg)|
|時間軸|![full-timeline-light](full-timeline-light.jpg)|![full-timeline-dark](full-timeline-dark.jpg)|
|手記內頁|![full-notebook-light](full-notebook-light.jpg)|![full-notebook-dark](full-notebook-dark.jpg)|
|日記詳情|![full-paper-light](full-paper-light.jpg)|![full-paper-dark](full-paper-dark.jpg)|
|書頁|![reader-light](reader-light.jpg)|![reader-dark](reader-dark.jpg)|
|角色檔案|![full-file-light](full-file-light.jpg)|![full-file-dark](full-file-dark.jpg)|
|流水選單|![full-options-light](full-options-light.jpg)|![full-options-dark](full-options-dark.jpg)|
|資料管理|![full-data-light](full-data-light.jpg)|![full-data-dark](full-data-dark.jpg)|
|記憶庫|![full-memory-light](full-memory-light.jpg)|![full-memory-dark](full-memory-dark.jpg)|
|短期記憶|![full-mem-detail-light](full-mem-detail-light.jpg)|![full-mem-detail-dark](full-mem-detail-dark.jpg)|
|長期記憶|![full-longterm-light](full-longterm-light.jpg)|![full-longterm-dark](full-longterm-dark.jpg)|
|換圖|![full-icons-light](full-icons-light.jpg)|![full-icons-dark](full-icons-dark.jpg)|
|換圖操作|![full-change-light](full-change-light.jpg)|![full-change-dark](full-change-dark.jpg)|
|播放頁|![full-player-light](full-player-light.jpg)|![full-player-dark](full-player-dark.jpg)|

### 音樂小窗

![full-mini](full-mini.jpg)

## 動效連續畫格

|畫面|前段|中段|後段|
|---|---|---|---|
|日曆|![calendar-0](calendar-0.jpg)|![calendar-1](calendar-1.jpg)|![calendar-2](calendar-2.jpg)|
|手記|![diary-0](diary-0.jpg)|![diary-1](diary-1.jpg)|![diary-2](diary-2.jpg)|
|音樂|![music-0](music-0.jpg)|![music-1](music-1.jpg)|![music-2](music-2.jpg)|
|閱讀|![reading-0](reading-0.jpg)|![reading-1](reading-1.jpg)|![reading-2](reading-2.jpg)|
|記帳|![ledger-0](ledger-0.jpg)|![ledger-1](ledger-1.jpg)|![ledger-2](ledger-2.jpg)|
|專注|![focus-0](focus-0.jpg)|![focus-1](focus-1.jpg)|![focus-2](focus-2.jpg)|

## 改版前後

|畫面|原淺色|新淺色|原深色|新深色|
|---|---|---|---|---|
|聊天|![old-full-light-chat](old-full-light-chat.jpg)|![full-light-chat](full-light-chat.jpg)|![old-full-dark-chat](old-full-dark-chat.jpg)|![full-dark-chat](full-dark-chat.jpg)|
|日曆|![old-full-light-calendar](old-full-light-calendar.jpg)|![full-light-calendar](full-light-calendar.jpg)|![old-full-dark-calendar](old-full-dark-calendar.jpg)|![full-dark-calendar](full-dark-calendar.jpg)|
|手記|![old-full-light-diary](old-full-light-diary.jpg)|![full-light-diary](full-light-diary.jpg)|![old-full-dark-diary](old-full-dark-diary.jpg)|![full-dark-diary](full-dark-diary.jpg)|
|音樂|![old-full-light-music](old-full-light-music.jpg)|![full-light-music](full-light-music.jpg)|![old-full-dark-music](old-full-dark-music.jpg)|![full-dark-music](full-dark-music.jpg)|
|閱讀|![old-full-light-reading](old-full-light-reading.jpg)|![full-light-reading](full-light-reading.jpg)|![old-full-dark-reading](old-full-dark-reading.jpg)|![full-dark-reading](full-dark-reading.jpg)|
|記帳|![old-full-light-ledger](old-full-light-ledger.jpg)|![full-light-ledger](full-light-ledger.jpg)|![old-full-dark-ledger](old-full-dark-ledger.jpg)|![full-dark-ledger](full-dark-ledger.jpg)|
|專注|![old-full-light-focus](old-full-light-focus.jpg)|![full-light-focus](full-light-focus.jpg)|![old-full-dark-focus](old-full-dark-focus.jpg)|![full-dark-focus](full-dark-focus.jpg)|
|角色|![old-full-light-characters](old-full-light-characters.jpg)|![full-light-characters](full-light-characters.jpg)|![old-full-dark-characters](old-full-dark-characters.jpg)|![full-dark-characters](full-dark-characters.jpg)|
|資源庫|![old-full-light-resources](old-full-light-resources.jpg)|![full-light-resources](full-light-resources.jpg)|![old-full-dark-resources](old-full-dark-resources.jpg)|![full-dark-resources](full-dark-resources.jpg)|
|應用市場|![old-full-light-appmarket](old-full-light-appmarket.jpg)|![full-light-appmarket](full-light-appmarket.jpg)|![old-full-dark-appmarket](old-full-dark-appmarket.jpg)|![full-dark-appmarket](full-dark-appmarket.jpg)|
|現實世界|![old-full-light-realworld](old-full-light-realworld.jpg)|![full-light-realworld](full-light-realworld.jpg)|![old-full-dark-realworld](old-full-dark-realworld.jpg)|![full-dark-realworld](full-dark-realworld.jpg)|
|iOS現實橋|![old-full-light-realitybridge](old-full-light-realitybridge.jpg)|![full-light-realitybridge](full-light-realitybridge.jpg)|![old-full-dark-realitybridge](old-full-dark-realitybridge.jpg)|![full-dark-realitybridge](full-dark-realitybridge.jpg)|
|設定|![old-full-light-settings](old-full-light-settings.jpg)|![full-light-settings](full-light-settings.jpg)|![old-full-dark-settings](old-full-dark-settings.jpg)|![full-dark-settings](full-dark-settings.jpg)|
|外觀|![old-full-light-theme](old-full-light-theme.jpg)|![full-light-theme](full-light-theme.jpg)|![old-full-dark-theme](old-full-dark-theme.jpg)|![full-dark-theme](full-dark-theme.jpg)|

## 首頁可操作項目
以下由 DOM 擷取按鈕文字、無障礙名稱或無文字按鈕的元素識別。重複項目合併，內頁入口另見逐項盤點。

### 聊天
- 原版　返回、新增、全部、私聊、群聊、AI助手 AI 隨時待命~ 角色卡、預設、世界書、正則、CSS，你說了算、夏以晝 07:05 你睡了嗎 1、沈星回 07:05 剛回到家。 1、訊息、聯絡人、朋友圈、主頁
- 改版　返回、新增、全部、私聊、群聊、AI助手 AI 隨時待命~ 角色卡、預設、世界書、正則、CSS，你說了算、夏以晝 07:23 你睡了嗎、沈星回 07:23 剛回到家。 1、訊息、聯絡人、朋友圈、主頁

### 日曆
- 原版　返回桌面、主題與自定義、我、夏以晝、沈星回、新增日程、12月1日、12月2日、12月3日、12月4日、12月5日、12月6日、12月7日、12月8日、12月9日、12月10日、12月11日、12月12日、12月13日、12月14日、12月15日、12月16日、12月17日、12月18日、12月19日、12月20日、12月21日、12月22日、12月23日、12月24日、12月25日，行憲紀念日、12月26日，連假、12月27日，連假、12月28日、12月29日、12月30日、12月31日、上個月、下個月、時間軸、經期來了、經期走了、今天、新增事項
- 改版　返回桌面、主題與自定義、我、夏以晝、沈星回、新增日程、12月1日、12月2日、12月3日、12月4日、12月5日、12月6日、12月7日、12月8日、12月9日、12月10日、12月11日、12月12日、12月13日、12月14日、12月15日、12月16日、12月17日、12月18日、12月19日、12月20日、12月21日、12月22日、12月23日、12月24日、12月25日，行憲紀念日、12月26日，連假、12月27日，連假、12月28日、12月29日、12月30日、12月31日、上個月、下個月、時間軸、經期來了、經期走了、今天、新增事項

### 手記
- 原版　返回、日記字型設定、日記設定、定時未開啟、最新一頁 2026.12.25 冬天的傍晚 今天天氣好，沿著河走回家。 沈星回 翻開、沈星回 的日記本 1 篇 2026.12.25、夏以晝 的日記本 1 篇 2026.12.25、讓TA寫
- 改版　返回、日記字型設定、日記設定、定時未開啟、最新一頁 2026.12.25 冬天的傍晚 今天天氣好，沿著河走回家。 沈星回 翻開、沈星回 的日記本 1 篇 2026.12.25、夏以晝 的日記本 1 篇 2026.12.25、讓TA寫

### 音樂
- 原版　返回、設定、播放《Bell》、Bell、刪除《Bell》、Chime、刪除《Chime》、自訂樣式、新增本地音樂、本地
- 改版　返回、自訂樣式、設定、播放《Bell》、Bell、刪除《Bell》、Chime、刪除《Chime》、新增本地音樂

### 閱讀
- 原版　返回、閱讀設定、閱讀外觀、匯入書籍、海邊的日子 海邊的日子 TXT 2章 閱讀進度 30% 第1/2章、刪除《海邊的日子》、沉思錄 沉思錄 TXT 2章 未開始閱讀、刪除《沉思錄》、薄霧 薄霧 TXT 2章 未開始閱讀、刪除《薄霧》、夜航 夜航 TXT 2章 未開始閱讀、刪除《夜航》
- 改版　返回、閱讀設定、閱讀外觀、匯入書籍、海邊的日子 海邊的日子 TXT 2章 閱讀進度 25% 第1章 · 1/2、刪除《海邊的日子》、沉思錄 沉思錄 TXT 2章 未開始閱讀、刪除《沉思錄》、薄霧 薄霧 TXT 2章 未開始閱讀、刪除《薄霧》、夜航 夜航 TXT 2章 未開始閱讀、刪除《夜航》

### 記帳
- 原版　返回、上個月、下個月、已存、花出去、收進來、餐飲、交通、購物、娛樂、生活、其他、記一筆、請 TA 說說這個月、刪除
- 改版　返回、上個月、下個月、已存、花出去、收進來、餐飲、交通、購物、娛樂、生活、其他、記一筆、請 TA 說說這個月、button.ledger-del

### 專注
- 原版　返回、15 分鐘、25 分鐘、50 分鐘、開始
- 改版　返回、15 分鐘、25 分鐘、50 分鐘、開始

### 角色
- 原版　返回桌面、恢復視角、編輯排版、點按編輯這份卷宗、新建世界、夏 夏以晝、沈 沈星回、轉移世界、IMPORT、CREATE、NPC
- 改版　返回桌面、恢復視角、編輯排版、點按編輯這份卷宗、新建世界、夏 夏以晝、沈 沈星回、轉移世界、匯入、建立、NPC

### 資源庫
- 原版　返回、記憶庫 角色記憶檔案、漫卷資源 場景與角色立繪
- 改版　返回、記憶庫 角色記憶檔案、漫卷資源 場景與角色立繪

### 應用市場
- 原版　返回桌面、重新整理應用市場、發現、已安裝、創作
- 改版　返回桌面、重新整理應用市場、發現、已安裝、創作、聯機廣場 詳情、聯機廣場 v1.1.0 未知大小 聯機能力官方示例：和其他真實使用者開房間即時聊天，、獲取

### 現實世界
- 原版　返回、時間感知、定位、天氣、節假日、夏以晝 預設、沈星回 預設、iOS 現實橋 用 iPhone 捷徑把手機上的資料送進來 ›
- 改版　返回、時間感知、定位、天氣、節假日、夏以晝 預設、沈星回 預設、iOS 現實橋 用 iPhone 捷徑把手機上的資料送進來 ›

### iOS現實橋
- 原版　返回桌面、橋接設定、新建聯動、自動聯動、快捷動作、主動查詢、螢幕速聊、設定與聯動、接收歷史
- 改版　返回桌面、橋接設定、新建聯動、自動聯動、快捷動作、主動查詢、螢幕速聊、設定與聯動、接收歷史

### 設定
- 原版　返回、API 設定 聊天用的模型 QA、API 套用規則 哪個角色、哪個 App 用哪組 API 與預設、語音 API 語音合成、影像生成 API 模型、參考圖與提示詞、使用者身份 個人資訊、預設 提示詞組合 1 組、世界書 世界觀設定、正則規則 自動替換文字、現實世界 時間、所在地、天氣、節假日、作息、聊天工具箱 外部工具呼叫、角色電腦 雲端小電腦（自部署）、通知 提示音、離線推送、後台保活 被擋住、快捷操作、貼邊半透明收攏模式、跟主題、放一張小圖、低調、一般、清楚、資料管理 備份、匯入與清理空間、雲服務部署 備份 / 微信 / 推送一站配置、提示詞檢視器、關於與宣告 版本與協議
- 改版　返回、API 設定 聊天用的模型 QA、API 套用規則 哪個角色、哪個 App 用哪組 API 與預設、語音 API 語音合成、影像生成 API 模型、參考圖與提示詞、使用者身份 個人資訊、預設 提示詞組合 1 組、世界書 世界觀設定、正則規則 自動替換文字、現實世界 時間、所在地、天氣、節假日、作息、聊天工具箱 外部工具呼叫、角色電腦 雲端小電腦（自部署）、通知 提示音、離線推送、後台保活 被擋住、快捷操作、貼邊半透明收攏模式、跟主題、放一張小圖、低調、一般、清楚、資料管理 備份、匯入與清理空間、雲服務部署 備份 / 微信 / 推送一站配置、提示詞檢視器、關於與宣告 版本與協議

### 外觀
- 原版　返回、Float 桌面裝扮 細線 · 無底板、主題色 調色盤預設、桌布 桌面背景、圖示 應用圖示、桌面元件 小元件、文字與介面、主題預設 儲存、切換與管理、CSS 變數 自定義全域樣式變數、主題匯入 / 匯出 備份與遷移、恢復預設 重置外觀
- 改版　返回、Float 桌面裝扮 細線 · 無底板、主題色 調色盤預設、桌布 桌面背景、圖示 應用圖示、桌面元件 小元件、文字與介面、主題預設 儲存、切換與管理、CSS 變數 自定義全域樣式變數、主題匯入 / 匯出 備份與遷移、恢復預設 重置外觀


## 本次範圍

從已包含 #240 的 main 開始，合入 #243、#244。三處衝突的處理方式如下。

- 閱讀保留 main 判斷預設墨色與自訂背景的實作。翻頁層跟正文共用定位，修正跳頁時上下錯位。
- 角色保留首字文字層，底色改天藍，只有尚未擺放的照片使用整齊格距。手動排過的照片保留座標，仍可用整理看板。
- 現實橋保留反白文字、警示色與深色描邊，套用共用色票。畫面以「捷徑」稱呼，沒有改工具參數說明。

## 入口盤點

|App|原有按鈕與入口|改版後位置與行為|
|---|---|---|
|聊天|搜尋、全部／私聊／群聊、加號、身分、訊息、聯絡人、朋友圈、主頁、對話資訊、心聲、紅包、轉帳、代付、位置|原位置，朋友圈空白時新增發文按鈕。訊息、已讀、時間和輸入區位置維持原樣|
|日曆|角色、上一月、下一月、今天、日期、農曆、節日、行程點、當日行程、經期、時間軸、天數、調色盤、新增與角色選單|角色橫排、摘要單列，點日期仍看當日行程，新增鈕旁留空。時間軸空白時直接新增。霧紫等既有名稱和 ID 保留|
|手記|上傳字型、更多、最新一篇、日記本、定時、讓 TA 寫、開啟、刪除|頂欄、書架和內頁保持可達。寫作縮成橫向按鈕，書本以姓名與日期區分|
|音樂|本地清單、上傳、樣式、設定、推薦、搜尋、我的、刪歌、播放、暫停、上下首、模式、歌手、歌詞、喜歡、評論、分享、佇列、聊天小窗|樣式移到頂欄。空清單用「加入音樂」，有曲目保留加號。只在單一「本地」時省略切換列。唱盤切換改滿版／相框封面，沿用偏好值。音樂進度條的 JSX、樣式與拖動事件保持原樣|
|閱讀|搜尋、匯入、閱讀設定、閱讀外觀、最近閱讀、藏書、刪除、目錄、翻頁、批註與討論|頂欄功能保留，最近閱讀放大，其他書雙欄排列。討論窗擺正|
|記帳|月份、預算與儲存、收支切換、分類、金額、備註、日期、記一筆、統計、月底回顧、流水、刪除、更多|花了多少置頂，表單合併。流水右側「•••」展開刪除，再按原有確認|
|專注|時長、陪伴角色、開始、休息、暫停／繼續、結束、七日統計|保留錶盤和操作區，切換分鐘時刻度旋轉，統計在下方|
|角色|世界、匯入、建立、NPC、整理、拖放、照片牆、關係、檔案、編輯、儲存、取消、匯出圖片／JSON、刪除|照片牆與檔案原入口，按鈕中文化，無圖用首字|
|資源庫|記憶庫、漫卷資源、角色、篩選、更多、短期、共享事件、長期、核心、常駐認知、新增、清除、多選|兩個大入口，記憶保留分類和工具，縮減垂直空間。新增為主操作，清除為次操作|
|應用市場|重新整理、發現、已安裝、創作、搜尋、詳情、安裝、開啟、管理、匯入|原分頁，列表用大圖示、兩行摘要與小按鈕，可在詳情閱讀完整說明|
|現實世界|時間感知、城市、虛擬地名、時區、作息、定位、天氣、節假日、角色與匯入|首區以裝置時間及原有地點、天氣快取顯示此刻，設定保留在下方，不新增網路要求|
|iOS 現實橋|更多、同步、紀錄、清除、自動聯動、快捷動作、主動查詢、螢幕速聊、新建、設定、測試|標題移到頂欄，分頁、加號、底欄與精靈保留|
|設定|模型與 API、套用規則、語音、生圖、身分、預設、世界書、正則、工具、資料管理、匯出／匯入及原有子頁|原分組與連結，測試採次按鈕，匯入失敗提示與刪除確認分色。圖例換行顯示|
|主題／外觀|桌面裝扮、主題色、桌布、圖示、元件、文字與介面、狀態列、主題預設、CSS、匯入匯出、重設|兩入口共用原有設定。換圖先點圖示，再上傳或貼網址並套用，已換圖示可還原。Dock 與全部還原保留|

## 驗收方式

- 402 × 874 Chromium 觸控模擬，以獨立瀏覽器資料庫建立有資料與空白情境。使用專案 QA 角色、行程、裝置鈴聲、內附聯機廣場資訊與桌布，沒有寫入正式資料。人物桌布經換圖介面上傳，第二套藍綠色票在測試環境套用。
- 這次訊息只有文字附件，左右對照採先前提供的 Float Atelier 網站預覽。保留正式版才有的線圈、農曆、時間軸、波形和分享等功能。動效取樣使用實際瀏覽器動畫時間軸。
- 入口盤點包含 JSX 和 CSS 差異比對與手機操作抽查。未使用真實帳密連外、付款或執行刪除。未在 iPhone 實機驗證。
- npm run check:tw、npm run build。另跑 tsc --noEmit 比對結果，原有的閱讀匯入 footnotes、checkphone-engine 與 tool-executor 診斷未在此 UI 分支更動。
- 合入主線後另跑閱讀預設墨色測試，通過。截圖附色相統計，音樂無封面時採用內建桌布，另列去除該圖的比例。

## 色相取樣

使用原尺寸 JPG，色相 245–335°、飽和度及明度至少 15%。數值為全畫面像素比例。音樂空白與無封面採用內建暮色桌布，下表另計扣掉該張天空圖範圍的結果。換圖面板下方 y476–759 為桌布與桌面圖示，亦另計扣除該處的結果。

|畫面|原值|扣掉桌布圖|
|---|---:|---:|
|full-dark-calendar.jpg|0.248%|0.248%|
|empty-dark-calendar.jpg|0.248%|0.248%|
|full-timeline-dark.jpg|0.246%|0.246%|
|photo-dark-calendar.jpg|0.242%|0.242%|
|calendar-2.jpg|0.198%|0.198%|
|calendar-1.jpg|0.198%|0.198%|
|full-timeline-light.jpg|0.190%|0.190%|
|calendar-0.jpg|0.187%|0.187%|
|full-light-calendar.jpg|0.175%|0.175%|
|empty-light-calendar.jpg|0.175%|0.175%|
|photo-light-calendar.jpg|0.167%|0.167%|
|full-mini.jpg|0.149%|0.149%|
|full-change-light.jpg|2.516%|0.091%|
|full-icons-light.jpg|2.519%|0.086%|
|full-mem-detail-dark.jpg|0.085%|0.085%|
|music-1.jpg|0.939%|0.075%|
|photo-dark-music.jpg|0.075%|0.075%|
|full-dark-music.jpg|0.066%|0.066%|
|full-dark-characters.jpg|0.043%|0.043%|
|photo-dark-characters.jpg|0.043%|0.043%|
|full-light-appmarket.jpg|0.032%|0.032%|
|empty-dark-music.jpg|3.004%|0.031%|
|photo-dark-appmarket.jpg|0.031%|0.031%|
|photo-light-appmarket.jpg|0.028%|0.028%|
|full-player-light.jpg|3.036%|0.027%|
|full-dark-appmarket.jpg|0.026%|0.026%|
|full-player-dark.jpg|3.017%|0.024%|
|full-feed-light.jpg|0.019%|0.019%|
|empty-light-music.jpg|2.991%|0.019%|
|empty-dark-chat.jpg|0.019%|0.019%|
|full-dark-realitybridge.jpg|0.017%|0.017%|
|empty-dark-realitybridge.jpg|0.017%|0.017%|
|photo-dark-realitybridge.jpg|0.014%|0.014%|
|full-light-characters.jpg|0.013%|0.013%|
|photo-light-characters.jpg|0.013%|0.013%|
|full-light-chat.jpg|0.012%|0.012%|
|full-dark-theme.jpg|0.012%|0.012%|
|empty-dark-theme.jpg|0.012%|0.012%|
|empty-dark-diary.jpg|0.012%|0.012%|
|full-dark-chat.jpg|0.011%|0.011%|
|empty-light-chat.jpg|0.011%|0.011%|
|music-2.jpg|2.840%|0.009%|
|full-paper-light.jpg|0.009%|0.009%|
|full-light-ledger.jpg|0.009%|0.009%|
|photo-dark-focus.jpg|0.009%|0.009%|
|ledger-2.jpg|0.008%|0.008%|
|ledger-1.jpg|0.008%|0.008%|
|photo-dark-chat.jpg|0.008%|0.008%|
|photo-light-chat.jpg|0.007%|0.007%|
|full-notebook-light.jpg|0.006%|0.006%|
|full-schedule-dark.jpg|0.005%|0.005%|
|ledger-0.jpg|0.005%|0.005%|
|full-light-focus.jpg|0.004%|0.004%|
|focus-0.jpg|0.004%|0.004%|
|photo-dark-theme.jpg|0.003%|0.003%|
|full-memory-dark.jpg|0.003%|0.003%|
|focus-2.jpg|0.003%|0.003%|
|focus-1.jpg|0.003%|0.003%|
|empty-light-focus.jpg|0.003%|0.003%|
|photo-light-focus.jpg|0.003%|0.003%|
|photo-dark-realworld.jpg|0.003%|0.003%|
|diary-2.jpg|0.003%|0.003%|
|diary-1.jpg|0.003%|0.003%|
|full-dark-diary.jpg|0.002%|0.002%|
|photo-dark-diary.jpg|0.002%|0.002%|
|full-longterm-light.jpg|0.002%|0.002%|
|empty-dark-focus.jpg|0.002%|0.002%|
|full-light-diary.jpg|0.002%|0.002%|
|photo-dark-ledger.jpg|0.001%|0.001%|
|empty-light-diary.jpg|0.001%|0.001%|
|full-schedule-light.jpg|0.001%|0.001%|
|full-options-light.jpg|0.001%|0.001%|
|full-dark-reading.jpg|0.001%|0.001%|
|full-dark-focus.jpg|0.001%|0.001%|
|photo-light-diary.jpg|0.001%|0.001%|
|full-light-theme.jpg|0.001%|0.001%|
|full-icons-dark.jpg|0.001%|0.001%|
|full-data-light.jpg|0.001%|0.001%|
|full-data-dark.jpg|0.001%|0.001%|
|full-change-dark.jpg|0.001%|0.001%|
|empty-light-theme.jpg|0.001%|0.001%|
|empty-dark-characters.jpg|0.001%|0.001%|
|photo-dark-resources.jpg|0.000%|0.000%|
|photo-dark-reading.jpg|0.000%|0.000%|
|full-light-settings.jpg|0.000%|0.000%|
|empty-light-settings.jpg|0.000%|0.000%|
|reading-2.jpg|0.000%|0.000%|
|reading-1.jpg|0.000%|0.000%|
|reading-0.jpg|0.000%|0.000%|
|reader-light.jpg|0.000%|0.000%|
|reader-dark.jpg|0.000%|0.000%|
|photo-light-theme.jpg|0.000%|0.000%|
|photo-light-settings.jpg|0.000%|0.000%|
|photo-light-resources.jpg|0.000%|0.000%|
|photo-light-realworld.jpg|0.000%|0.000%|
|photo-light-realitybridge.jpg|0.000%|0.000%|
|photo-light-reading.jpg|0.000%|0.000%|
|photo-light-music.jpg|0.000%|0.000%|
|photo-light-ledger.jpg|0.000%|0.000%|
|photo-dark-settings.jpg|0.000%|0.000%|
|music-0.jpg|0.000%|0.000%|
|full-room-light.jpg|0.000%|0.000%|
|full-room-dark.jpg|0.000%|0.000%|
|full-paper-dark.jpg|0.000%|0.000%|
|full-options-dark.jpg|0.000%|0.000%|
|full-notebook-dark.jpg|0.000%|0.000%|
|full-memory-light.jpg|0.000%|0.000%|
|full-mem-detail-light.jpg|0.000%|0.000%|
|full-longterm-dark.jpg|0.000%|0.000%|
|full-light-resources.jpg|0.000%|0.000%|
|full-light-realworld.jpg|0.000%|0.000%|
|full-light-realitybridge.jpg|0.000%|0.000%|
|full-light-reading.jpg|0.000%|0.000%|
|full-light-music.jpg|0.000%|0.000%|
|full-file-light.jpg|0.000%|0.000%|
|full-file-dark.jpg|0.000%|0.000%|
|full-feed-dark.jpg|0.000%|0.000%|
|full-dark-settings.jpg|0.000%|0.000%|
|full-dark-resources.jpg|0.000%|0.000%|
|full-dark-realworld.jpg|0.000%|0.000%|
|full-dark-ledger.jpg|0.000%|0.000%|
|empty-light-resources.jpg|0.000%|0.000%|
|empty-light-realworld.jpg|0.000%|0.000%|
|empty-light-realitybridge.jpg|0.000%|0.000%|
|empty-light-reading.jpg|0.000%|0.000%|
|empty-light-ledger.jpg|0.000%|0.000%|
|empty-light-characters.jpg|0.000%|0.000%|
|empty-light-appmarket.jpg|0.000%|0.000%|
|empty-dark-settings.jpg|0.000%|0.000%|
|empty-dark-resources.jpg|0.000%|0.000%|
|empty-dark-realworld.jpg|0.000%|0.000%|
|empty-dark-reading.jpg|0.000%|0.000%|
|empty-dark-ledger.jpg|0.000%|0.000%|
|empty-dark-appmarket.jpg|0.000%|0.000%|
|diary-0.jpg|0.000%|0.000%|

## 合入 #245 後複測

以下為合入主線後重新操作的畫面。色相量測同上，兩欄皆為全圖原值。

|畫面|淺色|深色|淺色比例|深色比例|
|---|---|---|---:|---:|
|角色看板|![角色看板 light](merge-full-light-characters.jpg)|![角色看板 dark](merge-full-dark-characters.jpg)|0.012%|0.046%|
|日曆|![日曆 light](merge-full-light-calendar.jpg)|![日曆 dark](merge-full-dark-calendar.jpg)|0.175%|0.248%|
|現實世界|![現實世界 light](merge-full-light-realworld.jpg)|![現實世界 dark](merge-full-dark-realworld.jpg)|0.000%|0.000%|
|聊天|![聊天 light](merge-full-light-chat.jpg)|![聊天 dark](merge-full-dark-chat.jpg)|0.015%|0.011%|
|朋友圈|![朋友圈 light](merge-full-feed-light.jpg)|![朋友圈 dark](merge-full-feed-dark.jpg)|0.015%|0.000%|
|對話|![對話 light](merge-full-room-light.jpg)|![對話 dark](merge-full-room-dark.jpg)|0.000%|0.000%|
