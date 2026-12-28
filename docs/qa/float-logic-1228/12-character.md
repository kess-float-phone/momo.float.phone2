# 12　角色與世界書｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/12-character.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/12-character.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

採用正式讀卡及觸發函式，未計為實際送給模型的命中率。

## 可重現

<a id="case-B01"></a>

### B01　角色卡世界書正規式的次數範圍被拆壞（中）

[lib/character-worldbook-transfer.ts:68-90](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/character-worldbook-transfer.ts#L68-L90)、[lib/llm-prompt-assembler.ts:1524-1530](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/llm-prompt-assembler.ts#L1524-L1530)、[lib/llm-prompt-assembler.ts:1570-1581](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/llm-prompt-assembler.ts#L1570-L1581)

- **重現**　卡內 use_regex 開啟，鍵設 ^雨{1,3}$，比對雨雨。
- **目前**　未命中。
- **預期**　量詞內的半形逗號須保留，應命中。
- **失敗測試**　[B01 · 第 14 行](../../../tests/logic-1228/12-character.test.ts#L14)

<a id="case-B02"></a>

### B02　勾選常駐又啟用 0% 觸發仍回傳真（中）

[components/settings/worldbook-manager.tsx:1358-1369](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/settings/worldbook-manager.tsx#L1358-L1369)、[lib/llm-prompt-assembler.ts:1568](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/llm-prompt-assembler.ts#L1568)、[lib/llm-prompt-assembler.ts:1594-1598](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/llm-prompt-assembler.ts#L1594-L1598)

- **重現**　常駐條目啟用機率 0，空上下文測試。
- **目前**　直接回 true，跳過機率。
- **預期**　依目前可操作欄位，0% 應攔下。如果常駐規格是無條件，應停用該選項並說明。測試採機率有效。
- **失敗測試**　[B02 · 第 15 行](../../../tests/logic-1228/12-character.test.ts#L15)

<a id="case-B03"></a>

### B03　酒館多行比對旗標消失（中）

[lib/sillytavern-worldbook.ts:45-55](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/sillytavern-worldbook.ts#L45-L55)、[lib/llm-prompt-assembler.ts:1538-1546](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/llm-prompt-assembler.ts#L1538-L1546)

- **重現**　匯入 /^雨$/m，在三行文字中第二行單獨寫雨。
- **目前**　匯入後沒有 m，判定不符。
- **預期**　保留多行語意或提示不支援。
- **失敗測試**　[B03 · 第 16 行](../../../tests/logic-1228/12-character.test.ts#L16)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 全半形、逗號、多行、空白及損壞 JSON |
| 日期與時區 | 關鍵字不受日期參數控制，未測時區切角 |
| 清單 | 空清單及一條，未壓滿卡 |
| 時機與競態 | 匯入後立即判斷，無模型連線 |
| 條件 | 次要鍵四種模式與掃描深度通過 |
| 金額與次數 | 非固定條目 0% 通過 |
| 一致性 | 角色卡到觸發、外部格式到觸發 |
| 可見範圍 | 測縮短掃描範圍，未查真實跨人匯出 |
| 失敗處理 | 壞 JSON 得空清單 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 壞卡、深度、全半形、四種布林條件、0%
✖ B01 角色卡量詞內逗號不應拆成兩把鍵
✖ B02 常駐條目開機率 0 也不應觸發
✖ B03 酒館多行規則匯入後保留 m 旗標效果
~~~

## 讀檔紀錄

本組 29 個檔案、7,084 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/character-worldbook-transfer.ts`、`lib/sillytavern-worldbook.ts`、`lib/llm-prompt-assembler.ts`、`lib/worldbook-chain.ts`、`lib/worldbook-scenes.ts`、`components/settings/worldbook-manager.tsx`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 178、日期與時區 124、清單 205、時機與競態 188、條件 1130、金額與次數 72、一致性 466、可見範圍 123、失敗處理 166。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/character/character-home.tsx` | 352 | 69 | 0 | 0 |
| `components/character/delete-memories-option.tsx` | 32 | 3 | 0 | 0 |
| `components/character/handwriting-sheet.tsx` | 147 | 20 | 2 | 2 |
| `components/character/relation-dialogs.tsx` | 105 | 8 | 0 | 0 |
| `components/character/signature-field.tsx` | 126 | 17 | 1 | 1 |
| `components/character/sky-file.tsx` | 47 | 6 | 0 | 0 |
| `components/character/world-tabs.tsx` | 159 | 16 | 0 | 0 |
| `components/phone-character-app.tsx` | 3148 | 600 | 20 | 17 |
| `lib/brief-persona.ts` | 69 | 14 | 1 | 0 |
| `lib/char-language.ts` | 52 | 9 | 0 | 1 |
| `lib/character-board-view.ts` | 65 | 10 | 0 | 0 |
| `lib/character-deeplink.ts` | 18 | 2 | 0 | 2 |
| `lib/character-delete-links.ts` | 31 | 7 | 0 | 0 |
| `lib/character-delete.ts` | 72 | 4 | 5 | 1 |
| `lib/character-storage.ts` | 501 | 116 | 4 | 6 |
| `lib/character-types.ts` | 37 | 0 | 0 | 0 |
| `lib/character-version-storage.ts` | 158 | 17 | 0 | 1 |
| `lib/character-world-layout.ts` | 42 | 7 | 0 | 1 |
| `lib/character-world-storage.ts` | 383 | 91 | 0 | 1 |
| `lib/character-worldbook-transfer.ts` | 204 | 74 | 0 | 2 |
| `lib/macro-engine.ts` | 375 | 191 | 0 | 1 |
| `lib/recent-character.ts` | 27 | 9 | 0 | 0 |
| `lib/sillytavern-worldbook.ts` | 207 | 96 | 0 | 0 |
| `lib/world-setting-priority.ts` | 52 | 6 | 0 | 2 |
| `lib/worldbook-chain.ts` | 57 | 14 | 0 | 0 |
| `lib/worldbook-delete-backup.ts` | 139 | 34 | 1 | 2 |
| `lib/worldbook-docx.ts` | 331 | 87 | 6 | 0 |
| `lib/worldbook-groups.ts` | 90 | 21 | 0 | 1 |
| `lib/worldbook-scenes.ts` | 58 | 10 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（37 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/batch-import-dialogs.tsx`
- `components/ui/character-signature.tsx`
- `components/ui/error-text.tsx`
- `components/ui/modal.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/theme-frost.ts`
- `lib/api-helpers.ts`
- `lib/batch-import.ts`
- `lib/canvas-encode.ts`
- `lib/character-chat-cleanup.ts`
- `lib/character-time.ts`
- `lib/chat-storage.ts`
- `lib/diary-entry-storage.ts`
- `lib/download-utils.ts`
- `lib/gone.ts`
- `lib/hand-fonts.ts`
- `lib/handwriting.ts`
- `lib/idle-reconnect-storage.ts`
- `lib/kv-db.ts`
- `lib/mascot-events.ts`
- `lib/memory-delete-backup.ts`
- `lib/memory-proof.ts`
- `lib/memory-storage.ts`
- `lib/memory-types.ts`
- `lib/menstrual-storage.ts`
- `lib/model-wrap.ts`
- `lib/moments-storage.ts`
- `lib/moments-types.ts`
- `lib/npc-generator.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/types.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/signature-image.ts`
- `lib/summary-api-first.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
