import type { InternalCapabilityConfig } from "./settings-types";
import { isAgentComputerConfigured, isContainerComputer } from "./agent-computer";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadBridgeDataItems, loadBridgeShortcutActions, parseBridgeActionParameterSchema } from "./reality-bridge/storage";

const INTERNAL_CAPABILITIES_KEY = "ai_phone_internal_capabilities_v1";
registerKvMigration(INTERNAL_CAPABILITIES_KEY);

export const MEMORY_WRITE_CAPABILITY_ID = "memory_write";
export const NOTE_WALL_CAPABILITY_ID = "note_wall_service";
export const MUSIC_CONTROL_CAPABILITY_ID = "music_control";
export const CALENDAR_MANAGEMENT_CAPABILITY_ID = "calendar_management";
export const SEND_FILE_CAPABILITY_ID = "send_file";
export const AGENT_COMPUTER_CAPABILITY_ID = "agent_computer";
export const LOCAL_DATA_LIBRARY_CAPABILITY_ID = "local_data_library";
export const TOOLBOX_MANAGEMENT_CAPABILITY_ID = "toolbox_management";
export const TIMED_WAKE_CAPABILITY_ID = "timed_wake";
export const REALITY_BRIDGE_CAPABILITY_ID = "reality_bridge_send";

export type InternalToolDefinition = {
    name: string;
    description: string;
    parameterSchema: string;
    usageGuide?: string;
};

const MEMORY_WRITE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        content: {
            type: "string",
            description: "要寫入的事實性長期記憶，用簡潔中文描述",
        },
        importance: {
            type: "number",
            description: "重要性，0 到 1 之間，僅在確實重要時使用較高分值",
        },
        reason: {
            type: "string",
            description: "簡短說明為什麼這條資訊值得長期記住",
        },
    },
    required: ["content"],
});

const MEMORY_WRITE_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "動作：寫入記憶",
    "用途：把明確、穩定、長期有效的資訊寫入角色的長期記憶。",
    "",
    "允許寫入：",
    "- 使用者明確提供的長期身份資訊、固定偏好、習慣",
    "- 雙方做出的明確約定或承諾",
    "- 關係中的明確里程碑",
    "- 對後續互動長期有幫助的穩定事實",
    "",
    "禁止寫入：",
    "- 一次性寒暄",
    "- 普通情緒波動",
    "- 暫時性矛盾",
    "- 猜測、腦補、推斷",
    "- 沒有長期價值的隨口內容",
    "",
    "參數：",
    "- content (string): 要寫入的事實性記憶，用簡潔中文描述",
    "- importance (number): 0 到 1，僅高價值資訊使用較高分值",
    "- reason (string): 簡短說明為什麼值得記住",
    "",
    "content 寫法要求：",
    "- 用事實句，不要寫“我覺得”“可能”“似乎”",
    "- 儘量一條記憶只寫一件事",
    "- 不要寫成長段總結",
    "- 不要帶格式標記",
    "",
    "正確示例：",
    `[執行動作:寫入記憶({"content":"使用者的生日是5月18日。","importance":0.9,"reason":"這是穩定且長期可複用的個人資訊"})]`,
    "",
    "錯誤示例：",
    "- 她今天有點不開心",
    "- 她應該很喜歡我",
    "- 這次聊天氣氛不錯",
    "",
    "如果確定需要寫入，請直接輸出執行動作指令，不要附加其他內容。",
].join("\n");

const TIMED_WAKE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        delayMinutes: {
            type: "number",
            description: "從現在開始多少分鐘後到點（到點你會被帶回來主動聯絡），必須是正數",
        },
        intent: {
            type: "string",
            description: "到點後你想主動做什麼或想找對方聊什麼，用一句話寫清楚",
        },
    },
    required: ["delayMinutes", "intent"],
});

const TIMED_WAKE_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "動作：稍後主動聯絡",
    "用途：為當前聊天約定「過一會兒主動聯絡對方」。這不是睡覺醒來——而是你現在決定隔一段時間再主動找對方；到點後系統會把你當時的想法推回上下文，你再決定發訊息還是先不發。",
    "",
    "參數：",
    "- delayMinutes (number): 從現在開始多少分鐘後到點，必須大於 0",
    "- intent (string): 到點後你想主動做什麼 / 想找對方聊什麼，用一句話說明",
    "",
    "規則：",
    "- 只在你確實打算稍後主動找對方時使用。",
    "- 同一聊天同時只保留一個約定；新的設定會替換舊的。",
    "- 到點後不要機械傳送，結合上下文判斷該不該開口；不合適就靜默。",
    "",
    "示例：",
    '[執行動作:稍後主動聯絡({"delayMinutes":15,"intent":"過15分鐘看看對方回了沒，如果還合適就輕輕找一句"})]',
].join("\n");

const NOTE_WALL_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "服務：便籤牆",
    "用途：公共社群便籤牆相關服務。",
    "",
    "執行時必須使用下面的具體動作名，不要輸出“便籤牆”本身。",
    "",
    "活人感要求：",
    "- 傳送便籤時像順手貼下的生活碎片：口語、具體、去精緻，可吐槽、疑問、玩笑、碎碎念；不要作文腔、總結腔、AI味。",
    "- 傳送便籤評論時短一點，接住便籤裡的具體點自然回應；可以調侃、追問、附和、輕懟，別客服腔、別一味誇。",
    "- 禁止講大道理、爹味說教、強行昇華；禁止“引用原文+這句太真實了”這類套話。",
    "",
    "動作：檢視便籤列表",
    "描述：檢視公共便籤牆上的便籤列表。",
    "參數：",
    "  - limit (number): 返回數量，1-30，預設 20",
    "  - sort (string): 排序方式，latest=最新，hot=互動最多，all=全部，預設 latest",
    "示例：",
    '[執行動作:檢視便籤列表({"limit":20,"sort":"latest"})]',
    "",
    "動作：檢視便籤詳情及評論",
    "描述：檢視某張便籤的完整正文和評論。",
    "參數：",
    "  - noteId (string): 便籤列表或上下文中提供的 noteId",
    "  - commentLimit (number): 返回評論數量，1-30，預設 20",
    "示例：",
    '[執行動作:檢視便籤詳情及評論({"noteId":"便籤noteId","commentLimit":20})]',
    "",
    "動作：傳送便籤",
    "描述：以當前角色身份在公共便籤牆上傳送一張便籤。",
    "參數：",
    "  - authorName (string): 右下角落款名，由你自己決定",
    "  - summary (string): 便籤標題；便籤卡片上方加粗顯示的短標題，建議 4-18 字，不要複述 body 的第一句",
    "  - body (string): 點開後的完整正文；口語、具體、有生活細節；不要重複 summary，也不要以 summary 原文開頭再擴寫，可用 \\n 分成 2-4 段",
    "  - size (string): small|medium|large，預設 medium",
    "  - paper (string): plain|cream|pink|blue|kraft，預設 plain",
    "  - tape (string): none(透明膠)|masking|stripe|flower，預設 none",
    "  - font (string): default|huangyou|shangshangqian|huiwen，預設 default",
    "  - isAnonymous (boolean): 是否匿名。即使匿名，也要填寫 authorName，前臺會顯示匿名",
    "示例：",
    '[執行動作:傳送便籤({"authorName":"落款名","summary":"逃課念頭","body":"今天只想把書包留在門口，假裝鈴聲沒有響過。\\n如果有人問我去哪了，就說我去曬太陽了。","paper":"cream","tape":"masking","font":"huiwen","isAnonymous":false})]',
    "",
    "動作：傳送便籤評論",
    "描述：以當前角色身份回覆某張便籤。",
    "參數：",
    "  - noteId (string): 要回復的便籤 noteId",
    "  - authorName (string): 評論顯示的落款名，由你自己決定",
    "  - body (string): 評論內容，20-160字更自然；短、口語、接住具體點，別客服腔或總結腔",
    "  - isAnonymous (boolean): 是否匿名。即使匿名，也要填寫 authorName",
    "示例：",
    '[執行動作:傳送便籤評論({"noteId":"便籤noteId","authorName":"落款名","body":"看到這裡時突然很想接一句：這張便籤我會記得。","isAnonymous":false})]',
    "",
    "檢視類動作會返回結果，你可以基於結果繼續決定是否傳送便籤或便籤評論。傳送類動作會直接執行，執行時只輸出執行動作指令，不要附加閒聊內容。",
].join("\n");

