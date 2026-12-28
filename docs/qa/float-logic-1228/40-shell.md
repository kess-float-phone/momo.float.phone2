# 40　桌面與共用模組｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 10 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/40-shell.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/40-shell.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

本組含桌面及共用模組。DS3 是回查日曆引用的經期設定共用模組。桌面測到格線函式拋錯，未測試整機是否能自行恢復。

## 可重現

<a id="case-DS1"></a>

### DS1　未知尺寸的舊小工具讓格線建立失敗（高）

[lib/widget-storage.ts:34-43](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/widget-storage.ts#L34-L43)、[lib/widget-storage.ts:70-81](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/widget-storage.ts#L70-L81)、[lib/widget-storage.ts:99-103](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/widget-storage.ts#L99-L103)

- **重現**　與正常工具一起存 size 為 bad 的舊資料，重讀並建格線。
- **目前**　通過檢查後解構不存在的尺寸而拋 TypeError。
- **預期**　略過或修復異常小工具，其餘仍能排版。
- **失敗測試**　[DS1 · 第 16 行](../../../tests/logic-1228/40-shell.test.ts#L16)

<a id="case-DS2"></a>

### DS2　小數列號讓格線建立失敗（中）

[lib/widget-storage.ts:70-81](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/widget-storage.ts#L70-L81)、[lib/widget-storage.ts:105-109](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/widget-storage.ts#L105-L109)

- **重現**　儲存 row=1.5 的小工具，讀回該頁建格線。
- **目前**　寫入不存在的列，拋 TypeError。
- **預期**　先檢查欄列都是範圍內整數。
- **失敗測試**　[DS2 · 第 20 行](../../../tests/logic-1228/40-shell.test.ts#L20)

<a id="case-DS3"></a>

### DS3　輸入全形週期 ２８ 變 21（中）

[components/calendar-app.tsx:486-502](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/calendar-app.tsx#L486-L502)、[lib/menstrual-storage.ts:81-84](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/menstrual-storage.ts#L81-L84)、[lib/menstrual-storage.ts:154-164](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/menstrual-storage.ts#L154-L164)、[lib/menstrual-storage.ts:189-195](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/menstrual-storage.ts#L189-L195)

- **重現**　依畫面呼叫 Number，再驗證並保存。
- **目前**　NaN 通過驗證，被設為下限 21。
- **預期**　應正規化成 28 或拒絕。未確認各瀏覽器數字鍵盤允許全形輸入。
- **失敗測試**　[DS3 · 第 23 行](../../../tests/logic-1228/40-shell.test.ts#L23)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空格、0、小數、全形數字 |
| 日期與時區 | 閏日、跨月、倒序及未來 |
| 清單 | 空位、占用及邊界值 |
| 時機與競態 | 重按結束，未測雙分頁 |
| 條件 | 格線邊界和週期等號 |
| 金額與次數 | 天數正規化與重複紀錄 |
| 一致性 | 輸入、驗證與儲存 |
| 可見範圍 | 不同頁格線，含 weather-widget 天氣對照 |
| 失敗處理 | 異常小工具載入後排版例外 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ 有資料：顯示快取裡的數字、真的今天與更新時間
✔ 超過 3 小時標成舊資料；超過一天不給任何天氣數字
✔ 沒設地點、沒開天氣、沒資料各有說明
✔ 虛擬地名優先，不露出真實城市
✔ 跟著定位時讀定位到的城市；關掉跟隨就用填的
✔ 在隱藏地點：只用填的城市，不出現隱藏地點，也看不出原因
✔ 跨日與時區：日期照使用者時區，昨天的高低溫不當成今天
✔ 圖示照天氣文字，晚上不畫太陽
✔ control 空格、占用、越界與頁面隔離
✔ control 日曆共用模組的週期界線、閏日及重複結束
✖ DS1 老資料中未知的小工具尺寸不能讓排版拋錯
✖ DS2 小數列號不能導致整頁無法產生格線
✖ DS3 全形週期不可無提示寫成最小天數
~~~

## 讀檔紀錄

本組 166 個檔案、36,744 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/widget-storage.ts`、`lib/widget-types.ts`、`components/widgets/widget-renderer.tsx`、`lib/menstrual-storage.ts`、`components/calendar-app.tsx`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 594、日期與時區 188、清單 653、時機與競態 1184、條件 4594、金額與次數 509、一致性 1469、可見範圍 620、失敗處理 1285。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/android-fullscreen.tsx` | 35 | 3 | 0 | 0 |
| `components/auth/account-gate.tsx` | 243 | 27 | 3 | 1 |
| `components/crash-boundary.tsx` | 68 | 7 | 0 | 0 |
| `components/desktop-customizer.css` | 238 | 0 | 0 | 0 |
| `components/desktop-customizer.tsx` | 208 | 30 | 0 | 0 |
| `components/desktop-shell.tsx` | 5365 | 997 | 4 | 20 |
| `components/icon-glyph.tsx` | 217 | 15 | 0 | 0 |
| `components/ios-status-bar.tsx` | 39 | 1 | 0 | 0 |
| `components/main-app.tsx` | 347 | 24 | 9 | 1 |
| `components/media-maintenance-scheduler.tsx` | 52 | 6 | 0 | 0 |
| `components/notice-mount.tsx` | 39 | 6 | 0 | 0 |
| `components/other-tab-prompt.tsx` | 47 | 5 | 0 | 0 |
| `components/phone-placeholder-app.tsx` | 17 | 0 | 0 | 0 |
| `components/pwa-manifest-injector.tsx` | 53 | 3 | 0 | 0 |
| `components/pwa-registrar.tsx` | 33 | 4 | 0 | 0 |
| `components/quick-action-float.tsx` | 697 | 172 | 0 | 0 |
| `components/root-crash-screen.tsx` | 23 | 1 | 0 | 0 |
| `components/saving-guard.tsx` | 32 | 4 | 0 | 0 |
| `components/splash-animation.tsx` | 611 | 69 | 0 | 0 |
| `components/ui/after-paint.tsx` | 15 | 2 | 0 | 0 |
| `components/ui/art-backdrop.tsx` | 66 | 12 | 0 | 0 |
| `components/ui/badge.tsx` | 77 | 7 | 0 | 0 |
| `components/ui/batch-import-dialogs.tsx` | 109 | 7 | 0 | 0 |
| `components/ui/button.tsx` | 71 | 7 | 0 | 0 |
| `components/ui/card-grid.tsx` | 129 | 11 | 0 | 0 |
| `components/ui/char-limit-input.tsx` | 58 | 14 | 0 | 0 |
| `components/ui/character-signature.tsx` | 87 | 12 | 0 | 0 |
| `components/ui/css-import-button.tsx` | 191 | 24 | 7 | 1 |
| `components/ui/css-scheme-picker.tsx` | 240 | 19 | 0 | 0 |
| `components/ui/entry-card.tsx` | 36 | 6 | 0 | 0 |
| `components/ui/error-text.tsx` | 35 | 3 | 0 | 0 |
| `components/ui/feedback.tsx` | 47 | 3 | 0 | 0 |
| `components/ui/form.tsx` | 149 | 17 | 0 | 0 |
| `components/ui/glass-icon-data.ts` | 36 | 0 | 0 | 0 |
| `components/ui/glass-icon.tsx` | 24 | 2 | 0 | 0 |
| `components/ui/index.ts` | 28 | 0 | 0 | 0 |
| `components/ui/menu-group.tsx` | 79 | 8 | 0 | 0 |
| `components/ui/modal.tsx` | 174 | 12 | 0 | 0 |
| `components/ui/own-css.tsx` | 154 | 36 | 0 | 0 |
| `components/ui/page-shell.tsx` | 69 | 6 | 0 | 0 |
| `components/ui/primitives.tsx` | 91 | 7 | 0 | 0 |
| `components/ui/rolling-number.tsx` | 20 | 2 | 0 | 0 |
| `components/ui/session-custom-css.tsx` | 35 | 4 | 0 | 0 |
| `components/ui/story-html-renderer.tsx` | 663 | 108 | 1 | 1 |
| `components/ui/style-choice.tsx` | 23 | 3 | 0 | 0 |
| `components/ui/swipe-actions.tsx` | 174 | 38 | 0 | 1 |
| `components/ui/theme-frost.ts` | 58 | 13 | 0 | 0 |
| `components/ui/use-home-glass.ts` | 138 | 35 | 2 | 1 |
| `components/ui/use-own-page.ts` | 25 | 5 | 0 | 0 |
| `components/viewport-diagnostic.tsx` | 267 | 62 | 0 | 2 |
| `components/weixin-sync-toast.tsx` | 80 | 8 | 0 | 0 |
| `components/widgets/diy-widget-editor.tsx` | 323 | 28 | 1 | 1 |
| `components/widgets/diy-widget-renderer.tsx` | 596 | 54 | 0 | 1 |
| `components/widgets/weather-widget.tsx` | 74 | 19 | 0 | 0 |
| `components/widgets/widget-renderer.tsx` | 2135 | 203 | 0 | 0 |
| `lib/abort-utils.ts` | 69 | 11 | 0 | 0 |
| `lib/account-client.ts` | 112 | 13 | 8 | 3 |
| `lib/account-context.tsx` | 34 | 1 | 0 | 0 |
| `lib/account-cookie-constants.ts` | 2 | 0 | 0 | 0 |
| `lib/account-gate-cookie.ts` | 59 | 17 | 6 | 0 |
| `lib/agent-computer.ts` | 121 | 17 | 3 | 2 |
| `lib/app-character-context.ts` | 121 | 32 | 1 | 4 |
| `lib/app-styles.ts` | 80 | 7 | 0 | 1 |
| `lib/background-retry.ts` | 84 | 18 | 0 | 1 |
| `lib/batch-import.ts` | 78 | 6 | 1 | 0 |
| `lib/bg-timer.ts` | 96 | 9 | 0 | 1 |
| `lib/bg-tone.ts` | 271 | 53 | 4 | 1 |
| `lib/browser-notification.ts` | 94 | 16 | 1 | 2 |
| `lib/canvas-encode.ts` | 29 | 7 | 1 | 1 |
| `lib/community-contrib.ts` | 269 | 67 | 12 | 6 |
| `lib/connection-error-text.ts` | 10 | 8 | 0 | 0 |
| `lib/content-tag-utils.ts` | 296 | 22 | 0 | 0 |
| `lib/copy-text.ts` | 23 | 1 | 1 | 2 |
| `lib/couple-widget-visibility.ts` | 34 | 2 | 0 | 1 |
| `lib/desktop-appearance.ts` | 82 | 28 | 0 | 0 |
| `lib/desktop-config.ts` | 192 | 1 | 0 | 0 |
| `lib/desktop-layout-storage.ts` | 345 | 71 | 0 | 2 |
| `lib/dismissed-undo.ts` | 19 | 5 | 0 | 1 |
| `lib/dom-scroll.ts` | 43 | 12 | 0 | 0 |
| `lib/download-utils.ts` | 90 | 21 | 6 | 3 |
| `lib/durable-table.ts` | 614 | 149 | 30 | 15 |
| `lib/dynamic-image-range.ts` | 21 | 5 | 0 | 0 |
| `lib/face-crop.ts` | 15 | 2 | 0 | 0 |
| `lib/float-ball-style.ts` | 80 | 11 | 1 | 1 |
| `lib/float-position.ts` | 12 | 0 | 0 | 0 |
| `lib/floating-dock-store.ts` | 224 | 31 | 0 | 4 |
| `lib/generate-error.ts` | 24 | 16 | 0 | 0 |
| `lib/generated-image-retry.ts` | 199 | 31 | 3 | 2 |
| `lib/gone.ts` | 37 | 6 | 0 | 0 |
| `lib/handwriting.ts` | 83 | 12 | 2 | 0 |
| `lib/hydration-gate.ts` | 27 | 6 | 0 | 0 |
| `lib/idb-open.ts` | 104 | 14 | 2 | 2 |
| `lib/image-background-removal.ts` | 179 | 28 | 2 | 0 |
| `lib/image-photo-cast.ts` | 307 | 134 | 0 | 0 |
| `lib/internal-capability-storage.ts` | 1534 | 57 | 0 | 1 |
| `lib/ios-standalone.ts` | 260 | 55 | 0 | 0 |
| `lib/ios-status-bar-edge.ts` | 621 | 171 | 1 | 2 |
| `lib/json-rows.ts` | 10 | 3 | 0 | 1 |
| `lib/kv-db.ts` | 290 | 52 | 4 | 6 |
| `lib/line-bridge.ts` | 509 | 128 | 22 | 9 |
| `lib/line-list.ts` | 18 | 3 | 0 | 0 |
| `lib/line-protocol.ts` | 247 | 50 | 2 | 1 |
| `lib/line-storage.ts` | 96 | 4 | 0 | 4 |
| `lib/local-data-fs.ts` | 923 | 186 | 28 | 8 |
| `lib/media-cache-storage.ts` | 177 | 18 | 6 | 2 |
| `lib/media-maintenance.ts` | 844 | 154 | 61 | 4 |
| `lib/menstrual-storage.ts` | 513 | 88 | 0 | 3 |
| `lib/model-wrap.ts` | 26 | 7 | 0 | 0 |
| `lib/moderation-client.ts` | 70 | 9 | 5 | 1 |
| `lib/next-paint.ts` | 16 | 3 | 0 | 0 |
| `lib/own-ink.ts` | 135 | 32 | 0 | 1 |
| `lib/personal-push-cloud.ts` | 314 | 67 | 12 | 3 |
| `lib/personal-push-version.ts` | 102 | 26 | 5 | 2 |
| `lib/photo-tone.ts` | 357 | 61 | 6 | 4 |
| `lib/plain-error.ts` | 12 | 2 | 0 | 0 |
| `lib/proxy-fetch.ts` | 26 | 6 | 0 | 1 |
| `lib/push-bailout-client.ts` | 740 | 108 | 28 | 7 |
| `lib/push-bridge-shared.ts` | 54 | 0 | 0 | 0 |
| `lib/push-bridge-sync.ts` | 520 | 87 | 19 | 7 |
| `lib/push-client.ts` | 339 | 90 | 43 | 9 |
| `lib/push-cloud-cap.ts` | 84 | 11 | 3 | 2 |
| `lib/push-idle-chain.ts` | 121 | 16 | 1 | 1 |
| `lib/push-outbox-client.ts` | 348 | 101 | 13 | 3 |
| `lib/push-preview-split.ts` | 34 | 10 | 0 | 0 |
| `lib/pwa-display-mode.ts` | 111 | 28 | 0 | 1 |
| `lib/self-hosting.ts` | 6 | 1 | 0 | 0 |
| `lib/server-error-text.ts` | 82 | 16 | 0 | 1 |
| `lib/server/account-auth.ts` | 62 | 57 | 16 | 0 |
| `lib/server/admin-auth.ts` | 51 | 14 | 3 | 0 |
| `lib/server/app-market-assets.ts` | 70 | 14 | 1 | 2 |
| `lib/server/black-market-cloud.ts` | 243 | 83 | 6 | 2 |
| `lib/server/line-relay-auth.ts` | 122 | 34 | 9 | 2 |
| `lib/server/login-rate-limit.ts` | 63 | 12 | 0 | 0 |
| `lib/server/mixology-supabase.ts` | 166 | 27 | 7 | 3 |
| `lib/server/push-job-crypto.ts` | 37 | 0 | 0 | 0 |
| `lib/server/push-service.ts` | 235 | 32 | 15 | 5 |
| `lib/server/shortcut-command-delivery.ts` | 105 | 16 | 5 | 2 |
| `lib/server/shortcut-command-result-url.ts` | 12 | 1 | 0 | 0 |
| `lib/server/shortcut-commands.ts` | 103 | 8 | 1 | 0 |
| `lib/server/shortcut-continuation.ts` | 17 | 0 | 1 | 0 |
| `lib/server/shortcut-email-service.ts` | 220 | 40 | 13 | 1 |
| `lib/server/supabase-rest.ts` | 69 | 18 | 2 | 1 |
| `lib/server/verification.ts` | 61 | 7 | 1 | 1 |
| `lib/sha256-stream.ts` | 154 | 9 | 2 | 0 |
| `lib/simplified-normalizer.ts` | 303 | 4 | 0 | 0 |
| `lib/sse-json.ts` | 85 | 15 | 0 | 1 |
| `lib/stale-build.ts` | 113 | 30 | 2 | 3 |
| `lib/steady-tap.ts` | 16 | 5 | 0 | 0 |
| `lib/taiwan-phrasing.ts` | 11 | 2 | 0 | 0 |
| `lib/text-tool-protocol.ts` | 91 | 25 | 0 | 0 |
| `lib/top-color.ts` | 176 | 79 | 0 | 0 |
| `lib/use-generation-running.ts` | 30 | 2 | 0 | 0 |
| `lib/use-line-bridge.ts` | 101 | 8 | 0 | 0 |
| `lib/use-page-draft.ts` | 27 | 4 | 0 | 0 |
| `lib/use-return-scroll.ts` | 28 | 4 | 0 | 0 |
| `lib/use-touch-sort.ts` | 334 | 57 | 0 | 0 |
| `lib/use-visible-timer.ts` | 78 | 12 | 0 | 0 |
| `lib/use-weixin-bridge.ts` | 252 | 22 | 1 | 2 |
| `lib/user-avatar-image.ts` | 25 | 2 | 0 | 0 |
| `lib/user-macro.ts` | 27 | 6 | 0 | 0 |
| `lib/weixin-bridge.ts` | 1260 | 209 | 30 | 7 |
| `lib/weixin-cloud-sync.ts` | 2539 | 432 | 57 | 22 |
| `lib/weixin-reply-hint.ts` | 7 | 2 | 0 | 0 |
| `lib/weixin-storage.ts` | 78 | 3 | 0 | 4 |
| `lib/widget-storage.ts` | 176 | 32 | 0 | 2 |
| `lib/widget-types.ts` | 139 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（185 個，另按所屬組別查核）</summary>

- `components/app-market/app-market-app.tsx`
- `components/app-market/custom-app-failure.tsx`
- `components/app-market/custom-app-runner.tsx`
- `components/calendar-app.tsx`
- `components/chat/chat-plugin-page-boundary.tsx`
- `components/chat/custom-status-frame.tsx`
- `components/chat/phone-chat-app.tsx`
- `components/chat/use-chat-viewport.ts`
- `components/checkphone/checkphone-app.tsx`
- `components/cloud-backup-scheduler.tsx`
- `components/cocreate/cocreate-app.tsx`
- `components/debug-prompt-panel.tsx`
- `components/diary/diary-app.tsx`
- `components/dreams/dreams-app.tsx`
- `components/dwelling/dwelling-app.tsx`
- `components/focus/focus-app.tsx`
- `components/game/game-hub-app.tsx`
- `components/hotnews/hot-news-app.tsx`
- `components/interview/interview-magazine-app.tsx`
- `components/ledger/ledger-app.tsx`
- `components/letters/letter-envelope.tsx`
- `components/letters/letters-app.tsx`
- `components/map/map-app.tsx`
- `components/mascot/mascot-float.tsx`
- `components/mascot/mascot-preview-host.tsx`
- `components/memory-maintenance-scheduler.tsx`
- `components/mixology/mixology-app.tsx`
- `components/music/mini-app-window.tsx`
- `components/music/music-app.tsx`
- `components/music/music-float.tsx`
- `components/music/music-player.tsx`
- `components/offline-push-revamp-announcement.tsx`
- `components/package/package-app.tsx`
- `components/phone-character-app.tsx`
- `components/phone-qa-app.tsx`
- `components/phone-resources-app.tsx`
- `components/phone-settings-app.tsx`
- `components/phone-theme-app.tsx`
- `components/reading/reading-app.tsx`
- `components/real-world/real-world-app.tsx`
- `components/reality-bridge-app.tsx`
- `components/reality-bridge-scheduler.tsx`
- `components/resource-hub/resource-hub-app.tsx`
- `components/settings/user-identity.tsx`
- `components/shopping/shopping-app.tsx`
- `components/story/story-app.tsx`
- `components/strategy/strategy-app.tsx`
- `components/threads/threads-app.tsx`
- `components/use-wallpaper-ink.ts`
- `components/vn/vn-app.tsx`
- `components/vocab/vocab-app.tsx`
- `components/xiaohongshu/xiaohongshu-app.tsx`
- `lib/api-helpers.ts`
- `lib/auto-api-pause.ts`
- `lib/auto-schedule-scheduler.tsx`
- `lib/bilingual-text.ts`
- `lib/black-market-types.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-utils.ts`
- `lib/call-vibration.ts`
- `lib/char-routine.ts`
- `lib/char-wallet.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-db.ts`
- `lib/chat-engine.ts`
- `lib/chat-line-notes.ts`
- `lib/chat-memory-settle.ts`
- `lib/chat-notification-events.ts`
- `lib/chat-share.ts`
- `lib/chat-sound.ts`
- `lib/chat-status-region.ts`
- `lib/chat-storage.ts`
- `lib/checkphone-config.ts`
- `lib/checkphone-storage.ts`
- `lib/cloud-backup/config.ts`
- `lib/cloud-backup/storage-client.ts`
- `lib/cloud-deploy-status.ts`
- `lib/css-scheme-storage.ts`
- `lib/css-scoper.ts`
- `lib/currency.ts`
- `lib/custom-app-host-api.ts`
- `lib/custom-app-market-types.ts`
- `lib/custom-app-market-update.ts`
- `lib/custom-app-reply-chain.ts`
- `lib/custom-app-storage.ts`
- `lib/custom-app-tool-runtime.ts`
- `lib/custom-app-types.ts`
- `lib/custom-sticker-storage.ts`
- `lib/data-management/idb.ts`
- `lib/data-management/modules.ts`
- `lib/data-management/serializers.ts`
- `lib/data-management/types.ts`
- `lib/diary-entry-timer-service.ts`
- `lib/dwelling-storage.ts`
- `lib/embedding-setup.ts`
- `lib/feature-flags.ts`
- `lib/float-invites-scheduler.tsx`
- `lib/follow-up-service.ts`
- `lib/future-letters-scheduler.tsx`
- `lib/generation-recovery.ts`
- `lib/generation-runs.ts`
- `lib/hand-fonts.ts`
- `lib/hidden-blocks.ts`
- `lib/home-glass.ts`
- `lib/idle-reconnect-storage.ts`
- `lib/image-generation-service.ts`
- `lib/llm-activity.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/llm-provider-adapter.ts`
- `lib/macro-engine.ts`
- `lib/mascot-context.ts`
- `lib/mascot-events.ts`
- `lib/mascot-settings.ts`
- `lib/mascot-state.ts`
- `lib/memory-injector.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-types.ts`
- `lib/moments-db.ts`
- `lib/moments-engine.ts`
- `lib/moments-storage.ts`
- `lib/moments-types.ts`
- `lib/mood-tracker.ts`
- `lib/music-bg.ts`
- `lib/music-context.tsx`
- `lib/music-service.ts`
- `lib/music-storage.ts`
- `lib/offline-shortcut-capability.ts`
- `lib/plan-wakes.ts`
- `lib/power-save.ts`
- `lib/proactive-timing.ts`
- `lib/prompt-time.ts`
- `lib/provider-error-text.ts`
- `lib/qa-error-log.ts`
- `lib/real-world/era.ts`
- `lib/real-world/location.ts`
- `lib/real-world/money.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/relationship.ts`
- `lib/real-world/scheduler.tsx`
- `lib/real-world/types.ts`
- `lib/real-world/weather-widget.ts`
- `lib/real-world/weather.ts`
- `lib/reality-bridge/engine.ts`
- `lib/reality-bridge/storage.ts`
- `lib/reality-bridge/text.ts`
- `lib/reality-bridge/types.ts`
- `lib/reasoning-translate.ts`
- `lib/recent-character.ts`
- `lib/rested-topics.ts`
- `lib/rich-message-parser.ts`
- `lib/settings-db.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/shopping-payment-request.ts`
- `lib/short-term-assembler.ts`
- `lib/shortcut-email.ts`
- `lib/signature-image.ts`
- `lib/state-value-parser.ts`
- `lib/storage-health.ts`
- `lib/story-storage.ts`
- `lib/story-styled-mark.ts`
- `lib/story-tail.ts`
- `lib/theme-font.ts`
- `lib/theme-frost.ts`
- `lib/theme-package.ts`
- `lib/theme-storage.ts`
- `lib/theme-types.ts`
- `lib/timed-wake-storage.ts`
- `lib/tone-rule-text.ts`
- `lib/tone-rule.ts`
- `lib/tool-executor.ts`
- `lib/tool-storage.ts`
- `lib/tts-service.ts`
- `lib/verification-availability.ts`
- `lib/vn-storage.ts`
- `lib/worldbook-chain.ts`
- `lib/worldbook-delete-backup.ts`
- `lib/worldbook-groups.ts`
- `lib/worldbook-scenes.ts`
- `lib/xiaohongshu-storage.ts`
- `lib/xiaohongshu-types.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
