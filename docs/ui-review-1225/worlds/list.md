# worlds：築境、冒險、遊戲、小紅書、脆、熱點日報、應用市場、資源集市

402×874，main@512dcf1，假資料。「light／dark」表示兩張都看得到。
玻璃透字的項目標「Chromium／Android 才有，iPhone 未確認」，嚴重度已降一級。築境的版面高度、返回鈕、頂端色條由主代理處理，不列。

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 築境 | 放置模型 | 「點選地面放置…Esc 取消」提示疊在素材列後面，只露出兩截字；手機也沒有 Esc | worldbuilder-placing-light/dark.jpg | 錯誤 | 高 |
| 築境 | 匯出燈光 | 選到燈光時「匯出模型」仍可按，按了跳「匯出失敗: Failed to fetch」 | worldbuilder-export-light/dark.jpg；WorldBuilder.tsx:214–231 | 錯誤 | 中 |
| 築境 | 屬性面板 | 面板蓋在剛放下的模型上，模型和文字互相干擾；展開陣列時「軸向」「間距」被桌子擋住 | worldbuilder-panel-array、worldbuilder-after-array | 錯誤 | 中 |
| 築境 | 屬性面板 | Z 軸數值與標籤 #5555ee（藍紫），深底幾乎看不見，字又細 | worldbuilder-placed；PropertyPanel.tsx（`[2,"#55e"]`） | 錯誤 | 中 |
| 築境 | 燈光屬性 | 「強度」「範圍」被擠成直排兩行 | worldbuilder-light-panel-light/dark.jpg | 錯誤 | 中 |
| 築境 | 奶白主題 | 面板標題、旋轉箭頭、縮放數值、陣列按鈕淡灰壓白底，對比約 1.5～2.4 | worldbuilder-cream-panel-light/dark.jpg | 錯誤 | 中 |
| 築境 | 奶白主題的彈窗 | 頁面變淺，彈窗仍是深色；偏好設定的滑桿變黑，貼在深底看不清 | worldbuilder-theme1、worldbuilder-cream-load | 美感 | 中 |
| 築境 | 載入場景 | 「刪除」按一次就刪，沒有確認也不能復原 | worldbuilder-cream-load、worldbuilder-cream-load-deleted | 錯誤 | 中 |
| 築境 | 生成模型 | 生成中只有「生成中…」一行字，沒有轉圈或進度條；完成後仍停在「打包…」 | worldbuilder-generating、worldbuilder-generated | 動效 | 中 |
| 築境 | 生成模型 | 上一次的「額度不足」切到圖片生成、角色化身後還留著，而且開始生成鈕消失，要關掉重開才能再試 | worldbuilder-generate-failed、worldbuilder-generate-avatar；GenerateModal.tsx（只在 idle 顯示按鈕） | 錯誤 | 高 |
| 築境 | 生成／匯入 | 自訂分類一個叫「自定義」、一個叫「自訂」，兩個會同時出現；「重拓撲保留比例」太工程 | worldbuilder-generated；ImportModal.tsx、GenerateModal.tsx | 錯誤 | 低 |
| 築境 | 整體 | 深色底是灰褐色（中央偏暖棕），深淺模式都一樣；素材縮圖底也是褐黑，配金色載入圈，不符「深色不透褐」 | worldbuilder-home、worldbuilder-loading | 美感 | 中 |
| 築境 | 沒有模型 | 畫布是空的，沒有任何引導（不知道要先點下面素材再點地面） | worldbuilder-home-light-empty.jpg | 美感 | 中 |
| 築境 | 頂部按鈕 | 九顆文字按鈕橫排要捲動，右邊切掉半顆，存檔、設定第一眼看不到 | worldbuilder-home | 美感 | 中 |
| 築境 | 角色卡 | 卡片很空，只有頭像字、名字、個性一行，「關閉」是小方鈕 | worldbuilder-character-card | 美感 | 低 |
| 冒險 | 旁白 | 旁白全部中文斜體，而且灰得很淡，深底很難讀 | adventure-event-choices、adventure-round-result；map-text-stream.tsx:169 | 錯誤 | 高 |
| 冒險 | 劇情文字 | 全形「，」被換成半形「,」，整個冒險的字都受影響：解析模型回覆時先把整段的「，：；」替換掉 | adventure-event-choices、adventure-ending-1；lib/map-rpg-engine.ts:63 | 錯誤 | 高 |
| 冒險 | 冒險進行中 | 淺色模式也是黑底金字，和大廳的淺藍畫面像兩個 App | adventure-play-start-light.jpg | 美感 | 中 |
| 冒險 | 擲骰轉動 | 骰子跳起來蓋住「感知判定・屬性」那顆標籤；結果只出數字，視窗裡沒寫成功或失敗 | adventure-dice-spin、adventure-dice-done | 動效 | 中 |
| 冒險 | 擲骰前 | 視窗淡入時很透，後面的劇情字和「擲骰子」疊在一起。Chromium／Android 才有，iPhone 未確認 | adventure-dice-light/dark.jpg | 錯誤 | 低 |
| 冒險 | 主題設定 | 視窗半透明，後面的「D100」透出來。Chromium／Android 才有，iPhone 未確認 | adventure-theme-light/dark.jpg | 錯誤 | 低 |
| 冒險 | 同伴頭像 | 沒有頭像時是空圓圈（建立世界、自由交流都是），其他地方會顯示姓氏 | adventure-free-mode、adventure-create-chars；map-view.tsx:1843 | 錯誤 | 中 |
| 冒險 | 自由交流 | 紙飛機只把話貼上去、沒人回，要再點頭像才有回覆；說明字是暗藍小字，看不出來 | adventure-free-send | 錯誤 | 中 |
| 冒險 | 五款淺色主題 | 粉、黃、綠、藍主題的說明字、「世界動態」、骰子結果顏色太淡；粉色主題的角色名是紫色 | adventure-theme-pink/sun/apple/water/paper | 錯誤 | 中 |
| 冒險 | 地圖 | 地名約 8～10px 又斜體，「鹽灣」和「沉船礁」疊在一起；同伴標記蓋住主城；鮮豔粉彩和黑金介面不搭 | adventure-tool-map；map-renderer.tsx:279,324,356 | 錯誤 | 高 |
| 冒險 | 工具面板 | 面板只佔右邊八成，地圖右側被切掉 | adventure-tool-map、adventure-map-node-panel | 錯誤 | 中 |
| 冒險 | 日誌、存檔 | 「裁決」圓鈕浮在冒險日誌視窗上面，蓋住內容 | adventure-journal-light/dark.jpg | 錯誤 | 中 |
| 冒險 | 生成失敗視窗 | 視窗貼滿左右、沒有邊距；淺色的原始輸出框灰底灰字 | adventure-generate-failed-light.jpg | 錯誤 | 中 |
| 冒險 | 大廳 | 「＋」蓋住世界卡片的刪除鈕 | adventure-lobby-two-light/dark.jpg | 錯誤 | 中 |
| 冒險 | 大廳、建立、設定 | 背景右下淡紫漸層，選項框底 #e4e6f4 也偏紫；深色右下透紫 | adventure-lobby-empty、adventure-create-top、adventure-settings-top | 美感 | 中 |
| 冒險 | 標題 | MAP ADVENTURES、NEW WORLD、DM PROMPTS 用細打字機英文；「主線型別」應為「主線類型」 | adventure-create-top、adventure-settings-top | 美感 | 低 |
| 冒險 | 除錯記錄 | 分類標題是淡紫；這頁對一般使用者沒有用 | adventure-debug | 美感 | 低 |
| 冒險 | 結局煙火 | 有播、很明顯，但煙火蓋在結局文字上，字讀不到；其中一組是紫色 | adventure-ending-5、adventure-ending-6 | 動效 | 中 |
| 遊戲 | 大廳 | 整頁底色淡紫（約 #e2e1f4），編號與「遊戲詳情」紫紅 rgb(124,86,119)，沒封面時是紫漸層 #8a79d3 | game-hall-top-light.jpg | 美感 | 高 |
| 遊戲 | 深色大廳 | 「遊戲詳情」粉紫、沒封面是粉紫漸層；分類選中底是紫褐，選中字比沒選的還暗 | game-hall-top-dark.jpg | 美感 | 高 |
| 遊戲 | 底部導覽 | 底列半透明，後面的遊戲名和「創作工坊」疊在一起。Chromium／Android 才有，iPhone 未確認 | game-hall-top、game-library-after-play | 錯誤 | 中 |
| 遊戲 | 深色彈窗 | 同步失敗、編輯資料、新建櫃子的視窗太透，後面的字和表單疊在一起。Chromium／Android 才有，iPhone 未確認 | game-hall-offline-dark、game-profile-edit-dark、game-library-new-dark | 錯誤 | 中 |
| 遊戲 | 授權頁、儲存（深色） | 主按鈕沒有顏色，「允許並繼續／儲存／發布共享」和取消長得一樣，分不出主次 | game-doudizhu-start-dark、game-profile-edit-dark、game-creator-bottom-dark | 錯誤 | 高 |
| 遊戲 | 高階權限開關（深色） | 開關幾乎全黑，看不出開或關 | game-creator-bottom-dark.jpg | 錯誤 | 高 |
| 遊戲 | 詳情 | 沒封面是大片紫粉漸層；標籤紫字粉底；啟動遊戲藍紫漸層；「舉報該遊戲」對比 2.2 | game-detail-top-light、game-detail-added-light | 美感 | 高 |
| 遊戲 | 授權頁 | 「允許並繼續」紫粉漸層 | game-doudizhu-start-light.jpg | 美感 | 中 |
| 遊戲 | 詳情（深色） | 內容區後面有一塊較深的方框，邊緣看得見；空封面是褐色 | game-detail-top-dark.jpg | 美感 | 低 |
| 遊戲 | 詳情 | 分行寫的玩法說明被擠成一段，「1. 2. 3.」連在一起 | game-detail-top | 錯誤 | 低 |
| 遊戲 | 舉報 | 按一次就送出，沒有確認也不能選原因；提示蓋住標題，失敗顯示英文 Failed to fetch | game-report；game-hub-app.tsx:2664–2677 | 錯誤 | 中 |
| 遊戲 | 我的 | 「玩過 1 次」的「玩」左邊被切掉 | game-library-after-play-light/dark.jpg | 錯誤 | 中 |
| 遊戲 | 搜尋沒結果 | 顯示「遊戲大廳暫時空空噠～」，沒說是找不到；用語也不像台灣 | game-hall-search-empty | 錯誤 | 中 |
| 遊戲 | 空的草稿、已發布、記錄 | 只有虛線框和一行字 | game-studio-drafts、game-studio-published、game-library | 美感 | 中 |
| 遊戲 | 彈窗小標 | SYNC、PROFILE、COLLECTION、NEW COLLECTION 橘框英文標籤，深色下是橘褐色 | game-hall-offline、game-collection-picker | 美感 | 低 |
| 遊戲 | 鬥地主選人（深色） | 左上返回鈕是一顆黑圓，箭頭看不見 | game-doudizhu-picked-dark.jpg | 錯誤 | 高 |
| 遊戲 | 鬥地主叫分 | 對手已叫 3 分後還是跳出視窗，三顆分數都不能按，只能選「不叫」 | game-doudizhu-bid-light.jpg | 錯誤 | 低 |
| 遊戲 | 鬥地主牌桌 | 底牌三張背面沒收走，和翻開的三張排在一起；提示訊息壓在手牌上；對話泡泡蓋住底牌 | game-doudizhu-hint、game-doudizhu-bid-dark | 錯誤 | 中 |
| 遊戲 | 真心話大冒險 | 整個遊戲是深紫底、紫粉頭像、紫色名字；要另外定色 | game-truth-picked、game-truth-answered、game-truth-summary | 美感 | 高 |
| 遊戲 | 真心話選人 | 寫「挑 3 個人」但只有兩個角色時也能開始 | game-truth-picker | 錯誤 | 低 |
| 小紅書 | 發現、影片 | 圖片描述和影片描述是中文斜體 | xhs-discover、xhs-video-feed、xhs-video-detail；checkphone.css:6365 | 錯誤 | 高 |
| 小紅書 | 封面 | 沒圖時封面淡紫；深色封面是紅褐 | xhs-discover；xiaohongshu.css:3038,3040 | 美感 | 高 |
| 小紅書 | 背景 | 首頁、訊息、私訊背景往下變淡紫；新增關注圖示紫 #8a79d3；空畫面插圖也是淡紫 | xhs-messages-light、xhs-dm-light、xhs-follow-empty | 美感 | 中 |
| 小紅書 | 我的 | 淺色頁首藍紫；內容區下方接一塊灰白，斷成兩截 | xhs-profile-light.jpg | 錯誤 | 中 |
| 小紅書 | 我的 | 創作靈感、RED 創作大賽、瀏覽記錄長得像按鈕，但沒有任何動作 | xhs-profile；xiaohongshu-app.tsx:3092–3094 | 錯誤 | 中 |
| 小紅書 | 我的評論（空） | 評論頁沒資料也寫「還沒有小紅書內容」 | xhs-profile-comments | 錯誤 | 低 |
| 小紅書 | 回覆 | 「寫回復」應為「寫回覆」 | xhs-comment-reply；xiaohongshu-app.tsx:2783,2902 | 錯誤 | 中 |
| 小紅書 | 收到的贊 | 「收到的贊和收藏」「獲贊與收藏」用「贊」，同頁又用「按讚」 | xhs-messages-likes、xhs-profile；xiaohongshu-app.tsx:869,3084 | 錯誤 | 低 |
| 小紅書 | 刪除、清空（深色） | 「確認刪除」「確認清空」和「取消」同色，看不出危險 | xhs-delete-confirm-dark、xhs-clear-confirm-dark | 錯誤 | 高 |
| 小紅書 | 刪除確認 | 遮罩蓋不住頂列和下方回覆框 | xhs-delete-confirm-light/dark.jpg | 錯誤 | 中 |
| 小紅書 | 訊息、收到的贊（深色） | 卡片裡有一塊方形黑底，露出直角邊 | xhs-messages-dark、xhs-messages-likes-dark | 錯誤 | 中 |
| 小紅書 | 私訊（深色） | 自己和對方的泡泡同色，都快融進背景 | xhs-dm-dark.jpg | 美感 | 中 |
| 小紅書 | 影片 | 頂列第二個圖示像複製，看不出是「更多影片」 | xhs-video-detail | 美感 | 低 |
| 小紅書 | 生成中、失敗 | 深色的「正在生成」提示是白底，很刺眼；失敗視窗的「檢視原因」是鮮藍 #2b6bff 一類的藍，和紅色主色不搭；文案像程式訊息（解析、生成鏈路） | xhs-generating-dark、xhs-generate-failed-dark、xhs-refresh-confirm | 美感 | 低 |
| 小紅書 | 編輯資料 | 性別符號偏上、沒有置中 | xhs-profile-edit-light/dark.jpg | 錯誤 | 低 |
| 小紅書 | 設定、編輯資料 | 每欄都有英文小標（INTERACTION、NICKNAME…）再加中文，重複又小 | xhs-settings-top、xhs-profile-edit | 美感 | 低 |
| 脆 | 全頁 | 淺色背景往下是淡紫，深色背景底部透紫 | threads-home-light/dark、threads-no-posts | 美感 | 中 |
| 脆 | 沒有貼文 | 只有一個小圖示和「還沒有貼文」 | threads-no-posts-light-empty.jpg | 美感 | 低 |
| 脆 | 只有圖片的貼文 | 圖片載入失敗時卡片整個空白，沒有任何說明（測試給的是壞圖） | threads-home 第三則 | 錯誤 | 中 |
| 脆 | 中斷連結 | 按過一次後「再按一次確認」一直留著，更新失敗也不會退回，之後容易誤按 | threads-failed-stale-light/dark.jpg | 錯誤 | 中 |
| 脆 | 請角色回覆 | 等待時只有灰色小字「正在回覆…」，沒有動畫 | threads-replying | 動效 | 低 |
| 熱點日報 | 背景 | 淺色背景 #dfe0f0 偏淡紫；深色頂列全黑、內文區藍黑，接縫明顯 | hotnews-top-light/dark、hotnews-loading | 美感 | 中 |
| 熱點日報 | 載入中 | 只有圖示和一行字，沒有骨架或動畫 | hotnews-loading | 動效 | 低 |
| 熱點日報 | 失敗 | 直接顯示「HTTP 500」 | hotnews-failed、hotnews-failed-stale | 錯誤 | 低 |
| 應用市場 | 所有頁面 | 主色就是紫：淺色 rgb(90,84,144)、深色 rgb(205,195,244)，用在獲取、開啟、分頁、標籤、圖示；底色 #e5e7f5 也偏紫。跟著 --c-icon-active | appmarket-discover、appmarket-detail、appmarket-installed-list；app-market.css:14 | 美感 | 高 |
| 應用市場 | 彈窗遮罩 | 遮罩本身帶紫，整頁蒙一層紫灰 | appmarket-manual、appmarket-detail、appmarket-report | 美感 | 中 |
| 應用市場 | 已安裝有新版 | v1.1.0 已裝、市場是 v2.0.0，主要按鈕還是「開啟」，發現頁也沒有「更新」，要進管理才找得到 | appmarket-update-available、appmarket-discover-update；app-market-app.tsx:1178,1216 | 錯誤 | 高 |
| 應用市場 | 已安裝詳情 | 打開時底部三顆按鈕被切掉一半，要先捲 | appmarket-installed-detail-light/dark.jpg | 錯誤 | 中 |
| 應用市場 | 權限說明 | 權限沒有中文說明時直接顯示英文代碼「storage」 | appmarket-detail | 錯誤 | 低 |
| 應用市場 | 安裝、更新提示 | 提示蓋住標題和左右按鈕，深色也是白底 | appmarket-installing、appmarket-updating | 錯誤 | 中 |
| 應用市場 | 作者 | 從市場裝的應用，作者變成「本地作者」（測試包沒有設定檔，不確定正常包會不會） | appmarket-installed-list | 錯誤 | 低 |
| 應用市場 | 解除安裝、製作說明 | 錯字：「聊天曆史」應為「聊天歷史／聊天記錄」，「髮卡片」應為「發卡片」，「資原始檔」應為「資源檔案」 | appmarket-uninstall、appmarket-guide；app-market-app.tsx:1758,1787；custom-app-runner.tsx:2226；custom-app-creator-guide.ts:8,12,345 | 錯誤 | 中 |
| 應用市場 | 用語 | 「獲取」「匹配」「自定義」「後臺」不像台灣說法 | appmarket-discover、appmarket-search-empty | 錯誤 | 低 |
| 應用市場 | 執行應用（深色） | 右上膠囊變灰底淡灰圖示，看不清楚 | appmarket-run-app-dark.jpg | 錯誤 | 中 |
| 應用市場 | 風格 | 分頁是底線加淡底、彈窗滿版貼邊，和其他內建 App 的卡片不像同一套 | appmarket-discover、appmarket-detail | 美感 | 中 |
| 資源集市 | 深色 | 標題列、彈窗標題與外框是藍黑到紫漸層（右端約 rgb(67,64,107)） | resourcehub-home-dark、resourcehub-notice-dark；resource-hub-app.tsx:1836,1858 | 美感 | 高 |
| 資源集市 | 淺色 | 搜尋框、沒圖的縮圖、我的貨攤資料列是淡紫底 | resourcehub-folder-light、resourcehub-mine-light | 美感 | 中 |
| 資源集市 | 須知、上傳 | 錯字：「資原始檔」「資原始檔夾」應為「資源檔案」「資源資料夾」；「併發布」應為「並發布」 | resourcehub-notice、resourcehub-home-light-empty、resourcehub-upload；resource-hub-app.tsx:1016,1469,1737 | 錯誤 | 高 |
| 資源集市 | 貨攤、共同建設 | 「待稽核」「飛速稽核」應為「待審核」「很快會審核」 | resourcehub-mine、resourcehub-build；resource-hub-app.tsx:851,908,966 | 錯誤 | 中 |
| 資源集市 | 搜尋 | 點進搜尋框後外框、內框兩層，內框壓到字的左邊 | resourcehub-search-empty-light/dark.jpg | 錯誤 | 中 |
| 資源集市 | 送花 | 「已送出一朵花」蓋住下載和匯入按鈕 | resourcehub-flower-light/dark.jpg | 錯誤 | 中 |
| 資源集市 | 匯入到…（深色） | 「正則」的黑色像素圖示融進深底，只剩紅色 | resourcehub-import-dark.jpg | 錯誤 | 中 |
| 資源集市 | 上傳 | 「選擇資源檔案」「選擇配圖」按鈕的字偏上，沒有置中；例子「唐簪雪」不知道是什麼 | resourcehub-upload | 錯誤 | 低 |
| 資源集市 | 載入中、失敗、沒資料 | 大片白底只有一兩行字；失敗顯示英文 Failed to fetch | resourcehub-loading、resourcehub-failed、resourcehub-mine | 美感 | 中 |
| 資源集市 | 須知 | 「永不顯示」和「確認」差別不清楚；內容叫「資源市場 APP」，標題叫「資源集市」 | resourcehub-notice | 錯誤 | 低 |

