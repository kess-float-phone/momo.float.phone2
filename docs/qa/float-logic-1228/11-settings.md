# 11　設定｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 2 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/11-settings.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/11-settings.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

以本機 DOM 與儲存替身測開關。F01–F03 測一般 JSON 世界書匯入時尚未儲存的解析結果。

## 可重現

<a id="case-F01"></a>

### F01　uid 數字 0 被當成缺值（中）

[lib/settings-storage.ts:453](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/settings-storage.ts#L453)、[lib/settings-storage.ts:479-500](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/settings-storage.ts#L479-L500)

- **重現**　一般 entries 陣列放 uid 為數值 0 的條目。
- **目前**　重配 wb-entry 隨機編號。
- **預期**　應和字串 0 一樣保留原編號。
- **失敗測試**　[F01 · 第 19 行](../../../tests/logic-1228/11-settings.test.ts#L19)

<a id="case-F02"></a>

### F02　純空白機率變 0（中）

[lib/settings-storage.ts:462](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/settings-storage.ts#L462)

- **重現**　probability 填兩個空格。
- **目前**　解析為 0，若啟用機率判定會影響命中。
- **預期**　如同空字串用 100，明確數字 0 才保留 0。
- **失敗測試**　[F02 · 第 20 行](../../../tests/logic-1228/11-settings.test.ts#L20)

<a id="case-F03"></a>

### F03　全形排序值產生 NaN（低）

[lib/settings-storage.ts:465](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/settings-storage.ts#L465)

- **重現**　insertion_order 填「１」。
- **目前**　解析結果不是有限數值。
- **預期**　轉成 1，或依缺值規則給 50 並提示。
- **失敗測試**　[F03 · 第 21 行](../../../tests/logic-1228/11-settings.test.ts#L21)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 數字輸入涵蓋空、0、負、小數、全形、千分位、空格、表情及換行 |
| 日期與時區 | 未實跑日期型設定 |
| 清單 | 單一世界書條目及 0 號 |
| 時機與競態 | 連開兩次再關，未開真實雙分頁 |
| 條件 | 缺值與 0，啟用反向 |
| 金額與次數 | 機率、排序與數值界線 |
| 一致性 | 正常和省電儲存與 DOM 標記一致 |
| 可見範圍 | 未跑跨帳號還原 |
| 失敗處理 | 模擬配額用盡，回傳失敗且不誤開 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✔ control 正常與省電來回、寫入失敗
✔ control 0 機率、關閉條目與數字上下限
✖ F01 世界書保留數值零編號
✖ F02 空白機率使用缺省值
✖ F03 排序欄不能寫入 NaN
~~~

## 讀檔紀錄

本組 92 個檔案、40,782 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/settings-storage.ts`、`lib/power-save.ts`、`lib/number-draft.ts`、`lib/length-limits.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 695、日期與時區 72、清單 844、時機與競態 1131、條件 5151、金額與次數 380、一致性 2149、可見範圍 266、失敗處理 1762。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/cloud-backup-scheduler.tsx` | 77 | 15 | 1 | 1 |
| `components/debug-prompt-panel.tsx` | 1266 | 278 | 26 | 6 |
| `components/debug-prompt-registry.ts` | 34 | 0 | 0 | 0 |
| `components/phone-settings-app.tsx` | 609 | 74 | 1 | 1 |
| `components/settings/about-declaration.tsx` | 49 | 1 | 0 | 0 |
| `components/settings/agent-computer-settings.tsx` | 215 | 21 | 1 | 0 |
| `components/settings/api-settings.tsx` | 625 | 87 | 5 | 4 |
| `components/settings/auto-api-page.tsx` | 170 | 67 | 0 | 0 |
| `components/settings/aux-api-picker-dialog.tsx` | 80 | 3 | 0 | 0 |
| `components/settings/binding-manager.tsx` | 1230 | 238 | 1 | 0 |
| `components/settings/binding-usage-line.tsx` | 16 | 0 | 0 | 0 |
| `components/settings/browser-notification-row.tsx` | 77 | 14 | 1 | 0 |
| `components/settings/cloud-services-setup.tsx` | 683 | 92 | 25 | 9 |
| `components/settings/data-management.tsx` | 1300 | 177 | 18 | 7 |
| `components/settings/day-range.tsx` | 29 | 2 | 0 | 0 |
| `components/settings/float-ball-appearance.tsx` | 111 | 8 | 1 | 1 |
| `components/settings/house-prose-row.tsx` | 125 | 17 | 0 | 0 |
| `components/settings/image-generation-settings.tsx` | 1359 | 138 | 7 | 4 |
| `components/settings/length-settings.tsx` | 35 | 3 | 0 | 0 |
| `components/settings/line-list-textarea.tsx` | 26 | 0 | 0 | 0 |
| `components/settings/line-settings.tsx` | 425 | 54 | 9 | 4 |
| `components/settings/moderation-center.tsx` | 511 | 85 | 17 | 10 |
| `components/settings/notification-settings.tsx` | 83 | 1 | 0 | 0 |
| `components/settings/number-field.tsx` | 67 | 6 | 0 | 0 |
| `components/settings/preset-list.tsx` | 82 | 6 | 0 | 0 |
| `components/settings/preset-manager.tsx` | 2263 | 366 | 6 | 3 |
| `components/settings/prompt-modal.tsx` | 94 | 3 | 0 | 0 |
| `components/settings/regex-list.tsx` | 64 | 9 | 0 | 0 |
| `components/settings/regex-manager.tsx` | 1207 | 189 | 4 | 4 |
| `components/settings/toolbox-settings.tsx` | 2097 | 330 | 6 | 2 |
| `components/settings/usage-log-panel.tsx` | 109 | 14 | 0 | 0 |
| `components/settings/use-list-scroll.ts` | 32 | 7 | 0 | 0 |
| `components/settings/user-identity.tsx` | 343 | 19 | 1 | 1 |
| `components/settings/voice-settings.tsx` | 1086 | 157 | 9 | 5 |
| `components/settings/weixin-settings.tsx` | 573 | 90 | 11 | 6 |
| `components/settings/worldbook-docx-preview.tsx` | 157 | 11 | 1 | 1 |
| `components/settings/worldbook-list.tsx` | 70 | 7 | 0 | 0 |
| `components/settings/worldbook-manager.tsx` | 1570 | 295 | 13 | 5 |
| `lib/anthropic-sampling.ts` | 79 | 15 | 2 | 0 |
| `lib/api-helpers.ts` | 500 | 144 | 5 | 2 |
| `lib/api-log-store.ts` | 170 | 24 | 0 | 4 |
| `lib/auto-api-pause.ts` | 30 | 6 | 2 | 0 |
| `lib/auto-api.ts` | 127 | 35 | 0 | 0 |
| `lib/binding-usage.ts` | 18 | 2 | 0 | 0 |
| `lib/builtin-preset.ts` | 4104 | 6 | 0 | 0 |
| `lib/cloud-backup/config.ts` | 90 | 12 | 0 | 1 |
| `lib/cloud-backup/engine.ts` | 930 | 182 | 51 | 8 |
| `lib/cloud-backup/storage-client.ts` | 266 | 53 | 25 | 7 |
| `lib/cloud-deploy-status.ts` | 36 | 2 | 0 | 0 |
| `lib/data-management/backup.ts` | 698 | 143 | 33 | 6 |
| `lib/data-management/idb.ts` | 851 | 175 | 36 | 12 |
| `lib/data-management/keep-media.ts` | 55 | 25 | 0 | 1 |
| `lib/data-management/modules.ts` | 607 | 6 | 0 | 0 |
| `lib/data-management/restore-pending.ts` | 17 | 1 | 0 | 2 |
| `lib/data-management/serializers.ts` | 273 | 67 | 13 | 3 |
| `lib/data-management/types.ts` | 189 | 0 | 0 | 0 |
| `lib/debug-store.ts` | 55 | 0 | 0 | 0 |
| `lib/feature-flags.ts` | 4 | 0 | 0 | 0 |
| `lib/gemini-safety.ts` | 49 | 4 | 0 | 0 |
| `lib/google-image-api.ts` | 89 | 21 | 0 | 1 |
| `lib/image-generation-binding.ts` | 127 | 33 | 0 | 0 |
| `lib/image-generation-service.ts` | 1010 | 245 | 41 | 12 |
| `lib/length-limits.ts` | 81 | 23 | 0 | 1 |
| `lib/novelai-image-config.ts` | 107 | 14 | 0 | 0 |
| `lib/number-draft.ts` | 45 | 18 | 0 | 0 |
| `lib/power-save-boot.ts` | 5 | 0 | 0 | 0 |
| `lib/power-save.ts` | 53 | 4 | 0 | 2 |
| `lib/preset-drag.ts` | 38 | 9 | 0 | 0 |
| `lib/preset-entry-import.ts` | 139 | 40 | 0 | 1 |
| `lib/preset-factory-compat.ts` | 489 | 27 | 0 | 1 |
| `lib/prompt-now.ts` | 16 | 4 | 0 | 0 |
| `lib/prompt-sanitizer.ts` | 11 | 1 | 0 | 0 |
| `lib/provider-error-text.ts` | 129 | 57 | 0 | 1 |
| `lib/save-gate.ts` | 29 | 12 | 0 | 0 |
| `lib/settings-db.ts` | 203 | 20 | 8 | 4 |
| `lib/settings-delete-notice.ts` | 54 | 21 | 0 | 0 |
| `lib/settings-drafts.ts` | 15 | 4 | 0 | 0 |
| `lib/settings-storage.ts` | 1381 | 373 | 2 | 13 |
| `lib/settings-types.ts` | 495 | 0 | 0 | 0 |
| `lib/storage-health.ts` | 97 | 29 | 0 | 0 |
| `lib/storage-space.ts` | 530 | 75 | 39 | 2 |
| `lib/stt-cloud.ts` | 174 | 32 | 5 | 6 |
| `lib/stt-service.ts` | 122 | 11 | 0 | 3 |
| `lib/thinking-level.ts` | 80 | 35 | 0 | 0 |
| `lib/token-counter.ts` | 29 | 2 | 0 | 0 |
| `lib/tool-executor.ts` | 5363 | 1342 | 140 | 67 |
| `lib/tool-prompt.ts` | 263 | 52 | 0 | 4 |
| `lib/tool-storage.ts` | 671 | 103 | 0 | 8 |
| `lib/toolbox-draft.ts` | 60 | 9 | 0 | 1 |
| `lib/tts-service.ts` | 470 | 69 | 11 | 16 |
| `lib/usage-log.ts` | 306 | 94 | 0 | 5 |
| `lib/verification-availability.ts` | 4 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（162 個，另按所屬組別查核）</summary>

- `components/chat/global-chat-info-settings.tsx`
- `components/chat/user-profile-panel.tsx`
- `components/icon-glyph.tsx`
- `components/real-world/real-world-app.tsx`
- `components/ui/batch-import-dialogs.tsx`
- `components/ui/char-limit-input.tsx`
- `components/ui/feedback.tsx`
- `components/ui/form.tsx`
- `components/ui/glass-icon.tsx`
- `components/ui/modal.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/swipe-actions.tsx`
- `components/ui/use-home-glass.ts`
- `components/viewport-diagnostic.tsx`
- `lib/abort-utils.ts`
- `lib/account-client.ts`
- `lib/account-context.tsx`
- `lib/agent-computer.ts`
- `lib/auto-schedule.ts`
- `lib/batch-import.ts`
- `lib/browser-notification.ts`
- `lib/builtin-phone-workflows.ts`
- `lib/calendar-engine.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-types.ts`
- `lib/calendar-utils.ts`
- `lib/canvas-encode.ts`
- `lib/char-routine.ts`
- `lib/char-wallet.ts`
- `lib/character-deeplink.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/chat-alive.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-db.ts`
- `lib/chat-engine.ts`
- `lib/chat-offline-bridge.ts`
- `lib/chat-offline-storage.ts`
- `lib/chat-storage.ts`
- `lib/checkphone-config.ts`
- `lib/checkphone-engine.ts`
- `lib/cocreate-engine.ts`
- `lib/cocreate-storage.ts`
- `lib/cocreate-types.ts`
- `lib/connection-error-text.ts`
- `lib/content-tag-utils.ts`
- `lib/custom-app-host-api.ts`
- `lib/custom-app-market-client.ts`
- `lib/custom-app-market-types.ts`
- `lib/custom-app-sdk-registry.ts`
- `lib/custom-app-storage.ts`
- `lib/custom-app-tag-profiles.ts`
- `lib/custom-app-tool-runtime.ts`
- `lib/custom-app-types.ts`
- `lib/desktop-config.ts`
- `lib/diary-entry-engine.ts`
- `lib/diary-entry-storage.ts`
- `lib/diary-entry-timer-plan.ts`
- `lib/dismissed-undo.ts`
- `lib/download-utils.ts`
- `lib/durable-table.ts`
- `lib/dwelling-engine.ts`
- `lib/dwelling-storage.ts`
- `lib/dynamic-image-range.ts`
- `lib/face-crop.ts`
- `lib/float-ball-style.ts`
- `lib/float-invites.ts`
- `lib/floating-dock-store.ts`
- `lib/generation-parameters.ts`
- `lib/group-chat-engine.ts`
- `lib/hidden-blocks.ts`
- `lib/his-letters.ts`
- `lib/house-prose.ts`
- `lib/idb-open.ts`
- `lib/idle-reconnect-storage.ts`
- `lib/image-photo-cast.ts`
- `lib/internal-capability-storage.ts`
- `lib/interview-magazine-engine.ts`
- `lib/kv-db.ts`
- `lib/line-bridge.ts`
- `lib/line-list.ts`
- `lib/line-storage.ts`
- `lib/llm-activity.ts`
- `lib/llm-prompt-assembler.ts`
- `lib/llm-provider-adapter.ts`
- `lib/llm-stream-collect.ts`
- `lib/local-data-fs.ts`
- `lib/macro-engine.ts`
- `lib/map-rpg-engine.ts`
- `lib/map-storage.ts`
- `lib/map-types.ts`
- `lib/mascot-events.ts`
- `lib/media-cache-storage.ts`
- `lib/media-maintenance.ts`
- `lib/memory-embedding.ts`
- `lib/memory-links.ts`
- `lib/memory-storage.ts`
- `lib/memory-types.ts`
- `lib/menstrual-storage.ts`
- `lib/moderation-client.ts`
- `lib/moments-autopost.ts`
- `lib/moments-db.ts`
- `lib/moments-engine.ts`
- `lib/moments-storage.ts`
- `lib/mood-tracker.ts`
- `lib/music-control-bridge.ts`
- `lib/music-service.ts`
- `lib/music-storage.ts`
- `lib/notewall-client.ts`
- `lib/notewall-engine.ts`
- `lib/notewall-memory.ts`
- `lib/notewall-types.ts`
- `lib/notewall-utils.ts`
- `lib/offline-prompt-builder.ts`
- `lib/personal-push-cloud.ts`
- `lib/personal-push-version.ts`
- `lib/plain-error.ts`
- `lib/plan-wakes.ts`
- `lib/push-bailout-client.ts`
- `lib/push-client.ts`
- `lib/push-cloud-cap.ts`
- `lib/pwa-display-mode.ts`
- `lib/reading-engine.ts`
- `lib/reading-storage.ts`
- `lib/reading-types.ts`
- `lib/real-world/prompt.ts`
- `lib/reality-bridge/storage.ts`
- `lib/resource-hub-review.ts`
- `lib/round-summary.ts`
- `lib/schedule-relations.ts`
- `lib/schedule-user-plan.ts`
- `lib/self-hosting.ts`
- `lib/server-error-text.ts`
- `lib/sha256-stream.ts`
- `lib/shopping-engine.ts`
- `lib/shortcut-command-client.ts`
- `lib/shortcut-command-media-client.ts`
- `lib/sillytavern-worldbook.ts`
- `lib/state-value-parser.ts`
- `lib/story-engine.ts`
- `lib/story-storage.ts`
- `lib/theme-storage.ts`
- `lib/timed-wake-storage.ts`
- `lib/ui-accent-colors.ts`
- `lib/use-line-bridge.ts`
- `lib/use-touch-sort.ts`
- `lib/use-weixin-bridge.ts`
- `lib/user-macro.ts`
- `lib/vn-engine.ts`
- `lib/vn-storage.ts`
- `lib/voice-models.ts`
- `lib/weixin-bridge.ts`
- `lib/weixin-cloud-sync.ts`
- `lib/weixin-reply-hint.ts`
- `lib/weixin-storage.ts`
- `lib/worldbook-delete-backup.ts`
- `lib/worldbook-docx.ts`
- `lib/worldbook-groups.ts`
- `lib/worldbook-scenes.ts`
- `lib/xiaohongshu-engine.ts`
- `lib/xiaohongshu-storage.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
