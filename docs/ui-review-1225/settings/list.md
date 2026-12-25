# 設定、現實世界、iOS 現實橋、角色

| App | 畫面 | 問題 | 檔案 | 類型 | 嚴重度 |
|---|---|---|---|---|---|
| 現實橋 | 新建／編輯聯動、快捷動作、資料項、螢幕速聊的每一步（深色） | 步驟圓圈的數字、打勾，和最大顆的「下一步」「儲存」箭頭都是白色壓在淺灰白底上，對比只有 1.3，幾乎看不見 | bridge-wiz1-dark、bridge-wiz3-dark、bridge-swiz6-dark、bridge-rule-edit-last-dark；`styles/reality-bridge.css` 963、964、1086 行寫死 `#ffffff`，底色 `--rb-ink` 深色會變淺（378、444、482、1048 行同樣寫死） | 錯誤 | 高 |
| 現實橋 | 首頁、歷史、所有精靈視窗（深色） | 卡片、分頁選中塊、視窗的底和頁面幾乎同色又沒有邊，看不出範圍；視窗疊在數字卡上，後面的字被切一半露出來 | bridge-rules-dark、bridge-swiz3-dark、bridge-dwiz2-dark、bridge-history-dark | 錯誤 | 高 |
| 現實橋 | 全部頁面 | 紫色最集中：底部選中鈕漸層 `#8a5cf6`→`#a24df0`、開關 `#7a5af8`、圖示底 `#efeafe`、標籤、複製鈕、編號、連結；提示字 `#5f3cc4`。深色時 `#efeafe` 變成一塊塊刺眼白塊 | bridge-rules-light／dark、bridge-wiz2-light／dark、bridge-screenwiz3-light；`styles/reality-bridge.css` 9–12、205 行 | 美感 | 高 |
| 設定 | 關於 › 畫面量測紀錄 | 這個視窗程式裡本來就沒設模糊，iPhone 也會這樣：視窗半透明（底色只剩 69%）又沒模糊，後面「相關資訊」「查看畫面量測紀錄」穿過來跟內容疊字；中文變細明體 | about-viewport；`components/viewport-diagnostic.tsx` 244 行（`--c-card` 半透明、`ui-monospace`） | 錯誤 | 高 |
| 設定 | 語音新增／編輯，語速和音調滑桿 | 深色時滑桿左半和圓點是黑色壓在深灰底，看不到目前位置；右半卻是全白最搶眼。淺色也是瀏覽器原生黑滑桿，跟預設頁的滑桿不同 | voice-new-dark、voice-provider1-dark；`components/settings/voice-settings.tsx` 757、778 行 `accent-black` | 錯誤 | 高 |
| 現實世界 | 點進角色 | 不是從頂端開始，直接停在中間（捲了 491px），看不到最重要的「世界觀」；按返回也停在原來的捲動位置 | realworld-char-landing-light、realworld-char-1；`components/real-world/real-world-app.tsx` openId 切換時沒把捲動歸零 | 錯誤 | 高 |
| 現實世界 | 他的作息與每一天 | 圖示是紫 `#5b4ddb`、圓底 `#d9d7f3`；深色時紫圖示壓在深紫底上幾乎看不到 | realworld-char-mid-light、realworld-char-viewlast-mid-dark；`lib/ui-accent-colors.ts` 10 行 memory | 美感 | 高 |
| 現實世界 | 整頁底色（淺色） | 頁底是一整片淡紫 `#e6e7f5` 左右 | realworld-top-light | 美感 | 高 |
| 角色 | 全部頁面 | 整個 App 都是紫：主色 `#524883`（選中卷宗、NPC、SAVE、標題、章），深色變亮紫 `#b6a8d9` 大面積；底色淡紫 | characters-few、characters-new-top、characters-npc、characters-many；`styles/character.css` 47–48 行用 `--c-icon-violet`（`styles/tokens.css` 63 行 `#8066c0`） | 美感 | 高 |
| 角色 | 打開角色檔案的翻卡動畫 | 沒頭像的角色會放大成一整片紫灰 `#9b8aaa` 大色塊，佔滿螢幕，也沒有名字，像壞掉 | characters-open-frame2～4-light；`components/phone-character-app.tsx` 510 行左右 `bg-[#9b8aaa]` | 動效 | 高 |
| 角色 | 刪除確認列（檔案頁） | 按 DELETE 後不會往下捲，確認列只露一半；底下是英文「DELETE CHARACTER + PRIVATE CHAT?」配 YES／NO，這麼重要的一步卻不是中文，也沒有統一的確認視窗（看板上刪除則有中文「銷燬確認」） | characters-profile-delete-light／dark；`components/phone-character-app.tsx` 2843 行起 | 錯誤 | 高 |
| 角色 | 時區選擇 | 頂到螢幕最上面，標題和 CLOSE 會被瀏海／狀態列蓋住；全英文；CLOSE 虛線框的字貼邊；預設反白在 Asia/Seoul 但沒選它 | characters-timezone-light／dark；同檔 3057 行 | 錯誤 | 高 |
| 設定 | API 套用規則 › 各 App | 圖示彩色大雜燴，紫的有音樂 `#8b5cf6`、查手機 `#6366f1`、漫卷 `#7c3aed`、獨家特調 `#8066c0`、脆和夢境劇場 `#a38bcf`，底也是淡紫 | binding-apps-light／dark、binding-character-bottom；`lib/ui-accent-colors.ts` 17–40 行 | 美感 | 高 |
| 設定 | 離線推送與定時訊息 | 安靜時段、沉默超過的圖示和圓底是紫 `#5b4ddb`、`#7c3aed`；觸發方式是桃紅，三種顏色湊一排 | push-top-light、push-mid-light | 美感 | 高 |
| 設定 | 資料管理 › 佔用圓餅圖 | 桃紅 `#ec4899` 一大圈，圖例有兩個紫 `#7c3aed`、`#5b4ddb`；圖例說明字全部切掉（「聊天記錄 / messag…」還露出內部名稱）；數值 0% 的也佔一格 | data-mid-light／dark、data-scan-light | 美感 | 高 |
| 設定 | 聊天工具箱 › 網頁搜尋說明 | 說明裡寫死一個看起來像真人的小紅書帳號當例子，每個使用者都看得到；這張圖我已刪掉沒交 | 圖不放；`lib/tool-storage.ts` 615、621 行 | 錯誤 | 高 |
| 設定 | 內頁底色（淺色） | 左上藍紫、右下橘粉的漸層，整體偏淡紫；跟現實世界（平的淡紫）、角色（平的淡紫＋點）三種底不一樣 | api-top-light、preset-new-light、realworld-top-light；`styles/settings.css` 26–33 行 `--ui-iris`、`--ui-apricot` | 美感 | 高 |
| 角色 | 歷史版本 › 刪除 | 「刪除 V1？」確認視窗被歷史版本的半透明遮罩蓋住、整個變暗，按「刪除版本」實際點到的是遮罩，視窗關掉，版本刪不掉 | characters-version-delete-light／dark；`components/phone-character-app.tsx` 2952 行 `z-[10020]` 高過 3037 行的確認視窗（點擊位置已實測） | 錯誤 | 高 |
| 現實橋 | 開關（深色） | 開關圓點是黑色，關著的那顆整個消失 | bridge-rules-dark、bridge-shortcuts-dark | 錯誤 | 中 |
| 現實橋 | 全部頁面 | 自己一套：黑色大圓鈕、灰白底、大標題、底部膠囊，跟設定和現實世界的藍色按鈕、白頂列不是同一家 | bridge-rules-empty-light、realworld-top-light | 美感 | 中 |
| 現實橋 | 首頁雲端儲存 | 「未配置」「尚未配置雲端儲存」橘字在白／淺橘底，對比 2.0–2.2；深色時提示條變藍底配橘字，配色不合 | bridge-rules-empty-light、bridge-wiz1-light／dark；`--rb-warn #e8a33d` | 錯誤 | 中 |
| 現實橋 | 快捷動作第 4 步新增參數 | 三格擠一列：「參數名（英」被切，型別下拉只剩「文本」還切到字 | bridge-swiz4-param-light | 錯誤 | 中 |
| 現實橋 | 沒資料畫面 | 四個分頁和歷史都是兩行字加一顆黑鈕，下面大片空白 | bridge-rules-empty、bridge-history-commands | 美感 | 中 |
| 現實橋 | 快捷動作第 6 步、資料項第 4 步 | 簡體用字「儲存后」應是「儲存後」 | bridge-swiz6-light、bridge-dwiz4-light；`components/reality-bridge-app.tsx` 1830、1957 行 | 錯誤 | 中 |
| 設定 | 提示詞檢視器打開後 | Chromium／Android 才有，iPhone 未確認：面板沒有模糊，後面設定頁的字和按鈕透上來，跟分頁、訊息疊在一起沒辦法讀，淺色深色都是。打包後只剩 `-webkit-backdrop-filter` | prompt-viewer-open、prompt-viewer-preview、prompt-viewer-expanded；`styles/components.css` 2557–2571 | 錯誤 | 中 |
| 設定 | 快捷操作、提示詞檢視器懸浮球在聊天室 | 開關打開了，但聊天室裡看不到懸浮球，被聊天室蓋住（球 z-index 99999 卻在聊天室後面）。提示詞檢視器主要是在聊天看的，等於用不到。若是故意不顯示，畫面沒說明 | quick-ball-chat、prompt-viewer-chat；`components/quick-action-float.tsx` 515 行、`.chat-room-wrapper` 是 fixed z50 | 錯誤 | 中（不確定是否故意） |
| 現實世界 | 他的作息展開 | 時間格太窄，「01:00 AM」被切成「01:00 A」，結束時間切成「08:00 A」 | realworld-routine-open-light；`components/chat/char-routine-section.tsx` | 錯誤 | 中 |
| 現實世界 | 定位（深色） | 「重新定位」「刪除」淺色是透明次要鈕，深色全變實心亮藍，跟主按鈕搶，刪除也不像刪除 | realworld-location-zones-dark；`styles/real-world.css` 13 行被深色包蓋掉 | 美感 | 中 |
| 現實世界 | 你們的關係、所有角色／只有選的 | 只有一行字的方塊，字貼在左上，下半空著，10 格疊很高 | realworld-char-1-light | 美感 | 中 |
| 現實世界 | 進入點 iOS 現實橋 | 寫「捷徑」，現實橋裡整套寫「快捷指令」，同一個東西兩個名字（iPhone 台灣叫捷徑） | realworld-mid-light、bridge-wiz2-light | 美感 | 中 |
| 角色 | 角色看板（只有兩位） | 預設視角就把第二張照片和便條切在右邊外面，「...」也切掉 | characters-few-light | 錯誤 | 中 |
| 角色 | 角色看板（16 位） | 進來只看到前六位，照片互相蓋，便條紙全擠在照片後面，名字「林澄」被下一張蓋住；要按「恢復視角」才看到全部，但縮到名字看不清 | characters-many、characters-many-fit | 美感 | 中 |
| 角色 | 角色看板（深色） | 沒頭像的字「周」「林」變淡灰，跟灰底分不開（淺色是白字） | characters-few-dark | 錯誤 | 中 |
| 角色 | 建立新角色後 | 畫面移到新照片，但照片在左上角、左邊切掉，其他人全部不見，看板整片空 | characters-placing-light | 錯誤 | 中 |
| 角色 | 提示訊息 | 「已恢復視角」「已建立」等白色提示蓋在標題和右上按鈕上，底色 90%，標題會隱約透出來（程式裡沒設模糊，不是打包問題）。全站提示都這樣 | characters-many-fit、characters-new-save-empty、agent-error-light、data-import-bad-light、data-import-ready（連匯入視窗的標題都蓋住） | 錯誤 | 中 |
| 角色 | 新增／編輯角色卡 | 換照片：圖示、「Change Photo」和名字首字三個疊在一起 | characters-edit-top-light／dark、characters-new-top-light；同檔 2477 行 | 錯誤 | 中 |
| 角色 | 新增／編輯／檢視 | 欄位和按鈕幾乎全英文（PERSONA / TRAITS、SAVE、CANCEL、Add tag、Describe background…），填寫提示也是英文；另一半是中文，混著看 | characters-new-top、characters-profile-top | 美感 | 中 |
| 角色 | 儲存角色卡、歷史版本 | 用另一套樣式：淡紫底、灰藍大圓鈕，小字對比 2.1–2.7，跟全站白底藍鈕視窗不同 | characters-save-version-light、characters-versions-light；同檔 2911、2955 行 | 美感 | 中 |
| 設定 | 資料管理 › 危險操作 | 紅字壓在粉紫底 `#e6d4e1`，對比 2.8 | data-bottom-light | 美感 | 中 |
| 設定 | API 設定、影像生成 | 「測試連線」「測試生圖」是螢光綠 `#34c759` 白字，對比 2.2，還帶綠光，是畫面最搶眼的，比儲存還大聲 | api-new-light／dark、image-mid-light、image-nai-mid-light | 美感 | 中 |
| 設定 | 匯入預設／正則失敗 | 只有「知道了」一顆，卻做成整條大紅鈕，像要刪東西；世界書和角色匯入失敗是藍鈕，不一致 | preset-import-fail-light、regex-import-fail-light、worldbook-import-fail-light；`preset-manager.tsx` 2064、`regex-manager.tsx` 1117 | 美感 | 中 |
| 設定 | 正則規則 | 大標題「Regex」「Regex Info」「Regex Rules (0)」、世界書「Worldbook Entries (3)」是英文，跟入口名稱和其他頁不同；欄位「替換為 (Replace String)」中英並列；「巨集替換 (Find Regex)」英文寫錯 | regex-new-light、regex-rule-open-light、worldbook-detail-light | 美感 | 中 |
| 設定 | 新建預設條目 | 「適用範圍」兩個下拉太窄，「通用」被切成「通月」 | preset-entry-open-bottom-light | 錯誤 | 中 |
| 設定 | 聊天工具箱 | 建立沒填網址的工具，不提醒、直接建出一個「未配置」；清單直接露出 `{{user}}`；「新增新MCP工具」多一個新 | toolbox-new-rest-error-light、toolbox-top-light；`toolbox-settings.tsx` | 錯誤 | 中 |
| 設定 | 雲服務部署 | 簡體用字「連線已有云服務」 | cloud-connect-light；`cloud-services-setup.tsx` 549、553 行 | 錯誤 | 中 |
| 設定 | 微信接入說明 | 簡體用字「影像識別」后；另工具箱「開啟后角色可以」 | weixin-notes-light；`weixin-settings.tsx` 440 行、`toolbox-settings.tsx` 287 行 | 錯誤 | 中 |
| 設定 | 懸浮球外觀 | 選了自選顏色後，「自選顏色」沒有變成選中樣子，三顆都像沒選 | float-ball-color-light／dark；`float-ball-appearance.tsx` 58 行附近 | 錯誤 | 中 |
| 設定 | 深色頂列 | 頂列是純黑、下面是藍黑，交界一條硬邊；開到捲動頁更明顯（淺色也是白頂列硬切到淡紫藍底） | settings-home-dark、realworld-top-dark、characters-new-top-dark | 美感 | 中 |
| 設定 | 管理中心（深色） | 選中的「舉報佇列」「待處理」是白字壓白底，看不見。只有管理員會進來 | moderation-dark；`components/settings/moderation-center.tsx` 287 行 `#fff` | 錯誤 | 中 |
| 設定 | 預設 › 按 App 篩選（深色） | 膠囊和選項整片純白，跳出深色；選中「高亮顯示」是深字和灰字壓在亮藍底，很難讀 | preset-app-filter-dark | 錯誤 | 中 |
| 設定 | 預設多選（深色） | 工具列五顆灰白鈕擠兩行，不能按時幾乎看不到字；勾選圈是深色壓深色，沒選時看不見，選了是一顆白圓沒有打勾 | preset-multiselect-dark、preset-batch-delete-dark | 錯誤 | 中 |
| 設定 | 深色下的開關 | 有兩種：設定首頁是白圓點，預設條目、世界書條目、正則條目是黑圓點；停用的那顆黑底黑點看不見 | preset-entries-dark、worldbook-detail-dark、regex-rule-open-up-dark | 美感 | 中 |
| 設定 | 工具選單（深色） | 「匯入工具／匯出工具」小選單是純白的 | toolbox-menu-dark；`toolbox-settings.tsx` 742 行附近寫死 `bg-white` | 錯誤 | 中 |
| 角色 | 沒有角色時 | 看板留著一堆假文件，沒有提示要做什麼（空白說明只有便條也沒有時才出現）；NPC 視窗的下拉是空白的 | characters-none-light／dark、characters-npc-none | 美感 | 中 |
| 現實橋 | 精靈還沒到的步驟 | 2、3、4…數字太淡，對比 1.7 | bridge-wiz1-light | 美感 | 低 |
| 現實橋 | 第 2 步網址、金鑰 | 等寬字配中文變成細瘦的襯線字，跟旁邊不搭 | bridge-wiz2-light、bridge-dwiz3-light | 美感 | 低 |
| 設定 | 快捷操作面板透字 | Chromium／Android 才有，iPhone 未確認：後面的設定頁文字透上來，跟「未設定」「繼承全域」疊在一起 | quick-ball-open、quick-ball-character；`styles/components.css` 2256 | 錯誤 | 低 |
| 設定 | 快捷操作面板配色 | 選中色是薄荷綠 `#197f82`／`#7fe8cd`，跟全站藍色不同套；「清空」不能按時對比 1.7 | quick-ball-open | 美感 | 低 |
| 設定 | 從「API 套用規則 › 角色」跳到別的內頁 | 頂列標題殘留「周遠 的專屬設定」，語音頁、身份頁都還掛著。我是用站內跳頁事件到達，一般按返回不會發生 | 圖重拍時已蓋掉；`components/phone-settings-app.tsx` 350 行只換頁沒清 `subpageTitle` | 錯誤 | 低（不確定實際碰不碰得到） |
| 現實世界 | 本體模式 | 說「不需要所在地」，下面三個欄位還是照樣顯示、看起來跟可以填的一樣 | realworld-ai-top-light | 美感 | 低 |
| 現實世界 | 哪些角色看得到 | 瀏覽器原生小方框，很小，跟其他開關不同套 | realworld-location-zones-light | 美感 | 低 |
| 角色 | 編輯排版（底部） | PROPS 出現後「NPC」兩側被圓鈕切到邊，字跟邊框黏在一起 | characters-edit-light／dark | 錯誤 | 低 |
| 角色 | 新增／編輯角色卡 | 照片牆比例五個，「9:16」自己掉到第二行；右邊預覽框貼到卡片邊緣，右側幾乎沒留白 | characters-new-mid-light | 美感 | 低 |
| 角色 | 檔案頁頂部 | 「時區」的「SYSTEM ›」比左邊標籤低一截，沒對齊；CLASSIFIED 章和 ID 掉到左下，編輯時又在右邊 | characters-profile-top-light | 美感 | 低 |
| 角色 | 轉移世界 | 只有一個小按鈕孤零零在中間 | characters-move-light | 美感 | 低 |
| 設定 | API 套用規則 | 說明被切：「分別指定文字與生圖…」「用於小卷對話與工具…」，旁邊狀態字佔位；「跟著：NovelAI·預設…」「跟著：內建…」看不出設成什麼 | binding-bottom-light、binding-character-light | 錯誤 | 低 |
| 設定 | 世界書清單 | 「多選」是圓的、「新增分組」是方的灰塊，並排不同形；卡片裡「3 個條目」和「條目 3」寫兩次（預設、正則也是） | worldbook-list-light、preset-list-two-light、regex-list-light | 美感 | 低 |
| 設定 | 世界書清單、單本 | 長名字在清單只剩七個字；內頁標題變兩行，頂列高度跟著變 | worldbook-list-light、worldbook-detail-light | 美感 | 低 |
| 設定 | 影像生成 NovelAI 模型 | 模型名跟下拉箭頭疊在一起「…-pre▾」 | image-nai-top-light | 錯誤 | 低 |
| 設定 | 聊天工具箱 › MCP 說明欄 | 填寫提示太長被切：「例如：麥當勞點餐、查選單、領券和下」「…會作為 Beare」 | toolbox-new-mcp-light | 錯誤 | 低 |
| 設定 | 雲服務、微信、角色電腦的錯誤 | 錯誤訊息直接丟英文 Failed to fetch | cloud-token-fail-light、weixin-qr-light、agent-test-fail-light | 錯誤 | 低 |
| 設定 | LINE 接入 | 說明字太擠：標題和內文黏在一起、左邊沒對齊；狀態用「✗」字元細瘦字型 | line-top-light、line-whitelist-saved-light | 美感 | 低 |
| 設定 | 懸浮球 | 停在開關和按鈕上面，蓋住「沒在用時的存在感」那排右側、「放一張小圖」附近，桌面也蓋到圖示列右下 | quick-ball-home-light、quick-ball-desktop | 美感 | 低 |
| 設定 | 深色藍鈕的字 | 有的白字（匯出備份、建立），有的黑字（確認匯出、多選的完成），同一種鈕兩個樣 | data-export-ready-dark、preset-export-dark、preset-multiselect-dark | 美感 | 低 |
| 設定 | 沒有角色時按「為角色單獨設定」 | 跳出只有兩行字的小視窗，沒有關閉鈕，也沒有去建立角色的按鈕 | binding-no-characters | 美感 | 低 |
| 設定 | 匯入備份視窗 | 模組膠囊一行一個偏右，左邊空著、長短不齊；沒有像匯出頁一樣併排 | data-import-ready-light／dark | 美感 | 低 |
| 設定 | 克隆音色 | 選檔案是瀏覽器原生的英文「Choose File No file chosen」（手機語言是中文時會變中文，不確定） | voice-clone-light | 美感 | 低 |
| 設定 | 使用者身份 | 入口寫「使用者身份」，進去大標題寫「使用者身分」 | identity-empty-light | 錯誤 | 低 |
| 現實橋 | 第 5 步決定動作 | 勾選框也是紫的；「TA記成：跟顯示一…」被切 | bridge-wiz5-on-light／dark | 美感 | 低 |
| 全部 | 動效 | 設定的底部抽屜和選擇視窗有播，速度正常；角色翻卡有播（問題見上）。其他動效沒有逐一連拍 | — | 動效 | — |
| 設定 | API 套用規則 › 各 App（深色） | 「在場」圖示是暗紅色，壓在深底上幾乎看不見 | binding-apps-dark、binding-character-bottom-dark；`lib/ui-accent-colors.ts` interview_magazine `#8B1F1F` | 錯誤 | 低 |

