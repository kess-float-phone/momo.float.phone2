# 09　攻略本｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/09-strategy.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/09-strategy.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-S01"></a>

### S01　無法決定被記為 C（中）

[lib/strategy-book.ts:354-361](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/strategy-book.ts#L354-L361)

- **重現**　把模型輸出【選擇】cannot decide 交給 parseQuizPick。
- **目前**　取 cannot 首字為 C，picked 為 2。
- **預期**　沒有獨立選項時回報解析失敗。
- **失敗測試**　[S01 · 第 12 行](../../../tests/logic-1228/09-strategy.test.ts#L12)

<a id="case-S02"></a>

### S02　全形負分消失（低）

[lib/strategy-book.ts:188-195](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/strategy-book.ts#L188-L195)、[lib/strategy-book.ts:330](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/strategy-book.ts#L330)

- **重現**　同一劇情將 －5 改成 －５。
- **目前**　前者 -5，後者 undefined。
- **預期**　全形數字也應得到 -5。
- **失敗測試**　[S02 · 第 13 行](../../../tests/logic-1228/09-strategy.test.ts#L13)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 負數、小數、英文、全半形 |
| 日期與時區 | 以更新時間選舊局，未跨時區 |
| 清單 | 0、1、49、50、51 局 |
| 時機與競態 | 追查等待後刪除防線，未打模型 |
| 條件 | 選項 0 要算已答 |
| 金額與次數 | 好感上下界與四捨五入 |
| 一致性 | 負號接受程度對比 |
| 可見範圍 | 僅單一測試角色，未測跨角 |
| 失敗處理 | 無明確選項仍有值 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 49/50/51 局、0 號答案、四捨五入與負號
✖ S01 選擇內英文單字 cannot 不是 C
✖ S02 全形心動分數和半形相同
~~~

## 讀檔紀錄

本組 2 個檔案、1,918 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/strategy-book.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 86、日期與時區 8、清單 86、時機與競態 62、條件 422、金額與次數 15、一致性 56、可見範圍 19、失敗處理 50。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/strategy/strategy-app.tsx` | 802 | 211 | 6 | 2 |
| `lib/strategy-book.ts` | 1116 | 285 | 20 | 2 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（29 個，另按所屬組別查核）</summary>

- `components/ui/art-backdrop.tsx`
- `components/ui/error-text.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/style-choice.tsx`
- `lib/api-helpers.ts`
- `lib/app-character-context.ts`
- `lib/app-styles.ts`
- `lib/character-storage.ts`
- `lib/character-types.ts`
- `lib/chat-offline-bridge.ts`
- `lib/generation-runs.ts`
- `lib/house-prose.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/llm-cut.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/plain-talk.ts`
- `lib/prose-segments.ts`
- `lib/provider-error-text.ts`
- `lib/real-world/prompt.ts`
- `lib/recent-character.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/tone-rule.ts`
- `lib/use-generation-running.ts`
- `lib/user-macro.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
