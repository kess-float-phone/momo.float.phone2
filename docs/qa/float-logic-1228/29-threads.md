# 29　脆｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 3 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/29-threads.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/29-threads.test.ts
```

所有身分均為本機合成，代理請求由假 fetch 回應。驗證到本地快取，未接觸遠端帳號，未證實跨裝置或外部傳輸。

## 可重現

### TH1　切換帳號後仍能讀到舊貼文快取（高）

[lib/threads-client.ts:90-92](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/threads-client.ts#L90-L92)、[lib/threads-client.ts:116-125](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/threads-client.ts#L116-L125)、[lib/threads-client.ts:151-154](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/threads-client.ts#L151-L154)

- **重現**　A 抓完貼文，中斷再連 B，B 尚未刷新前讀快取。
- **目前**　目前帳號 B 但讀到 A。
- **預期**　隔離快取或等 B 資料載入才提供。
- **失敗測試**　[TH1 · 第 15 行](../../../tests/logic-1228/29-threads.test.ts#L15)

### TH2　舊回應能覆蓋新帳號已完成的貼文清單（高）

[lib/threads-client.ts:156-167](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/threads-client.ts#L156-L167)

- **重現**　A 抓文等回應期間切 B，B 成功讀回，再讓 A 完成。
- **目前**　B 仍連線，快取卻從 B 被換成 A。
- **預期**　僅同一次連線的回應能寫入。
- **失敗測試**　[TH2 · 第 19 行](../../../tests/logic-1228/29-threads.test.ts#L19)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、壞清單與缺欄位 |
| 日期與時區 | 未實測七天續期邊界 |
| 清單 | 兩個各一篇的帳號 |
| 時機與競態 | 切換帳號，延後前一筆回應 |
| 條件 | 已有帳號與同一帳號的差異 |
| 金額與次數 | 重按只產生一次 |
| 一致性 | 快取與綁定身分 |
| 可見範圍 | 跨帳號貼文快取 |
| 失敗處理 | 既有 threads-client 測試含空白、429、500 |

## 讀檔紀錄

本組 3 個檔案、746 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/threads-client.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/threads/threads-app.tsx` | 408 | 55 | 4 | 3 |
| `lib/threads-client.ts` | 204 | 39 | 7 | 3 |
| `lib/threads-reply-engine.ts` | 134 | 28 | 2 | 1 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（16 個，另按所屬組別查核）</summary>

- `components/ui/page-shell.tsx`
- `lib/api-helpers.ts`
- `lib/app-character-context.ts`
- `lib/character-storage.ts`
- `lib/generation-runs.ts`
- `lib/kv-db.ts`
- `lib/llm-cut.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/plain-talk.ts`
- `lib/real-world/prompt.ts`
- `lib/settings-storage.ts`
- `lib/tone-rule.ts`
- `lib/user-macro.ts`
- `lib/user-now-text.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
