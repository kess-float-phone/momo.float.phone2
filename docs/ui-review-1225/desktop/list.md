# 桌面／資源庫／外觀／外殼（desktop）

伺服器 main@512dcf1，402×874，2026-12-25。檔名省略 `-light`／`-dark`；沒特別寫就是淺深都有。程式位置以 float-ui 為準。

**先看這條，會影響所有人的截圖**：正式版 CSS 打包後，很多規則只剩 `-webkit-backdrop-filter`，沒有前綴的那行被丟掉（數到 244 行有前綴、85 行沒前綴）。所以 Android／電腦 Chrome 的玻璃沒有模糊，後面的字會透出來；iPhone Safari 吃有前綴的寫法，應該正常。我把 CSS 換成沒前綴再拍一次，模糊就回來了（`blur-as-iphone-*`）。沒有真的用 iPhone 驗過。

## 問題

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 桌面 | 收到信（信封、讀信、回信） | 淺色的「打開」「收進時光信」按鈕字是深色壓在藍底，幾乎看不見。信在 `.phone-shell` 外面，拿不到 `--c-on-active` | home-letter-envelope-light、home-letter-reader-light、home-letter-reader-reply-light；styles/motion.css:18、desktop-shell.tsx:4253 | 錯誤 | 高 |
| 桌面 | 收到信（深色） | 遮罩用文字色調的，深色時整個桌面蒙一層白霧，應該壓暗 | home-letter-envelope-dark；styles/chat.css:8333 | 錯誤 | 高 |
| 桌面 | 編輯模式第一列元件 | 刪除的 ✕ 被「完成」蓋住，按下去是離開編輯，第一列滿寬的元件刪不掉（要先往下搬） | home-edit、home-edit-page2、home-widget-delete-row1；desktop-shell.tsx:4595-4663 | 錯誤 | 高 |
| 外觀 | 主題預設 → 刪除 | 「刪除主題預設？」開在預設視窗的後面，看不到也按不到，畫面只是變更暗；要先關掉預設視窗才出現 | theme-presets-delete、theme-presets-delete-after-close；phone-theme-app.tsx:688（沒有 portal） | 錯誤 | 高 |
| 外觀 | 圖示（淺色） | 圖示是白色放在近白的格子上，整頁看不見圖示 | theme-icons-light、theme-icons-bottom-light；icon-glyph.tsx:155 用 `--c-desktop-icon`、widgets.css:1728 | 錯誤 | 高 |
| 外觀 | 圖示（深色） | 「圖床 URL」輸入框是淺灰底，提示字和輸入的字都是白的，看不清楚 | theme-icons-dark、theme-icons-url-error-dark；phone-theme-app.tsx:1443 行內樣式 | 錯誤 | 高 |
| 外觀 | 桌面元件 → 建立新元件（深色） | 沒有深色版：灰白大塊、白底格線；「儲存」「選擇圖片」「新增槽位」白底白字看不見，沙盒說明文字也看不見 | theme-widgets-studio-dark、theme-widgets-studio-filled-dark、theme-widgets-studio-code-dark；diy-widget-editor.tsx:171、243、257 | 錯誤 | 高 |
| 外觀 | CSS 變數 → 儲存方案（深色） | 「儲存」白底白字看不見；視窗跟背景同色，沒有邊界 | theme-css-save-dialog-dark、theme-css-save-dialog-filled-dark、theme-css-load-dialog-dark | 錯誤 | 高 |
| 桌面 | 裝扮面板（深色） | 整塊還是淺色，標題「個性化裝扮」和圖示變白字看不見 | home-customizer-icons-dark、home-customizer-widgets-dark、home-customizer-global-dark；desktop-customizer.tsx | 錯誤 | 高 |
| 外殼 | 打開 App | 沒有轉場，直接切過去；聊天第一格頭像還是空的。只有查手機裡的模組有 `motion-app-open` | shell-open-close-swipe-frames（上排前 3 格）；styles/motion.css:295 | 動效 | 高 |
| 外殼 | 關閉 App | 先閃一整片白（深色閃黑），桌布再用 220ms 淡回來。桌布在開 App 時被設透明，回來才補 | shell-open-close-swipe-frames（上排第 4 格起）；styles/phone-shell.css:994 | 動效 | 高 |
| 全台 | 玻璃沒有模糊（非 iPhone） | 快捷操作、資料夾、頂部訊息、記憶庫底欄都直接透出後面的字，疊在一起。原因見上 | shell-floatball-open、home-folder-5apps-light、shell-message-notice、resources-memory-long；對照 blur-as-iphone-* | 錯誤 | 高（iPhone 不確定） |
| 資源庫 | 記憶庫底部分頁 | 底欄太透，清單的字從分頁名稱底下穿過去；底欄離底 40px，下面還露一截清單 | resources-memory-long、resources-memory-cognition；memory-bank-page.tsx:1448 | 錯誤 | 高（iPhone 可能較輕） |
| 外觀 | 圖示 | 少了第 4 頁 9 個 App（熱點、脆、現實世界、專注、記帳、背單字、時光信、攻略本、夢境劇場），不能換圖 | theme-icons-bottom；phone-theme-app.tsx:1213 沒放 `PAGE_4_DEFAULT` | 錯誤 | 中 |
| 外觀 | 桌面元件的說明 | 寫「長按手機桌面的空白處」可以加元件，實際長按空白沒反應，要長按圖示或元件 | theme-widgets；phone-theme-app.tsx:1923、desktop-shell.tsx:3490 | 錯誤 | 中 |
| 外觀 | 主題預設、匯入匯出 | 多一顆「保存」按鈕，按了只是關掉，會以為沒存到；用詞也跟「儲存」不一致 | theme-presets-dialog、theme-transfer-dialog；ui/modal.tsx:62 預設字、phone-theme-app.tsx:607 | 錯誤 | 中 |
| 外觀 | 文字縮放 150%（深色） | 桌面大時鐘被切掉：日期切上緣，數字切左右 | home-150-dark；淺色也超出格子、壓到「widgets」 | 錯誤 | 中 |
| 外觀 | 主題色（深色） | 色塊顯示的是淺色預設值，不是現在的顏色 | theme-palette-dark；phone-theme-app.tsx:829 | 錯誤 | 中 |
| 桌面 | 新增元件（深色） | 元件名稱幾乎看不見；沒選的分頁是白底，比選中的還顯眼 | home-widget-picker-dark、home-widgets-standard-all-dark | 錯誤 | 中 |
| 桌面 | 新增元件（淺色） | 極簡大時鐘是白字放白底，看不到；其他元件白字配淺灰紫，對比偏低；自由藝術的名稱是淺橘字 `#ffc89c`，看不清楚 | home-widgets-standard-all-light、home-widgets-free-all-light；desktop-shell.tsx:5046 | 錯誤 | 中 |
| 桌面 | 自由藝術（深色） | 相機取景框、側滑條、寬幅、立式、個人空間、音樂磁帶裡的黑字黑線直接消失在深色底；橫向膠帶的字變成白底色塊 | home-widgets-free-all-dark | 錯誤 | 中 |
| 桌面 | 裝扮 → 圖示 URL 清單 | 前面的小圖示是白色放淺灰底，看不見 | home-customizer-icon-urls；desktop-customizer.tsx | 錯誤 | 中 |
| 桌面 | 編輯模式上方按鈕 | 新增／裝扮／完成壓在第一列圖示和元件上 | home-edit、home-edit-page2、home-edit-page4 | 錯誤 | 中 |
| 桌面 | 天氣元件 | 寫死的假資料：今天是週五卻顯示 Monday、-00、11.08；度數符號跑到數字中間 | home-page3 | 錯誤 | 中 |
| 桌面 | 每個元件下方 | 都寫「widgets」，不是名稱，看起來像沒做完；g 的下緣也被切掉 | home-page1～3；widget-renderer.tsx:69 | 美感 | 中 |
| 桌面 | 我的空間 | 固定顯示 @OLD ORANGE、23876、4598、9999+，不像自己的 | home-page2；widget-renderer.tsx:785 | 美感 | 中 |
| 桌面 | 在場摘錄翻頁 | 中文引言是斜體 | home-widget-flipped；styles/widgets.css:797 | 錯誤 | 中 |
| 桌面 | 四宮圖 | 「朝雲暮雨」是斜體（看起來是圖案內的字） | home-widgets-free-all | 美感 | 低 |
| 外殼 | 頂部提示 | 剛好蓋住頁面標題和返回鍵旁邊，底半透明，標題的字從底下透出來；深色也是白的 | theme-palette-apply-notice、resources-memory-summarizing、resources-memory-set-digest；styles/phone-shell.css:1003 | 錯誤 | 中 |
| 外殼 | 頂部提示（編輯桌面） | 蓋住「新增／裝扮／完成」 | home-widget-no-space | 錯誤 | 低 |
| 外殼 | 頂部標題列 | 上面一整條純白，和下面淡紫底一刀切開；深色是純黑接深藍黑，像色條。外觀、資源庫、設定都是 | theme-menu、resources-home、shell-floatball-in-app | 美感 | 中 |
| 資源庫 | 記憶篩選、狀態標籤（深色） | `#5b4ddb` 字配深底，看不清楚 | resources-memory-long-dark、resources-memory-set-sources-dark；styles/components.css:6113 | 錯誤 | 中 |
| 資源庫 | 長期／核心（深色） | 「新增」是黑底融進背景，「清除」是白底最搶眼，主次顛倒，容易按錯 | resources-memory-long-dark、resources-memory-core-dark | 美感 | 中 |
| 資源庫 | 常駐認知刪除 | 按垃圾桶就直接刪掉，沒有確認也沒有復原 | resources-memory-cognition-delete（2/6 變 1/6） | 錯誤 | 中 |
| 資源庫 | 核心記憶「重建」 | 按了就直接重寫，不先問；其他清除都會問 | resources-memory-set-rebuild | 錯誤 | 中 |
| 資源庫 | 短期 | 同一段預覽每次打開抽到的句子和順序都不一樣 | resources-memory-detail、resources-memory-filter（可能是假資料時間相同造成，不確定） | 錯誤 | 低 |
| 資源庫 | 共享事件 | 紅包露出原始標記 `[紅包:100:3:奶茶錢]` | resources-memory-shared-light | 錯誤 | 中 |
| 資源庫 | 長期記憶標籤 | 同一條出現兩個「盼著」 | resources-memory-long-bottom | 錯誤 | 低 |
| 資源庫 | 刪一條記憶 | 單條說「無法恢復」，多選卻說會先備份，說法不一致 | resources-memory-delete-one、resources-memory-batch-delete | 錯誤 | 低 |
| 資源庫 | 篩選列 | 兩排標籤被右邊切掉，沒有提示可以滑；和下面三顆按鈕疊成很厚一塊，第一條記憶要到半頁才出現 | resources-memory-long | 美感 | 中 |
| 資源庫 | 長期、核心分頁 | 用同一個圖示 | resources-memory-long | 美感 | 低 |
| 資源庫 | 多選 | 日期跳到中間，跟平常位置不同 | resources-memory-multiselect | 美感 | 低 |
| 資源庫 | 小字 | 「6 條記錄」8.1px、AUTO 8.5px、分頁 9px，太小又太淡 | resources-memory-detail、resources-memory-long | 美感 | 中 |
| 資源庫 | 短期、共享事件沒資料 | 整頁只有一行字 | resources-memory-short-light-empty、resources-memory-shared-light-empty | 美感 | 中 |
| 資源庫 | 首頁 | 只有兩張卡，下面全空 | resources-home | 美感 | 中 |
| 資源庫 | 記憶庫選角色 | 票券、手寫字和虛線膠囊是另一套風格，跟資源庫其他頁接不起來；角色名未選時很像停用 | resources-memory-list | 美感 | 低 |
| 外觀 | 桌布沒資料 | 只有一行字，沒有說明預設桌布長怎樣，也不能從這裡看到目前的 | theme-wallpaper | 美感 | 中 |
| 外觀 | 選單 | 「主題匯入 / 匯出」斷成「主題匯／入 / 匯出」 | theme-menu | 錯誤 | 低 |
| 外觀 | 圖示 | 每格都塞一個輸入框和按鈕，26 組，像表單不像圖示頁 | theme-icons | 美感 | 中 |
| 外觀 | 按鈕顏色 | 同一個 App 裡主按鈕有深藍黑、藍 `#355f9f`、淡藍三種；深色有白和亮藍兩種。資源庫也是 | theme-wallpaper、theme-text-bottom、theme-css、resources-vn-sprite-naming-dark、resources-vn-layout-dark | 美感 | 中 |
| 外觀 | 建立新元件 | 按鈕和分頁用表情符號（➕🖼️💻），➕ 還是紫色 | theme-widgets、theme-widgets-studio；phone-theme-app.tsx:1897 | 美感 | 中 |
| 外觀 | 程式碼沙盒預覽 | 範例的漸層在中間斷成兩截，有一條橫線 | theme-widgets-studio-code | 錯誤 | 低 |
| 外觀 | 刪除自製元件 | 用瀏覽器原生的確認視窗，跟其他不同（看程式，沒拍到） | phone-theme-app.tsx:1950 | 美感 | 低 |
| 桌面 | 資料夾超過 4 個 | 頁面小點壓在圖示名稱那一列 | home-folder-5apps | 美感 | 低 |
| 桌面 | 圖示撞圖 | 應用市場、小紅書、包裹是同一個盒子；築境和現實世界是同一個地球 | home-page2～4 | 美感 | 中 |
| 桌面 | Dock | 四個按鈕沒有讀得出來的名稱（畫面上沒字，讀螢幕也讀不到） | home-page1；desktop-shell.tsx:4887 | 錯誤 | 低 |
| 桌面 | 深色元件 | 桌布沒變、元件變成厚黑塊，情緒氣泡外面又多包一層黑框 | home-page1-dark、home-page2-dark | 美感 | 中 |
| 桌面 | 電影票根、主頁名片（深色） | 底色偏褐 | home-widgets-free-all-dark、theme-widgets-bottom-dark | 美感 | 中 |

