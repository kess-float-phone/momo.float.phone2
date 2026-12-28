# 07　時光信｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/07-letters.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/07-letters.test.ts
```

三個測例同屬一個取數問題。入口是聊天回覆內的寄信區塊。建議以完整非負整數為規格，若另有取整政策，T03 需按政策調整。

## 可重現

### T01　負天數變正數（中）

[lib/letter-tag.ts:23-35](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/letter-tag.ts#L23-L35)

- **重現**　標題與正文齊全，幾天後寄到為 -30。
- **目前**　當成 30 天。
- **預期**　拒絕負值，不能反轉符號。
- **失敗測試**　[T01 · 第 13 行](../../../tests/logic-1228/07-letters.test.ts#L13)

### T02　千分位 1,000 變隔天（中）

[lib/letter-tag.ts:30-35](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/letter-tag.ts#L30-L35)

- **重現**　同樣填 1,000。
- **目前**　解析為 1 天。
- **預期**　拒絕或完整讀成千天後套用 365 天上限。
- **失敗測試**　[T02 · 第 14 行](../../../tests/logic-1228/07-letters.test.ts#L14)

### T03　小數被悄悄截斷（低）

[lib/letter-tag.ts:30-35](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/letter-tag.ts#L30-L35)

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

## 讀檔紀錄

本組 12 個檔案、2,059 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/letter-tag.ts`、`lib/letter-post.ts`、`lib/future-letters.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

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
| `lib/letter-notices.ts` | 112 | 40 | 0 | 0 |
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

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
