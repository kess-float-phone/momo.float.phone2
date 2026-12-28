# 05　日曆與行程｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，1 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/05-calendar.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/05-calendar.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-D01"></a>

### D01　行程表情遺失膚色及職業（低）

[lib/calendar-utils.ts:27-35](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/calendar-utils.ts#L27-L35)、[lib/calendar-storage.ts:230](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/calendar-storage.ts#L230)

- **重現**　用 👩🏽‍⚕️ 當行程表情。
- **目前**　只剩 👩。
- **預期**　保留一整個表情序列。
- **失敗測試**　[D01 · 第 15 行](../../../tests/logic-1228/05-calendar.test.ts#L15)

<a id="case-D02"></a>

### D02　詳情上限切壞表情（低）

[lib/calendar-storage.ts:237](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/calendar-storage.ts#L237)

- **重現**　寫入 79 個 a 和一個 🙂，重讀行程。
- **目前**　尾端是單獨的 UTF-16 高代理碼，字串未通過 isWellFormed。
- **預期**　保留完整字元或捨棄整顆表情。
- **失敗測試**　[D02 · 第 16 行](../../../tests/logic-1228/05-calendar.test.ts#L16)

## 懷疑

- lib/calendar-storage.ts:200-210、234-237 在標題與地點相同時，清空 detail 可能被舊值補回。未確定產品是否提供清除入口。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 時間不合法值、前後空白、表情與長文 |
| 日期與時區 | 週日回週一、跨年、2/29 跨月、非閏年、午夜；時區未實跑 |
| 清單 | 空、單項寫入重讀；未壓測整週量 |
| 時機與競態 | 寫入重開讀取，未重現跨頁競態 |
| 條件 | 開始分鐘含、結束分鐘不含正確 |
| 金額與次數 | 月天數與 80 字元限制 |
| 一致性 | 比較原文及重讀 |
| 可見範圍 | 本機使用者，跨角色未實跑 |
| 失敗處理 | 格式錯誤時間回傳 null |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 跨年、週一、閏年、空清單、時段邊界
✖ D01 事項保留含膚色的完整職業表情
✖ D02 詳情長度剛好截在表情中間時，不存孤立代理碼
~~~

## 讀檔紀錄

本組 30 個檔案、5,956 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/calendar-storage.ts`、`lib/calendar-utils.ts`、`lib/calendar-month.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 146、日期與時區 430、清單 255、時機與競態 62、條件 925、金額與次數 32、一致性 326、可見範圍 377、失敗處理 164。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/calendar-app.tsx` | 1083 | 165 | 3 | 0 |
| `components/calendar/batch-dialog.tsx` | 104 | 32 | 1 | 0 |
| `components/calendar/calendar-dialog.tsx` | 99 | 19 | 0 | 0 |
| `components/calendar/detail-page.tsx` | 466 | 75 | 0 | 0 |
| `components/calendar/event-edit-modal.tsx` | 228 | 16 | 0 | 0 |
| `components/calendar/event-icon.tsx` | 38 | 1 | 0 | 0 |
| `components/calendar/month-page.tsx` | 370 | 77 | 0 | 0 |
| `components/chat/auto-schedule-section.tsx` | 95 | 17 | 0 | 0 |
| `lib/auto-schedule-scheduler.tsx` | 17 | 0 | 0 | 0 |
| `lib/auto-schedule.ts` | 137 | 40 | 1 | 3 |
| `lib/calendar-auto-attempt.ts` | 27 | 4 | 0 | 1 |
| `lib/calendar-batch.ts` | 390 | 90 | 3 | 1 |
| `lib/calendar-engine.ts` | 766 | 157 | 10 | 5 |
| `lib/calendar-layout.ts` | 77 | 6 | 0 | 0 |
| `lib/calendar-month.ts` | 59 | 6 | 0 | 0 |
| `lib/calendar-storage.ts` | 503 | 124 | 0 | 2 |
| `lib/calendar-types.ts` | 46 | 0 | 0 | 0 |
| `lib/calendar-utils.ts` | 159 | 29 | 0 | 0 |
| `lib/character-time.ts` | 221 | 33 | 0 | 4 |
| `lib/lunar.ts` | 111 | 30 | 0 | 2 |
| `lib/plan-cooldown.ts` | 114 | 48 | 0 | 1 |
| `lib/plan-wakes.ts` | 85 | 19 | 0 | 0 |
| `lib/prompt-time.ts` | 109 | 17 | 0 | 0 |
| `lib/schedule-changes.ts` | 71 | 36 | 0 | 1 |
| `lib/schedule-now.ts` | 92 | 38 | 0 | 0 |
| `lib/schedule-relations.ts` | 146 | 68 | 0 | 0 |
| `lib/schedule-threads.ts` | 51 | 13 | 0 | 1 |
| `lib/schedule-user-plan.ts` | 97 | 21 | 0 | 2 |
| `lib/spoken-time.ts` | 46 | 40 | 0 | 0 |
| `lib/taiwan-holidays.ts` | 149 | 8 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（53 個，另按所屬組別查核）</summary>

- `components/chat/char-goals-section.tsx`
- `components/chat/char-routine-section.tsx`
- `components/chat/char-wallet-section.tsx`
- `components/settings/user-identity.tsx`
- `components/ui/css-scheme-picker.tsx`
- `components/ui/error-text.tsx`
- `components/ui/form.tsx`
- `components/ui/primitives.tsx`
- `components/ui/session-custom-css.tsx`
- `lib/auto-api-pause.ts`
- `lib/char-goals.ts`
- `lib/char-routine.ts`
- `lib/char-wallet.ts`
- `lib/character-deeplink.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/character-world-storage.ts`
- `lib/chat-engine.ts`
- `lib/chat-info-return.ts`
- `lib/chat-storage.ts`
- `lib/css-examples.ts`
- `lib/custom-app-storage.ts`
- `lib/custom-sticker-storage.ts`
- `lib/generation-journal.ts`
- `lib/generation-runs.ts`
- `lib/gone.ts`
- `lib/kv-db.ts`
- `lib/letter-post.ts`
- `lib/llm-cut.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/mascot-events.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-usage-log.ts`
- `lib/menstrual-storage.ts`
- `lib/next-paint.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/era.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/types.ts`
- `lib/rested-topics.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/timed-wake-storage.ts`
- `lib/use-generation-running.ts`
- `lib/use-visible-timer.ts`
- `lib/user-macro.ts`
- `lib/who-does-what.ts`
- `lib/world-setting-priority.ts`
- `lib/worldbook-groups.ts`
- `lib/worldbook-scenes.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
