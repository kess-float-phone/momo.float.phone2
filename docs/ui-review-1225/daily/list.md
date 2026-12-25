# daily：音樂、閱讀、記帳、專注、背單字、共創、在場、購物（含黑市）、包裹

402×874，正式版 main@512dcf1，假資料、假模型。檔名後面的 `-light`／`-dark`／`-empty` 省略時代表兩種都一樣。
沒有特別註明的，都是桌面版 Chromium 模擬 iPhone 尺寸看到的結果，沒有在真的 iPhone 上看。

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 閱讀 | 閱讀器（深色） | 內文是 `#111`、底是 `#151822`，整頁看不見；返回、目錄、章名、聊天球上的字、討論窗標題與收合按鈕、進度條也一起看不見。手動把文字顏色改淺（`reading-bigfont-dark`）才讀得到 | `reading-text-dark.jpg`、`reading-tools-dark.jpg`、`reading-chat-msgs-dark.jpg`、`reading-vertical-tools-dark.jpg`；`lib/reading-appearance.ts:38` 預設 `textColor:"#111111"`，深色沒有換；`styles/chat.css:4118-4129` 用 `!important` 套到按鈕 | 錯誤 | 高 |
| 閱讀 | 批註便利貼（深色） | 黃底配淺灰字，批註內容看不見，只剩名字看得到；自己把內文改成淺色後仍看不見 | `reading-annotated-dark.jpg`、`reading-annotation-hold-dark.jpg` | 錯誤 | 高 |
| 音樂 | 懸浮播放器展開 | 預設位置點一下展開後，寬 260 的卡片從 x=310 開始，超出右邊約 170px，歌名和播放按鈕都在畫面外，要自己拖回來 | `music-float-open-light.jpg`；`components/music/music-float.tsx` 的 `clampPos` 在 `requestAnimationFrame` 執行，看起來量到的還是收合時的寬度 | 錯誤 | 高 |
| 共創 | 寫作／討論輸入區（淺色） | 整個輸入區是黑色，跟上面淺色頁面斷開；選中的「正文／討論」分頁是深藍字配黑底，看不見 | `cocreate-work-light.jpg`、`cocreate-write-light.jpg`、`cocreate-discuss-light.jpg`；`styles/cocreate.css:2488` | 錯誤 | 高 |
| 共創 | 手動改章節後按儲存 | 正文重複出現兩次（一份黑體、一份明體）。離開再進來只剩一份、字數 68 正確，所以存的資料沒有壞，是畫面殘留 | `cocreate-chapter-text-light.jpg`、對照 `cocreate-chapter-reopen-light.jpg`；`components/cocreate/cocreate-app.tsx:2577-2596`，`contentEditable` 裡自己打的節點沒清掉，又畫了一份 | 錯誤 | 高 |
| 音樂 | 播放佇列／上一首下一首 | 從本地曲庫點一首歌，佇列只有這一首，按下一首會回到同一首從頭播，其他 7 首不會接著播 | `music-queue-light.jpg`；`components/music/music-app.tsx:177-183` 只放點過的歌 | 錯誤 | 高 |
| 購物 | 購物車、付款、代付、訂單 | 單價是 NT$，合計變成 ¥1160，付款方式的餘額又是 $10,000.00，同一流程三種幣別 | `shop-cart-light.jpg`、`shop-checkout-light.jpg`、`shop-payfor-light.jpg`、`shop-orders-light.jpg`；`components/shopping/shopping-app.tsx:134-137` 寫死 `¥`，`lib/shopping-payment-request.ts:121,131` | 錯誤 | 高 |
| 在場 | 文章引言 | 引號後面有一塊黑色方塊，深淺都有，像壞掉 | `presence-article-light.jpg`、`presence-wrap-done-light.jpg`；`components/interview/interview-magazine-app.tsx:1510` 寫死 `bg-[#0a0a0a]` | 錯誤 | 高 |
| 購物 | 首頁 | 重新整理的圓按鈕蓋住右下商品的「＋」加入購物車；加入購物車的提示也直接蓋在商品價格上（深色幾乎沒有底） | `shop-home-light.jpg`、`shop-added-dark.jpg` | 錯誤 | 中 |
| 共用（音樂、閱讀、包裹等） | 毛玻璃沒有出現 | 打包後的主要 CSS 有 244 處 `-webkit-backdrop-filter`，標準寫法 `backdrop-filter` 只剩 85 處，所以 Chrome／Android 上很多毛玻璃沒效果，底下的字直接透出來。iPhone Safari 認得 `-webkit-`，應該有模糊，但**沒有用真的 iPhone 確認**。下面標「毛玻璃」的幾項都是這個原因 | `music-playing-light.jpg`、`reading-charpick-light.jpg`、`parcel-list-mid-light.jpg`；`.music-bottom-dock` 打包後只剩 `-webkit-` | 錯誤 | 中 |
| 音樂 | 播放中的底部列 | 只有 40% 黑，清單文字跟目前歌名、「本地」疊在一起（毛玻璃） | `music-playing-light.jpg`、`music-home-light.jpg`；`styles/music.css:4557,4642` | 錯誤 | 中 |
| 閱讀 | 選陪讀角色 | 小卡半透明，角色名字跟內文疊在一起（毛玻璃） | `reading-charpick-light.jpg` | 錯誤 | 中 |
| 閱讀 | 下方工具列 | 聊天球蓋住「自動批註」左邊；展開成長條後「自動批註、寫批註」整個被蓋掉。內文也從工具列後面透出來 | `reading-tools-light.jpg`、`reading-chat-light.jpg` | 錯誤 | 中 |
| 閱讀 | 橫排斷行 | 「。」「，」會單獨跑到下一行開頭，讀起來很怪；字級 20 和 26 都會 | `reading-text-light.jpg`、`reading-bigfont-light.jpg` | 錯誤 | 中 |
| 閱讀 | 翻頁動效 | 有播（500ms 立體翻頁加陰影），但翻起來的那一頁會先往上跳約 110px，因為翻頁層沒有留頂部標題的位置 | `reading-flip0-light.jpg`、`reading-flip1-light.jpg`；`styles/chat.css:4008,4050` | 動效 | 中 |
| 包裹 | 詳情的更新按鈕 | 還沒設金鑰時按鈕寫「以 — 更新」，看不懂也不能按，沒有告訴使用者要先設金鑰 | `parcel-detail-light.jpg`；`components/package/package-app.tsx:431` | 錯誤 | 中 |
| 包裹 | 刪除確認 | 按刪除後，確認區出現在按鈕下面、超出畫面，只看得到第一行，要自己往下捲 | `parcel-delete-light.jpg` | 錯誤 | 中 |
| 黑市 | 啟封說明 | 簡體字：「啟封后會進入獨立小劇場」 | `market-claimed-light.jpg`；`components/shopping/black-market-app.tsx:2693` | 錯誤 | 中 |
| 黑市 | TALK 按鈕 | 按了只跳「創作中介互動開發中」，等於沒做完的入口；提示是白底，跟黑市風格不合 | `market-talk-light.jpg` | 錯誤 | 中 |
| 記帳、專注、背單字、包裹 | 頂部標題列 | 標題列純白／純黑，下面內容是有顏色的漸層，在 y≈90 切出一條明顯色條。閱讀、共創、購物沒有這個問題 | `focus-ready-light.jpg`、`ledger-home-light.jpg`、`vocab-home-dark.jpg`、`parcel-home-light.jpg`；共用的 `.page-header` | 錯誤 | 中 |
| 購物 | 商品詳情 | 標題列也有同樣色條，返回和收藏圓鈕的底部剛好壓在邊界上，像被切到 | `shop-detail-light.jpg` | 錯誤 | 中 |
| 音樂 | 全 App（淺色） | 淺色模式下整個 App 還是深藍黑，只有唱盤底座變淺，跟其他內建 App 不像同一套 | `music-home-light.jpg`、`music-player-light.jpg`、`music-settings-light.jpg` | 美感 | 高 |
| 背單字 | 全部畫面 | 最紫的一個 App：底是淡紫漸層、按鈕 `#665da1`（深色 `#c5b9f4`）、選中分頁、意思、標籤、書籤、長條圖、插圖全是紫 | `vocab-home-light.jpg`、`vocab-front-dark.jpg`、`vocab-words-light.jpg`；`styles/vocab.css` | 美感 | 高 |
| 全部 | 紫色來源 | 幾乎都來自兩個共用色：`--ui-iris`（淺 `#8a79d3`、深 `#ae9cf2`，`styles/tokens.css:239,281`）和 `--c-icon-violet`（`#8066c0`）。改這兩個就能去掉大半 | — | 美感 | 高 |
| 共創 | 全部畫面 | 底是淡紫 `#e7e4f0`，深色右上有紫光；LIVE／LIB 標籤、插圖、深色「＋」漸層也是紫 | `cocreate-home-light.jpg`、`cocreate-home-dark.jpg` | 美感 | 高 |
| 購物 | 全部畫面 | 底是紫粉漸層 `#e0d6e8`→`#e6e7f5`，主按鈕、標籤、價格是紫紅 `#765373`（深色粉紫 `#dbbccf`），插圖星星也是紫 | `shop-home-light.jpg`、`shop-home-dark.jpg` | 美感 | 高 |
| 在場 | 首頁、錄製 | 底是淡紫，「＋」與強調色是紫紅 `#80597e`（深色 `#d9b3c9`）；錄製畫面左上到中間是藍紫光；首字放大也是淡紫 | `presence-home-light.jpg`、`presence-rec-light.jpg`、`presence-article-dark.jpg` | 美感 | 高 |
| 在場 | 斜體中文 | 空畫面那行、旁白、副標、引言都是中文斜體 | `presence-home-light-empty.jpg`、`presence-rec-light.jpg`、`presence-article-light.jpg`；`components/interview/interview-magazine-app.tsx:935,1316,1490,1511` | 美感 | 高 |
| 音樂 | 播放頁 | 沒封面時背景是大片藍紫光，封面／唱片只是一塊半透明灰紫，看起來像還沒載入；中間音符幾乎看不見，唱針很淡也沒碰到唱片。跟首頁做得很好的唱盤差很多 | `music-player-light.jpg`、`music-player-alt-light.jpg`；`styles/music.css:715,3028,4099` | 美感 | 高 |
| 音樂 | 首頁 | 唱片標籤下半是紫、「＋」是白到紫漸層（`--ui-iris`） | `music-home-light.jpg` | 美感 | 中 |
| 閱讀 | 書架 | 淺色底是淡紫灰 `#e8e2eb`，深色左上有紫光；「最近閱讀」卡和進度條也是藍到紫 | `reading-shelf-light.jpg`、`reading-shelf-progress-light.jpg`、`reading-shelf-dark.jpg` | 美感 | 中 |
| 專注 | 全部畫面 | 背景中段是淡紫；暫停時狀態文字和進度點變成紫色 | `focus-ready-light.jpg`、`focus-paused-light.jpg` | 美感 | 中 |
| 記帳 | 首頁、分類圖 | 背景下半偏淡紫、深色右側紫光；分類長條第一條是青綠、第二條開始變紫 | `ledger-form-light.jpg`、`ledger-form-dark.jpg` | 美感 | 中 |
| 包裹 | 列表 | 插圖紙箱與星星是藍紫、右上角淡紫、「設定查詢金鑰」是紫字紫底 | `parcel-home-light.jpg`、`parcel-home-dark.jpg` | 美感 | 中 |
| 閱讀 | 書架沒資料（淺色） | 淡紫底上放一塊蜜桃色方塊，只有一行字，沒有圖；深色反而有小書圖。下面還多一行「共 0 本書籍」 | `reading-shelf-light-empty.jpg`、`reading-shelf-dark-empty.jpg` | 美感 | 中 |
| 閱讀 | 閱讀設定、閱讀外觀 | 選中的卡片是米色配咖啡框，「重置懸浮球位置」「恢復預設」、「書架頁和閱讀頁共用背景」是咖啡色字，深色底上也是；其他地方是藍色。滑桿在兩個彈窗長得不一樣 | `reading-settings-light.jpg`、`reading-settings-bottom-dark.jpg`、`reading-look-dark.jpg`、`reading-viewer-settings-dark.jpg` | 美感 | 中 |
| 閱讀 | 目錄（深色） | 目前章節那列是咖啡／橄欖色 | `reading-toc-dark.jpg` | 美感 | 中 |
| 閱讀 | 討論窗 | 視窗和長條看起來有點歪（約半度），像沒對齊；上面還有圖釘。自己的訊息是白字配淺綠，不好讀。深色封面偏米褐 | `reading-chat-msgs-light.jpg`、`reading-chat-light.jpg`、`reading-shelf-dark.jpg` | 美感 | 中 |
| 購物 | 沒資料的畫面 | 訂單、購物車、收藏各只有一行字；首頁兩行字，沒有圖也沒有按鈕 | `shop-orders-light-empty.jpg`、`shop-cart-light-empty.jpg`、`shop-fav-light-empty.jpg`、`shop-home-light-empty.jpg` | 美感 | 中 |
| 購物 | 中英混用 | Product Details、Add to Cart、Checkout、Order Status、Merchant、Order Note 等是英文，旁邊又是中文。如果英文是刻意的，至少「Checkout｜請TA代付」這種並排的按鈕要統一 | `shop-detail-light.jpg`、`shop-cart-light.jpg`、`shop-paid-light.jpg` | 美感 | 中 |
| 共創 | 圓角不一致 | 彈窗是大圓角，裡面的按鈕、輸入框、關閉鈕是直角；檔案頁也是圓角卡片夾直角格子 | `cocreate-new-light.jpg`、`cocreate-archive-light.jpg`、`cocreate-cast-light.jpg` | 美感 | 中 |
| 共創 | 設定、後台記錄 | 開關只用 ON／OFF 文字，不像可以按；出現 keyword、path、PATCH、session、「清理原生tool呼叫歷史——防報錯」這種工程用語 | `cocreate-settings-light.jpg`、`cocreate-settings-bottom-light.jpg`、`cocreate-log-light.jpg` | 美感 | 中 |
| 音樂 | 迷你聊天窗 | 整個聊天縮到約一半，字太小看不清楚，也蓋住歌名；深色時視窗標題列還是米白色、外框白線 | `music-mini-chat-light.jpg`、`music-mini-chat-dark.jpg` | 美感 | 中 |
| 在場 | 錄製、文章（淺色） | 淺色模式下這兩頁是深藍，跟淺色首頁跳太大；錄製頁底部又是一段黑。可能是刻意的，不確定 | `presence-rec-light.jpg`、`presence-article-light.jpg` | 美感 | 中 |
| 共創 | 儲存／匯出提示 | 提示蓋住作品名，切換頁面後還留著 | `cocreate-export-light.jpg`、`cocreate-chapter-editing-light.jpg` | 錯誤 | 低 |
| 共創 | 章節編輯 | 已經在編輯了，提示還寫「點選右上角編輯按鈕開始寫入」；正文框比摘要框寬一圈、沒對齊；CHAPTER.01 和 CHAPTER 01 重複 | `cocreate-chapter-edit-light.jpg` | 錯誤 | 低 |
| 共創 | 新增角色彈窗 | 內容比彈窗高一點，底部兩個按鈕下緣被圓角切掉，要再捲一下 | `cocreate-cast-light.jpg` | 錯誤 | 低 |
| 共創 | 數字與 READY／EMPTY 字體 | 筆畫有粗有細有實心，在黑市很適合，在寫作頁看起來像缺字 | `cocreate-index-light.jpg`、`cocreate-archive-light.jpg` | 美感 | 低 |
| 音樂 | 播放中的清單列 | 音符圖示和跳動長條疊在一起，兩個都看不清楚 | `music-playing-light.jpg` | 錯誤 | 低 |
| 音樂 | 播放頁歌手名 | 名字長時折成兩行置中，跟左對齊的歌名錯開 | `music-player-light.jpg`、`music-lyrics-light.jpg` | 錯誤 | 低 |
| 音樂 | 本地歌的歌手與評論 | 歌手有「›」、下面有評論鈕，按了只說沒有。本地歌可以直接不顯示 | `music-artist-local-light.jpg`、`music-comment-toast-light.jpg` | 美感 | 低 |
| 音樂 | 匯入 | 匯入完成沒有提示，只是清單多一首 | `music-import-done-light.jpg` | 美感 | 低 |
| 音樂 | 底部小鳥動效 | 程式有播三隻鳥跳動，但畫面上是幾個深色小點貼在黑底上，幾乎看不到 | `music-playing-light.jpg`；`styles/music.css:409,4265` | 動效 | 低 |
| 記帳 | 首頁 | 「進帳」和「超支」兩欄標題沒對齊（差 2～3px）；大數字沒有千分位（128528.78） | `ledger-over-light.jpg` | 錯誤 | 低 |
| 記帳 | 流水 | 同一天的帳新加的排在後面，剛記的那筆不在最上面 | `ledger-list-light.jpg` | 美感 | 低 |
| 專注 | 今天／最近 7 天 | 兩邊數字高度差約 5px | `focus-ready-light.jpg` | 錯誤 | 低 |
| 專注 | 完成 | 做完後時鐘直接回到「準備好了 25:00」，只有兩行小字，沒有完成的感覺 | `focus-done-light.jpg` | 動效 | 低 |
| 背單字 | 一次貼很多 | 貼四行、其中一行格式不對，只寫「加了 3 個」，沒說哪一行沒加 | `vocab-bulk-light.jpg` | 錯誤 | 低 |
| 背單字 | 「第 1 格」 | 沒有說明，看不出是熟練度 | `vocab-home-light.jpg`、`vocab-list-light.jpg` | 美感 | 低 |
| 背單字 | 錯題本沒資料 | 只有兩行小字，下面全空；沒東西可移出還寫移出說明 | `vocab-wrong-light-empty.jpg` | 美感 | 低 |
| 在場 | 往期選單 | 選單標題從 y≈28 開始，比其他頁高，真機可能碰到狀態列。不確定 | `presence-menu-light.jpg` | 錯誤 | 低 |
| 在場 | 建立訪談 | 「未綁定身份」是下拉選單但沒有箭頭，看起來像輸入框 | `presence-new-light.jpg` | 美感 | 低 |
| 包裹 | 進度文字 | 沒到店時第三格寫「待收件」，到店後變「待取件」，上面分頁也叫待取件 | `parcel-list-mid-light.jpg` | 錯誤 | 低 |
| 包裹 | 篩選列往上捲 | 固定時上方留 8px 縫，卡片從縫裡露出來；底半透明，文字隱約疊到（毛玻璃） | `parcel-list-mid-light.jpg` | 錯誤 | 低 |
| 包裹、共創 | 等寬字裡的中文與單號 | 單號變成細襯線字，等寬標籤旁的中文變細點陣字。可能只是這台 Windows 沒字型，iPhone 不一定，不確定 | `parcel-detail-light.jpg`、`cocreate-home-light.jpg` | 美感 | 低 |
| 黑市 | 對比 | 未選分頁、說明、空畫面文字、「監控中」警告都很暗，部分幾乎讀不到 | `market-cabinet-light.jpg`、`market-publish-light.jpg` | 美感 | 低 |
| 黑市 | 同步失敗 | 內文直接顯示英文 `Failed to fetch`。失敗是檢查時擋連線造成的，但文案本身要改 | `market-sync-error-light.jpg` | 錯誤 | 低 |
| 用語 | 多處 | 不是台灣常用說法：播放列表、全屏（音樂）；導航、渲染、一屏（閱讀）；數碼好物、已發貨、已到貨（購物）；自定義（黑市）；示例（自訂樣式） | `music-queue-light.jpg`、`reading-toc-light.jpg`、`shop-home-light.jpg` | 錯誤 | 低 |

