# 01　聊天（私聊、群聊）｜小邏輯檢查

基準為 [main · 87ee127e](https://github.com/kess-float-phone/momo.float.phone2/tree/87ee127ec87335b0fc0df05f1b47517c3eef3102)。**6 項有失敗斷言，0 項懷疑。** 本檔另有 2 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/01-chat.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24.22.3 和 tsx 4.23.16 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-chat.test.ts
```

本輪指向 #404 的 main。QA 分支沿用初次檢查的提交歷史。請在上方指定版本使用測試檔，避免直接在較舊的分支原始碼上比對。

同步複測 #404 新增的收回搜尋處理，正文與標籤均隱藏。另檢查一起加入的語音模型選單，C06 影響設定頁。

## 可重現

<a id="case-C06"></a>

### C06　語音清單把語音轉文字模型也列為可朗讀（低）

[lib/voice-models.ts:19-25](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/voice-models.ts#L19-L25)

- **重現**　服務商清單含 tts-1、speech-to-text 與 speech_to_text。
- **目前**　移除連字號版本，底線版本卻仍在清單。
- **預期**　同類型名稱應排除，不要把辨識模型當成朗讀選項。
- **失敗測試**　[C06 · 第 77 行](../../../tests/logic-1228/01-chat.test.ts#L77)

<a id="case-C01"></a>

### C01　群聊中途離群仍被判定看過整段話題（高）

[lib/group-membership.ts:30-32](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/group-membership.ts#L30-L32)、[lib/group-topic-share-runner.ts:44](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/group-topic-share-runner.ts#L44)、[lib/chat-engine.ts:2062](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-engine.ts#L2062)

- **重現**　讓話題涵蓋 00:01 到 00:05，甲在 00:02 離群、00:04 回群。核對 00:03 的在場狀態和整盒可見性。
- **目前**　中途在場為 false，整盒判斷卻為 true。這會放行不連續在場的話題。未測到模型真的說出內容。
- **預期**　若區間內曾缺席，排除整盒或僅提供在場片段。
- **失敗測試**　[C01 · 第 15 行](../../../tests/logic-1228/01-chat.test.ts#L15)

<a id="case-C02"></a>

### C02　群名撞名時發送目標隨清單順序改變（高）

[lib/group-action-target.ts:21-25](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/group-action-target.ts#L21-L25)、[lib/action-parser.ts:462-470](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/action-parser.ts#L462-L470)、[lib/chat-storage.ts:1512-1526](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-storage.ts#L1512-L1526)

- **重現**　同一角色加入「小組１」及「小組1」兩個不同編號的群。用群名「小組1」解析收件群，再反轉清單。
- **目前**　第一次決定送往 a，反轉後為 b。測至收件目標決策，沒有實際外送。
- **預期**　先以唯一群編號識別。只有群名且正規化後不唯一時不要自動挑第一個，需消除歧義。
- **失敗測試**　[C02 · 第 20 行](../../../tests/logic-1228/01-chat.test.ts#L20)

<a id="case-C03"></a>

### C03　主動清空的草稿在 200 毫秒後再度出現（中）

[lib/chat-draft-keeper.ts:39-48](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-draft-keeper.ts#L39-L48)、[components/chat/chat-room.tsx:1401-1405](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/chat/chat-room.tsx#L1401-L1405)

- **重現**　暫存「試寫」後重進聊天室。在同一個輸入框恢復內容後立刻清空，等 260 毫秒。
- **目前**　輸入框又出現「試寫」。測試用同一輸入物件及真實計時器。
- **預期**　只在輸入元件重新掛載且使用者未編輯時重試恢復。主動清空要保留。
- **失敗測試**　[C03 · 第 28 行](../../../tests/logic-1228/01-chat.test.ts#L28)

<a id="case-C04"></a>

### C04　紐約夏令時間結束後昨天凌晨顯示星期日（低）

[lib/chat-time.ts:23-35](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-time.ts#L23-L35)、[components/chat/chat-message-list.tsx:89](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/components/chat/chat-message-list.tsx#L89)

- **重現**　切到紐約，現在為 2026/11/02 中午，讀前一日 00:30 的訊息。
- **目前**　日期膠囊是「昨天」，時間函式為「星期日 00:30」。前一天有 25 小時。
- **預期**　兩者依當地日曆日一致辨識為昨天。
- **失敗測試**　[C04 · 第 40 行](../../../tests/logic-1228/01-chat.test.ts#L40)

<a id="case-C05"></a>

### C05　無年份的閏日被改成 3 月 1 日（低）

[lib/chat-time.ts:8-13](https://github.com/kess-float-phone/momo.float.phone2/blob/87ee127ec87335b0fc0df05f1b47517c3eef3102/lib/chat-time.ts#L8-L13)

- **重現**　固定現在為 2025/03/02，交給短日期解析器「2/29 18:00」。
- **目前**　得到 2025/03/01 18:00，月份和日都變了。
- **預期**　保留閏日並用有效年份，或回報日期無效。
- **失敗測試**　[C05 · 第 49 行](../../../tests/logic-1228/01-chat.test.ts#L49)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、數字 0、負數、小數、千分位、全形、三萬字、表情、首尾空白及換行測草稿。 |
| 日期與時區 | 跨年午夜通過，紐約換日及 2/29 見 C04、C05。未逐區驗週首。 |
| 清單 | 成員進出紀錄測 0、1、199、200、201 筆。重名見 C02。 |
| 時機與競態 | 重開後清空見 C03。未以兩個實體分頁重現斷線競態。 |
| 條件 | 工具回傳不當續聊。重名和只看首尾見 C01、C02。 |
| 金額與次數 | 成員進出上限 200。扣款與退款另查錢包。 |
| 一致性 | 列表與日期膠囊不一致見 C04。不同聊天室及線上、線下草稿未串用。 |
| 可見範圍 | 離群的區間缺口見 C01，未證實實際模型洩漏私聊。 |
| 失敗處理 | 主動清掉的字會被重新填入。未測真機背景回收和網路故障。 |

## 本次測試紀錄

逐一列出實際執行的斷言組。✔ 通過，✖ 未通過。包含引用的原有測試。

~~~text
✖ C01 離群期間有缺口，不能取得整個話題
✖ C02 兩個群名正規化後相同，不能任取第一個當收件人
✖ C03 同一輸入框主動清空後，舊草稿不能再填回來
✖ C04 跨夏令時間，列表和日期膠囊對昨天的判定應一致
✖ C05 沒有年份的 2 月 29 日不能默默改成 3 月 1 日
✔ control 草稿、換行、群聊上限、工具訊息、跨年
✔ control 搜尋隱藏收回訊息的正文與標籤
✖ C06 語音模型清單不可把底線拼寫的語音轉文字模型當合成模型
~~~

## 讀檔紀錄

本組 197 個檔案、59,836 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

另外追讀的相關實作包含 `lib/group-membership.ts`、`lib/action-parser.ts`、`lib/group-action-target.ts`、`lib/chat-draft-keeper.ts`、`components/chat/chat-room.tsx`、`components/chat/chat-message-list.tsx`、`lib/chat-time.ts`、`lib/chat-storage.ts`、`lib/group-continue.ts`、`lib/chat-day-stamps.ts`、`lib/chat-bubble-split.ts`、`lib/chat-search-text.ts`、`lib/voice-models.ts`、`lib/group-admin.ts`。其他檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內未讀檔案為 0。

九類靜態檢索分別命中的程式行數（同一行可同時命中多類）為 輸入 1430、日期與時區 375、清單 1611、時機與競態 1481、條件 9133、金額與次數 848、一致性 3085、可見範圍 2082、失敗處理 1561。不代表測例數或覆蓋率。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/chat-plugin-bootstrap.tsx` | 38 | 2 | 2 | 0 |
| `components/chat-reasoning-visibility-controller.tsx` | 213 | 19 | 0 | 0 |
| `components/chat/add-friend-candidates.tsx` | 62 | 12 | 0 | 0 |
| `components/chat/call-sky.tsx` | 69 | 9 | 0 | 0 |
| `components/chat/call-stt-warning-dialog.tsx` | 58 | 2 | 0 | 2 |
| `components/chat/call-volume-control.tsx` | 83 | 8 | 0 | 0 |
| `components/chat/char-goals-section.tsx` | 152 | 18 | 1 | 0 |
| `components/chat/char-routine-section.tsx` | 134 | 23 | 1 | 1 |
| `components/chat/character-computer-page.tsx` | 225 | 41 | 6 | 4 |
| `components/chat/chat-art-icons.tsx` | 63 | 1 | 0 | 0 |
| `components/chat/chat-contacts-list.tsx` | 614 | 66 | 1 | 1 |
| `components/chat/chat-day.tsx` | 76 | 12 | 0 | 0 |
| `components/chat/chat-fallback-avatar.tsx` | 14 | 0 | 0 | 0 |
| `components/chat/chat-history-room.tsx` | 46 | 8 | 0 | 0 |
| `components/chat/chat-info-sky.tsx` | 50 | 1 | 0 | 0 |
| `components/chat/chat-message-list.tsx` | 763 | 127 | 0 | 1 |
| `components/chat/chat-page-header.tsx` | 25 | 3 | 0 | 0 |
| `components/chat/chat-plugin-manager.tsx` | 449 | 79 | 6 | 1 |
| `components/chat/chat-plugin-page-boundary.tsx` | 97 | 9 | 0 | 1 |
| `components/chat/chat-plugin-slot.tsx` | 71 | 7 | 0 | 0 |
| `components/chat/chat-room.tsx` | 7650 | 1808 | 54 | 14 |
| `components/chat/chat-rules-update-item.tsx` | 64 | 17 | 0 | 2 |
| `components/chat/chat-screen-effect.tsx` | 223 | 14 | 0 | 0 |
| `components/chat/chat-screen-fireworks.tsx` | 303 | 43 | 0 | 0 |
| `components/chat/chat-settings-panel.tsx` | 2342 | 363 | 12 | 9 |
| `components/chat/chat-sound-editor.tsx` | 97 | 12 | 1 | 1 |
| `components/chat/chat-text-import-dialog.tsx` | 163 | 24 | 3 | 1 |
| `components/chat/chat-viewport-build-label.tsx` | 83 | 6 | 1 | 2 |
| `components/chat/chat-viewport-diagnostics.ts` | 176 | 32 | 0 | 0 |
| `components/chat/contact-card-generate-flow.tsx` | 151 | 12 | 1 | 1 |
| `components/chat/custom-status-frame.tsx` | 98 | 20 | 0 | 0 |
| `components/chat/emoji-panel.tsx` | 217 | 20 | 1 | 0 |
| `components/chat/float-invite-card.tsx` | 43 | 5 | 0 | 0 |
| `components/chat/float-invite-section.tsx` | 111 | 10 | 0 | 0 |
| `components/chat/forget-memories-option.tsx` | 32 | 4 | 0 | 0 |
| `components/chat/generated-image-error-dialog.tsx` | 59 | 4 | 0 | 0 |
| `components/chat/gift-picker-modal.tsx` | 191 | 21 | 0 | 0 |
| `components/chat/global-chat-info-settings.tsx` | 421 | 50 | 2 | 4 |
| `components/chat/group-call-screen.tsx` | 870 | 208 | 6 | 2 |
| `components/chat/group-create-modal.tsx` | 162 | 17 | 0 | 0 |
| `components/chat/group-extras-section.tsx` | 129 | 21 | 2 | 1 |
| `components/chat/group-topic-item.tsx` | 120 | 14 | 2 | 0 |
| `components/chat/keyboard-auto-send-debounce-item.tsx` | 78 | 2 | 0 | 0 |
| `components/chat/listen-together-chip.tsx` | 81 | 13 | 0 | 0 |
| `components/chat/media-preview-motion.ts` | 34 | 11 | 0 | 0 |
| `components/chat/media-preview-overlay.tsx` | 111 | 14 | 2 | 0 |
| `components/chat/message-bubble.tsx` | 2584 | 536 | 13 | 6 |
| `components/chat/message-menu.tsx` | 113 | 18 | 0 | 0 |
| `components/chat/mood-track-item.tsx` | 36 | 4 | 0 | 0 |
| `components/chat/name-initial.tsx` | 4 | 1 | 0 | 0 |
| `components/chat/now-moment-chip.tsx` | 199 | 47 | 1 | 0 |
| `components/chat/offline-rules-update-item.tsx` | 67 | 15 | 0 | 2 |
| `components/chat/onboarding-checklist.tsx` | 98 | 19 | 0 | 0 |
| `components/chat/peek-phone-section.tsx` | 256 | 56 | 1 | 0 |
| `components/chat/phone-chat-app.tsx` | 425 | 66 | 0 | 0 |
| `components/chat/reply-hold-banner.tsx` | 87 | 13 | 0 | 0 |
| `components/chat/rich-input-modals.tsx` | 567 | 65 | 2 | 1 |
| `components/chat/room-own-css.tsx` | 99 | 11 | 0 | 0 |
| `components/chat/room-sheet.tsx` | 17 | 2 | 0 | 0 |
| `components/chat/screen-effect-settings-modal.tsx` | 158 | 13 | 0 | 0 |
| `components/chat/scroll-hold.ts` | 75 | 13 | 0 | 0 |
| `components/chat/session-chat-sounds.tsx` | 200 | 25 | 0 | 0 |
| `components/chat/state-values-panel.tsx` | 73 | 4 | 0 | 0 |
| `components/chat/sticker-image.tsx` | 66 | 11 | 0 | 1 |
| `components/chat/sticker-manager.tsx` | 1035 | 109 | 5 | 3 |
| `components/chat/sticker-search-suggest.tsx` | 155 | 14 | 1 | 0 |
| `components/chat/transfer-target-modal.tsx` | 52 | 1 | 0 | 0 |
| `components/chat/use-call-keyboard-offset.ts` | 140 | 23 | 0 | 0 |
| `components/chat/use-chat-bottom-reserve.ts` | 88 | 16 | 0 | 0 |
| `components/chat/use-chat-entrance.ts` | 19 | 3 | 0 | 0 |
| `components/chat/use-chat-sky.ts` | 86 | 24 | 0 | 0 |
| `components/chat/use-chat-viewport.ts` | 394 | 52 | 0 | 2 |
| `components/chat/use-cover-tone.ts` | 55 | 14 | 0 | 0 |
| `components/chat/use-discard-guard.tsx` | 23 | 2 | 0 | 0 |
| `components/chat/use-hold-to-talk.ts` | 141 | 13 | 3 | 3 |
| `components/chat/use-ios-keyboard-dock.ts` | 4 | 0 | 0 | 0 |
| `components/chat/use-ios-visual-viewport-track.ts` | 4 | 0 | 0 | 0 |
| `components/chat/use-keyboard-dismiss-auto-send.ts` | 282 | 58 | 0 | 0 |
| `components/chat/use-photo-tone.ts` | 95 | 25 | 0 | 0 |
| `components/chat/user-profile-panel.tsx` | 1687 | 142 | 7 | 3 |
| `components/chat/video-call-screen.tsx` | 1125 | 256 | 8 | 5 |
| `components/chat/voice-call-screen.tsx` | 1096 | 189 | 3 | 3 |
| `components/chat/voice-input-platform.ts` | 13 | 5 | 0 | 0 |
| `components/chat/watch-together-view.tsx` | 412 | 86 | 3 | 2 |
| `components/offline-push-revamp-announcement.tsx` | 65 | 4 | 0 | 0 |
| `lib/action-parser.ts` | 517 | 54 | 7 | 1 |
| `lib/add-friend.ts` | 28 | 5 | 0 | 0 |
| `lib/bilingual-prompt-defaults.ts` | 135 | 6 | 0 | 0 |
| `lib/bilingual-text.ts` | 108 | 36 | 0 | 0 |
| `lib/bubble-fit.ts` | 144 | 36 | 0 | 0 |
| `lib/call-notice.ts` | 26 | 9 | 0 | 0 |
| `lib/call-vibration.ts` | 33 | 3 | 0 | 3 |
| `lib/char-goals.ts` | 171 | 41 | 1 | 2 |
| `lib/char-presence.ts` | 102 | 37 | 0 | 1 |
| `lib/char-routine.ts` | 562 | 199 | 1 | 7 |
| `lib/character-chat-cleanup.ts` | 70 | 15 | 1 | 0 |
| `lib/chat-alive.ts` | 486 | 164 | 0 | 2 |
| `lib/chat-asset-storage.ts` | 24 | 0 | 0 | 0 |
| `lib/chat-avatar-intent.ts` | 145 | 41 | 0 | 0 |
| `lib/chat-bubble-split.ts` | 81 | 22 | 0 | 0 |
| `lib/chat-day-stamps.ts` | 15 | 1 | 0 | 0 |
| `lib/chat-db.ts` | 260 | 16 | 14 | 6 |
| `lib/chat-delete-confirm.ts` | 61 | 6 | 0 | 0 |
| `lib/chat-draft-keeper.ts` | 62 | 18 | 0 | 3 |
| `lib/chat-engine.ts` | 4012 | 849 | 92 | 43 |
| `lib/chat-info-return.ts` | 40 | 6 | 0 | 5 |
| `lib/chat-input-keyboard.ts` | 19 | 6 | 0 | 0 |
| `lib/chat-line-notes.ts` | 78 | 31 | 0 | 0 |
| `lib/chat-memory-settle.ts` | 26 | 4 | 0 | 0 |
| `lib/chat-notification-events.ts` | 36 | 5 | 0 | 0 |
| `lib/chat-offline-bridge.ts` | 605 | 127 | 0 | 5 |
| `lib/chat-offline-storage.ts` | 286 | 56 | 0 | 2 |
| `lib/chat-plugin-docs.ts` | 171 | 0 | 0 | 0 |
| `lib/chat-plugin-hooks.ts` | 223 | 28 | 1 | 3 |
| `lib/chat-plugin-loader.ts` | 66 | 12 | 2 | 1 |
| `lib/chat-plugin-runtime.ts` | 628 | 91 | 17 | 17 |
| `lib/chat-plugin-storage.ts` | 250 | 51 | 0 | 2 |
| `lib/chat-plugin-types.ts` | 359 | 0 | 0 | 0 |
| `lib/chat-record-transfer.ts` | 195 | 47 | 8 | 2 |
| `lib/chat-rhythm.ts` | 123 | 40 | 0 | 0 |
| `lib/chat-room-art.ts` | 39 | 8 | 0 | 0 |
| `lib/chat-room-motion.ts` | 66 | 16 | 0 | 0 |
| `lib/chat-row-deps.ts` | 11 | 2 | 0 | 0 |
| `lib/chat-screen-effects.ts` | 205 | 28 | 0 | 3 |
| `lib/chat-search-text.ts` | 15 | 4 | 0 | 0 |
| `lib/chat-session-merge.ts` | 158 | 25 | 0 | 1 |
| `lib/chat-session-remove.ts` | 41 | 0 | 0 | 0 |
| `lib/chat-share.ts` | 38 | 3 | 0 | 0 |
| `lib/chat-sound.ts` | 236 | 50 | 3 | 0 |
| `lib/chat-status-region.ts` | 224 | 32 | 0 | 1 |
| `lib/chat-storage.ts` | 2916 | 673 | 3 | 6 |
| `lib/chat-tag-display.ts` | 16 | 7 | 0 | 0 |
| `lib/chat-text-import.ts` | 128 | 18 | 3 | 0 |
| `lib/chat-time.ts` | 66 | 19 | 0 | 0 |
| `lib/companion-context.ts` | 30 | 5 | 0 | 1 |
| `lib/companion-line.ts` | 58 | 13 | 1 | 1 |
| `lib/contact-card.ts` | 70 | 16 | 0 | 0 |
| `lib/custom-sticker-storage.ts` | 372 | 46 | 10 | 4 |
| `lib/float-invites-scheduler.tsx` | 16 | 0 | 0 | 0 |
| `lib/float-invites.ts` | 395 | 108 | 4 | 7 |
| `lib/follow-up-service.ts` | 1317 | 249 | 18 | 7 |
| `lib/friend-request-engine.ts` | 201 | 21 | 3 | 1 |
| `lib/friend-request-storage.ts` | 103 | 11 | 0 | 1 |
| `lib/friend-search.ts` | 18 | 2 | 0 | 0 |
| `lib/generation-journal.ts` | 184 | 33 | 1 | 3 |
| `lib/generation-parameters.ts` | 47 | 11 | 0 | 0 |
| `lib/generation-recovery.ts` | 163 | 43 | 5 | 2 |
| `lib/generation-runs.ts` | 176 | 22 | 6 | 2 |
| `lib/group-action-target.ts` | 30 | 7 | 0 | 0 |
| `lib/group-admin.ts` | 358 | 96 | 0 | 0 |
| `lib/group-chat-engine.ts` | 1609 | 318 | 32 | 12 |
| `lib/group-continue.ts` | 52 | 16 | 0 | 0 |
| `lib/group-extras.ts` | 118 | 40 | 1 | 0 |
| `lib/group-membership.ts` | 45 | 18 | 0 | 0 |
| `lib/group-now.ts` | 142 | 36 | 0 | 4 |
| `lib/group-private-gap.ts` | 63 | 12 | 0 | 0 |
| `lib/group-topic-boxes.ts` | 350 | 74 | 1 | 2 |
| `lib/group-topic-share-runner.ts` | 65 | 18 | 3 | 1 |
| `lib/group-topic-share.ts` | 123 | 28 | 0 | 0 |
| `lib/hidden-blocks.ts` | 247 | 80 | 0 | 0 |
| `lib/idle-reconnect-storage.ts` | 101 | 19 | 0 | 1 |
| `lib/keyboard-auto-send-config.ts` | 92 | 13 | 0 | 2 |
| `lib/late-messages.ts` | 61 | 14 | 0 | 1 |
| `lib/llm-activity.ts` | 10 | 1 | 0 | 0 |
| `lib/llm-cut.ts` | 71 | 21 | 0 | 1 |
| `lib/llm-http.ts` | 51 | 2 | 0 | 0 |
| `lib/llm-json.ts` | 41 | 10 | 0 | 2 |
| `lib/llm-prompt-assembler.ts` | 2722 | 737 | 0 | 7 |
| `lib/llm-provider-adapter.ts` | 1024 | 295 | 0 | 0 |
| `lib/llm-stream-collect.ts` | 202 | 67 | 3 | 2 |
| `lib/now-moment.ts` | 318 | 106 | 2 | 7 |
| `lib/npc-generator.ts` | 329 | 60 | 3 | 2 |
| `lib/offline-prompt-builder.ts` | 73 | 12 | 0 | 0 |
| `lib/offline-shortcut-capability.ts` | 210 | 33 | 0 | 1 |
| `lib/persona-anchor.ts` | 106 | 36 | 0 | 1 |
| `lib/plain-bubble-text.ts` | 12 | 3 | 0 | 0 |
| `lib/plain-talk.ts` | 34 | 0 | 0 | 0 |
| `lib/proactive-timing.ts` | 106 | 16 | 0 | 3 |
| `lib/reasoning-translate.ts` | 77 | 17 | 1 | 1 |
| `lib/reply-hold.ts` | 199 | 82 | 0 | 4 |
| `lib/rested-topics.ts` | 180 | 73 | 0 | 2 |
| `lib/retracted-messages.ts` | 43 | 10 | 0 | 0 |
| `lib/rich-message-parser.ts` | 770 | 75 | 0 | 0 |
| `lib/short-term-assembler.ts` | 1990 | 546 | 0 | 0 |
| `lib/state-value-parser.ts` | 67 | 7 | 0 | 0 |
| `lib/sticker-data.ts` | 119 | 7 | 0 | 0 |
| `lib/stream-preview.ts` | 79 | 6 | 0 | 0 |
| `lib/timed-wake-storage.ts` | 73 | 13 | 0 | 1 |
| `lib/tone-rule-text.ts` | 2 | 0 | 0 | 0 |
| `lib/tone-rule.ts` | 14 | 2 | 0 | 0 |
| `lib/user-now-text.ts` | 20 | 7 | 0 | 0 |
| `lib/user-pronouns.ts` | 7 | 5 | 0 | 0 |
| `lib/voice-emotion.ts` | 81 | 0 | 0 | 0 |
| `lib/voice-models.ts` | 49 | 13 | 3 | 1 |
| `lib/watch-captions.ts` | 235 | 55 | 13 | 8 |
| `lib/watch-together.ts` | 199 | 52 | 0 | 3 |
| `lib/who-does-what.ts` | 5 | 0 | 0 | 0 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（194 個，另按所屬組別查核）</summary>

- `components/app-market/custom-app-failure.tsx`
- `components/app-market/custom-app-runner.tsx`
- `components/chat/auto-schedule-section.tsx`
- `components/chat/mascot-chat-room.tsx`
- `components/chat/moments-feed.tsx`
- `components/chat/scan-pay-card.tsx`
- `components/chat/wallet-panel.tsx`
- `components/crash-boundary.tsx`
- `components/letters/his-letters-toggle.tsx`
- `components/letters/letter-envelope.tsx`
- `components/memory/memory-usage-sheet.tsx`
- `components/settings/day-range.tsx`
- `components/settings/user-identity.tsx`
- `components/ui/after-paint.tsx`
- `components/ui/art-backdrop.tsx`
- `components/ui/css-scheme-picker.tsx`
- `components/ui/error-text.tsx`
- `components/ui/form.tsx`
- `components/ui/modal.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/ui/session-custom-css.tsx`
- `lib/abort-utils.ts`
- `lib/agent-computer.ts`
- `lib/anthropic-sampling.ts`
- `lib/api-helpers.ts`
- `lib/api-log-store.ts`
- `lib/app-call-limiter.ts`
- `lib/app-character-context.ts`
- `lib/auto-api-pause.ts`
- `lib/auto-schedule.ts`
- `lib/background-retry.ts`
- `lib/bg-timer.ts`
- `lib/black-market-storage.ts`
- `lib/browser-notification.ts`
- `lib/calendar-batch.ts`
- `lib/calendar-engine.ts`
- `lib/calendar-storage.ts`
- `lib/calendar-types.ts`
- `lib/calendar-utils.ts`
- `lib/canvas-encode.ts`
- `lib/changed-messages.ts`
- `lib/char-language.ts`
- `lib/char-wallet.ts`
- `lib/character-storage.ts`
- `lib/character-time.ts`
- `lib/character-types.ts`
- `lib/character-world-storage.ts`
- `lib/chat-money.ts`
- `lib/checkphone-storage.ts`
- `lib/cloud-deploy-status.ts`
- `lib/cocreate-memory.ts`
- `lib/connection-error-text.ts`
- `lib/content-tag-utils.ts`
- `lib/context-range.ts`
- `lib/cross-app-timeline.ts`
- `lib/css-examples.ts`
- `lib/css-scheme-storage.ts`
- `lib/currency.ts`
- `lib/custom-app-chat-directives.ts`
- `lib/custom-app-storage.ts`
- `lib/custom-app-types.ts`
- `lib/date-anchors.ts`
- `lib/debug-store.ts`
- `lib/diary-entry-storage.ts`
- `lib/diary-entry-types.ts`
- `lib/dom-scroll.ts`
- `lib/download-utils.ts`
- `lib/durable-table.ts`
- `lib/dwelling-engine.ts`
- `lib/dwelling-storage.ts`
- `lib/forget-with-messages.ts`
- `lib/future-letters.ts`
- `lib/game-storage.ts`
- `lib/gemini-safety.ts`
- `lib/generated-image-retry.ts`
- `lib/gone.ts`
- `lib/his-letters.ts`
- `lib/home-glass-sides.ts`
- `lib/house-prose.ts`
- `lib/image-generation-service.ts`
- `lib/internal-capability-storage.ts`
- `lib/interview-magazine-memory.ts`
- `lib/kv-db.ts`
- `lib/length-limits.ts`
- `lib/letter-tag.ts`
- `lib/macro-engine.ts`
- `lib/map-storage.ts`
- `lib/mascot-chat-store.ts`
- `lib/mascot-events.ts`
- `lib/mascot-settings.ts`
- `lib/media-cache-storage.ts`
- `lib/memory-busy.ts`
- `lib/memory-cognition.ts`
- `lib/memory-embedding.ts`
- `lib/memory-injector.ts`
- `lib/memory-links.ts`
- `lib/memory-request-cards.ts`
- `lib/memory-same-thing.ts`
- `lib/memory-scoring.ts`
- `lib/memory-service.ts`
- `lib/memory-storage.ts`
- `lib/memory-summarizer.ts`
- `lib/memory-types.ts`
- `lib/memory-usage-log.ts`
- `lib/menstrual-storage.ts`
- `lib/model-wrap.ts`
- `lib/moments-autopost.ts`
- `lib/moments-comment-threading.ts`
- `lib/moments-engine.ts`
- `lib/moments-storage.ts`
- `lib/moments-types.ts`
- `lib/mood-tracker.ts`
- `lib/music-action-queue.ts`
- `lib/music-context.tsx`
- `lib/music-control-bridge.ts`
- `lib/music-lyrics.ts`
- `lib/music-service.ts`
- `lib/music-storage.ts`
- `lib/next-paint.ts`
- `lib/notewall-memory.ts`
- `lib/number-draft.ts`
- `lib/own-ink.ts`
- `lib/peek-phone.ts`
- `lib/personal-push-cloud.ts`
- `lib/photo-tone.ts`
- `lib/plain-error.ts`
- `lib/plan-cooldown.ts`
- `lib/plan-wakes.ts`
- `lib/power-save.ts`
- `lib/preset-factory-compat.ts`
- `lib/prompt-now.ts`
- `lib/prompt-sanitizer.ts`
- `lib/prompt-time.ts`
- `lib/prose-segments.ts`
- `lib/provider-error-text.ts`
- `lib/push-bailout-client.ts`
- `lib/push-client.ts`
- `lib/push-cloud-cap.ts`
- `lib/real-world/ai-self-model.ts`
- `lib/real-world/chat-hint.ts`
- `lib/real-world/era.ts`
- `lib/real-world/location.ts`
- `lib/real-world/money.ts`
- `lib/real-world/prompt.ts`
- `lib/real-world/relationship.ts`
- `lib/real-world/tone-samples.ts`
- `lib/real-world/types.ts`
- `lib/real-world/weather.ts`
- `lib/reality-bridge/storage.ts`
- `lib/recent-character.ts`
- `lib/round-summary.ts`
- `lib/save-gate.ts`
- `lib/schedule-now.ts`
- `lib/schedule-relations.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/shopping-gift-utils.ts`
- `lib/shopping-payment-request.ts`
- `lib/shortcut-continuation-client.ts`
- `lib/simplified-normalizer.ts`
- `lib/spoken-time.ts`
- `lib/sse-json.ts`
- `lib/story-continuity.ts`
- `lib/story-meet.ts`
- `lib/story-storage.ts`
- `lib/stt-cloud.ts`
- `lib/stt-service.ts`
- `lib/summary-api-first.ts`
- `lib/taiwan-phrasing.ts`
- `lib/text-tool-protocol.ts`
- `lib/theme-storage.ts`
- `lib/theme-types.ts`
- `lib/thinking-level.ts`
- `lib/token-counter.ts`
- `lib/tool-executor.ts`
- `lib/tool-prompt.ts`
- `lib/tool-storage.ts`
- `lib/tts-service.ts`
- `lib/ui-accent-colors.ts`
- `lib/usage-log.ts`
- `lib/use-visible-timer.ts`
- `lib/use-weixin-bridge.ts`
- `lib/user-avatar-image.ts`
- `lib/user-macro.ts`
- `lib/vn-storage.ts`
- `lib/wallet-storage.ts`
- `lib/weixin-cloud-sync.ts`
- `lib/weixin-storage.ts`
- `lib/world-setting-priority.ts`
- `lib/worldbook-chain.ts`
- `lib/worldbook-groups.ts`
- `lib/worldbook-scenes.ts`
- `lib/xiaohongshu-memory.ts`

</details>

沒有把其他組未被測試叫到的程式、外部套件、正式帳號或遠端服務列入本組實測。
