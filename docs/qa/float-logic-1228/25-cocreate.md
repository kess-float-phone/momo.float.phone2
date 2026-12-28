# 25　共創｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/25-cocreate.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/25-cocreate.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-CO1"></a>

### CO1　共創同時戳超過 40 筆先丟最新寫入（中）

[lib/cocreate-memory.ts:73-78](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/cocreate-memory.ts#L73-L78)、[lib/cocreate-memory.ts:114-117](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/cocreate-memory.ts#L114-L117)

- **重現**　固定同一時戳，依序寫入第 0–40 章的記憶。
- **目前**　最後一章寫入後立即消失。
- **預期**　同分優先保留最後寫的章節。
- **失敗測試**　[CO1 · 第 10 行](../../../tests/logic-1228/25-cocreate.test.ts#L10)

<a id="case-CO2"></a>

### CO2　作品和章節 ID 組合碰撞（中）

[lib/cocreate-memory.ts:96-101](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/cocreate-memory.ts#L96-L101)、[lib/cocreate-memory.ts:114-117](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/cocreate-memory.ts#L114-L117)

- **重現**　同角色的作品與章 ID 分別是 a_b 加 c、a 加 b_c。
- **目前**　只讀到一筆。
- **預期**　應各自保留。屬外部 ID 或舊資料邊界。
- **失敗測試**　[CO2 · 第 13 行](../../../tests/logic-1228/25-cocreate.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 純空白、底線 ID |
| 日期與時區 | 固定閏日時刻 |
| 清單 | 40 與 41 筆，同時間與重複 |
| 時機與競態 | 同章多次寫入 |
| 條件 | 相同章節更新 |
| 金額與次數 | 刪除次數 1 再 0 |
| 一致性 | 對照儲存後內容 |
| 可見範圍 | 不同作品識別 |
| 失敗處理 | 空記憶不寫 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 同章更新、空文字、刪除與隔離
✖ CO1 第 41 筆和前 40 筆同分時不應丟新記憶
✖ CO2 不同作品章節合成的鍵不得互蓋
~~~

## 讀檔紀錄

本組 6 個檔案、6,793 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/cocreate-memory.ts`、`lib/cocreate-storage.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 242、日期與時區 31、清單 213、時機與競態 183、條件 1071、金額與次數 37、一致性 303、可見範圍 250、失敗處理 217。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/cocreate/cocreate-app.tsx` | 3119 | 582 | 13 | 5 |
| `lib/cocreate-engine.ts` | 1095 | 194 | 40 | 1 |
| `lib/cocreate-memory.ts` | 169 | 30 | 2 | 1 |
| `lib/cocreate-storage.ts` | 426 | 98 | 0 | 2 |
| `lib/cocreate-tools.ts` | 1810 | 338 | 0 | 2 |
| `lib/cocreate-types.ts` | 174 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（26 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `lib/api-helpers.ts`
- `lib/calendar-storage.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/chat-storage.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/llm-provider-adapter.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/memory-types.ts`
- `lib/model-wrap.ts`
- `lib/next-paint.ts`
- `lib/provider-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/steady-tap.ts`
- `lib/story-continuity.ts`
- `lib/use-page-draft.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
