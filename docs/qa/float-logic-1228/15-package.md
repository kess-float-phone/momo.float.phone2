# 15　包裹｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 5 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/15-package.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/15-package.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

含既有 package-track.test.ts。兩個失敗案例均以異常舊資料重現。正常修改單號會清掉舊快照。

## 可重現

<a id="case-PK1"></a>

### PK1　一筆末端單號型別錯讓整份包裹讀成空（高）

[lib/package-storage.ts:81-83](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/package-storage.ts#L81-L83)、[lib/package-storage.ts:92-116](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/package-storage.ts#L92-L116)

- **重現**　儲存兩件，第二件 lastMileNumber 用數字 12345678，重讀。
- **目前**　第一件也找不到，整次載入回空，未證實永久刪除。
- **預期**　逐筆隔離錯誤，仍顯示正常包裹。
- **失敗測試**　[PK1 · 第 10 行](../../../tests/logic-1228/15-package.test.ts#L10)

<a id="case-PK2"></a>

### PK2　沒有相符單號還會顯示其他單號快照（中）

[lib/package-storage.ts:160-169](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/package-storage.ts#L160-L169)、[components/package/package-app.tsx:418-422](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/package/package-app.tsx#L418-L422)

- **重現**　包裹 A 只留舊單 B 的送達快照。
- **目前**　latestSnapshot 回傳 B 已送達。
- **預期**　無匹配單號時應回 null。
- **失敗測試**　[PK2 · 第 13 行](../../../tests/logic-1228/15-package.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 單號長度 7、8、64、65，空白、換行及全形 |
| 日期與時區 | 未跨日，快照優先順序 |
| 清單 | 兩件中一筆異常 |
| 時機與競態 | 更新中新增及刪除，假 API |
| 條件 | 主單和末端都到才送達 |
| 金額與次數 | 不重試 |
| 一致性 | 主單號與快照 |
| 可見範圍 | 不同編號混用，未測帳號切換 |
| 失敗處理 | 壞快照與失敗原因 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 一個接一個查：前面查到的不會被後面蓋掉，等的時候新加的、刪掉的也算數
✔ 快照缺欄位、型別錯：補空，認不得的狀態當尚未查詢到
✔ 失敗說得出原因，也不自己再送一次
✔ 全部更新跳過已送達的；有末端單號的要兩段都送達才算
✔ control 單號 7/8/64/65 和空白
✖ PK1 一筆數字型末端單號不能害其他包裹消失
✖ PK2 不相關舊單號快照不能當成現有單號結果
~~~

## 讀檔紀錄

本組 3 個檔案、1,248 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/package-storage.ts`、`components/package/package-app.tsx`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 42、日期與時區 12、清單 27、時機與競態 35、條件 172、金額與次數 9、一致性 38、可見範圍 8、失敗處理 90。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/package/package-app.tsx` | 931 | 167 | 4 | 2 |
| `lib/package-storage.ts` | 176 | 31 | 0 | 2 |
| `lib/package-tracking.ts` | 141 | 29 | 2 | 1 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（4 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/page-shell.tsx`
- `lib/generation-runs.ts`
- `lib/kv-db.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
