# 21　在場｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/21-interview.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/21-interview.test.ts
```

## 可重現

### I01　時間篩選誤收較早的訪談（中）

[lib/interview-magazine-memory.ts:116-123](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/interview-magazine-memory.ts#L116-L123)

- **重現**　訪談為 1/1 00:01 +08，取前一天 23:30 UTC 後的記錄。
- **目前**　仍取到一筆。
- **預期**　實際早於界線，應為空。
- **失敗測試**　[I01 · 第 10 行](../../../tests/logic-1228/21-interview.test.ts#L10)

### I02　重寫同一期受訪名單後舊角色仍有記憶（中）

[lib/interview-magazine-memory.ts:78-112](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/interview-magazine-memory.ts#L78-L112)

- **重現**　同一 issueId 先記 A 再改 B，讀 A。
- **目前**　仍有 1 筆。
- **預期**　更新名單時清掉舊關聯，或拒絕重用該 ID。僅驗證函式層，未證實編輯頁可換名單。
- **失敗測試**　[I02 · 第 13 行](../../../tests/logic-1228/21-interview.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白摘要 |
| 日期與時區 | 跨年與時區 |
| 清單 | 單筆、同 ID 重存、刪刊 |
| 時機與競態 | 交錯更新，未測連線 |
| 條件 | 比較實際先後 |
| 金額與次數 | 去重僅一筆 |
| 一致性 | 按期號清除 |
| 可見範圍 | 查未受訪角色 |
| 失敗處理 | 空白沒有寫入 |

## 讀檔紀錄

本組 7 個檔案、3,226 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/interview-magazine-memory.ts`、`lib/interview-magazine-storage.ts`、`components/interview/interview-magazine-app.tsx`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/interview/cover-title.tsx` | 138 | 49 | 0 | 0 |
| `components/interview/interview-magazine-app.tsx` | 1725 | 255 | 13 | 4 |
| `lib/interview-magazine-engine.ts` | 871 | 108 | 7 | 0 |
| `lib/interview-magazine-memory.ts` | 139 | 24 | 0 | 1 |
| `lib/interview-magazine-storage.ts` | 168 | 40 | 0 | 4 |
| `lib/interview-magazine-types.ts` | 153 | 0 | 0 | 0 |
| `lib/interview-quote.ts` | 32 | 9 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（30 個，另按所屬組別查核）</summary>

- `components/settings/user-identity.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/style-choice.tsx`
- `lib/app-styles.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-engine.ts`
- `lib/desktop-config.ts`
- `lib/house-prose.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-cut.ts`
- `lib/llm-json.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/macro-engine.ts`
- `lib/mascot-events.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/model-wrap.ts`
- `lib/next-paint.ts`
- `lib/plain-talk.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/tone-rule.ts`
- `lib/user-macro.ts`
- `lib/worldbook-groups.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
