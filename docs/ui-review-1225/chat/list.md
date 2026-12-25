# 朋友圈・工坊・聊天・日曆 檢查清單

截圖檔名省略結尾的 `-light.jpg`／`-dark.jpg`；只發生在一種模式的會寫明。程式路徑以 `float-ui` 為準。

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 朋友圈 | 封面換成深色照片（淺色） | 返回、重新整理、相機三顆按鈕是深色，蓋在封面上幾乎看不見 | moments-cover-set-light | 錯誤 | 高 |
| 朋友圈 | 貼文列表（淺色） | 底部分頁列半透明又沒模糊，貼文的字直接穿過「訊息／聯絡人／動態」四個字，兩層字疊在一起讀不了；主頁分頁也一樣 | moments-feed-top-light、moments-photo-desc-light、chat-me-light；`styles/chat.css` `.chat-bottom-glass-bar` | 錯誤 | 高 |
| 朋友圈 | 圖片描述貼文（沒生圖時） | 淺色是中文斜體；深色縮成 80×80 小方塊，字多會被切掉 | moments-photo-desc；`components/chat/moment-post-card.tsx:397` 的 `italic` | 錯誤 | 中 |
| 朋友圈 | 留言彈窗、編輯動態、發文選位置（深色） | 藍底主按鈕的字是黑色；「傳送」停用時深藍底黑字，看不見 | moments-comment-modal-dark、moments-post-edit-dark、moments-compose-location-dark | 錯誤 | 高 |
| 朋友圈 | 貼文列表（深色） | 往下捲之後頂欄沒有「動態」標題，淺色有 | moments-feed-posts-dark | 錯誤 | 低 |
| 朋友圈 | 貼文列表（淺色） | 按過讚的愛心是灰色，看不出有沒有按；深色是紅色 | moments-feed-posts-light | 錯誤 | 中 |
| 朋友圈 | 貼文列表（淺色） | 時間靠最左邊，跟正文、圖片不在同一條線 | moments-feed-posts-light | 美感 | 中 |
| 朋友圈 | 列表底 | 「檢視更多動態」箭頭朝上，實際是往下載入更多 | moments-feed-bottom；`moments-feed.tsx` hasMorePosts 區塊 | 錯誤 | 低 |
| 朋友圈 | 頁首 | 淺色左對齊圓頭像、深色右對齊方頭像，兩個模式像兩個 App；追蹤數字 128／12.4K／8.2M 是寫死的假數字 | moments-feed-noposts；`moments-feed.tsx` feed-profile-stats | 美感 | 中 |
| 朋友圈 | 頁首（深色、沒設封面） | 封面 #2c2c2e 與頭像方塊同色，頭像只剩下緣一條突出 | moments-feed-noposts-dark | 美感 | 中 |
| 朋友圈 | 沒貼文 | 大片空白只有一行「還沒有動態，發一條吧」，沒有按鈕或圖 | moments-feed-noposts-light-empty、-dark-empty | 美感 | 中 |
| 朋友圈 | 用語 | 「評論」「點贊」「獲贊」「條」「關注」「粉絲」不像台灣用語（留言、按讚、則、追蹤）；「贊／讚」同頁混用；同一個功能叫「動態」又叫「朋友圈」 | moments-feed-top、moments-delete-confirm、moments-compose-blank | 錯誤 | 中 |
| 朋友圈 | 各彈窗 | 同一個 App 三種彈窗：留言用藥丸鈕加藍灰遮罩、編輯用藍色方鈕、刪除用紅色方鈕；圓角、遮罩都不同 | moments-comment-modal、moments-post-edit、moments-delete-confirm | 美感 | 中 |
| 朋友圈 | 編輯動態 | 欄位名稱置中、輸入框內文粗體，跟其他表單不同 | moments-post-edit | 美感 | 低 |
| 朋友圈 | 發文頁（深色） | 內容區純黑、頂欄 #1c1c1e，像兩塊拼起來；點「所在位置」展開後輸入框不會自動聚焦 | moments-compose-blank-dark、moments-compose-location-dark | 美感 | 低 |
| 朋友圈 | 發文頁 | 只有文字不能發（空白）是對的，但只放照片、沒寫字時不能發表，按鈕也沒說原因 | moments-compose-blank；`moments-compose.tsx` canPublish | 錯誤 | 低 |
| 朋友圈 | 看大圖 | 沒有關閉鈕，只能猜要點背景 | moments-photo-view；`media-preview-overlay.tsx` | 美感 | 低 |
| 工坊 | 全部 | 品牌色就是紫色：圖示底 #8570ee→#7359e6→#6246d8、所有主按鈕、送出鈕、連結、行內程式碼、輸入框外框、釘選圖示、預覽鈕、右上角光暈 | workshop-home、workshop-drawer、workshop-config、workshop-edit-msg；`styles/qa.css:30-32,500` | 美感 | 高 |
| 工坊 | 對話（深色） | 紫色字（連結、行內程式碼、進行中的工具、呼叫記錄標題）在深底上對比太低，很難讀 | workshop-chat-bottom-dark、workshop-tools-dark、workshop-log-dark | 錯誤 | 高 |
| 工坊 | 回答裡的步驟清單 | 1. 2. 3. 的編號整個不見，只剩縮排 | workshop-chat-bottom；`styles/qa.css` qa-markdown ol 沒把 list-style 加回來 | 錯誤 | 高 |
| 工坊 | 側欄刪除對話 | 按「刪除」立刻刪掉，沒有確認也不能復原 | workshop-drawer-deleted；`phone-qa-app.tsx:528-537` | 錯誤 | 高 |
| 工坊 | 修改訊息 | 按鈕寫成「儲存併發送」，應該是「儲存並傳送」；說明文字同錯；輸入框用等寬字型，中文變成點陣味的細字 | workshop-edit-msg；`phone-qa-app.tsx:1493-1510` | 錯誤 | 中 |
| 工坊 | 提示條 | 提示條半透明疊在標題與三顆圖示上，兩層都看不清；深色仍是白色提示條 | workshop-clean-confirm、workshop-drawer | 錯誤 | 中 |
| 工坊 | 首頁（深色） | 三種底混用：頁面深藍 #12141f、卡片和側欄中性偏褐的 #131211、輸入框深藍紫，像沒配好 | workshop-drawer-dark、workshop-commit-error-dark、workshop-config-dark | 美感 | 中 |
| 工坊 | 首頁頂部 | 右上角光暈被頂欄切掉，y≈90 有一條水平硬邊；捲動時訊息也在同一條線被切斷 | workshop-home、workshop-commit-error | 錯誤 | 中 |
| 工坊 | 引用（深色） | 引用左邊的直線看不見 | workshop-chat-bottom-dark | 錯誤 | 低 |
| 工坊 | 送出鈕 | 可送出時紫底配灰色箭頭，看起來像停用 | workshop-typed | 美感 | 低 |
| 工坊 | 側欄（沒資料） | 整欄只有一行「還沒有對話」 | workshop-drawer-light-empty、-dark-empty | 美感 | 低 |
| 工坊 | 首頁文案 | 說明三段置中、行尾孤字（「置，」「碼。」）；「PAT」「駐場工程師」不好懂 | workshop-home | 美感 | 低 |
| 工坊 | 提案卡 | 按鈕「應用」應該是「套用」 | workshop-tools | 錯誤 | 低 |
| 聊天 | 聯絡人「新的朋友」 | 沒有新申請時按下去完全沒反應 | chat-contacts；`components/chat/chat-contacts-list.tsx:228` `pendingRequests.length > 0 &&` | 錯誤 | 高 |
| 聊天 | 私聊長按選單「刪除以下」 | 按下去立刻刪掉這則和後面全部訊息，沒有確認；多選刪除卻有確認 | chat-context-menu、chat-delete-below | 錯誤 | 高 |
| 聊天 | ＋面板、表情、貼圖（深色） | 面板打開時「＋」跑到面板左上角，單獨佔一排，跟其他按鈕分開 | chat-plus-panel-dark、chat-emoji-panel-dark、chat-sticker-panel-dark、group-plus-dark | 錯誤 | 高 |
| 聊天 | 發紅包、轉帳、送禮、編輯訊息彈窗 | 彈窗底半透明，後面的對話字透出來跟表單疊在一起；編輯訊息連遮罩都沒有 | chat-plus-redpacket、chat-plus-transfer、chat-plus-gift、chat-edit-msg、group-plus-redpacket | 錯誤 | 高 |
| 聊天 | 紅包／轉帳明細 | 整塊藍紫漸層（約 #152346→#4d4680） | chat-detail-transfer、group-redpacket | 美感 | 高 |
| 聊天 | 心聲卡的狀態值 | 四條長條全是紫和粉紫漸層；「佔有慾」「依賴」用 `--c-icon-violet #8066c0`、`--c-icon-lilac #a38bcf` | chat-heart-states；`components/chat/state-values-panel.tsx:8,13`、`styles/tokens.css:63,69` | 美感 | 高 |
| 聊天 | 聊天資訊（私聊、群聊） | 圖示用紫 #7c3aed、藍紫 #5b4ddb、桃紅 #d83f87，一頁二十多顆；深色把紫圖示放在近黑圓底，幾乎看不見 | chat-info-2～7、group-info-1～3 | 美感 | 高 |
| 聊天 | 心聲卡、圖片描述卡、狀態列署名 | 中文斜體 | chat-heart-panel、chat-heart-states、chat-media-4 | 美感 | 高 |
| 聊天 | 從一個聊天的「聊天資訊」直接跳到別的聊天（通知、桌面入口） | 新聊天打開了，但舊聊天的資訊頁還蓋在最上面，看到的是錯的聊天 | chat-switch-room-info-stuck（從群聊資訊頁打開周遠） | 錯誤 | 高 |
| 聊天 | 群視訊通話（淺色） | 頭像底是白到灰的漸層，白色標題和時間壓在上面看不見；第四格是空的黑塊；深色三格全黑沒有分界 | call-group-video | 錯誤 | 高 |
| 聊天 | 此刻面板 | 遮罩沒有蓋住輸入列，後面還是亮的也能按；日程多時面板底貼到輸入列，「重新看看／關上」要自己往下捲才看得到 | chat-now-panel、chat-now-panel-sleep、chat-now-panel-sleep-bottom | 錯誤 | 中 |
| 聊天 | 等待提示條「他在睡覺」 | 半透明底，捲動時後面的泡泡字透出來和提示字疊在一起，最上面一則也被蓋住 | chat-media-1～4、chat-thinking | 錯誤 | 中 |
| 聊天 | 線下切回線上 | 回來停在最早的訊息，不是最新一則 | chat-typed | 錯誤 | 中 |
| 聊天 | 群語音通話 | 沒有返回／縮小鈕（一對一有）；深色頭像沒有圓底 | call-group-voice | 錯誤 | 中 |
| 聊天 | 讀信彈窗（深色） | 遮罩變成淺灰白，整頁被洗白，後面的字反而更亮；淺色遮罩偏灰藍紫 | chat-info-letter | 錯誤 | 中 |
| 聊天 | 查詢聊天記錄（淺色） | 自己的泡泡是螢光綠 #95ec69 配白字，看不清；轉帳是舊的金色卡，跟聊天室的樣子不同 | chat-info-search | 錯誤 | 中 |
| 聊天 | 聊天資訊「傳入最近圖片數」 | 說明擠成 70px 寬五行，右邊加減鈕佔掉大半 | chat-info-2、group-info-2 | 錯誤 | 中 |
| 聊天 | 所有關閉的開關（淺色） | 白底上的淺灰開關幾乎看不見 | chat-me-light、chat-info-1-light | 錯誤 | 中 |
| 聊天 | 預設頭像（淺色） | 白色圓底沒有邊，放在白底上只剩一隻小貓；群頭像剩灰十字線，深色下兩格是深藍空塊 | chat-list、chat-contacts、chat-plus-menu | 美感 | 中 |
| 聊天 | 深色配色不一致 | 頁面純黑，但紅包、位置、名片、音樂、線下段落、多選列、＋選單、新手清單都是深藍（#111827～#23355a），彈窗又是中性灰 | chat-room-mid-dark、chat-media-2-dark、chat-offline-content-dark、chat-multiselect-dark、chat-plus-menu-dark、chat-list-dark-empty | 美感 | 中 |
| 聊天 | 主按鈕顏色 | 同一個 App 有亮藍、灰藍、綠、橘、灰五種主按鈕（分頁亮藍、儲存灰藍、傳送綠、收款橘、塞入紅包灰） | chat-group-name、chat-edit-msg、chat-plus-redpacket、chat-detail-transfer | 美感 | 中 |
| 聊天 | 淺色與深色分頁列 | 淺色是貼底平的、深色是浮起的膠囊，兩套設計 | chat-list | 美感 | 低 |
| 聊天 | 新增好友搜尋 | 只認完整姓名：打「林」說找不到林澄；已經是好友的也說「找不到這個人」。頁面大片空白，沒有列出可加的角色 | chat-newfriend-result、chat-newfriend-typed-light-empty；`chat-message-list.tsx` 新增朋友頁 | 錯誤 | 中 |
| 聊天 | 新增好友名片 | 把手機號顯示成「微訊號」（應為 ID 或帳號），「個性簽名」直接顯示角色設定原文 | chat-newfriend-card | 錯誤 | 中 |
| 聊天 | 聯絡人（淺色） | 頂欄「通訊錄」下面又有一個大標題「通訊錄」；分頁列叫「聯絡人」，三個入口又叫「新的朋友／新增好友／新增朋友」 | chat-contacts-light、chat-newfriend | 錯誤 | 中 |
| 聊天 | 主頁頭像 | 相機小圖被頭像圓形裁掉一半，只露一角 | chat-me | 錯誤 | 中 |
| 聊天 | 用語 | 「微信紅包／微信轉帳」「回車傳送」「全屏」「煙花／禮花」「麼麼噠」「線下回復」「撤回了一條訊息」「小紅書帖子」「應用／示例」；金額寫「金額:30.07元」但卡片是 $ | chat-room-mid、chat-me、chat-emoji-effects、chat-info-effects、chat-offline-generating、group-redpacket-open | 錯誤 | 中 |
| 聊天 | 狀態文字 | 列表寫「線上」、聊天室寫「在線」；生成中淺色「對方正在輸入」、深色「輸入中」 | chat-list、chat-room、chat-generating | 錯誤 | 低 |
| 聊天 | 番外指令模式條 | 褐紅到暗紫的漸層，跟整個聊天不搭 | chat-theater-mode | 美感 | 中 |
| 聊天 | 一起看 | 頂欄貼著螢幕最上面（其他頁有留 48px），動態島機型靠 safe-area 才不會擋到，實機不確定；沒貼連結前整頁只有一個輸入框；深色影片區未載入時是整塊白 | chat-plus-watch、chat-plus-watch-started-dark；`styles/chat.css:8301` | 錯誤 | 中 |
| 聊天 | ＋面板圖示 | 「語音通話」和「語音條」都是同一支麥克風 | chat-plus-panel | 美感 | 低 |
| 聊天 | 貼圖面板（沒貼圖） | 只有一行字，沒有直接去上傳的按鈕 | chat-sticker-panel | 美感 | 低 |
| 聊天 | 線下模式（沒內容） | 只有一個小圖示和「線下模式」四個字；淺色「內心」按鈕貼到輸入框又貼到螢幕底 | group-offline、chat-offline-content-light | 美感 | 中 |
| 聊天 | 心聲卡（深色） | 卡片上緣壓住上面那則泡泡的下緣 | chat-heart-panel-dark | 錯誤 | 低 |
| 聊天 | 引用列（淺色） | 引用列底線緊貼輸入框，沒有間距 | chat-quoting-light | 美感 | 低 |
| 聊天 | 提示條 | 半透明白色提示條壓在標題上，底下的名字還看得見；深色也是白色 | chat-tone-sample-toast | 錯誤 | 中 |
| 聊天 | 通話畫面 | 名字在同一畫面出現兩次；靜音和按住說話是同一個麥克風圖示；左上角底色偏紫褐（約 #1d1a2e） | call-voice-connected、call-video-connected | 美感 | 低 |
| 聊天 | 縮小的通話視窗 | 黑色卡片只有名字，沒有頭像、時間 | call-minimized | 美感 | 低 |
| 聊天 | 雙語提示詞 | 輸入框用等寬字型，中文變點陣細字；預設文字有錯字「當本輪迴復」 | chat-info-bilingual | 錯誤 | 低 |
| 聊天 | 匯入其他平台 | 三顆按鈕並排，「選擇 .txt」被擠成兩行；說明緊貼輸入框 | chat-info-import-text | 美感 | 低 |
| 聊天 | 聊天資訊 | 一頁四十多項、五千多像素長，文案像工程說明（「丟棄無效表情包」「模型漏寫 <summary>」「清理原生tool呼叫歷史——防報錯」）；「TA」「他」「對方」混用 | chat-info-1～7 | 美感 | 中 |
| 聊天 | 群聊轉帳選人 | 用人形圖示，不是聊天裡的頭像 | group-plus-transfer | 美感 | 低 |
| 聊天 | 選兩位群成員後 | 「取消」消失，只剩「下一步」 | chat-group-create-filled | 美感 | 低 |
| 聊天 | 新手清單 | 已完成項目淡灰加刪除線，淺色幾乎看不見 | chat-list-light-empty | 美感 | 低 |
| 聊天 | 聊天資訊「讓他翻你的手機」 | 開關做成「開／關」方鈕，其他都是滑動開關；清單用瀏覽器原生小方格 | chat-info-wallet、chat-info-peek | 美感 | 低 |
| 聊天 | 專屬音效 | 網址輸入框的提示字被切掉「輸入音訊 URL（mp3 / wa」 | chat-info-sound | 錯誤 | 低 |
| 聊天 | 主頁頂欄 | 只有返回鍵、沒有標題；捲動後上方一片空白 | chat-me-2 | 美感 | 低 |
| 聊天 | 主頁頁首（淺色） | 頁面底有一塊灰綠漸層，在 y=100 跟白色頂欄切成硬邊 | chat-me-light、chat-me-2-light | 美感 | 中 |
| 聊天 | 餘額管理（深色） | 餘額卡仍是淺藍白卡，黑底上非常刺眼；銀行卡只佔左邊沒有置中，右邊空一塊；餘額數字用老式襯線字，跟下面不同字型 | chat-me-wallet-dark、chat-me-wallet-light | 美感 | 中 |
| 聊天 | 錢包用語 | 「提現」「流水」「尾號」「N 條流水」不是台灣用語（提領、明細、末四碼） | chat-me-wallet、chat-wallet-withdraw、chat-wallet-addcard | 錯誤 | 低 |
| 聊天 | 主頁「離線推送與定時訊息」 | 直接跳去「設定 → 通知」，按返回會回到桌面，不是聊天主頁；那頁是紫藍到橘的漸層底，跟聊天是另一套 | chat-me-push-light | 錯誤 | 中 |
| 聊天 | 追發設定、朋友圈互動設定 | 圖示用紫、桃紅、青、綠、紅、橘；文案像公式（「焦慮值=50 → 180秒…中間線性插值」）；自由拉桿深色下幾乎沒有已選長度 | chat-me-followup、chat-me-moments-config、chat-me-moments-config-2 | 美感 | 中 |
| 聊天 | 表情包管理（沒資料） | 左上角一個虛線框，淺色和深色都幾乎看不見，整頁空的 | chat-me-stickers | 美感 | 中 |
| 聊天 | 擴充套件外掛 | 外掛圖示方塊是紫色；開發文件是桃紅 | chat-me-plugins | 美感 | 低 |
| 聊天 | 同一功能多個名字 | 入口「表情包倉儲／外觀CSS／底層呼叫大模型日誌／追發規則與延遲控制」，點進去標題是「表情包管理／自定義 CSS／後台記錄／追發設定」 | chat-me-2、chat-me-log、chat-me-stickers | 美感 | 低 |
| 聊天 | 全域狀態列、邀請卡片 CSS | 關閉時整頁只剩一個開關和四顆灰按鈕，主按鈕「應用」是灰的像停用 | chat-global-status、chat-global-invitecss、chat-me-css | 美感 | 低 |
| 聊天 | 全域「全部角色恢復預設」 | 用瀏覽器原生 alert／confirm 視窗，不是 App 的彈窗（截圖拍不到原生視窗） | chat-global-reset；`global-chat-info-settings.tsx:188-189` | 美感 | 中 |
| 聊天 | 全域聊天資訊 | 留著一列「已移到 設定 → 通知」 | chat-me-global | 美感 | 低 |
| 聊天 | AI 助手聊天室 | 標題旁有「dev・B」開發標記，一般使用者看得到 | mascot-room；`components/chat/chat-viewport-build-label.tsx` | 錯誤 | 中 |
| 聊天 | AI 助手生成中（淺色） | 「正在思考」壓在頂欄底線上，下半截跟第一則泡泡重疊 | mascot-generating-light | 錯誤 | 中 |
| 聊天 | AI 助手回覆 | 項目清單的圓點不見，看起來是三行普通字；第一則訊息貼到頂欄 | mascot-replied | 錯誤 | 中 |
| 聊天 | AI 助手（淺色） | 我的訊息旁有人形頭像，跟其他聊天室不同 | mascot-replied-light | 美感 | 低 |
| 聊天 | 線下長按選單、編輯線下回復 | 「刪除以下」同樣直接刪；編輯彈窗半透明且沒有遮罩，後面正文整段透出來；深色選單底也半透明，字疊在一起 | chat-offline-menu、chat-offline-edit | 錯誤 | 高 |
| 聊天 | 訊息列表 | 長按、滑動都沒有選單，置頂只能進「聊天資訊」裡開；深色置頂列沒有底色區分（淺色有） | chat-list-pinned | 美感 | 低 |
| 聊天 | 聯絡人清單（淺色） | 只有 AI 助手有綠點，角色沒有；深色都沒有 | chat-contacts-request | 美感 | 低 |
| 聊天 | 全屏煙花（淺色） | 遮罩是灰紫色，畫面變成濁濁的一片，煙火本身有播、夠亮 | chat-effect-fireworks-light | 美感 | 低 |
| 聊天 | 骰子特效（淺色） | 大骰子直接蓋在對話上、沒有遮罩，字和骰子疊在一起；動畫有播 | chat-effect-dice-light | 美感 | 低 |
| 日曆 | 月曆（深色） | 整頁深藍紫：底 #131933→#181736、卡片 #262640、「2026／今天」淡紫、按鈕藍紫；跟聊天純黑不是同一套 | calendar-month-dark、calendar-month-next-dark | 美感 | 高 |
| 日曆 | 時間軸（深色） | 選中日期是淡紫圓 #cdb4ff 左右，＋與「確認／應用」按鈕是藍紫漸層，假日條也是暗紫 | calendar-timeline-dark、calendar-generate-confirm-dark、calendar-theme-dark | 美感 | 高 |
| 日曆 | 月曆和時間軸 | 兩頁像兩個 App：月曆是薄荷綠底加綠色、時間軸是純白底加棕色圓；深色是深藍紫對中性黑 | calendar-month、calendar-timeline | 美感 | 高 |
| 日曆 | 時間軸日期列 | 圓形裡的「行憲紀念日」超出圓邊，頭尾兩個字被切掉 | calendar-timeline | 錯誤 | 高 |
| 日曆 | 時間軸 | 左下「今天」蓋住現在時間的紅色標籤和 14:00 | calendar-timeline、calendar-fab-menu | 錯誤 | 中 |
| 日曆 | 月曆底部 | 「今天」和＋浮在行程、經期列上，蓋住「經期走了」、時間、狀態字 | calendar-month、calendar-month-next、calendar-char-month | 錯誤 | 中 |
| 日曆 | 左上「‹ 2026年」 | 看起來是進年檢視，按下去直接回桌面；日曆沒有年檢視 | calendar-month；`components/calendar/month-page.tsx:250-252` | 錯誤 | 中 |
| 日曆 | 有自己日程的當天 | 25 號被換成星星圖示，數字縮到左上角外面被框線切到，看不出是哪天 | calendar-added | 錯誤 | 高 |
| 日曆 | 換月翻頁 | 有播（0.52 秒、每秒 60 張），看得清楚；翻到最後 0.1 秒舊頁變成一條寬線，超出日曆左右邊界，字糊成虛線，會閃一下 | calendar-flip-frames；`styles/calendar.css:435-439` | 動效 | 中 |
| 日曆 | 主題面板 | 有「霧紫」主題；奶油、薄荷、霧紫、櫻粉換上去只有卡片底色差一點點，按鈕和背景都還是綠的，看不出換過 | calendar-theme、calendar-theme-cream、calendar-theme-violet、calendar-theme-pink | 美感 | 中 |
| 日曆 | 主題「深色」（淺色手機） | 藍紫底、紫灰卡片，圓環偏褐 | calendar-theme-dark-light | 美感 | 高 |
| 日曆 | 主題「奶油」（深色手機） | 選了奶油整頁變淺色，跟手機深色不一致 | calendar-theme-cream-dark | 美感 | 低 |
| 日曆 | 週期設定（深色） | 「還沒有完成的經期記錄…」暗紫字在深灰底上幾乎看不見；關閉的開關也看不見；淺色也偏淡 | calendar-cycle | 錯誤 | 高 |
| 日曆 | 新增日程選顏色（深色） | 第二、三格一樣是深藍灰（綠和橘不見），紫色有兩格；選了看不出差別 | calendar-add-dark、calendar-edit-dark | 錯誤 | 中 |
| 日曆 | 編輯日程 | 「刪除該事項」被視窗底切掉一半，要捲才看得到；儲存只有右上小勾 | calendar-edit | 錯誤 | 低 |
| 日曆 | 沒選圖示的日程 | 圖示位置剩一個很小的藍點 | calendar-added | 美感 | 低 |
| 日曆 | 確認生成、自動生成彈窗 | 圖示用紅色，像刪除警告 | calendar-generate-confirm、calendar-auto-confirm | 美感 | 低 |
| 日曆 | 沒日程（時間軸） | 整頁空格線，沒有任何文字或按鈕說可以做什麼 | calendar-char-timeline、calendar-timeline-me-empty | 美感 | 中 |
| 日曆 | 當天沒日程（月曆） | 「這天還沒排／新增日程」在同一頁出現兩次 | calendar-month | 美感 | 低 |
| 日曆 | 用語 | 「經期來了／走了」記錄後變成「撤銷來了」；月份標題 December 是英文、其他是中文；「條行程」 | calendar-cycle-active、calendar-month | 錯誤 | 低 |
| 日曆 | 農曆 | 「冬月」和「初一」同一格只寫月名；時間軸寫「冬月十七」，月曆卻寫「行憲紀念日」蓋掉農曆 | calendar-month、calendar-timeline | 美感 | 低 |

