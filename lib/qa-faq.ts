// ── 工坊答疑文件 ──────────────────────────────────
// 一份持續補充的產品 FAQ：工坊 agent 通過「答疑文件」工具按關鍵詞檢索或分頁閱讀。
//
import { getQaPageChars } from "./qa-prefs";
// 【維護約定】
// - 按主題分節（## 開頭），每條問答用「### Q: 問題」+ 答案段落；
// - 只寫經過核實的事實，選單路徑用「設定 → API 設定」格式；
// - 新增條目直接追加到對應小節末尾（或新開小節），無需改動檢索程式碼；
// - 文件沒覆蓋的問題，agent 會去 GitHub 倉庫讀原始碼兜底，所以這裡優先沉澱
//   高頻問題和原始碼裡讀不出來的運營/使用經驗。

export const QA_FAQ_DOC_MD = `# AI 虛擬手機 · 答疑文件

## API 與聊天

### Q: 聊天沒有回覆 / 一直轉圈 / 報錯怎麼辦？
按順序排查：① 「設定 → API 設定」裡 Base URL、API Key、模型名是否正確；② 賬戶餘額是否充足；③ 中轉站地址結尾是否按服務商要求帶或不帶 /v1；④ 用工坊的「檢測API」工具實測連通性。仍無法解決時看「最近報錯」裡的具體報錯資訊。

### Q: 支援哪些 LLM API？
任意 OpenAI 相容介面（OpenAI / DeepSeek / 各類中轉站）、Anthropic 官方、Google Gemini 官方。全部使用使用者自己的 API Key（BYOK），本專案不內建任何模型服務。

### Q: 回覆被截斷怎麼辦？
檢查 API 配置裡模型的最大輸出 token 設定，以及預設裡是否限制了輸出長度。

### Q: 什麼是「啟用原生工具」？開與不開有什麼區別？
API 配置裡的開關。開啟後支援 function calling 的模型走原生工具協議（工具經請求體宣告，更穩）；關閉則走文本協議（工具說明拼進提示詞，靠 [執行動作:…] 格式呼叫，相容不支援 function calling 的模型）。工坊和小卷都遵循這個開關。部分模型在文本協議下會"否認自己有工具"，此時建議開啟原生工具。

### Q: 角色卡、世界書、預設、正則想讓 AI 幫忙寫？
桌面 AI 助手「小卷」可以直接幫使用者建立和修改這些內容（含獨家特調 App 的酒櫃材料與配方），桌面美化調整也找小卷。工坊負責答疑、排查和 APP/遊戲/劇場的開發。

### Q: 怎麼建立角色？
桌面「角色」App 裡新建或匯入角色卡（支援常見角色卡格式）；也可以直接讓桌面助手小卷幫忙建立和修改角色卡。

### Q: 溫度等取樣參數在哪裡調節？
「設定 → 預設」裡：每個預設都有 溫度（0-2）、top_p、top_k、頻率/存在懲罰、最大輸出 token、最大上下文等參數滑桿，修改當前使用的預設即生效。不在 API 設定裡。

### Q: 怎麼關閉角色主動訊息？
「設定 → 預設」裡開啟正在使用的預設，關閉條目「▸ 聊天可選動作」（群聊對應「▸ 群聊可選動作」）。定時喚醒類的主動訊息可再關閉「▸ 固定時間主動訊息」「▸ 稍後主動聯絡」「▸ 冷場重連」「▸ 追發提示」。

### Q: 輸出經常掉格式（氣泡/卡片失效）、冒出心聲怎麼辦？
提示詞過重時模型容易掉格式，且模型輸出本身有隨機性，無法完全避免。可以做的：① 記憶庫頁面右上角「控制截斷量」，把聊天曆史等截斷量調低（例如 5000）；② 在預設裡關閉暫時用不到的條目（如「▸ 聊天工具箱」「▸ 聊天可選動作」「◇ 棲所」）；③ 解除安裝不用的自定義 APP——它們的預設指令會注入提示詞；④ 用提示詞檢視器檢查最終發出的提示詞裡是否有異常內容。

### Q: 怎麼自定義聊天狀態列/心聲的樣式？
聊天資訊設定（聊天室右上角進入）→ 關閉「原生狀態列」（狀態值 [好感度] 等與內心 [內心] 的預設輸出會整塊從提示詞移除，好感度數值隨之停更）→ 點「自定義狀態列」：填兩樣東西——輸出契約（即提示詞「狀態列」章節的整段正文，含邏輯、格式與 [狀態列] 包裹要求，預填了微博主頁模板可照改）和輸出渲染（一段 HTML+CSS+JS 模具，沙盒執行，資料經 window.STATUS_RAW 注入），彈窗裡可用示例資料即時預覽。AI 每輪只輸出資料，畫法固定省 token。僅內建預設支援（或在自己預設裡寫入 {{statusRegionSection}} 宏的預設）；已用正則渲染狀態列的會話請二選一，兩套同開會互相競爭。切回原生隨時可逆，舊訊息永遠按生成時的模式渲染。

### Q: MCP 填本機/內網地址提示「不允許代理訪問本機或內網地址」？
預設 MCP 請求走官網服務端代理（繞瀏覽器跨域），代理到不了你電腦上的 localhost/內網，也會被安全防線攔截。解法：編輯該 MCP 伺服器，勾選「直連模式」——請求改由瀏覽器直接發起，本機/區域網天然可達。要求：MCP 伺服器允許跨域（CORS，Access-Control-Allow-Origin），且為 Streamable HTTP 傳輸（地址通常以 /mcp 結尾；/sse 的舊式 SSE 傳輸不支援直連）。iOS Safari 對 localhost 的支援不如電腦端 Chrome/Edge 穩。另一條路：用 cloudflared/ngrok 之類隧道把本地服務暴露成公網 https 地址，不勾直連也能用。

## 介面與顯示

### Q: 狀態列（標題欄）位置怎麼調？靈動島怎麼隱藏？
主題 App → 狀態列：「狀態列位置」可調節狀態列文字和圖示的垂直位置，支援負值上移（頂部空間偏大的瀏覽器如 Edge 適用），點「重置」恢復預設；同頁有「隱藏靈動島」開關。

### Q: 安卓無法全屏 / 底部被系統狀態列頂出螢幕？
主題 App → 狀態列 → 「狀態列佔位上移」調大：把整塊畫面上移、裁掉頂部狀態列佔位，調到剛好鋪滿即可（約等於真實狀態列高度）；iOS 能正常全屏，保持 0。個別裝置仍顯示異常時改用 test 分支部署的版本。

### Q: 怎麼隱藏聊天介面裡的原生思維鏈？
在聊天自定義 CSS 里加：.chat-reasoning-trigger { display: none !important; } 即可隱藏訊息裡的思維鏈觸發條（.chat-reasoning-sheet 相關類是點開後的詳情面板，一般不用動）。

## 資料與備份

### Q: 資料存在哪裡？換裝置/清瀏覽器資料會怎樣？
所有資料存在瀏覽器本地（IndexedDB）。清瀏覽器資料會丟檔；換裝置需要在設定裡匯出備份，再到新裝置匯入。建議定期備份。

### Q: 儲存空間不夠 / 資料異常？
用工坊的「儲存體檢」工具檢查 IndexedDB 使用量和健康狀況。

## 部署與分支

### Q: 怎麼部署自己的實例？
可部署到 Netlify / Vercel：匯入倉庫 → 選 main 或 test 分支 → 構建設定預設 → 平臺後臺新增環境變數 NEXT_PUBLIC_SELF_HOSTED_MODE=true → 部署。本地執行：Node.js 20+，npm install && npm run dev（預設埠 3001）。

### Q: main 和 test 分支有什麼區別？
main 是正常裝置版；test 是相容裝置版。部分裝置全屏或顯示異常時改部署 test 分支，功能保持同步。

### Q: NEXT_PUBLIC_SELF_HOSTED_MODE 是什麼？
true = 單機模式，跳過帳號/啟用碼門禁，用本地帳號直接進入（個人自部署推薦）；false = 啟用帳號門禁，需要自建 Supabase 並配置 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / ACCOUNT_GATE_SECRET。

### Q: 哪些環境變數不能公開？
NEXT_PUBLIC_ 開頭的變數會打包進瀏覽器程式碼、完全公開。Supabase service_role、後臺管理金鑰、第三方 API 私鑰絕不能寫進任何 NEXT_PUBLIC_ 變數。

## 雲端功能（Supabase）

### Q: 哪些功能需要自建 Supabase？
帳號、啟用碼、成年稽核、便籤牆、遊戲大廳、應用市場、黑市劇場等雲端共享功能。在 Supabase SQL Editor 按需執行倉庫 docs/ 下的建表指令碼（account / verify / notewall / game-hall / custom-app-market / black-market / push 等 .sql 檔案），然後在部署平臺填服務端金鑰。

### Q: 便籤牆即時重新整理 / 多人聯機怎麼開？
額外配置 NEXT_PUBLIC_SUPABASE_URL 和 NEXT_PUBLIC_SUPABASE_ANON_KEY（anon key 可公開）；聯機需先執行 docs/online-play-supabase.sql。

## 應用市場與自定義 APP

### Q: 自定義 APP 怎麼做？
兩條路：① 讓工坊 agent 直接寫——它會讀創作指南、寫好後用「安裝本機應用」裝到桌面；② 手動開發——在 應用市場 → 創作 裡「匯入整包」（.zip/.html）或「單檔案逐項上傳」，製作說明見創作頁的「製作說明」按鈕。

### Q: 本地測試、已安裝、市場版是什麼關係？
應用市場 → 創作 頁的「本地測試」列出創作者的工作副本：未上架的本地 APP（灰標「未上架」）和已發布到市場的關聯副本（綠標「已上架」）。卡片三鍵：編輯（彈窗內改檔案，取消/儲存，僅本地）、換包（彈窗選新包，僅本地）、發布（未上架=首次發布；已上架=提交更新，版本號自動 +1 可改）。解除安裝在「已安裝」標籤頁操作。別人發布的 APP 只會出現在「已安裝」，不會進本地測試。

### Q: 「有未發布改動」標籤是什麼意思？
已上架的 APP 在本機被編輯/換包後、還沒提交更新到市場時顯示。點「發布」提交更新成功後消失。

### Q: 從市場安裝自己發布的 APP 會怎樣？
自動回到「本地測試」成為關聯工作副本（綠標已上架），可繼續編輯後提交更新。

## 遊戲大廳創作

### Q: 草稿箱和已發布是什麼關係？
創作工坊只有 草稿箱 / 已發布 兩欄。草稿可以在編輯器裡點「本機測試」直接裝進小櫃試玩。草稿發布後會保留並與已發布條目建立關聯：卡片綠標「已發布」，再次發布按鈕變「更新發布」= 同步更新同一條目（不會重複發布）；灰標「未發布」的草稿點「發布共享」= 發布新條目。編輯已發布遊戲時點「存草稿」也會得到帶關聯的草稿。

### Q: 關聯草稿改了還沒發布會有提示嗎？
會。存過草稿後卡片在「已發布」旁顯示「有未發布改動」，點「更新發布」提交後消失。刪除已發布條目會清除相關草稿的關聯，標籤回「未發布」。

## 黑市劇場創作

### Q: 劇場（夜間檔案）的草稿和發布邏輯？
與遊戲大廳一致：工作室有 已發布 / 建立發布 / 草稿箱 三欄；草稿可「本機測試」直接試演（進暗櫃，不扣暗幣）；帶關聯的草稿按鈕顯示「更新發布」= 覆蓋原檔案；發布後草稿保留並關聯；「有未發布改動」提示同遊戲。

## 工坊（駐場工程師「小坊」）

### Q: 工坊能做什麼？
產品答疑與排查（檢測API/儲存體檢/最近報錯/裝置環境）、開發並安裝自定義 APP / 小遊戲 / 黑市劇場到本機、讀取和修改本機測試與草稿箱裡的內容（保留發布關聯）、連線 GitHub 倉庫後查程式碼/提交/PR/Issue，配置 PAT 後還能改程式碼、開分支、提 PR。

### Q: 工坊用的是哪個 API？
「設定 → API 套用規則」裡有獨立的「工坊 API」綁定項；未單獨綁定時用全域預設配置。

### Q: 小坊回覆到一半突然停了是怎麼回事？
幾種常見情況：① 單輪對話的工具呼叫輪數用盡（預設 20 輪，工坊配置可調），提示後回覆「繼續」即可接著做；② 模型輸出長度上限把內容截斷（寫大型 APP 時最常見）——小坊會自動續接，不用人管；若連自動續寫輪數也用完會提示回覆「繼續」。「工坊配置 → 單次最大輸出 token」預設 16000（護欄）：寫超被安全截斷後自動分段接力，模型/中轉不支援 max_tokens 時可留空關閉；③ 輸出中途停頓幾分鐘後一口氣全出：流式連線停滯（常見於中轉站開了響應緩衝），停滯超 90 秒會自動中斷並改用整段獲取，訊息裡會顯示切換說明——需等完整生成後一次性顯示，屬正常降級；④ 正在生成大段工具呼叫（如整個 APP 的程式碼）時會顯示「正在編寫工具呼叫…」，不是卡死。

### Q: 讓小坊寫大型 APP 總是失敗 / 寫一半被截斷？
兩個常見原因：① 模型單次回覆有最大輸出 token 上限（中轉站往往只有幾千），大 APP 的完整 HTML 一次寫不完——小坊會用「寫入」工具分段追加（大 APP、遊戲、劇場開場、倉庫大檔案同一套），寫完「釋出」落地，被截斷也會自動續接；建議在「工坊配置 → 單次最大輸出 token」設一個護欄值（如 16000），小坊會按預算分段。② 螢幕上出現 <|open|>call tool= 之類的亂碼：說明該 API 渠道不支援原生工具呼叫（沒把模型的內部工具格式翻譯成標準結構），到「設定 → API 設定」把該配置的「原生工具」開關關掉，工坊會改走文本協議，任何模型都能用；或更換正規渠道。

### Q: 小坊裝的 APP 能帶權限宣告和聊天工具（chat.tools）嗎？
能。簡單場景：發布單檔案應用時可傳 permissions 參數覆蓋預設權限。完整場景：用「寫入」type=app 寫入 manifest.json（可宣告 permissions、extensions.tools 等）+ 入口 HTML + presets.json 等檔案，再「釋出」type=app 組包安裝——等價於上傳完整 zip 應用包，manifest 宣告全部生效。

### Q: 工坊怎麼連線 GitHub？
對話裡讓工坊連線倉庫即可，它會引導填 倉庫地址（和可選的 Personal Access Token）。只讀功能不需要 token；提交修改、開分支、PR 等寫入功能需要 PAT。

## 多媒體

### Q: 生圖 / 語音 / 線上音樂怎麼啟用？
都是可選增強：生圖在設定裡配置生圖 API 或代理；語音合成用 Minimax（自配 key）；線上音樂需自行部署 NeteaseCloudMusicApi 相容實例並在音樂 APP 設定裡填地址（或部署時配 NEXT_PUBLIC_DEFAULT_NETEASE_API_BASE）。3D 世界搭建（築境）需要使用者自己的 Tripo key。

### Q: 語音音色怎麼手動填？
「設定 → 語音 API」裡，音色一欄支援直接填自定義 Voice ID（預設音色或自己的克隆音色 ID 都可以）。

### Q: 網易雲線上音樂為什麼有時連不上？
線上音樂依賴自部署（或第三方）的 NeteaseCloudMusicApi 相容實例，實例宕機、限流、地區版權限制都會導致連不上或搜不到歌。可在音樂 APP 設定裡更換 API 地址；海外部署可配 NEXT_PUBLIC_NETEASE_REAL_IP 傳國內 IP 解鎖地區限制。

### Q: 生圖報錯的常見原因？
按順序檢查生圖設定頁：① 確保「啟用自動生圖」開關已開啟（角色輸出照片標籤時才會自動呼叫生圖 API）；② 請求方式：有些站點不支援瀏覽器直連，改成「服務端轉發」（直連需要介面允許跨域，但可繞開部署平臺函式超時）；③ 補充提示詞沒有內建內容，需要自己填寫（選擇尺寸後會自動追加一句【畫面比例】構圖提示，用於糾正 gpt-image-2 等不認 size 參數的介面，可手動改刪）；④ 用頁面底部「測試生圖」驗證：測試能出圖、聊天裡卻報錯，通常是生圖時長太長超時——超時時長已大幅放寬，仍失敗就換個出圖快的站點。此外 key 失效、額度不足也會報錯，可用工坊「最近報錯」看具體資訊。
`;

