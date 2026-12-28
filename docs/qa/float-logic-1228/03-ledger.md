# 03　記帳｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**7 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/03-ledger.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/03-ledger.test.ts
```

用 extract.ts 從 TSX 取出原始 add、commit、saveBudget 和 percentText，代入 React 狀態替身，跑真正的本機存取及彙總。測試以同一輸入操作函式為界，沒有模擬系統鍵盤。

## 可重現

### L01　預算輸入帶逗號的新值，原預算被清空（高）

[components/ledger/ledger-app.tsx:188-193](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L188-L193)

- **重現**　原值 1500，輸入 2,000，按存後重讀。
- **目前**　預算為 0。
- **預期**　合法千分位存成 2000，或拒絕儲存並保留 1500。
- **失敗測試**　[L01 · 第 16 行](../../../tests/logic-1228/03-ledger.test.ts#L16)

### L02　千分位支出按記一筆沒有入帳（中）

[components/ledger/ledger-app.tsx:167-172](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L167-L172)

- **重現**　貼上 1,200，按記一筆。
- **目前**　沒有新增，只要求金額欄聚焦，沒有格式提示。
- **預期**　照畫面顯示格式接受千分位並存成 1200。若產品決定拒絕，需提示並調整驗收條件。
- **失敗測試**　[L02 · 第 19 行](../../../tests/logic-1228/03-ledger.test.ts#L19)

### L03　支出取整後變成零仍增加筆數（中）

[components/ledger/ledger-app.tsx:168-181](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L168-L181)

- **重現**　輸入 0.001 再記一筆。
- **目前**　新增一筆金額 0 的支出。
- **預期**　取整後必須仍大於零才能入帳。
- **失敗測試**　[L03 · 第 22 行](../../../tests/logic-1228/03-ledger.test.ts#L22)

### L04　剛好花完卻顯示 101%（中）

[lib/ledger.ts:63-76](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/ledger.ts#L63-L76)、[components/ledger/ledger-app.tsx:64-68](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L64-L68)、[components/ledger/ledger-app.tsx:153-154](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L153-L154)

- **重現**　預算 0.30，同月兩筆 0.10 及 0.20。
- **目前**　合計浮點誤差觸發超支，percentText 回傳 101%。
- **預期**　金額以分比較，剛好花完顯示 100%。
- **失敗測試**　[L04 · 第 23 行](../../../tests/logic-1228/03-ledger.test.ts#L23)

### L05　同日新增的流水在較舊紀錄下方（低）

[lib/ledger.ts:62-77](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/ledger.ts#L62-L77)、[components/ledger/ledger-app.tsx:181](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L181)、[components/ledger/ledger-app.tsx:373](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L373)

- **重現**　同日先記 5 元、再記 8 元，依原本附加順序取得當月清單。
- **目前**　同日比較回傳 0，順序為 5、8。
- **預期**　依函式「清單新到舊」約定，同日也應顯示 8、5。
- **失敗測試**　[L05 · 第 27 行](../../../tests/logic-1228/03-ledger.test.ts#L27)

### L06　超過上限後重開少一筆（中）

[components/ledger/ledger-app.tsx:157-160](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L157-L160)、[lib/ledger.ts:42-44](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/ledger.ts#L42-L44)

- **重現**　已有 20,000 筆時加一筆，接著重讀。
- **目前**　畫面持有 20,001 筆，儲存只剩 20,000 筆。
- **預期**　同一次操作兩邊應一致，若將淘汰舊帳要先告知。
- **失敗測試**　[L06 · 第 30 行](../../../tests/logic-1228/03-ledger.test.ts#L30)

### L07　有限的超大數換算成分後變成無限大（中）

[components/ledger/ledger-app.tsx:168-181](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/components/ledger/ledger-app.tsx#L168-L181)、[lib/ledger.ts:35-43](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/ledger.ts#L35-L43)

- **重現**　在文字欄貼上 1e307 再新增。
- **目前**　寫入物件的 amount 為 Infinity，無法以 JSON 數字保存。
- **預期**　換算成分後仍必須是安全的有限數字，超出範圍要拒絕。
- **失敗測試**　[L07 · 第 34 行](../../../tests/logic-1228/03-ledger.test.ts#L34)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、0、負數、千分位、長字、表情、空白換行、極小小數及科學記號。全形數字暫無接受格式規格。 |
| 日期與時區 | 閏日、跨年與空月測過。未改時區跑 UI。 |
| 清單 | 0、1、同日、20,000 再加一筆。未測看著明細時刪除。 |
| 時機與競態 | 同批寫入後重讀。未模擬雙分頁競寫及網路中斷。 |
| 條件 | 先判大於 0 才取整，理應再驗分。 |
| 金額與次數 | L03、L04、L07。 |
| 一致性 | L06 比較畫面狀態與儲存結果。 |
| 可見範圍 | 只測本機流水，未送角色回顧。 |
| 失敗處理 | 無效金額僅返回輸入框。未模擬裝置滿載。 |

## 讀檔紀錄

本組 4 個檔案、684 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `components/ledger/ledger-app.tsx`、`lib/ledger.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/ledger/ledger-app.tsx` | 398 | 88 | 1 | 1 |
| `components/ledger/ledger-icons.tsx` | 50 | 0 | 0 | 0 |
| `components/ledger/ledger-ring.tsx` | 106 | 22 | 0 | 0 |
| `lib/ledger.ts` | 130 | 21 | 1 | 3 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（12 個，另按所屬組別查核）</summary>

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
- `lib/recent-character.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
