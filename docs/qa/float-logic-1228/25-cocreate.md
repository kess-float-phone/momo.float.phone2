# 25　共創｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/25-cocreate.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/25-cocreate.test.ts
```

## 可重現

### CO1　共創同時戳超過 40 筆先丟最新寫入（中）

[lib/cocreate-memory.ts:73-78](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/cocreate-memory.ts#L73-L78)、[lib/cocreate-memory.ts:114-117](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/cocreate-memory.ts#L114-L117)

- **重現**　固定同一時戳，依序寫入第 0–40 章的記憶。
- **目前**　最後一章寫入後立即消失。
- **預期**　同分優先保留最後寫的章節。
- **失敗測試**　[CO1 · 第 10 行](../../../tests/logic-1228/25-cocreate.test.ts#L10)

### CO2　作品和章節 ID 組合碰撞（中）

[lib/cocreate-memory.ts:96-101](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/cocreate-memory.ts#L96-L101)、[lib/cocreate-memory.ts:114-117](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/cocreate-memory.ts#L114-L117)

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

## 讀檔紀錄

本組 6 個檔案、6,793 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/cocreate-memory.ts`、`lib/cocreate-storage.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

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

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
