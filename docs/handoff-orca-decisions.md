# 移交 Orca：決策補漏、舊分支和不在 repo 的東西

2027-01-02 03:20（台北）。基準 main `2c0590ca`（#519）。

這份只補 repo 裡還沒寫到的。進行中的 PR（#504、#506、#507、#510、#513、#516、#518、#520）和 `claude/news-gate-0102` 由雲端開發端交接，這裡不重複，也沒有動它們的分支。兩份不同時，進行中的工作以雲端開發端和 PR 本身為準。

## 1. 現在停在哪
- 電腦開發端：2026-12-31 04:39 起就停工，沒有進行中的程式。這次沒連上那台電腦，所以本機有沒有沒推的東西**未確認**。
- 規劃端（寫這份的）：沒有未推的程式。12/31 到 1/1 做的修正都已進 main（#474 到 #483、#485、#487）。
- 兩個自動排程已停：1/4 的接手提醒、每週的原作者更新檢查。
- 負責人 2027-01-02 的指示：停止新增任務和自主派工，未過驗收的不合併，等 Orca 接手。

## 2. 接手先讀
1. `CLAUDE.md`、`.claude/skills/float-ui-check/SKILL.md`
2. `docs/evan-progress.md` 最上面幾段，不用整份讀
3. `docs/decisions.md` 和下面第 3 節
4. `docs/health-check-0101.md`（在 PR #507，還沒進 main）
5. 記憶：PR #510 的 `docs/memory-engine.md`、`docs/memory-audit.md`

合進 `main` 會自動部署正式站。

## 3. 決策補漏
每條：決定／為什麼或否決過什麼。`CLAUDE.md` 和 `float-ui-check` 寫過的不重複。

**分工和流程**
- 知識以 repo 為準，不靠對話或 AI 的記憶。負責人的新決定要在當次 PR 寫進去，並寫明取代哪一條。
- 標準嚴格、日常輕量：一般修改 check-all 過就上，不等人。改既有測試答案、降低標準、改驗收程式、記憶重整，由沒參與的新工作階段覆核。／取代更早的「要另一個帳號同意」。
- 負責人只決定產品方向、外觀取捨、花錢、刪資料。問過的不重問。
- 修錯禁止拿掉負責人選過的外觀、動畫或功能。／日曆立體翻頁曾因交辦寫錯被拿掉，已在 #511 還原。

**記憶**
- 整套重整，不再一條一條加檢查。一件事只判斷一次、只有一個來源，信任模型的理解。／檢查疊太多，會把對的記憶擋掉。否決：靠關鍵字或否定詞猜意思、切半句去重。
- 私下說過的事，帶進群聊、訪談等有別人的場合前先濾掉。
- 使用者手動加或改過的字句原樣保留，但有新證據時狀態要能更新。／否決：全部鎖死。
- 約定沒有聊到真的做了，禁止說成做過。
- 角色之間一起做的事從日程讀，不寫進長期記憶、不多打 API。
- 記憶要自己更正，不能靠使用者按鈕或提醒。

**提示詞**
- 反老套、反超雄的禁令留在內建，每輪都送。／否決：犯了才提醒、改放世界書。
- 主動聊優先於「說完就停」，只禁止硬加的追問。
- 使用者選了哪種寫法就以那種為準，蓋過共用文風。
- 寫作規則說明哪裡會出錯，禁止寫成「一段只能幾次」。
- 打字和語音都要有長有短，不是一律短。
- 角色卡是角色的主要來源，禁止為了世界書把卡變薄。共用規則單獨成冊，不綁在卡裡。
- 在 Float 或世界書加原作沒有、會限制劇情的規則，一定先問負責人。
- 「過年」只指農曆年，國曆用元旦、跨年。

**主動功能**
- 新角色全部預設關，只有整理記憶和「沒回時追著傳」開。現有角色不動。
- 主動打電話預設關，每個角色各自設。
- 照片說要傳就真的傳。生圖沒開時，禁止說已經傳了。
- 通知跳了就要找得到訊息，沒有聊天室可放的要收掉。

