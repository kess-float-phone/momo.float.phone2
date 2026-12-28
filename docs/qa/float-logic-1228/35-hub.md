# 35　資源集市｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 3 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/35-hub.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/35-hub.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-HU1"></a>

### HU1　收到一般文字也顯示送花成功並占用當日名額（中）

[lib/resource-hub-flowers.ts:49-62](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/resource-hub-flowers.ts#L49-L62)

- **重現**　假端點回 HTTP 200 及讀取中文字。
- **目前**　回 true 並記錄當日已送。
- **預期**　沒有成功確認時回 false、允許重試。
- **失敗測試**　[HU1 · 第 11 行](../../../tests/logic-1228/35-hub.test.ts#L11)

<a id="case-HU2"></a>

### HU2　不同來源相同路徑共用本機送花額度（低）

[lib/resource-hub-flowers.ts:29-43](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/resource-hub-flowers.ts#L29-L43)、[lib/resource-hub-flowers.ts:49-51](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/resource-hub-flowers.ts#L49-L51)

- **重現**　模擬兩個獨立來源端點，檔名都 book/x。
- **目前**　第二次直接 false。
- **預期**　獨立資源庫應分開判斷。若兩端只是同庫鏡像則可共用。
- **失敗測試**　[HU2 · 第 15 行](../../../tests/logic-1228/35-hub.test.ts#L15)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 非 JSON、空白與標記 |
| 日期與時區 | 同日去重，UTC 換日策略未與服務比對 |
| 清單 | 重複與同路徑 |
| 時機與競態 | 失敗重試、連送 |
| 條件 | HTTP 狀態與回應內容 |
| 金額與次數 | 重送及去重 |
| 一致性 | 成功與已送標記 |
| 可見範圍 | 不同來源同一路徑 |
| 失敗處理 | 含 resource-hub-plain-text，送花只用本地假回應 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 純文字的地方不露出貼紙和排版標記
✔ 不是標記的方括號照原樣留著
✔ control 同日第二次不發送、失敗允許重試
✖ HU1 200 但非 JSON 的回應不可記作已送花
✖ HU2 同名檔案分屬兩個來源不應互相占用名額
~~~

## 讀檔紀錄

本組 13 個檔案、5,874 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/resource-hub-flowers.ts`、`lib/resource-hub-client.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 134、日期與時區 14、清單 86、時機與競態 241、條件 530、金額與次數 35、一致性 293、可見範圍 169、失敗處理 223。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/resource-hub/market-icons.tsx` | 44 | 4 | 0 | 0 |
| `components/resource-hub/market.css` | 226 | 0 | 0 | 0 |
| `components/resource-hub/pixel-stickers.tsx` | 382 | 9 | 0 | 0 |
| `components/resource-hub/resource-hub-app.tsx` | 2704 | 302 | 18 | 14 |
| `components/resource-hub/rich-editor.tsx` | 401 | 75 | 0 | 1 |
| `components/resource-hub/rich-text.tsx` | 95 | 14 | 0 | 0 |
| `lib/resource-hub-client.ts` | 764 | 161 | 64 | 10 |
| `lib/resource-hub-flowers.ts` | 111 | 22 | 5 | 5 |
| `lib/resource-hub-identity.ts` | 107 | 14 | 2 | 1 |
| `lib/resource-hub-profile.ts` | 111 | 14 | 1 | 2 |
| `lib/resource-hub-review.ts` | 320 | 37 | 29 | 8 |
| `lib/resource-hub-types.ts` | 123 | 3 | 0 | 0 |
| `lib/resource-hub-upload.ts` | 486 | 61 | 41 | 6 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（26 個，另按所屬組別查核）</summary>

- `components/chat/media-preview-overlay.tsx`
- `lib/black-market-storage.ts`
- `lib/character-storage.ts`
- `lib/character-worldbook-transfer.ts`
- `lib/chat-plugin-loader.ts`
- `lib/chat-status-region.ts`
- `lib/chat-storage.ts`
- `lib/community-contrib.ts`
- `lib/connection-error-text.ts`
- `lib/css-scheme-storage.ts`
- `lib/custom-app-registration.ts`
- `lib/custom-app-storage.ts`
- `lib/download-utils.ts`
- `lib/game-creator-guide.ts`
- `lib/game-storage.ts`
- `lib/kv-db.ts`
- `lib/mixology/storage.ts`
- `lib/mixology/transfer.ts`
- `lib/mixology/types.ts`
- `lib/preset-entry-import.ts`
- `lib/server-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/theme-package.ts`
- `lib/theme-storage.ts`
- `lib/use-return-scroll.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
