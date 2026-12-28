# 33　築境｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 3 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/33-world.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/33-world.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

以 TypeScript 定位實際輸入、按鈕與排列三個事件函式，React 狀態用本機變數，使用專案的 three 做座標計算。未操作 WebGL 畫布。

## 可重現

<a id="case-WB1"></a>

### WB1　清空陣列間距仍用舊值生成（中）

[components/world-builder/PropertyPanel.tsx:323-340](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/world-builder/PropertyPanel.tsx#L323-L340)、[components/world-builder/WorldBuilder.tsx:182-210](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/world-builder/WorldBuilder.tsx#L182-L210)

- **重現**　原間距 2，清空輸入並按生成，數量 3。
- **目前**　仍新增 2 件。
- **預期**　空值應阻止生成並請人補填。
- **失敗測試**　[WB1 · 第 25 行](../../../tests/logic-1228/33-world.test.ts#L25)

<a id="case-WB2"></a>

### WB2　零間距按下無效果卻關閉面板（低）

[components/world-builder/PropertyPanel.tsx:335-341](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/world-builder/PropertyPanel.tsx#L335-L341)、[components/world-builder/WorldBuilder.tsx:182-187](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/world-builder/WorldBuilder.tsx#L182-L187)

- **重現**　間距填 0 按生成。
- **目前**　沒有副本也沒有提示，面板關閉。
- **預期**　保留面板提示間距不能為零，或先停用。
- **失敗測試**　[WB2 · 第 26 行](../../../tests/logic-1228/33-world.test.ts#L26)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、0、0.5 |
| 日期與時區 | 排列無日期 |
| 清單 | 三件含原物件 |
| 時機與競態 | 生成中關閉、連按 |
| 條件 | 零值與空欄 |
| 金額與次數 | 應新增兩份 |
| 一致性 | 欄位與實際採用值 |
| 可見範圍 | 單一場景，未測跨角色 |
| 失敗處理 | 含 world-builder-generate 重試檢查 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 築境生成模型：失敗後可以自己再試，生成中和等著收下成品時不能重送
✔ 築境生成模型：生成中關視窗只收起來，有成品先問，其餘直接關
✔ control 小數間距、數量含本體
✖ WB1 清空間距不應使用舊數值建立副本
✖ WB2 0 間距不生成時應保留面板讓人更正
~~~

## 讀檔紀錄

本組 16 個檔案、3,295 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `components/world-builder/PropertyPanel.tsx`、`components/world-builder/WorldBuilder.tsx`、`components/world-builder/generate-flow.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 62、日期與時區 1、清單 44、時機與競態 127、條件 289、金額與次數 33、一致性 154、可見範圍 6、失敗處理 65。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/world-builder/GenerateModal.tsx` | 593 | 105 | 32 | 3 |
| `components/world-builder/ImportModal.tsx` | 108 | 10 | 2 | 0 |
| `components/world-builder/ModelPalette.tsx` | 103 | 7 | 2 | 2 |
| `components/world-builder/PropertyPanel.tsx` | 349 | 20 | 0 | 0 |
| `components/world-builder/SceneSaveLoadModal.tsx` | 146 | 17 | 4 | 0 |
| `components/world-builder/SceneViewport.tsx` | 792 | 104 | 0 | 1 |
| `components/world-builder/SettingsModal.tsx` | 141 | 7 | 0 | 1 |
| `components/world-builder/WbConfirm.tsx` | 25 | 0 | 0 | 0 |
| `components/world-builder/WorldBuilder.tsx` | 403 | 57 | 7 | 3 |
| `components/world-builder/generate-flow.ts` | 9 | 3 | 0 | 0 |
| `components/world-builder/legacy-model-urls.ts` | 32 | 1 | 0 | 0 |
| `components/world-builder/model-db.ts` | 102 | 6 | 6 | 0 |
| `components/world-builder/model-optimize.ts` | 92 | 13 | 9 | 2 |
| `components/world-builder/scene-db.ts` | 135 | 13 | 9 | 1 |
| `components/world-builder/scene-store.ts` | 147 | 12 | 1 | 0 |
| `components/world-builder/thumbnail-generator.ts` | 118 | 11 | 4 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（6 個，另按所屬組別查核）</summary>

- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/desktop-config.ts`
- `lib/download-utils.ts`
- `lib/ios-standalone.ts`
- `lib/kv-db.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
