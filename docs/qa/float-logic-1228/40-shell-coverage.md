# 元件與 lib 逐行閱讀清單

[回查核總表](README.md) · [main 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)

以此版 Git 追蹤的 `components/` 和 `lib/` 為界，共 1,098 檔，含 728 個 TS、361 個 TSX、9 個 CSS。未讀 0 檔。逐行讀過的前版內容沿用，變動的部分補讀差異，新增檔案全文讀取。末次用 Git 目錄清單和檔案內容比對，沒有漏列或停在舊版的檔案。比對只用來找漏檔、定位變動與確認版本。

每個檔案在這裡只列一次，歸在最近一次核對的 App。各 App 的原報告另列使用過的共用檔，因而單頁數量可較多。表中的版本號是用來核對檔案內容的 main 合併編號，同一份程式碼可跨多版。行數含註解與空白。

**補讀註記**　桌面共用模組的 `components/ui/glass-icon-data.ts` 初次讀取縮寫座標及長識別碼。這次按 30 行圖示展開所有不同的路徑座標、識別碼和未配對的引用，重複字串逐一核對相等。SH57 找到第 7 行帳號鎖頭的未定義漸層。未做逐像素美術驗收。

**其餘範圍**　追查時另讀的路由、樣式與服務端片段見各組。這份清單不代表整個 `app/`、`styles/`、`supabase/`、腳本、測試和第三方套件都已逐行閱讀。舊版已移除檔案不列入分母。

## 01 私聊

[逐查紀錄](01-private-manual.md)　176 檔，56,949 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat-plugin-bootstrap.tsx`|38|#409|
|`components/chat-reasoning-visibility-controller.tsx`|213|#409|
|`components/chat/add-friend-candidates.tsx`|62|#409|
|`components/chat/call-sky.tsx`|69|#409|
|`components/chat/call-stt-warning-dialog.tsx`|58|#409|
|`components/chat/call-volume-control.tsx`|83|#409|
|`components/chat/char-goals-section.tsx`|185|#420|
|`components/chat/char-routine-section.tsx`|134|#409|
|`components/chat/character-computer-page.tsx`|230|#420|
|`components/chat/chat-art-icons.tsx`|63|#409|
|`components/chat/chat-contacts-list.tsx`|610|#409|
|`components/chat/chat-day.tsx`|76|#409|
|`components/chat/chat-fallback-avatar.tsx`|14|#409|
|`components/chat/chat-history-room.tsx`|46|#409|
|`components/chat/chat-info-sky.tsx`|50|#409|
|`components/chat/chat-message-list.tsx`|766|#409|
|`components/chat/chat-page-header.tsx`|25|#409|
|`components/chat/chat-plugin-manager.tsx`|450|#420|
|`components/chat/chat-plugin-page-boundary.tsx`|97|#420|
|`components/chat/chat-plugin-slot.tsx`|71|#409|
|`components/chat/chat-room.tsx`|7807|#420|
|`components/chat/chat-rules-update-item.tsx`|64|#409|
|`components/chat/chat-screen-effect.tsx`|225|#420|
|`components/chat/chat-screen-fireworks.tsx`|303|#409|
|`components/chat/chat-settings-panel.tsx`|2363|#420|
|`components/chat/chat-sound-editor.tsx`|98|#420|
|`components/chat/chat-text-import-dialog.tsx`|164|#409|
|`components/chat/chat-viewport-build-label.tsx`|83|#409|
|`components/chat/chat-viewport-diagnostics.ts`|176|#409|
|`components/chat/contact-card-generate-flow.tsx`|156|#420|
|`components/chat/custom-status-frame.tsx`|98|#420|
|`components/chat/emoji-panel.tsx`|217|#420|
|`components/chat/float-invite-card.tsx`|43|#409|
|`components/chat/float-invite-section.tsx`|111|#420|
|`components/chat/generated-image-error-dialog.tsx`|59|#409|
|`components/chat/gift-picker-modal.tsx`|191|#409|
|`components/chat/global-chat-info-settings.tsx`|434|#420|
|`components/chat/keyboard-auto-send-debounce-item.tsx`|78|#409|
|`components/chat/media-preview-motion.ts`|34|#409|
|`components/chat/media-preview-overlay.tsx`|111|#409|
|`components/chat/message-bubble.tsx`|2571|#420|
|`components/chat/message-menu.tsx`|116|#420|
|`components/chat/mood-track-item.tsx`|36|#409|
|`components/chat/name-initial.tsx`|4|#409|
|`components/chat/now-moment-chip.tsx`|203|#420|
|`components/chat/offline-rules-update-item.tsx`|67|#409|
|`components/chat/onboarding-checklist.tsx`|100|#420|
|`components/chat/peek-phone-section.tsx`|283|#420|
|`components/chat/phone-chat-app.tsx`|427|#409|
|`components/chat/reply-count-section.tsx`|75|#409|
|`components/chat/reply-hold-banner.tsx`|87|#409|
|`components/chat/rich-input-modals.tsx`|572|#420|
|`components/chat/room-own-css.tsx`|99|#409|
|`components/chat/room-sheet.tsx`|17|#409|
|`components/chat/screen-effect-settings-modal.tsx`|160|#420|
|`components/chat/scroll-hold.ts`|75|#409|
|`components/chat/session-chat-sounds.tsx`|200|#409|
|`components/chat/state-values-panel.tsx`|73|#409|
|`components/chat/sticker-image.tsx`|66|#409|
|`components/chat/sticker-manager.tsx`|1064|#420|
|`components/chat/sticker-search-suggest.tsx`|155|#409|
|`components/chat/transfer-target-modal.tsx`|52|#409|
|`components/chat/typing-speed-section.tsx`|171|#409|
|`components/chat/use-call-keyboard-offset.ts`|140|#409|
|`components/chat/use-chat-bottom-reserve.ts`|88|#409|
|`components/chat/use-chat-entrance.ts`|19|#409|
|`components/chat/use-chat-sky.ts`|86|#409|
|`components/chat/use-chat-viewport.ts`|394|#409|
|`components/chat/use-cover-tone.ts`|55|#409|
|`components/chat/use-discard-guard.tsx`|23|#409|
|`components/chat/use-hold-to-talk.ts`|165|#409|
|`components/chat/use-ios-keyboard-dock.ts`|4|#409|
|`components/chat/use-ios-visual-viewport-track.ts`|4|#409|
|`components/chat/use-keyboard-dismiss-auto-send.ts`|282|#409|
|`components/chat/use-photo-tone.ts`|95|#409|
|`components/chat/user-profile-panel.tsx`|1695|#420|
|`components/chat/video-call-screen.tsx`|1168|#409|
|`components/chat/voice-call-screen.tsx`|1105|#409|
|`components/chat/voice-input-platform.ts`|13|#409|
|`components/chat/watch-together-view.tsx`|413|#420|
|`components/offline-push-revamp-announcement.tsx`|65|#409|
|`lib/action-parser.ts`|525|#420|
|`lib/add-friend.ts`|31|#409|
|`lib/bubble-fit.ts`|144|#409|
|`lib/call-marker.ts`|9|#420|
|`lib/call-notice.ts`|26|#409|
|`lib/call-vibration.ts`|33|#409|
|`lib/char-goals.ts`|199|#420|
|`lib/char-life.ts`|315|#420|
|`lib/char-presence.ts`|102|#420|
|`lib/char-routine.ts`|568|#420|
|`lib/character-chat-cleanup.ts`|76|#420|
|`lib/chat-alive.ts`|521|#420|
|`lib/chat-asset-storage.ts`|24|#409|
|`lib/chat-avatar-intent.ts`|148|#409|
|`lib/chat-bubble-split.ts`|81|#409|
|`lib/chat-day-stamps.ts`|15|#409|
|`lib/chat-db.ts`|284|#409|
|`lib/chat-delete-confirm.ts`|61|#420|
|`lib/chat-draft-keeper.ts`|81|#409|
|`lib/chat-engine.ts`|4137|#420|
|`lib/chat-info-return.ts`|40|#409|
|`lib/chat-input-keyboard.ts`|19|#409|
|`lib/chat-notification-events.ts`|36|#409|
|`lib/chat-offline-bridge.ts`|627|#420|
|`lib/chat-offline-storage.ts`|311|#420|
|`lib/chat-plugin-docs.ts`|171|#409|
|`lib/chat-plugin-hooks.ts`|223|#409|
|`lib/chat-plugin-loader.ts`|66|#409|
|`lib/chat-plugin-runtime.ts`|624|#420|
|`lib/chat-plugin-storage.ts`|286|#420|
|`lib/chat-plugin-types.ts`|359|#409|
|`lib/chat-record-transfer.ts`|204|#409|
|`lib/chat-rhythm.ts`|123|#409|
|`lib/chat-room-art.ts`|39|#409|
|`lib/chat-room-motion.ts`|66|#409|
|`lib/chat-row-deps.ts`|11|#409|
|`lib/chat-screen-effects.ts`|206|#420|
|`lib/chat-search-text.ts`|18|#420|
|`lib/chat-session-merge.ts`|158|#409|
|`lib/chat-sound.ts`|243|#420|
|`lib/chat-status-region.ts`|225|#409|
|`lib/chat-storage.ts`|3020|#420|
|`lib/chat-tag-display.ts`|16|#409|
|`lib/chat-text-import.ts`|138|#409|
|`lib/companion-line.ts`|73|#420|
|`lib/contact-card.ts`|85|#409|
|`lib/custom-sticker-storage.ts`|391|#420|
|`lib/feeling-aftermath.ts`|193|#420|
|`lib/feeling-mark.ts`|49|#420|
|`lib/float-invites-scheduler.tsx`|16|#409|
|`lib/float-invites.ts`|417|#420|
|`lib/follow-up-marks.ts`|14|#420|
|`lib/follow-up-service.ts`|1407|#420|
|`lib/friend-request-engine.ts`|216|#409|
|`lib/friend-request-storage.ts`|103|#409|
|`lib/generation-parameters.ts`|47|#409|
|`lib/hidden-blocks.ts`|247|#409|
|`lib/idle-reconnect-storage.ts`|105|#420|
|`lib/keyboard-auto-send-config.ts`|92|#409|
|`lib/late-messages.ts`|62|#420|
|`lib/llm-activity.ts`|10|#409|
|`lib/llm-http.ts`|51|#409|
|`lib/llm-prompt-assembler.ts`|2730|#420|
|`lib/llm-provider-adapter.ts`|1042|#420|
|`lib/llm-stream-collect.ts`|212|#409|
|`lib/no-copy-rule.ts`|17|#420|
|`lib/now-moment.ts`|389|#420|
|`lib/npc-generator.ts`|358|#420|
|`lib/offline-prompt-builder.ts`|73|#409|
|`lib/pace-mark.ts`|116|#420|
|`lib/persona-anchor.ts`|123|#420|
|`lib/plain-bubble-text.ts`|12|#409|
|`lib/proactive-timing.ts`|106|#409|
|`lib/reasoning-translate.ts`|77|#409|
|`lib/reply-count.ts`|35|#409|
|`lib/reply-hold.ts`|210|#420|
|`lib/reply-versions-store.ts`|107|#420|
|`lib/reply-versions.ts`|225|#420|
|`lib/rested-topics.ts`|190|#420|
|`lib/retracted-messages.ts`|55|#409|
|`lib/reveal-queue.ts`|102|#409|
|`lib/rich-message-parser.ts`|804|#420|
|`lib/short-term-assembler.ts`|2059|#420|
|`lib/state-value-parser.ts`|67|#420|
|`lib/sticker-data.ts`|119|#409|
|`lib/stream-preview.ts`|99|#420|
|`lib/timed-wake-storage.ts`|79|#409|
|`lib/tone-rule-text.ts`|61|#420|
|`lib/tool-flow-message.ts`|9|#420|
|`lib/typing-speed.ts`|118|#409|
|`lib/user-pronouns.ts`|7|#409|
|`lib/voice-emotion.ts`|76|#420|
|`lib/watch-captions.ts`|237|#420|
|`lib/watch-together.ts`|201|#420|
|`lib/who-does-what.ts`|5|#409|

## 01 群聊

[逐查紀錄](01-group-manual.md)　16 檔，4,639 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat/group-call-screen.tsx`|890|#420|
|`components/chat/group-create-modal.tsx`|180|#420|
|`components/chat/group-extras-section.tsx`|136|#420|
|`components/chat/group-topic-item.tsx`|122|#420|
|`lib/group-action-target.ts`|31|#409|
|`lib/group-admin.ts`|355|#420|
|`lib/group-aftertalk.ts`|224|#420|
|`lib/group-chat-engine.ts`|1663|#420|
|`lib/group-continue.ts`|55|#420|
|`lib/group-extras.ts`|122|#420|
|`lib/group-membership.ts`|69|#420|
|`lib/group-now.ts`|142|#420|
|`lib/group-private-gap.ts`|72|#420|
|`lib/group-topic-boxes.ts`|388|#420|
|`lib/group-topic-share-runner.ts`|67|#420|
|`lib/group-topic-share.ts`|123|#409|

