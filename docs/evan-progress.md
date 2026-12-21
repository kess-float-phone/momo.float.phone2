# Evan 進度

每完成一個功能切片記一段：做了什麼、PR 號、怎麼實測。

## App 內建還是匯入：現況與打算（尚未動手）

現況（main 17f88a5）：
- 桌面上 27 個能用的 App 全是內建（React 元件，`lib/desktop-config.ts` 列圖示、`components/desktop-shell.tsx` 依 id 開啟），不能隱藏或移除，只能搬位置或放資料夾。
- 匯入 App（應用市場／工坊／資源集市安裝的套件，跑在沙盒 iframe，`components/app-market/custom-app-runner.tsx`）整套機制都在，但沒有任何預裝套件；`custom-apps/online-plaza` 只是範例原始檔，程式沒引用。可以解除安裝。
- 另有 4 個圖示 id 只有名字沒有 App（`moments`、`group_chat`、`vnplay`、`vnchapters`），點了只會開空白佔位頁；預設版面沒放它們。
- LINE 不是 App：在「設定 → LINE」，橋接常駐在桌面殼裡。脆／IG 也不是 App：是聊天工具「社群海巡」「社群留言按讚」加一個背景排程（`lib/social-auto-patrol-storage.ts`、`lib/follow-up-service.ts`），排程寫死只跑在特定角色上、沒有開關，入口只在「設定 → 聊天工具箱」。

打算（建議，等 Amber 確認方向）：
- 我們自己做的功能一律做成內建 App，匯入只留給第三方或使用者自己做的 App。理由：內建 App 能直接接聊天、記憶、角色與 iOS 深淺色，不必經過沙盒的權限與訊息轉接；現在本來就幾乎全是內建，改動最小。
- 依此：LINE 從設定搬成桌面 App（設定頁保留連線設定）；脆做成內建 App（唯讀、官方 Threads API、角色在 App 內回貼文，不真發文、不按讚、不爬頁面），同時拔掉「社群海巡」與寫死角色的背景排程。
- 清掉 4 個沒有 App 的佔位圖示 id，避免點到空白頁。
- 另一個方向是把我們的 App 都改成可解除安裝的匯入套件，好處是能隱藏或單獨更新，但每個 App 都要改走沙盒介面，工程大、也容易失去和聊天、記憶的直接連動，不建議。

## 記憶第一批：檢索真的運作、拆條總結、核心記憶取代舊版、常駐認知層、記憶庫畫面（#16）

- 檢索：長期記憶不再整包塞（舊預設 100,000 token），改成最多 12 條、3,000 token；有設向量 API 時用「相似度＋時近性＋重要度」挑，查詢用最近幾則聊天原文，沒設就照時間由新到舊，同一分類最多佔一半名額。舊設定自動遷移（原設定另存一份），自訂過的數字和提示詞不動。
- 總結改成一件事一條：每條有重要度、分類（關係、約定、喜好、經歷、心情、日常）、標籤，存入前去重；被截斷或解析不出來就整批不入庫，舊的段落記憶保留。500 條上限只算長期記憶，不再誤刪核心，也不刪手動新增的。
- 核心記憶每次整理成新版本取代舊版，只用最新一版，留最近 3 版可回看；手動新增的不會被蓋掉。新增常駐認知層（使用者近況、喜好與雷點、還沒兌現的約定、關係現況），每次整理全量重寫、有上限，手動修正的條目保留。
- 記憶庫：卡片顯示日期範圍與來源 App，可看可改重要度、分類、標籤，長期記憶可依分類篩選，新增「常駐認知」分頁。
- 實測：完整關閉再重開 Float → 記憶庫看長期記憶卡片的日期、來源與分類；和角色聊到觸發總結後，應看到多條新記憶而不是一大段；常駐認知分頁可新增、修改、刪除條目。

## 脆內建 App、拔掉社群海巡

- 新增內建 App「脆」（桌面第 4 頁，舊使用者開 App 時會自動補上圖示）。只讀、只走官方 Threads API：貼上長效權杖（需 `threads_basic` 權限）後列出自己的貼文，可請任一角色在 App 內回覆；回覆只存在本機，不會發到 Threads。不發文、不按讚、不抓網頁。
- 權杖只存在裝置（`float_threads_auth_v1`，已排除在備份之外），每次由裝置帶到 `app/api/threads` 代理，伺服器不存；每 7 天自動延長一次，延長失敗沿用原權杖。代理只轉送裝置自己帶來的權杖，伺服器沒有任何秘密；正式站未登入也打得到（更正先前「在登入閘門後面」的說法）。
- 角色回覆沿用角色的聊天 API 繫結、繫結的使用者身分、核心記憶與以貼文內容檢索的長期記憶。
- 拔掉「社群海巡」工具、寫死夏以晝的每日自動海巡排程及其執行程式；舊安裝存下的海巡工具副本開 App 時清掉。
- LINE 維持在設定頁；4 個空白佔位圖示（朋友圈、群聊、漫卷播放、章節）Amber 決定先留著。

