# 全專案健康檢查總表（2027-01-01）

基準是 main `fd16a592`，程式一行沒改。**證實**＝看過程式、跑過或數過；**推測**＝只從寫法推論，沒有重現。行數和處數來自靜態搜尋，是估計值，動手前要重算。

**結論：最該先處理的是提示詞。** 出廠原文是舊的，每次送出前才補成新的，所以設定頁看到的字和真的送出去的不一樣。記憶已在重整。其他多半是同一件事寫了好幾份，可以一塊一塊收。

## 一、總表（照建議先後）

| 順序 | 風險 | 哪一塊 | 問題 | 怎麼改 | 改了能少掉 |
|---|---|---|---|---|---|
| 1 | 高 | 關卡 | 證實：`npm run check:weixin` 在 main 一跑就停：假資料庫沒有 `vnDb.sessions` 這類屬性，`mergingTable` 收到空值（`lib/vn-storage.ts` 129，`lib/map-storage.ts` 112 也會），CI 也沒跑它。型別錯誤 10 個，其中 1 個是新的（`tests/memory/schedule-together.test.ts` 140） | **#509 已合併完成** | 1 支失效的驗收、10 個型別錯 |
| 2 | 高 | 關卡 | 證實：`.github/workflows/apply-tc.yml` 看到 `float-tc.zip` 就解壓覆蓋整個 repo 並推回去，是一次性的舊工具 | **#509 已合併完成** | 1 條繞過檢查的寫入路 |
| 3 | 高 | 提示詞 | 證實：`prompt-wording.ts` 約 180 條「舊換新」，九成以上的舊字還在出廠原文裡。送出前至少六道改寫，靠整行一字不差，改一個字就可能無聲失效 | **#509 已合併，可依序排程**，要靠它的提示詞比對來擋。新字寫回出廠原文；認舊版存檔用的字表要留；設定頁和送出走同一個函式 | 出廠原文不再需要補丁、各入口各排一次的改寫順序。認舊版的字表還要留，所以少掉的比條數少 |
| 4 | 高 | 記憶 | 見 #510 的 `docs/memory-audit.md` 和 `docs/memory-engine.md`，已於 #510 完成合併，這裡不重做 | 照該報告 | 照該報告 |
| 5 | 中 | API | 證實：App 端送出有四套（聊天、`simpleLLMCall`、工坊、AI 助手），微信雲端另有自己的一套（`supabase/functions/weixin-assistant/index.ts`）。AI 助手和工坊預設的原生工具模式走聊天那套，保護都在；缺的是文字模式和不收串流時的備援：AI 助手（`mascot-engine.ts` 556、777、862）沒有「存不進手機就不送」、取樣參數被拒時重送、正在寫的登記，工坊（`qa-agent-engine.ts` 129、424、835）只缺第一項。工坊的連線測試（`qa-agent-tools.ts` 130）也是直接送。推測：AI 助手在這兩種情況下可能被自動重新整理打斷 | 這幾處改接 `lib/llm-http.ts`，送出前檢查收進同一處 | 2 份相同的串流解析、4 處直接送出、沒人用的 `serverProxy` |
| 6 | 高 | API | 證實：讀模型 JSON 至少七套，同 10 種回覆結果不同（見第三節）。讀不出來就是白花一次 | **現在不能直接換成 `lib/llm-json.ts`**：它會把寫到一半的回覆補成完整的，棲所會用殘缺的房子蓋掉舊的，作息會存成錯的班表，記憶會丟事實。先讓共用版能選「寫到一半就算失敗」（含思考沒寫完就停）並補測試，再接棲所、作息；記憶照 #510 | 2 套起 |
| 7 | 高 | 提示詞 | 證實：私聊和群聊各有一份約 630 行的組裝，再加兩份短期記憶；相同的段落最長約 60 行（算法見第七節） | 抽共同段落。大改，先寫架構並由沒參與的新工作階段看過（#510 已合併，可依序排程） | 約 140 行起 |
| 8 | 中 | 提示詞 | 證實：「對方沒回」的追問標記寫了 4 份（`chat-engine.ts` 2、`follow-up-service.ts`、`push-bailout-client.ts`） | 收成一個函式 | 3 份 |
| 9 | 中 | 排程 | 證實：約 18 個各自獨立的定時，「全部暫停」靠約 25 處各自記得檢查；失敗後等多久有四套。沒找到現在漏檢查的。推測：之後新功能容易漏 | 一個登記入口統一管暫停和退避，各功能只交間隔和要做的事 | 約 25 處檢查、3 套退避 |
| 10 | 低 | 資料 | 證實：開資料庫有三種寫法，工坊、AI 助手的對話庫用固定版本開。還原時庫不存在就從第 1 版建、不缺東西就不升版（`lib/data-management/idb.ts` 的 `ensureStores`），所以正常還原不會打不開，只剩寫法重複 | 改到那塊時順手換成 `lib/idb-open.ts` | 3 份以上開庫程式 |
| 11 | 中 | 資料 | 證實：伺服器端連 Supabase 的設定讀取 7 份、標頭 6 份、重試 3 份，共用檔 `lib/server/supabase-rest.ts` 已存在 | 改用共用檔 | 約 13 份 |
| 12 | 中 | 測試 | 證實：102 個測試會讀原始碼文字，其中 7 個以比對字串為主，改寫法就紅。約 125 個檔名按批次取，看不出守什麼 | 改到哪塊就把那塊換成測行為、檔名改成功能名 | 7 個脆弱測試 |
| 13 | 中 | 介面 | 證實：約 59 個檔自己寫彈窗、51 處系統提示框、449 處舊字級例外 | 照 PR #506 的覆蓋清單一區一區換成共用元件 | 例外清單逐步歸零 |
| 14 | 低 | 介面 | 靜態搜尋找不到使用處的樣式約 9,930 行，查手機占 4,523；抽查 10 個都沒人用 | 分檔刪，每檔量畫面，並確認美化包沒用到 | 約 9,900 行 |
| 15 | 低 | 全部 | 找不到使用處：2 個整檔、109 個匯出、2 個套件（`d3-delaunay`、`dompurify`） | 逐項確認後刪 | 同左 |
| 16 | 低 | 共用小工具 | 證實：`cleanText` 內容相同的有 24 份，`blobToDataUrl` 同名 12 個，`dataUrlToBlob` 同名 9 個 | 改到那塊時順手收 | 約 40 份 |
| 17 | 低 | 介面 | 證實：語音和視訊通話畫面有好幾段相同，最長約 40 到 80 行 | 禁改區，負責人同意才動 | 約 90 行起 |