**介面**
- 「重試說原因」每個 App 都是同樣三個：太長、太短、不像他，其他自己填。
- 小紅書、時光信、資源集市偏淡的字，負責人選不加深。
- 身份清單不能排序，因為第一個會被部分 App 當成使用者。
- 功能有缺口就補好，禁止叫使用者避開不用。
- 記憶測驗只給專案負責人，用假資料，一次最多 12 次 API。
- 不拍檢查截圖，在頁面裡量過就上。整頁重設計才先給一張圖。

**原作者更新**
- 不整包合併，逐項比對後挑有用的自己移植，先列給負責人。記憶相關的視為高風險。

## 4. 未完成和已知問題
進行中的 PR 看各 PR，這裡是其他的。

| 項目 | 狀態 |
|---|---|
| iPhone 翻日曆當掉 | 原因沒有證實。立體翻頁已還原並減輕，真機未確認。再發生看「設定 › 關於與宣告 › 上次當掉前停在哪」，不要拿掉動畫 |
| 記憶測驗 | 1/1 第一次真模型：3 項過、12 項要看。問題多在程式把對的記憶擋掉。#510 上線後要再考一次，這是它的真模型驗收 |
| 角色一次匯入（#487） | iPhone 未試 |
| 原作者三筆更新 | `7f05276`、`2e6c10c`（劇情、自訂 App、遊戲、黑市先收串流，避免 iOS 約 60 秒中斷）、`832017a`（工坊文字被思考標籤切掉）。還沒比對我們有沒有 |
| LINE 雲端函式 | 先前的修改需要重新部署，做了沒有未確認 |
| 合併關卡 | `check-all`、`check-review` 是否已在 GitHub 設成必要檢查，未確認 |
| 真機、真模型、實際語音 | 12/31 到 1/2 各批大多沒有驗證，見各段進度 |

提過但沒有要做，不要自己開工：劇情避開前幾篇用過的場景和開場、四個桌面小元件、玻璃桌面、圖片再縮小、會多打 API 的記憶功能、睡前聆聽、一起聽的回憶頁、交換日記。

還沒定案：手寫字體和時光信樣張。

## 5. 舊的寫法跟現在衝突
以「現在」那欄為準。

| 哪裡 | 舊的 | 現在 |
|---|---|---|
| `docs/memory-gate.md`、`docs/memory-proof.md` | 存入前多層核對 | #510 合併後作廢 |
| `docs/gpt-redesign.md` | 自己一套字級和間距 | `styles/tokens.css` 和 `float-ui-check` |
| `docs/handoff-1231.md`、`docs/prompt-audit.md` | 當時的交接和盤點 | 已過期 |
| `CLAUDE.md` 開工與交接 | 決定都記進進度檔 | 決定記在決策紀錄，進度檔只寫現況 |
| `CLAUDE.md` 省額度 | 最多兩名幫手 | 看效率，但同一核心只有一條線改 |

更多在 PR #507 第四、五節。

## 6. 不在 repo 的東西
repo 是公開的，以下不能放進來，需要時請負責人提供。

- 現用角色卡、世界書和原作文本：在負責人手上，也在規劃端的私人檔案夾。
- 手寫字體和時光信樣張：只在負責人的電腦上，沒有備份到 GitHub。
- 金鑰和雲端設定：不在這份文件。

## 7. 舊分支
算法：把每支分支新增的程式行，跟 2026-12-19 以後所有進過 main 的新增行比對，不算 `docs/` 和字型。這是粗估，刪分支前要再確認。**這次沒有刪任何分支。**

`main` 以外、還有內容沒進過 main 的（進行中的 PR 不列）：