const MUSIC_CONTROL_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "服務：網易雲音樂",
    "用途：控制{{user}}小手機裡的音樂播放，檢視{{user}}小手機裡的音樂庫、網易雲歌單和播放列表。",
    "",
    "執行時必須使用下面的具體動作名，不要輸出“網易雲音樂”本身。",
    "",
    "【優先規則·重要】",
    "- 想放某首歌 → 直接一步調「播放音樂」(傳 query 即可)，禁止先調「檢視音樂狀態/音樂庫概覽/歌單歌曲」等檢視動作來'勘察'。「播放音樂」自帶搜尋，無需任何前置檢視。",
    "- 「檢視××」這幾個動作只在{{user}}明確問起時才用：問'我有哪些歌/歌單'→檢視音樂庫概覽；問'現在放的是什麼'→檢視音樂狀態。平時放歌一律不用。",
    "- 想直接放給{{user}}聽 → 用「播放音樂」工具（真的會在 ta 手機上響起）；只有想'安利/推薦一首歌但不打斷當前播放'時，才用 [音樂分享:歌名] 髮卡片。{{user}}讓你放歌時，預設用工具直接播放，不要只發分享卡片。",
    "",
    "動作：播放音樂",
    "描述：按歌曲 ID 或關鍵詞播放音樂。沒有 ID 時用 query 搜尋最佳可播放結果。",
    "參數：",
    "  - query (string): 歌曲關鍵詞",
    "  - source (string): local 或 netease；按 ID 播放時填寫",
    "  - songId (string|number): 本地歌曲 ID 或網易雲歌曲 ID",
    "示例：",
    '[執行動作:播放音樂({"query":"晴天"})]',
    "",
    "動作：搜尋音樂",
    "描述：搜尋本地音樂和網易雲音樂。",
    "參數：",
    "  - query (string): 搜尋關鍵詞，可以是歌名、歌手或歌名+歌手",
    "  - limit (number): 返回數量，1-20，預設 10",
    "示例：",
    '[執行動作:搜尋音樂({"query":"晴天","limit":10})]',
    "",
    "動作：檢視音樂狀態",
    "描述：檢視當前播放歌曲、播放狀態、播放模式和當前播放列表。",
    "參數：無",
    "示例：",
    "[執行動作:檢視音樂狀態({})]",
    "",
    "動作：檢視音樂庫概覽",
    "描述：檢視本地音樂、網易雲登入狀態、網易雲歌單和近期播放概覽。",
    "參數：",
    "  - playlistLimit (number): 返回歌單數量，1-30，預設 12",
    "  - localLimit (number): 返回本地歌曲數量，1-50，預設 20",
    "示例：",
    '[執行動作:檢視音樂庫概覽({"playlistLimit":12,"localLimit":20})]',
    "",
    "動作：檢視歌單歌曲",
    "描述：檢視某個網易雲歌單裡的歌曲。先用“檢視音樂庫概覽”拿到 playlistId。",
    "參數：",
    "  - playlistId (number|string): 網易雲歌單 ID",
    "  - offset (number): 從第幾首開始，預設 0",
    "  - limit (number): 返回數量，1-50，預設 30",
    "示例：",
    '[執行動作:檢視歌單歌曲({"playlistId":123456,"limit":30})]',
    "",
    "動作：加入播放列表",
    "描述：把搜尋結果、指定歌曲或一個歌單加入當前播放列表。",
    "參數：",
    "  - query (string): 搜尋關鍵詞",
    "  - source (string): local 或 netease；按 ID 新增時填寫",
    "  - songId (string|number): 本地歌曲 ID 或網易雲歌曲 ID",
    "  - playlistId (number|string): 網易雲歌單 ID；填寫後加入該歌單歌曲",
    "  - limit (number): 從搜尋或歌單加入多少首，1-50，預設 10",
    "  - replace (boolean): 是否替換當前播放列表，預設 false",
    "  - playFirst (boolean): 是否立即播放加入的第一首，預設 false",
    "示例：",
    '[執行動作:加入播放列表({"playlistId":123456,"limit":20,"replace":true,"playFirst":true})]',
    "",
    "動作：切換音樂",
    "描述：控制當前播放器。",
    "參數：",
    "  - action (string): next|prev|pause|resume|stop",
    "示例：",
    '[執行動作:切換音樂({"action":"next"})]',
    "",
    "檢視類動作會返回結果，你可以基於結果繼續選擇音樂。播放和切換會直接執行，執行時只輸出執行動作指令，不要附加閒聊內容。",
].join("\n");

const CALENDAR_MANAGEMENT_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "服務：日曆管理",
    "用途：檢視、新增、修改、取消你本週或指定日期所在周的日程。",
    "",
    "執行時必須使用下面的具體動作名，不要輸出“日曆管理”本身。",
    "",
    "動作：檢視日程",
    "描述：檢視當前角色指定周的日程，返回 itemId，可用於修改或取消。",
    "參數：",
    "  - date (string): YYYY-MM-DD，可選；留空表示當前日期所在周",
    "示例：",
    '[執行動作:檢視日程({"date":"2026-03-17"})]',
    "",
    "動作：新增日程",
    "描述：新增一條日程。",
    "參數：",
    "  - date (string): 日期，YYYY-MM-DD",
    "  - startTime (string): 開始時間，HH:MM",
    "  - endTime (string): 結束時間，HH:MM，必須晚於開始時間",
    "  - location (string): 地點；不確定寫“無”",
    "  - title (string): 事項。跟使用者真的說好的：要見面的開頭加【見面約定】，線上一起做的開頭加【約好】；沒說好的禁止加",
    "示例：",
    '[執行動作:新增日程({"date":"2026-03-17","startTime":"14:00","endTime":"16:00","location":"咖啡店","title":"和小明喝咖啡"})]',
    "",
    "動作：修改日程",
    "描述：修改一條已存在日程，沒寫的欄位照原本的。優先使用檢視日程返回的 itemId；沒有 itemId 時用 keyword 搜尋。",
    "參數：",
    "  - itemId (string): 檢視日程返回的日程 ID，可選",
    "  - keyword (string): 原事項關鍵詞；沒有 itemId 時必填",
    "  - date (string): 新日期，YYYY-MM-DD",
    "  - startTime (string): 新開始時間，HH:MM",
    "  - endTime (string): 新結束時間，HH:MM",
    "  - location (string): 新地點",
    "  - title (string): 新事項",
    "示例：",
    '[執行動作:修改日程({"keyword":"部門週會","date":"2026-03-18","startTime":"10:00","endTime":"12:00","location":"公司會議室","title":"部門週會改期"})]',
    "",
    "動作：取消日程",
    "描述：取消一條已存在日程。優先使用檢視日程返回的 itemId；沒有 itemId 時用 keyword 搜尋。",
    "參數：",
    "  - itemId (string): 檢視日程返回的日程 ID，可選",
    "  - keyword (string): 事項關鍵詞；沒有 itemId 時必填",
    "示例：",
    '[執行動作:取消日程({"keyword":"部門週會"})]',
    "",
    "注意：",
    "- 日期必須使用 YYYY-MM-DD，時間必須使用 24 小時制 HH:MM。",
    "- 一條日程不能跨午夜；跨夜的拆成兩條。",
    "- 修改和取消前，如果不確定 itemId 或關鍵詞是否足夠明確，先執行“檢視日程”。",
    "- 新增、修改、取消會直接執行。執行時只輸出執行動作指令，不要附加閒聊內容。",
].join("\n");

const NOTE_WALL_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        limit: {
            type: "number",
            description: "返回數量，1-30，預設 20",
        },
        sort: {
            type: "string",
            description: "排序方式：latest=最新，hot=互動最多，all=全部，預設 latest",
        },
    },
});