## 拔掉社群留言按讚與 IG 登入

- Amber 決定一起拔：移除「社群留言按讚」工具（按讚、留言、私訊、追蹤）、工具箱的 IG 登入表單、`lib/ig-login.ts`、自備社群代理的網址設定與 `docs/social-proxy/` 範本。
- 舊安裝存下的工具副本（含保存的 IG 登入態 Cookie）開 App 時清掉。
- 開 App 時清掉舊的海巡排程（`float_social_auto_patrol_v1`）與海巡看過的貼文清單（`float_social_patrol_seen_v1`），只清這兩項。
- 沒清：留言按讚的操作紀錄、限動快取、追蹤狀態等本機紀錄（`float_social_interact_log_v1`、`float_social_stories_v1`、`float_social_follow_v1`、`float_social_user_cache_v1`、`float_social_follow_run_v1`）與代理網址設定，已不再被讀取。
- 「檢視網頁」照舊能讀使用者貼的公開 IG／Threads 連結。

## 底部白條（有時出現、有時正常）：查到的原因與打算（尚未動手）

Amber 回報：主畫面打開 Float，有時 Dock 下方多一條白條、頂部是一條淺色帶；有時又正常。只查不改，等她確認再動高度碼。

**今天的 PR 沒碰到版面**：#14–#18 只動了 `app/globals.css` 一行 import、桌面多一個 `threads` 分支、只作用在脆 App 內的 `styles/threads.css`。`styles/phone-shell.css`、`lib/ios-standalone.ts`、`lib/ios-status-bar-edge.ts`、`app/layout.tsx`、manifest 都沒動，所以白條不是今天造成的。

**白條從哪來**：殼、`html`、`body` 的高度都吃 `--float-app-height`。這個值一旦比實際螢幕矮，下面露出的就是 `--c-page-body-bg`（淺色模式是白）。所以白條＝那次開啟量到的高度偏矮，而且之後沒有再量一次去修正。

**為什麼有時對有時錯**（依可能性排序，需實機讀值確認是哪一條）：
1. **含入模式接受了一次偏小的瞬時量測**：`setViewportVars` 在 `data-ios-status-bar-contained` 時，只要縮小不到 100px 就會取代基線（本來是為了 874→812 的切換）。冷啟動動畫或開場頁期間 `visualViewport` 偶爾會短暫回報比 812 更小的值，被收成基線；之後視口沒再變，就不會有 resize 事件把它拉回來。開機時機剛好與否，決定這次正常還是白條。
2. **從背景回來沒有重量**：`lib/ios-standalone.ts` 只聽 `resize`、`orientationchange`、`visualViewport` 的 resize/scroll 和 `pageshow`，沒聽 `visibilitychange`。PWA 從背景喚回時 `pageshow` 常常不觸發，若這時 WebKit 換了視口（例如 contain 自檢還原後在 `visibilitychange` 重新套用 contain），高度會停在舊值。啟動後那幾次重量只跑在前 3 秒，之後就沒有了。
3. **含入自檢的切換時間差**：`ios-status-bar-edge` 的自檢在 1.5～8 秒間取樣，可能還原成 cover 再重試 contain。每次切換後高度只在 0.12～3 秒內重量四次；WebKit 沉降比這慢時，高度會卡在切換前的值。這也解釋頂部的淺色帶：那是含入模式下 WebKit 用殼底色填的狀態列區，或還原成 cover 後顯示的假狀態列。

**確認方法**：在白條出現當下讀 `<html>` 上的 `data-ios-status-bar-edge`、`data-ios-status-bar-contained`、`--float-app-height`，以及 `innerHeight`、`visualViewport.height`、`screen.height`。若 `--float-app-height` 小於 `innerHeight` 就是 1 或 2；若 edge 顯示 `skipped:` 或 `contain-no-shrink`，就是 3。打算加一個不影響版面、只顯示這幾個數字的診斷入口給她截圖，需她同意。

**打算怎麼修**（不動 viewport-fit、邊緣元素、霧）：
- 含入時只在「縮小量接近狀態列高度」（即真的從 cover 沉降到 contain）才取代基線，其他縮小一律不收，鍵盤行為不變。
- 補聽 `visibilitychange`（回到可見時），並在喚回與 contain 切換後多排幾次較晚的重量（例如 5 秒、8 秒），與自檢取樣對齊。
- 每次重量後若發現 `--float-app-height` 比目前 `innerHeight` 矮、且沒有輸入框在聚焦（不是鍵盤），就往上修正。
