# 記憶引擎：現在怎麼運作

取代 `memory-gate.md`、`memory-proof.md`（已刪）。為什麼改成這樣、改之前的樣子在 `memory-audit.md`。

## 原則

- 意思由模型判斷，只在整理那一次判斷，寫在同一份回覆裡。程式不比字、不猜意思。
- 程式只查事實：原話在不在、是誰說的、現在還看不看得到、代號指的那條存不存在。
- 一件事現在怎樣了只有一份：`metadata.state`（還在等、做完、取消、後來變了）。核心、常駐認知、約定、便利貼、聊天都讀它，不各自再判一次。
- 使用者手動加的、改過的：字句不動，狀態照新的原話更新。
- 過敏、身體狀況、不要提的不能漏；分不清楚時照「有」處理。
- 案例過不了就改架構，禁止加關鍵字或特例。

## 流程

1. **整理**（`memory-summarizer.ts`，一次 API）：送出對話、相關舊記憶（代號 M1…）。每條回：內容、原話和代號（`proof`）、跟哪條舊的有關（`old`）、照抄舊的一小段核對代號（`was`）、怎麼了（`act`：same／related／update／done／cancelled）、舊的那條裡沒變的其他事（`rest`）、還在不在等（`open`）、是不是安全的事（`keep`）。
2. **查事實**（`memory-proof.ts` `checkFacts`）：說是使用者講的，要真的有那句、真的是本人發的。對不上的放進「沒存進去的」，下次搭整理重寫一次。過敏和不要提的先存，標「不太確定」。
3. **存**：一條寫了好幾件、只變一件時，只換那件（`rest`）；模型沒交代其他的，原文不動，後面接「裡面有一部分後來變了」。每次改之前留底。
4. **收回**（`memory-revise.ts`、`memory-state.ts`）：說「好了」「取消了」那句收回或刪掉，原本那條照改之前的還原（`undoChange`、`reopen`）。
5. **核心、常駐認知、消化**（`core-memory-builder.ts`、`memory-cognition.ts`、`memory-digest.ts`，兩次 API）：消化該做的時候搭常駐認知那一次。要拆回兩次：`memory-digest.ts` 的 `DIGEST_RIDES` 改成 `false`。
6. **送出**：【一定要記得】、【還有哪些約定】、【最近更正、取消的】每次從長期記憶現算，不另存。過敏、身體狀況、不要提的、約定、更正附當時整句原話（`memory-said.ts`）：改過的用現在的字，收回、不在場、超過 60 字、同一句裡有別件事已經變了的不附；全部合計最多 800 字。群聊和訪談一律不附原話，私密的先濾掉（`memory-private-scale.ts`）。
7. **想起來**（`memory-scoring.ts`）：同分時重要的先，再看事情哪天發生，再看編號。

## 整理的提示詞（`memory-prompts.ts`）

存著的那份跟歷代內建版逐份比。舊版、只差幾個字的換成現在內建的，原本那份留在設定裡、可以換回；自己寫的不動，新格式接在後面。**改內建提示詞時：把換下來的加進 `memory-prompt-history.ts`，`PROMPTS_ROUND` 加一。**

## 還在看字的地方，和為什麼留

| 在哪 | 看什麼 | 為什麼留 |
|---|---|---|
| `core-safety.ts`、`memory-proof.ts` `isSafety` | 過敏、不要提的說法 | 以前存的沒有 `keep` 標記。只會多列，不會拿掉任何東西 |
| `memory-private-scale.ts` | 私密的說法 | 群聊送出前的最後一道，只影響帶不帶，不改存著的 |
| `her-corrections.ts` | 剛說「取消了」「不是」的那幾句 | 還沒輪到整理的空檔，只在送出時接一句提醒，不改記憶 |
| `memory-duplicates.ts`、`memory-text-dedupe.ts`、`memory-scoring.ts` | 兩條的日期、數量、人一不一樣 | 只用來**不要**併錯；併之前留底 |
| `memory-summarizer.ts` `aboutSame` | 有沒有講到同一樣東西 | 模型沒附舊記憶原文時的備援。對不上就不蓋掉舊的 |
| `group-topic-share.ts` | 話題跟成員自己記的像不像 | 群聊收話題時不再多記一條；還在等的約定不算記過 |
| `interview-magazine-engine.ts` | 訪談摘要跟原稿對不對得上 | 訪談自己的校對，不寫進判斷 |

## 擋不住的

同一個人說的話被讀反（不怕寫成怕、不要寫成要）、引用本人原話卻換了主詞、玩笑沒標成玩笑。原話會附在後面送給模型自己對，之後糾正也會換掉。`tests/memory/memory-rebuild.test.ts` 有一條照實列著這幾種。

## 測試

`memory-replay`（真模型那 11 份回覆離線重放）、`memory-rebuild`（三組題目、收回、手動約定、反例）、`digest-ride`、`memory-prompts`、`memory-tiebreak`、`memory-exam`。真模型只由負責人在「設定 › 進階與關於 › 記憶測驗」自己按。
