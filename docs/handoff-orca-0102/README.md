# Float 總交接（給 Orca 團隊）

整理時間：台北 2027-01-02 03:30。原本的工作階段已停止寫入、停止派工。這份只放在交接分支，**沒有合併**。

這裡只寫能公開的。倉庫是公開的，禁止把私人資訊、真實聊天、信箱、金鑰寫進來。

> 進行中的細節以各 PR 最後一則「交接」留言為準，下面只放結論和連結。

## 1. 現在的狀態

| 項目 | 狀態 |
|---|---|
| main 最新 | `2c0590ca24987ed84508475bf004c60df58a833d`（#519） |
| 退回編號 | `6582f865`（#517） |
| 正式站 | Vercel 正式環境部署 `2c0590ca` 為 READY。沒有進正式站操作，真機、真模型未測 |
| 部署方式 | 合進 main 會自動部署，不從本機部署 |
| main 必過檢查 | `check-ui`、`check-all`，分支要跟 main 一致；管理者也受限 |
| `check-review` | 有在跑，**還沒設成必過**，紅燈擋不住合併 |

程式退回和資料還原是兩回事：退回舊版不會還原使用者手機裡的資料。

## 2. 還沒合併的工作（8 個 PR、1 個沒開 PR 的分支）

全部沒上線。程式都已推上 GitHub。