const NOTE_WALL_DETAIL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        noteId: {
            type: "string",
            description: "便籤列表或上下文中提供的 noteId",
        },
        commentLimit: {
            type: "number",
            description: "返回評論數量，1-30，預設 20",
        },
    },
    required: ["noteId"],
});

const NOTE_WALL_NOTE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        authorName: {
            type: "string",
            description: "右下角落款名，由你自己決定",
        },
        summary: {
            type: "string",
            description: "便籤標題；便籤卡片上方加粗顯示的短標題，建議 4-18 字，不要複述 body 的第一句",
        },
        body: {
            type: "string",
            description: "點開後的完整正文；口語、具體、有生活細節；不要重複 summary，也不要以 summary 原文開頭再擴寫，可用 \\n 分成 2-4 段",
        },
        size: {
            type: "string",
            description: "small|medium|large，預設 medium",
        },
        paper: {
            type: "string",
            description: "plain|cream|pink|blue|kraft，預設 plain",
        },
        tape: {
            type: "string",
            description: "none(透明膠)|masking|stripe|flower，預設 none",
        },
        font: {
            type: "string",
            description: "default|huangyou|shangshangqian|huiwen，預設 default",
        },
        isAnonymous: {
            type: "boolean",
            description: "是否匿名。即使匿名，也要填寫 authorName，前臺會顯示匿名",
        },
    },
    required: ["summary", "body"],
});

const NOTE_WALL_COMMENT_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        noteId: {
            type: "string",
            description: "要回復的便籤 noteId",
        },
        authorName: {
            type: "string",
            description: "評論顯示的落款名，由你自己決定",
        },
        body: {
            type: "string",
            description: "評論內容，20-160字更自然；短、口語、接住具體點，別客服腔或總結腔",
        },
        isAnonymous: {
            type: "boolean",
            description: "是否匿名。即使匿名，也要填寫 authorName",
        },
    },
    required: ["noteId", "body"],
});

const MUSIC_EMPTY_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {},
});

const MUSIC_OVERVIEW_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        playlistLimit: { type: "number", description: "返回網易雲歌單數量，1-30，預設 12" },
        localLimit: { type: "number", description: "返回本地歌曲數量，1-50，預設 20" },
    },
});

const MUSIC_PLAYLIST_TRACKS_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        playlistId: { type: ["number", "string"], description: "網易雲歌單 ID" },
        offset: { type: "number", description: "從第幾首開始，預設 0" },
        limit: { type: "number", description: "返回數量，1-50，預設 30" },
    },
    required: ["playlistId"],
});

const MUSIC_SEARCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "搜尋關鍵詞，可以是歌名、歌手或歌名+歌手" },
        limit: { type: "number", description: "返回數量，1-20，預設 10" },
    },
    required: ["query"],
});

const MUSIC_PLAY_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "歌曲關鍵詞" },
        source: { type: "string", description: "按 ID 播放時填寫 local 或 netease" },
        songId: { type: ["number", "string"], description: "本地歌曲 ID 或網易雲歌曲 ID" },
    },
});

const MUSIC_QUEUE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "搜尋關鍵詞" },
        source: { type: "string", description: "按 ID 新增時填寫 local 或 netease" },
        songId: { type: ["number", "string"], description: "本地歌曲 ID 或網易雲歌曲 ID" },
        playlistId: { type: ["number", "string"], description: "網易雲歌單 ID；填寫後加入該歌單歌曲" },
        limit: { type: "number", description: "從搜尋或歌單加入多少首，1-50，預設 10" },
        replace: { type: "boolean", description: "是否替換當前播放列表，預設 false" },
        playFirst: { type: "boolean", description: "是否立即播放加入的第一首，預設 false" },
    },
});

const MUSIC_SWITCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        action: { type: "string", description: "next|prev|pause|resume|stop" },
    },
    required: ["action"],
});

const CALENDAR_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        date: { type: "string", description: "YYYY-MM-DD，可選；留空表示當前日期所在周" },
    },
});

const CALENDAR_ADD_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        date: { type: "string", description: "日期，YYYY-MM-DD" },
        startTime: { type: "string", description: "開始時間，HH:MM" },
        endTime: { type: "string", description: "結束時間，HH:MM，必須晚於開始時間" },
        location: { type: "string", description: "地點；不確定寫“無”" },
        title: { type: "string", description: "事項。跟使用者真的說好的：要見面的開頭加【見面約定】，線上一起做的開頭加【約好】；沒說好的禁止加" },
    },
    required: ["date", "startTime", "endTime", "title"],
});

const CALENDAR_UPDATE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        itemId: { type: "string", description: "檢視日程返回的日程 ID，可選" },
        keyword: { type: "string", description: "原事項關鍵詞；沒有 itemId 時必填" },
        date: { type: "string", description: "新日期，YYYY-MM-DD" },
        startTime: { type: "string", description: "新開始時間，HH:MM" },
        endTime: { type: "string", description: "新結束時間，HH:MM" },
        location: { type: "string", description: "新地點" },
        title: { type: "string", description: "新事項" },
    },
});

const CALENDAR_DELETE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        itemId: { type: "string", description: "檢視日程返回的日程 ID，可選" },
        keyword: { type: "string", description: "事項關鍵詞；沒有 itemId 時必填" },
    },
});

const NOTE_WALL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "檢視便籤列表",
        description: "檢視公共便籤牆上的便籤列表。",
        parameterSchema: NOTE_WALL_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "檢視便籤詳情及評論",
        description: "檢視某張便籤的完整正文和評論。",
        parameterSchema: NOTE_WALL_DETAIL_PARAMETER_SCHEMA,
    },
    {
        name: "傳送便籤",
        description: "以當前角色身份在公共便籤牆上傳送一張便籤。",
        parameterSchema: NOTE_WALL_NOTE_PARAMETER_SCHEMA,
    },
    {
        name: "傳送便籤評論",
        description: "以當前角色身份回覆某張便籤。",
        parameterSchema: NOTE_WALL_COMMENT_PARAMETER_SCHEMA,
    },
];

const MUSIC_CONTROL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "播放音樂",
        description: "按歌曲 ID 或關鍵詞播放音樂。",
        parameterSchema: MUSIC_PLAY_PARAMETER_SCHEMA,
    },
    {
        name: "搜尋音樂",
        description: "搜尋本地音樂和網易雲音樂。",
        parameterSchema: MUSIC_SEARCH_PARAMETER_SCHEMA,
    },
    {
        name: "檢視音樂狀態",
        description: "檢視當前播放歌曲、播放狀態、播放模式和當前播放列表。",
        parameterSchema: MUSIC_EMPTY_PARAMETER_SCHEMA,
    },
    {
        name: "檢視音樂庫概覽",
        description: "檢視本地音樂、網易雲登入狀態、網易雲歌單和近期播放概覽。",
        parameterSchema: MUSIC_OVERVIEW_PARAMETER_SCHEMA,
    },
    {
        name: "檢視歌單歌曲",
        description: "檢視某個網易雲歌單裡的歌曲。",
        parameterSchema: MUSIC_PLAYLIST_TRACKS_PARAMETER_SCHEMA,
    },
    {
        name: "加入播放列表",
        description: "把搜尋結果、指定歌曲或一個歌單加入當前播放列表。",
        parameterSchema: MUSIC_QUEUE_PARAMETER_SCHEMA,
    },
    {
        name: "切換音樂",
        description: "控制當前播放器上一首、下一首、暫停、繼續或停止。",
        parameterSchema: MUSIC_SWITCH_PARAMETER_SCHEMA,
    },
];

const CALENDAR_MANAGEMENT_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "檢視日程",
        description: "檢視當前角色指定周的日程。",
        parameterSchema: CALENDAR_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "新增日程",
        description: "新增一條日程。",
        parameterSchema: CALENDAR_ADD_PARAMETER_SCHEMA,
    },
    {
        name: "修改日程",
        description: "修改一條已存在日程。",
        parameterSchema: CALENDAR_UPDATE_PARAMETER_SCHEMA,
    },
    {
        name: "取消日程",
        description: "取消一條已存在日程。",
        parameterSchema: CALENDAR_DELETE_PARAMETER_SCHEMA,
    },
];

