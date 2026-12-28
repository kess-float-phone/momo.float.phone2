# 38　桌面小助手｜小邏輯檢查

基準為 [main · a3640ffb](https://github.com/kess-float-phone/momo.float.phone2/tree/a3640ffbb0f104678a0b5ee19d5116c9de5d722f)。**3 項有失敗斷言，0 項懷疑。** 本檔另有 1 個通過的對照測試。

[看測試原始碼](../../../tests/logic-1228/38-mascot.test.ts) · [回到總表](./README.md)

在受測版本安裝專案依賴，將本分支的 `tests/logic-1228` 放在相同相對位置。以 Node 24 和 tsx 4.23 執行，每個測試檔獨立啟動。

```sh
TZ=Asia/Taipei npx tsx tests/logic-1228/38-mascot.test.ts
```

MA3 使用同一 JavaScript 工作內立即切換，未確認真人按鈕可達相同時序。

## 可重現

### MA1　新對話先手動命名，第一句又強制改名（中）

[lib/mascot-chat-store.ts:363-369](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/mascot-chat-store.ts#L363-L369)、[lib/mascot-chat-store.ts:514-519](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/mascot-chat-store.ts#L514-L519)

- **重現**　新建後改名，再輸入早安。
- **目前**　自動替換為早安。
- **預期**　保留手動命名。
- **失敗測試**　[MA1 · 第 9 行](../../../tests/logic-1228/38-mascot.test.ts#L9)

### MA2　純圖片訊息顯示上一筆預覽（低）

[lib/mascot-chat-store.ts:508-513](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/mascot-chat-store.ts#L508-L513)、[lib/mascot-chat-store.ts:758-765](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/mascot-chat-store.ts#L758-L765)

- **重現**　先送舊文字，再送僅一張圖片。
- **目前**　預覽仍為舊文字。
- **預期**　顯示圖片提示。
- **失敗測試**　[MA2 · 第 13 行](../../../tests/logic-1228/38-mascot.test.ts#L13)

### MA3　等候初始化時切換對話，訊息跑到另一串（中）

[lib/mascot-chat-store.ts:352-359](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/mascot-chat-store.ts#L352-L359)、[lib/mascot-chat-store.ts:500-522](https://github.com/kess-float-phone/momo.float.phone2/blob/a3640ffbb0f104678a0b5ee19d5116c9de5d722f/lib/mascot-chat-store.ts#L500-L522)

- **重現**　在 B 呼叫 append，未等 Promise 完成先同步切到 A。
- **目前**　B 的文字在 A。
- **預期**　送出時固定目標，或提示切換後取消寫入。
- **失敗測試**　[MA3 · 第 16 行](../../../tests/logic-1228/38-mascot.test.ts#L16)

## 懷疑

本輪沒有把其他跡象列為疑似故障。未測情境見下表。

## 九類檢查

| 面向 | 查到的範圍、對照或限制 |
|---|---|
| 輸入 | 空白、換行、純圖片 |
| 日期與時區 | 未跨日 |
| 清單 | 新建、連刪與失效 ID |
| 時機與競態 | 送出後同一呼叫堆疊切會話 |
| 條件 | 首句自動命名條件 |
| 金額與次數 | 重複刪除第二次失敗 |
| 一致性 | 標題與預覽 |
| 可見範圍 | 跨會話誤寫 |
| 失敗處理 | 拒絕空白，未送模型 |

## 讀檔紀錄

本組 12 個檔案、10,302 行，皆逐檔完整讀取並核對 Git 物件。TS／TSX 全文以 TypeScript 語法樹走訪，CSS 僅作文字檢查。逐檔表列出行數及條件、等待點和例外捕捉的數目。這些是靜態分析規模，不能當成已執行的測試。

人工追讀的相關實作包含 `lib/mascot-chat-store.ts`。其餘檔案完成整檔程式分析，未逐行人工驗證。本組分配清單內沒有漏讀的檔案。

<details>
<summary>已完整讀取的檔案</summary>

| 檔案 | 行 | 條件 | await | catch |
|---|---:|---:|---:|---:|
| `components/chat/mascot-chat-room.tsx` | 1358 | 201 | 7 | 3 |
| `components/mascot/mascot-float.tsx` | 2484 | 231 | 7 | 3 |
| `components/mascot/mascot-preview-host.tsx` | 94 | 3 | 0 | 0 |
| `lib/mascot-chat-store.ts` | 767 | 165 | 11 | 5 |
| `lib/mascot-context.ts` | 33 | 0 | 0 | 0 |
| `lib/mascot-engine.ts` | 721 | 100 | 45 | 5 |
| `lib/mascot-events.ts` | 101 | 0 | 0 | 0 |
| `lib/mascot-feature-knowledge.ts` | 252 | 6 | 3 | 1 |
| `lib/mascot-prompts.ts` | 824 | 0 | 0 | 0 |
| `lib/mascot-settings.ts` | 132 | 27 | 2 | 2 |
| `lib/mascot-state.ts` | 58 | 3 | 0 | 0 |
| `lib/mascot-tools.ts` | 3478 | 615 | 178 | 7 |

</details>

<details>
<summary>本組未納入全文檢查的跨組直接依賴（48 個，另按所屬組別查核）</summary>

- `components/chat/chat-fallback-avatar.tsx`
- `components/chat/chat-info-sky.tsx`
- `components/chat/chat-viewport-build-label.tsx`
- `components/chat/custom-status-frame.tsx`
- `components/chat/emoji-panel.tsx`
- `components/chat/media-preview-overlay.tsx`
- `components/chat/message-bubble.tsx`
- `components/chat/room-own-css.tsx`
- `components/chat/room-sheet.tsx`
- `components/chat/use-call-keyboard-offset.ts`
- `components/chat/use-chat-bottom-reserve.ts`
- `components/chat/use-chat-viewport.ts`
- `components/chat/use-discard-guard.tsx`
- `components/chat/use-photo-tone.ts`
- `components/settings/user-identity.tsx`
- `components/ui/css-scheme-picker.tsx`
- `components/ui/error-text.tsx`
- `components/ui/form.tsx`
- `components/ui/modal.tsx`
- `components/ui/own-css.tsx`
- `components/ui/page-shell.tsx`
- `components/widgets/diy-widget-renderer.tsx`
- `lib/character-storage.ts`
- `lib/character-version-storage.ts`
- `lib/character-world-storage.ts`
- `lib/chat-asset-storage.ts`
- `lib/chat-engine.ts`
- `lib/chat-input-keyboard.ts`
- `lib/chat-room-art.ts`
- `lib/chat-room-motion.ts`
- `lib/chat-status-region.ts`
- `lib/chat-storage.ts`
- `lib/css-asset-tools.ts`
- `lib/css-examples.ts`
- `lib/desktop-layout-storage.ts`
- `lib/kv-db.ts`
- `lib/llm-provider-adapter.ts`
- `lib/media-cache-storage.ts`
- `lib/mixology/mascot-tools.ts`
- `lib/provider-error-text.ts`
- `lib/settings-storage.ts`
- `lib/settings-types.ts`
- `lib/storage-health.ts`
- `lib/story-storage.ts`
- `lib/tool-executor.ts`
- `lib/user-pronouns.ts`
- `lib/widget-storage.ts`
- `lib/widget-types.ts`

</details>

沒有將外部套件、正式帳號、遠端服務或其他組的內部實作算成本組實測。