## 02 記憶

[逐查紀錄](02-memory-manual.md)　90 檔，15,999 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat/forget-memories-option.tsx`|32|#409|
|`components/memory-maintenance-scheduler.tsx`|35|#409|
|`components/memory/calibrate-sheet.tsx`|123|#409|
|`components/memory/context-range-row.tsx`|79|#409|
|`components/memory/delete-restore-row.tsx`|79|#420|
|`components/memory/deleted-character-memories.tsx`|57|#409|
|`components/memory/embedding-api-row.tsx`|96|#409|
|`components/memory/memory-api-panel.tsx`|174|#409|
|`components/memory/memory-cognition-panel.tsx`|319|#420|
|`components/memory/memory-import-row.tsx`|191|#420|
|`components/memory/memory-room-grid.tsx`|60|#420|
|`components/memory/memory-search-input.tsx`|66|#420|
|`components/memory/memory-sticker.tsx`|38|#409|
|`components/memory/memory-timeline.tsx`|746|#420|
|`components/memory/memory-usage-sheet.tsx`|282|#420|
|`components/memory/remember-now-row.tsx`|47|#409|
|`components/memory/rescore-row.tsx`|112|#420|
|`components/memory/revise-row.tsx`|94|#420|
|`components/memory/skipped-row.tsx`|69|#409|
|`components/memory/summarize-card.tsx`|297|#409|
|`components/memory/summary-tier-row.tsx`|54|#409|
|`components/memory/text-merge-row.tsx`|100|#409|
|`components/memory/unbox-row.tsx`|106|#409|
|`components/memory/unproven-row.tsx`|74|#409|
|`components/memory/use-tab-scroll.ts`|23|#409|
|`lib/changed-messages.ts`|92|#420|
|`lib/chat-memory-settle.ts`|26|#409|
|`lib/core-memory-builder.ts`|316|#420|
|`lib/core-memory-versions.ts`|65|#409|
|`lib/cross-app-timeline.ts`|227|#420|
|`lib/embedding-cache.ts`|104|#409|
|`lib/embedding-cooldown.ts`|87|#409|
|`lib/embedding-setup.ts`|73|#409|
|`lib/forget-with-messages.ts`|30|#409|
|`lib/her-corrections.ts`|397|#420|
|`lib/memory-api-slots.ts`|79|#420|
|`lib/memory-backoff.ts`|68|#409|
|`lib/memory-box-runner.ts`|106|#420|
|`lib/memory-boxes.ts`|313|#420|
|`lib/memory-busy.ts`|29|#409|
|`lib/memory-calibration.ts`|77|#420|
|`lib/memory-cognition.ts`|696|#420|
|`lib/memory-consolidation.ts`|116|#420|
|`lib/memory-delete-backup.ts`|113|#420|
|`lib/memory-digest.ts`|833|#420|
|`lib/memory-embedding.ts`|417|#420|
|`lib/memory-entity-recall.ts`|243|#420|
|`lib/memory-event-continuation.ts`|358|#409|
|`lib/memory-event-time.ts`|123|#420|
|`lib/memory-how-known.ts`|69|#420|
|`lib/memory-import-runner.ts`|94|#420|
|`lib/memory-import.ts`|285|#420|
|`lib/memory-link-backfill.ts`|156|#420|
|`lib/memory-links.ts`|579|#420|
|`lib/memory-maintenance.ts`|53|#409|
|`lib/memory-mood-context.ts`|55|#420|
|`lib/memory-patch.ts`|57|#420|
|`lib/memory-pending.ts`|36|#409|
|`lib/memory-people.ts`|25|#409|
|`lib/memory-proof-runner.ts`|18|#409|
|`lib/memory-proof.ts`|284|#420|
|`lib/memory-quiet-turn.ts`|74|#409|
|`lib/memory-recall-query.ts`|348|#420|
|`lib/memory-recall-trace.ts`|99|#420|
|`lib/memory-request-cards.ts`|6|#409|
|`lib/memory-rerank.ts`|156|#420|
|`lib/memory-rescore-runner.ts`|51|#420|
|`lib/memory-rescore.ts`|214|#420|
|`lib/memory-revise-runner.ts`|77|#420|
|`lib/memory-revise.ts`|319|#420|
|`lib/memory-rooms.ts`|400|#420|
|`lib/memory-same-thing.ts`|279|#420|
|`lib/memory-scoring.ts`|750|#420|
|`lib/memory-sent-notes.ts`|7|#409|
|`lib/memory-service.ts`|419|#420|
|`lib/memory-stance.ts`|146|#420|
|`lib/memory-stuck.ts`|103|#420|
|`lib/memory-summarizer.ts`|946|#420|
|`lib/memory-summary-status.ts`|169|#420|
|`lib/memory-temperament.ts`|41|#420|
|`lib/memory-text-dedupe.ts`|226|#420|
|`lib/memory-text-merge-runner.ts`|39|#420|
|`lib/memory-time-anchor.ts`|110|#409|
|`lib/memory-timeline-text.ts`|51|#409|
|`lib/memory-types.ts`|421|#420|
|`lib/memory-unbox-runner.ts`|75|#420|
|`lib/memory-unbox.ts`|166|#420|
|`lib/mood-tracker.ts`|141|#420|
|`lib/round-summary.ts`|98|#420|
|`lib/summary-api-first.ts`|16|#409|

## 03 記帳

[逐查紀錄](03-ledger-manual.md)　4 檔，782 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/ledger/ledger-app.tsx`|432|#420|
|`components/ledger/ledger-icons.tsx`|50|#409|
|`components/ledger/ledger-ring.tsx`|106|#420|
|`lib/ledger.ts`|194|#420|

