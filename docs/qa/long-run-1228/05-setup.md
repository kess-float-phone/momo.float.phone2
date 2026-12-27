# 5　第一次從 fork 到個人站或帳號站

[回總表](README.md) · 僅按目前版本的文件、設定、SQL 和程式走讀。以下是預期路徑和會卡住的地方。沒有執行 fork、授權 GitHub、建立帳號或專案、填金鑰、執行 SQL、連 Supabase 或部署 Vercel。平台介面名稱及當期配額未查證。分支存在性用 Git 遠端唯讀查詢核對。

## 把自己當成新手走一遍

|步驟|文件與程式核對|應能自行判斷的結果|
|---|---|---|
|1. 先分用途|README.md:35–50,68–76,114–126|只想自己開小手機，走單機。要多人帳號、審核或站點社群，另看站點庫。個人備份、微信和推送可在單機模式用個人雲。獨家特調另有專庫|
|2. 在 GitHub 選 Fork，確認擁有者和來源分支|README.md:25–33,52–57,237–242，vercel.json:2–6|應看得到自己名下的副本、main、根目錄 package.json。只用平台匯入不需先跑本機指令。問題 267|
|3. 到 Vercel 建 Project，從 Git 匯入自己的副本|README.md:52–64，package.json:5–12，next.config.mjs:25–28|選可讀該副本的 GitHub 連線，核對專案根目錄、Next.js、Production Branch 和目標 commit。沒有列出 repo 時先查帳號與授權範圍|
|4. 在目標環境先加變數再建置|README.md:58–64、.env.example:1–8|個人單機填 NEXT_PUBLIC_SELF_HOSTED_MODE=true。進站後可到設定，聊天模型另在 App 設定。若進入帳號流程查 268|
|5. 要帳號站才準備站點庫|README.md:87–112、docs/supabase-all-in-one.sql:1–13,1273–1274|在預定的 Supabase 組織建立站點專案，記下用途。進該專案 SQL Editor，選整合腳本或所需個別腳本，整合版應看到「全部结束」尾標。核對 app_users、activation_codes 等物件，初次登入還缺 269|
|6. 對應站點庫和帳號模式|README.md:101–112、lib/server/supabase-rest.ts:10–15、lib/account-gate-cookie.ts:3–11|單機開關改 false。把同一專案的 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY 和另設的 ACCOUNT_GATE_SECRET 放服務端環境，依需求加審核及聯機設定。重新建置，首位使用者需完成註冊後才可提升角色|
|7. 選用多人聯機或便籤牆|README.md:77,97,108–109，app/api/online/config/route.ts:15–26|表建好還要檢查對應公開金鑰。聯機設定有 configured 旗標，見 270。排查只記布林狀態，不要貼整份環境值|
|8. 選用個人雲或獨家特調|README.md:73–74,114–126，.env.example:10–14|個人雲從 App 的設定 → 雲服務部署進入，另建獨立專案。特調使用自己的專案、腳本和一對 MIXOLOGY 變數。看到一鍵整合請先讀 271 的範圍|

## 267　中｜文件推薦的 test 分支找不到，Vercel 設定也只明列 main

**重現**　依 `README.md:52–57,237–242` 選相容設備版。核對 `git ls-remote origin refs/heads/main refs/heads/test`，本次只有 main。即使另建 test，`vercel.json:2–6` 是 main 開啟、其餘萬用規則關閉。沒有實測平台如何處理手動部署。

**建議**　把新手步驟寫成在自己的帳戶 fork → 授權 Vercel 讀這個副本 → Import 根目錄 → 核對 main 與 commit。移除失效分支建議或給出實存的來源和部署條件。把「看不到分支」與「推送後未自動部署」分別排查。

## 268　中｜只複製本機範例或把開關設在其他環境，個人站仍會遇到登入

**重現**　看 `README.md:35–41,58–64` 和 `.env.example:1–3`，文件有提醒平台不讀範例。模擬漏填正式環境、只勾 Preview，或在舊版已建好後才新增變數。`lib/self-hosting.ts:1–6` 讀不到就不開單機，`middleware.ts:61–87` 對受保護 API 可能回 401，首頁仍可回應，僅看首頁 HTTP 200 不足以確認成功。

**建議**　補一張 Production 和 Preview 的勾選示例。明寫公開開關應於建置前設定，修改後重新部署目標環境，確認新版本可進設定。單機模式會略過帳號門禁，勿寫成具有多人隔離的私人站。勿把模型或管理密鑰放在 NEXT_PUBLIC。

## 269　高｜新的帳號站照跑整合 SQL，第一個人仍無法註冊

**重現**　只按 `README.md:87–112` 完成站點設定，首次用新名字登入。`docs/supabase-all-in-one.sql:29–49,96–110,135–141` 的 local_user 是不可登入的佔位帳號，建立啟用碼的範例整段在註解內。新帳號沒帶碼在 `app/api/auth/login/route.ts:75–99` 會回 400，亂填也找不到碼。審核發碼同樣需要庫存。

**建議**　把 `docs/verify-setup.md:9–13,21–26` 補碼流程連到主線，並補 Vercel 的 VERIFY_ADMIN_KEY 環境欄位。列出先準備自訂且未使用的單次碼、在應用登入頁註冊、確認本人資料列、需要時才依 `docs/moderation-supabase.sql:5–8` 提升管理員。不要把範例碼、local_user 或 Supabase 控制台登入當作首位站點帳戶。

## 270　中｜照環境總表填完，聯機仍可能顯示未設定

**重現**　仿照 `README.md:68–85` 與 `.env.example:30–33`，假設已有有效站點服務端設定，公開金鑰只選 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY。對照 `app/api/online/config/route.ts:15–26`，只讀 SUPABASE_ANON_KEY 或 NEXT_PUBLIC_SUPABASE_ANON_KEY，兩者都沒有就回 configured=false。專門段落 `README.md:97,108–109` 有提到前者，總表和環境範例漏列。

**建議**　把用途、變數名、公開性、來源專案及生效時機寫在同一張表，清楚區分聯機和便籤牆的讀取名稱。service role 只能留服務端，不能填進 anon 欄位。驗收應看登入後的 configured 和相同專案來源。

## 271　低｜「全部雲端功能」的範圍容易誤讀

**重現**　只看 `README.md:87–99` 的整合腳本介紹，預期獨家特調也可用。核對 `docs/supabase-all-in-one.sql:3–9`、`.env.example:10–14`，此腳本不建特調或個人雲。詳情分散在 `README.md:73–74,114–126`。

**建議**　把「站點庫、特調專庫、App 內部署的個人雲」用途與腳本並排，先說單機可不建站點庫。列出使用 Access Token 前應確認的組織、配額及會新增的專案。避免把個人權杖貼成站點環境值。

## 272　低｜本機 Node 20 的最低小版本未寫清楚

**重現**　按 `README.md:19–33` 選較早的 Node 20，對照 `package-lock.json:8798–8805`，鎖定的 undici 7.26.0 要求至少 20.18.1。可能有 engine 警告，嚴格環境可能中止。未用舊版本裝套件，也未證實 Vercel 會選它。

**建議**　列出有驗證的 Node 版本與固定 lockfile 的安裝方式，區分本機開發與平台選版。本報告在 Node 24.22.3 跑本機測試，沒有驗證正式環境建置。

**未測項**　新帳號申請、授權畫面、免費額度、區域、帳單、SQL 冪等性與資料遷移、實際權限、伺服器時限、網域、信件、推送和每個外部服務的連通性。以上均為走讀發現。
