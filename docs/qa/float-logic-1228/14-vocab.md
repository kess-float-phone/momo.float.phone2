# 14　背單字｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 8 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/14-vocab.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/14-vocab.test.ts
```

對照含專案既有的 tests/memory/vocab.test.ts，另加日期及 ID 測例。

## 可重現

### V01　無效日期讓單字永遠排不到（中）

[lib/vocab.ts:34-49](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/vocab.ts#L34-L49)、[lib/vocab.ts:102-104](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/vocab.ts#L102-L104)

- **重現**　舊資料 due 為 bad，載入今日複習。
- **目前**　單字載入但永不小於等於 YYYY-MM-DD。
- **預期**　如同缺值補回今日，或明確提示修復。
- **失敗測試**　[V01 · 第 11 行](../../../tests/logic-1228/14-vocab.test.ts#L11)

### V02　補配單字 ID 能產生重複（低）

[lib/vocab.ts:39-48](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/vocab.ts#L39-L48)

- **重現**　第一個字已持有 vw_fix_1，第二個沒有 ID。
- **目前**　兩字共用同一 ID。
- **預期**　分配前先排除現有編號。
- **失敗測試**　[V02 · 第 14 行](../../../tests/logic-1228/14-vocab.test.ts#L14)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 批次貼上、前後空白、音標 |
| 日期與時區 | 跨閏月與無效日 |
| 清單 | 滿、超量、撞號 |
| 時機與競態 | 讀入舊資料，未測雙頁 |
| 條件 | 到期和錯題格 |
| 金額與次數 | 假 API 失敗只送一次 |
| 一致性 | 書籤與答題重讀 |
| 可見範圍 | 未實跑刪角 |
| 失敗處理 | 空回覆、429、500 備援通過 |

## 讀檔紀錄

本組 3 個檔案、814 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/vocab.ts`、`lib/vocab-speech.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/vocab/vocab-app.tsx` | 639 | 130 | 0 | 0 |
| `lib/vocab-speech.ts` | 42 | 16 | 0 | 0 |
| `lib/vocab.ts` | 133 | 17 | 1 | 2 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（9 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/page-shell.tsx`
- `lib/character-storage.ts`
- `lib/chat-storage.ts`
- `lib/companion-context.ts`
- `lib/companion-line.ts`
- `lib/future-letters.ts`
- `lib/kv-db.ts`
- `lib/recent-character.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