## 04 錢包

[逐查紀錄](04-wallet-manual.md)　6 檔，1,188 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat/char-wallet-section.tsx`|100|#420|
|`components/chat/scan-pay-card.tsx`|61|#420|
|`components/chat/wallet-panel.tsx`|609|#420|
|`lib/char-wallet.ts`|229|#420|
|`lib/chat-money.ts`|180|#420|
|`lib/clip-text.ts`|9|#420|

## 05 日曆與行程

[逐查紀錄](05-calendar-manual.md)　27 檔，5,550 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/calendar-app.tsx`|1115|#420|
|`components/calendar/batch-dialog.tsx`|107|#408|
|`components/calendar/calendar-dialog.tsx`|99|#408|
|`components/calendar/detail-page.tsx`|466|#420|
|`components/calendar/event-edit-modal.tsx`|230|#420|
|`components/calendar/event-icon.tsx`|38|#408|
|`components/calendar/month-page.tsx`|371|#408|
|`components/chat/auto-schedule-section.tsx`|95|#408|
|`lib/auto-schedule-scheduler.tsx`|17|#408|
|`lib/auto-schedule.ts`|137|#420|
|`lib/calendar-auto-attempt.ts`|27|#408|
|`lib/calendar-batch.ts`|411|#420|
|`lib/calendar-engine.ts`|805|#420|
|`lib/calendar-layout.ts`|77|#408|
|`lib/calendar-month.ts`|59|#408|
|`lib/calendar-storage.ts`|527|#420|
|`lib/calendar-types.ts`|48|#408|
|`lib/cancelled-plans.ts`|37|#420|
|`lib/lunar.ts`|111|#408|
|`lib/plan-cooldown.ts`|115|#420|
|`lib/plan-wakes.ts`|118|#420|
|`lib/schedule-changes.ts`|71|#408|
|`lib/schedule-now.ts`|92|#408|
|`lib/schedule-relations.ts`|155|#420|
|`lib/schedule-threads.ts`|53|#420|
|`lib/schedule-user-plan.ts`|119|#420|
|`lib/spoken-time.ts`|50|#420|

## 06 日記

[逐查紀錄](06-diary-manual.md)　14 檔，4,820 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/diary/diary-app.tsx`|21|#408|
|`components/diary/diary-entries-app.tsx`|1541|#420|
|`components/diary/diary-hand.tsx`|54|#408|
|`components/diary/diary-motion.ts`|122|#408|
|`components/diary/diary-photo.tsx`|103|#420|
|`components/diary/note-wall-app.tsx`|1797|#420|
|`lib/diary-entry-engine.ts`|159|#420|
|`lib/diary-entry-storage.ts`|320|#420|
|`lib/diary-entry-timer-plan.ts`|67|#420|
|`lib/diary-entry-timer-service.ts`|129|#408|
|`lib/diary-entry-types.ts`|66|#408|
|`lib/diary-entry-utils.ts`|244|#420|
|`lib/diary-generating-tracker.ts`|40|#408|
|`lib/diary-photo.ts`|157|#420|

## 07 時光信

[逐查紀錄](07-letters-manual.md)　13 檔，2,266 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/letters/his-letters-toggle.tsx`|36|#409|
|`components/letters/letter-envelope.tsx`|235|#420|
|`components/letters/letter-labels.ts`|51|#409|
|`components/letters/letter-scene.tsx`|103|#409|
|`components/letters/letter-write.tsx`|147|#420|
|`components/letters/letters-app.tsx`|393|#420|
|`lib/date-anchors.ts`|83|#409|
|`lib/future-letters-scheduler.tsx`|16|#409|
|`lib/future-letters.ts`|677|#420|
|`lib/his-letters.ts`|169|#420|
|`lib/letter-notices.ts`|137|#420|
|`lib/letter-post.ts`|120|#420|
|`lib/letter-tag.ts`|99|#420|

## 08 朋友圈

[逐查紀錄](08-moments-manual.md)　12 檔，4,903 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat/moment-post-card.tsx`|902|#420|
|`components/chat/moments-compose.tsx`|430|#420|
|`components/chat/moments-feed.tsx`|725|#420|
|`lib/moment-photo-runs.ts`|10|#420|
|`lib/moments-care.ts`|61|#409|
|`lib/moments-comment-threading.ts`|78|#420|
|`lib/moments-db.ts`|72|#409|
|`lib/moments-engine.ts`|1912|#420|
|`lib/moments-now.ts`|55|#409|
|`lib/moments-reply-target.ts`|61|#420|
|`lib/moments-storage.ts`|539|#420|
|`lib/moments-types.ts`|58|#420|

## 09 攻略本

[逐查紀錄](09-strategy-manual.md)　2 檔，2,013 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/strategy/strategy-app.tsx`|828|#420|
|`lib/strategy-book.ts`|1185|#420|

## 10 劇情

