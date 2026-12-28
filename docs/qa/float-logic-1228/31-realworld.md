# 31　現實世界｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 12 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/31-realworld.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/31-realworld.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

使用合成座標，未讀裝置定位。只驗證匯入設定，沒有觀察到真實位置外洩。

## 可重現

<a id="case-RW1"></a>

### RW1　空白座標變成零度地點（中）

[lib/real-world/types.ts:79-91](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/real-world/types.ts#L79-L91)

- **重現**　輸入緯度空白、經度 null。
- **目前**　建立一筆 (0,0)。
- **預期**　應當缺值，拒收或要求重新設定。真的數字 0 應保留。
- **失敗測試**　[RW1 · 第 14 行](../../../tests/logic-1228/31-realworld.test.ts#L14)

<a id="case-RW2"></a>

### RW2　空白隱藏半徑比缺省小 400 公尺（中）

[lib/real-world/types.ts:83-91](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/real-world/types.ts#L83-L91)

- **重現**　比較半徑缺值及空白字串。
- **目前**　缺值 500，空白 100。
- **預期**　缺值處理一致，避免意外縮小範圍。
- **失敗測試**　[RW2 · 第 15 行](../../../tests/logic-1228/31-realworld.test.ts#L15)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、null、0 |
| 日期與時區 | 台北紐約跨年 |
| 清單 | 單圈及空資料 |
| 時機與競態 | 假定位與網路，未測多頁 |
| 條件 | 誤差恰等於半徑及超過 |
| 金額與次數 | 半徑取整與預設 |
| 一致性 | 缺值和空白值 |
| 可見範圍 | 含 real-world-share 的群聊與位置設定 |
| 失敗處理 | 假天氣來源失敗 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 只開天氣：每個地方都只有天氣，不露出城市、隱藏地點、出門、外地
✔ 四個開關各管各的，關掉的不從別句帶出來
✔ 平常的城市看隱藏地點：兩個地點之間來回不算出遠門；沒填城市也分得出外地和國外；都沒有就不判斷
✔ 在隱藏地點：天氣用那裡的城市，只說在附近；虛擬地名在平常城市照用，去外地就讓他知道
✔ 出門超過 2 小時：還知道在外面，不報多久；沒有這一輪的定位就不說
✔ 舊的隱藏地點補查城市：只送粗到約 1 公里的座標；失敗晚點再試；補上後不改其他設定
✔ 舊設定：開著的四項都給、不用再選；關著的第一次打開才問；備份來回不變
✔ 天氣來源：舊資料照有沒有授權碼決定；免費的連不上換另一個；換來源時授權碼還在
✔ 氣象署：有碼用它；沒碼、碼錯、國外、不是台灣縣市都退全球天氣
✔ 沒給的欄位留空不補數字，天氣文字一律繁體；測試鈕只問那一個
✔ 沒有天氣時寫原因和怎麼辦
✔ control 真 0 座標、誤差圈界線、時區跨年
✖ RW1 空白與 null 不應建立位於零度的假隱藏地點
✖ RW2 空半徑不應把預設隱藏圈縮到 100 公尺
~~~

## 讀檔紀錄

本組 19 個檔案、3,162 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/real-world/types.ts`、`lib/real-world/holidays.ts`、`lib/real-world/location.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 98、日期與時區 51、清單 66、時機與競態 103、條件 548、金額與次數 20、一致性 276、可見範圍 33、失敗處理 94。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/real-world/real-world-app.tsx` | 430 | 76 | 0 | 2 |
| `components/real-world/self-profile-cards.tsx` | 123 | 16 | 1 | 1 |
| `components/real-world/weather-page.tsx` | 105 | 26 | 2 | 1 |
| `components/real-world/where-pages.tsx` | 277 | 43 | 3 | 1 |
| `lib/real-world/ai-self-model.ts` | 51 | 12 | 0 | 2 |
| `lib/real-world/chat-hint.ts` | 63 | 12 | 0 | 0 |
| `lib/real-world/era.ts` | 30 | 10 | 0 | 1 |
| `lib/real-world/holidays.ts` | 37 | 12 | 0 | 1 |
| `lib/real-world/location.ts` | 561 | 206 | 19 | 8 |
| `lib/real-world/migration.ts` | 83 | 21 | 0 | 4 |
| `lib/real-world/money.ts` | 44 | 16 | 0 | 1 |
| `lib/real-world/prompt.ts` | 337 | 153 | 0 | 5 |
| `lib/real-world/relationship.ts` | 99 | 25 | 0 | 1 |
| `lib/real-world/scheduler.tsx` | 44 | 5 | 5 | 0 |
| `lib/real-world/self-profile.ts` | 41 | 11 | 0 | 2 |
| `lib/real-world/tone-samples.ts` | 59 | 11 | 0 | 3 |
| `lib/real-world/types.ts` | 207 | 66 | 0 | 2 |
| `lib/real-world/weather-widget.ts` | 119 | 30 | 0 | 0 |
| `lib/real-world/weather.ts` | 452 | 152 | 16 | 9 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（22 個，另按所屬組別查核）</summary>

- `components/chat/auto-schedule-section.tsx`
- `components/ui/form.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/use-home-glass.ts`
- `lib/api-helpers.ts`
- `lib/character-deeplink.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/chat-info-return.ts`
- `lib/chat-plugin-storage.ts`
- `lib/chat-storage.ts`
- `lib/custom-app-storage.ts`
- `lib/kv-db.ts`
- `lib/mascot-events.ts`
- `lib/prompt-now.ts`
- `lib/prompt-time.ts`
- `lib/push-client.ts`
- `lib/recent-character.ts`
- `lib/settings-storage.ts`
- `lib/taiwan-holidays.ts`
- `lib/ui-accent-colors.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