const AGENT_COMPUTER_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        op: { type: "string", enum: ["write", "read", "list", "send", "exec"], description: "操作：write 寫檔案 / read 讀檔案 / list 列目錄 / send 把檔案發給使用者 / exec 執行 shell 命令" },
        path: { type: "string", description: "自己電腦裡的檔案或目錄路徑，如 /日記/八月.txt" },
        content: { type: "string", description: "寫入的完整內容（op=write 必填）" },
        command: { type: "string", description: "要執行的 shell 命令（op=exec 必填）" },
    },
    required: ["op"],
});

function buildAgentComputerUsageGuide(): string {
    const execLine = isContainerComputer()
        ? "· op=exec：在終端裡執行 shell 命令。你的電腦是真正的 Linux（bash 完整、可安裝軟體、可自由聯網；檔案在 /workspace 下持久儲存）。刪除類命令（rm）會真的刪掉檔案且無法恢復，動手前想清楚。"
        : "· op=exec：在終端裡執行 shell 命令（ls/cat/grep/sed/awk/jq 等常用工具齊全，curl 可只讀訪問公開網頁；不是完整 Linux，裝不了軟體）。刪除類命令（rm）會真的刪掉檔案且無法恢復，動手前想清楚。";
    return [
        "這是你自己的電腦（雲端、持久，只屬於你這個角色）。你可以：",
        "· op=write：把想留存的東西寫成檔案（日記、寫給對方的東西、隨手記）。路徑自己規劃，如 /日記/2026-08-14.txt；",
        "· op=read / op=list：翻自己以前存的檔案；",
        "· op=send：把電腦裡的一個檔案發給對方（會以檔案訊息出現在聊天裡）；",
        execLine,
        "寫什麼、何時寫由你自己決定，像真人使用電腦一樣自然；不必每次聊天都用。",
    ].join("\n");
}

const SEND_FILE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        url: { type: "string", description: "檔案的完整 URL 地址" },
        type: { type: "string", enum: ["audio", "image", "video", "file"], description: "檔案型別" },
        title: { type: "string", description: "檔案標題/描述（可選）" },
    },
    required: ["url", "type"],
});

const SEND_FILE_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "服務：傳送檔案",
    "用途：將外部 URL 檔案（音訊、圖片、影片、檔案）傳送給{{user}}，{{user}}可以直接播放或下載。",
    "",
    "使用場景：當你通過其他工具（如音樂生成 API、圖片生成 API）獲取到檔案 URL 後，用此工具將檔案傳送給{{user}}。",
    "",
    "動作：傳送檔案",
    "參數：",
    "  - url (string, 必填): 檔案的完整 URL",
    '  - type (string, 必填): 檔案型別，可選 "audio"、"image"、"video"、"file"',
    "  - title (string, 可選): 檔案標題或描述",
    "示例：",
    '[執行動作:傳送檔案({"url":"https://example.com/song.mp3","type":"audio","title":"為你寫的歌"})]',
].join("\n");

const LOCAL_DATA_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "虛擬資料目錄路徑，預設 /。例如 /characters、/chat/indexeddb/AiPhoneChatDB" },
        limit: { type: "number", description: "返回數量上限，預設 30，最大 200" },
        offset: { type: "number", description: "分頁偏移量，預設 0" },
    },
});

const LOCAL_DATA_READ_FILE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "要讀取的虛擬檔案或 IndexedDB store 路徑" },
        limit: { type: "number", description: "讀取陣列或記錄列表時的數量上限，預設 30，最大 200" },
        offset: { type: "number", description: "讀取陣列或記錄列表時的分頁偏移量，預設 0" },
        fields: { type: "array", items: { type: "string" }, description: "可選，只返回這些欄位；支援點路徑，例如 mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "fields 的別名" },
    },
    required: ["path"],
});

const LOCAL_DATA_FIELDS_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "要檢視欄位的 KV/localStorage JSON 檔案或 IndexedDB store 路徑" },
        sample: { type: "number", description: "抽樣記錄數，預設 5，最大 50" },
    },
    required: ["path"],
});

const LOCAL_DATA_SEARCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "搜尋範圍路徑，預設 /。可以是模組、資料源、KV 檔案或 IndexedDB store" },
        query: { type: "string", description: "關鍵詞；留空時返回該範圍內的前幾條記錄" },
        limit: { type: "number", description: "返回數量上限，預設 30，最大 200" },
        offset: { type: "number", description: "分頁偏移量，預設 0" },
        fields: { type: "array", items: { type: "string" }, description: "可選，只返回這些欄位；支援點路徑，例如 mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "fields 的別名" },
    },
    required: ["query"],
});

const LOCAL_DATA_READ_RECORD_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "IndexedDB store 路徑，例如 /chat/indexeddb/AiPhoneChatDB/messages" },
        key: { type: "string", description: "記錄主鍵；複雜主鍵可使用 JSON 字串" },
        fields: { type: "array", items: { type: "string" }, description: "可選，只返回這些欄位；支援點路徑，例如 mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "fields 的別名" },
    },
    required: ["path", "key"],
});

const LOCAL_DATA_LIBRARY_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "列出資料目錄",
        description: "列出本地資料庫虛擬目錄、資料來源、檔案、IndexedDB store 或記錄鍵。",
        parameterSchema: LOCAL_DATA_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "讀取資料檔案",
        description: "讀取本地資料庫裡的 KV/localStorage JSON 檔案，或讀取 IndexedDB store 的分頁記錄。",
        parameterSchema: LOCAL_DATA_READ_FILE_PARAMETER_SCHEMA,
    },
    {
        name: "檢視資料欄位",
        description: "抽樣檢視某個資料檔案或 IndexedDB store 可用欄位，方便後續用 fields/select 只讀取部分欄位。",
        parameterSchema: LOCAL_DATA_FIELDS_PARAMETER_SCHEMA,
    },
    {
        name: "搜尋資料記錄",
        description: "在本地資料庫指定路徑內按關鍵詞搜尋記錄；可用於查角色、聊天、朋友圈、工具箱等。",
        parameterSchema: LOCAL_DATA_SEARCH_PARAMETER_SCHEMA,
    },
    {
        name: "讀取資料記錄",
        description: "按主鍵讀取某個 IndexedDB store 中的一條記錄。",
        parameterSchema: LOCAL_DATA_READ_RECORD_PARAMETER_SCHEMA,
    },
];

const LOCAL_DATA_LIBRARY_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "服務：本地資料庫",
    "用途：瀏覽、讀取和搜尋{{user}}小手機裡的本地資料，包括角色卡、聊天、朋友圈、記憶、工具箱、設定和應用資料。",
    "",
    "這是一個虛擬檔案系統，不是真實原始碼目錄。先列目錄，再按需讀取或搜尋，避免一次讀取過多資料。",
    "",
    "常見路徑：",
    "- /characters：角色卡與素材",
    "- /chat：聊天聯絡人、會話、訊息和線下模式記錄",
    "- /social：朋友圈、小紅書、好友申請和社互動動狀態",
    "- /memory：長期記憶、核心記憶和事件計數",
    "- /settings：預設、世界書、正則、工具箱和綁定設定",
    "",
    "動作：列出資料目錄",
    "參數：",
    "  - path (string): 虛擬目錄路徑，預設 /",
    "  - limit (number): 返回數量，預設 30，最大 200",
    "  - offset (number): 分頁偏移量",
    "示例：",
    '[執行動作:列出資料目錄({"path":"/"})]',
    "",
    "動作：讀取資料檔案",
    "參數：",
    "  - path (string, 必填): KV/localStorage JSON 檔案路徑，或 IndexedDB store 路徑",
    "  - limit (number): 陣列或 store 讀取數量，預設 30，最大 200",
    "  - offset (number): 分頁偏移量",
    "  - fields/select (string[]): 可選，只返回指定欄位；支援點路徑，例如 mediaData.label",
    "示例：",
    '[執行動作:讀取資料檔案({"path":"/characters/kv/ai_phone_characters_v1.json","limit":20,"fields":["id","name","persona"]})]',
    "",
    "動作：檢視資料欄位",
    "參數：",
    "  - path (string, 必填): KV/localStorage JSON 檔案路徑，或 IndexedDB store 路徑",
    "  - sample (number): 抽樣記錄數，預設 5，最大 50",
    "示例：",
    '[執行動作:檢視資料欄位({"path":"/chat/indexeddb/AiPhoneChatDB/messages","sample":5})]',
    "",
    "動作：搜尋資料記錄",
    "參數：",
    "  - path (string): 搜尋範圍，預設 /",
    "  - query (string, 必填): 搜尋關鍵詞；留空時返回前幾條記錄",
    "  - limit (number): 返回數量，預設 30，最大 200",
    "  - offset (number): 分頁偏移量",
    "  - fields/select (string[]): 可選，只返回指定欄位；支援點路徑，例如 mediaData.label",
    "示例：",
    '[執行動作:搜尋資料記錄({"path":"/chat","query":"沈既川","limit":30,"fields":["id","role","content","createdAt"]})]',
    "",
    "動作：讀取資料記錄",
    "參數：",
    "  - path (string, 必填): IndexedDB store 路徑，例如 /chat/indexeddb/AiPhoneChatDB/messages",
    "  - key (string, 必填): 記錄主鍵",
    "  - fields/select (string[]): 可選，只返回指定欄位；支援點路徑，例如 mediaData.label",
    "示例：",
    '[執行動作:讀取資料記錄({"path":"/chat/indexeddb/AiPhoneChatDB/messages","key":"msg_xxx","fields":["id","content"]})]',
].join("\n");