[逐查紀錄](10-story-manual.md)　21 檔，7,756 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/story/story-app-base.tsx`|2860|#420|
|`components/story/story-app.tsx`|3|#411|
|`components/story/story-cloth-cover.tsx`|13|#411|
|`components/story/story-pagination-manager.tsx`|427|#420|
|`components/story/story-script-pages.tsx`|380|#420|
|`components/story/story-scroll-fix.tsx`|25|#411|
|`components/story/story-settings-page.tsx`|724|#420|
|`lib/house-prose.ts`|249|#420|
|`lib/prose-segments.ts`|36|#411|
|`lib/story-engine.ts`|583|#420|
|`lib/story-failure.ts`|18|#411|
|`lib/story-file.ts`|375|#420|
|`lib/story-meet.ts`|47|#411|
|`lib/story-parser.ts`|159|#420|
|`lib/story-phone-group.ts`|11|#411|
|`lib/story-scripts.ts`|185|#420|
|`lib/story-storage.ts`|1212|#420|
|`lib/story-styled-mark.ts`|10|#411|
|`lib/story-tail.ts`|38|#420|
|`lib/story-voice-groups.ts`|102|#420|
|`lib/story-world.ts`|299|#420|

## 11 設定

[逐查紀錄](11-settings-manual.md)　83 檔，39,016 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/cloud-backup-scheduler.tsx`|85|#420|
|`components/debug-prompt-panel.tsx`|1293|#420|
|`components/debug-prompt-registry.ts`|34|#411|
|`components/phone-settings-app.tsx`|626|#420|
|`components/settings/about-declaration.tsx`|49|#411|
|`components/settings/agent-computer-settings.tsx`|232|#420|
|`components/settings/api-settings.tsx`|668|#420|
|`components/settings/auto-api-page.tsx`|176|#420|
|`components/settings/aux-api-picker-dialog.tsx`|80|#411|
|`components/settings/binding-manager.tsx`|1245|#420|
|`components/settings/binding-usage-line.tsx`|16|#411|
|`components/settings/browser-notification-row.tsx`|77|#411|
|`components/settings/character-view-page.tsx`|120|#411|
|`components/settings/cloud-services-setup.tsx`|687|#420|
|`components/settings/data-management.tsx`|1305|#420|
|`components/settings/day-range.tsx`|29|#411|
|`components/settings/float-ball-appearance.tsx`|116|#420|
|`components/settings/house-prose-row.tsx`|125|#411|
|`components/settings/image-generation-settings.tsx`|1391|#420|
|`components/settings/length-settings.tsx`|36|#420|
|`components/settings/line-list-textarea.tsx`|26|#411|
|`components/settings/line-settings.tsx`|429|#420|
|`components/settings/moderation-center.tsx`|534|#420|
|`components/settings/notification-settings.tsx`|83|#411|
|`components/settings/number-field.tsx`|67|#411|
|`components/settings/preset-list.tsx`|82|#411|
|`components/settings/preset-manager.tsx`|2284|#420|
|`components/settings/prompt-modal.tsx`|94|#411|
|`components/settings/regex-list.tsx`|64|#411|
|`components/settings/regex-manager.tsx`|1225|#420|
|`components/settings/toolbox-settings.tsx`|2146|#420|
|`components/settings/usage-log-panel.tsx`|109|#420|
|`components/settings/use-list-scroll.ts`|32|#411|
|`components/settings/user-identity.tsx`|355|#420|
|`components/settings/voice-settings.tsx`|1133|#420|
|`components/settings/weixin-settings.tsx`|583|#420|
|`components/settings/worldbook-docx-preview.tsx`|168|#420|
|`lib/anthropic-sampling.ts`|79|#411|
|`lib/auto-api-pause.ts`|30|#411|
|`lib/auto-api.ts`|131|#420|
|`lib/binding-usage.ts`|18|#411|
|`lib/builtin-preset.ts`|4107|#420|
|`lib/cloud-backup/config.ts`|90|#411|
|`lib/cloud-backup/engine.ts`|953|#420|
|`lib/cloud-backup/storage-client.ts`|285|#420|
|`lib/cloud-deploy-status.ts`|48|#420|
|`lib/data-management/backup.ts`|729|#420|
|`lib/data-management/idb.ts`|912|#420|
|`lib/data-management/keep-media.ts`|55|#411|
|`lib/data-management/modules.ts`|625|#420|
|`lib/data-management/restore-pending.ts`|17|#411|
|`lib/data-management/serializers.ts`|278|#420|
|`lib/data-management/types.ts`|191|#420|
|`lib/debug-store.ts`|55|#411|
|`lib/feature-flags.ts`|4|#411|
|`lib/gemini-safety.ts`|49|#411|
|`lib/google-image-api.ts`|89|#411|
|`lib/image-generation-binding.ts`|127|#420|
|`lib/image-generation-service.ts`|1018|#420|
|`lib/length-limits.ts`|91|#420|
|`lib/novelai-image-config.ts`|107|#411|
|`lib/preset-drag.ts`|38|#411|
|`lib/preset-factory-compat.ts`|514|#420|
|`lib/prompt-sanitizer.ts`|11|#411|
|`lib/save-gate.ts`|29|#411|
|`lib/settings-db.ts`|227|#420|
|`lib/settings-delete-notice.ts`|73|#420|
|`lib/settings-drafts.ts`|15|#411|
|`lib/settings-storage.ts`|1442|#420|
|`lib/settings-types.ts`|499|#411|
|`lib/storage-space.ts`|529|#420|
|`lib/stt-cloud.ts`|189|#411|
|`lib/stt-service.ts`|122|#411|
|`lib/thinking-level.ts`|80|#420|
|`lib/token-counter.ts`|29|#411|
|`lib/tool-executor.ts`|5472|#420|
|`lib/tool-prompt.ts`|263|#411|
|`lib/tool-storage.ts`|671|#420|
|`lib/toolbox-draft.ts`|60|#411|
|`lib/tts-service.ts`|498|#420|
|`lib/usage-log.ts`|310|#420|
|`lib/verification-availability.ts`|4|#411|
|`lib/voice-models.ts`|49|#411|

## 12 角色與世界書

[逐查紀錄](12-character-manual.md)　29 檔，8,865 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/character/character-home.tsx`|357|#420|
|`components/character/delete-memories-option.tsx`|37|#420|
|`components/character/handwriting-sheet.tsx`|152|#420|
|`components/character/relation-dialogs.tsx`|105|#412|
|`components/character/signature-field.tsx`|126|#412|
|`components/character/sky-file.tsx`|47|#412|
|`components/character/world-tabs.tsx`|159|#420|
|`components/phone-character-app.tsx`|3282|#420|
|`components/settings/worldbook-list.tsx`|70|#412|
|`components/settings/worldbook-manager.tsx`|1590|#412|
|`lib/brief-persona.ts`|69|#420|
|`lib/char-language.ts`|53|#420|
|`lib/character-board-view.ts`|65|#420|
|`lib/character-deeplink.ts`|18|#412|
|`lib/character-delete.ts`|105|#420|
|`lib/character-phone-data.ts`|24|#420|
|`lib/character-remark.ts`|13|#412|
|`lib/character-storage.ts`|550|#420|
|`lib/character-types.ts`|38|#412|
|`lib/character-version-storage.ts`|161|#420|
|`lib/character-world-layout.ts`|42|#412|
|`lib/character-world-storage.ts`|409|#420|
|`lib/friend-search.ts`|18|#412|
|`lib/macro-engine.ts`|382|#420|
|`lib/moments-autopost.ts`|228|#412|
|`lib/sillytavern-worldbook.ts`|250|#420|
|`lib/worldbook-delete-backup.ts`|156|#420|
|`lib/worldbook-docx.ts`|334|#420|
|`lib/worldbook-keys.ts`|25|#420|

## 13 專注

[逐查紀錄](13-focus-manual.md)　3 檔，727 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/focus/focus-app.tsx`|371|#420|
|`lib/focus.ts`|304|#420|
|`lib/world-setting-priority.ts`|52|#413|

## 14 背單字

[逐查紀錄](14-vocab-manual.md)　4 檔，956 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/vocab/vocab-app.tsx`|690|#420|
|`lib/chat-session-remove.ts`|48|#413|
|`lib/vocab-speech.ts`|46|#420|
|`lib/vocab.ts`|172|#420|

## 15 包裹

[逐查紀錄](15-package-manual.md)　3 檔，1,336 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/package/package-app.tsx`|979|#420|
|`lib/package-storage.ts`|212|#420|
|`lib/package-tracking.ts`|145|#420|

## 16 購物

[逐查紀錄](16-shopping-manual.md)　13 檔，6,963 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/shopping/black-market-app.tsx`|3014|#420|
|`components/shopping/shopping-app.tsx`|2020|#420|
|`components/shopping/shopping-art.ts`|89|#413|
|`lib/recent-character.ts`|27|#413|
|`lib/shopping-currency.ts`|40|#413|
|`lib/shopping-engine.ts`|492|#413|
|`lib/shopping-gift-utils.ts`|109|#413|
|`lib/shopping-payment-request.ts`|201|#413|
|`lib/shopping-price-display.ts`|53|#420|
|`lib/shopping-storage.ts`|248|#420|
|`lib/shopping-types.ts`|62|#413|
|`lib/wallet-storage.ts`|550|#413|
|`lib/wallet-types.ts`|58|#413|

## 17 音樂

[逐查紀錄](17-music-manual.md)　18 檔，5,876 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat/listen-together-chip.tsx`|81|#413|
|`components/music/cover-image.tsx`|12|#413|
|`components/music/mini-app-window.tsx`|156|#413|
|`components/music/music-app.tsx`|2035|#420|
|`components/music/music-artist.tsx`|203|#413|
|`components/music/music-comments.tsx`|258|#420|
|`components/music/music-float.tsx`|240|#413|
|`components/music/music-player.tsx`|707|#420|
|`lib/music-action-queue.ts`|66|#413|
|`lib/music-api-defaults.ts`|24|#413|
|`lib/music-bg.ts`|124|#413|
|`lib/music-context.tsx`|475|#413|
|`lib/music-control-bridge.ts`|35|#413|
|`lib/music-lyrics.ts`|133|#413|
|`lib/music-queue.ts`|19|#413|
|`lib/music-service.ts`|1029|#413|
|`lib/music-storage.ts`|182|#413|
|`lib/storage-health.ts`|97|#413|

## 18 查手機