說明：
- 深色圖是裝了「自動主題美化包 v1.2.8」後拍的，淺色沒裝。深色問題有些可能來自美化包，不是主程式，沒有逐條拆開確認。
- App 自動產生的帳號是隨機手機號，`chat-newfriend-card`、`chat-detail-card`、`chat-detail-transfer` 裡已用灰塊遮掉（畫面上的灰塊、深色轉帳圖提示條上被蓋掉的字是我遮的，不是問題），`chat-media-2` 改成 float_demo。
- `chat-friend-*`、`chat-newfriend-card／greeting／done` 結尾是 `-empty`：在沒資料的帳號裡操作出來的，不是空畫面。

## 看過、沒有問題的畫面

- 朋友圈：通知彈窗、貼文選單、發文選人與可見範圍、簽名編輯、送出留言後的列表。
- 工坊：附件選單、呼叫記錄（沒資料）、重新命名、預覽清單、連線倉庫（只有品牌紫的問題）。
- 聊天：群組命名、好友申請清單與內容、接受後的聊天、思考過程面板、多選與刪除確認、傳送照片、文字圖片、位置、語音條、線下內容與生成中、設定頭像、設定備註、全屏特效設定、作息與現實設定、清空與刪除的確認、群名、成員管理、拉人、錢包提領／新增卡／刪除卡、AI 助手資訊、通話撥號與結束畫面、通話記錄展開。
- 日曆：每頁天數、＋選單、一起排多個角色、刪除確認、角色日程清單。