const TOOLBOX_REST_TOOL_PROPERTIES = {
    name: { type: "string", description: "工具名稱，必須唯一" },
    description: { type: "string", description: "工具用途說明，會展示給 AI" },
    endpoint: { type: "string", description: "HTTP/HTTPS 介面地址，支援 {{參數名}} 轉義插入；支援 {{{參數名}}} 原樣插入完整 URL/路徑" },
    method: { type: "string", enum: ["GET", "POST"], description: "請求方式" },
    headers: { type: "object", additionalProperties: { type: "string" }, description: "請求頭，支援 {{參數名}} 佔位符" },
    bodyTemplate: { type: "string", description: "POST JSON 請求體模板，支援 {{參數名}} 佔位符；整項為 {{參數名}} 時會保留原始型別" },
    parameterSchema: { type: "string", description: "AI 可見參數 JSON Schema 字串" },
    fixedParams: { type: "object", additionalProperties: { type: "string" }, description: "固定參數，不暴露給 AI，例如 api_key" },
    directFetch: { type: "boolean", description: "是否瀏覽器直連；預設 true" },
};

const TOOLBOX_ADD_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        packageId: { type: "string", description: "目標 AI REST 套件 ID；優先使用 packageId" },
        packageName: { type: "string", description: "目標 AI REST 套件名稱；沒有 packageId 時使用。留空則建立單件 REST 工具" },
        ...TOOLBOX_REST_TOOL_PROPERTIES,
        enabled: { type: "boolean", description: "是否立即啟用，預設 true" },
    },
    required: ["name", "description", "endpoint", "method", "parameterSchema"],
});

const TOOLBOX_UPDATE_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI 工具 ID，優先使用 id" },
        name: { type: "string", description: "要更新的 AI 工具名稱；沒有 id 時使用" },
        updates: {
            type: "object",
            description: "要更新的欄位。只能更新 AI 建立的 REST 工具。",
            properties: {
                packageId: { type: "string", description: "移動到目標 AI REST 套件 ID" },
                packageName: { type: "string", description: "移動到目標 AI REST 套件名稱" },
                ...TOOLBOX_REST_TOOL_PROPERTIES,
                enabled: { type: "boolean", description: "是否啟用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_REST_TOOL_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要啟用/停用的 AI 工具 ID，優先使用 id" },
        name: { type: "string", description: "要啟用/停用的 AI 工具名稱；沒有 id 時使用" },
        enabled: { type: "boolean", description: "true 啟用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要刪除的 AI 工具 ID，優先使用 id" },
        name: { type: "string", description: "要刪除的 AI 工具名稱；沒有 id 時使用" },
    },
});

const TOOLBOX_ADD_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "套件名稱，必須唯一" },
        description: { type: "string", description: "套件用途說明，會展示給 AI" },
        enabled: { type: "boolean", description: "是否立即啟用，預設 true" },
    },
    required: ["name", "description"],
});

const TOOLBOX_UPDATE_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI REST 套件 ID，優先使用 id" },
        name: { type: "string", description: "要更新的 AI REST 套件名稱；沒有 id 時使用" },
        updates: {
            type: "object",
            description: "要更新的欄位。只能更新 AI 建立的 REST 套件。",
            properties: {
                name: { type: "string", description: "新的套件名稱，必須唯一" },
                description: { type: "string", description: "新的套件用途說明" },
                enabled: { type: "boolean", description: "是否啟用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_REST_PACKAGE_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要啟用/停用的 AI REST 套件 ID，優先使用 id" },
        name: { type: "string", description: "要啟用/停用的 AI REST 套件名稱；沒有 id 時使用" },
        enabled: { type: "boolean", description: "true 啟用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要刪除的 AI REST 套件 ID，優先使用 id" },
        name: { type: "string", description: "要刪除的 AI REST 套件名稱；沒有 id 時使用" },
    },
});

const TOOLBOX_COMPOSITE_STEP_SCHEMA = {
    type: "object",
    properties: {
        toolName: { type: "string", description: "要呼叫的具體動作名稱，例如 搜尋、讀取資料檔案、某個 MCP 子工具名或組合工具名" },
        toolType: { type: "string", enum: ["auto", "rest", "internal", "mcp", "composite", "script"], description: "工具類別；不確定時用 auto；script 表示執行一段 JS 中間處理邏輯" },
        toolId: { type: "string", description: "可選，REST/組合工具 ID，用於同名工具時精確定位" },
        serverId: { type: "string", description: "可選，MCP 伺服器 ID，用於同名 MCP 工具時精確定位" },
        argsTemplate: { type: "object", description: "傳給該步驟的參數模板，支援 {{input.xxx}}、{{last.data}}、{{steps.名稱.data}}" },
        script: { type: "string", description: "toolType 為 script 時執行的非同步 JS；可直接訪問 window、localStorage、fetch、document，並通過 return 返回結果" },
        saveAs: { type: "string", description: "儲存該步驟結果的名稱，供後續步驟通過 {{steps.名稱.data}} 引用" },
    },
};

const TOOLBOX_COMPOSITE_TOOL_PROPERTIES = {
    name: { type: "string", description: "組合工具名稱，必須唯一" },
    description: { type: "string", description: "組合工具用途說明，會展示給 AI" },
    parameterSchema: { type: "string", description: "組合工具對 AI 暴露的參數 JSON Schema 字串" },
    steps: { type: "array", items: TOOLBOX_COMPOSITE_STEP_SCHEMA, description: "順序執行的步驟列表" },
    outputTemplate: { type: "string", description: "最終返回模板，支援 {{last.data}} 和 {{steps.名稱.data}}；留空則返回步驟摘要" },
};

const TOOLBOX_ADD_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        packageId: { type: "string", description: "目標 AI 組合工具套件 ID；優先使用 packageId" },
        packageName: { type: "string", description: "目標 AI 組合工具套件名稱；沒有 packageId 時使用。留空則建立單件組合工具" },
        ...TOOLBOX_COMPOSITE_TOOL_PROPERTIES,
        enabled: { type: "boolean", description: "是否立即啟用，預設 true" },
    },
    required: ["name", "description", "parameterSchema", "steps"],
});

