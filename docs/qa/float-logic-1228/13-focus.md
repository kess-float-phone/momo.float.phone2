# 13　專注｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**1 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/13-focus.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/13-focus.test.ts
```

## 可重現

### Z01　沒發出模型請求也占用次數（低）

[lib/focus.ts:190-195](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/focus.ts#L190-L195)、[lib/focus.ts:229-247](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/focus.ts#L229-L247)

- **重現**　開始專注，角色已不存在，觸發 start。
- **目前**　取得備援句，calls 為 1。
- **預期**　實際模型呼叫數應為 0，防重可保留 fired。這是本次專注內部上限，無外部扣款。
- **失敗測試**　[Z01 · 第 11 行](../../../tests/logic-1228/13-focus.test.ts#L11)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 分鐘 1 及 5，未測文字輸入 |
| 日期與時區 | 跨年午夜 |
| 清單 | 七天、單筆與重複結算 |
| 時機與競態 | 重複暫停、恢復與完成 |
| 條件 | 同 ID 僅結算一次 |
| 金額與次數 | 模型呼叫計數與已完成分鐘 |
| 一致性 | 歷史與今天一致 |
| 可見範圍 | 角色已不存在 |
| 失敗處理 | 無角色直接走備援 |

## 讀檔紀錄

本組 2 個檔案、622 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/focus.ts`、`components/focus/focus-app.tsx`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/focus/focus-app.tsx` | 353 | 92 | 0 | 0 |
| `lib/focus.ts` | 269 | 55 | 3 | 4 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（21 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/use-own-page.ts`
- `lib/api-helpers.ts`
- `lib/character-storage.ts`
- `lib/chat-storage.ts`
- `lib/companion-context.ts`
- `lib/companion-line.ts`
- `lib/future-letters.ts`
- `lib/kv-db.ts`
- `lib/mascot-events.ts`
- `lib/plain-talk.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/relationship.ts`
- `lib/recent-character.ts`
- `lib/settings-storage.ts`
- `lib/tone-rule.ts`
- `lib/use-visible-timer.ts`
- `lib/user-macro.ts`
- `lib/world-setting-priority.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