## 沒拍到的畫面與原因

- 朋友圈多圖貼文：程式的貼文只支援一張圖（`lib/moments-types.ts` 只有 `photoUrl`），沒有多圖版面。
- 朋友圈其他人的個人頁、日曆年檢視：程式裡沒有這兩個畫面。
- ＋面板的「名片」：面板沒有這一項；角色發來的名片有拍（chat-media-2、chat-detail-card）。
- 主頁「用量」頁：主頁沒有這個入口，只有「底層呼叫大模型日誌」（chat-me-log）。
- 匯入聊天記錄、更換聊天／通話背景：按下去是開系統選檔，沒有 App 畫面。
- 原生確認視窗（全部角色恢復預設、部分提示）：瀏覽器原生視窗截圖拍不到。
- 見面邀請卡：灌了資料但畫面沒出現，可能是假資料欄位不齊，不當成錯誤。
- 工坊提案的「已提交／撤銷」、一起看有字幕的樣子、貼圖面板有貼圖、狀態列自訂 HTML、來電畫面、錄音中：需要真連線、真素材或麥克風，沒拍。
- 自動發帖選角色、立即發帖選角色、朋友圈雙語提示詞、狀態列方案、通話音量面板、後台記錄內容、AI 助手的改名與人格提示詞：沒有點進去。
- 真機鍵盤打開後的位置、動態島安全區：瀏覽器模擬不出來。
