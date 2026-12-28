# 28　小紅書｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 4 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/28-xiaohongshu.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/28-xiaohongshu.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

XH2 以 Set 子類監看連續兩次查相同的已占用 ID，在測試內中止。僅額外觀察重複查詢，正式函式計算未改，沒有直接讓介面無限等待。

## 可重現

<a id="case-XH1"></a>

### XH1　全形通知人數縮成 1（低）

[components/xiaohongshu/xiaohongshu-app.tsx:185-200](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/xiaohongshu/xiaohongshu-app.tsx#L185-L200)、[components/xiaohongshu/xiaohongshu-app.tsx:1024](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/xiaohongshu/xiaohongshu-app.tsx#L1024)

- **重現**　讀取沒有 count 的通知「等１２人」。
- **目前**　回 1。
- **預期**　應讀為 12。
- **失敗測試**　[XH1 · 第 12 行](../../../tests/logic-1228/28-xiaohongshu.test.ts#L12)

<a id="case-XH2"></a>

### XH2　舊評論尾碼到 2 的 53 次方時配號沒有進展（高）

[lib/xiaohongshu-comment-ids.ts:31-45](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/xiaohongshu-comment-ids.ts#L31-L45)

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

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 正文直接換行寫：每一行都留著，別的欄位不受影響
✔ 生成中按讚、刪筆記、改設定、留言：都算數，生成的也都在
✔ 亂七八糟的回覆：不丟例外、不存空筆記；認不得時只送一次並留原文
✔ control 千分位、萬、通知角標 99/100
✖ XH1 全形通知人數不應退為 1
✖ XH2 超長純數字評論編號不能讓配號迴圈停在原地
~~~

## 讀檔紀錄

本組 8 個檔案、6,861 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/xiaohongshu-comment-ids.ts`、`components/xiaohongshu/xiaohongshu-app.tsx`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 194、日期與時區 42、清單 264、時機與競態 137、條件 980、金額與次數 244、一致性 370、可見範圍 60、失敗處理 267。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/xiaohongshu/xiaohongshu-app.tsx` | 3553 | 613 | 13 | 7 |
| `lib/xiaohongshu-character-profile.ts` | 9 | 1 | 0 | 0 |
| `lib/xiaohongshu-comment-ids.ts` | 62 | 14 | 0 | 0 |
| `lib/xiaohongshu-engine.ts` | 2039 | 366 | 25 | 3 |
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

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
