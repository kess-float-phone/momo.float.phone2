# 19　夢境劇場｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 3 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/19-dreams.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/19-dreams.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

含 dream-edit.test.ts。DR1/2 是函式層模擬持有相同舊版本，DR3 固定時鐘。

## 可重現

<a id="case-DR1"></a>

### DR1　刪掉的夢被舊編輯復活（中）

[lib/dream-story.ts:118-139](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/dream-story.ts#L118-L139)

- **重現**　先存後刪，另一份舊物件修改第 1 段。
- **目前**　整場夢再次出現在清單。
- **預期**　舊編輯應被拒絕或要求確認另存。
- **失敗測試**　[DR1 · 第 8 行](../../../tests/logic-1228/19-dreams.test.ts#L8)

<a id="case-DR2"></a>

### DR2　不同段落互蓋（中）

[lib/dream-story.ts:126-135](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/dream-story.ts#L126-L135)

- **重現**　用同個初始版本先改甲段再改乙段。
- **目前**　甲段退回舊文字。
- **預期**　保留甲段或攔截版本衝突。
- **失敗測試**　[DR2 · 第 13 行](../../../tests/logic-1228/19-dreams.test.ts#L13)

<a id="case-DR3"></a>

### DR3　同時間的第 61 個閱讀位置直接丟失（低）

[lib/dream-read-position.ts:18-31](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/dream-read-position.ts#L18-L31)

- **重現**　固定毫秒，依序記錄 61 場，最後一筆 ratio=0.5。
- **目前**　最後一筆讀回預設 0。
- **預期**　時間相同優先保留新存的。
- **失敗測試**　[DR3 · 第 17 行](../../../tests/logic-1228/19-dreams.test.ts#L17)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、修改兩段 |
| 日期與時區 | 固定時間戳 |
| 清單 | 同分、60 與 61、刪當前 |
| 時機與競態 | 同份舊物件交錯寫入，模擬雙頁 |
| 條件 | 編輯索引及斷點 |
| 金額與次數 | 位置上限 |
| 一致性 | 重讀段落 |
| 可見範圍 | 已刪內容回來，未測跨角 |
| 失敗處理 | 空白編輯與斷點保留 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 編輯夢的一段：之後的生成以改過的為準
✔ 編輯被切斷的那段：斷點保留，接著寫從改過的結尾接
✔ 介面：長按／右鍵開選單 → 編輯 → 儲存；按鈕 44px
✖ DR1 另一頁刪掉後，舊編輯不應復活整場夢
✖ DR2 兩頁改不同段，不能把先存那段還原
✖ DR3 閱讀位置同毫秒滿 60 筆要保留新存的第 61 筆
~~~

## 讀檔紀錄

本組 8 個檔案、2,102 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/dream-story.ts`、`lib/dream-read-position.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 80、日期與時區 13、清單 97、時機與競態 73、條件 400、金額與次數 22、一致性 134、可見範圍 25、失敗處理 52。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/dreams/dream-theatre.tsx` | 259 | 52 | 1 | 1 |
| `components/dreams/dream-writer.tsx` | 367 | 84 | 1 | 2 |
| `components/dreams/dreams-app.tsx` | 130 | 18 | 0 | 2 |
| `lib/dream-read-position.ts` | 43 | 13 | 0 | 2 |
| `lib/dream-story.ts` | 475 | 124 | 2 | 3 |
| `lib/dream-theatre.ts` | 525 | 149 | 4 | 5 |
| `lib/dream-variety.ts` | 227 | 78 | 0 | 1 |
| `lib/dream-wake.ts` | 76 | 21 | 0 | 2 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（37 個，另按所屬組別查核）</summary>

- `components/ui/error-text.tsx`
- `components/ui/modal.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/theme-frost.ts`
- `lib/api-helpers.ts`
- `lib/app-character-context.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-utils.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-world-storage.ts`
- `lib/chat-offline-bridge.ts`
- `lib/chat-storage.ts`
- `lib/generation-journal.ts`
- `lib/generation-runs.ts`
- `lib/gone.ts`
- `lib/house-prose.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-cut.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/mood-tracker.ts`
- `lib/plain-talk.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/relationship.ts`
- `lib/schedule-now.ts`
- `lib/schedule-user-plan.ts`
- `lib/settings-storage.ts`
- `lib/story-continuity.ts`
- `lib/tone-rule.ts`
- `lib/use-generation-running.ts`
- `lib/use-page-draft.ts`
- `lib/user-macro.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
