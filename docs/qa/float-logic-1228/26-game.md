# 26　遊戲｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**2 項有失敗斷言，0 項懷疑。** 本檔另有 6 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/26-game.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/26-game.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

## 可重現

<a id="case-GA1"></a>

### GA1　中文角色槽 ID 變成同一個底線（中）

[lib/game-storage.ts:65-75](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/game-storage.ts#L65-L75)、[lib/game-storage.ts:538-545](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/game-storage.ts#L538-L545)

- **重現**　解析 ID 為甲及乙的兩個角色槽。
- **目前**　兩個都成為 _。
- **預期**　保留不同識別或阻止匯入並報錯。
- **失敗測試**　[GA1 · 第 12 行](../../../tests/logic-1228/26-game.test.ts#L12)

<a id="case-GA2"></a>

### GA2　遊戲事件相同編號可跨角色覆蓋（中）

[lib/game-storage.ts:473-506](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/game-storage.ts#L473-L506)

- **重現**　A、B 各在不同遊戲記同一 eventId 1，再讀 A。
- **目前**　A 的紀錄消失。
- **預期**　納入遊戲與角色 ID 去重，或拒絕衝突。此處以呼叫端傳入編號重現，未證實自動編號會重複。
- **失敗測試**　[GA2 · 第 16 行](../../../tests/logic-1228/26-game.test.ts#L16)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 中文、空與非 JSON |
| 日期與時區 | 未測跨日 |
| 清單 | 重複事件和槽位 |
| 時機與競態 | 連送同事件 |
| 條件 | 上限 12 |
| 金額與次數 | 同事件保留一筆 |
| 一致性 | 比較解析後 ID |
| 可見範圍 | 含 game-workshop-access 角色權限對照 |
| 失敗處理 | 不合法 JSON 回空 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 只有用到角色、模型、記憶的工坊遊戲才要問，舊的沒有標記也認得
✔ 沒按允許叫不到；按了只開說好的那幾件
✔ 按了允許，畫面還是跟 Float 隔離；原本的高階遊戲照舊
✔ 允許一次就記住；改版多用到別的才再問
✔ 有選角畫面的工坊遊戲只碰得到選進來的人
✔ control 壞 JSON、空、角色槽上限與同事件重送
✖ GA1 中文角色槽正規化後不能撞號
✖ GA2 不同遊戲同事件編號不應消掉另一角色的記錄
~~~

## 讀檔紀錄

本組 13 個檔案、6,773 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/game-storage.ts`、`lib/game-engine.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 145、日期與時區 41、清單 200、時機與競態 251、條件 945、金額與次數 133、一致性 415、可見範圍 102、失敗處理 458。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/game/game-case.tsx` | 98 | 29 | 0 | 0 |
| `components/game/game-hall.tsx` | 227 | 32 | 0 | 0 |
| `components/game/game-hub-app.tsx` | 3954 | 713 | 51 | 25 |
| `lib/game-access.ts` | 71 | 12 | 0 | 0 |
| `lib/game-builtin-html.ts` | 6 | 0 | 0 | 0 |
| `lib/game-builtins.ts` | 60 | 2 | 0 | 0 |
| `lib/game-creator-guide.ts` | 452 | 0 | 0 | 0 |
| `lib/game-engine.ts` | 240 | 54 | 3 | 0 |
| `lib/game-hall-client.ts` | 93 | 29 | 15 | 1 |
| `lib/game-leave.ts` | 335 | 22 | 0 | 0 |
| `lib/game-storage.ts` | 602 | 154 | 0 | 4 |
| `lib/game-types.ts` | 169 | 0 | 0 | 0 |
| `lib/online-room-client.ts` | 466 | 85 | 22 | 5 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（35 個，另按所屬組別查核）</summary>

- `lib/account-client.ts`
- `lib/account-context.tsx`
- `lib/app-call-limiter.ts`
- `lib/calendar-storage.ts`
- `lib/canvas-encode.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/character-world-storage.ts`
- `lib/chat-alive.ts`
- `lib/chat-engine.ts`
- `lib/connection-error-text.ts`
- `lib/download-utils.ts`
- `lib/generation-runs.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/moderation-client.ts`
- `lib/next-paint.ts`
- `lib/prompt-time.ts`
- `lib/provider-error-text.ts`
- `lib/pwa-display-mode.ts`
- `lib/qa-iframe-error-bridge.ts`
- `lib/real-world/era.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/relationship.ts`
- `lib/server-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/use-return-scroll.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