第 1、2 項由 #509 完成合併，第 4 項已於 #510 完成合併；第 3、7、8 項都動提示詞核心，後續排程時同時只能一條線。第 5、6、9、10、11 項互不相干，可以平行。

## 二、誰負責什麼（第三步的架構地圖用）

| 塊 | 負責的檔案 | 誰在用 |
|---|---|---|
| 提示詞 | `lib/builtin-preset.ts` 出廠原文；`lib/llm-prompt-assembler.ts` 組裝；`lib/short-term-assembler.ts` 短期記憶；`lib/preset-current.ts`、`prompt-once`、`prompt-fold`、`prompt-slim`、`prompt-wording`、`tone-rule` 送出前改寫 | 私聊、群聊、劇情、小紅書、日曆、冒險、攻略本、微信雲端 |
| 聊天 | `lib/chat-engine.ts`、`lib/group-chat-engine.ts`、`lib/tool-executor.ts` | 聊天室、主動訊息、通話 |
| 記憶 | `lib/memory-*.ts`（74 檔，重整中） | 所有會想起往事的入口 |
| API | `lib/llm-http.ts` 送出；`lib/llm-provider-adapter.ts` 各家格式；`lib/api-helpers.ts` 單次呼叫（約 30 檔在用）；`lib/llm-json.ts` 讀 JSON | 全部 |
| 排程 | `lib/follow-up-service.ts` 聊天類；`lib/bg-timer.ts` 計時；`components/main-app.tsx`、`components/desktop-shell.tsx` 掛載；其餘功能各自一支 | 主動訊息、朋友圈、手記、現實世界、備份等 |
| 資料 | `lib/kv-db.ts`、`lib/durable-table.ts`、`lib/idb-open.ts`；`lib/data-management/modules.ts` 是備份清單唯一來源；`lib/cloud-backup/` | 全部。約 21 個資料庫，沒找到漏備份的 |
| 介面 | `styles/tokens.css`、`components/ui/`；規範在 `.claude/skills/float-ui-check/SKILL.md` | 全部 |
| 雲端函式 | `supabase/` 原始碼，`public/` 是建置產物（`npm run check:push` 通過） | 離線推送、微信、LINE |

## 三、讀 JSON 的實測

同樣 10 種回覆，✓ 是讀得出來。

| 誰 | 乾淨 | 程式碼框 | 前後有說明 | 思考裡有大括號 | 結尾多逗號 | 多一個括號 | 字串裡換行 | 全形標點 | 彎引號當框 | 寫到一半停 |
|---|---|---|---|---|---|---|---|---|---|---|
| 共用 `llm-json` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ |
| 查手機 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 冒險 | ✓ | ✓ | ✓ | ✗ | ✓ | ✗ | ✓ | ✓ | ✗ | ✓ |
| 棲所 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| 記憶 | ✓ | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ |
| 共創工具（只測嚴格那段，後面另有寬鬆備援） | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ |
| 作息 | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

「寫到一半停」打 ✓ 不代表比較好：會覆蓋舊資料的地方，讀不出來才安全。共用版還不會讀全形標點，和「寫到一半就算失敗」的選項一起補，再讓別人接。

## 四、過期的文件

