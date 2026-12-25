# stories：夢境劇場、手記、劇情、時光信、攻略本、漫卷、獨家特調

main@512dcf1，402×874，Chromium。深色＝裝美化包 v128。全部是假資料、假模型。`-light／-dark` 結尾省略時表示兩種都有。`*-motion-*` 是連拍條，由左到右；綠線是分隔，不是介面。

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 時光信 | 桌面信封、桌面讀信（淺色） | 主按鈕「打開」「收進時光信」字色 #505e76 壓在藍底 #345e9c 上，幾乎看不見；深色正常 | letters-desktop-envelope-light.jpg、letters-desktop-reading-light.jpg；components/letters/letter-envelope.tsx:109（字色 #505e76 是實測；推測按鈕沒吃到 --c-on-active） | 錯誤 | 高 |
| 劇情 | 狀態列／小劇場方案（深色） | 「儲存並啟用」白底白字，看不見 | story-status-scheme-dark.jpg、story-theater-scheme-dark.jpg；components/story/story-settings-page.tsx | 錯誤 | 高 |
| 劇情 | 懸浮小手機（深色） | 小手機仍是白底，角色名和關閉鈕變成淺灰，幾乎看不見；懸浮球是淺灰底白圖示 | story-mini-phone-dark.jpg、story-reading-tools-dark.jpg；styles/story.css:1159-1164（寫死 #fff） | 錯誤 | 高 |
| 漫卷 | 選角色，點第二張 | 整頁往左推 40px：返回鍵、「漫卷」標題被切掉，右邊露出一條；設定彈窗、遮罩也跟著歪。真實觸控一樣會發生（.vns-shell scrollLeft=40） | vnmode-select-touch.jpg、vnmode-settings.jpg；components/vn/vn-select.tsx:71（scrollIntoView 連外層一起捲） | 錯誤 | 高 |
| 漫卷 | 送出後生成失敗 | 沒有任何錯誤訊息，直接跳回空的輸入框，剛寫的字也沒放回；但那句已存進回顧，重送就變兩句 | vnmode-player-fail.jpg、vnmode-history.jpg；components/vn/vn-player.tsx:613、729（只 console.error） | 錯誤 | 高 |
| 獨家特調 | 酒櫃材料詳情 | 標題被六顆圖示擠成一字一行「守／燈／人」 | mixology-material-detail.jpg；components/mixology/mixology-app.tsx:1000 起、styles/mixology.css:1054 | 錯誤 | 高 |
| 手記 | 定時寫日記 | 一勾「定時」就立刻替所有角色各寫一篇（還來不及選角色），沒先問也沒提示會呼叫模型；API 按次計費 | diary-timer-on.jpg、diary-shelf-timer-on.jpg；lib/diary-entry-timer-service.ts:139、diary-entries-app.tsx 存設定的 effect | 錯誤 | 高 |
| 手記 | 書架（深色） | 書皮是很亮的淺藍／淺綠，上面的「4 篇 日期」是淺灰字，看不見；中間又貼一塊黑，像沒做完 | diary-shelf-dark.jpg；styles/diary.css:3985-4005 被美化包蓋掉一半 | 錯誤 | 高 |
| 手記 | 讓 TA 寫、定時（深色） | 選中的角色圖示變黑底黑圖示，看起來像消失；確認鈕是黑底，沒有主按鈕的樣子 | diary-write-panel-selected-dark.jpg、diary-timer-on-dark.jpg；styles/diary.css:1127 | 錯誤 | 中 |
| 手記 | 日記字型 | 沒調過也顯示 85%，日記一直用最小字；恢復預設後重開還是 85%（讀不到值被當成 0） | diary-font.jpg；lib/diary-entry-storage.ts:153 | 錯誤 | 中 |
| 手記 | 生成結果提示 | 白色提示蓋住標題、返回和右上兩顆按鈕；失敗訊息停很久，開了彈窗還在 | diary-write-fail.jpg、diary-write-panel.jpg | 錯誤 | 中 |
| 手記 | 翻開日記 | 夾子蓋住頁面標題「日記」，標題露出一半 | diary-detail.jpg | 美感 | 低 |
| 手記 | 日記頁 | 「讓TA寫」圓鈕蓋住最下面那篇的字；深色時是黑底黑卡，看不出是按鈕 | diary-pages.jpg | 錯誤 | 中 |
| 手記 | 書架（淺色） | 不同角色的書常是同一個綠色，分不出來；頭像沒圖時是機器人圖示 | diary-shelf-light.jpg；diary-entries-app.tsx:822（用 id 算色） | 美感 | 中 |
| 手記 | 整體（淺色） | 底是淡紫粉 #e4dcf0 → #e6e6f8，圓鈕、「定時未開啟」「最新一頁」是紫紅 #7c5677，按鈕又是藍 #345e9c，彼此不搭 | diary-shelf-light.jpg、diary-pages-light.jpg | 美感 | 中 |
| 手記 | 整體（深色） | 膠帶、標籤底線、部分卡片底是紫；卡片一張黑、一張藍紫，交錯很亂；內文黑卡略帶暖褐 | diary-pages-dark.jpg | 美感 | 中 |
| 手記 | 沒有日記 | 只有一個圖示、兩行字和一顆按鈕；深色按鈕黑到看不出來 | diary-shelf-light-empty.jpg、diary-shelf-dark-empty.jpg | 美感 | 中 |
| 手記 | 刪除日記 | 「刪除」淡粉底，跟其他 App 的實心紅不同；兩顆只有約 38px 高 | diary-delete-dialog.jpg | 美感 | 低 |
| 手記 | 書架點一本 | 沒有任何翻開動作，直接換頁 | diary-motion-book.jpg | 動效 | 中 |
| 夢境劇場 | 記憶片段、她寫的那一步 | 中文斜體 | dreams-frag-3.jpg、dreams-write-second.jpg；styles/dreams.css:135、182 | 美感 | 高 |
| 夢境劇場 | 首頁、寫夢、舞台 | 全頁淡紫霧（--ui-iris #8a79d3）；主按鈕 #6d70c0（深色 #c6baf4）、分段鈕底、月亮船插圖、書本圖示底都是紫 | dreams-home.jpg、dreams-write-setup.jpg；styles/dreams.css:5-22、56 | 美感 | 高 |
| 夢境劇場 | 首頁（淺色） | 同一頁有藍 #345e9c 的角色鈕和紫 #6d70c0 的主按鈕，兩種主色；進到寫夢主按鈕又變藍 | dreams-home-light.jpg、dreams-write-setup-light.jpg | 美感 | 中 |
| 夢境劇場 | 夢裡字幕 | 整頁背景不動，只有一兩行小字（17–20px）在正中淡入淡出，不像在做夢；詩、字幕、記憶、獨白幾乎長得一樣 | dreams-frag-1.jpg～dreams-frag-9.jpg、dreams-motion-fragments.jpg | 動效 | 高 |
| 夢境劇場 | 留白 | 整整 2 秒畫面全空，沒有光或任何變化，像當掉 | dreams-frag-4.jpg | 動效 | 中 |
| 夢境劇場 | 眼皮張開 | 有播，看得到（約 0.9 秒），但是兩片灰色直邊方塊，淺色 #cacbdb、深色 #33313a，像鐵捲門；深色時眼皮比夢還亮 | dreams-motion-open.jpg；styles/motion.css:173-178 | 動效 | 中 |
| 夢境劇場 | 醒來卡 | 1.6 秒單純變濃，前半秒幾乎看不到東西 | dreams-motion-wakecard.jpg；styles/dreams.css:138 | 動效 | 低 |
| 夢境劇場 | 進寫一場夢 | 420ms 淡入，兩頁顏色一樣，幾乎看不出來 | dreams-motion-writer-open.jpg；styles/motion.css:216 | 動效 | 低 |
| 夢境劇場 | 等待夢浮現、寫作中 | 只有一顆 8px 的點在閃 | dreams-peek-busy.jpg、dreams-write-busy.jpg | 動效 | 中 |
| 夢境劇場 | 長按後編輯 | 編輯框下面的「取消／儲存」被底部輸入列切掉，要自己再往下捲 | dreams-write-edit.jpg；components/dreams/dream-writer.tsx:134 | 錯誤 | 中 |
| 夢境劇場 | 沒有夢 | 兩張卡各一行小字，下面一大片空 | dreams-home-light-empty.jpg、dreams-no-dreams.jpg | 美感 | 中 |
| 夢境劇場 | 頂部 | 淺色頂欄白、內容淡紫；深色頂欄純黑、內容藍紫，交界是一條硬線 | dreams-home.jpg | 美感 | 中 |
| 劇情 | 長按選單 | 「重試、刪除、刪除以下」暗灰字在深灰底 #2c2c2c 上，淺色幾乎看不見；方角黑框和整個 App 不搭 | story-longpress.jpg；styles/story.css:1549、1577 | 錯誤 | 高 |
| 劇情 | 長按選單的刪除、刪除以下 | 看程式是按了直接刪，沒有確認（「從這段接著寫」有）；沒有實際按 | components/story/story-app-base.tsx:1818 | 錯誤 | 中 |
| 劇情 | 設定的停用按鈕（深色） | 「應用字型 URL」灰底黑字、游標位置選中的「選項中間」白底白字，看不見 | story-settings-3-dark.jpg、story-settings-toggled-2-dark.jpg | 錯誤 | 中 |
| 劇情 | 底部工具 | 「續寫、輸入、自動」只有 10px、26px 高，播放鍵 27px，又淺又小很難按；沒有底，正文從下面穿過去疊在一起 | story-reading.jpg、story-reading-tools.jpg、story-edit.jpg | 錯誤 | 中 |
| 劇情 | 狀態列 | 前兩行黏成一行：「時間｜晚上九點四十地點｜河堤公寓樓下」 | story-folds-open.jpg、story-status-open.jpg；components/ui/story-html-renderer.tsx | 錯誤 | 中 |
| 劇情 | 輸入框 | 提示字很淡，淺色近白、深色近黑 | story-start.jpg | 錯誤 | 中 |
| 劇情 | 正文 | `*…*` 顯示成中文斜體 | story-reading.jpg；styles/story.css:724、1323 | 美感 | 高 |
| 劇情 | 閱讀頁 | 書封、太陽 #8a79d3、按鈕底 #f1effa、她的段落右邊線和底 #f2effb、書脊都是紫 | story-start.jpg、story-reading.jpg | 美感 | 高 |
| 劇情 | 生成失敗 | 錯誤只是一行很淡的灰字，沒有重試鈕，看起來像正文 | story-fail.jpg | 錯誤 | 中 |
| 劇情 | 編輯 | 編輯時直接露出 <story_status>、<summary> 等標籤 | story-edit.jpg | 美感 | 低 |
| 劇情 | 設定用語 | 「選擇見面物件」「多人見面物件」（應是對象）、「自定義」「畫素/秒」「重建劇情渲染快取」「輸出契約」「輸出渲染」「上下文」 | story-settings-1.jpg、story-group-dialog.jpg、story-status-scheme.jpg | 錯誤 | 中 |
| 劇情 | 設定 | 一頁塞約 3500px，小字 9–11px，勾選框用系統方框，跟其他設定頁不同 | story-settings-1.jpg～story-settings-5.jpg | 美感 | 中 |
| 劇情 | 小手機 | 線上聊天接回劇情後，名字寫「使用者：」，小手機裡是「我」；小手機內文 10px、時間 8px | story-after-mini.jpg、story-mini-phone-reply.jpg | 錯誤 | 中 |
| 劇情 | 背景桌布（深色） | 沒設桌布時是一大塊亮白 | story-wallpaper-dark.jpg | 美感 | 中 |
| 劇情 | 深色搭其他頁面樣式 | 深色時選手帳、水墨、玫瑰、青苔會整頁變亮；不確定是不是故意 | story-theme-ink-dark.jpg、story-theme-rose-dark.jpg | 美感 | 低 |
| 劇情 | 切換主題後的輸入列 | 手帳、水墨、玫瑰、青苔的正文變色，底下輸入列都還是冷白 | story-theme-warm-light.jpg、story-theme-sage-light.jpg | 美感 | 低 |
| 時光信 | 整體（淺色） | 全頁淡紫 #deddf2，按鈕、連結、頁籤、郵票、信件左邊線都是紫 #64549b | letters-home-light.jpg；styles/letters.css:3-12 | 美感 | 高 |
| 時光信 | 整體（深色） | 藍按鈕 #246bfd 配紫字 #beb0f3、紫郵票、紫斜紋，兩套主色混用 | letters-home-dark.jpg | 美感 | 高 |
| 時光信 | 信少時（深色） | 內容底的藍黑只到最後一張卡，下面變另一種灰黑，出現橫向色塊 | letters-no-letters-dark.jpg、letters-home-dark-empty.jpg；styles/letters.css:12 | 錯誤 | 中 |
| 時光信 | 寄一封慢信（深色） | 點進去寫字，字和框突然變大，版面往下跳（美化包把輸入框聚焦時設成 16px） | letters-slow-typed-dark.jpg | 錯誤 | 低 |
| 時光信 | 失敗訊息 | 跟說明文字同一種灰，不像錯誤 | letters-fail.jpg | 美感 | 低 |
| 時光信 | 刪除 | 已寄到的信也寫「刪掉就不會寄出」 | letters-delete-dialog.jpg；components/chat/future-letters-section.tsx | 錯誤 | 低 |
| 時光信 | 信紙 | 「關上」是小方塊，字貼邊；彈窗像一般對話框，不像信 | letters-read.jpg、letters-reply.jpg | 美感 | 中 |
| 時光信 | 拆信封 | 有播，封蓋和信紙看得到；但約 400ms 時信封整個消失，信再從透明浮出來，中間斷一下。深色的信紙是黑底灰線，幾乎看不見 | letters-motion-envelope.jpg | 動效 | 中 |
| 時光信 | 桌面信封（淺色） | 後面的桌面圖示透出來。Chromium／Android 才有，iPhone 未確認 | letters-desktop-envelope-light.jpg | 美感 | 低 |
| 攻略本 | 整體（深色） | 選取是灰青 #a3c5cd，主按鈕是亮藍 #246bfd，兩套主色；背景右上有紫光 | strategy-home-dark.jpg、strategy-new-dark.jpg | 美感 | 中 |
| 攻略本 | 對局（淺色） | 新局按鈕是墨綠，「送出／讓他選／重寫這段」又是藍；底 #e4e6f4 偏淡紫 | strategy-play-second-light.jpg、strategy-quiz-draft-light.jpg | 美感 | 中 |
| 攻略本 | 他在想怎麼出招 | 等待只有左下一行小字，選項整排變淡，像當掉 | strategy-motion-answer.jpg | 動效 | 中 |
| 攻略本 | 停用的按鈕（深色） | 「送出、讓他選、他在想怎麼開場」深藍底灰字，很難讀 | strategy-play-first-dark.jpg、strategy-new-busy-dark.jpg | 錯誤 | 中 |
| 攻略本 | 沒有局 | 按鈕下面整頁空白，沒有圖也沒有說明 | strategy-home-light-empty.jpg、strategy-home-dark-empty.jpg | 美感 | 中 |
| 攻略本 | 出題，答完 | 「你猜中了」只是一行灰字，沒有獎勵感 | strategy-quiz-answered.jpg | 美感 | 低 |
| 漫卷 | 選角、章節、設定 | 淺色底 #dddcf2、按鈕 #55518a、進度條與星圖紫；深色底 #211e2e、按鈕 #d0c7f4、圖片整張染紫；預設主題就叫「紫夜」 | vnmode-select.jpg、vnmode-chapters-archived.jpg、vnmode-settings.jpg | 美感 | 高 |
| 漫卷 | 播放、回顧 | 旁白是中文斜體 | vnmode-player-narration.jpg、vnmode-history.jpg；styles/vn.css:430（另 739、831） | 美感 | 高 |
| 漫卷 | 播放（沒上傳場景圖） | 背景是酒紅帶褐 #40263a → #12070b，偏暖偏髒；沒有立繪時中間全空 | vnmode-player-frame-2.jpg | 美感 | 中 |
| 漫卷 | 設定（黑白、深藍、象牙主題） | 次要說明和顏色名稱幾乎看不見（字太淡，跟模糊無關） | vnmode-settings-theme1.jpg、vnmode-settings-theme2.jpg、vnmode-settings-theme3.jpg | 錯誤 | 中 |
| 漫卷 | 設定、情節控制、回顧、長按選單 | 後面的字透出來。Chromium／Android 才有，iPhone 未確認 | vnmode-settings-theme1.jpg、vnmode-beats.jpg、vnmode-history-menu.jpg | 錯誤 | 低 |
| 漫卷 | 輸入 | 「＋」和送出兩段式，要先按＋才能送，沒有說明；停用時幾乎看不見 | vnmode-player-input.jpg、vnmode-player-pending.jpg | 美感 | 中 |
| 漫卷 | 用語 | 「傳送到漫卷資源」（應是「前往」）、回顧顯示「使用者／AI」、編輯露出 <scene> 標籤、英文 STORY LINE、Visual novel backgrounds | vnmode-settings.jpg、vnmode-history-edit.jpg、vnmode-assets.jpg | 錯誤 | 中 |
| 漫卷 | 選角色展開 | 沒有過場，一格就跳到定位 | vnmode-motion-select.jpg | 動效 | 中 |
| 漫卷 | 進播放的幕 | 有播，但幕是黑色 #0b0b0e、後面也是近黑，沒有場景圖時幾乎看不出來 | vnmode-motion-curtain.jpg；styles/motion.css:148 | 動效 | 中 |
| 漫卷 | 生成歸檔記憶 | 按了轉圈，結束後沒有任何成功或失敗的提示。不確定：可能是我的假回覆格式不對 | vnmode-chapters-summarized.jpg | 錯誤 | 低 |
| 獨家特調 | 整體（淺色） | 淺色下酒材、配方、酒櫃、對局和所有彈窗都是深藍紫 #2b345f，只有吧檯是淺色，切換分頁一明一暗 | mixology-menu-light.jpg、mixology-bar-light.jpg、mixology-slot-picker-light.jpg | 美感 | 高 |
| 獨家特調 | 整體 | 彈窗底、分類鈕、主按鈕 #c0b0e4／#d0c4f4、圓鈕、對白字、她的泡泡、滑桿都是紫 | mixology-material-editor.jpg、mixology-game.jpg、mixology-game-bg.jpg | 美感 | 高 |
| 獨家特調 | 對局正文 | `*…*` 是中文斜體 | mixology-game-reply.jpg；styles/mixology.css:1431 | 美感 | 高 |
| 獨家特調 | 分類鈕選中時 | 下面小字「角色資料」紫字壓紫底，看不清楚 | mixology-cabinet.jpg | 錯誤 | 中 |
| 獨家特調 | 吧檯（深色） | 背景帶酒紅褐 #30202a | mixology-bar-dark.jpg | 美感 | 中 |
| 獨家特調 | 頂部 | 副標被切成「用材料調出一套…」，跟右邊按鈕搶位子 | mixology-menu.jpg、mixology-cabinet.jpg | 美感 | 中 |
| 獨家特調 | 吧檯、修改方案的滑動卡 | 右邊下一張被內距硬切一刀，不是滑出螢幕邊 | mixology-bar.jpg、mixology-game-recipe.jpg | 錯誤 | 低 |
| 獨家特調 | 連不上大廳 | 直接顯示英文 Failed to fetch（斷線是我擋的，但英文會露給她看） | mixology-menu.jpg、mixology-hall.jpg；lib/mixology/hall-client.ts:55 | 錯誤 | 中 |
| 獨家特調 | 生成失敗 | 提示只停 2.2 秒就消失，三行字讀不完；那句話留在畫面，之後沒有重試提示 | mixology-game-fail.jpg；components/mixology/mixology-app.tsx:147 | 錯誤 | 中 |
| 獨家特調 | 種子裡的舊對局再送一句 | 跳出英文 Cannot read properties of undefined (reading 'trim')。不確定：種子資料可能缺欄位，自己新建的對局正常 | 未附圖 | 錯誤 | 低 |
| 獨家特調 | 用語 | 等待時寫「調變中…」（應是調配中）、「國內版」 | mixology-game-busy.jpg、mixology-connectors.jpg | 錯誤 | 低 |
| 獨家特調 | 等待回覆 | 三顆小點，靠左貼邊，沒對齊正文 | mixology-game-busy.jpg | 動效 | 低 |
| 獨家特調 | 進對局 | 有淡入，但內容要約 0.5 秒後才出現，中間是整片黑 | mixology-motion-game.jpg | 動效 | 低 |
| 獨家特調 | 沒資料的酒櫃、對局 | 小圖示加兩行字，其他全空 | mixology-cabinet-light-empty.jpg、mixology-games-light-empty.jpg | 美感 | 中 |
| 共用 | 字型（漫卷） | 字型清單指定 Noto Sans SC／PingFang SC，中文會用到簡體字形；畫面文字本身沒看到簡體字 | components/vn/vn-select.tsx:112、vn-chapters.tsx | 錯誤 | 中 |