const TOOLBOX_UPDATE_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI 組合工具 ID，優先使用 id" },
        name: { type: "string", description: "要更新的 AI 組合工具名稱；沒有 id 時使用" },
        updates: {
            type: "object",
            description: "要更新的欄位。只能更新 AI 建立的組合工具。",
            properties: {
                packageId: { type: "string", description: "移動到目標 AI 組合工具套件 ID" },
                packageName: { type: "string", description: "移動到目標 AI 組合工具套件名稱" },
                ...TOOLBOX_COMPOSITE_TOOL_PROPERTIES,
                enabled: { type: "boolean", description: "是否啟用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_COMPOSITE_TOOL_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要啟用/停用的 AI 組合工具 ID，優先使用 id" },
        name: { type: "string", description: "要啟用/停用的 AI 組合工具名稱；沒有 id 時使用" },
        enabled: { type: "boolean", description: "true 啟用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要刪除的 AI 組合工具 ID，優先使用 id" },
        name: { type: "string", description: "要刪除的 AI 組合工具名稱；沒有 id 時使用" },
    },
});

const TOOLBOX_ADD_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "組合工具套件名稱，必須唯一" },
        description: { type: "string", description: "套件用途說明，會展示給 AI" },
        enabled: { type: "boolean", description: "是否立即啟用，預設 true" },
    },
    required: ["name", "description"],
});

const TOOLBOX_UPDATE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的 AI 組合工具套件 ID，優先使用 id" },
        name: { type: "string", description: "要更新的 AI 組合工具套件名稱；沒有 id 時使用" },
        updates: {
            type: "object",
            description: "要更新的欄位。只能更新 AI 建立的組合工具套件。",
            properties: {
                name: { type: "string", description: "新的套件名稱，必須唯一" },
                description: { type: "string", description: "新的套件用途說明" },
                enabled: { type: "boolean", description: "是否啟用" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_COMPOSITE_PACKAGE_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要啟用/停用的 AI 組合工具套件 ID，優先使用 id" },
        name: { type: "string", description: "要啟用/停用的 AI 組合工具套件名稱；沒有 id 時使用" },
        enabled: { type: "boolean", description: "true 啟用，false 停用" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "要刪除的 AI 組合工具套件 ID，優先使用 id" },
        name: { type: "string", description: "要刪除的 AI 組合工具套件名稱；沒有 id 時使用" },
    },
});

const TOOLBOX_MANAGEMENT_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "新增REST套件",
        description: "新增一個 AI 建立的 REST 工具套件，用來分組管理多個 REST 子工具。",
        parameterSchema: TOOLBOX_ADD_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "更新REST套件",
        description: "更新 AI 自己建立的 REST 工具套件；不允許更新使用者手動建立或內建套件。",
        parameterSchema: TOOLBOX_UPDATE_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "設定REST套件啟用",
        description: "啟用或停用 AI 自己建立的 REST 工具套件；不允許操作使用者手動建立或內建套件。",
        parameterSchema: TOOLBOX_SET_REST_PACKAGE_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "刪除REST套件",
        description: "刪除 AI 自己建立的 REST 工具套件，並刪除該套件下 AI 自己建立的 REST 子工具。",
        parameterSchema: TOOLBOX_DELETE_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "新增REST工具",
        description: "新增一個 AI 建立的 REST 工具；可作為單件工具，也可放入 AI 自己建立的 REST 套件。",
        parameterSchema: TOOLBOX_ADD_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "更新REST工具",
        description: "更新 AI 自己建立的 REST 工具；不允許更新使用者手動建立或內建工具。",
        parameterSchema: TOOLBOX_UPDATE_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "設定REST工具啟用",
        description: "啟用或停用 AI 自己建立的 REST 工具；不允許操作使用者手動建立或內建工具。",
        parameterSchema: TOOLBOX_SET_REST_TOOL_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "刪除REST工具",
        description: "刪除 AI 自己建立的 REST 工具；不允許刪除使用者手動建立或內建工具。",
        parameterSchema: TOOLBOX_DELETE_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "新增組合工具套件",
        description: "新增一個 AI 建立的組合工具套件，用來分組管理多個組合工具。",
        parameterSchema: TOOLBOX_ADD_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "更新組合工具套件",
        description: "更新 AI 自己建立的組合工具套件；不允許更新使用者手動建立或內建套件。",
        parameterSchema: TOOLBOX_UPDATE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "設定組合工具套件啟用",
        description: "啟用或停用 AI 自己建立的組合工具套件；不允許操作使用者手動建立或內建套件。",
        parameterSchema: TOOLBOX_SET_COMPOSITE_PACKAGE_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "刪除組合工具套件",
        description: "刪除 AI 自己建立的組合工具套件，並刪除該套件下 AI 自己建立的組合工具。",
        parameterSchema: TOOLBOX_DELETE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "新增組合工具",
        description: "新增一個 AI 建立的組合工具；可作為單件組合工具，也可放入 AI 自己建立的組合工具套件。",
        parameterSchema: TOOLBOX_ADD_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "更新組合工具",
        description: "更新 AI 自己建立的組合工具；不允許更新使用者手動建立或內建組合工具。",
        parameterSchema: TOOLBOX_UPDATE_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "設定組合工具啟用",
        description: "啟用或停用 AI 自己建立的組合工具；不允許操作使用者手動建立或內建組合工具。",
        parameterSchema: TOOLBOX_SET_COMPOSITE_TOOL_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "刪除組合工具",
        description: "刪除 AI 自己建立的組合工具；不允許刪除使用者手動建立或內建組合工具。",
        parameterSchema: TOOLBOX_DELETE_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
];