## 紫色（全部要換）

| App | 畫面 | 在哪裡、色碼 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 桌面 | 圖示底 | 手記、主題、獨家特調 `#8066c0`；在場、角色、脆、時光信、棲所、夢境劇場等 `#a38bcf` 一類 | home-page1～4；styles/tokens.css:63、69 | 美感 | 高 |
| 桌面 | Dock 底 | `#8a79d3` 16% | home-page1-light；tokens.css:239 | 美感 | 高 |
| 桌面 | 預設桌布 | 暮色雲海本身是藍紫調，換掉圖示後整頁還是偏紫 | home-page1 | 美感 | 中 |
| 桌面 | 資料夾 | 圖示底 `#555387`、`#604a71`；深色 `#474169`、`#503957` | home-folder-open | 美感 | 中 |
| 桌面 | 元件 | 悄悄話語音 `#514d8e`、AI 助手橫幅（紫）、主頁名片 `#8a79d3`／`#ae9cf2`＋漸層 `#d5cfef`；淺色預覽整體灰紫 | home-widgets-standard-all、home-widgets-free-all | 美感 | 中 |
| 外觀 | 霧彩圖示 | 每個圖示裡面都填 `#8a79d3`（深色 `#ae9cf2`） | home-iconstyle-pastel | 美感 | 高 |
| 外觀 | 頁面底 | 淡紫底（看起來約 `#e4e6f5`）；選單頁右上再疊 `#8a79d3` 12%（深色 `#ae9cf2`） | theme-menu、theme-palette | 美感 | 高 |
| 外觀 | 選單圖示與標題 | 桌面元件、狀態列圖示是紫；分區標題 `#36395f` | theme-menu | 美感 | 中 |
| 外觀 | 文字與介面預覽圖 | 藍到紫的漸層、包裹圖示 `#8a79d3` | theme-text | 美感 | 中 |
| 資源庫 | 首頁 | 記憶庫藍紫、漫卷資源紫色星星 | resources-home | 美感 | 中 |
| 資源庫 | 記憶篩選、使用中、手動 | `#5b4ddb`；群聊標籤 `#8066c0` | resources-memory-long、resources-memory-core、resources-memory-detail；components.css:6114 | 美感 | 高 |
| 資源庫 | 記憶設定 | 一整排圖示 `#5b4ddb`、`#7c3aed`，底 `#d9d7f3` | resources-memory-settings；lib/ui-accent-colors.ts:5、10、31 | 美感 | 高 |
| 資源庫 | 記憶來源 | 16 顆淡紫膠囊，字 `#5b4ddb` | resources-memory-set-sources | 美感 | 高 |

