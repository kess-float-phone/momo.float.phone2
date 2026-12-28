# 27　獨家特調｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 4 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/27-mixology.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/27-mixology.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-MX1"></a>

### MX1　名稱中的 $& 變成原始佔位符（低）

[lib/mixology/assembler.ts:84-94](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/mixology/assembler.ts#L84-L94)

- **重現**　角色名 A$&，展開嗨{{char}}。
- **目前**　回傳嗨A{{char}}。
- **預期**　保留名字 A$&。
- **失敗測試**　[MX1 · 第 9 行](../../../tests/logic-1228/27-mixology.test.ts#L9)

<a id="case-MX2"></a>

### MX2　角色名含使用者標記會被換成另一人（低）

[lib/mixology/assembler.ts:92-96](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/mixology/assembler.ts#L92-L96)

- **重現**　角色名甲{{user}}，使用者乙，展開角色標記。
- **目前**　得到甲乙。
- **預期**　將名稱當資料，保留原字串。若允許名字再展開，需明確定義順序。
- **失敗測試**　[MX2 · 第 10 行](../../../tests/logic-1228/27-mixology.test.ts#L10)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 替換字元、空白與換行 |
| 日期與時區 | 未測跨日 |
| 清單 | 多個佔位符、刪對局 |
| 時機與競態 | 等待時刪除及串流斷線 |
| 條件 | 狀態缺值預設 |
| 金額與次數 | 失敗只送一次 |
| 一致性 | 卡名與生成提示 |
| 可見範圍 | 區別使用者和角色 |
| 失敗處理 | 含 mixology-once 重說失敗原文保留 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 重說失敗：原本那條還在；寫成了才換掉，都只送一次
✔ 收到一半斷線：前面那段留著並說得出來，不自己重送
✔ 等的時候刪掉對局：晚到的結果不會讓它跑回來
✔ control 多個名稱、缺狀態及換行
✖ MX1 名字中的取代符號應照字面保留
✖ MX2 名字裡的使用者標記不應二次展開
~~~

## 讀檔紀錄

本組 38 個檔案、15,657 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/mixology/assembler.ts`、`lib/mixology/card-freeform.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 500、日期與時區 2、清單 327、時機與競態 364、條件 2156、金額與次數 127、一致性 343、可見範圍 207、失敗處理 488。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/mixology/connector-sheet.tsx` | 319 | 45 | 1 | 2 |
| `components/mixology/mechanism-panel.tsx` | 1033 | 188 | 1 | 3 |
| `components/mixology/mix-cup.tsx` | 98 | 16 | 0 | 0 |
| `components/mixology/mixology-app.tsx` | 1536 | 269 | 14 | 6 |
| `components/mixology/mixology-editor.tsx` | 1047 | 199 | 3 | 3 |
| `components/mixology/mixology-game.tsx` | 1787 | 361 | 2 | 5 |
| `components/mixology/mixology-hall.tsx` | 967 | 188 | 12 | 13 |
| `components/mixology/mixology-preview.tsx` | 712 | 118 | 3 | 1 |
| `components/mixology/mixology-shared.tsx` | 398 | 59 | 0 | 0 |
| `components/mixology/prose-view.tsx` | 123 | 13 | 0 | 0 |
| `components/mixology/rich-text.tsx` | 96 | 12 | 0 | 0 |
| `components/mixology/slot-editor.tsx` | 452 | 84 | 0 | 1 |
| `components/mixology/ticket-frame.tsx` | 72 | 8 | 0 | 0 |
| `components/mixology/trusted-slot.tsx` | 63 | 8 | 0 | 2 |
| `lib/mixology/assembler.ts` | 318 | 47 | 0 | 0 |
| `lib/mixology/audio-player.ts` | 90 | 16 | 0 | 2 |
| `lib/mixology/builtin.ts` | 161 | 1 | 0 | 0 |
| `lib/mixology/card-freeform.ts` | 187 | 27 | 0 | 0 |
| `lib/mixology/connectors.ts` | 230 | 40 | 4 | 3 |
| `lib/mixology/crafting-guides.ts` | 365 | 4 | 0 | 0 |
| `lib/mixology/css-scope.ts` | 232 | 54 | 0 | 1 |
| `lib/mixology/cup-kind.ts` | 19 | 2 | 0 | 0 |
| `lib/mixology/engine.ts` | 1095 | 218 | 14 | 3 |
| `lib/mixology/frame-height.ts` | 57 | 6 | 0 | 0 |
| `lib/mixology/hall-client.ts` | 194 | 41 | 23 | 2 |
| `lib/mixology/hall-parts.ts` | 146 | 63 | 0 | 0 |
| `lib/mixology/mascot-tools.ts` | 735 | 244 | 0 | 2 |
| `lib/mixology/mat-thumb.ts` | 150 | 21 | 0 | 0 |
| `lib/mixology/mechanism-protocol.ts` | 184 | 38 | 0 | 0 |
| `lib/mixology/mechanism-runtime.ts` | 281 | 14 | 1 | 2 |
| `lib/mixology/panel-say-guard.ts` | 38 | 4 | 0 | 0 |
| `lib/mixology/prose.ts` | 329 | 59 | 0 | 1 |
| `lib/mixology/state.ts` | 206 | 46 | 0 | 0 |
| `lib/mixology/storage.ts` | 369 | 57 | 0 | 1 |
| `lib/mixology/ticket-doc.ts` | 28 | 4 | 0 | 0 |
| `lib/mixology/transfer.ts` | 464 | 94 | 7 | 4 |
| `lib/mixology/trusted-runtime.ts` | 195 | 37 | 1 | 3 |
| `lib/mixology/types.ts` | 881 | 68 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（20 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `lib/account-client.ts`
- `lib/chat-engine.ts`
- `lib/desktop-config.ts`
- `lib/download-utils.ts`
- `lib/generation-runs.ts`
- `lib/house-prose.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/model-wrap.ts`
- `lib/number-draft.ts`
- `lib/plain-talk.ts`
- `lib/provider-error-text.ts`
- `lib/server-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/steady-tap.ts`
- `lib/tone-rule.ts`
- `lib/tool-executor.ts`
- `lib/use-page-draft.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
