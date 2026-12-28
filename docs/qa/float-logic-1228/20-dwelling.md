# 20　棲所｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/20-dwelling.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/20-dwelling.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-DW1"></a>

### DW1　同名兩桌只更新一桌，另一桌物品也被取代（中）

[lib/dwelling-regenerate.ts:26-44](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/dwelling-regenerate.ts#L26-L44)

- **重現**　兩桌 a、b 同名，結果只回 a 的物品。
- **目前**　b 也被套成 a。
- **預期**　已有明確 ID 配對後不要重用，保留 b。
- **失敗測試**　[DW1 · 第 12 行](../../../tests/logic-1228/20-dwelling.test.ts#L12)

<a id="case-DW2"></a>

### DW2　補上的物品 ID 與同桌現有編號相撞（中）

[lib/dwelling-regenerate.ts:43-48](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/dwelling-regenerate.ts#L43-L48)

- **重現**　桌 a 第一個物品叫 a_item_2，第二個缺編號。
- **目前**　兩者均為 a_item_2。
- **預期**　補配前排除已占用的 ID。
- **失敗測試**　[DW2 · 第 16 行](../../../tests/logic-1228/20-dwelling.test.ts#L16)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 缺 ID 與同名 |
| 日期與時區 | 合併無日期參數 |
| 清單 | 0、1、同名兩桌 |
| 時機與競態 | 等待生成回錯 |
| 條件 | ID 優先與回退 |
| 金額與次數 | 失敗 0 次提交 |
| 一致性 | 物品歸屬 |
| 可見範圍 | 限同房間兩個家具，未測跨角 |
| 失敗處理 | 模擬斷線舊資料保留 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control ID 優先、無資料不覆蓋、斷線不提交
✖ DW1 同名兩桌不能把已用過的資料套到另一桌
✖ DW2 自動補齊物品編號不能和有效編號撞號
~~~

## 讀檔紀錄

本組 7 個檔案、1,878 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/dwelling-regenerate.ts`、`lib/dwelling-engine.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 27、日期與時區 3、清單 27、時機與競態 71、條件 230、金額與次數 1、一致性 181、可見範圍 16、失敗處理 94。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/dwelling/dwelling-app.tsx` | 541 | 107 | 12 | 1 |
| `components/dwelling/room-view.tsx` | 504 | 90 | 0 | 1 |
| `lib/dwelling-engine.ts` | 388 | 74 | 9 | 5 |
| `lib/dwelling-image.ts` | 127 | 19 | 1 | 1 |
| `lib/dwelling-item-page.ts` | 37 | 15 | 0 | 0 |
| `lib/dwelling-regenerate.ts` | 53 | 14 | 2 | 0 |
| `lib/dwelling-storage.ts` | 228 | 11 | 6 | 8 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（21 個，另按所屬組別查核）</summary>

- `components/ui/story-html-renderer.tsx`
- `lib/api-helpers.ts`
- `lib/calendar-storage.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/desktop-config.ts`
- `lib/durable-table.ts`
- `lib/image-generation-binding.ts`
- `lib/image-generation-service.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/media-cache-storage.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-usage-log.ts`
- `lib/prompt-time.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
