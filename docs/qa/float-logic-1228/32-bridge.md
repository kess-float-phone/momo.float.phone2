# 32　現實橋｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 11 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/32-bridge.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/32-bridge.test.ts
```

未連線雲端。以正式收件剖析函式測合成物件。

## 可重現

### BR1　長物件被靜默截成不完整 JSON（中）

[lib/reality-bridge/storage.ts:421-435](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/reality-bridge/storage.ts#L421-L435)

- **重現**　payload 物件 note 為 8000 個 a。
- **目前**　回傳成功物件，payload 不能 JSON.parse。
- **預期**　拒絕或保留可解析的結構，提示超長。
- **失敗測試**　[BR1 · 第 12 行](../../../tests/logic-1228/32-bridge.test.ts#L12)

### BR2　8000 字元邊界切壞表情（低）

[lib/reality-bridge/storage.ts:426-433](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/reality-bridge/storage.ts#L426-L433)

- **重現**　字串 7999 個 a 加表情。
- **目前**　回傳不完整 Unicode。
- **預期**　截斷不能留半個字元。
- **失敗測試**　[BR2 · 第 16 行](../../../tests/logic-1228/32-bridge.test.ts#L16)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、0、負、小數、8000 與表情 |
| 日期與時區 | 未測跨時區 |
| 清單 | 剛好及超過上限 |
| 時機與競態 | 暫停重開、舊確認晚到 |
| 條件 | 確認序號只能增加 |
| 金額與次數 | 避免重複處理 |
| 一致性 | 比較 JSON 前後 |
| 可見範圍 | 另一角色確認值獨立 |
| 失敗處理 | 含 bridge-fixes 失敗對照 |

## 讀檔紀錄

本組 10 個檔案、3,780 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/reality-bridge/storage.ts`、`lib/reality-bridge/engine.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/reality-bridge-app.tsx` | 2237 | 483 | 14 | 6 |
| `components/reality-bridge-scheduler.tsx` | 89 | 11 | 5 | 1 |
| `lib/reality-bridge/engine.ts` | 428 | 113 | 9 | 5 |
| `lib/reality-bridge/storage.ts` | 541 | 93 | 19 | 17 |
| `lib/reality-bridge/text.ts` | 14 | 2 | 0 | 0 |
| `lib/reality-bridge/types.ts` | 93 | 0 | 0 | 0 |
| `lib/shortcut-command-client.ts` | 231 | 22 | 18 | 2 |
| `lib/shortcut-command-media-client.ts` | 18 | 4 | 0 | 0 |
| `lib/shortcut-continuation-client.ts` | 115 | 11 | 2 | 0 |
| `lib/shortcut-email.ts` | 14 | 1 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（30 個，另按所屬組別查核）</summary>

- `lib/account-client.ts`
- `lib/api-helpers.ts`
- `lib/auto-api-pause.ts`
- `lib/bg-timer.ts`
- `lib/browser-notification.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-utils.ts`
- `lib/character-storage.ts`
- `lib/chat-notification-events.ts`
- `lib/chat-storage.ts`
- `lib/cloud-backup/config.ts`
- `lib/cloud-backup/storage-client.ts`
- `lib/copy-text.ts`
- `lib/custom-app-storage.ts`
- `lib/follow-up-service.ts`
- `lib/kv-db.ts`
- `lib/llm-provider-adapter.ts`
- `lib/macro-engine.ts`
- `lib/mascot-events.ts`
- `lib/memory-storage.ts`
- `lib/model-wrap.ts`
- `lib/personal-push-cloud.ts`
- `lib/provider-error-text.ts`
- `lib/push-bailout-client.ts`
- `lib/push-client.ts`
- `lib/push-cloud-cap.ts`
- `lib/recent-character.ts`
- `lib/self-hosting.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
