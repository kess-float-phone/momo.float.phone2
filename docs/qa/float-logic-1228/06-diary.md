# 06　日記｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/06-diary.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/06-diary.test.ts
```

## 可重現

### J01　帶不同時區的日記順序顛倒（中）

[lib/diary-entry-storage.ts:193-200](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/diary-entry-storage.ts#L193-L200)、[lib/diary-entry-storage.ts:226-253](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/diary-entry-storage.ts#L226-L253)

- **重現**　存 a 為 1/1 00:01 +08，b 為前一年 12/31 23:30 UTC，重讀。
- **目前**　a 在前，時間字串直接比較。
- **預期**　b 晚了 7 小時 29 分，應在前。限匯入或舊資料使用不同偏移。
- **失敗測試**　[J01 · 第 12 行](../../../tests/logic-1228/06-diary.test.ts#L12)

### J02　自動標題切壞第 20 位表情（低）

[lib/diary-entry-storage.ts:198-200](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/diary-entry-storage.ts#L198-L200)、[lib/diary-entry-storage.ts:344](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/diary-entry-storage.ts#L344)

- **重現**　不填標題，內文 19 個 a 加 🙂，正規化。
- **目前**　標題末尾存半個字元。
- **預期**　標題須為有效 Unicode。
- **失敗測試**　[J02 · 第 16 行](../../../tests/logic-1228/06-diary.test.ts#L16)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 換行、空白角色 ID、表情 |
| 日期與時區 | 跨年、兩種 UTC 偏移 |
| 清單 | 刪除角色及重複 ID |
| 時機與競態 | 間隔前 1ms、整點，未模擬斷線 |
| 條件 | enabled 與到期 >= |
| 金額與次數 | 一人一次，未打模型 |
| 一致性 | 實存重讀順序 |
| 可見範圍 | 到期名單濾除已刪 ID，未檢群聊 |
| 失敗處理 | 空角色拒收，失敗不重試是既有設計 |

## 讀檔紀錄

本組 14 個檔案、4,803 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/diary-entry-timer-plan.ts`、`lib/diary-entry-storage.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/diary/diary-app.tsx` | 21 | 3 | 0 | 0 |
| `components/diary/diary-entries-app.tsx` | 1507 | 221 | 5 | 5 |
| `components/diary/diary-hand.tsx` | 54 | 10 | 0 | 0 |
| `components/diary/diary-motion.ts` | 122 | 19 | 0 | 0 |
| `components/diary/diary-photo.tsx` | 103 | 21 | 1 | 1 |
| `components/diary/note-wall-app.tsx` | 1789 | 268 | 26 | 13 |
| `lib/diary-entry-engine.ts` | 149 | 16 | 5 | 0 |
| `lib/diary-entry-storage.ts` | 393 | 135 | 2 | 3 |
| `lib/diary-entry-timer-plan.ts` | 67 | 13 | 0 | 0 |
| `lib/diary-entry-timer-service.ts` | 129 | 29 | 1 | 1 |
| `lib/diary-entry-types.ts` | 66 | 0 | 0 | 0 |
| `lib/diary-entry-utils.ts` | 223 | 94 | 0 | 0 |
| `lib/diary-generating-tracker.ts` | 40 | 0 | 0 | 1 |
| `lib/diary-photo.ts` | 140 | 26 | 5 | 1 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（50 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/character-signature.tsx`
- `components/ui/error-text.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/style-choice.tsx`
- `lib/account-context.tsx`
- `lib/app-styles.ts`
- `lib/auto-api-pause.ts`
- `lib/bg-timer.ts`
- `lib/calendar-storage.ts`
- `lib/char-goals.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/feature-flags.ts`
- `lib/gone.ts`
- `lib/handwriting.ts`
- `lib/image-generation-service.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-cut.ts`
- `lib/llm-json.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/mascot-events.ts`
- `lib/media-cache-storage.ts`
- `lib/memory-injector.ts`
- `lib/memory-rerank.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-usage-log.ts`
- `lib/mood-tracker.ts`
- `lib/next-paint.ts`
- `lib/notewall-client.ts`
- `lib/notewall-engine.ts`
- `lib/notewall-local.ts`
- `lib/notewall-memory.ts`
- `lib/notewall-types.ts`
- `lib/notewall-utils.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/server-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/signature-image.ts`
- `lib/theme-storage.ts`
- `lib/theme-types.ts`
- `lib/usage-log.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
