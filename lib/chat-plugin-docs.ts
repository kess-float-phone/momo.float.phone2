// lib/chat-plugin-docs.ts
// 聊天外掛開發文件：管理頁"一鍵複製"給使用者，使用者可整段發給任意 AI 代寫外掛。
// 文件必須與 chat-plugin-types.ts 的契約嚴格同步 —— 改契約先改這裡。

export const CHAT_PLUGIN_EXAMPLE_MOOD = `export default {
  manifest: {
    id: "mood-status",
    name: "心情狀態",
    apiVersion: 1,
    version: "1.0.0",
    author: "你",
    description: "角色每次回覆攜帶 [心情:xxx]，氣泡下方展示當前心情",
    settings: [
      { key: "showFooter", label: "在氣泡下方顯示心情", type: "boolean", default: true },
    ],
  },
  setup(ctx) {
    // 注入提示詞：要求模型輸出心情標記
    ctx.prompts.set("每次回覆的最末尾，用 [心情:一個詞] 標註你當前的心情。");

    // 攔截模型回覆：提取心情、從正文中刪掉標記
    ctx.hooks.transform("llm.response", (p) => {
      const m = p.text.match(/\\[心情[:：]([^\\]]+)\\]/);
      if (m && p.sessionId) {
        ctx.data.variables.set("mood", m[1].trim(), "session", p.sessionId);
      }
      p.text = p.text.replace(/\\[心情[:：][^\\]]+\\]/g, "").trim();
      return p;
    });

    // 氣泡下方坑位：顯示該會話當前心情
    ctx.ui.slot("message.footer", (el, props) => {
      if (ctx.system.settings.get("showFooter") === false) return;
      if (!props.message || props.message.role !== "assistant" || !props.sessionId) return;
      const mood = ctx.data.variables.get("mood", "session", props.sessionId);
      if (!mood) return;
      el.textContent = "心情 · " + mood;
      el.style.cssText = "font-size:11px;opacity:.65;margin-top:3px;";
    });
  },
};`;

