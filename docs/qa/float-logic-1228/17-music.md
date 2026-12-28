# 17　音樂｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 5 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/17-music.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/17-music.test.ts
```

含 music-queue.test.ts。時間對齊用合成字母，無音檔。

## 可重現

### MU1　只差 20ms 卻對不到對照行（低）

[lib/music-lyrics.ts:34-43](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/music-lyrics.ts#L34-L43)

- **重現**　原行 1.24 秒，對照 1.26 秒。
- **目前**　無結果。
- **預期**　差距小於註解的 0.5 秒且僅一筆，應配對。
- **失敗測試**　[MU1 · 第 10 行](../../../tests/logic-1228/17-music.test.ts#L10)

### MU2　同半秒第二筆覆寫準確對應（低）

[lib/music-lyrics.ts:38-42](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/music-lyrics.ts#L38-L42)

- **重現**　兩側時間均為 1.01 及 1.10 秒。
- **目前**　兩行均配到 Y。
- **預期**　精確命中應分別配 X 與 Y。
- **失敗測試**　[MU2 · 第 11 行](../../../tests/logic-1228/17-music.test.ts#L11)

### MU3　正偏移有加號就被忽略（低）

[lib/music-lyrics.ts:15-28](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/music-lyrics.ts#L15-L28)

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

## 讀檔紀錄

本組 16 個檔案、5,659 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/music-lyrics.ts`、`lib/music-queue.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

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

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