| 文件 | 狀況 | 建議 |
|---|---|---|
| `docs/evan-progress.md` | 約 790 KB、465 段；63 個標題還寫著未上線或等決定，很多早已上線；引用的檔案有 16 個不存在 | 封存，留一頁現況 |
| `docs/handoff-1231.md`、`docs/prompt-audit.md` | 被後來的版本取代 | 封存 |
| `docs/memory-gate.md`、`docs/memory-proof.md` | 說的是重整要拿掉的機制 | 記憶重整合併時一起刪 |
| `docs/memory-group-pending.md`、`docs/memory-outside-writes.md`、`docs/notice-bar-over-chat-room.md` | 事情已做完或決定不做 | 決定移進決策紀錄後封存 |
| `docs/gpt-redesign.md` 和同名資料夾 | 字級、間距和現行標準不同。`docs/` 有 455 張圖（這裡 432、`docs/ui-from-art/` 23），整個 `docs/` 約 62 MB | 封存文字，圖移出 main；`public/fonts/atelier/README.md` 有連到這裡，要一起改 |
| `docs/slim-talk/`（8 份）、`docs/ui-from-art/` | 合併前後的對照和舊設計圖，事情已做完 | 封存 |
| `README.md`、`docs/verify-setup.md`、`docs/weixin-cloud-assistant.md`、`docs/resource-hub.md`、`docs/qa-app-design-research.md`、`docs/工坊-验收报告.md` | 原作者簡體版；`resource-hub.md` 引用不存在的腳本 | README 第三步重寫，其餘逐份決定 |
| Supabase 的 SQL | 約 20 張表在合併版和單獨版各定義一次；個人推送那份有兩個一字不差的檔 | 留一份來源，其餘產生 |
| 舊 PR | 開著的有 #220 到 #279 之間 20 個、#310、#396 | 逐個確認後關閉，這次沒動 |

## 五、互相衝突的舊決定

附檔那張表已列的不重複，下面是另外找到的。前三項建議以 2027-01-01 的調整為準。

| 舊的寫法 | 跟什麼衝突 | 建議 |
|---|---|---|
| `CLAUDE.md`：同時只有一方主責寫入 | 不相干的功能可以平行 | 改成同一核心一條線 |
| `CLAUDE.md`、介面規範第 7 節：小改動湊一批上線；過了就上線 | 測過就上、互不等，且合併前要過完整檢查 | 刪舊句，以 GitHub 檢查為準 |
| `CLAUDE.md`：每小段更新進度檔 | 進度和報告直接寫在 PR 上 | 刪舊句 |
| 記憶審查報告原本寫：手動加的、改過的完全不動 | 附檔：字句保留，有新證據時狀態要能更新 | **已對齊**，#510 改成「字句不動，狀態照新的原話更新」 |
| 附檔、#509：要另一個帳號同意才能合併 | 負責人 2027-01-01 23:35：一般修改過 check-all 就上；改既有測試答案、降低標準、改驗收程式、記憶重整，由沒參與的新工作階段覆核 | 以 23:35 的為準，#509 的文件和檢查要跟著改 |
| README 寫 Node 20 或 22，`tw-check` 用 22，`ui-check` 用 24 | 測試在 22 會有假紅 | 全部統一 24 |
| `CLAUDE.md`：圖片不進 main | `docs/` 現有 455 張 | 見第四節 |

## 六、沒驗證的

沒跑全套測試、四個時區、打包、介面檢查、真模型、真機、真雲端。#505、#506 在盤點時還沒合併，不在範圍內。文件和測試資料裡不合隱私規定的字另外處理，細節不寫在這裡。

## 七、怎麼重算

都在 repo 根目錄跑，工具裝在 repo 外面，不加進套件。

- **第 7、17 項，相同段落**：`npx jscpd lib components app`。行數含空行和註解；去掉之後，組裝最長 54、32、23 行，短期記憶 29 行，通話畫面 43、27、23 行。「能少掉」用去掉後的數字加總。
- **第 12 項，讀原始碼的測試**：`git grep -lE 'readFileSync\([^)]*\.(tsx?|css)' -- tests`，102 個。以比對字串為主的 7 個是 `dream-opening`、`type-weight`、`first-char`、`reasoning-switch`、`story-meet`、`calendar-alive`、`design-five`。
- **第 14 項，沒人用的樣式**：取出 `styles/` 每個帶連字號的 class，整個字在 `lib`、`components`、`app`、`public`、`custom-apps`、`data`、`supabase`、`tools`、`scripts` 都找不到，也不符合任何「前綴加變數」的拼法，才算沒人用；一條規則的每個選擇器都含這種 class 才計入行數。`mascot` 和省電模式的樣式檔沒算。
- **第 15 項，沒人用的程式**：`npx knip`，入口要設成 `app` 的頁面和路由、`middleware.ts`、`scripts`、`tools`、`supabase/functions`、`custom-apps`，並開 `ignoreExportsUsedInFile`。2 個整檔是 `lib/server/shortcut-continuation.ts`、`components/settings/prompt-modal.tsx`。
