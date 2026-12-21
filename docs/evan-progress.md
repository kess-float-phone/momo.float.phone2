# Evan 進度

每完成一個功能切片記一段：做了什麼、PR 號、怎麼實測。

## App 內建還是匯入：現況與打算（尚未動手）

現況（main 17f88a5）：
- 桌面上 27 個能用的 App 全是內建（React 元件，`lib/desktop-config.ts` 列圖示、`components/desktop-shell.tsx` 依 id 開啟），不能隱藏或移除，只能搬位置或放資料夾。
- 匯入 App（應用市場／工坊／資源集市安裝的套件，跑在沙盒 iframe，`components/app-market/custom-app-runner.tsx`）整套機制都在，但沒有任何預裝套件；`custom-apps/online-plaza` 只是範例原始檔，程式沒引用。可以解除安裝。
- 另有 5 個圖示 id 只有名字沒有 App（`moments`、`group_chat`、`vnplay`、`vnchapters`、`hotnews` 以外的佔位），點了只會開空白佔位頁；預設版面沒放它們。
- LINE 不是 App：在「設定 → LINE」，橋接常駐在桌面殼裡。脆／IG 也不是 App：是聊天工具「社群海巡」「社群留言按讚」加一個背景排程（`lib/social-auto-patrol-storage.ts`、`lib/follow-up-service.ts`），排程寫死只跑在特定角色上、沒有開關，入口只在「設定 → 聊天工具箱」。

打算（建議，等 Amber 確認方向）：
- 我們自己做的功能一律做成內建 App，匯入只留給第三方或使用者自己做的 App。理由：內建 App 能直接接聊天、記憶、角色與 iOS 深淺色，不必經過沙盒的權限與訊息轉接；現在本來就幾乎全是內建，改動最小。
- 依此：LINE 從設定搬成桌面 App（設定頁保留連線設定）；脆做成內建 App（唯讀、官方 Threads API、角色在 App 內回貼文，不真發文、不按讚、不爬頁面），同時拔掉「社群海巡」與寫死角色的背景排程。
- 清掉 5 個沒有 App 的佔位圖示 id，避免點到空白頁。
- 另一個方向是把我們的 App 都改成可解除安裝的匯入套件，好處是能隱藏或單獨更新，但每個 App 都要改走沙盒介面，工程大、也容易失去和聊天、記憶的直接連動，不建議。
