// 小卷的本機功能知識庫。
// 與聊天記錄分庫儲存，避免清空小卷會話時把功能認知一併刪掉；程式碼升級後按 revision
// 自動重新整理內建條目。即使 IndexedDB 不可用，也會回退到同一份內建知識。

const MASCOT_KNOWLEDGE_DB_NAME = "AiPhoneMascotKnowledgeDB";
const MASCOT_KNOWLEDGE_DB_VERSION = 1;
const MASCOT_KNOWLEDGE_STORE = "knowledge";
const OWNER_FEATURES_KEY = "owner-custom-features";

export type MascotFeatureKnowledgeEntry = {
    id: string;
    title: string;
    location: string;
    facts: string[];
};

type MascotFeatureKnowledgeRecord = {
    key: string;
    revision: string;
    updatedAt: string;
    entries: MascotFeatureKnowledgeEntry[];
};

const OWNER_FEATURES: MascotFeatureKnowledgeRecord = {
    key: OWNER_FEATURES_KEY,
    revision: "2026-09-22.1",
    updatedAt: "2026-09-22T00:00:00.000Z",
    entries: [
        {
            id: "theme-presets",
            title: "主題預設",
            location: "主題 App → 主題預設",
            facts: [
                "可以儲存當前主題為預設、切換預設和刪除預設。",
                "主題預設儲存當前外觀配置；桌布素材庫仍由使用者本機統一管理。",
            ],
        },
        {
            id: "api-bindings",
            title: "全域性與 APP 配置繫結",
            location: "設定 → 配置繫結 → 全域性APP繫結，或角色繫結 → APP",
            facts: [
                "呼叫優先順序固定為：角色繫結 ＞ APP繫結 ＞ 全域性繫結。",
                "APP 詳情只設置文本與生圖繫結，不顯示語音繫結；語音仍走角色或全域性配置。",
            ],
        },
        {
            id: "image-generation-character-identity",
            title: "生圖 API 預設與角色形象鎖定",
            location: "設定 → 影像生成 API",
            facts: [
                "OpenAI 相容配置可儲存、切換和刪除預設。",
                "每個角色可單獨填寫人物特徵提示詞、上傳參考圖，並移動方框選取臉部區域。",
                "參考圖可關閉但保留；預設開啟“非自拍照不使用參考圖”。NovelAI 會讀取人物特徵提示詞，但不使用參考圖。",
            ],
        },
        {
            id: "checkphone-batch",
            title: "查手機批次生成與新內容提醒",
            location: "查手機 → 右上角批次生成",
            facts: [
                "一次可選擇 1 到 4 個 APP，只調用一次文本 API，並把結果分別儲存到對應 APP。",
                "本輪生成出新內容的 APP 圖示右上角會顯示紅點，進入該 APP 後清除。",
            ],
        },
        {
            id: "chat-transfer",
            title: "單個會話聊天記錄匯入匯出",
            location: "私聊 → 右上角聊天資訊 → 匯出聊天記錄 / 匯入聊天記錄",
            facts: [
                "可以把當前私聊記錄匯出成檔案，也可以把相容檔案導回當前會話。",
                "這是會話級遷移，不等同於設定裡的整機備份。",
            ],
        },
        {
            id: "profile-avatar",
            title: "使用者資料頭像",
            location: "聊天 → 我的 → 點選主頁頭像，或設定 → 使用者資訊",
            facts: [
                "點選“我的”主頁頭像可以快速從相簿更換使用者資料頭像；使用者資訊編輯頁仍然可以更換頭像。",
                "主頁頭像、訊息列表上方頭像和朋友圈中的使用者頭像共用同一份資料，會一起更新。",
                "聊天氣泡內的使用者頭像是另一套系統，可由單獨會話頭像或全域性聊天頭像覆蓋，不會反向修改使用者資料頭像。",
            ],
        },
        {
            id: "chat-avatars",
            title: "私聊雙方頭像與角色自主換頭像",
            location: "私聊 → 右上角聊天資訊 → 設定頭像",
            facts: [
                "使用者可以分別直接更換“我的頭像”和對方角色頭像；“我的頭像”只屬於當前私聊，不會修改主頁資料、會話列表上方頭像或其他私聊。",
                "“我更換頭像後希望對方做出反應”預設開啟；開啟時只向角色寫入“使用者名稱字更新了頭像”這一句系統事件，關閉後不通知對方。",
                "使用者也可以在私聊傳送一張真實相簿圖片，並直接或暗示對方換頭像；角色按人設自主接受或拒絕，接受後系統自動把該圖片設為角色頭像。",
                "自動換頭像必須有實際圖片檔案；只有文字描述的“照片”卡片沒有圖片畫素，不能作為頭像。",
            ],
        },
        {
            id: "global-chat-info",
            title: "全域性聊天資訊",
            location: "聊天 → 我的 → 離線推送與定時訊息下方 → 全域性聊天資訊",
            facts: [
                "使用者頭像、聊天背景、聊天室 CSS 與傳入最近圖片數量對私聊和群聊通用；全域性狀態列只對私聊生效。",
                "優先順序為：單獨會話設定 ＞ 全域性聊天資訊；CSS 額外遵循：單獨會話 CSS ＞ 全域性聊天室 CSS ＞ 主頁外觀 CSS。",
                "全域性狀態列和全域性聊天室 CSS 可以從與單獨會話相同的資源方案中匯入。",
                "「聊天室自定義 CSS 樣式」下方有「全部角色恢復預設」：一鍵清空所有私聊和群聊的單獨 CSS（會先確認並顯示數量），全部回落到全域性聊天室 CSS；正在開啟的聊天室會立即生效。",
            ],
        },
        {
            id: "chat-sounds",
            title: "聊天提示音",
            location: "聊天 → 我的 → 全域性聊天資訊 → 提示音；私聊 → 右上角聊天資訊 → 角色專屬提示音",
            facts: [
                "有 5 種提示音：新訊息音效、傳送訊息音效、來電音效、致電音效、結束通話音效；每種開啟後會展開音訊來源設定，可上傳音訊檔案（存本機，8MB 以內）或填音訊 URL，並可試聽和清除。",
                "新訊息音效配置音訊後可點「測試彈窗」：模擬一條真實新訊息，彈出桌面通知橫幅並播放音效；全域性頁用最近活躍的會話來演示，角色專屬頁直接模擬該角色發來的訊息。",
                "私聊聊天資訊裡有「角色專屬提示音」：每種音效可選“跟隨全域性 / 專屬 / 關閉”三檔，專屬檔給該角色單獨配音訊，優先於全域性聊天資訊；專屬開啟但沒配音訊時沿用全域性音訊，關閉檔則該角色不播這個音。",
                "來電音效在來電等待接聽時迴圈播放（桌面來電橫幅和通話屏都會響）；致電音效在呼叫等待接通時迴圈；結束通話音效在通話結束、結束通話或拒接時播放一次。",
                "新訊息音效有兩個子開關：“即時聊天不通知”（正開啟該聊天時角色新訊息不響）和“多條訊息只通知1次”（同一角色連續多條訊息 10 秒內只響一次）；專屬檔裡未單獨設定的子開關繼承全域性。",
                "提示音對私聊和群聊通用（角色專屬目前只在私聊設定）；通話產生的系統訊息（如“發起了語音通話”）不會觸發新訊息音效。",
            ],
        },
        {
            id: "chat-unread",
            title: "私聊未讀紅點",
            location: "聊天會話列表",
            facts: [
                "角色產生新訊息且對應會話不在前臺時，會累加未讀數量並顯示紅點；進入會話後標記已讀。",
                "未讀紅點只出現在聊天 App 的會話列表裡；桌面聊天圖示右上角不顯示未讀紅點，這是使用者刻意的選擇，不要建議加回。",
            ],
        },
        {
            id: "story-tail-schemes",
            title: "劇情尾部方案（狀態列方案與小劇場方案）",
            location: "劇情 App → 右上角設定 → 劇情尾部",
            facts: [
                "每個角色可儲存多套「狀態列方案」和「小劇場方案」，各自由 輸出契約 + HTML 渲染 + 示例資料 組成，隨時切換當前啟用的一套。",
                "方案編輯器裡可以匯入匯出：匯出把該型別的全部方案存成一個 JSON 檔案；匯入支援匯出檔案、方案陣列或單個方案物件，方案會追加進列表（重名自動加序號），狀態列和小劇場的匯出檔案互導會被攔截。",
                "狀態列方案讓 AI 在 <story_status> 標籤裡輸出結構化資料（時間/地點/關係溫度等），內容預設進入下一輪上下文。",
                "小劇場方案讓 AI 在 <story_theater> 標籤裡寫一段不影響主線的加演短文，預設僅展示、不進入上下文。",
                "渲染畫布在沙盒 iframe 裡執行，通過 window.STORY_RAW 或 {{RAW}} 讀取輸出原文；小劇場額外有 window.THEATER_RAW。",
                "小卷可以通過「劇情方案套件」列出、讀取、建立、更新、刪除這些方案；線上聊天的狀態列走「線上聊天狀態列套件」，兩者不要混。",
            ],
        },
        {
            id: "meeting-invite-card",
            title: "邀請見面卡片 HTML 自定義",
            location: "聊天 → 我的 → 全域性聊天資訊 → 邀請見面卡片 CSS 樣式",
            facts: [
                "邀請見面卡片支援完整 HTML/CSS/JS，不只是 CSS；可編輯角色邀請觸發契約、輸出渲染和預覽示例資料。",
                "HTML 通過 window.STATUS_RAW 或 {{RAW}} 讀取邀請人、標題、說明和狀態；同意/拒絕按鈕必須分別使用 data-meeting-action=accept 與 data-meeting-action=decline 才能真實互動。",
                "小卷可通過「邀請見面卡片套件」讀取、寫入並彈窗預覽這份全域性私聊方案；儲存後所有私聊共用。",
            ],
        },
        {
            id: "story-custom-font",
            title: "劇情自定義字型",
            location: "劇情 App → 右上角設定 → 自定義字型",
            facts: [
                "可為當前劇情會話上傳 TTF、OTF、WOFF、WOFF2 字型檔案，也可填寫以 http/https 開頭的字型直鏈。",
                "字型會作用於劇情正文、目錄、設定和輸入區；遠端字型如果不允許跨域，瀏覽器會自動回退到預設劇情字型。",
            ],
        },
        {
            id: "appearance-icon-url",
            title: "外觀 App 圖示 URL",
            location: "外觀 App → Icons",
            facts: [
                "每個內建 App 與自定義 App 圖示下面都有獨立圖床 URL 輸入框，填寫直鏈後點“應用 URL”即可替換該圖示。",
                "也仍可直接點選圖示從相簿上傳；清空 URL 並應用或點圖示上的還原按鈕會恢復預設圖示。",
            ],
        },
        {
            id: "story-quick-input",
            title: "劇情快捷輸入面板",
            location: "劇情 App → 右上角設定 → 快捷輸入面板",
            facts: [
                "開啟後“續寫”右側出現“輸入”按鈕，點按可在輸入框上方展開/收起一條窄長的橫幅面板，選項過多時可左右滑動。",
                "點按面板選項會把該內容插入到輸入框游標處；插入後游標停在選項左邊、中間還是右邊，可以在設定裡選擇（“中間”適合成對引號，游標落在引號正中）。",
                "預設選項為 “” 「」 ，？ ……，使用者可以在設定裡自定義增刪選項。",
                "設定儲存在當前角色的劇情會話裡，每個角色獨立。",
            ],
        },
        {
            id: "backup-image-range",
            title: "備份動態圖片時間範圍",
            location: "設定 → 資料管理 → 動態圖片備份範圍",
            facts: [
                "本地匯出可選擇全部、最近 7 天或最近 3 天的聊天與朋友圈動態圖片。",
                "使用者/角色頭像、主題圖片、圖示和桌布不受時間範圍限制，會完整保留。",
            ],
        },
    ],
};

function openKnowledgeDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(MASCOT_KNOWLEDGE_DB_NAME, MASCOT_KNOWLEDGE_DB_VERSION);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(MASCOT_KNOWLEDGE_STORE)) {
                request.result.createObjectStore(MASCOT_KNOWLEDGE_STORE, { keyPath: "key" });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("小卷功能知識庫開啟失敗"));
    });
}

async function readKnowledgeRecord(db: IDBDatabase): Promise<MascotFeatureKnowledgeRecord | null> {
    return new Promise(resolve => {
        const tx = db.transaction(MASCOT_KNOWLEDGE_STORE, "readonly");
        const request = tx.objectStore(MASCOT_KNOWLEDGE_STORE).get(OWNER_FEATURES_KEY);
        request.onsuccess = () => resolve((request.result as MascotFeatureKnowledgeRecord | undefined) || null);
        request.onerror = () => resolve(null);
    });
}

async function writeKnowledgeRecord(db: IDBDatabase, record: MascotFeatureKnowledgeRecord): Promise<void> {
    return new Promise(resolve => {
        const tx = db.transaction(MASCOT_KNOWLEDGE_STORE, "readwrite");
        tx.objectStore(MASCOT_KNOWLEDGE_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
    });
}

function formatFeatureKnowledge(record: MascotFeatureKnowledgeRecord): string {
    const lines = record.entries.flatMap(entry => [
        `【${entry.title}】位置：${entry.location}`,
        ...entry.facts.map(fact => `- ${fact}`),
    ]);
    return [
        "===== 當前機型功能知識（本機資料庫） =====",
        "以下是本分支已經實現的功能。使用者詢問位置、用法或是否支援時，以這裡為準。",
        "知道功能存在不等於你能直接操作：只有當前工具列表提供對應動作時才可以替使用者執行，否則應說明路徑，讓使用者手動操作。",
        ...lines,
    ].join("\n");
}

export async function loadMascotFeatureKnowledgePrompt(): Promise<string> {
    if (typeof indexedDB === "undefined") return formatFeatureKnowledge(OWNER_FEATURES);
    try {
        const db = await openKnowledgeDb();
        let record = await readKnowledgeRecord(db);
        if (!record || record.revision !== OWNER_FEATURES.revision) {
            record = OWNER_FEATURES;
            await writeKnowledgeRecord(db, record);
        }
        db.close();
        return formatFeatureKnowledge(record);
    } catch {
        return formatFeatureKnowledge(OWNER_FEATURES);
    }
}
