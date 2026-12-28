# 03　記帳｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**5 項有失敗斷言，0 項懷疑。** 本檔另有 5 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/03-ledger.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/03-ledger.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

首輪的 L01、L02、L03、L07 已在本版通過。千分位預算和支出可用，0.001 不再入帳，科學記號 1e307 被擋下。L08 是另用 308 位十進位數測到的溢位。

用 extract.ts 從 TSX 取出原始 add、commit、saveBudget 和 percentText，代入 React 狀態替身，跑真正的本機存取及彙總。測試以同一輸入操作函式為界，沒有模擬系統鍵盤。

## 可重現

<a id="case-L08"></a>

### L08　極長純數字金額換算成分仍溢位（中）

[lib/number-draft.ts:32-37](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/number-draft.ts#L32-L37)、[components/ledger/ledger-app.tsx:170-184](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L170-L184)

- **重現**　金額填 1 再接 307 個 0，執行新增。
- **目前**　金額為 Infinity，無法當正常金額儲存。
- **預期**　拒絕超出安全範圍的值，保留原帳。
- **失敗測試**　[L08 · 第 43 行](../../../tests/logic-1228/03-ledger.test.ts#L43)

<a id="case-L09"></a>

### L09　金額 1.005 捨入少一分（中）

[lib/number-draft.ts:32-37](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/number-draft.ts#L32-L37)、[components/ledger/ledger-app.tsx:170-184](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L170-L184)

- **重現**　記一筆 1.005。
- **目前**　寫入 1 元。
- **預期**　依四捨五入至分的註解，應為 1.01。
- **失敗測試**　[L09 · 第 47 行](../../../tests/logic-1228/03-ledger.test.ts#L47)

<a id="case-L04"></a>

### L04　剛好花完卻顯示 101%（中）

[lib/ledger.ts:63-76](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/ledger.ts#L63-L76)、[components/ledger/ledger-app.tsx:65-69](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L65-L69)、[components/ledger/ledger-app.tsx:156-157](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L156-L157)

- **重現**　預算 0.30，同月兩筆 0.10 及 0.20。
- **目前**　合計浮點誤差觸發超支，percentText 回傳 101%。
- **預期**　金額以分比較，剛好花完顯示 100%。
- **失敗測試**　[L04 · 第 24 行](../../../tests/logic-1228/03-ledger.test.ts#L24)

<a id="case-L05"></a>

### L05　同日新增的流水在較舊紀錄下方（低）

[lib/ledger.ts:62-77](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/ledger.ts#L62-L77)、[components/ledger/ledger-app.tsx:185](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L185)、[components/ledger/ledger-app.tsx:384](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L384)

- **重現**　同日先記 5 元、再記 8 元，依原本附加順序取得當月清單。
- **目前**　同日比較回傳 0，順序為 5、8。
- **預期**　依函式「清單新到舊」約定，同日也應顯示 8、5。
- **失敗測試**　[L05 · 第 28 行](../../../tests/logic-1228/03-ledger.test.ts#L28)

<a id="case-L06"></a>

### L06　超過上限後重開少一筆（中）

[components/ledger/ledger-app.tsx:160-163](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/ledger/ledger-app.tsx#L160-L163)、[lib/ledger.ts:42-44](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/ledger.ts#L42-L44)

- **重現**　已有 20,000 筆時加一筆，接著重讀。
- **目前**　畫面持有 20,001 筆，儲存只剩 20,000 筆。
- **預期**　同一次操作兩邊應一致，若將淘汰舊帳要先告知。
- **失敗測試**　[L06 · 第 31 行](../../../tests/logic-1228/03-ledger.test.ts#L31)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、0、負數、千分位、長字、表情、前後空白、小數、純數字及科學記號 |
| 日期與時區 | 閏日、跨年、空月 |
| 清單 | 0、1、同日、20000 再加一筆 |
| 時機與競態 | 同批寫入重讀，未模擬雙頁 |
| 條件 | 取整後最少一分通過 |
| 金額與次數 | L04、L08、L09 |
| 一致性 | L06 比對畫面與儲存 |
| 可見範圍 | 僅本機測資 |
| 失敗處理 | 無效值沒有入帳，未測裝置滿載 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ L01 千分位預算不可清空舊值
✔ L02 支出接受畫面顯示的千分位格式或給格式提示
✔ L03 最小金額不可存成零
✖ L04 0.10 加 0.20 剛好花完 0.30
✖ L05 同日新支出應在舊支出上方
✖ L06 達到上限再新增一筆，重開前後的筆數應一致
✔ L07 有限大數換算成分溢位不能寫入
✔ control 正常小數、無效輸入、跨年、閏日、空月
✖ L08 純數字極大金額不能轉成無限大
✖ L09 1.005 元應四捨五入為 1.01
~~~

## 讀檔紀錄

本組 4 個檔案、695 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `components/ledger/ledger-app.tsx`、`lib/ledger.ts`、`lib/number-draft.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 14、日期與時區 6、清單 22、時機與競態 11、條件 104、金額與次數 58、一致性 31、可見範圍 10、失敗處理 8。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/ledger/ledger-app.tsx` | 409 | 88 | 1 | 1 |
| `components/ledger/ledger-icons.tsx` | 50 | 0 | 0 | 0 |
| `components/ledger/ledger-ring.tsx` | 106 | 22 | 0 | 0 |
| `lib/ledger.ts` | 130 | 21 | 1 | 3 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（13 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/rolling-number.tsx`
- `components/ui/use-own-page.ts`
- `lib/character-storage.ts`
- `lib/chat-storage.ts`
- `lib/companion-line.ts`
- `lib/future-letters.ts`
- `lib/home-glass-sides.ts`
- `lib/kv-db.ts`
- `lib/number-draft.ts`
- `lib/recent-character.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