## 動效看過的結果

- 音樂首頁唱盤：有轉。轉的是中間的標籤（10 秒一圈），唱針也會移上去；黑色唱片本身沒有會動的反光，要看標籤才知道在轉。
- 音樂播放頁黑膠樣式：有轉，但唱片太淡、音符看不清楚，幾乎看不出來。背景光有慢慢移動。
- 閱讀翻頁：有播，問題見上表。拍的時候把動畫放慢到 0.12 倍。
- 背單字翻卡、換下一張：都有播，看得清楚。
- 專注：數字滾動、進度環、刻度盤都有動。

## 看過、沒有問題的畫面（紫色和標題列色條已列在上面，不重複）

- 音樂：刪除確認、設定、自訂樣式（除了用語）、歌詞捲動、沒歌的畫面、一起聽小窗。
- 閱讀：刪書、寫批註和自動批註彈窗、淺色批註、直排（淺色）、改字級與文字顏色。
- 記帳：記一筆、刪除二次確認、月底回顧、沒資料的月份。
- 專注：準備、計時中、暫停、休息、七天統計。
- 背單字：長單字、完成、單字清單、刪除二次確認。
- 共創：作品庫、改名、刪作品、刪章節、章節目錄。
- 在場：未完成錄製、刪除確認、完成後直接打開文章。
- 購物：付款彈窗、訂單詳情版面、清空確認、設定兩頁。
- 黑市：進場動畫、市場、檔案詳情、選角色、小劇場開場。
- 包裹：新增、編輯、金鑰頁、待取件、已封存、異常、查無單號、沒資料。

