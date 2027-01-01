export const GAME_SINGLE_FILE_EXAMPLE_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    * { box-sizing: border-box; }
    html, body { width: 100%; height: 100%; margin: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #111827;
      color: #f9fafb;
      overflow: hidden;
    }
    .app { height: 100%; display: grid; grid-template-rows: auto 1fr auto; gap: 12px; padding: 18px; }
    .panel { border: 1px solid rgba(255,255,255,.14); border-radius: 12px; padding: 14px; background: rgba(255,255,255,.08); }
    button { border: 0; border-radius: 10px; padding: 10px 12px; background: #38bdf8; color: #082f49; font-weight: 800; }
    .characters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; overflow: auto; }
    .character { min-height: 44px; background: rgba(255,255,255,.1); color: #f9fafb; text-align: left; }
    .character.is-active { outline: 2px solid #38bdf8; }
    .log { overflow: auto; white-space: pre-wrap; line-height: 1.55; font-size: calc(13px*var(--app-text-scale,1)); }
  </style>
</head>
<body>
  <main class="app">
    <section class="panel">
      <h1>示例小遊戲</h1>
      <p>選擇一個小手機角色，然後讓角色陪你進入第一幕。</p>
    </section>
    <section class="panel characters" id="characters">正在讀取角色...</section>
    <section class="panel log" id="log">等待開始。</section>
    <button id="start" disabled>開始劇情</button>
  </main>
  <script>
    var selectedCharacterId = "";
    var selectedCharacterName = "";
    var playerName = "玩家";
    var starting = false;

    function escapeText(value) {
      return String(value == null ? "" : value).replace(/[&<>"]/g, function(ch) {
        return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch];
      });
    }

    async function boot() {
      await AiPhoneGame.setTitleBar({
        material: "glass",
        background: "rgba(17,24,39,.72)",
        buttonColor: "#f9fafb",
        buttonBackground: "rgba(255,255,255,.1)",
        buttonBorderColor: "rgba(255,255,255,.16)"
      });
      var profile = await AiPhoneGame.getPlayerProfile();
      playerName = profile && profile.name ? profile.name : "玩家";
      var characters = await AiPhoneGame.listAvailableCharacters();
      var box = document.getElementById("characters");
      if (!characters.length) {
        box.textContent = "還沒有可選擇的角色。";
        return;
      }
      box.innerHTML = characters.map(function(ch) {
        return '<button class="character" data-id="' + escapeText(ch.id) + '" data-name="' + escapeText(ch.name) + '">' + escapeText(ch.name) + '</button>';
      }).join("");
      Array.prototype.forEach.call(box.querySelectorAll(".character"), function(btn) {
        btn.onclick = function() {
          selectedCharacterId = btn.getAttribute("data-id") || "";
          selectedCharacterName = btn.getAttribute("data-name") || "";
          Array.prototype.forEach.call(box.querySelectorAll(".character"), function(item) { item.classList.remove("is-active"); });
          btn.classList.add("is-active");
          document.getElementById("start").disabled = starting;
        };
      });
    }

    async function startGame() {
      if (starting) return;
      starting = true;
      var button = document.getElementById("start");
      button.disabled = true;
      // 開始時就記住是誰：等回覆的時候玩家可能又點了別的角色
      var characterId = selectedCharacterId;
      var characterName = selectedCharacterName;
      var log = document.getElementById("log");
      log.textContent = "正在讓 " + characterName + " 進入遊戲...";
      var shown = "";
      try {
        var pkg = await AiPhoneGame.getRoleLightPackage(characterId);
        var result = await AiPhoneGame.callLLM({
          characterId: characterId,
          messages: pkg.messages.concat([
            { role: "system", content: "你正在參與一個小手機 iframe 小遊戲。請以角色第一人稱進入開場，語氣自然，輸出 3 句以內。" },
            { role: "user", content: "玩家開啟一扇陌生的門，門後傳來微弱的音樂聲。" }
          ])
        });
        if (!result.content) {
          log.textContent = "沒有返回內容，請再按一次「開始劇情」。";
          return;
        }
        shown = result.content;
        log.textContent = shown;
        await AiPhoneGame.saveGame({ selectedCharacterId: characterId, lastText: result.content });
        await AiPhoneGame.recordGameEvent({
          characterIds: [characterId],
          summary: playerName + "和" + characterName + "開啟了《示例小遊戲》，" + characterName + "陪" + playerName + "進入了門後的第一幕。"
        });
      } catch (err) {
        log.textContent = (shown ? shown + "\\n" : "") + "沒有成功：" + (err && err.message ? err.message : String(err)) + "\\n可以再按一次「開始劇情」重試。";
      } finally {
        starting = false;
        button.disabled = false;
      }
    }

    document.getElementById("start").onclick = startGame;
    boot().catch(function(err) {
      document.getElementById("log").textContent = err && err.message ? err.message : String(err);
    });
  </script>
</body>
</html>`;

export const GAME_EMPTY_PICKER_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body></body>
</html>`;

export const GAME_CREATOR_GUIDE_MD = `# 小手機小遊戲製作說明

你正在為“模擬 AI 互動小手機”製作一個可以安裝到【遊戲大廳】裡的小遊戲。

【遊戲大廳】是小手機系統內的一個 APP。使用者會在裡面安裝、試玩、釋出和遊玩由 HTML 寫成的小遊戲。小遊戲執行在小手機提供的 iframe 沙盒中，看起來像手機裡的一個遊戲頁面。

這個小遊戲可以和使用者小手機裡的 AI 角色一起玩。原因是小手機宿主會向 iframe 注入一個全域物件：

\`\`\`js
window.AiPhoneGame
\`\`\`

小遊戲不能直接讀取角色卡、記憶、模型金鑰或使用者資料。它只能通過 AiPhoneGame 提供的安全介面，請求宿主完成這些事情，例如：

- 讀取接收方使用者小手機裡的角色列表
- 讓玩家在小遊戲 UI 裡選擇一個或多個角色
- 獲取被選中角色的輕量包或全量包
- 讓某個角色根據當前遊戲局面說話、行動或判斷
- 呼叫不綁定小手機角色的通用模型入口，用於規則判定、旁白或遊戲程式碼臨時定義的 NPC 文本
- 儲存遊戲進度
- 在遊戲結束時把本局結果總結寫回角色近期記憶

你需要生成的是一個完整的單檔案 HTML 小遊戲。使用者會把這個 HTML 上傳或貼上到遊戲大廳釋出頁，然後其他使用者安裝後即可遊玩。

## 輸出要求

1. 只輸出一個完整 HTML 檔案，不要輸出解釋文字。
2. HTML 必須包含 \`<!doctype html>\`、\`<html>\`、\`<head>\`、\`<body>\`、\`<style>\`、\`<script>\`。
3. 不要依賴外部構建工具，不要使用 npm，不要要求使用者建立多個檔案。
4. 儘量不要引用外部 CDN；如果能用原生 HTML/CSS/JS 完成，就全部寫在一個檔案裡。
5. 遊戲執行在 iframe sandbox 裡，尺寸是手機內固定視口。請讓頁面適配 100% 寬高：

\`\`\`css
html, body {
  width: 100%;
  height: 100%;
  margin: 0;
}
body {
  overflow: hidden;
}
\`\`\`

6. 小手機宿主會在 iframe 內注入安全區變數。主遊戲容器建議預留頂部空間，避免標題、計時器、關鍵按鈕被左上角懸浮返回按鈕遮擋：

\`\`\`css
.game-screen {
  min-height: 100%;
  box-sizing: border-box;
  padding: var(--ai-phone-game-safe-top, 88px) 16px var(--ai-phone-game-safe-bottom, 24px);
}
\`\`\`

7. 如果內容很多，請在遊戲內部自己設定滾動區域，不要讓整個 body 無限變高。
8. 所有按鈕、輸入、狀態提示都要能在手機豎屏裡使用。
9. 如果需要儲存進度，使用 \`AiPhoneGame.saveGame()\` 和 \`AiPhoneGame.loadGame()\`。
10. 如果需要把遊戲結果寫回小手機記憶，使用 \`AiPhoneGame.recordGameEvent()\`，但只在遊戲結束時呼叫一次。
11. 小手機宿主會在左上角固定保留一個懸浮返回按鈕。它不佔頁面佈局高度，遊戲畫面會鋪滿 iframe；不要把關鍵 UI 貼在左上角安全區內。如需讓返回按鈕融入遊戲風格，可以用 \`AiPhoneGame.setTitleBar()\` 修改按鈕樣式。

## 宿主 API

遊戲 HTML 裡可以使用全域物件：

\`\`\`js
window.AiPhoneGame
\`\`\`

### 讀取可選角色

\`\`\`js
const characters = await AiPhoneGame.listAvailableCharacters();
\`\`\`

返回示例：

\`\`\`js
[
  { id: "char_xxx", name: "沈硯清", avatar: "頭像地址", subtitle: "簡短說明" }
]
\`\`\`

你可以自己渲染角色選擇介面。使用者點選後，把 \`character.id\` 儲存起來。

### 讀取玩家資訊

\`\`\`js
const player = await AiPhoneGame.getPlayerProfile();
console.log(player.name);
\`\`\`

\`player.name\` 是接收方小手機裡全域綁定的預設使用者名稱。遊戲裡需要稱呼玩家、寫結果總結時，都應該使用這個真實名字。

### 獲取角色輕量包

\`\`\`js
const pkg = await AiPhoneGame.getRoleLightPackage(characterId);
\`\`\`

輕量包包含角色卡、使用者人設、世界書、核心記憶、長期記憶等，適合大多數回合、對話、小遊戲互動。

角色和玩家兩個人私下親密的記憶預設不帶，免得同桌的其他角色聽到。這一局只有他一位角色時，第二個參數傳 \`{ alone: true }\` 就會帶；連線房間一律不帶。

### 獲取角色全量包

\`\`\`js
const pkg = await AiPhoneGame.getRoleFullPackage(characterId);
\`\`\`

全量包會帶更多近期上下文，適合開場、結局、關鍵劇情節點。它更耗 token，不建議每一步都呼叫。

### 呼叫角色生成

當要讓使用者選擇的小手機角色行動、說話、判斷時，使用角色包和 \`callLLM()\`。
每個遊戲同時最多 2 個模型請求，每 10 分鐘最多 40 次；超過會直接回傳錯誤，請在遊戲裡處理。


\`\`\`js
const result = await AiPhoneGame.callLLM({
  characterId,
  messages: [
    ...pkg.messages,
    { role: "system", content: "這裡寫遊戲規則、輸出格式、角色任務。" },
    { role: "user", content: "這裡寫當前局面。" }
  ]
});

console.log(result.content);
\`\`\`

注意：遊戲拿不到使用者模型金鑰，模型請求由小手機宿主代呼叫。

### 呼叫全域生成

當你需要“裁判、旁白、系統主持人、商店老闆、怪物、路人”等遊戲內建 NPC 時，不要獲取角色包，也不要把它們寫成使用者的小手機角色。請使用通用模型呼叫：

\`\`\`js
const judge = await AiPhoneGame.callGlobalLLM({
  messages: [
    { role: "system", content: "你是這個小遊戲的裁判，只負責判定規則、推進回合、給出簡短結果。" },
    { role: "user", content: "玩家擲出 17 點，敵方防禦值 12。請判斷是否命中，並給出一句結果。" }
  ]
});

console.log(judge.content);
\`\`\`

\`callGlobalLLM()\` 是不綁定小手機角色的通用模型呼叫，不讀取任何角色卡、角色記憶或角色綁定。它適合處理遊戲規則、隨機事件、旁白，或由遊戲程式碼在 prompt 裡臨時定義的 NPC。

如果遊戲裡有多個內建 NPC，請在 prompt 中自行寫清楚這些 NPC 的身份、任務和當前狀態，並要求模型按 JSON 返回多個結果；宿主不會為這些 NPC 提供獨立角色包、獨立記憶或多個內建模型實例。

### 寫入遊戲事件記憶

當一局遊戲結束時，可以把本局結果寫回短期記憶：

\`\`\`js
await AiPhoneGame.recordGameEvent({
  characterIds: [characterId],
  summary: \`\${player.name}和\${character.name}玩了《默契大考驗》，\${character.name}以 3:2 獲勝。遊戲結束時，\${player.name}覺得\${character.name}很懂自己。\`
});
\`\`\`

重要規則：

- \`summary\` 必須使用真實名字，例如 \`player.name\` 和 \`character.name\`。
- 不要寫“玩家”“使用者”“角色A”“男主”“女主”“TA”這種泛稱。
- 多個角色都需要記住同一件事時，把所有角色 ID 放進 \`characterIds\`。
- 只在遊戲結束時寫入一次；不要在章節中途、回合中途、動畫幀、倒計時或普通按鈕點選時寫入。
- 這條記錄會進入對應角色的近期遊戲記憶，後續可能被小手機整理進長期記憶。

### 儲存和讀取存檔

\`\`\`js
await AiPhoneGame.saveGame({
  scene: 2,
  hp: 80,
  inventory: ["鑰匙", "舊照片"]
});

const save = await AiPhoneGame.loadGame();
\`\`\`

沒有存檔時，\`loadGame()\` 返回 \`null\`。

### 修改懸浮返回按鈕樣式

遊戲執行時，宿主會固定保留一個左上角懸浮返回按鈕。這個按鈕不能隱藏，確保玩家始終有退出路徑。它覆蓋在 iframe 上方，不佔遊戲頁面佈局高度，所以遊戲自己的主容器需要預留頂部安全區。

如果想讓返回按鈕更符合遊戲風格，可以呼叫：

\`\`\`js
await AiPhoneGame.setTitleBar({
  material: "glass", // "clear" | "solid" | "glass"
  background: "rgba(17, 24, 39, 0.72)",
  color: "#f9fafb",
  borderColor: "rgba(255,255,255,.12)",
  buttonBackground: "rgba(255,255,255,.1)",
  buttonColor: "#f9fafb",
  buttonBorderColor: "rgba(255,255,255,.16)",
  buttonRadius: "999px",
  buttonShadow: "0 8px 20px rgba(0,0,0,.18)",
  iconOpacity: 1
});
\`\`\`

說明：

- 不支援隱藏返回按鈕。
- \`background\` 和 \`borderColor\` 是相容舊標題欄寫法的欄位；新結構主要讀取 \`buttonBackground\`、\`buttonColor\`、\`buttonBorderColor\`、\`buttonRadius\`、\`buttonShadow\` 和 \`iconOpacity\`。
- 如果想要沉浸感，可以把 \`buttonBackground\`、\`buttonBorderColor\` 設為 \`transparent\`，或把 \`buttonColor\` 調成更貼合遊戲背景的顏色。
- 不要依賴宿主為遊戲內容自動留出頂部佈局高度；請在遊戲主容器裡使用 \`var(--ai-phone-game-safe-top, 88px)\` 預留頂部安全區。宿主會把實測數值注入這些變數並在顯示模式變化時更新（派發 \`aiphone:safe-area-change\` 事件）；變數只用來給內容讓位，背景層始終鋪滿全屏。不想整體讓位的話，自己的頂欄可與宿主返回鈕**同排**：定位在 \`var(--ai-phone-game-bar-top, 38px)\`、高度參考 \`var(--ai-phone-game-bar-height, 44px)\`、左側留出 \`var(--ai-phone-game-bar-clear-left, 66px)\` 避開返回鈕即可。
- 不要依賴隱藏返回入口來做劇情鎖定；退出路徑必須始終存在。

### 關閉遊戲

\`\`\`js
await AiPhoneGame.closeGame();
\`\`\`

### 多人聯機（真人對戰/雲共享）

遊戲可以讓不同使用者的真人聯機：開房間即時對戰（狼人殺、誰是臥底、你畫我猜），或用雲端共享資料做非同步玩法（排行榜、漂流瓶）。聯機不需要高階遊戲權限，但要求玩家登入了聯機帳號——未登入或單機模式下呼叫會拋錯，請 catch 後在介面上提示"聯機功能需要登入帳號"。

即時房間：

\`\`\`js
// 房主開房，拿到 4 位房號給朋友；其他玩家憑房號加入
const room = await AiPhoneGame.room.create({ title: "誰是臥底", maxPlayers: 8 });
const joined = await AiPhoneGame.room.join({ code: "8A3F" });

// 收發訊息與玩家名單
AiPhoneGame.on("room.message", (msg) => handle(msg.from.name, msg.payload));
AiPhoneGame.on("room.players", ({ players }) => renderPlayers(players));
await AiPhoneGame.room.send({ type: "speak", text: "我覺得是3號" });

// 權威狀態：只有房主能寫，全員（含中途加入者）自動同步
AiPhoneGame.on("room.state", ({ state }) => renderGame(state));
if (room.isHost) await AiPhoneGame.room.setState({ phase: "vote", round: 2 });

// 房主特權與退出；房間被關/被踢/房主掉線/滿員/自己斷線太久時收到 room.closed
await AiPhoneGame.room.kick(playerId);
await AiPhoneGame.room.close();
await AiPhoneGame.room.leave();
AiPhoneGame.on("room.closed", ({ reason }) => showEnd(reason));
\`\`\`

雲端共享（非同步）：

\`\`\`js
await AiPhoneGame.cloud.put({ collection: "scores", data: { score: 9800 }, sortKey: 9800 });
const top = await AiPhoneGame.cloud.list({ collection: "scores", orderBy: "sortKey", limit: 10 });
const bottle = await AiPhoneGame.cloud.takeRandom({ collection: "bottles" }); // 可能為 null
\`\`\`

聯機架構規則（重要）：

- 遊戲權威邏輯（發牌、分身份、回合判定）全部放在**房主客戶端**，用 \`room.setState\` 下發；其他玩家只用 \`room.send\` 把自己的操作報給房主。
- 遊戲畫面始終從 \`room.state\` 渲染，\`room.send\` 的訊息只當事件用——新玩家進房自動收到最新 state。
- 房主掉線 50 秒後房間自動結束（reason 為 \`host_left\`），本版本不支援房主遷移，請做好收尾介面。
- 限速每人每秒 25 條、單條 16000 字元；適合回合制與低頻同步，不適合動作類幀同步。
- 內容安全：請在聯機 UI 裡放舉報入口——\`AiPhoneGame.room.report(原因)\` 舉報當前房間、\`AiPhoneGame.cloud.report({ id, reason })\` 舉報一條雲端內容（如排行榜/漂流瓶條目）。

帶角色上桌（人和 AI 角色同場玩）：

聯機局裡可以有兩類 AI 參與者，驅動方不同，別弄混：

1. **無主 NPC**（系統裁判、補位路人）：只在**房主端**用 \`callGlobalLLM\` 生成（prompt 裡自定義 NPC 人設），結果寫進 \`room.state\` 同步全員。
2. **玩家自帶的角色**（每個玩家把自己的角色帶進來一起玩）：由**角色主人的客戶端**驅動——人設、記憶、API key 都只在主人裝置上，輪到這個角色行動時，主人的客戶端本地調 \`getRoleFullPackage\` + \`callLLM\` 生成，再把結果當普通玩家操作用 \`room.send\` 報給房主。其他玩家只看到角色的發言，永遠拿不到人設。token 由角色主人消耗。

虛擬座位協議（推薦照抄）：

\`\`\`js
// 加入時把自己帶的角色報給房主
await AiPhoneGame.room.send({ type: "bring", name: "小紅", charId: "c1" });

// 房主維護座位表並輪轉回合（seatId 全域唯一）
await AiPhoneGame.room.setState({
  seats: [
    { seatId: "s1", kind: "human",     ownerUserId: "u_a", name: "愛麗絲" },
    { seatId: "s2", kind: "character", ownerUserId: "u_a", name: "小紅" },
    { seatId: "s3", kind: "human",     ownerUserId: "u_b", name: "鮑勃" },
  ],
  turn: "s2", phase: "speak",
});

// 每個客戶端收到 state 後：輪到"我擁有的角色座位"就代它行動。
// state 會一直推送，同一回合只能生成一次：用 handledTurn 記住已處理的回合，並加 generating 鎖。
let generating = false;
let handledTurn = "";
AiPhoneGame.on("room.state", async ({ state }) => {
  const seat = state.seats.find(s => s.seatId === state.turn);
  if (!seat || seat.kind !== "character" || seat.ownerUserId !== myUserId) return;
  const turnKey = state.turn + ":" + (state.round ?? "");
  if (generating || handledTurn === turnKey) return;
  generating = true;
  handledTurn = turnKey;
  try {
    // 角色包用輕量包即可；全量包只在開場、結局等關鍵節點用
    const pkg = await AiPhoneGame.getRoleLightPackage(seat.charId);
    const reply = await AiPhoneGame.callLLM({ messages: [...pkg.messages,
      { role: "user", content: buildTurnPrompt(state) }], characterId: seat.charId });
    await AiPhoneGame.room.send({ type: "action", seatId: seat.seatId, text: reply.content });
  } finally {
    generating = false;
  }
});
\`\`\`

注意：角色主人掉線時它的角色也會"卡回合"，房主端要做超時跳過（比如 60 秒無響應自動棄權）；同一角色生成期間禁止重複觸發（加個 generating 鎖）。

## 權限說明

如果遊戲只是普通前端小遊戲，只用 \`saveGame\`、\`loadGame\`、\`closeGame\`，通常不需要高階權限。

如果遊戲需要讀取角色包或呼叫模型，也就是使用：

- \`getRoleLightPackage\`
- \`getRoleFullPackage\`
- \`callLLM\`
- \`callGlobalLLM\`
- \`recordGameEvent\`

釋出時應啟用高階遊戲權限。接收方開啟遊戲時會看到確認提示。

## 推薦互動方式

低門檻做法：

1. 遊戲開場呼叫 \`listAvailableCharacters()\`。
2. 讓玩家選擇一個或多個角色。
3. 儲存選中的 \`characterId\`。
4. 呼叫 \`getPlayerProfile()\` 讀取玩家真實名字。
5. 需要角色參與時，用 \`getRoleLightPackage(characterId)\` 獲取角色包。
6. 把角色包和當前遊戲局面一起傳給 \`callLLM()\`。
7. 如果需要裁判、旁白、系統 NPC 或規則判定，用 \`callGlobalLLM()\`，並在 prompt 裡自行定義這些 NPC；不要為這些 NPC 獲取角色包。
8. 把返回文本渲染到遊戲介面。
9. 用 \`saveGame()\` 儲存關鍵狀態。
10. 遊戲結束時，用 \`recordGameEvent()\` 寫入一條使用真實名字的本局總結。

## 生成時請遵守

- 不要讓使用者手動填寫複雜配置。
- 不要要求使用者理解角色槽位。
- 如果需要角色，就在 HTML 內自己做角色選擇。
- 遊戲內建 NPC 不屬於使用者角色，不要呼叫角色包；請用 \`callGlobalLLM()\` 並在 prompt 裡自行定義。
- 寫入遊戲記憶時必須使用玩家和角色的真實名字，不要使用“玩家/使用者/角色A”等泛稱。
- 所有程式碼都放在一個 HTML 檔案裡。
- 最終只輸出 HTML。`;