| PR | 分支 | 最後提交 | 做了什麼 | 為什麼還不能合 |
|---|---|---|---|---|
| [#504](https://github.com/kess-float-phone/momo.float.phone2/pull/504) | `claude/project-thread-hdslxe` | `47e04e5e` | 黑市改價再確認、等回覆時刪掉起因、異地邀約時間等六項；修好測試「114 連按暫停」 | 覆核過。和 main 衝突兩個檔；從沒跑過 `check-all` |
| [#520](https://github.com/kess-float-phone/momo.float.phone2/pull/520) | `claude/project-thread-8rz5te` | `a1a54cf2` | 草稿 PR 不跑完整檢查 | 覆核過。`check-all` 紅：東京時區的「114」，修正在 #504 |
| [#513](https://github.com/kess-float-phone/momo.float.phone2/pull/513) | `claude/project-thread-es1fwg` | `d14b8cc5` | 「這次更新了什麼」彈窗、更新紀錄 | 覆核過。有衝突；最新提交的整套測試和介面檢查被手動取消 |
| [#518](https://github.com/kess-float-phone/momo.float.phone2/pull/518) | `claude/project-thread-fse8uh` | `e2662f4e` | PR 隱私檢查 | 覆核的是 `2b7d0bc1`，之後併 main 解過一處衝突，`check-review` 紅，要再覆核；`check-all`、`check-ui` 都綠；還沒併 #519 |
| [#507](https://github.com/kess-float-phone/momo.float.phone2/pull/507) | `claude/project-thread-h5trs8` | `84dc3407` | 全專案健康檢查總表（只有文件） | 覆核過。「#509 處理中」要改成已完成；沒跑過 `check-all` |
| [#516](https://github.com/kess-float-phone/momo.float.phone2/pull/516) | `claude/project-thread-1699sv` | `17126230` | 「自己傳語音」開關 | 覆核過。有衝突；完整檢查和介面檢查被手動取消 |
| [#510](https://github.com/kess-float-phone/momo.float.phone2/pull/510) | `claude/memory-rebuild-0101` | `5ddbcb8e` | 記憶引擎重整 | 最後覆核 `b17b5333` 的結論是「要改」；那一項修在 `19c0d4d7`，**還沒人覆核**；GitHub 檢查被手動取消，只有本機 5,370 條全過 |
| [#506](https://github.com/kess-float-phone/momo.float.phone2/pull/506)（草稿） | `claude/project-thread-2wocub` | `3e1745e7`（程式到 `f31613ab`） | 整台介面驗收：自動列出頁面和彈窗，約 300 處小修 | **沒通過驗收**：2 處沒修會讓 `check-ui` 紅；538 個頁面和彈窗有 171 個沒走到；這一版沒在雲端跑過、沒整套重量、沒覆核；有衝突 |
| 沒開 PR | `claude/news-gate-0102` | `d47ae413` | 沒寫更新內容就擋下合併 | 沒覆核、沒在 GitHub 跑過；要在 #513 之後 |

各 PR 的交接留言：[#504](https://github.com/kess-float-phone/momo.float.phone2/pull/504#issuecomment-8288859590)、[#507](https://github.com/kess-float-phone/momo.float.phone2/pull/507#issuecomment-8288859430)、[#510](https://github.com/kess-float-phone/momo.float.phone2/pull/510#issuecomment-8288907857)（[覆核](https://github.com/kess-float-phone/momo.float.phone2/pull/510#issuecomment-8288855319)，寫「還沒修」的那項之後已修，以前一則為準）、[#513](https://github.com/kess-float-phone/momo.float.phone2/pull/513#issuecomment-8288864927)、[#516](https://github.com/kess-float-phone/momo.float.phone2/pull/516#issuecomment-8288855179)、[#518](https://github.com/kess-float-phone/momo.float.phone2/pull/518#issuecomment-8288868060)、[#520](https://github.com/kess-float-phone/momo.float.phone2/pull/520#issuecomment-8288960875)、[#506](https://github.com/kess-float-phone/momo.float.phone2/pull/506#issuecomment-8289076323)

### 建議合併順序
#504 → #520 → #513 → #518 → #507 → #516 → #510 → `claude/news-gate-0102`。#506 修完再排。

- 這是整理時的建議。原本 #520 排最前，因為「114」擋住，改成 #504 先。
- 一次只合一個：併最新 main、三個檢查都過、記下當時的 main 當退回點、合併、確認正式站 READY，再輪下一個。
- `data/whats-new.json`、`docs/evan-progress.md` 幾乎每個都會衝突，兩邊內容都留，更新內容的版號要比 main 最上面大。
- #517 之前開的 PR 要推新提交或改 PR 說明，才會有 `check-review`。
- #510 上線後，請負責人自己跑一次記憶測驗（設定 › 進階與關於，順利 9 次 API，上限 12），看「消化」分開問和一起問哪個好。

## 3. 測試和檢查怎麼跑

- Node 24、台北時區：`TZ=Asia/Taipei`。用 Node 22 會有約 24 條假紅。
- 型別要是 0 個錯。型別檢查不要跟打包同時跑，會冒出假錯。
- 介面：`npm run check:ui -- --changed`，規則在 `.claude/skills/float-ui-check/SKILL.md`。
- 檢查程式在 `scripts/qa/gate/`，改了要跑 `node scripts/qa/gate/gate.test.mjs`。
- 提示詞體檢：`OUT=檔案 npx tsx --test scripts/qa/prompt-health.test.ts`，說明在 `docs/qa/prompt-tidy/health-0101.md`。
- 在頁面上看：`NEXT_PUBLIC_SELF_HOSTED_MODE=1 npx next dev -p 3418`。
- 同時最多 20 台 GitHub 機器，還沒輪到的 PR 先不要推。
- 這次交接沒有重跑任何測試，數字都取自各 PR 留言和 GitHub 結果。

偶爾會紅、不是改壞的：
- `next-fixes-1228` 的「114 連按暫停、恢復」：原因查到，修在 #504。
- `cloud-jobs`：#520 修了一條；東京時區在 #515 另外紅過一次，原因沒查到。
- `slim-dream-vn` 夢境那條：以前約四次紅一次，#496 放寬上限後沒有再確認。
- `prompt-audit-weixin`：機器忙時會超時。

## 4. 已知問題和沒測的

- **#506 還沒修的兩處**：外觀「App 圖示樣式」卡片上下留白不一；聊天資訊深色、320 寬的加減號太淡。沒走到的 171 個列在該分支的 `docs/qa/ui-coverage.md`。
- **iPhone 日曆翻月當掉**：原因仍是推測，沒有在真機重現。#511 已把負責人選的立體翻頁還原並改了底下的做法，還沒有真機結果。再當掉時看「設定 › 關於與宣告 › 上次當掉前停在哪」。禁止再拿掉動畫。
- **私密內容過濾**（#515、#519 已上線）：只認字面看得出來的，含蓄的要等 #510。自製 App 每位角色各叫一次模型再自己拼，擋不住。
- **近期各批多半沒在真機、真模型試過**；MiniMax、Google 生圖、微信、LINE 也待實測。
- 倉庫裡還有該換成虛構資料的舊內容（第二批清理沒開始）。檔案清單在 #518 的交接留言，等 #504、#506、#507、#510、#513 合完再做。
- 刪聊天重開後，冷場訊息要重新設一次才會來。

## 5. 還沒做的

**可以接著做**
- 流程重整第三步：README 當唯一入口、拆進度檔、決策紀錄、讓換人也接得起來。草稿在 [decisions-draft.md](decisions-draft.md)。
- 健康檢查總表的後續（#507）：先做提示詞出廠原文，再做讀 JSON 和 API 送出收成一套；私聊、群聊組裝等 #510。
- 手機小項：進場偏慢、英文字斷開、登入頁高度；背單字、專注幾個內頁的字級；PDF 轉方向重新排版；約 57 處動畫只動該動的部分。

**要先查還在不在**
- iOS 18.0 到 18.3 不能錄語音（看起來還沒修）；角色記不記得自己寫過的信；兩位角色同名；現實橋紀錄擠掉最舊的；三處選單或按鈕被切到；音樂、日曆小外觀；開場黑條、底部白條（等截圖）。

**等負責人有空一起做的雲端事**
- LINE 關著 App 也能回、雲端程式兩處小修、微信雲端純景物圖不送人物特徵、重新部署「離線推送」。

**負責人說先不做，不要自己開工**
- 「第幾件」的舊事召回、劇情避開最近用過的、桌面大圖再縮、透明玻璃桌面和小元件、匯入舊對話整理進記憶、夢境自動醒來。串流維持預設關。

**等負責人決定或操作**
- 把 `check-review` 設成必過。
- Git 歷史要不要改寫。目前決定是保留，不改寫、不刪分支。

## 6. 重要決定

完整規則在 `CLAUDE.md`。下面是還沒寫進去、或容易踩到的。[decisions-draft.md](decisions-draft.md) 是較早的草稿，其中「要另一個 GitHub 帳號同意」已被下面第 1 條取代。

1. 一般修改 `check-all` 過就上，不等人。改既有測試答案、降標準、改驗收程式、記憶重整上線，由沒參與修改的人或新工作階段看差異，結果寫在 PR。
2. 負責人只決定產品方向、外觀取捨、花錢、刪資料。
3. 修錯禁止拿掉負責人選過的外觀、動畫或功能，真的只能拿掉先問。
4. 同一個核心（記憶、提示詞組裝、群聊引擎）同時只有一條線改。
5. 私密優先於約定：私下的事不帶進有別人在的場合，普通約定照留。從共用過濾修，禁止只加關鍵字。
6. 記憶：手動加的、改過的字句一字不動，有新原話時狀態要更新；已存的不批次刪改；過敏和不要提的不能漏；禁止加關鍵字或特例，案例過不了就改架構。
7. 新角色的主動功能預設全關，只有整理記憶和「沒回時追著傳」開；現有角色的開關不能因此改變。
8. 真模型只由負責人自己按，要花 API 先問。
9. 介面：字級用 `tokens.css` 七級；整頁大改先給看一張。鍵盤、語音條、通話畫面、棲所、viewport 高度不動；小紅書、時光信、資源集市的淡字不加深；劇情、日記、信件、遊戲保留特色。
10. 倉庫維持公開，敏感內容禁止寫進 PR、提交和報告。
11. 每批上線都回報 main 編號、退回編號、改了什麼、沒試到的。

## 7. 其他還沒進 main 的分支

全倉庫約 300 個分支沒有併進 main 的歷史，多數是 PR 用壓縮方式合併後留下的，不用再合。沒有刪任何分支。

**不要合**
| 分支 | 原因 |
|---|---|
| `claude/memory-both`、`claude/try-merge-1231` | 試合用，內容多半已在 main |
| `claude/project-thread-x79n2u` | 含半成品 `cb72274e0`，型別沒過；已由 #510 取代 |
| `claude/project-thread-hkovso`、`claude/project-thread-borr8m` | 已經合過 |
| 名字結尾是 `-shots` 的、`evan/ui-from-art-shots`、`evan/ui-review-shots` | 截圖，不進 main |

**程式內容九成以上已在 main**（逐行比對，剩下的沒有逐條看）：`claude/project-thread-44tfg4`、`claude/memory-group-fixes`、`claude/memory-recall-fixes`、`claude/cocreate-chapter-fixes`、`evan/sylus-batch-b`、`evan/vn-merge`。

**沒有 PR、還有內容不在 main**
- 草稿或舊做法，沒有確認要不要：`evan/cognition-rooms-draft`（寫明不要合）、`evan/steady-sky`、`evan/dream-theatre`、`claude/ui-four-previews`、`evan/alive-prompt`（#134 已關閉）。
- 設計和樣張：`design/float-glass`（負責人說先不做）、`claude/story-scripts`、`gpt/story-script-art`。
- 只有文件或測試工具：`claude/design-check`、`claude/handoff-memory`、`claude/newcomer-walk`、`-2`、`-3`、`evan/style-options`（只差一行進度）、`evan/prompt-whole-check`、`qa/float-logic-1228`、`gpt/full-audit-1227`、`gpt/long-run-1228`、`gpt/long-run-2`、`gpt/night-recheck`、`gpt/recheck-3`、`gpt/repeat-1228`、`gpt/role-check`。

**12 月底還開著的舊 PR**（2026-12-24 到 12-28，這次沒有逐個看，沒有人在做，直接合會跟現在的版面衝突或蓋掉）
- 設計稿，標題寫「先不要合併」：#276、#277、#279。
- 早期外觀改版：#220、#222、#223、#224、#227、#229、#230、#231、#233、#234、#235、#236、#237、#251、#252、#254；素材 #259。
- #310：自訂 CSS 的視窗被蓋住，只改三個檔，沒確認現在還需不需要。
- #396：114 項 QA 觀察，草稿，可當待查清單。

## 8. 這個資料夾裡還有

- [decisions-draft.md](decisions-draft.md)：決策紀錄的補漏草稿，還沒併進 `docs/decisions.md`。
- [review-cases/](review-cases/)：覆核 #510、#519 時寫的重現案例，都是虛構資料。存成 `.txt` 才不會被測試和型別檢查撿走；要跑就改回 `.test.ts` 放到 `tests/memory/`。有些是拿來重現當時的錯，在最新提交上不一定適用，這次沒有重跑。

沒有放進來的草稿都已被取代：更新內容關卡的草稿在 `claude/news-gate-0102`、隱私檢查在 #518、日曆連翻的驗收在 #506（做法不同）、第三批介面的草稿約九成已在 main。
