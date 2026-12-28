# 17　音樂｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 5 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/17-music.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/17-music.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

含 music-queue.test.ts。時間對齊用合成字母，無音檔。

## 可重現

<a id="case-MU1"></a>

### MU1　只差 20ms 卻對不到對照行（低）

[lib/music-lyrics.ts:34-43](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/music-lyrics.ts#L34-L43)

- **重現**　原行 1.24 秒，對照 1.26 秒。
- **目前**　無結果。
- **預期**　差距小於註解的 0.5 秒且僅一筆，應配對。
- **失敗測試**　[MU1 · 第 10 行](../../../tests/logic-1228/17-music.test.ts#L10)

<a id="case-MU2"></a>

### MU2　同半秒第二筆覆寫準確對應（低）

[lib/music-lyrics.ts:38-42](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/music-lyrics.ts#L38-L42)

- **重現**　兩側時間均為 1.01 及 1.10 秒。
- **目前**　兩行均配到 Y。
- **預期**　精確命中應分別配 X 與 Y。
- **失敗測試**　[MU2 · 第 11 行](../../../tests/logic-1228/17-music.test.ts#L11)

<a id="case-MU3"></a>

### MU3　正偏移有加號就被忽略（低）

[lib/music-lyrics.ts:15-28](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/music-lyrics.ts#L15-L28)

- **重現**　比較 +200 和 200 毫秒。
- **目前**　同一行為 1 秒與 1.2 秒。
- **預期**　兩者皆為 1.2 秒。
- **失敗測試**　[MU3 · 第 14 行](../../../tests/logic-1228/17-music.test.ts#L14)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 單字母測資、空白、換行與小數 |
| 日期與時區 | 相對時間，無日曆轉換 |
| 清單 | 空、重複與超過佇列上限 |
| 時機與競態 | 多時標與短間隔 |
| 條件 | 起點等號 |
| 金額與次數 | 半秒四捨五入 |
| 一致性 | 原文與對照行 |
| 可見範圍 | 關閉一起聽只影響該場次 |
| 失敗處理 | 未測外部播放故障 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 播放佇列：照畫面清單的順序，點的那首用新資料
✔ 播放佇列：重複只留一筆；清單裡沒有的歌放最前面
✔ 播放佇列：超過上限時仍包含點的那首，後面接得下去
✔ 懸浮播放器：預設位置展開後整張卡片留在畫面內，收合位置不變
✔ control 空、多時標、精確邊界和場次隔離
✖ MU1 相隔 20ms 的文字也要配對
✖ MU2 同半秒內精確對上的第一筆不能被第二筆蓋掉
✖ MU3 明寫正號和省略正號的偏移量相同
~~~

## 讀檔紀錄

本組 16 個檔案、5,659 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/music-lyrics.ts`、`lib/music-queue.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 79、日期與時區 43、清單 143、時機與競態 342、條件 762、金額與次數 127、一致性 245、可見範圍 17、失敗處理 236。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/music/cover-image.tsx` | 12 | 2 | 0 | 0 |
| `components/music/mini-app-window.tsx` | 156 | 9 | 0 | 0 |
| `components/music/music-app.tsx` | 2002 | 335 | 20 | 7 |
| `components/music/music-artist.tsx` | 203 | 34 | 2 | 0 |
| `components/music/music-comments.tsx` | 258 | 50 | 3 | 0 |
| `components/music/music-float.tsx` | 240 | 38 | 0 | 0 |
| `components/music/music-player.tsx` | 706 | 114 | 4 | 1 |
| `lib/music-action-queue.ts` | 66 | 12 | 0 | 0 |
| `lib/music-api-defaults.ts` | 24 | 4 | 0 | 0 |
| `lib/music-bg.ts` | 124 | 18 | 0 | 4 |
| `lib/music-context.tsx` | 475 | 61 | 8 | 3 |
| `lib/music-control-bridge.ts` | 35 | 0 | 0 | 0 |
| `lib/music-lyrics.ts` | 128 | 23 | 0 | 0 |
| `lib/music-queue.ts` | 19 | 4 | 0 | 0 |
| `lib/music-service.ts` | 1029 | 228 | 88 | 50 |
| `lib/music-storage.ts` | 182 | 22 | 16 | 1 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（12 個，另按所屬組別查核）</summary>

- `components/ui/css-scheme-picker.tsx`
- `components/ui/session-custom-css.tsx`
- `lib/chat-engine.ts`
- `lib/cover-color.ts`
- `lib/cross-app-timeline.ts`
- `lib/css-examples.ts`
- `lib/dom-scroll.ts`
- `lib/float-position.ts`
- `lib/idb-open.ts`
- `lib/kv-db.ts`
- `lib/storage-health.ts`
- `lib/theme-storage.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