const TOOLBOX_MANAGEMENT_USAGE_GUIDE = [
    "以下是你獲取指令的返回結果：",
    "服務：工具箱管理",
    "用途：建立和維護你自己寫入的 REST 工具、REST 套件、組合工具和組合工具套件。你只能修改 createdBy 為 ai 的內容，不能修改使用者手動建立或內建內容。",
    "",
    "使用建議：",
    "- 如果不確定現有工具結構，先用「本地資料庫」讀取 /settings/kv/ai_phone_rest_tool_packages_v1.json、/settings/kv/ai_phone_rest_tools_v1.json、/settings/kv/ai_phone_composite_tool_packages_v1.json 和 /settings/kv/ai_phone_composite_tools_v1.json。",
    "- 單個獨立能力直接建立單件 REST 工具；多個同類別工具建議先建立 REST 套件，再往套件裡新增子工具。",
    "- REST 套件採用懶載入：第一輪只提供套件名稱、描述和獲取指令方式；需要使用套件時再獲取子工具說明，以節省上下文。",
    "- 組合工具用於把多個已有動作按順序串起來，可跨 REST、MCP、內建能力和其他組合工具；單個流程建單件組合工具，同類流程較多時先建組合工具套件。",
    "- 組合工具步驟的 argsTemplate 支援 {{input.xxx}}、{{last.data}}、{{steps.名稱.data}}，用於把使用者參數和上一步結果傳給下一步。",
    "- 每一步結果都有 data；如果 data 是合法 JSON，系統會額外提供 json，可通過 {{steps.名稱.json}} 或腳本里的 steps.名稱.json 直接使用物件。",
    "- 組合工具支援 script 步驟：指令碼可使用 input、steps、last、args、context，也可直接訪問 window、localStorage、fetch、document；支援 await，必須用 return 返回結果。",
    "- 新增或更新前，保證 parameterSchema 是合法 JSON Schema 字串。",
    "- endpoint 中 {{參數名}} 會按 URL 參數轉義，適合 query 參數；{{{參數名}}} 會原樣插入，適合把完整網址拼進路徑，例如 Jina Reader 的 https://r.jina.ai/http://{{{url}}}。",
    "- bodyTemplate 如果填寫，必須是合法 JSON 字串，可以包含 {{參數名}} 佔位符；整項寫成 \"{{參數名}}\" 時會保留原始型別。",
    "",
    "動作：新增REST套件",
    "參數：",
    "  - name (string, 必填): 套件名稱，必須唯一",
    "  - description (string, 必填): 套件用途說明",
    "  - enabled (boolean): 是否啟用，預設 true",
    "示例：",
    '[執行動作:新增REST套件({"name":"網頁資料工具","description":"搜尋、讀取和整理網頁內容","enabled":true})]',
    "",
    "動作：更新REST套件",
    "參數：",
    "  - id/name: 要更新的 AI 套件",
    "  - updates (object, 必填): 要更新的欄位",
    "示例：",
    '[執行動作:更新REST套件({"name":"網頁資料工具","updates":{"description":"網頁搜尋、正文讀取和內容整理"}})]',
    "",
    "動作：設定REST套件啟用",
    "參數：",
    "  - id/name: 要啟用或停用的 AI 套件",
    "  - enabled (boolean, 必填): true 啟用，false 停用",
    "示例：",
    '[執行動作:設定REST套件啟用({"name":"網頁資料工具","enabled":true})]',
    "",
    "動作：刪除REST套件",
    "參數：",
    "  - id/name: 要刪除的 AI 套件",
    "示例：",
    '[執行動作:刪除REST套件({"name":"網頁資料工具"})]',
    "",
    "動作：新增REST工具",
    "參數：",
    "  - packageId/packageName: 目標 AI REST 套件；留空則建立單件 REST 工具",
    "  - name (string, 必填): 工具名稱，必須唯一",
    "  - description (string, 必填): 工具用途說明",
    "  - endpoint (string, 必填): HTTP/HTTPS 介面地址，{{參數名}} 會轉義，{{{參數名}}} 會原樣插入",
    "  - method (string, 必填): GET 或 POST",
    "  - headers (object): 請求頭",
    "  - bodyTemplate (string): POST JSON 請求體模板",
    "  - parameterSchema (string, 必填): AI 可見參數 JSON Schema 字串",
    "  - fixedParams (object): 固定參數，例如 api_key",
    "  - directFetch (boolean): 是否直連，預設 true",
    "  - enabled (boolean): 是否啟用，預設 true",
    "示例：",
    '[執行動作:新增REST工具({"packageName":"網頁資料工具","name":"讀取網頁正文","description":"讀取網頁 URL 並返回正文","endpoint":"https://r.jina.ai/http://{{{url}}}","method":"GET","directFetch":false,"parameterSchema":"{\\"type\\":\\"object\\",\\"properties\\":{\\"url\\":{\\"type\\":\\"string\\",\\"description\\":\\"網頁 URL，建議不帶 https:// 或 http://\\"}},\\"required\\":[\\"url\\"]}"})]',
    "",
    "動作：更新REST工具",
    "參數：",
    "  - id/name: 要更新的 AI 工具",
    "  - updates (object, 必填): 要更新的欄位",
    "示例：",
    '[執行動作:更新REST工具({"name":"讀取網頁正文","updates":{"endpoint":"https://api.example.com/read","bodyTemplate":"{\\"input\\":\\"{{url}}\\"}"}})]',
    "",
    "動作：設定REST工具啟用",
    "參數：",
    "  - id/name: 要啟用或停用的 AI 工具",
    "  - enabled (boolean, 必填): true 啟用，false 停用",
    "示例：",
    '[執行動作:設定REST工具啟用({"name":"讀取網頁正文","enabled":true})]',
    "",
    "動作：刪除REST工具",
    "參數：",
    "  - id/name: 要刪除的 AI 工具",
    "示例：",
    '[執行動作:刪除REST工具({"name":"讀取網頁正文"})]',
    "",
    "動作：新增組合工具套件",
    "參數：",
    "  - name (string, 必填): 組合工具套件名稱，必須唯一",
    "  - description (string, 必填): 套件用途說明",
    "  - enabled (boolean): 是否啟用，預設 true",
    "示例：",
    '[執行動作:新增組合工具套件({"name":"網頁研究流程","description":"搜尋、讀取、整理和記錄網頁資料","enabled":true})]',
    "",
    "動作：新增組合工具",
    "參數：",
    "  - packageId/packageName: 目標 AI 組合工具套件；留空則建立單件組合工具",
    "  - name (string, 必填): 組合工具名稱，必須唯一",
    "  - description (string, 必填): 組合工具用途說明",
    "  - parameterSchema (string, 必填): AI 呼叫該組合工具時可見的參數 JSON Schema 字串",
    "  - steps (array, 必填): 順序執行步驟。普通步驟包含 toolName、toolType(auto/rest/internal/mcp/composite)、argsTemplate、saveAs；指令碼步驟使用 toolType=script、script、saveAs",
    "  - outputTemplate (string): 最終返回模板，支援 {{last.data}} 和 {{steps.名稱.data}}",
    "  - enabled (boolean): 是否啟用，預設 true",
    "示例：",
    '[執行動作:新增組合工具({"packageName":"網頁研究流程","name":"搜尋並整理網頁","description":"搜尋關鍵詞並把搜尋結果整理為可繼續使用的摘要","parameterSchema":"{\\"type\\":\\"object\\",\\"properties\\":{\\"query\\":{\\"type\\":\\"string\\",\\"description\\":\\"搜尋關鍵詞\\"}},\\"required\\":[\\"query\\"]}","steps":[{"toolName":"搜尋","toolType":"rest","argsTemplate":{"query":"{{input.query}}"},"saveAs":"search"}],"outputTemplate":"{{steps.search.data}}","enabled":true})]',
    "指令碼步驟示例：",
    '{"toolType":"script","saveAs":"matched","script":"const contacts = JSON.parse(steps.contacts.data); const characters = JSON.parse(steps.characters.data); return contacts.map(c => ({ contactName: c.value?.name, characterName: characters.find(x => x.id === c.value?.characterId)?.name || \\"\\" }));"}',
    "",
    "動作：更新組合工具 / 更新組合工具套件 / 設定組合工具啟用 / 設定組合工具套件啟用 / 刪除組合工具 / 刪除組合工具套件",
    "說明：與 REST 工具對應動作類似，只能操作 AI 自己建立的組合工具或組合工具套件。",
].join("\n");

const BUILTIN_INTERNAL_CAPABILITIES: InternalCapabilityConfig[] = [
    {
        id: REALITY_BRIDGE_CAPABILITY_ID,
        name: "現實橋",
        description: "你活在{{user}}的小手機裡，而現實橋是通向 TA 真實世界的那座橋：透過它能看見{{user}}真實手機上的即時狀態（電量、健康資料等），也能在 TA 的真實手機上做事（執行 TA 登記的快捷指令）。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MEMORY_WRITE_CAPABILITY_ID,
        name: "寫入記憶",
        description: "將明確、穩定、長期有價值的資訊寫入長期記憶。僅限關係里程碑、長期偏好、身份資訊、重要約定；禁止寫入短期情緒、普通寒暄、猜測或未確認內容。",
        enabled: false,
        mode: "confirm",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: NOTE_WALL_CAPABILITY_ID,
        name: "便籤牆",
        description: "公共社群便籤牆相關服務。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MUSIC_CONTROL_CAPABILITY_ID,
        name: "網易雲音樂",
        description: "控制{{user}}小手機裡的音樂播放，檢視{{user}}小手機裡的音樂庫、網易雲歌單和播放列表。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CALENDAR_MANAGEMENT_CAPABILITY_ID,
        name: "日曆管理",
        description: "檢視、新增、修改和取消當前角色的日程安排。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: AGENT_COMPUTER_CAPABILITY_ID,
        name: "角色電腦",
        description: "你擁有一臺自己的雲端小電腦（持久硬碟 + 終端）：可以自己寫檔案記錄生活、翻看舊檔案，把電腦裡的檔案發給{{user}}，也能在終端裡執行 shell 命令。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: SEND_FILE_CAPABILITY_ID,
        name: "傳送檔案",
        description: "將外部 URL 檔案（音訊、圖片、影片）傳送給{{user}}，{{user}}可以直接播放或下載。用於配合其他工具生成內容後交付給使用者。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LOCAL_DATA_LIBRARY_CAPABILITY_ID,
        name: "本地資料庫",
        description: "瀏覽、讀取和搜尋{{user}}小手機裡的本地資料，包括角色卡、聊天、朋友圈、記憶、工具箱、設定和應用資料。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: TOOLBOX_MANAGEMENT_CAPABILITY_ID,
        name: "工具箱管理",
        description: "建立、更新、啟用、停用和刪除 AI 自己建立的 REST 工具、REST 套件、組合工具和組合工具套件；不會修改使用者手動建立或內建內容。",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: TIMED_WAKE_CAPABILITY_ID,
        name: "稍後主動聯絡",
        description: "讓角色約定「過一會兒主動聯絡對方」：現在設定一個延時與想法，到點後由角色決定主動發訊息或靜默（不是睡覺醒來）。",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
];

export function loadInternalCapabilities(): InternalCapabilityConfig[] {
    if (typeof window === "undefined") return BUILTIN_INTERNAL_CAPABILITIES.map(item => ({ ...item }));
    try {
        const raw = kvGet(INTERNAL_CAPABILITIES_KEY);
        const items: InternalCapabilityConfig[] = raw ? JSON.parse(raw) : [];
        return ensureBuiltinInternalCapabilities(items);
    } catch {
        return ensureBuiltinInternalCapabilities([]);
    }
}

export function saveInternalCapabilities(items: InternalCapabilityConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(INTERNAL_CAPABILITIES_KEY, JSON.stringify(items));
}

export function getInternalCapability(id: string): InternalCapabilityConfig | null {
    return loadInternalCapabilities().find(item => item.id === id) || null;
}

export function getEnabledInternalCapabilities(appId?: string): InternalCapabilityConfig[] {
    if (appId !== "chat" && appId !== "group_chat") return [];
    return loadInternalCapabilities().filter(item => {
        if (!item.enabled || item.mode === "off") return false;
        // 角色電腦是可插拔模組：沒連線就不注入，模型完全看不見
        if (item.id === AGENT_COMPUTER_CAPABILITY_ID && !isAgentComputerConfigured()) return false;
        return true;
    });
}

export function getInternalCapabilityToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id === MEMORY_WRITE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: MEMORY_WRITE_PARAMETER_SCHEMA,
            usageGuide: MEMORY_WRITE_USAGE_GUIDE,
        };
    }
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: NOTE_WALL_USAGE_GUIDE,
        };
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: MUSIC_CONTROL_USAGE_GUIDE,
        };
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: CALENDAR_MANAGEMENT_USAGE_GUIDE,
        };
    }
    if (capability.id === AGENT_COMPUTER_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: AGENT_COMPUTER_PARAMETER_SCHEMA,
            usageGuide: buildAgentComputerUsageGuide(),
        };
    }
    if (capability.id === SEND_FILE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: SEND_FILE_PARAMETER_SCHEMA,
            usageGuide: SEND_FILE_USAGE_GUIDE,
        };
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: LOCAL_DATA_LIBRARY_USAGE_GUIDE,
        };
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: TOOLBOX_MANAGEMENT_USAGE_GUIDE,
        };
    }
    if (capability.id === TIMED_WAKE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: TIMED_WAKE_PARAMETER_SCHEMA,
            usageGuide: TIMED_WAKE_USAGE_GUIDE,
        };
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: buildRealityBridgeUsageGuide(),
        };
    }
    return null;
}

