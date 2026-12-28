# 28　小紅書｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 4 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/28-xiaohongshu.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/28-xiaohongshu.test.ts
```

XH2 以 Set 子類監看連續兩次查相同的已占用 ID，在測試內中止。僅額外觀察重複查詢，正式函式計算未改，沒有直接讓介面無限等待。

## 可重現

### XH1　全形通知人數縮成 1（低）

[components/xiaohongshu/xiaohongshu-app.tsx:185-200](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/xiaohongshu/xiaohongshu-app.tsx#L185-L200)、[components/xiaohongshu/xiaohongshu-app.tsx:1024](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/xiaohongshu/xiaohongshu-app.tsx#L1024)

- **重現**　讀取沒有 count 的通知「等１２人」。
- **目前**　回 1。
- **預期**　應讀為 12。
- **失敗測試**　[XH1 · 第 12 行](../../../tests/logic-1228/28-xiaohongshu.test.ts#L12)

### XH2　舊評論尾碼到 2 的 53 次方時配號沒有進展（高）

[lib/xiaohongshu-comment-ids.ts:30-44](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/xiaohongshu-comment-ids.ts#L30-L44)

- **重現**　已存在 n_comment_9007199254740992，再為 n 加一條。
- **目前**　加一後數字不變，連續查相同已占用鍵。
- **預期**　排除不安全整數或改用可遞增的識別，必須能結束。需要極端舊資料。
- **失敗測試**　[XH2 · 第 13 行](../../../tests/logic-1228/28-xiaohongshu.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 全形與超長數字、千分位及小數 |
| 日期與時區 | 未測跨日 |
| 清單 | 既有大編號、重複與刪除 |
| 時機與競態 | 生成時改讚與設定 |
| 條件 | 角標 99、100 |
| 金額與次數 | 通知人數 |
| 一致性 | 合併時保留舊變更 |
| 可見範圍 | 未驗證多人可見性 |
| 失敗處理 | 含 xiaohongshu-merge 測試 |

## 讀檔紀錄

本組 8 個檔案、6,855 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/xiaohongshu-comment-ids.ts`、`components/xiaohongshu/xiaohongshu-app.tsx`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/xiaohongshu/xiaohongshu-app.tsx` | 3553 | 613 | 13 | 7 |
| `lib/xiaohongshu-character-profile.ts` | 9 | 1 | 0 | 0 |
| `lib/xiaohongshu-comment-ids.ts` | 58 | 11 | 0 | 0 |
| `lib/xiaohongshu-engine.ts` | 2037 | 366 | 25 | 3 |
| `lib/xiaohongshu-memory.ts` | 238 | 44 | 0 | 1 |
| `lib/xiaohongshu-merge.ts` | 54 | 9 | 0 | 0 |
| `lib/xiaohongshu-storage.ts` | 471 | 200 | 0 | 1 |
| `lib/xiaohongshu-types.ts` | 435 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（32 個，另按所屬組別查核）</summary>

- `components/checkphone/checkphone-bilingual-text.tsx`
- `components/checkphone/checkphone-debug-error-card.tsx`
- `components/ui/form.tsx`
- `lib/bilingual-prompt-defaults.ts`
- `lib/bilingual-text.ts`
- `lib/calendar-storage.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-engine.ts`
- `lib/chat-share.ts`
- `lib/checkphone-config.ts`
- `lib/checkphone-storage.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/next-paint.ts`
- `lib/plain-talk.ts`
- `lib/preset-factory-compat.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/simplified-normalizer.ts`
- `lib/storage-health.ts`
- `lib/tone-rule.ts`
- `lib/user-now-text.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
