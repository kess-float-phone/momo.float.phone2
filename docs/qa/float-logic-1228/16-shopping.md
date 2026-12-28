# 16　購物｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**4 項有失敗斷言，0 項懷疑。** 本檔另有 4 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/16-shopping.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/16-shopping.test.ts
```

包含 shopping-category-rename.test.ts。從正式元件抽出計算函式直接執行，未下單。異常標籤可用合成商品測試，不能推論已發生扣款。

## 可重現

### SH1　全形標價算成零（中）

[components/shopping/shopping-app.tsx:125-128](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/shopping/shopping-app.tsx#L125-L128)、[components/shopping/shopping-app.tsx:644-648](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/shopping/shopping-app.tsx#L644-L648)

- **重現**　標價 NT$１２３。
- **目前**　價格函式回 0。
- **預期**　正規化成 123，無法解析則禁止結帳。
- **失敗測試**　[SH1 · 第 12 行](../../../tests/logic-1228/16-shopping.test.ts#L12)

### SH2　省略整數 0 的金額放大百倍（高）

[components/shopping/shopping-app.tsx:125-128](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/shopping/shopping-app.tsx#L125-L128)、[components/shopping/shopping-app.tsx:644-648](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/shopping/shopping-app.tsx#L644-L648)

- **重現**　價格 NT$.50，數量 1。
- **目前**　單價解析為 50。
- **預期**　應為 0.50 或攔下。
- **失敗測試**　[SH2 · 第 13 行](../../../tests/logic-1228/16-shopping.test.ts#L13)

### SH3　代付歷史與畫面差一分（低）

[lib/shopping-payment-request.ts:137-140](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/shopping-payment-request.ts#L137-L140)、[lib/shopping-price-display.ts:16-20](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/shopping-price-display.ts#L16-L20)

- **重現**　比較 1.005 的歷史字串與畫面。
- **目前**　歷史 1.00，畫面 1.01。
- **預期**　相同金額應採統一取整方式。
- **失敗測試**　[SH3 · 第 14 行](../../../tests/logic-1228/16-shopping.test.ts#L14)

### SH4　負數商品數量變成正的（中）

[components/shopping/shopping-app.tsx:131-136](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/shopping/shopping-app.tsx#L131-L136)

- **重現**　帶入異常舊數量 x-5。
- **目前**　數量變 5。
- **預期**　應攔截負數標籤，不能變成購買五件。
- **失敗測試**　[SH4 · 第 15 行](../../../tests/logic-1228/16-shopping.test.ts#L15)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 0、負、小數、全形、空白、千分位 |
| 日期與時區 | 未跑物流時間 |
| 清單 | 舊分類與商品重讀 |
| 時機與競態 | 未走真實結帳或連按 |
| 條件 | 數量 0 及負值 |
| 金額與次數 | 解析金額、分位 |
| 一致性 | 畫面與歷史 |
| 可見範圍 | 未測收件方 |
| 失敗處理 | 異常標籤缺少攔截 |

## 讀檔紀錄

本組 10 個檔案、6,251 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `components/shopping/shopping-app.tsx`、`lib/shopping-price-display.ts`、`lib/shopping-payment-request.ts`、`lib/shopping-engine.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/shopping/black-market-app.tsx` | 2986 | 511 | 29 | 20 |
| `components/shopping/shopping-app.tsx` | 2005 | 285 | 2 | 0 |
| `components/shopping/shopping-art.ts` | 89 | 13 | 0 | 0 |
| `lib/shopping-currency.ts` | 40 | 3 | 0 | 1 |
| `lib/shopping-engine.ts` | 492 | 68 | 2 | 2 |
| `lib/shopping-gift-utils.ts` | 110 | 20 | 0 | 0 |
| `lib/shopping-payment-request.ts` | 201 | 34 | 0 | 0 |
| `lib/shopping-price-display.ts` | 19 | 4 | 0 | 0 |
| `lib/shopping-storage.ts` | 247 | 87 | 0 | 1 |
| `lib/shopping-types.ts` | 62 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（30 個，另按所屬組別查核）</summary>

- `components/checkphone/checkphone-bilingual-text.tsx`
- `components/checkphone/checkphone-debug-error-card.tsx`
- `components/ui/index.ts`
- `components/ui/page-shell.tsx`
- `lib/account-context.tsx`
- `lib/bilingual-text.ts`
- `lib/black-market-builtins.ts`
- `lib/black-market-client.ts`
- `lib/black-market-scene-engine.ts`
- `lib/black-market-storage.ts`
- `lib/black-market-types.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/chat-storage.ts`
- `lib/checkphone-config.ts`
- `lib/connection-error-text.ts`
- `lib/download-utils.ts`
- `lib/generate-error.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/qa-iframe-error-bridge.ts`
- `lib/real-world/types.ts`
- `lib/real-world/weather.ts`
- `lib/recent-character.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/use-visible-timer.ts`
- `lib/wallet-storage.ts`
- `lib/wallet-types.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