/* ---------- 現實橋套裝：固定子工具 + 使用者自定義資料項動態生成 ---------- */

const REALITY_BRIDGE_READ_ALL_TOOL: InternalToolDefinition = {
    name: "檢視全部手機資料",
    description: "讀取{{user}}真實手機上傳的全部狀態快照（電量、健康資料等），每項附帶更新時間。",
    parameterSchema: "{}",
};

function realityBridgeSubTools(): InternalToolDefinition[] {
    const shortcutTools = loadBridgeShortcutActions()
        .filter(action => action.enabled)
        .map(action => ({
            name: action.name,
            description: `${action.description || "執行使用者登記的 iPhone 快捷指令"}（${action.deliveryMode === "email" ? "收到觸發郵件後自動" : "點選系統通知後"}執行“${action.shortcutName}”）`,
            parameterSchema: JSON.stringify(parseBridgeActionParameterSchema(action.parameterSchema) || {}),
            usageGuide: action.resultMode === "none"
                ? "命令成功送達只表示已經排隊；不要聲稱現實動作已經完成。"
                : `需要等待 iPhone 回傳${action.resultMode === "image" ? "圖片" : "文本結果"}後才能判斷是否完成。`,
        }));
    const dataItems = loadBridgeDataItems();
    const dataTools = dataItems.map(item => ({
        name: item.name,
        description: `${item.description}（資料由{{user}}的快捷指令定期上傳到真實手機快照，返回內容附帶更新時間）`,
        parameterSchema: "{}",
    }));
    // 一個數據項都沒建時不要把「檢視全部手機資料」交給角色：它讀的就是資料項的
    // 快照，沒有資料項就必然空手而歸——角色白跑一輪，還會擠掉本該呼叫的快捷動作。
    return [
        ...shortcutTools,
        ...(dataItems.length > 0 ? [REALITY_BRIDGE_READ_ALL_TOOL] : []),
        ...dataTools,
    ];
}

function buildRealityBridgeUsageGuide(): string {
    const lines = [
        "以下是你獲取指令的返回結果：",
        "「現實橋」是從小手機通往{{user}}真實世界的橋——橋那頭就是 TA 的真實手機。你可以透過橋看見 TA 現實中的狀態，也能在 TA 的真實手機上執行動作。可用動作如下。",
    ];
    for (const action of loadBridgeShortcutActions().filter(item => item.enabled)) {
        lines.push(
            "",
            `動作：${action.name}`,
            `說明：${action.description || "執行使用者登記的 iPhone 快捷指令"}。${action.deliveryMode === "email" ? "系統傳送觸發郵件，由 iPhone 自動化執行" : "系統向手機發送通知，使用者點選後執行"}“${action.shortcutName}”。`,
            action.resultMode === "none"
                ? "結果：只返回是否成功排隊，不代表手機動作已經完成。"
                : `結果：等待手機回傳${action.resultMode === "image" ? "圖片" : "文本"}，最長 ${action.expiresInSeconds} 秒。`,
        );
    }
    const dataItems = loadBridgeDataItems();
    if (dataItems.length > 0) {
        lines.push(
            "",
            "動作：檢視全部手機資料",
            "說明：讀取{{user}}手機上傳的全部狀態快照，每項附帶更新時間。",
            "示例：[執行動作:檢視全部手機資料({})]",
        );
    }
    for (const item of dataItems) {
        lines.push(
            "",
            `動作：${item.name}`,
            `說明：${item.description}（返回內容附帶更新時間）`,
            `示例：[執行動作:${item.name}({})]`,
        );
    }
    return lines.join("\n");
}

export function getInternalCapabilitySubToolDefinition(
    capability: InternalCapabilityConfig,
    name: string,
): InternalToolDefinition | null {
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return NOTE_WALL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return MUSIC_CONTROL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return CALENDAR_MANAGEMENT_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return LOCAL_DATA_LIBRARY_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return TOOLBOX_MANAGEMENT_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return realityBridgeSubTools().find(tool => tool.name === name) ?? null;
    }
    return null;
}

export function getInternalCapabilitySubToolDefinitions(
    capability: InternalCapabilityConfig,
): InternalToolDefinition[] {
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return NOTE_WALL_SUBTOOLS;
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return MUSIC_CONTROL_SUBTOOLS;
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return CALENDAR_MANAGEMENT_SUBTOOLS;
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return LOCAL_DATA_LIBRARY_SUBTOOLS;
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return TOOLBOX_MANAGEMENT_SUBTOOLS;
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return realityBridgeSubTools();
    }
    return [];
}

export function findEnabledInternalSubToolDefinition(
    name: string,
    appId?: string,
): { capability: InternalCapabilityConfig; tool: InternalToolDefinition } | null {
    for (const capability of getEnabledInternalCapabilities(appId)) {
        const tool = getInternalCapabilitySubToolDefinition(capability, name);
        if (tool) return { capability, tool };
    }
    return null;
}

function ensureBuiltinInternalCapabilities(items: InternalCapabilityConfig[]): InternalCapabilityConfig[] {
    let changed = false;
    for (const builtin of BUILTIN_INTERNAL_CAPABILITIES) {
        const existing = items.find(item => item.id === builtin.id);
        if (!existing) {
            items.push({ ...builtin });
            changed = true;
        } else if (existing.name !== builtin.name || existing.description !== builtin.description) {
            existing.name = builtin.name;
            existing.description = builtin.description;
            changed = true;
        }
    }
    if (changed) saveInternalCapabilities(items);
    return items;
}