[逐查紀錄](18-checkphone-manual.md)　44 檔，30,524 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/checkphone/checkphone-app.tsx`|1040|#420|
|`components/checkphone/checkphone-assets-page.tsx`|625|#420|
|`components/checkphone/checkphone-bilibili-page.tsx`|423|#420|
|`components/checkphone/checkphone-browser-page.tsx`|338|#420|
|`components/checkphone/checkphone-chat-page.tsx`|2209|#420|
|`components/checkphone/checkphone-debug-error-card.tsx`|139|#420|
|`components/checkphone/checkphone-douban-page.tsx`|369|#420|
|`components/checkphone/checkphone-douyin-page.tsx`|1479|#420|
|`components/checkphone/checkphone-email-page.tsx`|374|#420|
|`components/checkphone/checkphone-glyph.tsx`|22|#413|
|`components/checkphone/checkphone-home.tsx`|324|#420|
|`components/checkphone/checkphone-instagram-page.tsx`|442|#420|
|`components/checkphone/checkphone-messages-page.tsx`|334|#420|
|`components/checkphone/checkphone-music-page.tsx`|693|#420|
|`components/checkphone/checkphone-notes-page.tsx`|454|#420|
|`components/checkphone/checkphone-phone-page.tsx`|490|#420|
|`components/checkphone/checkphone-photos-page.tsx`|385|#420|
|`components/checkphone/checkphone-reading-page.tsx`|448|#420|
|`components/checkphone/checkphone-reddit-page.tsx`|521|#420|
|`components/checkphone/checkphone-shopping-page.tsx`|714|#420|
|`components/checkphone/checkphone-steam-page.tsx`|513|#420|
|`components/checkphone/checkphone-takeout-page.tsx`|492|#420|
|`components/checkphone/checkphone-telegram-page.tsx`|487|#420|
|`components/checkphone/checkphone-weibo-page.tsx`|1920|#420|
|`components/checkphone/checkphone-x-page.tsx`|541|#420|
|`components/checkphone/checkphone-xiaohongshu-page.tsx`|1344|#420|
|`components/checkphone/checkphone-youtube-page.tsx`|573|#420|
|`components/checkphone/use-scroll-return.ts`|20|#413|
|`lib/calendar-utils.ts`|167|#413|
|`lib/chat-time.ts`|72|#413|
|`lib/checkphone-batch-split.ts`|54|#420|
|`lib/checkphone-config.ts`|1312|#413|
|`lib/checkphone-engine.ts`|9386|#420|
|`lib/checkphone-factory-compat.ts`|261|#420|
|`lib/checkphone-json-repair.ts`|123|#413|
|`lib/checkphone-money.ts`|52|#420|
|`lib/checkphone-refresh-tracker.ts`|115|#413|
|`lib/checkphone-settings.ts`|47|#413|
|`lib/checkphone-storage.ts`|413|#420|
|`lib/checkphone-text-compat.ts`|131|#420|
|`lib/companion-context.ts`|30|#413|
|`lib/currency.ts`|146|#413|
|`lib/peek-phone.ts`|368|#420|
|`lib/provider-error-text.ts`|134|#413|

## 19 夢境劇場

[逐查紀錄](19-dreams-manual.md)　11 檔，2,585 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/dreams/dream-theatre.tsx`|267|#420|
|`components/dreams/dream-writer.tsx`|377|#420|
|`components/dreams/dreams-app.tsx`|135|#413|
|`lib/dream-read-position.ts`|45|#413|
|`lib/dream-story.ts`|501|#420|
|`lib/dream-theatre.ts`|525|#420|
|`lib/dream-variety.ts`|224|#420|
|`lib/dream-wake.ts`|78|#420|
|`lib/generation-journal.ts`|214|#413|
|`lib/generation-recovery.ts`|189|#413|
|`lib/keep-unreadable.ts`|30|#420|

## 20 棲所

[逐查紀錄](20-dwelling-manual.md)　9 檔，2,240 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/dwelling/dwelling-app.tsx`|605|#420|
|`components/dwelling/room-view.tsx`|503|#420|
|`lib/dwelling-engine.ts`|384|#420|
|`lib/dwelling-image.ts`|127|#420|
|`lib/dwelling-item-page.ts`|37|#413|
|`lib/dwelling-regenerate.ts`|83|#420|
|`lib/dwelling-storage.ts`|270|#420|
|`lib/memory-dynamics.ts`|88|#413|
|`lib/memory-usage-log.ts`|143|#413|

## 21 在場

[逐查紀錄](21-interview-manual.md)　8 檔，3,610 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/interview/cover-title.tsx`|162|#420|
|`components/interview/interview-magazine-app.tsx`|1852|#420|
|`lib/interview-magazine-engine.ts`|1005|#420|
|`lib/interview-magazine-memory.ts`|150|#420|
|`lib/interview-magazine-storage.ts`|187|#420|
|`lib/interview-magazine-types.ts`|153|#413|
|`lib/interview-quote.ts`|60|#420|
|`lib/llm-json.ts`|41|#413|

## 22 閱讀

[逐查紀錄](22-reading-manual.md)　38 檔，10,689 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/reading/reading-annotation-menu.tsx`|82|#421|
|`components/reading/reading-app.tsx`|231|#421|
|`components/reading/reading-appearance-dialog.tsx`|199|#421|
|`components/reading/reading-book-art.ts`|90|#413|
|`components/reading/reading-book-flight.tsx`|114|#413|
|`components/reading/reading-book.module.css`|72|#413|
|`components/reading/reading-book.tsx`|66|#413|
|`components/reading/reading-chrome.module.css`|241|#421|
|`components/reading/reading-interaction-dialog.tsx`|311|#413|
|`components/reading/reading-layout-controls.module.css`|13|#421|
|`components/reading/reading-layout-controls.tsx`|48|#421|
|`components/reading/reading-mark-menu.tsx`|44|#421|
|`components/reading/reading-marks.module.css`|74|#421|
|`components/reading/reading-night.ts`|14|#413|
|`components/reading/reading-notes-panel.tsx`|121|#421|
|`components/reading/reading-panel-exit.tsx`|45|#413|
|`components/reading/reading-pdf-viewer.tsx`|684|#421|
|`components/reading/reading-photo.ts`|62|#413|
|`components/reading/reading-selector.tsx`|165|#421|
|`components/reading/reading-shelf-shade.tsx`|132|#413|
|`components/reading/reading-shelf.module.css`|380|#413|
|`components/reading/reading-shelf.tsx`|715|#421|
|`components/reading/reading-viewer.tsx`|3598|#421|
|`components/reading/use-reading-together.ts`|78|#421|
|`lib/power-save-boot.ts`|5|#413|
|`lib/power-save.ts`|53|#413|
|`lib/reading-annotation-menu.ts`|23|#421|
|`lib/reading-appearance.ts`|188|#421|
|`lib/reading-engine.ts`|529|#421|
|`lib/reading-line-wrap.ts`|49|#413|
|`lib/reading-marks.ts`|165|#421|
|`lib/reading-mood.ts`|27|#421|
|`lib/reading-parser.ts`|1018|#421|
|`lib/reading-pick.ts`|54|#421|
|`lib/reading-spot.ts`|157|#421|
|`lib/reading-storage.ts`|461|#421|
|`lib/reading-together.ts`|284|#421|
|`lib/reading-types.ts`|97|#421|

## 23 漫卷

[逐查紀錄](23-vn-manual.md)　17 檔，4,137 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/vn/vn-app.tsx`|90|#420|
|`components/vn/vn-chapters.tsx`|166|#420|
|`components/vn/vn-delete-dialog.tsx`|81|#420|
|`components/vn/vn-player.tsx`|1440|#420|
|`components/vn/vn-select.tsx`|280|#420|
|`components/vn/vn-ui.tsx`|118|#414|
|`lib/context-range.ts`|81|#414|
|`lib/story-continuity.ts`|457|#414|
|`lib/vn-builtin-scenes.ts`|59|#414|
|`lib/vn-chapter.ts`|39|#420|
|`lib/vn-deleted.ts`|52|#420|
|`lib/vn-edit.ts`|45|#414|
|`lib/vn-engine.ts`|332|#420|
|`lib/vn-parser.ts`|202|#414|
|`lib/vn-reply-tracker.ts`|55|#420|
|`lib/vn-storage.ts`|566|#420|
|`lib/vn-types.ts`|74|#420|

## 24 冒險

[逐查紀錄](24-map-manual.md)　19 檔，9,559 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/map/map-app.tsx`|50|#414|
|`components/map/map-ink-art.tsx`|327|#414|
|`components/map/map-lobby.tsx`|603|#414|
|`components/map/map-renderer.tsx`|157|#414|
|`components/map/map-text-stream.tsx`|291|#414|
|`components/map/map-view.tsx`|2487|#414|
|`components/map/map.css`|472|#414|
|`lib/map-dm-parse.ts`|121|#414|
|`lib/map-engine.ts`|1661|#414|
|`lib/map-ink-paint.ts`|45|#414|
|`lib/map-ink-stamps.ts`|47|#414|
|`lib/map-ink.ts`|565|#414|
|`lib/map-json-extract.ts`|68|#414|
|`lib/map-label-layout.ts`|46|#414|
|`lib/map-prompt-compat.ts`|35|#414|
|`lib/map-round.ts`|206|#414|
|`lib/map-rpg-engine.ts`|1619|#414|
|`lib/map-storage.ts`|471|#414|
|`lib/map-types.ts`|288|#414|

## 25 共創

[逐查紀錄](25-cocreate-manual.md)　7 檔，6,876 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/cocreate/cocreate-app.tsx`|3158|#420|
|`lib/cocreate-engine.ts`|1096|#414|
|`lib/cocreate-keep.ts`|37|#420|
|`lib/cocreate-memory.ts`|169|#414|
|`lib/cocreate-storage.ts`|432|#420|
|`lib/cocreate-tools.ts`|1810|#414|
|`lib/cocreate-types.ts`|174|#414|

