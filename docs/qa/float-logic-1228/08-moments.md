# 08　朋友圈｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**1 項有失敗斷言，0 項懷疑。** 本檔另有 2 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/08-moments.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/08-moments.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

首輪 P01 的雙層直角引號已可解析。本版保留原測試作對照。

## 可重現

<a id="case-P02"></a>

### P02　相同文字、不同時區時回到舊留言（中）

[lib/moments-reply-target.ts:22-36](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/moments-reply-target.ts#L22-L36)

- **重現**　兩則好，a 在 1/1 00:01 +08，b 在前一天 23:30 UTC，不指定優先。
- **目前**　選 a。
- **預期**　按實際時間應選 b。僅在時區格式不同時重現。
- **失敗測試**　[P02 · 第 15 行](../../../tests/logic-1228/08-moments.test.ts#L15)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、表情、兩款引號 |
| 日期與時區 | 跨年與偏移 |
| 清單 | 空、單筆、同文與不存在編號 |
| 時機與競態 | 未連外產生留言 |
| 條件 | 指定編號優先 |
| 金額與次數 | 丟棄數，未測發文限額 |
| 一致性 | 解析與尋址對照 |
| 可見範圍 | 使用者貼文白名單內外通過，未測完整轉貼 |
| 失敗處理 | 找不到目標時 dropped 加一 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 可見名單、空白、刪除目標及優先編號
✔ P01 雙層直角引號也能找到留言
✖ P02 同字留言選絕對時間最新一筆
~~~

## 讀檔紀錄

本組 12 個檔案、4,985 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/moments-reply-target.ts`、`lib/moments-storage.ts`、`components/chat/moments-compose.tsx`、`lib/character-world-storage.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 118、日期與時區 33、清單 135、時機與競態 108、條件 582、金額與次數 45、一致性 461、可見範圍 78、失敗處理 155。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/chat/moment-post-card.tsx` | 890 | 121 | 2 | 1 |
| `components/chat/moments-compose.tsx` | 413 | 55 | 0 | 1 |
| `components/chat/moments-feed.tsx` | 710 | 105 | 0 | 0 |
| `lib/moments-autopost.ts` | 226 | 51 | 0 | 0 |
| `lib/moments-care.ts` | 61 | 10 | 0 | 2 |
| `lib/moments-comment-threading.ts` | 84 | 15 | 0 | 0 |
| `lib/moments-db.ts` | 72 | 1 | 1 | 0 |
| `lib/moments-engine.ts` | 1841 | 297 | 34 | 9 |
| `lib/moments-now.ts` | 53 | 19 | 0 | 2 |
| `lib/moments-reply-target.ts` | 59 | 10 | 0 | 0 |
| `lib/moments-storage.ts` | 518 | 61 | 0 | 3 |
| `lib/moments-types.ts` | 58 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（57 個，另按所屬組別查核）</summary>

- `components/chat/chat-art-icons.tsx`
- `components/chat/chat-fallback-avatar.tsx`
- `components/chat/generated-image-error-dialog.tsx`
- `components/chat/media-preview-overlay.tsx`
- `components/chat/message-bubble.tsx`
- `components/chat/name-initial.tsx`
- `components/chat/use-chat-entrance.ts`
- `components/chat/use-cover-tone.ts`
- `components/ui/art-backdrop.tsx`
- `components/ui/index.ts`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `lib/abort-utils.ts`
- `lib/action-parser.ts`
- `lib/auto-api-pause.ts`
- `lib/bg-timer.ts`
- `lib/bilingual-prompt-defaults.ts`
- `lib/bilingual-text.ts`
- `lib/browser-notification.ts`
- `lib/calendar-storage.ts`
- `lib/char-goals.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/character-world-storage.ts`
- `lib/chat-alive.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-engine.ts`
- `lib/chat-storage.ts`
- `lib/custom-sticker-storage.ts`
- `lib/durable-table.ts`
- `lib/generated-image-retry.ts`
- `lib/gone.ts`
- `lib/hidden-blocks.ts`
- `lib/image-generation-service.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/memory-usage-log.ts`
- `lib/model-wrap.ts`
- `lib/mood-tracker.ts`
- `lib/next-paint.ts`
- `lib/plan-cooldown.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/types.ts`
- `lib/rested-topics.ts`
- `lib/schedule-now.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/simplified-normalizer.ts`
- `lib/storage-health.ts`
- `lib/who-does-what.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
