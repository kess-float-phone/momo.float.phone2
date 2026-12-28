# 02　記憶｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**4 項有失敗斷言，0 項懷疑。** 本檔另有 3 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/02-memory.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/02-memory.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

新版增測同一批有兩位角色要求確認記憶，兩筆都有保留。已完成的請求未列入。

## 可重現

<a id="case-M01"></a>

### M01　「好累」被當成同意接送的依據（高）

[lib/memory-stance.ts:88-91](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-stance.ts#L88-L91)、[lib/memory-proof.ts:130-149](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-proof.ts#L130-L149)

- **重現**　先互道早安，角色說「週五下班我去接你」，使用者答「好累」。用假摘要器附上這兩句，產生「小滿答應週五下班讓我去接」。執行真正的長期記憶整理流程。
- **目前**　長期庫存入了這句答應接送的推測。「好」也存入，「不要」則被擋住。
- **預期**　描述疲累沒有允諾，不能只憑第一個字當成同意。這條應留待核對。
- **失敗測試**　[M01 · 第 20 行](../../../tests/logic-1228/02-memory.test.ts#L20)

<a id="case-M02"></a>

### M02　查昨天的記憶漏掉第一小時（中）

[lib/memory-recall-query.ts:247-250](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-recall-query.ts#L247-L250)

- **重現**　紐約 2026/11/02 中午解析「昨天」，前一天為 25 小時。
- **目前**　範圍從 UTC 05:00 開始，漏掉當地 00:00 到 00:59。
- **預期**　從當地 11/01 零時即 UTC 04:00 開始。
- **失敗測試**　[M02 · 第 21 行](../../../tests/logic-1228/02-memory.test.ts#L21)

<a id="case-M03"></a>

### M03　三位數的天數只讀最後兩位（中）

[lib/memory-recall-query.ts:133](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-recall-query.ts#L133)、[lib/memory-recall-query.ts:209-212](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-recall-query.ts#L209-L212)

- **重現**　台北 2026/12/28 查「123天前」。
- **目前**　查到 23 天前附近，整段範圍沒有包含 123 天前。
- **預期**　識別完整數字。若不支援該長度，至少不要用尾數匹配錯誤日期。
- **失敗測試**　[M03 · 第 27 行](../../../tests/logic-1228/02-memory.test.ts#L27)

<a id="case-M04"></a>

### M04　非閏年的 2 月 29 日仍觸發三月附近的記憶（低）

[lib/memory-recall-query.ts:176-180](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-recall-query.ts#L176-L180)、[lib/memory-date-edit.ts:15-20](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/memory-date-edit.ts#L15-L20)

- **重現**　固定現在為 2026/01/01。對日期編輯器與召回器各輸入 2025-02-29。
- **目前**　編輯器認定無效，召回仍替 3 月 1 日附近建日期範圍。
- **預期**　不以不存在的日期提供召回加分。
- **失敗測試**　[M04 · 第 31 行](../../../tests/logic-1228/02-memory.test.ts#L31)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 測空白、0、負數、小數、千分位、全形、長句、表情、前後空白與換行對查詢原文的影響。 |
| 日期與時區 | 週一起算與跨年上月對照通過。M02 至 M04 見時區、三位數和閏日。 |
| 清單 | 查詢 0、1、6、7 則測過，未測清單開啟中刪除。 |
| 時機與競態 | 獨立新角色跑整理，未模擬分頁競寫及慢速回填。 |
| 條件 | M01 比較「好」「不要」「好累」。 |
| 金額與次數 | 檢查召回最多六則使用者訊息。未連計費服務。 |
| 一致性 | M04 比較手動改日期和召回判斷。未測刪角後雲端殘留。 |
| 可見範圍 | 查詢排除了已收回的文字。未用真實模型驗群聊。 |
| 失敗處理 | 模擬摘要器給出錯誤推測，驗證實際寫入的長期記憶。未模擬裝置滿載。 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✖ M01 好累不能作為答應接送的證據
✖ M02 跨夏令時的昨天，不能丟掉第一小時
✖ M03 123 天前不能當成 23 天前
✖ M04 非閏年的 2 月 29 日不能滑到三月替其他記憶加分
✔ control 允許和拒絕分開
✔ control 排除收回、跨年、週一及查詢上限
✔ control 同批兩位角色待確認，忽略已完成的請求
~~~

## 讀檔紀錄

本組 92 個檔案、18,263 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/memory-recall-query.ts`、`lib/memory-date-edit.ts`、`lib/memory-stance.ts`、`lib/memory-proof.ts`、`lib/memory-revise.ts`、`lib/memory-same-thing.ts`、`lib/memory-request-cards.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 560、日期與時區 297、清單 954、時機與競態 538、條件 2907、金額與次數 347、一致性 1262、可見範圍 372、失敗處理 558。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/memory-maintenance-scheduler.tsx` | 35 | 2 | 0 | 0 |
| `components/memory/calibrate-sheet.tsx` | 123 | 18 | 3 | 2 |
| `components/memory/context-range-row.tsx` | 79 | 1 | 0 | 0 |
| `components/memory/delete-restore-row.tsx` | 77 | 10 | 1 | 1 |
| `components/memory/deleted-character-memories.tsx` | 57 | 2 | 1 | 1 |
| `components/memory/embedding-api-row.tsx` | 96 | 8 | 0 | 0 |
| `components/memory/memory-api-panel.tsx` | 174 | 39 | 4 | 1 |
| `components/memory/memory-bank-page.tsx` | 2542 | 496 | 23 | 16 |
| `components/memory/memory-cognition-panel.tsx` | 293 | 44 | 6 | 2 |
| `components/memory/memory-import-row.tsx` | 187 | 29 | 2 | 2 |
| `components/memory/memory-room-grid.tsx` | 60 | 4 | 0 | 0 |
| `components/memory/memory-search-input.tsx` | 61 | 6 | 0 | 0 |
| `components/memory/memory-sticker.tsx` | 38 | 13 | 0 | 0 |
| `components/memory/memory-timeline.tsx` | 733 | 122 | 0 | 0 |
| `components/memory/memory-usage-sheet.tsx` | 272 | 58 | 6 | 3 |
| `components/memory/remember-now-row.tsx` | 47 | 5 | 0 | 0 |
| `components/memory/rescore-row.tsx` | 112 | 14 | 2 | 1 |
| `components/memory/revise-row.tsx` | 87 | 13 | 1 | 1 |
| `components/memory/skipped-row.tsx` | 69 | 4 | 1 | 1 |
| `components/memory/summarize-card.tsx` | 297 | 77 | 0 | 0 |
| `components/memory/summary-tier-row.tsx` | 54 | 7 | 0 | 0 |
| `components/memory/text-merge-row.tsx` | 100 | 9 | 1 | 1 |
| `components/memory/unbox-row.tsx` | 106 | 11 | 2 | 1 |
| `components/memory/unproven-row.tsx` | 74 | 8 | 1 | 1 |
| `components/memory/use-tab-scroll.ts` | 23 | 5 | 0 | 0 |
| `lib/changed-messages.ts` | 91 | 27 | 0 | 1 |
| `lib/context-range.ts` | 81 | 15 | 0 | 0 |
| `lib/core-memory-builder.ts` | 303 | 73 | 12 | 1 |
| `lib/core-memory-versions.ts` | 65 | 16 | 0 | 0 |
| `lib/cross-app-timeline.ts` | 224 | 58 | 0 | 5 |
| `lib/date-anchors.ts` | 83 | 33 | 0 | 0 |
| `lib/embedding-cache.ts` | 104 | 14 | 0 | 0 |
| `lib/embedding-cooldown.ts` | 87 | 15 | 0 | 2 |
| `lib/embedding-setup.ts` | 73 | 15 | 0 | 1 |
| `lib/forget-with-messages.ts` | 30 | 2 | 5 | 0 |
| `lib/memory-api-slots.ts` | 74 | 22 | 0 | 1 |
| `lib/memory-backoff.ts` | 68 | 14 | 0 | 1 |
| `lib/memory-box-runner.ts` | 103 | 27 | 9 | 1 |
| `lib/memory-boxes.ts` | 308 | 105 | 0 | 0 |
| `lib/memory-busy.ts` | 29 | 7 | 0 | 0 |
| `lib/memory-calibration.ts` | 72 | 10 | 0 | 1 |
| `lib/memory-cognition.ts` | 478 | 149 | 15 | 1 |
| `lib/memory-consolidation.ts` | 103 | 20 | 3 | 0 |
| `lib/memory-date-edit.ts` | 86 | 29 | 0 | 0 |
| `lib/memory-delete-backup.ts` | 85 | 12 | 5 | 2 |
| `lib/memory-digest.ts` | 770 | 206 | 20 | 9 |
| `lib/memory-dynamics.ts` | 80 | 15 | 0 | 2 |
| `lib/memory-embedding.ts` | 403 | 74 | 15 | 4 |
| `lib/memory-entity-recall.ts` | 238 | 50 | 0 | 0 |
| `lib/memory-event-continuation.ts` | 358 | 90 | 0 | 1 |
| `lib/memory-event-time.ts` | 114 | 25 | 0 | 1 |
| `lib/memory-import-runner.ts` | 68 | 9 | 4 | 0 |
| `lib/memory-import.ts` | 272 | 62 | 6 | 4 |
| `lib/memory-injector.ts` | 212 | 60 | 0 | 2 |
| `lib/memory-link-backfill.ts` | 153 | 27 | 1 | 2 |
| `lib/memory-links.ts` | 560 | 104 | 0 | 10 |
| `lib/memory-maintenance.ts` | 53 | 9 | 2 | 1 |
| `lib/memory-mood-context.ts` | 53 | 18 | 0 | 0 |
| `lib/memory-patch.ts` | 56 | 23 | 1 | 0 |
| `lib/memory-pending.ts` | 36 | 6 | 0 | 0 |
| `lib/memory-people.ts` | 25 | 4 | 0 | 0 |
| `lib/memory-proof-runner.ts` | 18 | 7 | 2 | 1 |
| `lib/memory-proof.ts` | 274 | 146 | 1 | 2 |
| `lib/memory-recall-query.ts` | 315 | 97 | 0 | 0 |
| `lib/memory-recall-trace.ts` | 96 | 24 | 0 | 1 |
| `lib/memory-request-cards.ts` | 6 | 2 | 0 | 0 |
| `lib/memory-rerank.ts` | 145 | 40 | 2 | 1 |
| `lib/memory-rescore-runner.ts` | 48 | 4 | 4 | 0 |
| `lib/memory-rescore.ts` | 197 | 52 | 6 | 2 |
| `lib/memory-revise-runner.ts` | 69 | 21 | 11 | 1 |
| `lib/memory-revise.ts` | 286 | 62 | 2 | 1 |
| `lib/memory-rooms.ts` | 361 | 72 | 0 | 0 |
| `lib/memory-same-thing.ts` | 257 | 117 | 0 | 0 |
| `lib/memory-scoring.ts` | 722 | 242 | 0 | 1 |
| `lib/memory-service.ts` | 368 | 92 | 7 | 3 |
| `lib/memory-stance.ts` | 115 | 40 | 0 | 0 |
| `lib/memory-storage.ts` | 632 | 123 | 42 | 10 |
| `lib/memory-stuck.ts` | 103 | 23 | 0 | 1 |
| `lib/memory-summarizer.ts` | 868 | 247 | 26 | 12 |
| `lib/memory-summary-status.ts` | 168 | 33 | 0 | 0 |
| `lib/memory-temperament.ts` | 41 | 20 | 0 | 0 |
| `lib/memory-text-dedupe.ts` | 221 | 45 | 2 | 1 |
| `lib/memory-text-merge-runner.ts` | 32 | 8 | 4 | 1 |
| `lib/memory-time-anchor.ts` | 110 | 13 | 0 | 1 |
| `lib/memory-timeline-text.ts` | 51 | 17 | 0 | 0 |
| `lib/memory-types.ts` | 418 | 3 | 0 | 0 |
| `lib/memory-unbox-runner.ts` | 64 | 14 | 10 | 1 |
| `lib/memory-unbox.ts` | 135 | 21 | 6 | 1 |
| `lib/memory-usage-log.ts` | 131 | 27 | 0 | 3 |
| `lib/mood-tracker.ts` | 135 | 38 | 2 | 3 |
| `lib/round-summary.ts` | 67 | 6 | 0 | 0 |
| `lib/summary-api-first.ts` | 16 | 4 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（50 個，另按所屬組別查核）</summary>

- `components/chat/room-sheet.tsx`
- `components/settings/aux-api-picker-dialog.tsx`
- `components/settings/number-field.tsx`
- `components/ui/form.tsx`
- `components/ui/modal.tsx`
- `components/ui/own-css.tsx`
- `components/ui/primitives.tsx`
- `lib/api-helpers.ts`
- `lib/auto-api-pause.ts`
- `lib/character-delete.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/chat-alive.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-line-notes.ts`
- `lib/chat-storage.ts`
- `lib/chat-tag-display.ts`
- `lib/custom-sticker-storage.ts`
- `lib/dismissed-undo.ts`
- `lib/dwelling-storage.ts`
- `lib/gone.ts`
- `lib/group-topic-share.ts`
- `lib/hidden-blocks.ts`
- `lib/idb-open.ts`
- `lib/internal-capability-storage.ts`
- `lib/kv-db.ts`
- `lib/late-messages.ts`
- `lib/letter-post.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/model-wrap.ts`
- `lib/moments-comment-threading.ts`
- `lib/now-moment.ts`
- `lib/plain-error.ts`
- `lib/plain-talk.ts`
- `lib/prompt-time.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/sticker-data.ts`
- `lib/storage-health.ts`
- `lib/token-counter.ts`
- `lib/tool-executor.ts`
- `lib/ui-accent-colors.ts`
- `lib/user-macro.ts`
- `lib/user-pronouns.ts`
- `lib/worldbook-groups.ts`
- `lib/worldbook-scenes.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
