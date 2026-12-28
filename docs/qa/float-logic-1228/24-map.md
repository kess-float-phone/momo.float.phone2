# 24　冒險｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 6 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/24-map.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/24-map.test.ts
```

以下測試直接呼叫回合結算，模擬模型輸出不一致，未證實每種輸出都能抵達 UI。

## 可重現

### MP1　支線推進讓主線兩個進度不同（中）

[lib/map-round.ts:96-107](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/map-round.ts#L96-L107)、[lib/map-round.ts:196](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/map-round.ts#L196)

- **重現**　主線階段皆 0，mainQuestEvent 假而 advanceMainQuest 真。
- **目前**　外層 1，導演 0。
- **預期**　兩處應使用相同推進條件。
- **失敗測試**　[MP1 · 第 11 行](../../../tests/logic-1228/24-map.test.ts#L11)

### MP2　同名夥伴一次損血兩人都扣（中）

[lib/map-round.ts:92-94](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/map-round.ts#L92-L94)、[lib/map-round.ts:119-122](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/map-round.ts#L119-L122)

- **重現**　兩位不同 ID 均名月，結算 月:HP-3。
- **目前**　兩人皆從 10 變 7。
- **預期**　依 ID 定位，歧義時不能全扣。
- **失敗測試**　[MP2 · 第 14 行](../../../tests/logic-1228/24-map.test.ts#L14)

### MP3　不存在的人移動也會開圖（中）

[lib/map-round.ts:163-181](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/map-round.ts#L163-L181)

- **重現**　未加入隊伍的人名移往城。
- **目前**　玩家發現城。
- **預期**　先驗證角色存在才解鎖。
- **失敗測試**　[MP3 · 第 15 行](../../../tests/logic-1228/24-map.test.ts#L15)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 負數、名稱與壞欄位 |
| 日期與時區 | 合成單回合，未跨日 |
| 清單 | 重複鑰匙、兩名同名 |
| 時機與競態 | 假 API 截斷與重試 |
| 條件 | 支線與推進條件 |
| 金額與次數 | HP 低於 0、主線次數 |
| 一致性 | 兩進度欄 |
| 可見範圍 | 未知人物開圖 |
| 失敗處理 | 含 map-dm-parse 失敗測試 |

## 讀檔紀錄

本組 19 個檔案、9,552 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/map-round.ts`、`lib/map-dm-parse.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/map/map-app.tsx` | 50 | 7 | 0 | 0 |
| `components/map/map-ink-art.tsx` | 327 | 89 | 11 | 0 |
| `components/map/map-lobby.tsx` | 600 | 121 | 5 | 1 |
| `components/map/map-renderer.tsx` | 157 | 50 | 0 | 0 |
| `components/map/map-text-stream.tsx` | 291 | 31 | 0 | 0 |
| `components/map/map-view.tsx` | 2487 | 505 | 12 | 12 |
| `components/map/map.css` | 472 | 0 | 0 | 0 |
| `lib/map-dm-parse.ts` | 121 | 63 | 0 | 4 |
| `lib/map-engine.ts` | 1661 | 243 | 0 | 0 |
| `lib/map-ink-paint.ts` | 45 | 5 | 0 | 0 |
| `lib/map-ink-stamps.ts` | 47 | 0 | 0 | 0 |
| `lib/map-ink.ts` | 565 | 180 | 0 | 0 |
| `lib/map-json-extract.ts` | 68 | 26 | 0 | 1 |
| `lib/map-label-layout.ts` | 46 | 7 | 0 | 0 |
| `lib/map-prompt-compat.ts` | 35 | 4 | 0 | 0 |
| `lib/map-round.ts` | 202 | 59 | 0 | 0 |
| `lib/map-rpg-engine.ts` | 1619 | 334 | 14 | 9 |
| `lib/map-storage.ts` | 471 | 45 | 4 | 10 |
| `lib/map-types.ts` | 288 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（34 個，另按所屬組別查核）</summary>

- `components/chat/message-bubble.tsx`
- `components/ui/art-backdrop.tsx`
- `components/ui/form.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/style-choice.tsx`
- `lib/api-helpers.ts`
- `lib/app-styles.ts`
- `lib/bilingual-prompt-defaults.ts`
- `lib/calendar-storage.ts`
- `lib/char-routine.ts`
- `lib/character-storage.ts`
- `lib/chat-engine.ts`
- `lib/durable-table.ts`
- `lib/generation-runs.ts`
- `lib/house-prose.ts`
- `lib/kv-db.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/model-wrap.ts`
- `lib/next-paint.ts`
- `lib/plain-talk.ts`
- `lib/provider-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/short-term-assembler.ts`
- `lib/steady-tap.ts`
- `lib/story-continuity.ts`
- `lib/story-meet.ts`
- `lib/token-counter.ts`
- `lib/tone-rule.ts`
- `lib/use-page-draft.ts`
- `lib/user-macro.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