## 看過、沒有問題的畫面
（紫色已在上面整體列過，不再逐張重複。）
- 夢境劇場：刪除確認、失敗訊息、寫作斷掉「接著寫」、醒來與結束、閱讀位置（捲到 620，離開再回來還是 620）、換角色、內心／動作切換。
- 手記：翻開日記的翻頁動作（看得清楚）、拖到垃圾桶、內頁各種段落（引用、更正、待辦、圖片）、放大字。
- 劇情：開場與沒開始的樣子、書封翻正動作（有播）、快捷新劇情、從這段接著寫的確認、目錄、增加分線、斷掉接著寫。
- 時光信：寄出、封好、列表、偷看確認、偷看後、沒有未拆信。
- 攻略本：三種玩法開局、失敗訊息、結局、出題、刪除確認；下一回合淡入和心動條有播。
- 漫卷：選項、情節節點新增、回放／歸檔確認、隱藏對話、選角進場動作（有播）。
- 獨家特調：建立材料、選料、命名、我的配方、配方選單、選開場、編輯訊息、回溯確認、彈窗滑出動作（有播）。

## 沒拍到的畫面與原因
- 手記的留言牆、留言編輯器和它的彈窗：程式關著，畫面上進不去（components/diary/diary-app.tsx:16 `NOTE_WALL_UI_ENABLED = false`）。日記本身沒有手動編輯器。
- 劇情「回憶」：找不到獨立頁面，只有獨立分線的「結束並加入記憶」，沒按到；多人劇情、刪除分線、自動閱讀與語音播放中也沒拍。長按的「刪除」「重試」沒有真的按。
- 劇情「從這段接著寫」確認：深色沒拍到。深色的頁面樣式圖拍的時候段落停在編輯中，所以看得到標籤。
- 攻略本：從畫面按「提前結束」、寫結局等待中、猜錯的樣子沒拍；種子那局沒有下一段，所以 strategy-novel 停在半路。
- 漫卷：有場景圖和立繪的播放、語音、自動播放、回放中、提示詞展開沒拍（沒有圖檔）；設定頁內部捲動沒拍。漫卷資源頁只拍沒資料的樣子。
- 獨家特調：大廳是我用假回應補的，詳情停在「細節載入中」「已下架」是假資料不完整；聯結器新增、機括、小票、外觀、尾調、濾網編輯器、上傳發布沒拍。
- 完全沒有角色時的空畫面：`?empty=1` 仍有兩個角色，沒拍。
- 沒資料版：夢境劇場只拍淺色空版（深色看 dreams-no-dreams-dark）；漫卷只拍淺色空版。
- 玻璃模糊：Chromium 看不到，要在 iPhone 上看。