## 沒拍到的畫面與原因

- 音樂的推薦、搜尋、我的、歌單、評論、歌手頁：要連網易雲，外部連線全部擋掉，這版只看到「本地」分頁。
- 音樂分享到聊天：沒有測。上傳背景圖後的樣子也沒有拍。
- 閱讀的 PDF、EPUB、PDF 預批註、捲動模式、雙語批註、自訂字型與背景圖上傳：只用假 TXT，沒有測。
- 共創的 AI 修改待確認、修訂回滾、會話記憶總結、匯出成功的檔案：假模型只回普通文字，不會觸發改稿；匯出只測到「還沒有正文」那次。
- 在場的「正在結稿」、逐字稿展開、多位受訪者：假模型瞬間回覆，結稿畫面一閃而過；逐字稿和多人沒有測。
- 購物的搜尋生成商品、分類重新整理、代付送出後的聊天卡片：沒有按到送出。
- 黑市的小劇場對話、結束寫入記憶、購買社群檔案、實際發布：前兩項沒有測，後兩項需要外部服務。
- 包裹實際查詢與更新：沒有金鑰，也不連外部服務。
- 讀取中的畫面大多沒有拍到，因為假回覆是立即回傳。

## 隱私檢查

用眼睛看過這個資料夾的圖，沒有看到 11 位數、像手機號碼的帳號，所以沒有遮任何圖。圖中的長編號只有假包裹單號（`TEST…`、`YT123456`），付款視窗的卡片尾號 0214 也是假資料。