export const CHAT_PLUGIN_FULL_DOC = `# 小手機聊天外掛開發文件（apiVersion 1）

你要為一個聊天應用編寫 JavaScript 外掛。外掛是一個 **ES Module**，必須 \`export default { manifest, setup }\`。
把這份文件 + 你想要的玩法描述發給 AI，就能得到可直接安裝的外掛程式碼。

## 基本結構

\`\`\`js
export default {
  manifest: {
    id: "my-plugin",        // 必填，2~64 位字母/數字/橫線/下劃線/點，全域性唯一
    name: "我的外掛",        // 必填
    apiVersion: 1,           // 必填，當前固定為 1
    version: "1.0.0",        // 可選
    author: "作者",          // 可選
    description: "一句話說明", // 可選
    permissions: ["chat.read", "ai"], // 可選，用途披露（展示給使用者看）
    settings: [              // 可選，聲明後宿主自動生成設定介面
      { key: "enabled", label: "開關", type: "boolean", default: true },
      { key: "style", label: "風格", type: "select", default: "a",
        options: [{ value: "a", label: "風格A" }, { value: "b", label: "風格B" }] },
      // type 還支援 "text" | "number"
    ],
  },
  setup(ctx) {
    // 啟用時執行一次。在這裡註冊 hook / UI / 定時器。
    // 所有 ctx.hooks.*/ctx.ui.*/ctx.system.timers.* 返回"反註冊函式"，
    // 宿主會在外掛停用時自動呼叫，一般不需要自己管理。
    // 可選返回一個函式作為額外清理邏輯。
  },
};
\`\`\`

## 執行環境（重要）

- 外掛與宿主**同環境直接執行**（無沙箱），可以使用瀏覽器全部能力（fetch、DOM、localStorage 等），
  但**只應通過 ctx 與聊天系統互動** —— ctx 之外的宿主內部結構隨時可能變化。
- 外掛報錯不會影響聊天：宿主會捕獲、記入錯誤日誌；**連續失敗 5 次自動停用**該外掛。
- 非同步 transform 單次處理超時 8 秒，超時按跳過處理。
- 停用/解除安裝即時生效（免重新整理），全部註冊自動撤銷。

## ctx.hooks —— 管線攔截

### transform（可修改資料，按 priority 升序序列，返回修改後的 payload；也可原地改後 return payload）

\`ctx.hooks.transform(點名, async (payload) => payload, { priority: 100, timeoutMs: 8000 })\`

opts.timeoutMs 覆蓋該 transform 的超時（預設 8000ms）。在 transform 裡做 OCR、聯網等慢活時調大（如 60000），否則會因超時被跳過。

| 點名 | 時機 | payload 欄位 |
|---|---|---|
| user.beforeSend | 使用者訊息落庫前 | { text, sessionId, isGroup, cancelled } —— 改 text 可改寫；cancelled=true 取消傳送 |
| prompt.system | 組裝系統提示詞時（單聊/群聊） | { sessionId, isGroup, characterId?, hint } —— 往 hint 追加/改寫提示詞 |
| llm.request | 每次 LLM 請求發出前 | { messages, purpose, sessionId?, temperature?, maxTokens? } —— messages 為 OpenAI 形狀陣列，可增刪改；設定 temperature/maxTokens 覆蓋取樣引數 |
| llm.response | 模型原始回覆文本落地前 | { text, sessionId?, purpose } —— 改 text 即改寫回復（在內建正則之前） |
| message.beforePersist | 任何訊息寫入儲存前（**同步**，處理函式不能是 async） | { message } —— 可修改 message 的欄位 |

### on（只讀事件廣播，處理函式可 async）

\`ctx.hooks.on(事件名, (payload) => {})\`

| 事件 | 時機 | payload |
|---|---|---|
| app.ready | 外掛全部載入完成 | {} |
| session.opened | 進入某個聊天 | { sessionId, isGroup } |
| message.persisted | 訊息已落庫（使用者/角色/系統全路徑） | { message } |
| message.updated | 訊息被修改 | { id, patch } |
| message.deleted | 訊息被刪除 | { id, sessionId } |
| llm.streamChunk | 流式回覆分片（高頻，勿做重活） | { chunk, sessionId?, purpose } |
| plugins.changed | 外掛列表/啟停變化 | {} |

## ctx.data —— 資料

- \`ctx.data.messages.list(sessionId)\` → 訊息陣列；\`.push({ sessionId, role, content, ... })\` 發一條訊息（role: "user" | "assistant" | "system"）；\`.update(id, patch)\` 改訊息
- \`await ctx.data.messages.resolveMedia(msg)\` → 把訊息的二進位制媒體（圖片/語音/影片/檔案）解析成真實位元組：返回 \`{ dataURL, blob, mimeType, category }\`（category: image/audio/video/file），無媒體或失敗返回 null。聊天裡的圖片/語音等存的是 mediastore:// 引用不能直接用，要靠這個解析。dataURL 可直接塞進視覺 API 的 image_url。
- \`ctx.data.sessions.list()\` / \`.get(id)\` → 會話（含 isGroup、contactId 等）
- \`ctx.data.contacts.list()\` → 聊天聯絡人
- \`ctx.data.characters.list()\` / \`.get(id)\` → 角色卡
- \`ctx.data.variables\` —— **跨外掛共享**的變數池（好感度、心情這類世界狀態）：
  - \`.get(name, scope?, targetId?)\` / \`.set(name, value, scope?, targetId?)\` / \`.update(name, patchObj, ...)\` / \`.unset(name, ...)\`
  - scope: "global"（預設）| "session"（傳 sessionId）| "character"（傳 characterId）
  - 外掛自己的私有資料請用 ctx.system.storage，不要放變數池

## ctx.ai —— LLM 裸通道

\`await ctx.ai.chat({ prompt, system?, temperature?, maxTokens? })\` → 回覆文本。
直連使用者配置的模型 API：不掛角色、不進聊天記錄、不寫記憶。

## ctx.prompts —— 持久提示詞片段

\`ctx.prompts.set(text, { sessionId? })\`：設定一段持續注入系統提示詞的文本（不傳 sessionId 為全域性，傳則只對該會話生效）；text 傳空串或 \`ctx.prompts.clear()\` 清除。與 prompt.system transform 的區別：這個是持久的、無需每次攔截。

## ctx.ui —— 介面

- \`ctx.ui.toast(text, opts?)\` 聊天頂部輕提示，預設約 2.4s 消失。做"識別中/載入中"這類進行中提示時傳 \`{ durationMs: 0 }\` 讓它常駐，用返回的 \`close()\` 在完成時手動關閉：\`const t = ctx.ui.toast("處理中…", { durationMs: 0 }); try { …await… } finally { t.close(); }\`
- \`ctx.ui.slot(坑位名, (el, props) => { ...; return 可選清理函式 })\` —— 認領一塊 **React 不管轄的裸 DOM 容器**，隨便渲染：
  - "chat.header"：聊天標題欄下方（props: { sessionId, isGroup }）
  - "chat.inputToolbar"：輸入欄"+"面板下方（props: { isGroup }）
  - "message.footer"：每條文本氣泡下方（props: { sessionId, message }）——注意會被多條訊息各呼叫一次
  - "settings.section"：外掛管理頁的自定義設定區
- \`ctx.ui.messageAction({ id, label, filter?, onSelect })\` —— 訊息長按選單加一項；onSelect(msg, { updateMessage, toast })
- \`ctx.ui.messageKind(kind, (el, msg) => {})\` —— 註冊自定義訊息型別；配合 \`ctx.data.messages.push({ ..., mediaType: "plugin:" + kind, mediaData: {...} })\` 發出由你渲染的卡片訊息
- \`ctx.ui.injectCSS(css)\` —— 注入全域性樣式（停用自動移除）
- \`ctx.ui.openModal((el, { close }) => { ... })\` —— 開啟一個**外掛完全掌控的浮層**：宿主給全屏遮罩 + 一塊居中裸容器（預設卡片外觀，可覆蓋），你在裡面自由渲染任意介面（表單、按鈕、列表都行）。點遮罩空白處或調 \`close()\` 關閉；外掛停用時自動關。適合做"配置浮層""詳情彈窗"等獨立介面，擺脫靜態設定表單的框框。

## ctx.system —— 系統

- \`ctx.system.storage.get/set/remove/keys\` —— 外掛私有 KV（解除安裝時清除）
- \`ctx.system.timers.setTimeout/setInterval(fn, ms)\` —— 定時器（停用自動清除；interval 最小 200ms）
- \`ctx.system.bus.emit(topic, data)\` / \`.on(topic, fn)\` —— 外掛間通訊
- \`ctx.system.fetch(url, init)\` —— 網路請求
- \`ctx.system.settings.get(key)\` / \`.all()\` / \`.set(key, value)\` / \`.onChange(fn)\` —— 讀寫 manifest.settings 宣告的使用者設定（set 用於"拉取模型後自動填入"這類場景）
- \`ctx.system.log(...)\` —— 日誌（進管理頁日誌面板）

## 規則與建議

1. 輸出**一個完整的 ES Module 檔案**，不要用 TypeScript 語法、不要 import 其他檔案。
2. transform 處理函數里改完 payload 記得 \`return payload\`（原地修改也要 return）。
3. message.beforePersist 是同步點：處理函式不能是 async。
4. 高頻點（llm.streamChunk、message.footer）裡避免昂貴計算與網路請求。
5. 需要使用者可調的行為，宣告成 manifest.settings 而不是寫死。
6. 同 id 重新安裝視為升級覆蓋（保留使用者設定）。

## 完整示例：心情狀態

\`\`\`js
${CHAT_PLUGIN_EXAMPLE_MOOD}
\`\`\`
`;
