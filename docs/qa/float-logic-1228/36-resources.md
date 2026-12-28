# 36　資源庫｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 2 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/36-resources.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/36-resources.test.ts
```

含 black-market-record-text.test.ts。只測本地暗櫃與虛擬點數函式，並未確認目前頁面會走本地購買。沒有呼叫雲端購買或使用實際額度。

## 可重現

### RS1　本機暗櫃加入第 201 件靜默丟掉舊檔（高）

[lib/black-market-storage.ts:337-350](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/black-market-storage.ts#L337-L350)、[lib/black-market-storage.ts:766-775](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/black-market-storage.ts#L766-L775)

- **重現**　放滿 200 件，再購一件，重讀最末項 r199。
- **目前**　r199 不見。
- **預期**　保留持有關係或在收點前提示已滿。
- **失敗測試**　[RS1 · 第 15 行](../../../tests/logic-1228/36-resources.test.ts#L15)

### RS2　同一份本機檔案能在超額後再次扣點（高）

[lib/black-market-storage.ts:731-748](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/black-market-storage.ts#L731-L748)、[lib/black-market-storage.ts:766-775](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/black-market-storage.ts#L766-L775)

- **重現**　同前，接著再購 r199。
- **目前**　餘額又少 1。
- **預期**　已持有的權利不能因清單上限失效。
- **失敗測試**　[RS2 · 第 18 行](../../../tests/logic-1228/36-resources.test.ts#L18)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 標題、最低點數，未跑長卡片 |
| 日期與時區 | 同日兩次簽到 |
| 清單 | 200、201、已擁有及新增 |
| 時機與競態 | 連簽與重購 |
| 條件 | 是否存在的 guard |
| 金額與次數 | 購買前後餘額 |
| 一致性 | 持有清單和購買判斷 |
| 可見範圍 | 本機帳號，未測雲端 |
| 失敗處理 | 重買拒絕不扣點 |

## 讀檔紀錄

本組 12 個檔案、3,605 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/black-market-storage.ts`、`components/phone-resources-app.tsx`、`lib/black-market-scene-engine.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/phone-resources-app.tsx` | 227 | 43 | 1 | 0 |
| `lib/black-market-builtins.ts` | 555 | 6 | 0 | 0 |
| `lib/black-market-client.ts` | 132 | 18 | 12 | 1 |
| `lib/black-market-scene-engine.ts` | 314 | 54 | 5 | 1 |
| `lib/black-market-storage.ts` | 963 | 175 | 0 | 3 |
| `lib/black-market-types.ts` | 161 | 0 | 0 | 0 |
| `lib/notewall-client.ts` | 212 | 27 | 11 | 2 |
| `lib/notewall-engine.ts` | 226 | 30 | 7 | 0 |
| `lib/notewall-local.ts` | 58 | 15 | 0 | 1 |
| `lib/notewall-memory.ts` | 158 | 27 | 0 | 1 |
| `lib/notewall-types.ts` | 114 | 0 | 0 | 0 |
| `lib/notewall-utils.ts` | 485 | 188 | 0 | 2 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（27 個，另按所屬組別查核）</summary>

- `components/memory/memory-bank-page.tsx`
- `components/ui/card-grid.tsx`
- `components/ui/page-shell.tsx`
- `components/vn/vn-asset-page.tsx`
- `lib/api-helpers.ts`
- `lib/calendar-storage.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/chat-storage.ts`
- `lib/connection-error-text.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-json.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/macro-engine.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/model-wrap.ts`
- `lib/next-paint.ts`
- `lib/server-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
