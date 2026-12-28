# 22　閱讀｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 2 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/22-reading.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/22-reading.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

含 reading-default-ink.test.ts。量字寬注入固定數值測演算法，未量實機字型。

## 可重現

<a id="case-RD1"></a>

### RD1　膚色修飾符被獨立分行（低）

[lib/reading-line-wrap.ts:14-29](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/reading-line-wrap.ts#L14-L29)

- **重現**　每碼點寬 1，行寬 2，輸入甲👍🏽。
- **目前**　膚色拆到次行。
- **預期**　整顆表情可放進下一行，應一起移動。
- **失敗測試**　[RD1 · 第 12 行](../../../tests/logic-1228/22-reading.test.ts#L12)

<a id="case-RD2"></a>

### RD2　標點帶字換行後超出欄寬（低）

[lib/reading-line-wrap.ts:16-29](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/reading-line-wrap.ts#L16-L29)

- **重現**　行寬 4，a、甲、。各寬 1、3、2。
- **目前**　第二行甲。寬 5。
- **預期**　無法兼顧避頭尾時回到原斷點，不能造成溢出。
- **失敗測試**　[RD2 · 第 13 行](../../../tests/logic-1228/22-reading.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空、長文、表情與標點 |
| 日期與時區 | 斷行不用日期 |
| 清單 | 空、單行、寬度恰好及超過 |
| 時機與競態 | 未測換頁時轉向 |
| 條件 | 大於與等於 |
| 金額與次數 | 行寬、縮排與字數 |
| 一致性 | 拼接保留原文 |
| 可見範圍 | 本地純文字，未測共讀權限 |
| 失敗處理 | 保留原文通過，未測 PDF 開檔失敗 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 閱讀文字顏色：沒選過才跟深淺色換，選過的照用
✔ control 空文、前縮、剛好寬度、長文不漏字
✖ RD1 表情與膚色不應拆到兩行
✖ RD2 標點回帶後仍需檢查行寬
~~~

## 讀檔紀錄

本組 22 個檔案、8,407 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/reading-line-wrap.ts`、`lib/reading-parser.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 191、日期與時區 15、清單 212、時機與競態 354、條件 1017、金額與次數 126、一致性 438、可見範圍 64、失敗處理 196。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/reading/reading-app.tsx` | 209 | 49 | 7 | 1 |
| `components/reading/reading-appearance-dialog.tsx` | 223 | 21 | 1 | 1 |
| `components/reading/reading-book-art.ts` | 90 | 15 | 0 | 0 |
| `components/reading/reading-book-flight.tsx` | 114 | 12 | 0 | 0 |
| `components/reading/reading-book.module.css` | 72 | 0 | 0 | 0 |
| `components/reading/reading-book.tsx` | 66 | 12 | 0 | 0 |
| `components/reading/reading-chrome.module.css` | 215 | 0 | 0 | 0 |
| `components/reading/reading-interaction-dialog.tsx` | 311 | 14 | 0 | 0 |
| `components/reading/reading-night.ts` | 14 | 1 | 0 | 0 |
| `components/reading/reading-panel-exit.tsx` | 45 | 9 | 0 | 0 |
| `components/reading/reading-pdf-viewer.tsx` | 684 | 99 | 10 | 2 |
| `components/reading/reading-photo.ts` | 62 | 16 | 0 | 0 |
| `components/reading/reading-shelf-shade.tsx` | 132 | 31 | 0 | 0 |
| `components/reading/reading-shelf.module.css` | 380 | 0 | 0 | 0 |
| `components/reading/reading-shelf.tsx` | 689 | 150 | 9 | 3 |
| `components/reading/reading-viewer.tsx` | 3043 | 654 | 37 | 10 |
| `lib/reading-appearance.ts` | 165 | 24 | 8 | 4 |
| `lib/reading-engine.ts` | 475 | 54 | 9 | 0 |
| `lib/reading-line-wrap.ts` | 36 | 11 | 0 | 0 |
| `lib/reading-parser.ts` | 960 | 194 | 22 | 5 |
| `lib/reading-storage.ts` | 359 | 28 | 34 | 5 |
| `lib/reading-types.ts` | 63 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（27 個，另按所屬組別查核）</summary>

- `components/chat/message-bubble.tsx`
- `components/ui/form.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `lib/bilingual-prompt-defaults.ts`
- `lib/bilingual-text.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/chat-storage.ts`
- `lib/dom-scroll.ts`
- `lib/idb-open.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/model-wrap.ts`
- `lib/number-draft.ts`
- `lib/own-ink.ts`
- `lib/photo-tone.ts`
- `lib/rich-message-parser.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/steady-tap.ts`
- `lib/use-page-draft.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
