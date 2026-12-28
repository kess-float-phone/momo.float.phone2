# 14　背單字｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 8 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/14-vocab.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/14-vocab.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

對照含專案既有的 tests/memory/vocab.test.ts，另加日期及 ID 測例。

## 可重現

<a id="case-V01"></a>

### V01　無效日期讓單字永遠排不到（中）

[lib/vocab.ts:34-49](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/vocab.ts#L34-L49)、[lib/vocab.ts:102-104](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/vocab.ts#L102-L104)

- **重現**　舊資料 due 為 bad，載入今日複習。
- **目前**　單字載入但永不小於等於 YYYY-MM-DD。
- **預期**　如同缺值補回今日，或明確提示修復。
- **失敗測試**　[V01 · 第 11 行](../../../tests/logic-1228/14-vocab.test.ts#L11)

<a id="case-V02"></a>

### V02　補配單字 ID 能產生重複（低）

[lib/vocab.ts:39-48](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/vocab.ts#L39-L48)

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

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 滿了就不加，最早的字留著，放不下的交還
✔ 缺複習日、格數的字補上後照常輪得到
✔ 結束那一句：空白、錯誤都用內建句，只送一次
✔ 音標：寫在單字後面或意思前面都拆得出來，文法註記和一般斜線不誤認，看不準就照原樣
✔ 喇叭：只給英文字，沒有英文語音就沒有
✔ 一次貼很多：音標裡的冒號、連字號不當分隔，其他斜線寫法跟以前一樣
✔ 書籤是選填欄位：讀回、答題後都留著，沒加的字不會多出欄位
✔ control 閏年跨月與換行
✖ V01 非法複習日不可讓單字永久消失
✖ V02 補配缺少的 ID 不能撞到原有 ID
~~~

## 讀檔紀錄

本組 3 個檔案、814 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/vocab.ts`、`lib/vocab-speech.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 28、日期與時區 2、清單 42、時機與競態 16、條件 123、金額與次數 18、一致性 20、可見範圍 36、失敗處理 14。不代表測例數或覆蓋率。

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

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
