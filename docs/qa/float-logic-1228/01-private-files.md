# 私聊閱讀紀錄（進行中）

基準 [main · 01987122](https://github.com/kess-float-phone/momo.float.phone2/tree/01987122cd36a5d51eb8db8ca263f9fa0a4ef671)。逐行看過全檔才列在第一區。抽看、用測試載入、上一輪程式掃描都不算讀完。從前輪聊天清單加回聊天目錄與交叉依賴，後續循呼叫補列。其餘 App 未開始這輪複查。

## 已逐行讀完 37 檔，共 7,745 行

|檔案|全檔行數|讀取內容|
|---|---:|---|
|[components/chat/phone-chat-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/phone-chat-app.tsx)|425|啟動、切換、已讀、分享與房間掛載|
|[lib/chat-share.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-share.ts)|38|分享型別與事件|
|[lib/chat-notification-events.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-notification-events.ts)|36|通知事件|
|[lib/chat-session-merge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-session-merge.ts)|158|重複判定、來源移交、移除與置頂|
|[lib/chat-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts)|2916|訊息與會話全檔，含匯入、刪除、重試、頭像、預覽及狀態排序|
|[lib/chat-db.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-db.ts)|260|三表遷移、讀取重試與分塊寫入|
|[lib/chat-avatar-intent.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts)|145|意圖、圖文配對、時間窗與接受拒絕|
|[lib/chat-line-notes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-line-notes.ts)|78|角色、截斷、送達及引用標註|
|[lib/chat-search-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-search-text.ts)|15|搜尋匹配、顯示及收回處理|
|[lib/letter-notices.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/letter-notices.ts)|117|私聊信件通知與回應條件（交叉依賴）|
|[lib/retracted-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/retracted-messages.ts)|43|收回當時是否已讀與提示詞|
|[lib/chat-record-transfer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-record-transfer.ts)|195|記錄 JSON、媒體與 ID 取代、匯入重試|
|[lib/chat-text-import.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts)|128|文字前綴、時間、說話者、匯入|
|[components/chat/chat-text-import-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-text-import-dialog.tsx)|163|角色預設、預覽與成功清空|
|[lib/durable-table.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/durable-table.ts)|614|待寫、超時、補寫、重開救援與分頁共用|
|[lib/storage-health.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/storage-health.ts)|97|寫入錯誤分類、提示及恢復條件|
|[lib/chat-session-remove.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-session-remove.ts)|41|刪除會話的附屬設定清理|
|[lib/chat-asset-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-asset-storage.ts)|24|聊天圖片及提示音的資產讀寫|
|[lib/chat-delete-confirm.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-delete-confirm.ts)|61|刪除筆數、重試說明與確認條件|
|[lib/chat-draft-keeper.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-draft-keeper.ts)|74|#405 草稿期效、恢復與放棄|
|[lib/keyboard-auto-send-config.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/keyboard-auto-send-config.ts)|92|會話級觸發及毫秒數夾值|
|[lib/timed-wake-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/timed-wake-storage.ts)|73|排程依會話取代和刪除|
|[lib/chat-status-region.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-status-region.ts)|224|狀態列契約、私聊繼承與宏|
|[lib/chat-offline-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-offline-storage.ts)|286|線下輪次排序、解析、投影、摘要|
|[lib/chat-offline-bridge.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-offline-bridge.ts)|605|線下轉線上、寫作格式、場景時間窗及文字上限|
|[lib/user-pronouns.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/user-pronouns.ts)|7|性別與代稱|
|[components/chat/keyboard-auto-send-debounce-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/keyboard-auto-send-debounce-item.tsx)|78|等待秒數輸入、儲存與顯示|
|[components/chat/use-keyboard-dismiss-auto-send.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/use-keyboard-dismiss-auto-send.ts)|282|失焦與視口事件、自動觸發前條件|
|[lib/character-chat-cleanup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/character-chat-cleanup.ts)|70|刪除角色時保留與清理範圍|
|[lib/chat-day-stamps.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-day-stamps.ts)|15|日期膠囊跨日及倒序|
|[lib/chat-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-time.ts)|72|#405 無年份日期、星期、昨天與氣泡時刻|
|[lib/chat-input-keyboard.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-input-keyboard.ts)|19|輸入法組字與送出快捷鍵|
|[lib/chat-info-return.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-info-return.ts)|40|回到設定頁及捲動位置|
|[lib/chat-memory-settle.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-memory-settle.ts)|26|已存回覆與記憶整理計次|
|[lib/changed-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/changed-messages.ts)|91|改回原文、收回、重試和上限|
|[lib/late-messages.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/late-messages.ts)|61|補入較早訊息、整理中與已結算|
|[components/chat/chat-day.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-day.tsx)|76|過午夜刷新及浮動日期|

## 部分讀取，尚未完成

僅列可逐段核對的範圍，其他區段仍待讀。

- [components/chat/chat-room.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-room.tsx)　369–385、1394–1412、5028–5048、5460–5570（全檔 7650 行）
- [components/chat/chat-settings-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-settings-panel.tsx)　230–291、390–431、504–590、955–1007、1264–1336、1980–2038（全檔 2342 行）
- [components/chat/message-bubble.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/message-bubble.tsx)　1778–1806（全檔 2584 行）
- [lib/chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-engine.ts)　2358–2394（全檔 4012 行）
- [lib/character-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/character-storage.ts)　28–63（全檔 509 行）

## 仍待逐檔通讀（含共用與同目錄子頁），161 檔

- `components/chat-plugin-bootstrap.tsx`（38 行）
- `components/chat-reasoning-visibility-controller.tsx`（213 行）
- `components/chat/add-friend-candidates.tsx`（62 行）
- `components/chat/auto-schedule-section.tsx`（95 行）
- `components/chat/call-sky.tsx`（69 行）
- `components/chat/call-stt-warning-dialog.tsx`（58 行）
- `components/chat/call-volume-control.tsx`（83 行）
- `components/chat/char-goals-section.tsx`（152 行）
- `components/chat/char-routine-section.tsx`（134 行）
- `components/chat/char-wallet-section.tsx`（94 行）
- `components/chat/character-computer-page.tsx`（225 行）
- `components/chat/chat-art-icons.tsx`（63 行）
- `components/chat/chat-contacts-list.tsx`（614 行）
- `components/chat/chat-fallback-avatar.tsx`（14 行）
- `components/chat/chat-history-room.tsx`（46 行）
- `components/chat/chat-info-sky.tsx`（50 行）
- `components/chat/chat-message-list.tsx`（763 行）
- `components/chat/chat-page-header.tsx`（25 行）
- `components/chat/chat-plugin-manager.tsx`（449 行）
- `components/chat/chat-plugin-page-boundary.tsx`（97 行）
- `components/chat/chat-plugin-slot.tsx`（71 行）
- `components/chat/chat-rules-update-item.tsx`（64 行）
- `components/chat/chat-screen-effect.tsx`（223 行）
- `components/chat/chat-screen-fireworks.tsx`（303 行）
- `components/chat/chat-sound-editor.tsx`（97 行）
- `components/chat/chat-viewport-build-label.tsx`（83 行）
- `components/chat/chat-viewport-diagnostics.ts`（176 行）
- `components/chat/contact-card-generate-flow.tsx`（151 行）
- `components/chat/custom-status-frame.tsx`（98 行）
- `components/chat/emoji-panel.tsx`（217 行）
- `components/chat/float-invite-card.tsx`（43 行）
- `components/chat/float-invite-section.tsx`（111 行）
- `components/chat/forget-memories-option.tsx`（32 行）
- `components/chat/generated-image-error-dialog.tsx`（59 行）
- `components/chat/gift-picker-modal.tsx`（191 行）
- `components/chat/global-chat-info-settings.tsx`（421 行）
- `components/chat/listen-together-chip.tsx`（81 行）
- `components/chat/mascot-chat-room.tsx`（1358 行）
- `components/chat/media-preview-motion.ts`（34 行）
- `components/chat/media-preview-overlay.tsx`（111 行）
- `components/chat/message-menu.tsx`（113 行）
- `components/chat/moment-post-card.tsx`（890 行）
- `components/chat/moments-compose.tsx`（413 行）
- `components/chat/moments-feed.tsx`（710 行）
- `components/chat/mood-track-item.tsx`（36 行）
- `components/chat/name-initial.tsx`（4 行）
- `components/chat/now-moment-chip.tsx`（199 行）
- `components/chat/offline-rules-update-item.tsx`（67 行）
- `components/chat/onboarding-checklist.tsx`（98 行）
- `components/chat/peek-phone-section.tsx`（256 行）
- `components/chat/reply-hold-banner.tsx`（87 行）
- `components/chat/rich-input-modals.tsx`（567 行）
- `components/chat/room-own-css.tsx`（99 行）
- `components/chat/room-sheet.tsx`（17 行）
- `components/chat/scan-pay-card.tsx`（54 行）
- `components/chat/screen-effect-settings-modal.tsx`（158 行）
- `components/chat/scroll-hold.ts`（75 行）
- `components/chat/session-chat-sounds.tsx`（200 行）
- `components/chat/state-values-panel.tsx`（73 行）
- `components/chat/sticker-image.tsx`（66 行）
- `components/chat/sticker-manager.tsx`（1035 行）
- `components/chat/sticker-search-suggest.tsx`（155 行）
- `components/chat/transfer-target-modal.tsx`（52 行）
- `components/chat/use-call-keyboard-offset.ts`（140 行）
- `components/chat/use-chat-bottom-reserve.ts`（88 行）
- `components/chat/use-chat-entrance.ts`（19 行）
- `components/chat/use-chat-sky.ts`（86 行）
- `components/chat/use-chat-viewport.ts`（394 行）
- `components/chat/use-cover-tone.ts`（55 行）
- `components/chat/use-discard-guard.tsx`（23 行）
- `components/chat/use-hold-to-talk.ts`（141 行）
- `components/chat/use-ios-keyboard-dock.ts`（4 行）
- `components/chat/use-ios-visual-viewport-track.ts`（4 行）
- `components/chat/use-photo-tone.ts`（95 行）
- `components/chat/user-profile-panel.tsx`（1687 行）
- `components/chat/video-call-screen.tsx`（1125 行）
- `components/chat/voice-call-screen.tsx`（1096 行）
- `components/chat/voice-input-platform.ts`（13 行）
- `components/chat/wallet-panel.tsx`（589 行）
- `components/chat/watch-together-view.tsx`（412 行）
- `components/offline-push-revamp-announcement.tsx`（65 行）
- `lib/action-parser.ts`（517 行）
- `lib/add-friend.ts`（28 行）
- `lib/app-character-context.ts`（121 行）
- `lib/bilingual-prompt-defaults.ts`（135 行）
- `lib/bilingual-text.ts`（108 行）
- `lib/bubble-fit.ts`（144 行）
- `lib/call-notice.ts`（26 行）
- `lib/call-vibration.ts`（33 行）
- `lib/char-goals.ts`（171 行）
- `lib/char-presence.ts`（102 行）
- `lib/char-routine.ts`（562 行）
- `lib/character-types.ts`（38 行）
- `lib/character-worldbook-transfer.ts`（204 行）
- `lib/chat-alive.ts`（486 行）
- `lib/chat-bubble-split.ts`（81 行）
- `lib/chat-money.ts`（111 行）
- `lib/chat-plugin-docs.ts`（171 行）
- `lib/chat-plugin-hooks.ts`（223 行）
- `lib/chat-plugin-loader.ts`（66 行）
- `lib/chat-plugin-runtime.ts`（628 行）
- `lib/chat-plugin-storage.ts`（250 行）
- `lib/chat-plugin-types.ts`（359 行）
- `lib/chat-rhythm.ts`（123 行）
- `lib/chat-room-art.ts`（39 行）
- `lib/chat-room-motion.ts`（66 行）
- `lib/chat-row-deps.ts`（11 行）
- `lib/chat-screen-effects.ts`（205 行）
- `lib/chat-sound.ts`（236 行）
- `lib/chat-tag-display.ts`（16 行）
- `lib/companion-context.ts`（30 行）
- `lib/companion-line.ts`（60 行）
- `lib/contact-card.ts`（70 行）
- `lib/custom-sticker-storage.ts`（372 行）
- `lib/example-dialogue.ts`（24 行）
- `lib/float-invites-scheduler.tsx`（16 行）
- `lib/float-invites.ts`（397 行）
- `lib/follow-up-service.ts`（1317 行）
- `lib/friend-request-engine.ts`（201 行）
- `lib/friend-request-storage.ts`（103 行）
- `lib/friend-search.ts`（18 行）
- `lib/generation-journal.ts`（184 行）
- `lib/generation-parameters.ts`（47 行）
- `lib/generation-recovery.ts`（163 行）
- `lib/generation-runs.ts`（176 行）
- `lib/hidden-blocks.ts`（247 行）
- `lib/idle-reconnect-storage.ts`（101 行）
- `lib/llm-activity.ts`（10 行）
- `lib/llm-cut.ts`（71 行）
- `lib/llm-http.ts`（51 行）
- `lib/llm-json.ts`（41 行）
- `lib/llm-prompt-assembler.ts`（2717 行）
- `lib/llm-provider-adapter.ts`（1024 行）
- `lib/llm-stream-collect.ts`（202 行）
- `lib/now-moment.ts`（318 行）
- `lib/npc-generator.ts`（329 行）
- `lib/offline-prompt-builder.ts`（73 行）
- `lib/offline-shortcut-capability.ts`（210 行）
- `lib/persona-anchor.ts`（123 行）
- `lib/plain-bubble-text.ts`（12 行）
- `lib/plain-talk.ts`（34 行）
- `lib/proactive-timing.ts`（106 行）
- `lib/reasoning-translate.ts`（77 行）
- `lib/reply-hold.ts`（199 行）
- `lib/rested-topics.ts`（180 行）
- `lib/rich-message-parser.ts`（770 行）
- `lib/settings-storage.ts`（1386 行）
- `lib/settings-types.ts`（499 行）
- `lib/short-term-assembler.ts`（1990 行）
- `lib/sillytavern-worldbook.ts`（213 行）
- `lib/state-value-parser.ts`（67 行）
- `lib/sticker-data.ts`（119 行）
- `lib/stream-preview.ts`（79 行）
- `lib/tone-rule-text.ts`（2 行）
- `lib/tone-rule.ts`（14 行）
- `lib/user-now-text.ts`（20 行）
- `lib/voice-emotion.ts`（81 行）
- `lib/voice-models.ts`（49 行）
- `lib/watch-captions.ts`（235 行）
- `lib/watch-together.ts`（199 行）
- `lib/who-does-what.ts`（5 行）

## 群聊專屬，排在私聊之後，15 檔

- `components/chat/group-call-screen.tsx`（870 行）
- `components/chat/group-create-modal.tsx`（162 行）
- `components/chat/group-extras-section.tsx`（129 行）
- `components/chat/group-topic-item.tsx`（120 行）
- `lib/group-action-target.ts`（31 行）
- `lib/group-admin.ts`（358 行）
- `lib/group-chat-engine.ts`（1609 行）
- `lib/group-continue.ts`（52 行）
- `lib/group-extras.ts`（118 行）
- `lib/group-membership.ts`（47 行）
- `lib/group-now.ts`（142 行）
- `lib/group-private-gap.ts`（63 行）
- `lib/group-topic-boxes.ts`（350 行）
- `lib/group-topic-share-runner.ts`（65 行）
- `lib/group-topic-share.ts`（123 行）
