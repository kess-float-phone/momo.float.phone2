# 查手機、棲所 檢查清單（main@512dcf1，402×874）

> 圖裡的**灰色方塊是為了公開而遮掉的隨機數字**（W-ID、小紅書號、交易單號），不是介面問題。少數彈窗圖上，灰塊會蓋到彈窗裡的字，也是遮罩造成的。
> 檔名後綴：`light` 淺色、`dark` 深色（裝了深色美化包）、`empty` 沒資料；編號後的 `b` 是捲到底。內容都是假資料，長標題是故意寫長的。
> 「Chromium／Android 才有」：打包後只剩 `-webkit-backdrop-filter`，玻璃沒有模糊，後面的字才透出來；iPhone 未確認，嚴重度已降一級。

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 查手機 | 第一次生成失敗後 | 關掉錯誤彈窗後整頁空白，「開始查看」按鈕不見，只剩右上角小圖示。原因：空畫面只在沒有錯誤時顯示，關彈窗不會清掉錯誤 | home-no-desktop-after-light.jpg、home-no-desktop-after-dark.jpg；checkphone-app.tsx:823 | 錯誤 | 高 |
| 查手機 | 聊天（全部頁面） | 整個 App 都是紫色：重新整理鍵、頭像、標籤、泡泡、底部選單、背景。色碼 #9a78ff、#7452e9、#7b57e8 | chat-00～08-light.jpg；checkphone-chat-page.tsx:621、935、1030、1143、1229、1284 | 美感 | 高 |
| 查手機 | Telegram 對話 | 自己的泡泡亮紫 rgb(113,87,255)，頂部背景和標題膠囊也是紫 | telegram-03～07-light.jpg；checkphone.css:12588、13083 | 美感 | 高 |
| 查手機 | 朋友圈、群組、聯絡人（聊天） | 中文斜體：照片描述、「最近活躍…」、聯絡人標籤 | chat-02、chat-03、chat-04-light.jpg；checkphone-chat-page.tsx:583、1131、1473、1833 | 美感 | 高 |
| 查手機 | 備忘錄 | 黃色圖片描述是中文斜體 | notes-00-light.jpg；checkphone-notes-page.tsx:427 | 美感 | 高 |
| 查手機 | 電話：展開來電、聯絡人 | 「內心」與備註是中文斜體，字又淺又細 | phone-01、phone-02、phone-06-light.jpg；checkphone.css:3529 | 美感 | 高 |
| 查手機 | 閱讀首頁 | 黃色狀態卡中文斜體 | reading-00-light.jpg；checkphone.css:8427、8439 | 美感 | 高 |
| 查手機 | 小紅書影片 | 影片封面和播放頁的描述是中文斜體 | xiaohongshu-03、08、09-light.jpg；checkphone.css:6365、7651 | 美感 | 高 |
| 查手機 | 抖音影片 | 畫面描述是中文斜體 | extra-douyin-video-light.jpg；checkphone-douyin-page.tsx:545 | 美感 | 高 |
| 查手機 | B站播放頁 | 畫面描述是中文斜體 | bilibili-01-light.jpg；checkphone-bilibili-page.tsx:320 | 美感 | 高 |
| 查手機 | 微博熱搜 | 「話題熱搜」大字是斜體 | weibo-03-light.jpg；checkphone-weibo-page.tsx:965 附近（另有 758） | 美感 | 中 |
| 查手機 | 資產 | 「今日變化」旁的「本月」是斜體 | assets-02-light.jpg；`.cp-premium-hero-delta` | 美感 | 低 |
| 查手機 | 深色：編輯雙語提示詞 | 深色下彈窗仍是白底，「儲存」變成白字底配黑字，看不出是按鈕 | home-prompt-editor-dark.jpg；checkphone.css:830 | 錯誤 | 中 |
| 查手機 | 深色：批次生成 | 提示訊息是亮白粉底，在深色彈窗上很刺眼 | home-batch-5-dark.jpg、home-batch-fail-dark.jpg；checkphone-app.tsx（bg-red-50） | 美感 | 中 |
| 查手機 | 深色：各 App 內頁 | 23 個 App 都不跟深色，深色桌面點進去多半突然全白（音樂、資產、遊戲庫本來就是深底）。是否要跟，不確定，請 Amber 決定 | 例：phone-00-dark.jpg、browser-00-dark.jpg、notes-00-dark.jpg | 美感 | 中 |
| 查手機 | 沒有桌面時的插圖 | 手機插圖是藍紫漸層，旁邊一顆紫星星。色碼 #8474df、#6476c9、#494f94 | home-no-desktop-light.jpg、home-first-dark-empty.jpg；checkphone-app.tsx:296 | 美感 | 中 |
| 查手機 | 各 App 沒資料 | 23 個都只有上方兩行灰字，下面大片空白，沒有插圖也沒有按鈕 | *-00-light-empty.jpg；checkphone.css:19121 | 美感 | 中 |
| 查手機 | Reddit 沒資料 | 提示是英文，其他 App 都是中文 | reddit-00-light-empty.jpg | 美感 | 低 |
| 查手機 | 清空確認彈窗（全部） | 錯字：「之後**重新重新**整理時」，桌面和 22 個 App 都有 | home-clear-dialog-light.jpg、extra-app-clear-dialog-light.jpg；checkphone-app.tsx:1122、checkphone-notes-page.tsx:447 等 23 處 | 錯誤 | 中 |
| 查手機 | 桌面與彈窗用詞 | 「資訊」應為訊息或簡訊、「外賣」應為外送、「郵箱」應為信箱；同一個 App 裡又寫「簡訊」「外送」，前後不一致 | home-desktop-2-light.jpg、messages-00-light-empty.jpg、takeout-00-light-empty.jpg；checkphone-config.ts:1182、1191、1194 | 錯誤 | 中 |
| 查手機 | 其他大陸用詞 | 遊戲庫「願望單」、遊戲「型別」、資產「流水」、Instagram「帖子」 | steam-01、steam-03、assets-00b-light.jpg、instagram-00-light-empty.jpg；checkphone-steam-page.tsx:472、checkphone-instagram-page.tsx:242 | 錯誤 | 低 |
| 查手機 | 同步失敗彈窗 | 「哎呀，抱歉~同步資料失敗了呢~」口氣和整體風格不合 | home-refresh-error-light.jpg；checkphone-debug-error-card.tsx:101 | 美感 | 低 |
| 查手機 | 桌面清除鍵 | 可以按，但圖示是灰的，看起來像停用 | home-desktop-1-light.jpg；checkphone.css:642 | 美感 | 低 |
| 查手機 | 桌面唱片小工具 | 顯示播放中，唱片卻不轉（沒有寫動畫）；系統圓環、長條也不動 | home-desktop-1-light.jpg；checkphone.css:1162 | 動效 | 中 |
| 查手機 | 桌面唱片小工具 | 固定寫死真實歌名、歌手和一段歌詞，每個角色都一樣；歌詞有版權，repo 又公開，建議換掉 | home-desktop-1-light.jpg；checkphone-app.tsx:881 | 美感 | 中 |
| 查手機 | 音樂：歌單頁 | 副標很長時衝出卡片，伸到畫面外 | music-11-light.jpg、music-10-dark.jpg；checkphone.css:9582 | 錯誤 | 中 |
| 查手機 | 音樂：內心浮字 | 浮出的內心話疊在歌名上，兩層字混在一起。Chromium／Android 才有，iPhone 未確認 | music-06、music-10、music-12-light.jpg | 錯誤 | 中 |
| 查手機 | 音樂：往下捲 | 「最近播放」和返回鍵、標題疊在一起。Chromium／Android 才有，iPhone 未確認 | music-00b-light.jpg | 錯誤 | 低 |
| 查手機 | 音樂：底色 | 黑底偏紫：rgb(16,14,21)、rgb(43,39,52) | music-00-light.jpg | 美感 | 低 |
| 查手機 | 遊戲庫、音樂標題列 | 標題長時貼到重新整理鍵，看起來也沒置中 | steam-00-light.jpg、music-00-light.jpg；checkphone.css:15284、9187 | 錯誤 | 低 |
| 查手機 | 遊戲庫 | 右上和角色卡邊緣有紫色光暈 | steam-00-light.jpg | 美感 | 低 |
| 查手機 | 相簿精選 | 小卡標題長時蓋滿整張圖，上面幾個字被切掉、也看不清楚 | photos-00-light.jpg；checkphone.css:5195 | 錯誤 | 中 |
| 查手機 | Instagram 格狀牆 | 圖上白字配淺底，幾乎看不見 | instagram-00-light.jpg；checkphone.css:18610 | 錯誤 | 中 |
| 查手機 | Instagram 限時動態 | 底部漸層帶紫 rgb(66,57,74)；頭像外框也有紫 rgb(150,47,191)（品牌色） | instagram-00、instagram-01-light.jpg；checkphone.css:19004 | 美感 | 低 |
| 查手機 | X 的 Likes | 別人的貼文，頭像全部顯示帳號主人的「林」，不是作者 | extra-x-likes-light.jpg；checkphone-x-page.tsx:446 | 錯誤 | 中 |
| 查手機 | X 頭像 | 頭像底色偏藍紫 | x-00-light.jpg | 美感 | 低 |
| 查手機 | 資產銀行卡 | CARDHOLDER（持卡人）顯示的是帳戶名稱，不是人名；名稱長時和到期日、UNIONPAY 擠在一起 | assets-00、assets-02-light.jpg；checkphone-assets-page.tsx:430 | 錯誤 | 中 |
| 查手機 | 資產標題 | 主標和帳戶名左右並排，短名「晚安」被拆成直的兩行 | assets-03-light.jpg | 錯誤 | 低 |
| 查手機 | 信箱 | 底部「信件」圖示填滿後變成一塊黑方塊，看不出是信封 | email-00-light.jpg；checkphone-email-page.tsx:273 | 錯誤 | 中 |
| 查手機 | 信箱沒資料 | 右上清除鍵沒變灰，其他 App 沒資料時會變灰（購物、電話、資訊、瀏覽器、相簿、備忘錄、聊天也是） | email-00-light-empty.jpg、shopping-00-light-empty.jpg | 美感 | 低 |
| 查手機 | 信箱、小紅書頭像 | 有紫色頭像：信箱 rgb(171,71,188)、小紅書訊息 rgb(143,102,215) 配 rgb(240,229,255) | email-00-light.jpg、xiaohongshu-04-light.jpg；checkphone.css:6596 | 美感 | 中 |
| 查手機 | Telegram 清單頭像 | 頭像漸層有紫 rgb(183,138,230) | telegram-00-light.jpg；checkphone.css:12928 | 美感 | 低 |
| 查手機 | 抖音主頁 | 頂部漸層左上淡紫 rgb(210,202,232) | douyin-00-light.jpg | 美感 | 低 |
| 查手機 | 微博熱搜 | 標題長時，右邊的熱度字被切掉一半 | weibo-03-light.jpg | 錯誤 | 低 |
| 查手機 | 豆瓣 | 底部選單半透明，後面的字透出來。Chromium／Android 才有，iPhone 未確認 | douban-00-light.jpg；checkphone.css:12540 | 錯誤 | 低 |
| 查手機 | 豆瓣 | 「中文」翻譯鍵很淡，對比只有 1.8 | douban-00b-light.jpg | 錯誤 | 低 |
| 查手機 | 小紅書「我」往下捲 | 頁籤和投稿卡從頂列後面透出來。Chromium／Android 才有，iPhone 未確認 | xiaohongshu-05b-light.jpg | 錯誤 | 低 |
| 查手機 | YouTube 首頁 | 歷史縮圖高低不齊，標題一行和兩行時上緣不對齊 | youtube-00-light.jpg | 錯誤 | 低 |
| 查手機 | 書架 | 直排書名太長時和作者名疊在一起，左邊被切 | reading-00、reading-03-light.jpg | 錯誤 | 低 |
| 查手機 | 聊天、Telegram、微博留言 | 展開中文後，短譯文接在按鈕後面同一行，還會被拆成兩行，不像其他頁另起一行 | chat-05、telegram-07-light.jpg | 美感 | 低 |
| 查手機 | 看起來能按、其實是裝飾 | 很多按鈕按了沒反應：資產的收付款／明細／安全／管理、外送的再來一單、信箱的回覆／轉發、小紅書發布、抖音編輯主頁等。程式標了 data-cp-deco，是故意做成裝飾；樣子和真按鈕一樣 | assets-00b、takeout-00、email-01、douyin-00-light.jpg；checkphone.css:20090 | 錯誤 | 低 |
| 查手機 | 瀏覽器 | 「SEARCH / INPUT URL」像輸入框，但不能輸入 | browser-00-light.jpg | 錯誤 | 低 |
| 查手機 | 深色：購物 | 裝了深色美化包後，購物的返回鍵、搜尋框、標題線、底部選單線變成又黑又硬的細框，淺色時是淡灰；其他內頁沒有這樣 | shopping-00-dark.jpg、shopping-05-dark.jpg（對照 shopping-02-light.jpg） | 錯誤 | 中 |
| 查手機 | 深色：主要按鈕 | 深色主按鈕不成套：「檢視原因」「生成所選」「編輯雙語提示詞」是很亮的藍，「開始查看」和選取狀態是白，桌面又是灰藍 | home-settings-dark.jpg、home-batch-bottom-dark.jpg、home-refresh-error-dark.jpg | 美感 | 中 |
| 查手機 | B站收藏 | 標題兩行時，第二行下半截被切掉（歷史記錄頁沒有） | extra-bilibili-saved-light.jpg；checkphone-bilibili-page.tsx:296 | 錯誤 | 中 |
| 查手機 | 信箱內頁 | 清單上已加星的信，點進去星星是空的 | email-00-light.jpg、email-01-light.jpg；checkphone-email-page.tsx:307 | 錯誤 | 低 |
| 查手機 | 小紅書底部選單 | 99+ 紅點蓋住「訊息」的「息」字 | xiaohongshu-00-light.jpg、xiaohongshu-04-dark.jpg；checkphone.css:7223 | 錯誤 | 中 |
| 查手機 | X | 藍色＋號浮在內容上，會蓋住「中文」翻譯鍵、分享圖示和圖說文字；捲到底也蓋著最後一則的分享圖示 | x-01-dark.jpg、x-01b-dark.jpg；checkphone.css:17483 | 錯誤 | 低 |
| 查手機 | 購物、資產 | 幣別寫法不一致：單價是 NT$，總額、折扣、總資產只寫 $；購物車折扣還有小數（-$5,484.70） | shopping-07b-light.jpg、assets-00-light.jpg | 錯誤 | 低 |
| 查手機 | 資產明細 | 只有「12/20」沒有年份時，日期分組顯示成 2001 年；「剛剛」顯示成「未知」。假資料是手寫的短日期，真的模型會不會這樣寫，不確定 | assets-01b-light.jpg；checkphone-assets-page.tsx:500 | 錯誤 | 低 |
| 查手機 | 閱讀書摘 | 書名長時，右邊的章節「尾聲」被擠成直的兩行 | reading-02-dark.jpg | 錯誤 | 低 |
| 查手機 | 抖音往下捲 | 頭像捲到返回鍵後面，兩個圓疊在一起 | douyin-00b-dark.jpg | 錯誤 | 低 |
| 查手機 | Reddit | 「Innerthought」少了空格，應為 Inner thought | reddit-00-light.jpg；checkphone-reddit-page.tsx:163、206 | 錯誤 | 低 |
| 棲所 | 進房間、換房間 | 英文幽靈字貼在中文名正下方並重疊（DESK、SOFA），「窗台」「沙發」兩個標籤也幾乎疊在一起 | dwelling-room-1-light.jpg；dwelling.css:517、room-view.tsx 標籤避讓 | 錯誤 | 中 |
| 棲所 | 頂部說明、未選分頁、時間、AMBIENT | 灰字太暗、字又小，不容易讀 | dwelling-pick-light.jpg、dwelling-room-1-light.jpg | 錯誤 | 中 |
| 棲所 | 物品內容 | 標題深藍壓在黑底上，幾乎看不見。這是模型產生的 HTML 自己帶的顏色，棲所沒有統一處理；實際模型常不常這樣，不確定 | dwelling-explored-light.jpg | 錯誤 | 中 |
| 棲所 | 房間分頁列 | 房間名稱長時，刪除鍵貼到畫面最右邊 | dwelling-room-1-light.jpg | 錯誤 | 低 |
| 棲所 | 生成失敗 | 顯示「無法解析 LLM 返回的 JSON」，是開發用語 | dwelling-refresh-error-light.jpg | 錯誤 | 低 |
| 棲所 | 選角色、沒資料 | 全黑畫面只有一行灰字 | dwelling-home-light-empty.jpg | 美感 | 中 |
| 棲所 | 房間背景 | 左下光暈帶紫 rgba(96,88,118,.13)，右下光暈偏褐；都很淡 | dwelling-room-1-light.jpg；`.dw2-l3` | 美感 | 低 |
| 棲所 | 淺色 | 沒有淺色版，淺色模式也是全黑。可能是刻意的，不確定 | dwelling-room-1-light.jpg | 美感 | 低 |
| 棲所 | 物品清單頁 | 程式裡有這一頁，但畫面上沒有任何入口能打開 | 沒有截圖；room-view.tsx:229（找不到切到 list 的地方） | 錯誤 | 低 |