| 分支 | 最後日期 | 沒進過 main 的行／新增行 | 說明 |
|---|---|---|---|
| `qa/float-logic-1228` | 2026-12-29 | 18675／18869 | PR #396，第三方審查的測試和清單，只讀 |
| `gpt/installed-apps-3` | 2026-12-25 | 906／945 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/installed-apps-4` | 2026-12-25 | 737／765 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `evan/prompt-whole-check` | 2026-12-29 | 484／513 | 提示詞整包檢查工具和建議。已由 check-all 的提示詞比對取代 |
| `evan/steady-sky` | 2026-12-26 | 460／521 | 會捲動的天空頁改固定霧面玻璃。沒合，之後改走統一玻璃（#473），預設不採用 |
| `gpt/installed-apps-2` | 2026-12-25 | 336／363 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/02-daily` | 2026-12-25 | 223／838 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/07-diary` | 2026-12-24 | 173／1281 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `claude/handoff-memory` | 2026-12-30 | 121／124 | 12/31 的記憶交接原文和量測工具。含未整理的對話，只當背景 |
| `evan/alive-prompt` | 2026-12-23 | 104／204 | 12/23 舊稿，同主題有後續分支。剩餘差異未逐行看 |
| `gpt/04-scenes` | 2026-12-25 | 104／993 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `evan/sylus-batch-b` | 2026-12-29 | 100／6336 | 12/29 合併審查版本，剩餘差異未逐行看 |
| `gpt/07-tools` | 2026-12-24 | 81／1144 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `claude/project-thread-x79n2u` | 2027-01-01 | 80／93 | 記憶審查和重整方案（文字）。已由 #510 接手 |
| `gpt/03-library` | 2026-12-25 | 73／948 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `evan/cognition-rooms-draft` | 2026-12-29 | 62／91 | 草稿，標明不要合。由記憶重整 #510 取代 |
| `claude/ui-four-previews` | 2026-12-27 | 44／844 | 預覽用，不要合 |
| `gpt/07-scenes` | 2026-12-24 | 31／1647 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `claude/try-merge-1231` | 2026-12-31 | 18／2047 | 試合用，不要合 |
| `gpt/07-library` | 2026-12-24 | 17／1514 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/05-phone` | 2026-12-24 | 14／1272 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/05-social` | 2026-12-24 | 11／969 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/06-chat` | 2026-12-24 | 11／906 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/01-dusk-foundation` | 2026-12-25 | 9／473 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `gpt/05-shop` | 2026-12-24 | 9／1186 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `claude/memory-group-fixes` | 2026-12-28 | 8／2310 | 只差 8 行，記憶舊修正，由 #510 接手 |
| `claude/memory-recall-fixes` | 2026-12-28 | 8／2639 | 只差 8 行，記憶舊修正，由 #510 接手 |
| `evan/css-scheme-on-top` | 2026-12-26 | 8／9 | PR #310。自訂 CSS 的儲存／載入視窗在手機聊天設定裡被蓋住。修正沒合，main 是否仍有此問題未查 |
| `gpt/05-parcel` | 2026-12-24 | 6／1148 | 外部設計稿的程式，當參考，不要直接合。剩餘差異未逐行看 |
| `evan/dream-theatre` | 2026-12-22 | 1／431 | 只差 1 行，預設不用看 |
| `evan/vn-merge` | 2026-12-29 | 1／1641 | 內容已進 main（79d09aac），可不看 |
五支純截圖分支沒有共同歷史，不能合：`gpt/installed-apps-shots`、`gpt/installed-apps-2-shots`、`gpt/installed-apps-3-shots`、`gpt/installed-apps-4-shots`、`gpt/system-apps-shots`。

舊 PR #220 到 #279 之間、#310、#396 都還開著，沒有人在做，也沒有關。

<details><summary>比對後沒有新程式行的分支（多半是壓縮合併後留下，或只有文件、截圖）</summary>

- `claude/cocreate-chapter-fixes`
- `claude/design-check`
- `claude/memory-both`
- `claude/newcomer-walk`
- `claude/newcomer-walk-2`
- `claude/newcomer-walk-3`
- `claude/project-thread-44tfg4`
- `claude/project-thread-h5trs8`
- `claude/story-scripts`
- `codex/dream-theatre-age-rule`
- `design/float-glass`
- `evan/agent-helpers`
- `evan/ai-self-2`
- `evan/ai-self-apps`
- `evan/alive-followup`
- `evan/alive-time`
- `evan/apology-rules`
- `evan/app-form-plan`
- `evan/audit-all`
- `evan/audit-cp-dreams`
- `evan/auto-schedule`
- `evan/backup-audit`
- `evan/backup-gaps`
- `evan/batch-alive`
- `evan/batch-apiorder`
- `evan/batch-appfix`
- `evan/batch-ctx`
- `evan/batch-import`
- `evan/batch-look`
- `evan/batch-mem`
- `evan/batch-mem2`
- `evan/batch-mem3`
- `evan/batch-moments`
- `evan/batch-recall`
- `evan/batch-rescore`
- `evan/batch-set2`
- `evan/batch-sev`
- `evan/batch-ux`
- `evan/batch-vec`
- `evan/batch-wb`
- `evan/bubble-split`
- `evan/calendar-day`
- `evan/calendar-story`
- `evan/calendar-week`
- `evan/char-goals`
- `evan/char-tz`
- `evan/char-wallet`
- `evan/chat-natural`
- `evan/chat-perf`
- `evan/checkphone-fix`
- `evan/click-audit`
- `evan/cloud-routine`
- `evan/coil-calendar`
- `evan/cold-start-height`
- `evan/copy-global`
- `evan/cross-app-timeline`
- `evan/dark-mode`
- `evan/date-story-bridge`
- `evan/decisions`
- `evan/deep-check`
- `evan/delete-memories`
- `evan/docs-bottom-strip`
- `evan/dollar-dream`
- `evan/dream-edit`
- `evan/dream-inner`
- `evan/dream-no-reality`
- `evan/dream-reminder`
- `evan/dream-scheme`
- `evan/dream-truncate`
- `evan/dream-wake`
- `evan/dream-worldbook`
- `evan/dream-write`
- `evan/dreams-default-char`
- `evan/durable`
- `evan/en-leftovers`
- `evan/explicit-bans`
- `evan/facts-sync`
- `evan/feel-instant`
- `evan/first-run`
- `evan/fix-routine`
- `evan/fix-ui-batch1`
- `evan/fix-ui-batch2`
- `evan/fix-ui-batch2b`
- `evan/fix-ui-batch3`
- `evan/fix-ui-batch4`
- `evan/fix-ui-desktop`
- `evan/float-ball`
- `evan/float-fixes-a`
- `evan/focus-letters`
- `evan/future-letters`
- `evan/game-leave-ship`
- `evan/gemini-safety`
- `evan/gen-steady`
- `evan/group-error-copy`
- `evan/home-bar`
- `evan/import-translate`
- `evan/inner-mood`
- `evan/inner-repeat`
- `evan/invite-worldview`
- `evan/ios-import`
- `evan/keyboard-stay`
- `evan/ledger-vocab`
- `evan/line-images`
- `evan/line-listen-schedule`
- `evan/line-parity`
- `evan/live-location`
- `evan/location-weather`
- `evan/mailbox-batch`
- `evan/medium-fixes`
- `evan/mem-followups`
- `evan/mem-parity`
- `evan/memory-batch-1`
- `evan/memory-batch2`
- `evan/memory-boxes`
- `evan/memory-dates`
- `evan/memory-dynamics`
- `evan/memory-first-person`
- `evan/memory-fixes`
- `evan/memory-parity`
- `evan/memory-parity-1224`
- `evan/memory-recall`
- `evan/memory-retract-core`
- `evan/memory-sim`
- `evan/memory-verify`
- `evan/motion-1`
- `evan/motion-2`
- `evan/motion-3`
- `evan/motion-4`
- `evan/motion-5`
- `evan/music-together`
- `evan/new-ui-dusk`
- `evan/next-batch`
- `evan/no-cross-world-money`
- `evan/no-input-zoom`
- `evan/now-fix-language`
- `evan/now-invite`
- `evan/now-panel-letters`
- `evan/now-reality`
- `evan/now-ui-pass`
- `evan/offline-novel`
- `evan/offline-optin`
- `evan/offline-push-row`
- `evan/offline-styles`
- `evan/onboarding`
- `evan/online-offline`
- `evan/pack-check`
- `evan/peek-phone`
- `evan/perf-chatroom`
- `evan/perf-large`
- `evan/perf-longchat`
- `evan/perf-round2`
- `evan/perf-swipe`
- `evan/polaroid-scroll`
- `evan/proactive-guard`
- `evan/progress-111`
- `evan/progress-1222`
- `evan/progress-1225`
- `evan/progress-131`
- `evan/progress-148-169`
- `evan/progress-180`
- `evan/progress-audit`
- `evan/progress-next`
- `evan/prompt-apps`
- `evan/prompt-audit`
- `evan/prompt-group`
- `evan/prompt-presets`
- `evan/prompt-proactive`
- `evan/prompt-story`
- `evan/prompt-weixin`
- `evan/qa-sweep`
- `evan/qa-sweep-2`
- `evan/real-world`
- `evan/real-world-tw`
- `evan/recall-after-history`
- `evan/recall-dedupe`
- `evan/recall-time`
- `evan/relationship-tone`
- `evan/remove-social-interact`
- `evan/reply-hold-fix`
- `evan/reply-quality`
- `evan/routine-active-chat`
- `evan/schedule-alive`
- `evan/schedule-batch`
- `evan/schedule-dream-wallet`
- `evan/schedule-now`
- `evan/schedule-sleep`
- `evan/schedule-transport`
- `evan/scroll-to-start`
- `evan/self-profile`
- `evan/settings-inner`
- `evan/settings-page`
- `evan/settings-usability`
- `evan/skip-summarized-raw`
- `evan/sleep-nag`
- `evan/small-tails`
- `evan/splash-diag`
- `evan/splash-diag-tap`
- `evan/st-worldbook`
- `evan/state-integrate`
- `evan/sticky-tz`
- `evan/story-resume`
- `evan/strategy-dream`
- `evan/style-emphasis`
- `evan/style-options`
- `evan/taiwan-phrasing`
- `evan/theme-var-audit`
- `evan/threads-app`
- `evan/time-awareness`
- `evan/tw-ci`
- `evan/tw-sweep`
- `evan/ui-apps-sweep`
- `evan/ui-art-character`
- `evan/ui-art-chatroom`
- `evan/ui-art-interview`
- `evan/ui-art-package`
- `evan/ui-core-sweep`
- `evan/ui-cp-cal`
- `evan/ui-sweep-2`
- `evan/ui-sweep-3`
- `evan/ui-sweep-4`
- `evan/ui-toggle-44`
- `evan/ui-wording-orange`
- `evan/ui3-docs`
- `evan/usage-display`
- `evan/user-quotes-lucid`
- `evan/verify-settings`
- `evan/viewport-offset-fix`
- `evan/wake-fix`
- `evan/wake-status`
- `evan/watch-together`
- `evan/wb-multidelete`
- `evan/wb-verify`
- `evan/weather-merge`
- `evan/weather-window`
- `evan/week-schedule`
- `evan/worldbook-docx`
- `evan/worldbook-editor`
- `evan/worldbook-read`
- `evan/worldbook-scenes`
- `evan/worldbuilder-fit`
- `evan/xiaofang-labels`
- `evan/zh-tw-sweep`
- `gpt/appearance-fix`
- `gpt/art-assets`
- `gpt/full-audit-1227`
- `gpt/long-run-1228`
- `gpt/long-run-2`
- `gpt/night-recheck`
- `gpt/recheck-3`
- `gpt/repeat-1228`
- `gpt/role-check`
- `gpt/story-script-art`
- `qa/float-first-use-ae31331`

</details>
