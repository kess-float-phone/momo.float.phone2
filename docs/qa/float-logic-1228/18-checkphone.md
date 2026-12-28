# 18　查手機｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 7 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/18-checkphone.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/18-checkphone.test.ts
```

含 checkphone-once 和 checkphone-money 原測試。CP3 用本機真實訊息操作與擷取函式，證據到查手機的真實會話資料，沒有證明另一位群員或外部模型收到。

## 可重現

### CP3　撤回的貼圖原標籤在查手機再次出現（高）

[lib/chat-storage.ts:2217-2227](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/chat-storage.ts#L2217-L2227)、[lib/checkphone-engine.ts:1063-1088](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/checkphone-engine.ts#L1063-L1088)、[lib/checkphone-engine.ts:1096-1114](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/checkphone-engine.ts#L1096-L1114)

- **重現**　建立私聊送標籤「秘密」的貼圖，立刻撤回。比對聊天預覽與查手機真實會話。
- **目前**　一般聊天正確隱藏，查手機 preview 及 messages.text 都含原標籤。
- **預期**　撤回先於貼圖特判，兩處都不能復原標籤。
- **失敗測試**　[CP3 · 第 15 行](../../../tests/logic-1228/18-checkphone.test.ts#L15)

### CP1　全形負值讀成零（低）

[lib/checkphone-money.ts:14-21](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/checkphone-money.ts#L14-L21)

- **重現**　解析 －＄１２３。
- **目前**　得到 0。
- **預期**　應為 -123。
- **失敗測試**　[CP1 · 第 10 行](../../../tests/logic-1228/18-checkphone.test.ts#L10)

### CP2　星期簡寫「週」排序失效（低）

[components/checkphone/checkphone-chat-page.tsx:234-247](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/checkphone/checkphone-chat-page.tsx#L234-L247)、[components/checkphone/checkphone-chat-page.tsx:282-283](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/checkphone/checkphone-chat-page.tsx#L282-L283)

- **重現**　比較週一 12:30 與星期一 12:30。
- **目前**　第一筆權重 0。
- **預期**　合法同義日期排序應相同。
- **失敗測試**　[CP2 · 第 11 行](../../../tests/logic-1228/18-checkphone.test.ts#L11)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 全形、正負號、千分位 |
| 日期與時區 | 週一與星期一 |
| 清單 | 單則與批次 |
| 時機與競態 | 刷新中及單次請求 |
| 條件 | 不同幣別不直接相加 |
| 金額與次數 | 查詢次數與金額 |
| 一致性 | 普通預覽比對查手機預覽 |
| 可見範圍 | 真的發出本機貼圖再收回 |
| 失敗處理 | 空白、壞回覆、批次截斷 |

## 讀檔紀錄

本組 40 個檔案、29,412 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/checkphone-money.ts`、`lib/checkphone-engine.ts`、`components/checkphone/checkphone-chat-page.tsx`、`lib/chat-storage.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/checkphone/checkphone-app.tsx` | 1018 | 142 | 9 | 1 |
| `components/checkphone/checkphone-assets-page.tsx` | 619 | 79 | 4 | 0 |
| `components/checkphone/checkphone-bilibili-page.tsx` | 417 | 62 | 4 | 0 |
| `components/checkphone/checkphone-bilingual-text.tsx` | 125 | 10 | 0 | 0 |
| `components/checkphone/checkphone-browser-page.tsx` | 333 | 47 | 4 | 0 |
| `components/checkphone/checkphone-chat-page.tsx` | 2201 | 211 | 4 | 0 |
| `components/checkphone/checkphone-debug-error-card.tsx` | 135 | 21 | 1 | 1 |
| `components/checkphone/checkphone-douban-page.tsx` | 362 | 46 | 4 | 0 |
| `components/checkphone/checkphone-douyin-page.tsx` | 1456 | 127 | 4 | 0 |
| `components/checkphone/checkphone-email-page.tsx` | 370 | 40 | 4 | 0 |
| `components/checkphone/checkphone-glyph.tsx` | 22 | 2 | 0 | 0 |
| `components/checkphone/checkphone-home.tsx` | 305 | 70 | 0 | 0 |
| `components/checkphone/checkphone-instagram-page.tsx` | 428 | 67 | 4 | 0 |
| `components/checkphone/checkphone-messages-page.tsx` | 327 | 45 | 4 | 0 |
| `components/checkphone/checkphone-music-page.tsx` | 686 | 69 | 4 | 0 |
| `components/checkphone/checkphone-notes-page.tsx` | 447 | 25 | 4 | 0 |
| `components/checkphone/checkphone-phone-page.tsx` | 478 | 64 | 4 | 0 |
| `components/checkphone/checkphone-photos-page.tsx` | 368 | 52 | 4 | 0 |
| `components/checkphone/checkphone-reading-page.tsx` | 444 | 51 | 4 | 0 |
| `components/checkphone/checkphone-reddit-page.tsx` | 505 | 71 | 4 | 0 |
| `components/checkphone/checkphone-shopping-page.tsx` | 704 | 70 | 4 | 0 |
| `components/checkphone/checkphone-steam-page.tsx` | 497 | 70 | 4 | 0 |
| `components/checkphone/checkphone-takeout-page.tsx` | 487 | 48 | 4 | 0 |
| `components/checkphone/checkphone-telegram-page.tsx` | 464 | 81 | 4 | 0 |
| `components/checkphone/checkphone-weibo-page.tsx` | 1908 | 148 | 4 | 0 |
| `components/checkphone/checkphone-x-page.tsx` | 529 | 84 | 4 | 0 |
| `components/checkphone/checkphone-xiaohongshu-page.tsx` | 1318 | 233 | 4 | 1 |
| `components/checkphone/checkphone-youtube-page.tsx` | 563 | 84 | 4 | 0 |
| `components/checkphone/use-scroll-return.ts` | 20 | 4 | 0 | 0 |
| `lib/checkphone-batch-split.ts` | 54 | 10 | 0 | 0 |
| `lib/checkphone-config.ts` | 1312 | 7 | 0 | 0 |
| `lib/checkphone-engine.ts` | 9186 | 3267 | 60 | 27 |
| `lib/checkphone-factory-compat.ts` | 258 | 14 | 0 | 1 |
| `lib/checkphone-json-repair.ts` | 123 | 9 | 0 | 5 |
| `lib/checkphone-money.ts` | 45 | 15 | 0 | 0 |
| `lib/checkphone-refresh-tracker.ts` | 115 | 10 | 0 | 1 |
| `lib/checkphone-settings.ts` | 47 | 3 | 0 | 1 |
| `lib/checkphone-storage.ts` | 296 | 44 | 8 | 9 |
| `lib/checkphone-text-compat.ts` | 130 | 22 | 0 | 0 |
| `lib/peek-phone.ts` | 310 | 80 | 1 | 5 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（53 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/error-text.tsx`
- `components/ui/index.ts`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `lib/action-parser.ts`
- `lib/api-helpers.ts`
- `lib/bilingual-prompt-defaults.ts`
- `lib/bilingual-text.ts`
- `lib/builtin-preset.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-utils.ts`
- `lib/char-routine.ts`
- `lib/char-wallet.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/character-world-storage.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-engine.ts`
- `lib/chat-storage.ts`
- `lib/chat-time.ts`
- `lib/companion-context.ts`
- `lib/currency.ts`
- `lib/custom-sticker-storage.ts`
- `lib/durable-table.ts`
- `lib/generate-error.ts`
- `lib/generation-runs.ts`
- `lib/kv-db.ts`
- `lib/ledger.ts`
- `lib/llm-cut.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/moments-storage.ts`
- `lib/next-paint.ts`
- `lib/plain-talk.ts`
- `lib/preset-factory-compat.ts`
- `lib/prompt-time.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/relationship.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/simplified-normalizer.ts`
- `lib/sticker-data.ts`
- `lib/tone-rule.ts`
- `lib/user-macro.ts`
- `lib/vocab.ts`
- `lib/world-setting-priority.ts`
- `lib/xiaohongshu-storage.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
