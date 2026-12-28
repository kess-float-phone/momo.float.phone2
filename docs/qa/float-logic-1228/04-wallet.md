# 04　錢包｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 2 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/04-wallet.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/04-wallet.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

使用本機虛擬錢包，W01 直接保留舊訊息模擬延遲操作。沒有證實 UI 一定能按到這個順序。W02 和 W03 分開呼叫，沒有證實紅包頁能直接觸發 W03。

## 可重現

<a id="case-W01"></a>

### W01　刪除已退回的轉帳後，舊訊息能再次退款（高）

[lib/chat-money.ts:12](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-money.ts#L12)、[lib/chat-money.ts:40-45](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-money.ts#L40-L45)、[lib/chat-money.ts:75-96](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-money.ts#L75-L96)

- **重現**　實扣 5 後保留 pending 物件。退回、刪除紀錄，再用原物件收回。
- **目前**　第一次已回到原餘額。第二次多出 5。
- **預期**　查無紀錄時不再退款，或依原交易編號去重。
- **失敗測試**　[W01 · 第 19 行](../../../tests/logic-1228/04-wallet.test.ts#L19)

<a id="case-W02"></a>

### W02　超長金額轉成分後變無限大（低）

[lib/chat-money.ts:9](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-money.ts#L9)、[lib/chat-money.ts:20-28](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-money.ts#L20-L28)

- **重現**　輸入 1 接 307 個 0。
- **目前**　回傳 Infinity，沒有錯誤。
- **預期**　拒絕超出可處理範圍的金額。
- **失敗測試**　[W02 · 第 25 行](../../../tests/logic-1228/04-wallet.test.ts#L25)

<a id="case-W03"></a>

### W03　極大入帳回報成功，原餘額歸零（中）

[lib/wallet-storage.ts:19-23](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/wallet-storage.ts#L19-L23)、[lib/wallet-storage.ts:407-427](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/wallet-storage.ts#L407-L427)

- **重現**　非零餘額時呼叫 creditWalletBalance(1e307)，重讀。
- **目前**　成功旗標為真，餘額變 0。
- **預期**　拒絕無法換算的入帳，保留餘額。
- **失敗測試**　[W03 · 第 34 行](../../../tests/logic-1228/04-wallet.test.ts#L34)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、0、負數、小數、逗號、全形、超長、表情、換行 |
| 日期與時區 | 未實跑跨日帳期 |
| 清單 | 紅包末份和空清單 |
| 時機與競態 | 舊物件重放、連退兩次，未開真實雙分頁 |
| 條件 | 最低 0.01 及餘額不足 |
| 金額與次數 | 實扣、退回、溢位 |
| 一致性 | 比對操作前後儲存餘額 |
| 可見範圍 | 查訊息刪除後能否再操作，未驗群員畫面 |
| 失敗處理 | 餘額不足時不扣款通過 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 未刪除時重複退回只退一次，餘額不足不扣款
✖ W01 已退回並刪除，再處理舊訊息不能多退一次
✖ W02 紅包總額換算後不能為無限大
✔ control 金額格式、零錢與末位分配
✖ W03 虛擬錢包入帳溢位不能清空原有餘額
~~~

## 讀檔紀錄

本組 8 個檔案、1,736 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/chat-money.ts`、`lib/wallet-storage.ts`、`components/chat/wallet-panel.tsx`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 56、日期與時區 25、清單 42、時機與競態 10、條件 283、金額與次數 447、一致性 122、可見範圍 10、失敗處理 50。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/chat/char-wallet-section.tsx` | 94 | 12 | 0 | 0 |
| `components/chat/scan-pay-card.tsx` | 54 | 5 | 1 | 1 |
| `components/chat/wallet-panel.tsx` | 589 | 88 | 0 | 0 |
| `lib/char-wallet.ts` | 210 | 71 | 1 | 2 |
| `lib/chat-money.ts` | 107 | 68 | 0 | 0 |
| `lib/currency.ts` | 132 | 23 | 0 | 2 |
| `lib/wallet-storage.ts` | 492 | 101 | 0 | 1 |
| `lib/wallet-types.ts` | 58 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（18 個，另按所屬組別查核）</summary>

- `components/ui/form.tsx`
- `components/ui/index.ts`
- `components/ui/page-shell.tsx`
- `lib/api-helpers.ts`
- `lib/auto-api-pause.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/chat-storage.ts`
- `lib/gone.ts`
- `lib/kv-db.ts`
- `lib/number-draft.ts`
- `lib/real-world/money.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/types.ts`
- `lib/real-world/weather.ts`
- `lib/settings-storage.ts`
- `lib/summary-api-first.ts`
- `lib/user-macro.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
