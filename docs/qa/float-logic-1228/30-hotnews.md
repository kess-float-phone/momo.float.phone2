# 30　熱點｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 7 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/30-hotnews.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/30-hotnews.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-HN1"></a>

### HN1　整批新聞失效時仍存成空日報（中）

[lib/hot-news.ts:31-50](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/hot-news.ts#L31-L50)、[lib/hot-news.ts:84-87](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/hot-news.ts#L84-L87)

- **重現**　先存正常日報，下一次成功回傳 items 為 null 和空物件組成的陣列。
- **目前**　清洗後零筆，覆寫舊日報。
- **預期**　原本非空、整批失效應提示並留下舊版。
- **失敗測試**　[HN1 · 第 10 行](../../../tests/logic-1228/30-hotnews.test.ts#L10)

<a id="case-HN2"></a>

### HN2　較舊的回應會覆寫新版日報（中）

[lib/hot-news.ts:63-87](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/hot-news.ts#L63-L87)

- **重現**　第一個請求先等，第二個先存較新時間，再回舊資料。
- **目前**　快取 updatedAt 倒退。
- **預期**　以版本或最後有效請求判斷是否可寫。
- **失敗測試**　[HN2 · 第 14 行](../../../tests/logic-1228/30-hotnews.test.ts#L14)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空字、空項及非結構資料 |
| 日期與時區 | 整小時前後與未來 |
| 清單 | 單則及整批失效 |
| 時機與競態 | 舊請求晚回 |
| 條件 | 空陣列與格式錯誤 |
| 金額與次數 | 分鐘與小時取整 |
| 一致性 | 新舊快取時間 |
| 可見範圍 | 無角色參數 |
| 失敗處理 | 含 hot-news-text 測試，請求皆模擬 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ Google 新聞編碼過的摘要：不露標籤和網址；跟標題重複就不顯示
✔ 被切斷的標籤、裸露長網址、%XX 編碼都清掉，正文留著
✔ 壞資料：少欄位、型別錯的只略過那幾則
✔ 抓不到、回的不是資料：說得出原因，上次那份還在
✔ 伺服器：全部來源都連不上時回錯誤，不回空清單；連上就照常
✔ 顯示用：切一半的標籤、少分號的實體碼、沒寫 https 的網址都不露出來，正常的字不動
✔ control 一小時界線及未來
✖ HN1 整批無效項目不能把上次日報存成空的
✖ HN2 較舊請求最後完成不能蓋新版
~~~

## 讀檔紀錄

本組 3 個檔案、449 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/hot-news.ts`、`lib/hot-news-text.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 32、日期與時區 7、清單 9、時機與競態 17、條件 65、金額與次數 4、一致性 12、可見範圍 5、失敗處理 21。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/hotnews/hot-news-app.tsx` | 260 | 55 | 1 | 1 |
| `lib/hot-news-text.ts` | 89 | 12 | 0 | 2 |
| `lib/hot-news.ts` | 100 | 19 | 2 | 2 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（4 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/page-shell.tsx`
- `lib/cross-app-timeline.ts`
- `lib/kv-db.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
