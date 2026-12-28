# 34　應用市場與匯入應用｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/34-market.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/34-market.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

以匯入應用宿主的輸入驗證函式為邊界。未宣稱下游一定成功儲存。

## 可重現

<a id="case-AP1"></a>

### AP1　非閏年 2/29 通過行程驗證（中）

[lib/custom-app-host-api.ts:368-383](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/custom-app-host-api.ts#L368-L383)

- **重現**　2025-02-29，09:00 到 10:00。
- **目前**　回傳不存在的日期。
- **預期**　明確拒絕。
- **失敗測試**　[AP1 · 第 17 行](../../../tests/logic-1228/34-market.test.ts#L17)

<a id="case-AP2"></a>

### AP2　結束早於開始仍通過（中）

[lib/custom-app-host-api.ts:368-383](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/custom-app-host-api.ts#L368-L383)、[lib/calendar-utils.ts:120-129](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/calendar-utils.ts#L120-L129)

- **重現**　同日 09:00 到 08:00。
- **目前**　正規化成功。
- **預期**　沿用行事曆開始早於結束的規則。
- **失敗測試**　[AP2 · 第 18 行](../../../tests/logic-1228/34-market.test.ts#L18)

<a id="case-AP3"></a>

### AP3　不存在的週起始日直接作索引（低）

[lib/custom-app-host-api.ts:360-366](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/custom-app-host-api.ts#L360-L366)

- **重現**　顯式傳 2025-99-99。
- **目前**　回傳原值。
- **預期**　拒絕或依有效日期算出週一。
- **失敗測試**　[AP3 · 第 19 行](../../../tests/logic-1228/34-market.test.ts#L19)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空標題、前後空白 |
| 日期與時區 | 閏年、非閏年、錯誤週起點 |
| 清單 | 時窗兩次及超過 |
| 時機與競態 | 模擬失敗，時窗剛好到期 |
| 條件 | 開始和結束先後 |
| 金額與次數 | 失敗還並行名額，仍計速率，視為既有策略 |
| 一致性 | 與日曆基本規則比較 |
| 可見範圍 | 未實測第三方權限 |
| 失敗處理 | 空標題有提示 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 閏日、空標題與失敗後釋放並行名額
✖ AP1 外部應用不能寫入不存在的 2 月 29 日
✖ AP2 結束早於開始不能當有效同日行程
✖ AP3 非法週起始日不能當儲存索引
~~~

## 讀檔紀錄

本組 23 個檔案、12,524 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/custom-app-host-api.ts`、`lib/app-call-limiter.ts`、`lib/calendar-utils.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 284、日期與時區 97、清單 408、時機與競態 476、條件 2232、金額與次數 186、一致性 704、可見範圍 348、失敗處理 474。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/app-market/app-market-app.tsx` | 1952 | 322 | 44 | 14 |
| `components/app-market/custom-app-failure.tsx` | 183 | 18 | 1 | 1 |
| `components/app-market/custom-app-runner.tsx` | 2245 | 477 | 28 | 10 |
| `lib/app-call-limiter.ts` | 90 | 12 | 1 | 0 |
| `lib/builtin-phone-workflows.ts` | 794 | 2 | 0 | 0 |
| `lib/custom-app-chat-directives.ts` | 217 | 66 | 0 | 0 |
| `lib/custom-app-creator-guide.ts` | 1463 | 0 | 0 | 0 |
| `lib/custom-app-host-api.ts` | 2569 | 797 | 38 | 13 |
| `lib/custom-app-market-client.ts` | 26 | 42 | 17 | 2 |
| `lib/custom-app-market-types.ts` | 31 | 0 | 0 | 0 |
| `lib/custom-app-market-update.ts` | 23 | 40 | 16 | 4 |
| `lib/custom-app-ownership.ts` | 63 | 15 | 0 | 0 |
| `lib/custom-app-package.ts` | 50 | 8 | 2 | 0 |
| `lib/custom-app-permission-labels.ts` | 85 | 5 | 0 | 0 |
| `lib/custom-app-registration.ts` | 541 | 136 | 2 | 2 |
| `lib/custom-app-reply-chain.ts` | 38 | 8 | 0 | 0 |
| `lib/custom-app-sdk-registry.ts` | 135 | 24 | 0 | 0 |
| `lib/custom-app-storage.ts` | 1183 | 427 | 13 | 11 |
| `lib/custom-app-tag-profiles.ts` | 161 | 33 | 0 | 0 |
| `lib/custom-app-tags.ts` | 117 | 18 | 0 | 0 |
| `lib/custom-app-tool-runtime.ts` | 230 | 54 | 5 | 4 |
| `lib/custom-app-types.ts` | 297 | 2 | 0 | 0 |
| `lib/market-sync.ts` | 31 | 11 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（39 個，另按所屬組別查核）</summary>

- `components/icon-glyph.tsx`
- `lib/api-helpers.ts`
- `lib/auto-api-pause.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-types.ts`
- `lib/calendar-utils.ts`
- `lib/character-storage.ts`
- `lib/chat-engine.ts`
- `lib/chat-memory-settle.ts`
- `lib/chat-storage.ts`
- `lib/connection-error-text.ts`
- `lib/content-tag-utils.ts`
- `lib/download-utils.ts`
- `lib/generation-runs.ts`
- `lib/group-chat-engine.ts`
- `lib/image-generation-service.ts`
- `lib/kv-db.ts`
- `lib/media-cache-storage.ts`
- `lib/memory-embedding.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-types.ts`
- `lib/moderation-client.ts`
- `lib/online-room-client.ts`
- `lib/pwa-display-mode.ts`
- `lib/reality-bridge/storage.ts`
- `lib/reality-bridge/types.ts`
- `lib/server-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/stt-service.ts`
- `lib/theme-storage.ts`
- `lib/theme-types.ts`
- `lib/tool-executor.ts`
- `lib/tool-storage.ts`
- `lib/tts-service.ts`
- `lib/wallet-storage.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
