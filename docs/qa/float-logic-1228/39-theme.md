# 39　主題｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 7 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/39-theme.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/39-theme.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

TC1、TC2 執行調色函式。TC3 模擬 canvas 已讀回 alpha=0，對照卡片預設 0.7，未操作實機。

## 可重現

<a id="case-TC1"></a>

### TC1　合法四位色碼變不透明黑（低）

[components/phone-theme-app.tsx:924-940](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/phone-theme-app.tsx#L924-L940)、[components/phone-theme-app.tsx:1049-1057](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/phone-theme-app.tsx#L1049-L1057)

- **重現**　比對 #f000 與 #ff000000。
- **目前**　前者不透明黑。
- **預期**　皆為透明紅。
- **失敗測試**　[TC1 · 第 11 行](../../../tests/logic-1228/39-theme.test.ts#L11)

<a id="case-TC2"></a>

### TC2　新版 CSS 色彩語法預覽錯誤（低）

[components/phone-theme-app.tsx:924-939](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/phone-theme-app.tsx#L924-L939)

- **重現**　解析 rgb(255 0 0 / 50%)。
- **目前**　不透明黑。
- **預期**　應為半透明紅。
- **失敗測試**　[TC2 · 第 12 行](../../../tests/logic-1228/39-theme.test.ts#L12)

<a id="case-TC3"></a>

### TC3　完全透明主題色被當成沒設定（低）

[components/phone-theme-app.tsx:915](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/phone-theme-app.tsx#L915)、[components/phone-theme-app.tsx:943-961](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/phone-theme-app.tsx#L943-L961)、[components/phone-theme-app.tsx:1049-1050](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/phone-theme-app.tsx#L1049-L1050)

- **重現**　外殼提供透明卡片背景，canvas 回傳 alpha 0。
- **目前**　色塊未記錄，退回預設 70%。
- **預期**　保留 0%。
- **失敗測試**　[TC3 · 第 13 行](../../../tests/logic-1228/39-theme.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 0、小數、空格、百分比與短色碼 |
| 日期與時區 | 顏色不依日期 |
| 清單 | 單個色塊及缺值 |
| 時機與競態 | 讀回樣式，未驗證實機切換 |
| 條件 | 0 與缺值不同 |
| 金額與次數 | 百分比、透明度 |
| 一致性 | 實色與設定頁預覽 |
| 可見範圍 | 無角色輸入 |
| 失敗處理 | 未知寫法退黑色，含 theme-font、theme-frost |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 存過舊預設字型的主題，當成沒指定字型
✔ 美化包有設字型：沒選過模式照美化包，選過就照模式
✔ 上傳字型一直最優先
✔ 任何主題色：玻璃都薄，兩段天空上的標題和次要字都過 4.5
✔ 淺粉主題：淺藍天空上用主題的深字，雲海上換淺字；深色整片都是淺字
✔ 從天空捲到雲海都用同一種：字只有一種深淺，兩段都過 4.5，深色主題照舊薄薄的
✔ control 透明、全不透明、短碼與小數來回
✖ TC1 四位透明短碼與八位長碼應一致
✖ TC2 空格斜線寫法的 CSS 顏色不應顯示成黑色
✖ TC3 全透明的已套用主題色也要讀回
~~~

## 讀檔紀錄

本組 26 個檔案、9,052 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `components/phone-theme-app.tsx`、`lib/theme-font.ts`、`lib/theme-frost.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 184、日期與時區 19、清單 156、時機與競態 166、條件 928、金額與次數 133、一致性 304、可見範圍 43、失敗處理 340。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/color-scheme-picker.tsx` | 41 | 5 | 0 | 0 |
| `components/color-scheme-sync.tsx` | 28 | 0 | 0 | 0 |
| `components/css-import-enhancer.tsx` | 10 | 0 | 0 | 0 |
| `components/phone-theme-app.tsx` | 2075 | 187 | 33 | 12 |
| `components/use-wallpaper-ink.ts` | 396 | 151 | 0 | 0 |
| `components/wallpaper-ink.css` | 45 | 0 | 0 | 0 |
| `lib/color-scheme.ts` | 64 | 10 | 0 | 2 |
| `lib/cover-color.ts` | 76 | 6 | 0 | 1 |
| `lib/css-asset-storage.ts` | 137 | 51 | 0 | 1 |
| `lib/css-asset-tools.ts` | 1166 | 212 | 30 | 1 |
| `lib/css-boost.ts` | 283 | 98 | 0 | 0 |
| `lib/css-examples.ts` | 2096 | 0 | 0 | 0 |
| `lib/css-scheme-storage.ts` | 59 | 2 | 0 | 1 |
| `lib/css-scoper.ts` | 178 | 39 | 0 | 0 |
| `lib/hand-fonts.ts` | 119 | 21 | 8 | 2 |
| `lib/home-glass-sides.ts` | 113 | 19 | 0 | 0 |
| `lib/home-glass.ts` | 133 | 27 | 0 | 0 |
| `lib/signature-image.ts` | 113 | 26 | 1 | 1 |
| `lib/theme-font.ts` | 20 | 7 | 0 | 0 |
| `lib/theme-frost.ts` | 87 | 25 | 0 | 0 |
| `lib/theme-package.ts` | 538 | 84 | 12 | 1 |
| `lib/theme-preset-storage.ts` | 206 | 48 | 0 | 1 |
| `lib/theme-storage.ts` | 381 | 48 | 19 | 2 |
| `lib/theme-types.ts` | 392 | 61 | 0 | 0 |
| `lib/ui-accent-colors.ts` | 39 | 0 | 0 | 0 |
| `lib/wallpaper-ink.ts` | 257 | 34 | 1 | 2 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（30 個，另按所屬組別查核）</summary>

- `components/desktop-customizer.tsx`
- `components/icon-glyph.tsx`
- `components/ui/css-scheme-picker.tsx`
- `components/ui/glass-icon.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `components/widgets/diy-widget-editor.tsx`
- `components/widgets/widget-renderer.tsx`
- `lib/canvas-encode.ts`
- `lib/custom-app-storage.ts`
- `lib/custom-app-types.ts`
- `lib/desktop-appearance.ts`
- `lib/desktop-config.ts`
- `lib/desktop-layout-storage.ts`
- `lib/download-utils.ts`
- `lib/idb-open.ts`
- `lib/image-generation-binding.ts`
- `lib/image-generation-service.ts`
- `lib/kv-db.ts`
- `lib/media-cache-storage.ts`
- `lib/photo-tone.ts`
- `lib/pwa-display-mode.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/storage-health.ts`
- `lib/tool-executor.ts`
- `lib/top-color.ts`
- `lib/use-return-scroll.ts`
- `lib/widget-storage.ts`
- `lib/widget-types.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