## 動效

| 動作 | 結果 | 檔案 |
|---|---|---|
| 左右滑桌面 | 有播，跟手，約 0.5 秒停好 | shell-open-close-swipe-frames 下排 |
| 開 App | 外殼沒有轉場；音樂、共創、現實世界、iOS 現實橋、包裹、漫卷、攻略本有自己的進場；聊天、手記、日曆、閱讀、查手機、棲所沒偵測到內容進場 | 同上 |
| 關 App | 只有桌布淡入，看起來是閃白／閃黑 | 同上 |
| 信封打開 | 有播：封蓋掀開、信紙出來，約 0.34 秒；深色的信紙幾乎看不出來 | 連拍看過，未附圖 |
| 懸浮球 | 閒置 4 秒會貼邊藏半顆 | shell-floatball-tucked |
| 訊息橫幅 | 往上撥會收起，按「檢視」進到對的聊天室 | shell-message-notice、shell-notice-opened |

## 看過、沒有問題的畫面

這裡只寫結構和功能沒問題，配色和共通問題（標題列色條、紫底）仍照上面。

- 資料夾：成組、改名、翻第 2 頁都正常（home-folder-rename、home-folder-page2）。
- 狀態列視窗、恢復預設視窗、桌布新增／取消／刪除、還原圖示視窗。
- 記憶庫：篩選來源、選擇整理範圍、新增長期／核心記憶、校準、條目選單、清除確認、搜尋和找不到、搬家、聯想方式、反芻傾向、自訂範圍、提示詞。
- 漫卷資源：場景、立繪、命名、排版、刪除。
- 沒有發現簡體字（自動掃描加目視；掃描字表不是全部）。

## 不確定

- 拖圖示進資料夾時，有時是把資料夾推開換位，不是放進去（7 次有 3 次）。我用滑鼠模擬，手指可能不同。
- 元件淺色名稱、玻璃的觀感，在 iPhone 上會比截圖好一點，見最上面的說明。

## 沒拍到的畫面與原因

- 桌寵本體與它的預覽視窗、頂部音樂浮窗、來電：不在這次分配。
- 認知消化的紀錄、復原上次消化、記憶用量、已刪除角色的記憶、復原校準：要有真的整理結果，假模型回的字解析不了。
- 去設定（向量 API）按鈕、主題匯入的錯誤檔與匯出下載：沒有按。
- 還原 Dock 背景、全部還原、清除上傳字型的確認：沒有上傳過，沒出現。
- 元件市場更新視窗（發現新版本）：需要已安裝的外部 App。
- 沒資料的版本只拍淺色；深色沒資料沒拍。沒資料的桌面跟有資料一樣。
- 真 iPhone 的安全區、狀態列與玻璃模糊：只有電腦上的 Chromium。
