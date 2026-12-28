# 10　劇情｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**4 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/10-story.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/10-story.test.ts
```

使用真實記憶體快取與合成會話。未驗證 UI 是否能送出 R02 的錯配參數，亦未斷言 R04 的殘留預覽一定顯示於畫面。

## 可重現

### R01　同毫秒刪第二則會誤刪第一則（高）

[lib/story-storage.ts:1071-1078](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/story-storage.ts#L1071-L1078)、[components/story/story-app-base.tsx:1993](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/story/story-app-base.tsx#L1993)

- **重現**　同一會話依次置入 c1、c2，createdAt 相同。以 c2 為起點向後刪。
- **目前**　整串清空。
- **預期**　保留排在起點前的 c1。
- **失敗測試**　[R01 · 第 10 行](../../../tests/logic-1228/10-story.test.ts#L10)

### R02　混用會話與另一則訊息 ID 可刪掉不相關對話（高）

[lib/story-storage.ts:1071-1078](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/story-storage.ts#L1071-L1078)

- **重現**　先放 D 的 d1，再放 E 的 e1，呼叫 deleteStoryMessagesFrom(E,d1)。
- **目前**　E 的 e1 消失。
- **預期**　在 E 找不到起點，應不動任何訊息。
- **失敗測試**　[R02 · 第 13 行](../../../tests/logic-1228/10-story.test.ts#L13)

### R03　二次微調使失效摘要復活（中）

[lib/story-storage.ts:1081-1105](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/story-storage.ts#L1081-L1105)、[lib/story-continuity.ts:371-373](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/story-continuity.ts#L371-L373)

- **重現**　摘要及正文都提到紅磚牆。改成街角有白榕，再加句號。
- **目前**　第一次標記過期，第二次回傳舊摘要紅磚牆。
- **預期**　重新摘要前保持失效，使用最新正文。
- **失敗測試**　[R03 · 第 16 行](../../../tests/logic-1228/10-story.test.ts#L16)

### R04　刪掉最後訊息後會話仍留舊預覽（中）

[lib/story-storage.ts:1037-1044](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/story-storage.ts#L1037-L1044)、[lib/story-storage.ts:1065-1068](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/story-storage.ts#L1065-L1068)

- **重現**　建立會話寫一則字再刪，讀回訊息和會話。
- **目前**　訊息為空，lastMessagePreview 仍有字。
- **預期**　同步清除末則索引及預覽。
- **失敗測試**　[R04 · 第 20 行](../../../tests/logic-1228/10-story.test.ts#L20)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 同段文字連改、標點 |
| 日期與時區 | 相差 1ms 及同毫秒 |
| 清單 | 刪單筆、刪第二筆、排序同分 |
| 時機與競態 | 交錯會話 ID，未模擬真實點擊速度 |
| 條件 | >= 與範圍判斷 |
| 金額與次數 | 比對留下的訊息數 |
| 一致性 | 正文、摘要及預覽 |
| 可見範圍 | 刪後快取與跨會話操作，未確認有公開洩露 |
| 失敗處理 | 寫入錯誤未注入 |

## 讀檔紀錄

本組 20 個檔案、7,892 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/story-storage.ts`、`lib/story-continuity.ts`、`components/story/story-app-base.tsx`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/story/story-app-base.tsx` | 2798 | 662 | 11 | 12 |
| `components/story/story-app.tsx` | 3 | 0 | 0 | 0 |
| `components/story/story-cloth-cover.tsx` | 13 | 2 | 0 | 0 |
| `components/story/story-pagination-manager.tsx` | 420 | 88 | 1 | 1 |
| `components/story/story-script-pages.tsx` | 378 | 131 | 0 | 0 |
| `components/story/story-scroll-fix.tsx` | 25 | 0 | 0 | 0 |
| `components/story/story-settings-page.tsx` | 714 | 130 | 2 | 3 |
| `lib/house-prose.ts` | 250 | 52 | 0 | 0 |
| `lib/prose-segments.ts` | 36 | 6 | 0 | 0 |
| `lib/story-continuity.ts` | 443 | 123 | 0 | 0 |
| `lib/story-engine.ts` | 571 | 116 | 7 | 0 |
| `lib/story-failure.ts` | 18 | 4 | 0 | 0 |
| `lib/story-file.ts` | 328 | 134 | 0 | 0 |
| `lib/story-meet.ts` | 47 | 7 | 0 | 0 |
| `lib/story-parser.ts` | 155 | 13 | 0 | 0 |
| `lib/story-scripts.ts` | 183 | 12 | 0 | 0 |
| `lib/story-storage.ts` | 1165 | 263 | 4 | 7 |
| `lib/story-styled-mark.ts` | 10 | 1 | 0 | 0 |
| `lib/story-tail.ts` | 39 | 3 | 0 | 0 |
| `lib/story-world.ts` | 296 | 148 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（49 個，另按所屬組別查核）</summary>

- `components/chat/custom-status-frame.tsx`
- `components/ui/art-backdrop.tsx`
- `components/ui/char-limit-input.tsx`
- `components/ui/css-scheme-picker.tsx`
- `components/ui/modal.tsx`
- `components/ui/primitives.tsx`
- `components/ui/session-custom-css.tsx`
- `components/ui/story-html-renderer.tsx`
- `lib/calendar-storage.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/chat-line-notes.ts`
- `lib/chat-memory-settle.ts`
- `lib/chat-offline-bridge.ts`
- `lib/chat-storage.ts`
- `lib/context-range.ts`
- `lib/css-examples.ts`
- `lib/download-utils.ts`
- `lib/durable-table.ts`
- `lib/generation-journal.ts`
- `lib/generation-runs.ts`
- `lib/group-chat-engine.ts`
- `lib/kv-db.ts`
- `lib/late-messages.ts`
- `lib/llm-cut.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/macro-engine.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/model-wrap.ts`
- `lib/next-paint.ts`
- `lib/provider-error-text.ts`
- `lib/rich-message-parser.ts`
- `lib/round-summary.ts`
- `lib/schedule-now.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/token-counter.ts`
- `lib/tone-rule-text.ts`
- `lib/tts-service.ts`
- `lib/use-page-draft.ts`
- `lib/user-avatar-image.ts`
- `lib/user-macro.ts`
- `lib/who-does-what.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