## 看過、沒有問題的畫面
- 築境：撤銷、素材分類、匯入（空／已選檔）、儲存場景。圓桌可以正常匯出。
- 冒險：誰來擲骰子、同伴思考中、離開確認、狀態與物品欄。
- 遊戲：鬥地主結算、真心話轉瓶子（動效有播、明顯）、草稿選單。
- 小紅書：貼文詳情與留言、發布新筆記、私訊表情、設定的開關。
- 脆：刪除回覆確認、選角色、權杖錯誤。
- 熱點日報：新聞列表與長標題（深淺色都清楚）。
- 應用市場：圖示樣式、刪除發布、舉報。
- 資源集市：資源詳情、看大圖、資源倉庫設定、找回作品。

## 沒拍到的畫面與原因
- 冒險：背包沒有獨立頁，物品在「狀態」分頁；死亡、屬性成長、紮營或休息後的結果沒觸發到。
- 冒險存檔：拍了儲存與已有存檔，沒有真的按「回到存檔點」。
- 遊戲：評論功能在程式裡關閉，沒有畫面；社群遊戲沒有實際開一局；沒有按「發布共享」。鬥地主打完兩局都輸，沒拍到贏的畫面。
- 小紅書：真的圖片貼文、角色互動生成成功後的畫面（測試只回失敗格式）。
- 脆：圖片貼文正常顯示（只試了壞圖）。
- 築境：角色化身真的生成與走動（用一般模型代替測角色卡）；偏好設定的環境反射、雙面、吸附沒有逐一比對。
- 應用市場：管理員審核頁、真的送出發布。
- 資源集市：真的送出上傳、編輯自己的作品、貢獻牆讀取失敗。
- 動效：看的是間隔拍的截圖，不是每一段都用 60ms 連拍比對。
- 倉庫擁有者名稱與攤主鑰匙在截圖裡已遮掉。