## 26 遊戲

[逐查紀錄](26-game-manual.md)　13 檔，6,780 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/game/game-case.tsx`|98|#414|
|`components/game/game-hall.tsx`|227|#414|
|`components/game/game-hub-app.tsx`|3961|#414|
|`lib/game-access.ts`|71|#414|
|`lib/game-builtin-html.ts`|6|#414|
|`lib/game-builtins.ts`|60|#414|
|`lib/game-creator-guide.ts`|452|#414|
|`lib/game-engine.ts`|240|#414|
|`lib/game-hall-client.ts`|93|#414|
|`lib/game-leave.ts`|335|#414|
|`lib/game-storage.ts`|602|#414|
|`lib/game-types.ts`|169|#414|
|`lib/online-room-client.ts`|466|#414|

## 27 獨家特調

[逐查紀錄](27-mixology-manual.md)　37 檔，14,922 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/mixology/connector-sheet.tsx`|319|#415|
|`components/mixology/mechanism-panel.tsx`|1033|#415|
|`components/mixology/mix-cup.tsx`|98|#415|
|`components/mixology/mixology-app.tsx`|1536|#415|
|`components/mixology/mixology-editor.tsx`|1047|#415|
|`components/mixology/mixology-game.tsx`|1787|#415|
|`components/mixology/mixology-hall.tsx`|967|#415|
|`components/mixology/mixology-preview.tsx`|712|#415|
|`components/mixology/mixology-shared.tsx`|398|#415|
|`components/mixology/prose-view.tsx`|123|#415|
|`components/mixology/rich-text.tsx`|96|#415|
|`components/mixology/slot-editor.tsx`|452|#415|
|`components/mixology/ticket-frame.tsx`|72|#415|
|`components/mixology/trusted-slot.tsx`|63|#415|
|`lib/mixology/assembler.ts`|318|#415|
|`lib/mixology/audio-player.ts`|90|#415|
|`lib/mixology/builtin.ts`|161|#415|
|`lib/mixology/card-freeform.ts`|187|#415|
|`lib/mixology/connectors.ts`|230|#415|
|`lib/mixology/crafting-guides.ts`|365|#415|
|`lib/mixology/css-scope.ts`|232|#415|
|`lib/mixology/cup-kind.ts`|19|#415|
|`lib/mixology/engine.ts`|1095|#415|
|`lib/mixology/frame-height.ts`|57|#415|
|`lib/mixology/hall-client.ts`|194|#415|
|`lib/mixology/hall-parts.ts`|146|#415|
|`lib/mixology/mat-thumb.ts`|150|#415|
|`lib/mixology/mechanism-protocol.ts`|184|#415|
|`lib/mixology/mechanism-runtime.ts`|281|#415|
|`lib/mixology/panel-say-guard.ts`|38|#415|
|`lib/mixology/prose.ts`|329|#415|
|`lib/mixology/state.ts`|206|#415|
|`lib/mixology/storage.ts`|369|#415|
|`lib/mixology/ticket-doc.ts`|28|#415|
|`lib/mixology/transfer.ts`|464|#415|
|`lib/mixology/trusted-runtime.ts`|195|#415|
|`lib/mixology/types.ts`|881|#415|

## 28 小紅書

[逐查紀錄](28-xiaohongshu-manual.md)　15 檔，7,385 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/checkphone/checkphone-bilingual-text.tsx`|125|#415|
|`components/ui/no-one-here.tsx`|10|#415|
|`components/ui/use-character-view.ts`|14|#415|
|`components/xiaohongshu/xiaohongshu-app.tsx`|3569|#415|
|`lib/bilingual-prompt-defaults.ts`|135|#415|
|`lib/bilingual-text.ts`|110|#415|
|`lib/chat-share.ts`|38|#415|
|`lib/number-draft.ts`|74|#415|
|`lib/xiaohongshu-character-profile.ts`|9|#415|
|`lib/xiaohongshu-comment-ids.ts`|63|#415|
|`lib/xiaohongshu-engine.ts`|2039|#415|
|`lib/xiaohongshu-memory.ts`|238|#415|
|`lib/xiaohongshu-merge.ts`|54|#415|
|`lib/xiaohongshu-storage.ts`|472|#415|
|`lib/xiaohongshu-types.ts`|435|#415|

## 29 脆

[逐查紀錄](29-threads-manual.md)　16 檔，2,229 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/threads/threads-app.tsx`|415|#415|
|`lib/api-helpers.ts`|504|#415|
|`lib/character-delete-links.ts`|37|#415|
|`lib/chat-line-notes.ts`|78|#415|
|`lib/example-dialogue.ts`|24|#415|
|`lib/generation-runs.ts`|176|#415|
|`lib/llm-cut.ts`|71|#415|
|`lib/memory-injector.ts`|218|#415|
|`lib/plain-talk.ts`|34|#415|
|`lib/threads-client.ts`|232|#420|
|`lib/threads-reply-engine.ts`|135|#415|
|`lib/tone-rule.ts`|21|#415|
|`lib/user-now-text.ts`|20|#415|
|`lib/worldbook-chain.ts`|96|#415|
|`lib/worldbook-groups.ts`|110|#415|
|`lib/worldbook-scenes.ts`|58|#415|

## 30 熱點

[逐查紀錄](30-hotnews-manual.md)　3 檔，453 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/hotnews/hot-news-app.tsx`|260|#415|
|`lib/hot-news-text.ts`|89|#415|
|`lib/hot-news.ts`|104|#415|

## 31 現實世界

[逐查紀錄](31-realworld-manual.md)　23 檔，3,687 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/real-world/real-world-app.tsx`|431|#416|
|`components/real-world/self-profile-cards.tsx`|124|#416|
|`components/real-world/weather-page.tsx`|105|#416|
|`components/real-world/where-pages.tsx`|277|#416|
|`lib/character-time.ts`|232|#416|
|`lib/prompt-now.ts`|16|#416|
|`lib/prompt-time.ts`|113|#416|
|`lib/real-world/ai-self-model.ts`|51|#416|
|`lib/real-world/chat-hint.ts`|70|#416|
|`lib/real-world/era.ts`|30|#416|
|`lib/real-world/holidays.ts`|37|#416|
|`lib/real-world/location.ts`|561|#416|
|`lib/real-world/migration.ts`|83|#416|
|`lib/real-world/money.ts`|44|#416|
|`lib/real-world/prompt.ts`|337|#416|
|`lib/real-world/relationship.ts`|102|#416|
|`lib/real-world/scheduler.tsx`|44|#416|
|`lib/real-world/self-profile.ts`|41|#416|
|`lib/real-world/tone-samples.ts`|59|#416|
|`lib/real-world/types.ts`|210|#416|
|`lib/real-world/weather-widget.ts`|119|#416|
|`lib/real-world/weather.ts`|452|#416|
|`lib/taiwan-holidays.ts`|149|#416|

## 32 現實橋

[逐查紀錄](32-bridge-manual.md)　11 檔，4,003 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/reality-bridge-app.tsx`|2238|#417|
|`components/reality-bridge-scheduler.tsx`|89|#417|
|`lib/offline-shortcut-capability.ts`|210|#417|
|`lib/reality-bridge/engine.ts`|428|#417|
|`lib/reality-bridge/storage.ts`|553|#417|
|`lib/reality-bridge/text.ts`|14|#417|
|`lib/reality-bridge/types.ts`|93|#417|
|`lib/shortcut-command-client.ts`|231|#417|
|`lib/shortcut-command-media-client.ts`|18|#417|
|`lib/shortcut-continuation-client.ts`|115|#417|
|`lib/shortcut-email.ts`|14|#417|

## 33 築境

[逐查紀錄](33-world-manual.md)　16 檔，3,311 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/world-builder/GenerateModal.tsx`|596|#418|
|`components/world-builder/ImportModal.tsx`|108|#418|
|`components/world-builder/ModelPalette.tsx`|103|#418|
|`components/world-builder/PropertyPanel.tsx`|354|#418|
|`components/world-builder/SceneSaveLoadModal.tsx`|146|#418|
|`components/world-builder/SceneViewport.tsx`|792|#418|
|`components/world-builder/SettingsModal.tsx`|141|#418|
|`components/world-builder/WbConfirm.tsx`|25|#418|
|`components/world-builder/WorldBuilder.tsx`|411|#418|
|`components/world-builder/generate-flow.ts`|9|#418|
|`components/world-builder/legacy-model-urls.ts`|32|#418|
|`components/world-builder/model-db.ts`|102|#418|
|`components/world-builder/model-optimize.ts`|92|#418|
|`components/world-builder/scene-db.ts`|135|#418|
|`components/world-builder/scene-store.ts`|147|#418|
|`components/world-builder/thumbnail-generator.ts`|118|#418|