// ── 檢索 ──

const FAQ_FIND_BUDGET = 9000;

type FaqEntry = { sectionTitle: string; text: string };

function splitFaqEntries(): FaqEntry[] {
  const entries: FaqEntry[] = [];
  let sectionTitle = "";
  for (const block of QA_FAQ_DOC_MD.split(/\n(?=##[^#])/)) {
    const lines = block.trim();
    if (!lines) continue;
    sectionTitle = lines.split("\n", 1)[0].replace(/^#+\s*/, "");
    for (const entry of lines.split(/\n(?=### )/)) {
      const text = entry.trim();
      if (text.startsWith("### ")) entries.push({ sectionTitle, text });
    }
  }
  return entries;
}

/** 關鍵詞檢索：命中問答條目原文返回；沒命中返回空陣列。 */
export function searchQaFaq(keyword: string): string[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return [];
  const terms = needle.split(/[\s,，、]+/).filter(Boolean);
  const hits: string[] = [];
  let used = 0;
  for (const entry of splitFaqEntries()) {
    const hay = `${entry.sectionTitle}\n${entry.text}`.toLowerCase();
    if (!terms.some((term) => hay.includes(term))) continue;
    const block = `【${entry.sectionTitle}】\n${entry.text}`;
    if (used + block.length > FAQ_FIND_BUDGET) break;
    used += block.length;
    hits.push(block);
  }
  return hits;
}

/** 順序分頁閱讀。頁大小可在工坊配置裡調節。 */
export function readQaFaqPage(pageArg: unknown): string {
  const pageSize = getQaPageChars();
  const pages = Math.max(1, Math.ceil(QA_FAQ_DOC_MD.length / pageSize));
  const page = Math.min(pages, Math.max(1, typeof pageArg === "number" ? Math.floor(pageArg) : 1));
  const slice = QA_FAQ_DOC_MD.slice((page - 1) * pageSize, page * pageSize);
  return `【答疑文件 第 ${page}/${pages} 頁】${pages > 1 ? "（還有內容，用 page 參數翻頁）" : ""}\n${slice}`;
}