角色檔案圖裡「帳號」的灰塊是截圖後遮的，不是介面問題。

## 看過、沒有問題的畫面

- 設定：API 刪除確認、用量紀錄、API／語音／身份沒資料、選擇 API／世界書／小幫手視窗、選擇角色、身份新增與編輯、預設重置與批次刪除確認、世界書分組（新增、刪除）、多選、批量刪除、復原刪除、資料管理的清理確認、匯出完成、掃描佔用、關於、工具箱匯出、MCP 新增後、離線推送版面（顏色除外）。
- 現實世界：定位開啟、隱藏地點、天氣查不到的訊息、節假日、作息填好後、特殊曆法、沒有角色。
- 現實橋（淺色）：精靈每一步的排版、清空確認、已連線狀態。
- 角色：牽線、關係清單、拖到垃圾桶、看板上的銷燬確認、放棄編輯、切換版本、NPC 生成失敗與確認頁、匯入失敗、新增卷宗。

這些畫面仍套用上面的共通問題（底色、頂列、提示位置）。

## 沒拍到的畫面與原因

- 設定的帳號卡、修改密碼、登出：測試站是免登入模式，不會出現。
- 雲端部署的組織選擇、部署進度、雲端恢復清單：要連真的 Supabase。
- 微信掃碼圖、LINE 真的連上之後、已有 Bot 的樣子：要真帳號。
- 天氣真的有資料、定位查到城市、地名：外部連線被擋。
- 現實橋已收到真資料時的選訊號、螢幕速聊令牌、測試通知結果：要連真的雲端。
- 現實橋「郵件自動」：畫面會出現站方寄件信箱，圖不放。這一步看過，版面正常。
- 工具箱「網頁搜尋」詳細視窗：說明裡有像真人的帳號，圖不放。
- 影像生成的角色臉部選區、測試成功的圖：要先有參考圖和真模型。
- 世界書 Word 匯入預覽、文字放大編輯視窗、正則網頁預覽：沒拍。
- 手寫鍵盤彈出、iPhone 真機毛玻璃：這裡只有 Chromium，沒測。
