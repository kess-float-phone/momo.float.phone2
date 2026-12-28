# 29　脆｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 3 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/29-threads.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/29-threads.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

所有身分均為本機合成，代理請求由假 fetch 回應。驗證到本地快取，未接觸遠端帳號，未證實跨裝置或外部傳輸。

## 可重現

<a id="case-TH1"></a>

### TH1　切換帳號後仍能讀到舊貼文快取（高）

[lib/threads-client.ts:90-92](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/threads-client.ts#L90-L92)、[lib/threads-client.ts:116-125](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/threads-client.ts#L116-L125)、[lib/threads-client.ts:151-154](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/threads-client.ts#L151-L154)

- **重現**　A 抓完貼文，中斷再連 B，B 尚未刷新前讀快取。
- **目前**　目前帳號 B 但讀到 A。
- **預期**　隔離快取或等 B 資料載入才提供。
- **失敗測試**　[TH1 · 第 15 行](../../../tests/logic-1228/29-threads.test.ts#L15)

<a id="case-TH2"></a>

### TH2　舊回應能覆蓋新帳號已完成的貼文清單（高）

[lib/threads-client.ts:156-167](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/threads-client.ts#L156-L167)

- **重現**　A 抓文等回應期間切 B，B 成功讀回，再讓 A 完成。
- **目前**　B 仍連線，快取卻從 B 被換成 A。
- **預期**　僅同一次連線的回應能寫入。
- **失敗測試**　[TH2 · 第 19 行](../../../tests/logic-1228/29-threads.test.ts#L19)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、壞清單與缺欄位 |
| 日期與時區 | 未實測七天續期邊界 |
| 清單 | 兩個各一篇的帳號 |
| 時機與競態 | 切換帳號，延後前一筆回應 |
| 條件 | 已有帳號與同一帳號的差異 |
| 金額與次數 | 重按只產生一次 |
| 一致性 | 快取與綁定身分 |
| 可見範圍 | 跨帳號貼文快取 |
| 失敗處理 | 既有 threads-client 測試含空白、429、500 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 貼文清單不見、型別錯：上次抓到的留著
✔ 更新到一半中斷連結：權杖和貼文不會自己回來
✔ 請他回覆：進行中再按不會多送；壞回覆說得出原因，成功的一則留得住
✖ TH1 接上另一帳號後不可沿用前一個人的快取
✖ TH2 A 的晚回應不能覆蓋 B 已更新的清單
~~~

## 讀檔紀錄

本組 3 個檔案、746 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/threads-client.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 19、日期與時區 3、清單 23、時機與競態 39、條件 95、金額與次數 6、一致性 50、可見範圍 10、失敗處理 46。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/threads/threads-app.tsx` | 408 | 55 | 4 | 3 |
| `lib/threads-client.ts` | 204 | 39 | 7 | 3 |
| `lib/threads-reply-engine.ts` | 134 | 28 | 2 | 1 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（16 個，另按所屬組別查核）</summary>

- `components/ui/page-shell.tsx`
- `lib/api-helpers.ts`
- `lib/app-character-context.ts`
- `lib/character-storage.ts`
- `lib/generation-runs.ts`
- `lib/kv-db.ts`
- `lib/llm-cut.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/plain-talk.ts`
- `lib/real-world/prompt.ts`
- `lib/settings-storage.ts`
- `lib/tone-rule.ts`
- `lib/user-macro.ts`
- `lib/user-now-text.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
