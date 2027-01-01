// 介面驗收的頁面清單：每個 App 從哪個檔案開始、有自己的哪幾份樣式、要走到哪些畫面。
// 一條路徑是一串按鈕上的字（或讀屏名稱），用 / 分開；空字串就是剛打開。加新頁面、新彈窗時在這裡補一條。
// 找不到按鈕會直接失敗，不會當成通過。
const APPS = {
  settings: { entry: "components/phone-settings-app.tsx", css: ["settings", "length-settings", "auto-api", "account", "memory-api", "memory-exam", "float-update", "num-field"], paths: [
    "", "API 設定", "API 設定/新增 API 方案", "API 設定/另外選一組", "語音 API", "語音 API/新增語音方案", "影像生成 API",
    "API 套用規則", "API 套用規則/為角色單獨設定", "API 套用規則/文字 API", "API 套用規則/生圖 API", "API 套用規則/世界書", "API 套用規則/使用者身份", "API 套用規則/各 App 的 API", "API 套用規則/記憶總結 API",
    "預設", "預設/內建文風", "預設/編輯 內建預設", "世界書", "世界書/自己放的 的選單", "世界書/多選", "世界書/新增或匯入", "世界書/雨季", "正則規則", "正則規則/去掉括號", "正則規則/新增或匯入", "正則規則/新增或匯入/新增正則", "生成字數", "主動功能", "主動功能/最近的主動訊息", "主動功能/隨機找你", "主動功能/定時寫日記", "主動功能/冷場和定時訊息",
    "角色顯示", "角色顯示/日曆", "角色電腦", "資料管理", "通知", "通知/離線推送與定時訊息", "通知/LINE 接入", "通知/LINE 接入/新增 Bot", "通知/LINE 接入/阿晴 的選單", "通知/LINE 接入/阿晴 的選單/刪除 Bot", "通知/微信接入", "通知/微信接入/新增微信 Bot", "通知/微信接入/阿晴 的選單",
    "雲服務部署", "使用者身份", "使用者身份/新增身份", "關於與宣告", "關於與宣告/上次當掉前停在哪", "更新 Float", "聊天工具箱", "聊天工具箱/新增單件", "聊天工具箱/新增套件", "聊天工具箱/新增 MCP 工具", "聊天工具箱/天氣工具 的選單", "聊天工具箱/天氣工具 的選單/編輯", "聊天工具箱/天氣工具 的選單/刪除", "聊天工具箱/筆記伺服器 的選單/編輯",
  ] },
  chat: { entry: "components/chat/screen-effect-settings-modal.tsx", css: ["chat-info-art"], paths: ["", "三人群", "三人群/更多", "桌布群", "聯絡人", "主頁", "阿晴/更多", "阿晴/更多/全螢幕特效", "阿晴/更多/全螢幕特效/生日快樂、恭喜 的選單", "阿晴/更多/全螢幕特效/生日快樂、恭喜 的選單/刪除規則"] },
  characters: { entry: "components/phone-character-app.tsx", css: ["character", "character-view", "character-signature"], paths: ["", "新增角色", "新增角色/建立角色", "打開阿晴的角色檔案", "編輯阿晴"] },
  // 日曆先只跑操作；版面還有點按範圍不到 44 的舊問題，修完再把 flowsOnly 拿掉、補上畫面
  calendar: { entry: "components/calendar-app.tsx", css: ["calendar"], paths: [], flowsOnly: true },
  cocreate: { entry: "components/cocreate/cocreate-app.tsx", css: ["cocreate"], paths: ["", "新增作品", "共創設定", "雨季的信 的選單", "雨季的信 的選單/改名", "雨季的信 的選單/刪除作品", "第 03 章", "第 03 章/取消?/檔案", "第 03 章/取消?/章節", "第 03 章/取消?/作品選單", "第 03 章/取消?/寫作工具", "第 03 章/取消?/討論", "第 03 章/取消?/作品選單/背景執行記錄"] },
  game: { entry: "components/game/game-hub-app.tsx", css: ["game", "game-hall"], paths: ["", "搜尋遊戲", "遊戲詳情", "遊戲詳情/加入小櫃", "遊戲詳情/舉報該遊戲", "創作工坊", "我的"] },
  appmarket: { entry: "components/app-market/app-market-app.tsx", css: ["app-market"], paths: ["", "已安裝", "已安裝/創作", "已安裝/創作/製作說明", "已安裝/創作/編輯市場應用1", "已安裝/創作/刪除市場應用1", "已安裝/開啟番茄鐘", "已安裝/開啟番茄鐘/應用選單", "已安裝/管理番茄鐘", "市場應用1 詳情", "市場應用1 詳情/舉報"] },
  xiaohongshu: { entry: "components/xiaohongshu/xiaohongshu-app.tsx", css: ["xiaohongshu"], paths: ["", "清空小紅書內容", "下雨天的散步 1", "下雨天的散步 1/回覆", "下雨天的散步 1/分享", "附近", "發布", "訊息", "我的", "我的/收藏"] },
  story: { entry: "components/story/story-app.tsx", css: ["story"], paths: ["", "阿晴", "阿晴/頁面樣式", "阿晴/更多", "阿晴/更多/故事檔案", "阿晴/更多/故事檔案/他以為的", "阿晴/更多/故事檔案/世界狀態", "阿晴/更多/劇情設定", "阿晴/更多/劇情設定/寫法", "阿晴/更多/劇情設定/閱讀和語音", "阿晴/更多/劇情設定/輸入和小手機", "阿晴/更多/劇情設定/狀態列和小劇場", "阿晴/更多/劇情設定/進階", "阿晴/目錄", "阿晴/目錄/增加分線", "全部 12 本", "全部 12 本/破鏡重圓", "自己開一個"] },
  vnmode: { entry: "components/vn/vn-app.tsx", css: ["vn"], paths: ["", "設定"] },
  mapmode: { entry: "components/map/map-app.tsx", css: [], paths: ["", "建立冒險世界", "冒險設定", "冒險設定/場景生成", "繼續冒險", "繼續冒險/開啟冒險工具欄", "繼續冒險/開啟冒險工具欄/狀態", "繼續冒險/開啟冒險工具欄/同伴", "繼續冒險/更多冒險操作", "繼續冒險/更多冒險操作/主題設定", "繼續冒險/更多冒險操作/存檔管理", "所有旅程", "所有旅程/刪除這個世界"] },
  // 共用元件展示頁：改共用樣式先看這一頁
  gallery: { entry: "components/dev/ui-gallery.tsx", css: [], paths: ["", "確認彈窗", "危險彈窗", "表單彈窗", "底部面板", "一筆資料 的選單"] },
  worldbuilder: { entry: "components/world-builder/WorldBuilder.tsx", css: ["world-builder"], paths: ["", "匯入模型", "生成模型", "生成模型/角色化身", "儲存場景", "載入場景"] },
  qa: { entry: "components/phone-qa-app.tsx", css: ["qa"], paths: ["", "連線倉庫", "呼叫記錄", "對話記錄", "對話記錄/工坊設定"] },
  resource_hub: { entry: "components/resource-hub/resource-hub-app.tsx", css: [], paths: ["", "資料夾與設定", "資料夾與設定/預設 3 個物件", "資料夾與設定/預設 3 個物件/我的貨攤", "資料夾與設定/預設 3 個物件/分享的資源 0", "資料夾與設定/世界書 2 個物件", "資料夾與設定/倉庫設定"] },
  realitybridge: { entry: "components/reality-bridge-app.tsx", css: ["reality-bridge"], paths: ["", "新建聯動", "新建聯動/下一步", "橋接設定", "主動查詢", "主動查詢/螢幕速聊"] },
  mixology: { entry: "components/mixology/mixology-app.tsx", css: ["mixology"], paths: ["", "更多", "更多/我 創作者資料", "更多/聯結器", "改名：我的特調", "我的配方", "我的配方/開始對局", "酒材", "酒材/@作者 線上酒材1", "配方", "酒櫃", "對局"] },
  hotnews: { entry: "components/hotnews/hot-news-app.tsx", css: ["hot-news"], paths: [""] },
  threads: { entry: "components/threads/threads-app.tsx", css: ["threads"], paths: [""] },
  realworld: { entry: "components/real-world/real-world-app.tsx", css: ["real-world"], paths: ["", "我們在哪裡", "我們在哪裡/阿晴", "天氣", "天氣/天氣", "時間與節日", "進階"] },
  letters: { entry: "components/letters/letters-app.tsx", css: ["letters"], paths: ["", "信箱", "信箱/刪除這封信", "信箱/很長名字的角色小姐 寄給我", "寫一封信"] },
  strategy: { entry: "components/strategy/strategy-app.tsx", css: ["strategy"], paths: ["", "更多", "更多/開新的一局", "更多/開新的一局/02 遊戲世界", "更多/所有的局", "更多/所有的局/刪除這局", "更多/所有的局/晴 阿晴・出題", "自己回答", "自己回答/他以為的"] },
  dreams: { entry: "components/dreams/dreams-app.tsx", css: ["dreams"], paths: ["", "寫一場夢", "凌晨", "凌晨/跳過"] },
  theme: { entry: "components/phone-theme-app.tsx", css: ["theme-pack"], paths: ["", "Float 桌面裝扮", "主題色", "主題色/標題欄", "桌布", "圖示", "狀態列", "文字與介面", "主題預設", "CSS 變數", "CSS 變數/載入方案"] },
  resources: { entry: "components/phone-resources-app.tsx", css: ["memory-rooms", "memory-settings"], paths: ["", "記憶庫", "記憶庫/更多", "記憶庫/更多/自動整理", "記憶庫/更多/記憶用的 API", "記憶庫/更多/哪些內容會記住", "漫卷資源", "漫卷資源/立繪", "漫卷資源/加入咖啡廳"] },
};
/** 空資料、大量資料時看哪些：剛打開的那一頁最容易壞 */
const SETS = { empty: [""], many: [""] };
const EXTRA = { many: { settings: ["記憶測驗", "角色顯示", "API 套用規則/為角色單獨設定"], letters: ["信箱", "寫一封信"], strategy: ["更多/所有的局", "更多/開新的一局"], xiaohongshu: ["我的", "訊息"], realworld: ["我們在哪裡"], story: ["自己開一個"] } };
/** 負責人指定不改的地方：量到只列出來，不算失敗 */
const KEEP_OUT = [/chat-input|composer-input|voice-bubble|call-screen|keyboard/, /\bdw-/];
/** 系統介面：同一種東西要長得一樣（跟 lib/home-glass.ts 的 SYSTEM_GLASS_APPS 一致，日曆有自己的版面不比） */
const SYSTEM = ["settings", "realworld", "characters", "theme", "resources"];
/** 負責人決定維持原色的淡色字（2027-01-01）：只有這幾個元件、不能比當時更淡。同一個 App 別的地方、別的元件太淡照樣算失敗；禁止再加 */
const SEEN = [
  ["letters", "button. < div.letters-tabs", 4.3], ["letters", "button. < div.letters-chars", 4.2], ["letters", "button. < div.letters-days", 4.4],
  ["resource_hub", "span.rh-folder-count < button.rh-folder", 4.3],
  ["xiaohongshu", "em.xhs-profile-gender.xhs-profile-gender--female < div.cp-xhs-profile-bio", 2.2], ["xiaohongshu", "button.cp-xhs-tab.is-active < nav.cp-xhs-tabbar.xhs-tabbar", 2.4],
  ["xiaohongshu", "button.xhs-empty-generate-btn < div.cp-xhs-status.cp-empty-copy", 2.9], ["xiaohongshu", "button.xhs-confirm-delete-btn < div.xhs-confirm-actions", 2.9],
  ["xiaohongshu", "button.xhs-load-comments-btn < div.cp-xhs-comment-list", 4.4], ["xiaohongshu", "button. < div.xhs-reply-target.xhs-detail-reply-target", 3.8],
  ["xiaohongshu", "button. < div.xhs-placeholder-actions", 2.6], ["xiaohongshu", "span.cp-xhs-thread-unread-badge < div.cp-xhs-thread-status", 3.8],
];
const seen = (app, hit) => hit.rule === "字太淡" && SEEN.some(([id, at, lowest]) => id === app && at === hit.at && parseFloat(hit.value) >= lowest - .1);
module.exports = { SYSTEM, APPS, SETS, EXTRA, KEEP_OUT, SEEN, seen };
