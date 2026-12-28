# 07　時光信｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**4 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/07-letters.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/07-letters.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

另測新版「是否提過信」的辨識。

三個測例同屬一個取數問題。入口是聊天回覆內的寄信區塊。建議以完整非負整數為規格，若另有取整政策，T03 需按政策調整。

## 可重現

<a id="case-T04"></a>

### T04　問轉帳是否收到，被當成問過時光信（中）

[lib/letter-notices.ts:83-101](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/letter-notices.ts#L83-L101)

- **重現**　角色說「上週的轉帳收到了嗎？」交給 mentionsHisLetter。
- **目前**　回傳 true。
- **預期**　明確是轉帳時不應算成問信，否則可能略過後續追問。
- **失敗測試**　[T04 · 第 17 行](../../../tests/logic-1228/07-letters.test.ts#L17)

<a id="case-T01"></a>

### T01　負天數變正數（中）

[lib/letter-tag.ts:23-35](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/letter-tag.ts#L23-L35)

- **重現**　標題與正文齊全，幾天後寄到為 -30。
- **目前**　當成 30 天。
- **預期**　拒絕負值，不能反轉符號。
- **失敗測試**　[T01 · 第 13 行](../../../tests/logic-1228/07-letters.test.ts#L13)

<a id="case-T02"></a>

### T02　千分位 1,000 變隔天（中）

[lib/letter-tag.ts:30-35](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/letter-tag.ts#L30-L35)

- **重現**　同樣填 1,000。
- **目前**　解析為 1 天。
- **預期**　拒絕或完整讀成千天後套用 365 天上限。
- **失敗測試**　[T02 · 第 14 行](../../../tests/logic-1228/07-letters.test.ts#L14)

<a id="case-T03"></a>

### T03　小數被悄悄截斷（低）

[lib/letter-tag.ts:30-35](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/letter-tag.ts#L30-L35)

- **重現**　填 2.9。
- **目前**　解析為 2 天。
- **預期**　僅接受完整整數，格式不符時拒收。
- **失敗測試**　[T03 · 第 15 行](../../../tests/logic-1228/07-letters.test.ts#L15)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、0、負、逗號、小數、表情與換行 |
| 日期與時區 | 閏日、跨年、紐約換夏令時間後 |
| 清單 | 單封、缺寄達天數 |
| 時機與競態 | 時刻換算，未跑重啟補寄 |
| 條件 | 365 天及 366 天 |
| 金額與次數 | 天數上下界，未測重試計數 |
| 一致性 | 解析結果及預定日，未跑通知 |
| 可見範圍 | 看過草稿與送達欄位，未測畫面 |
| 失敗處理 | 空值拒收通過 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 合法邊界、空白、換行、跨年閏日與夏令時間
✖ T01 負數不能當作同值正數
✖ T02 千分位不能只讀第一位
✖ T03 小數天不能只取第一段當整天寄出
✖ T04 明確問的是轉帳，不能當成已問過時光信
~~~

## 讀檔紀錄

本組 12 個檔案、2,064 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/letter-tag.ts`、`lib/letter-post.ts`、`lib/future-letters.ts`、`lib/letter-notices.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 59、日期與時區 78、清單 62、時機與競態 32、條件 366、金額與次數 13、一致性 214、可見範圍 17、失敗處理 63。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/letters/his-letters-toggle.tsx` | 36 | 2 | 0 | 0 |
| `components/letters/letter-envelope.tsx` | 228 | 63 | 0 | 0 |
| `components/letters/letter-labels.ts` | 51 | 17 | 0 | 0 |
| `components/letters/letter-scene.tsx` | 103 | 5 | 0 | 0 |
| `components/letters/letter-write.tsx` | 144 | 16 | 2 | 1 |
| `components/letters/letters-app.tsx` | 376 | 113 | 1 | 1 |
| `lib/future-letters-scheduler.tsx` | 16 | 0 | 0 | 0 |
| `lib/future-letters.ts` | 639 | 164 | 8 | 7 |
| `lib/his-letters.ts` | 160 | 44 | 0 | 2 |
| `lib/letter-notices.ts` | 117 | 42 | 0 | 0 |
| `lib/letter-post.ts` | 116 | 13 | 0 | 0 |
| `lib/letter-tag.ts` | 78 | 27 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（35 個，另按所屬組別查核）</summary>

- `components/settings/number-field.tsx`
- `components/ui/art-backdrop.tsx`
- `components/ui/character-signature.tsx`
- `components/ui/form.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `lib/api-helpers.ts`
- `lib/app-character-context.ts`
- `lib/auto-api-pause.ts`
- `lib/calendar-storage.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/chat-offline-storage.ts`
- `lib/chat-storage.ts`
- `lib/date-anchors.ts`
- `lib/dream-story.ts`
- `lib/generation-journal.ts`
- `lib/generation-runs.ts`
- `lib/gone.ts`
- `lib/handwriting.ts`
- `lib/house-prose.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-cut.ts`
- `lib/mascot-events.ts`
- `lib/plain-talk.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/types.ts`
- `lib/recent-character.ts`
- `lib/settings-storage.ts`
- `lib/tone-rule.ts`
- `lib/use-generation-running.ts`
- `lib/use-visible-timer.ts`
- `lib/user-macro.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