## 34 應用市場與匯入應用

[逐查紀錄](34-market-manual.md)　23 檔，12,575 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/app-market/app-market-app.tsx`|1952|#418|
|`components/app-market/custom-app-failure.tsx`|183|#418|
|`components/app-market/custom-app-runner.tsx`|2247|#418|
|`lib/app-call-limiter.ts`|90|#418|
|`lib/builtin-phone-workflows.ts`|835|#418|
|`lib/custom-app-chat-directives.ts`|217|#418|
|`lib/custom-app-creator-guide.ts`|1463|#418|
|`lib/custom-app-host-api.ts`|2577|#418|
|`lib/custom-app-market-client.ts`|26|#418|
|`lib/custom-app-market-types.ts`|31|#418|
|`lib/custom-app-market-update.ts`|23|#418|
|`lib/custom-app-ownership.ts`|63|#418|
|`lib/custom-app-package.ts`|50|#418|
|`lib/custom-app-permission-labels.ts`|85|#418|
|`lib/custom-app-registration.ts`|541|#418|
|`lib/custom-app-reply-chain.ts`|38|#418|
|`lib/custom-app-sdk-registry.ts`|135|#418|
|`lib/custom-app-storage.ts`|1183|#418|
|`lib/custom-app-tag-profiles.ts`|161|#418|
|`lib/custom-app-tags.ts`|117|#418|
|`lib/custom-app-tool-runtime.ts`|230|#418|
|`lib/custom-app-types.ts`|297|#418|
|`lib/market-sync.ts`|31|#418|

## 35 資源集市

[逐查紀錄](35-hub-manual.md)　15 檔，6,259 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/resource-hub/market-icons.tsx`|44|#418|
|`components/resource-hub/market.css`|226|#418|
|`components/resource-hub/pixel-stickers.tsx`|382|#418|
|`components/resource-hub/resource-hub-app.tsx`|2705|#418|
|`components/resource-hub/rich-editor.tsx`|401|#418|
|`components/resource-hub/rich-text.tsx`|95|#418|
|`lib/character-worldbook-transfer.ts`|237|#418|
|`lib/preset-entry-import.ts`|143|#418|
|`lib/resource-hub-client.ts`|764|#418|
|`lib/resource-hub-flowers.ts`|111|#418|
|`lib/resource-hub-identity.ts`|107|#418|
|`lib/resource-hub-profile.ts`|111|#418|
|`lib/resource-hub-review.ts`|324|#418|
|`lib/resource-hub-types.ts`|123|#418|
|`lib/resource-hub-upload.ts`|486|#418|

## 36 資源庫

[逐查紀錄](36-resources-manual.md)　19 檔，8,029 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/memory/memory-bank-page.tsx`|2615|#418|
|`components/phone-resources-app.tsx`|228|#418|
|`components/vn/vn-asset-page.tsx`|594|#418|
|`lib/black-market-builtins.ts`|555|#418|
|`lib/black-market-client.ts`|141|#418|
|`lib/black-market-scene-engine.ts`|335|#418|
|`lib/black-market-storage.ts`|970|#418|
|`lib/black-market-types.ts`|161|#418|
|`lib/character-view.ts`|152|#418|
|`lib/memory-date-edit.ts`|81|#418|
|`lib/memory-storage.ts`|658|#418|
|`lib/notewall-client.ts`|212|#418|
|`lib/notewall-engine.ts`|226|#418|
|`lib/notewall-local.ts`|58|#418|
|`lib/notewall-memory.ts`|158|#418|
|`lib/notewall-types.ts`|114|#418|
|`lib/notewall-utils.ts`|485|#418|
|`lib/time-order.ts`|8|#418|
|`lib/vn-asset-storage.ts`|278|#418|

## 37 工坊

[逐查紀錄](37-qa-manual.md)　16 檔，8,634 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/phone-qa-app.tsx`|1747|#418|
|`components/qa-file-card.tsx`|155|#418|
|`lib/api-log-store.ts`|170|#418|
|`lib/qa-agent-engine.ts`|893|#418|
|`lib/qa-agent-tools.ts`|1524|#418|
|`lib/qa-chat-store.ts`|956|#418|
|`lib/qa-computer-tools.ts`|203|#418|
|`lib/qa-content-tools.ts`|1748|#418|
|`lib/qa-error-log.ts`|58|#418|
|`lib/qa-faq.ts`|196|#418|
|`lib/qa-feedback.ts`|75|#418|
|`lib/qa-github-write.ts`|299|#418|
|`lib/qa-github.ts`|353|#418|
|`lib/qa-iframe-error-bridge.ts`|39|#418|
|`lib/qa-knowledge.ts`|125|#418|
|`lib/qa-prefs.ts`|93|#418|

## 38 桌面小助手

[逐查紀錄](38-mascot-manual.md)　13 檔，11,061 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/chat/mascot-chat-room.tsx`|1358|#419|
|`components/mascot/mascot-float.tsx`|2484|#419|
|`components/mascot/mascot-preview-host.tsx`|94|#419|
|`lib/mascot-chat-store.ts`|791|#419|
|`lib/mascot-context.ts`|33|#419|
|`lib/mascot-engine.ts`|721|#419|
|`lib/mascot-events.ts`|101|#419|
|`lib/mascot-feature-knowledge.ts`|252|#419|
|`lib/mascot-prompts.ts`|824|#419|
|`lib/mascot-settings.ts`|132|#419|
|`lib/mascot-state.ts`|58|#419|
|`lib/mascot-tools.ts`|3478|#419|
|`lib/mixology/mascot-tools.ts`|735|#419|

## 39 主題

[逐查紀錄](39-theme-manual.md)　26 檔，9,069 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/color-scheme-picker.tsx`|41|#419|
|`components/color-scheme-sync.tsx`|28|#419|
|`components/css-import-enhancer.tsx`|10|#419|
|`components/phone-theme-app.tsx`|2080|#419|
|`components/use-wallpaper-ink.ts`|396|#419|
|`components/wallpaper-ink.css`|45|#419|
|`lib/color-scheme.ts`|64|#419|
|`lib/cover-color.ts`|76|#419|
|`lib/css-asset-storage.ts`|137|#419|
|`lib/css-asset-tools.ts`|1166|#419|
|`lib/css-boost.ts`|283|#419|
|`lib/css-examples.ts`|2096|#419|
|`lib/css-scheme-storage.ts`|59|#419|
|`lib/css-scoper.ts`|178|#419|
|`lib/hand-fonts.ts`|131|#419|
|`lib/home-glass-sides.ts`|113|#419|
|`lib/home-glass.ts`|133|#419|
|`lib/signature-image.ts`|113|#419|
|`lib/theme-font.ts`|20|#419|
|`lib/theme-frost.ts`|87|#419|
|`lib/theme-package.ts`|538|#419|
|`lib/theme-preset-storage.ts`|206|#419|
|`lib/theme-storage.ts`|381|#419|
|`lib/theme-types.ts`|392|#419|
|`lib/ui-accent-colors.ts`|39|#419|
|`lib/wallpaper-ink.ts`|257|#419|

## 40 桌面與共用模組

[逐查紀錄](40-shell-manual.md)　165 檔，37,053 行