## 看過、沒有問題的畫面
- 查手機：入口（有資料、清空後）、桌面兩頁（兩個角色）、手指滑動換頁、桌面設定彈窗、批次生成的選擇與上限提示、查手機記錄與清空彈窗。
- 購物的首頁、訂單、購物車、收藏、商品與訂單內頁；Reddit 三個分頁；瀏覽器歷史與收藏夾；資訊對話；閱讀的書摘、筆記、書籍彈窗；外送訂單內頁；抖音留言；YouTube 播放清單；小紅書筆記、對話。（上表已列的用詞、斜體等除外）
- 簡體字：看過的圖裡沒看到。
- 動效：打開 App 放大、彈窗升起、棲所開房間的拉幕都有播。

## 沒拍到的畫面與原因
- 23 個 App 真正「重新整理成功」與「批次生成成功」的過程：內容是直接寫入假快照，假模型只回假字，所以只拍到失敗畫面。
- 有未讀紅點的桌面和「有新內容」狀態：沒有成功生成，所以沒出現。
- 棲所有房間圖的樣子、生圖中、生圖失敗、開關生圖確認：沒設定生圖，只拍到「請先在設定中配置」的提示。
- 棲所長按拖動標籤：沒測。
- 棲所的手機鎖屏：棲所的程式裡沒有這個畫面。
- 「載入中」（BOOTING、正在窺探房間、重新整理中）：假模型回得太快，圖裡已經是失敗彈窗（home-booting、dwelling-generating、dwelling-refreshing）。
- 完全沒有角色的入口：沒拍，`empty` 版仍有兩個假角色。
- `extra-*` 補拍的內頁（抖音影片與留言、遊戲庫、B站收藏、X 的 Likes 等）只有淺色。

## 看圖方式
533 張都用併排圖親眼看過，包含 23 個 App 的深色內頁和重拍後的最終版。遮掉的數字也逐張確認過，沒有漏的。