|路徑|行數|核對版|
|---|---:|---:|
|`components/android-fullscreen.tsx`|35|#420|
|`components/auth/account-gate.tsx`|243|#420|
|`components/crash-boundary.tsx`|68|#420|
|`components/desktop-customizer.css`|238|#420|
|`components/desktop-customizer.tsx`|208|#420|
|`components/desktop-shell.tsx`|5368|#420|
|`components/icon-glyph.tsx`|217|#420|
|`components/ios-status-bar.tsx`|39|#420|
|`components/main-app.tsx`|347|#420|
|`components/media-maintenance-scheduler.tsx`|52|#420|
|`components/notice-mount.tsx`|39|#420|
|`components/other-tab-prompt.tsx`|47|#420|
|`components/phone-placeholder-app.tsx`|17|#420|
|`components/pwa-manifest-injector.tsx`|53|#420|
|`components/pwa-registrar.tsx`|33|#420|
|`components/quick-action-float.tsx`|700|#420|
|`components/root-crash-screen.tsx`|23|#420|
|`components/saving-guard.tsx`|32|#420|
|`components/splash-animation.tsx`|611|#420|
|`components/ui/after-paint.tsx`|15|#420|
|`components/ui/art-backdrop.tsx`|66|#420|
|`components/ui/badge.tsx`|77|#420|
|`components/ui/batch-import-dialogs.tsx`|117|#420|
|`components/ui/button.tsx`|71|#420|
|`components/ui/card-grid.tsx`|129|#420|
|`components/ui/char-limit-input.tsx`|58|#420|
|`components/ui/character-signature.tsx`|87|#420|
|`components/ui/css-import-button.tsx`|191|#420|
|`components/ui/css-scheme-picker.tsx`|240|#420|
|`components/ui/entry-card.tsx`|36|#420|
|`components/ui/error-text.tsx`|35|#420|
|`components/ui/feedback.tsx`|47|#420|
|`components/ui/form.tsx`|149|#420|
|`components/ui/glass-icon-data.ts`|36|#420|
|`components/ui/glass-icon.tsx`|24|#420|
|`components/ui/index.ts`|28|#420|
|`components/ui/menu-group.tsx`|79|#420|
|`components/ui/modal.tsx`|174|#420|
|`components/ui/own-css.tsx`|154|#420|
|`components/ui/page-shell.tsx`|69|#420|
|`components/ui/primitives.tsx`|91|#420|
|`components/ui/rolling-number.tsx`|20|#420|
|`components/ui/session-custom-css.tsx`|35|#420|
|`components/ui/story-html-renderer.tsx`|676|#420|
|`components/ui/style-choice.tsx`|23|#420|
|`components/ui/swipe-actions.tsx`|174|#420|
|`components/ui/theme-frost.ts`|58|#420|
|`components/ui/use-home-glass.ts`|138|#420|
|`components/ui/use-own-page.ts`|25|#420|
|`components/viewport-diagnostic.tsx`|267|#420|
|`components/weixin-sync-toast.tsx`|80|#420|
|`components/widgets/diy-widget-editor.tsx`|323|#420|
|`components/widgets/diy-widget-renderer.tsx`|596|#420|
|`components/widgets/weather-widget.tsx`|74|#420|
|`components/widgets/widget-renderer.tsx`|2135|#420|
|`lib/abort-utils.ts`|73|#420|
|`lib/account-client.ts`|112|#420|
|`lib/account-context.tsx`|34|#420|
|`lib/account-cookie-constants.ts`|2|#420|
|`lib/account-gate-cookie.ts`|59|#420|
|`lib/agent-computer.ts`|121|#420|
|`lib/app-character-context.ts`|118|#420|
|`lib/app-styles.ts`|84|#420|
|`lib/background-retry.ts`|84|#420|
|`lib/batch-import.ts`|84|#420|
|`lib/bg-timer.ts`|96|#420|
|`lib/bg-tone.ts`|271|#420|
|`lib/browser-notification.ts`|94|#420|
|`lib/canvas-encode.ts`|29|#420|
|`lib/community-contrib.ts`|269|#420|
|`lib/connection-error-text.ts`|10|#420|
|`lib/content-tag-utils.ts`|297|#420|
|`lib/copy-text.ts`|23|#420|
|`lib/couple-widget-visibility.ts`|34|#420|
|`lib/desktop-appearance.ts`|82|#420|
|`lib/desktop-config.ts`|192|#420|
|`lib/desktop-layout-storage.ts`|345|#420|
|`lib/dismissed-undo.ts`|19|#420|
|`lib/dom-scroll.ts`|43|#420|
|`lib/download-utils.ts`|94|#420|
|`lib/durable-table.ts`|625|#420|
|`lib/dynamic-image-range.ts`|21|#420|
|`lib/face-crop.ts`|15|#420|
|`lib/float-ball-style.ts`|80|#420|
|`lib/float-position.ts`|12|#420|
|`lib/floating-dock-store.ts`|224|#420|
|`lib/generate-error.ts`|24|#420|
|`lib/generated-image-retry.ts`|210|#420|
|`lib/gone.ts`|37|#420|
|`lib/handwriting.ts`|83|#420|
|`lib/hydration-gate.ts`|27|#420|
|`lib/idb-open.ts`|104|#420|
|`lib/image-background-removal.ts`|179|#420|
|`lib/image-photo-cast.ts`|307|#420|
|`lib/internal-capability-storage.ts`|1536|#420|
|`lib/ios-standalone.ts`|260|#420|
|`lib/ios-status-bar-edge.ts`|621|#420|
|`lib/json-rows.ts`|10|#420|
|`lib/kv-db.ts`|290|#420|
|`lib/line-bridge.ts`|531|#420|
|`lib/line-list.ts`|18|#420|
|`lib/line-protocol.ts`|248|#420|
|`lib/line-storage.ts`|96|#420|
|`lib/local-data-fs.ts`|966|#420|
|`lib/media-cache-storage.ts`|177|#420|
|`lib/media-maintenance.ts`|851|#420|
|`lib/menstrual-storage.ts`|532|#420|
|`lib/model-wrap.ts`|26|#420|
|`lib/moderation-client.ts`|70|#420|
|`lib/next-paint.ts`|16|#420|
|`lib/own-ink.ts`|135|#420|
|`lib/personal-push-cloud.ts`|314|#420|
|`lib/personal-push-version.ts`|114|#420|
|`lib/photo-tone.ts`|357|#420|
|`lib/plain-error.ts`|12|#420|
|`lib/proxy-fetch.ts`|26|#420|
|`lib/push-bailout-client.ts`|774|#420|
|`lib/push-bridge-shared.ts`|54|#420|
|`lib/push-bridge-sync.ts`|520|#420|
|`lib/push-client.ts`|345|#420|
|`lib/push-cloud-cap.ts`|84|#420|
|`lib/push-idle-chain.ts`|121|#420|
|`lib/push-outbox-client.ts`|354|#420|
|`lib/push-preview-split.ts`|34|#420|
|`lib/pwa-display-mode.ts`|111|#420|
|`lib/self-hosting.ts`|6|#420|
|`lib/server-error-text.ts`|82|#420|
|`lib/server/account-auth.ts`|62|#420|
|`lib/server/admin-auth.ts`|51|#420|
|`lib/server/app-market-assets.ts`|70|#420|
|`lib/server/black-market-cloud.ts`|244|#420|
|`lib/server/line-relay-auth.ts`|122|#420|
|`lib/server/login-rate-limit.ts`|63|#420|
|`lib/server/mixology-supabase.ts`|166|#420|
|`lib/server/push-job-crypto.ts`|37|#420|
|`lib/server/push-service.ts`|235|#420|
|`lib/server/shortcut-command-delivery.ts`|105|#420|
|`lib/server/shortcut-command-result-url.ts`|12|#420|
|`lib/server/shortcut-commands.ts`|103|#420|
|`lib/server/shortcut-continuation.ts`|17|#420|
|`lib/server/shortcut-email-service.ts`|220|#420|
|`lib/server/supabase-rest.ts`|69|#420|
|`lib/server/verification.ts`|61|#420|
|`lib/sha256-stream.ts`|154|#420|
|`lib/simplified-normalizer.ts`|303|#420|
|`lib/sse-json.ts`|85|#420|
|`lib/stale-build.ts`|113|#420|
|`lib/steady-tap.ts`|16|#420|
|`lib/text-tool-protocol.ts`|91|#420|
|`lib/top-color.ts`|176|#420|
|`lib/use-generation-running.ts`|30|#420|
|`lib/use-line-bridge.ts`|110|#420|
|`lib/use-page-draft.ts`|27|#420|
|`lib/use-return-scroll.ts`|28|#420|
|`lib/use-touch-sort.ts`|352|#420|
|`lib/use-visible-timer.ts`|78|#420|
|`lib/use-weixin-bridge.ts`|262|#420|
|`lib/user-avatar-image.ts`|25|#420|
|`lib/user-macro.ts`|27|#420|
|`lib/weixin-bridge.ts`|1260|#420|
|`lib/weixin-cloud-sync.ts`|2600|#420|
|`lib/weixin-reply-hint.ts`|7|#420|
|`lib/weixin-storage.ts`|78|#420|
|`lib/widget-storage.ts`|180|#420|
|`lib/widget-types.ts`|139|#420|

