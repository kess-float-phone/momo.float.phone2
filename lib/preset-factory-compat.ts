// lib/preset-factory-compat.ts — 朋友圈留言、群聊格式、群語音／視訊與群聊線下示例的內建預設新原文（讀取時相容）。
// 使用者的內建預設副本存在本機，升版會覆蓋自訂內容，所以不升版：
// 組裝時若副本裡的行仍與舊版出廠原文逐字相同，才在記憶體中換成新版；
// 改過的行對不上就原樣保留，也不回寫儲存資料。新使用者直接拿到新原文（builtin-preset 引用這裡的常數）。
import { LEGACY_ROUND_SUMMARY_RULES } from "./round-summary";
import { ANNOTATION_REACT_RULE, DISCUSS_FOCUS_LINE, LEGACY_ANNOTATION_REACT_RULE, LEGACY_DISCUSS_FOCUS_LINE } from "./reading-mood";
import { loadImageGenerationSettings } from "./settings-storage";
import { swapWholeLines } from "./whole-line";

// ── 朋友圈留言：照設定的關係，同群、同世界的人算認識 ──────────────────────
export const LEGACY_MOMENTS_COMMENT_RELATION_LINE =
    "你和{{user}}是朋友。評論區裡可能有其他人的評論，他們是{{user}}的其他朋友，你不認識他們。";
export const MOMENTS_COMMENT_RELATION_LINE =
    "照你和{{user}}的關係互動。評論區裡可能有其他人的評論：你認識的人（同一個群、同一個世界、你的聯絡人）就照你們的交情互動；不認識的就是{{user}}的其他朋友。";
export const LEGACY_MOMENTS_COMMENT_TONE_RULE = "- 像跟朋友互動一樣，親切自然，符合你和{{user}}的關係";
/** 上一版出廠原文：逐字相同才換新 */
const PREV_MOMENTS_COMMENT_TONE_RULE = "- 自然不做作，語氣和親近程度照你和{{user}}的關係";
/** 不先捧場收進 SHORT_TALK_RULE */
export const MOMENTS_COMMENT_TONE_RULE = PREV_MOMENTS_COMMENT_TONE_RULE;
const PREV2_MOMENTS_COMMENT_TONE_RULE = `${PREV_MOMENTS_COMMENT_TONE_RULE}；禁止先肯定、打分數、捧場，直接說你自己的感受或意見`;
export const LEGACY_MOMENTS_COMMENT_STRANGER_RULE = "- 看到不認識的人的評論可以忽略，也可以就內容接話，但不要假裝認識";
export const MOMENTS_COMMENT_STRANGER_RULE = "- 認識的人照認識的方式接話；不認識的人的評論可以忽略，也可以就內容接話，但不要假裝認識";

// ── 群聊格式：規則改中文、語氣照各自人設、長短自然、示例名字不照抄 ──────────
export const GROUP_PERSONA_RULE =
    "- 每個角色的語氣和用詞照各自的人設。每個 <member name> 區塊裡的資訊互相獨立，角色之間有資訊落差：不能讓一個角色說出別人區塊裡的內容，不要用全知視角。";
export const GROUP_NO_ACTION_MARKS_RULE = "- 不要用星號（*）或括號包住動作、表情或旁白。";
/** 上一版出廠原文：會把每個群都推向吵架鬥嘴，逐字相同才換新 */
export const PREV_GROUP_TENSION_RULE = "- 群裡可以吃醋、較勁、陰陽怪氣或氣氛緊繃，不必一團和氣。";
export const GROUP_TENSION_RULE = "- 群裡的氣氛照成員彼此的關係：真的有過節或在意時可以吃醋、較勁、緊繃，客氣的、上下級的就維持那樣；不必一團和氣，也不要硬製造衝突或鬥嘴。";
/** 上一版出廠原文：「翻舊賬」 */
export const PREV_GROUP_SPECTATOR_ADVANCE_RULE = "- 本群沒有使用者發言，每輪由角色們自主推進：接著上一輪的話題聊、挑起新話題、翻舊賬、分享各自近況、發生摩擦都可以。";
export const GROUP_SPECTATOR_ADVANCE_RULE = "- 本群沒有使用者發言，每輪由角色們自主推進：接著上一輪的話題聊、挑起新話題、聊起以前的事、分享各自近況、發生摩擦都可以。";
/** 上一版出廠原文：沒說先挑誰接得上話 */
export const PREV2_GROUP_WHO_SPEAKS_RULE = "- 不必每個角色都發言，照話題和人設自然決定誰加入；可以來回好幾輪，也可以一兩句就停，不必每人只講一次。";
export const PREV_GROUP_WHO_SPEAKS_RULE = "- 不必每個角色都發言，照話題自然決定誰加入；可以來回吵好幾輪，也不必每人只講一次。";
export const GROUP_WHO_SPEAKS_RULE = "- 不必每個角色都發言：照話題和人設，先看這句話誰接得上，換順序只在這些人裡換；可以來回好幾輪，也可以一兩句就停，不必每人只講一次。一句就答得完的問題或邀約，答了就好，禁止為了輪到自己硬接話或另開話題。";
/** 上一版出廠原文：沒有例外，只有一個人答得出來時也要求換人 */
export const PREV_GROUP_ORDER_VARY_RULE = "- **連續輪次的發言順序不得相同，每一輪的順序都必須發生變化**：尤其本輪第一個開口的角色不要和上一輪相同；穿插次序也要換。例如上一輪是 A➡️B➡️A➡️B➡️C，下一輪就要換成不同順序，如 C➡️A➡️B➡️A。每次輸出前對照上一輪自檢，若順序雷同必須重排。";
export const GROUP_ORDER_VARY_RULE = `${PREV_GROUP_ORDER_VARY_RULE.replace(/。$/, "；")}例外：{{user}}點名的人，或只有一個人看得到、聽得到、答得出來時，就由那個人接著回，可以連續幾輪都先開口，也可以整輪只有那個人說話，這時不必為了換順序找別人插話。`;
export const PREV_GROUP_QUESTION_RULE = "- 當{{user}}丟擲問題的時候，不要所有人都回應，有人回應，有人接話/諷刺/調侃/捧場。";
export const GROUP_QUESTION_RULE = "- {{user}}問問題時，不要所有人都回應；誰回、誰接話、誰不出聲，照各自的人設和彼此的關係。";
/** 上一版出廠原文：逐字相同才換新 */
export const PREV_GROUP_LENGTH_RULE =
    "- 每則訊息的長短照當下情境和各自的人設：群聊裡短訊息常見，一兩個字也可以；有話要說時寫長一點也行，不必硬拆成很短的句子，也不必刻意湊長。";
export const GROUP_LENGTH_RULE =
    "- 每則訊息的長短、每個人傳幾則，照各自當下的心情、忙不忙和人設：群聊裡短訊息常見，一兩個字也可以；事情重要或真的有話要說時，偶爾可以有一則長的，禁止每次長篇；不必硬拆成很短的句子，也不必刻意湊長。";
/** 上一版出廠原文：逐字相同才換新 */
const PREV_GROUP_REALISTIC_RULE = "- 貼近角色真實的樣子：不要油膩霸總、不要生硬做作，互動要像真實生活裡會發生的。";
export const GROUP_REALISTIC_RULE = `${PREV_GROUP_REALISTIC_RULE}吃的、喝的、禮物、隨身物品照各自的習慣、季節和場合選，禁止幾輪都用同一種。`;
export const GROUP_FORMAT_STRICT_RULE = "- 下面的輸出項目可以自由選用，但格式必須完全照寫，否則系統認不出來。";
export const GROUP_PAYMENT_REPLY_RULE = "- {{user}}或角色發出轉賬、紅包或代付請求後，要適時用對應的領取或退回指令回應。";
export const GROUP_NO_TIME_RULE = "- 不要輸出時間，系統會自動顯示。";
/** 上一版出廠原文：逐字相同才換新 */
const PREV_GROUP_MIX_SPEAKERS_RULE = "- **順序不可機械化，角色的發言必須穿插回復，嚴禁機械順序發言，每次輸出前必須自檢，否則作廢**";
export const GROUP_MIX_SPEAKERS_RULE = "- **順序不可機械化，角色的發言必須穿插回復，嚴禁機械順序發言；每次輸出前必須在心裡自檢，不合就重排**（這一輪只有一個人說話時不適用）";
const PREV_GROUP_DRIFT_RULE = "- 話題自然延伸互動，聊天的主題可能是發散、拓展、非線形的，話題可以隨意穿插，體現群聊中多人互動的思維跳躍性。";
export const GROUP_DRIFT_RULE = `${PREV_GROUP_DRIFT_RULE}一句就答得完的問題或邀約除外，答了就好。`;
const PREV_GROUP_EACH_OTHER_RULE = "- 去{{user}}中心化，可以表現出對{{user}}的關注，但不應僅以回應{{user}}為目標，互相之間應該接話、展開話題";
export const GROUP_EACH_OTHER_RULE = `${PREV_GROUP_EACH_OTHER_RULE}；真的有話接才接`;
/** 上一版出廠原文：逐字相同才換新 */
const PREV_GROUP_TONE_RULE = "- 口語化、可以碎片化；幽默或嚴肅、話多或寡言，照各自的人設和當下話題，不要每個人都在搞笑接梗";
const PREV2_GROUP_TONE_RULE = `${PREV_GROUP_TONE_RULE}；禁止先肯定、打分數、捧場，或用「收下了」「記在心裡了」這類簽收的話開頭，直接說各自的感受、喜好或意見，真心欣賞照個性說；禁止習慣性用表態、承諾、宣誓收尾`;
/** 不先捧場、不宣誓收尾收進 lib/writing-habits.ts 的 CHAT_TALK_RULES */
export const GROUP_TONE_RULE = PREV_GROUP_TONE_RULE;
// 通話：上一版在這幾行後面接了「不先捧場」，收進 CHAT_TALK_RULES 之後拿掉；存著上一版的照樣換回來
const CALL_OWN_REACTION = "；禁止先肯定、打分數、捧場或用簽收的話開頭，直接說自己的感受或意見";
export const VOICE_CALL_MOOD_RULE = "- 必須符合 {{char}} 當下的心情、所處時段和情境";
export const VIDEO_CALL_MOOD_RULE = "- 必須符合 {{char}} 當下的心情、所處場景和視訊通話情境";
/** 上一版：不管什麼個性都是同一種撒嬌口氣，還是大陸句式 */
const PREV_CALL_EXAMPLE_LINES = ["正確示例（單段，不換行）：今天怎麼想起來給我打電話啦~怎麼了，是不是想我了？", "錯誤示例（換行拆成兩行，禁止）：今天怎麼想起來給我打電話啦~\\n怎麼了，是不是想我了？"];
export const CALL_EXAMPLE_LINES = ["正確示例（單段，不換行；〈〉裡是說明，禁止照抄）：〈說出口的話，一段講完〉", "錯誤示例（換行拆成兩行，禁止）：〈第一句〉\\n〈第二句〉"];
const PREV_VOICE_CALL_MOOD_RULE = VOICE_CALL_MOOD_RULE + CALL_OWN_REACTION;
const PREV_VIDEO_CALL_MOOD_RULE = VIDEO_CALL_MOOD_RULE + CALL_OWN_REACTION;
export const GROUP_CALL_VOICE_RULE = "- 每個角色的語氣、資訊邊界和情緒都必須符合自己的 <member name> 內容；不要讓角色知道自己不該知道的資訊。";
const PREV2_GROUP_CALL_VOICE_RULE = GROUP_CALL_VOICE_RULE.replace(/。$/, CALL_OWN_REACTION + "。");
const PREV_GROUP_PHOTO_EXAMPLE =
    "【示例】（A 換成實際成員名）[A]: [照片:使用參考圖:雨夜計程車後座，A側臉貼著車窗，霓虹燈光在車窗玻璃上暈開紅藍光斑，近景特寫，昏暗氛圍]";
/** 示例只示範格式：放了具體畫面，每張照片都會往那個畫面靠。中間三格 NovelAI 不用（見 adaptPhotoFactoryText） */
const PHOTO_SCENE_SLOTS = "（正在做什麼和手在哪）（看哪裡）（拍多近）";
const PHOTO_SLOTS = `（誰）（哪種拍法）（在哪）${PHOTO_SCENE_SLOTS}（光線）`;
const SLOTS_NOTE = "圓括號裡是說明，輸出時換成實際內容，不留圓括號";
export const PRIVATE_PHOTO_EXAMPLE = `【示例】（${SLOTS_NOTE}）[照片:使用參考圖:${PHOTO_SLOTS}]`;
export const GROUP_PHOTO_EXAMPLE = `【示例】（A 換成實際成員名；${SLOTS_NOTE}）[A]: [照片:使用參考圖:${PHOTO_SLOTS}]`;
export const MOMENTS_PHOTO_EXAMPLE = [`（隨手一發的短文案；${SLOTS_NOTE}）`, `[照片:使用參考圖:${PHOTO_SLOTS}]`];
export const GROUP_FULL_EXAMPLE = [
    "【完整示例】（A、B、C 只示範格式，輸出時換成 <group_roster> 裡的實際成員名；內容、長短和語氣照各自的人設與當下）",
    "[A]: [好感度:72][佔有慾:25][焦慮值:15]",
    "[內心]想問大家有沒有空，又不想顯得太刻意。[/內心]",
    "你們今天誰有空？",
    "",
    "下午一起打球去 🏀",
    "",
    "[B]: [好感度:58][佔有慾:12][焦慮值:24]",
    "[內心]氣氛好像有點微妙，先接一句看看。[/內心]",
    "[引用:你們今天誰有空？]我有空",
    "",
    "[C]: [好感度:49][佔有慾:8][焦慮值:18]",
    "[內心]簡單點，沒必要讓氣氛變尷尬。[/內心]",
    "樓下見",
    "",
    "{{stickerExample}}",
    "",
    "[A]: 那就這麼定了",
    "",
    "[B]: [B拍了拍A]",
].join("\n");

// ── 日曆生成：格式、條數、日期由每次的要求（calendar-engine 的 buildCalendarTriggerInstruction）決定 ──────────
// 舊出廠原文寫「每一天最多 5 條、寧缺毋濫」與 7 欄格式，跟要求裡的 8～14 條、9 欄（狀態、細節）正面打架。
export const CALENDAR_PLAN_LINE = "你正在為{{char}}排日程；要排哪幾天、每天幾條，照最後的要求。";
const CALENDAR_FORMAT_RULE = "- 格式照最後的要求：YYYY-MM-DD|週幾|開始時間|結束時間|地點|emoji|事項|狀態|細節";
const PREV_CALENDAR_FORMAT_RULE = CALENDAR_FORMAT_RULE.replace("週幾", "周幾");
const CALENDAR_EMOJI_RULE = "- emoji 段填一個最貼合該事項的表情符號（如 🏃 📚 🎬），不要留空";
const CALENDAR_COUNT_RULE = "- 每一條都要具體；禁止用空泛的事湊數，要湊滿就寫吃飯、移動、休息這些真的會做的事";
const CALENDAR_PLACE_RULE = "- 地點寫他的世界裡合理的具體地方；真的沒有地點才寫“無”";
const CALENDAR_EXAMPLE = [
    "示例（只示範格式，內容照{{char}}自己的生活）：",
    "2026-03-16|週一|09:00|11:30|公司會議室|💼|跟同事對這週的進度|忙碌|先把上週沒談完的兩件事講掉",
    "2026-03-17|週二|19:00|21:00|家裡|🎬|整理書櫃，看一部電影|空閒|整理完再配飲料看",
].join("\n");
const LEGACY_CALENDAR_RULES: ReadonlyArray<readonly [string, string]> = [
    ["你正在為{{char}}生成一週日程安排。", CALENDAR_PLAN_LINE],
    ["- 必須嚴格使用這個格式：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項", PREV_CALENDAR_FORMAT_RULE],
    ["- emoji 段填一個最貼合該事項的表情符號（如 🏃 📚 🎬），想不到合適的就寫“無”", CALENDAR_EMOJI_RULE],
    ["- 每一天最多 5 條日程，寧缺毋濫", CALENDAR_COUNT_RULE],
    ["- 地點不確定時寫“無”", CALENDAR_PLACE_RULE],
    [[
        "示例：",
        "2026-03-16|週一|09:00|11:30|公司會議室|💼|部門週會",
        "2026-03-17|週二|19:00|21:00|家裡|🎬|整理書櫃並看電影",
    ].join("\n"), CALENDAR_EXAMPLE],
];

// 格式、時間、地點、條數每次的要求裡都有完整一份（calendar-engine 的 SCHEDULE_ITEM_RULES），兩份寫法還不一樣；
// 模板只留背景。整段沒改過才換，改過任何一行就照原樣送。
const PREV_CALENDAR_OUTPUT_RULES = [
    "- 每行只輸出一條日程，不要輸出標題、說明、編號、專案符號或程式碼塊",
    PREV_CALENDAR_FORMAT_RULE,
    CALENDAR_EMOJI_RULE,
    "- 開始時間和結束時間必須使用24小時制 HH:MM",
    "- 作息時間不受限制，可以按{{char}}的生活方式安排早起、深夜甚至通宵的事項",
    CALENDAR_COUNT_RULE,
    CALENDAR_PLACE_RULE,
    "- 星期幾要與日期匹配",
    "- 事項要具體自然，符合{{char}}近期生活節奏",
    "- 應優先參考已有日程，避免無意義地推翻已經存在的安排",
    "",
    CALENDAR_EXAMPLE,
].join("\n");
export const CALENDAR_OUTPUT_RULES = [
    "- 格式、日期、條數和每一欄怎麼填，照最後的要求",
    CALENDAR_COUNT_RULE,
    "- 事項要具體自然，符合{{char}}近期生活節奏",
    "- 應優先參考已有日程，避免無意義地推翻已經存在的安排",
].join("\n");

/** 日曆條目：仍是舊出廠原文的行換新；改過的行不動。整行相同才換，免得換到使用者加長過的那行。 */
export function adaptCalendarFactoryText(content: string): string {
    if (!content || !content.includes("<calendar_generation_instruction>")) return content;
    let next = `\n${content}\n`;
    for (const [legacy, fresh] of LEGACY_CALENDAR_RULES) next = next.split(`\n${legacy}\n`).join(`\n${fresh}\n`);
    next = next.split(`\n${PREV_CALENDAR_OUTPUT_RULES}\n`).join(`\n${CALENDAR_OUTPUT_RULES}\n`);
    return next.split(`\n${PREV_CALENDAR_FORMAT_RULE}\n`).join(`\n${CALENDAR_FORMAT_RULE}\n`).slice(1, -1);
}

// ── 朋友圈可選動作：舊示例寫了實際城市、還要過去找人，不能見面的角色會照抄 ──────────
export const MOMENTS_DM_EXAMPLE = [
    "[訊息]剛看到你發的那張照片[/訊息]",
    "[訊息]那隻貓也太肥了吧。[/訊息]",
    "[訊息]是你養的？[/訊息]",
].join("\n");
export const LEGACY_MOMENTS_DM_EXAMPLE = [
    "[訊息]剛才看到你發的朋友圈了，你在杭州？[/訊息]",
    "[訊息]怎麼不提前跟我說一聲。[/訊息]",
    "[訊息]晚上想吃什麼，我查查附近。[/訊息]",
].join("\n");

// ── 群語音、群視訊、群聊線下的示例：名字改 A、B，模型不再照抄成員以外的名字 ──────────
const EXAMPLE_NAMES_NOTE = "（以下名字僅為格式示意，請用實際成員名）";
/** 上一版：每位成員都被帶成同一種熱絡口氣 */
const PREV_GROUP_VOICE_CALL_EXAMPLE = [
    `## 正確示例${EXAMPLE_NAMES_NOTE}`,
    "[A]: 今天怎麼想起來給群裡打電話啦~怎麼了，是不是想我們了？",
    "",
    "[B]: 你別一上來就這麼會接話啊。",
    "",
    "[A]: 行，那我收斂一點，你先說。",
    "",
    "## 錯誤示例",
    "[A]: 今天怎麼想起來給群裡打電話啦~\\n怎麼了，是不是想我們了？",
].join("\n");
const PREV_GROUP_VIDEO_CALL_EXAMPLE = [
    `## 正確示例${EXAMPLE_NAMES_NOTE}`,
    "[A]: 今天怎麼想起來給群裡打視訊啦~怎麼了，是不是想我們了？",
    "",
    "[B]: 你這問題問得太快了，先讓她說完嘛。",
    "",
    "[A]: 好，那我先閉嘴兩秒。",
    "",
    "## 錯誤示例",
    "[A]: 今天怎麼想起來給群裡打視訊啦~\\n怎麼了，是不是想我們了？",
].join("\n");
/** 語音、視訊同一份：只示範格式，不留口氣 */
export const GROUP_VOICE_CALL_EXAMPLE = [
    `## 正確示例${EXAMPLE_NAMES_NOTE}（〈〉裡是說明，禁止照抄）`,
    "[A]: 〈A 說出口的話，一段講完〉",
    "",
    "[B]: 〈B 接的話〉",
    "",
    "[A]: 〈A 再接一次〉",
    "",
    "## 錯誤示例",
    "[A]: 〈第一句〉\\n〈第二句〉",
].join("\n");
export const GROUP_VIDEO_CALL_EXAMPLE = GROUP_VOICE_CALL_EXAMPLE;
/** 上一版：示範了替人解說心事和「氣氛安靜下來」這類內建禁止的寫法 */
const PREV_GROUP_OFFLINE_EXAMPLE = [
    `## 輸出示例${EXAMPLE_NAMES_NOTE}`,
    "<content>走廊盡頭的燈閃了一下，B 先停住腳步，像是終於忍不住，把剛才在群裡壓下去的那句話低聲問了出來。A 原本跟在後面，聽見這句後只是抬了抬眼，沒有立刻插話。氣氛一下子安靜下來，注意力自然落回了{{user}}身上。</content>",
    "<{{offlineSummaryTag}}>B 在線下追問群裡沒說透的話題，A 暫時旁觀，氣氛變得緊張。</{{offlineSummaryTag}}>",
].join("\n");
export const GROUP_OFFLINE_EXAMPLE = [
    `## 輸出示例${EXAMPLE_NAMES_NOTE}（只示範格式；〈〉裡是說明，禁止照抄）`,
    "<content>〈這一輪的正文：A、B 的動作、對白和場景，分成幾個段落，篇幅照上面的要求〉</content>",
    "<{{offlineSummaryTag}}>〈這一輪發生了什麼，照上面摘要的寫法〉</{{offlineSummaryTag}}>",
].join("\n");

/** 舊版出廠原文（必須逐字不變，用來比對）→ 新原文；null 表示整行拿掉 */
const LEGACY_GROUP_RULES: ReadonlyArray<readonly [string, string | null]> = [
    ["- Each character's tone and wording must match their own persona. Information inside each <member name> block is independent. Characters have information gaps. Never let one character reveal content from another character's <member name> block. No omniscient perspective.", GROUP_PERSONA_RULE],
    ["- Do not use asterisks (*) or parentheses to wrap action descriptions, expressions, or narration.", GROUP_NO_ACTION_MARKS_RULE],
    ["- The group can be jealous, competitive, passive-aggressive, or tense. The atmosphere does not need to be harmonious.", GROUP_TENSION_RULE],
    ["- Not every character must speak. Decide naturally who joins based on the topic. Multiple rounds of arguing or back-and-forth are allowed. There is no need to let each character speak only once.", GROUP_WHO_SPEAKS_RULE],
    ["- Unless there is a special reason, messages should stay short.", GROUP_LENGTH_RULE],
    ["- **Style**: Messages should mainly use short sentences. A single message should usually stay within 15 Chinese characters. If longer, split it into multiple short messages unless there is a strong reason not to.", null],
    ["- Stay realistic to the character. No greasy domineering-CEO behavior, no stiff unnatural tone, and keep the chat grounded in believable real-life interaction.", GROUP_REALISTIC_RULE],
    ["- Freely choose from the output items below, but you must follow the required format strictly, otherwise the system will fail to recognize the output.", GROUP_FORMAT_STRICT_RULE],
    ["- After {{user}} or a character sends a transfer, red packet, or payment request, use the proper accept or decline instruction in time.", GROUP_PAYMENT_REPLY_RULE],
    ["- Do not output the time. The system will handle time display automatically.", GROUP_NO_TIME_RULE],
    ["- 輕鬆、幽默、有趣、有梗，碎片化、口語化", GROUP_TONE_RULE],
    [PREV_GROUP_TENSION_RULE, GROUP_TENSION_RULE],
    [PREV_GROUP_LENGTH_RULE, GROUP_LENGTH_RULE],
    [PREV_GROUP_MIX_SPEAKERS_RULE, GROUP_MIX_SPEAKERS_RULE],
    [PREV_GROUP_DRIFT_RULE, GROUP_DRIFT_RULE],
    [PREV_GROUP_EACH_OTHER_RULE, GROUP_EACH_OTHER_RULE],
    [PREV_GROUP_VOICE_CALL_EXAMPLE, GROUP_VOICE_CALL_EXAMPLE],
    [PREV_GROUP_VIDEO_CALL_EXAMPLE, GROUP_VIDEO_CALL_EXAMPLE],
    [PREV_GROUP_OFFLINE_EXAMPLE, GROUP_OFFLINE_EXAMPLE],
    [PREV_GROUP_REALISTIC_RULE, GROUP_REALISTIC_RULE],
    [PREV2_GROUP_TONE_RULE, GROUP_TONE_RULE],
    [PREV2_GROUP_CALL_VOICE_RULE, GROUP_CALL_VOICE_RULE],
    [PREV_GROUP_SPECTATOR_ADVANCE_RULE, GROUP_SPECTATOR_ADVANCE_RULE],
    [PREV_GROUP_WHO_SPEAKS_RULE, GROUP_WHO_SPEAKS_RULE],
    [PREV2_GROUP_WHO_SPEAKS_RULE, GROUP_WHO_SPEAKS_RULE],
    [PREV_GROUP_ORDER_VARY_RULE, GROUP_ORDER_VARY_RULE],
    [PREV_GROUP_QUESTION_RULE, GROUP_QUESTION_RULE],
    ["【示例】[蕭齊]: [照片:使用參考圖:雨夜計程車後座，蕭齊側臉貼著車窗，霓虹燈光在車窗玻璃上暈開紅藍光斑，近景特寫，昏暗氛圍]", GROUP_PHOTO_EXAMPLE],
    [PREV_GROUP_PHOTO_EXAMPLE, GROUP_PHOTO_EXAMPLE],
    [[
        "【完整示例】",
        "[蕭齊]: [好感度:72][佔有慾:25][焦慮值:15]",
        "[內心]想問她有沒有空，又不想顯得太刻意。[/內心]",
        "你們今天誰有空？",
        "",
        "下午一起打球去 🏀",
        "",
        "[白羽]: [好感度:58][佔有慾:12][焦慮值:24]",
        "[內心]氣氛好像有點微妙，先接一句看看。[/內心]",
        "[引用:你們今天誰有空？]我有空",
        "",
        "[Lucas]: [好感度:49][佔有慾:8][焦慮值:18]",
        "[內心]Keep it simple. No need to make this awkward. | 簡單點，沒必要讓氣氛變尷尬。",
        "[/內心]",
        "See you downstairs. | 樓下見。",
        "",
        "{{stickerExample}}",
        "",
        "[蕭齊]: 那就這麼定了",
        "",
        "[白羽]: [白羽拍了拍蕭齊]",
    ].join("\n"), GROUP_FULL_EXAMPLE],
    [[
        "## 正確示例",
        "[蕭齊]: 今天怎麼想起來給群裡打電話啦~怎麼了，是不是想我們了？",
        "",
        "[白羽]: 你別一上來就這麼會接話啊。",
        "",
        "[蕭齊]: 行，那我收斂一點，你先說。",
        "",
        "## 錯誤示例",
        "[蕭齊]: 今天怎麼想起來給群裡打電話啦~\\n怎麼了，是不是想我們了？",
    ].join("\n"), GROUP_VOICE_CALL_EXAMPLE],
    [[
        "## 正確示例",
        "[蕭齊]: 今天怎麼想起來給群裡打影片啦~怎麼了，是不是想我們了？",
        "",
        "[白羽]: 你這問題問得太快了，先讓她說完嘛。",
        "",
        "[蕭齊]: 好，那我先閉嘴兩秒。",
        "",
        "## 錯誤示例",
        "[蕭齊]: 今天怎麼想起來給群裡打影片啦~\\n怎麼了，是不是想我們了？",
    ].join("\n"), GROUP_VIDEO_CALL_EXAMPLE],
    [[
        "## 輸出示例",
        "<content>走廊盡頭的燈閃了一下，白羽先停住腳步，像是終於忍不住，把剛才在群裡壓下去的那句話低聲問了出來。蕭齊原本跟在後面，聽見這句後只是抬了抬眼，沒有立刻插話。氣氛一下子安靜下來，注意力自然落回了{{user}}身上。</content>",
        "<{{offlineSummaryTag}}>白羽線上下追問群裡未說透的話題，蕭齊暫時旁觀，氣氛變得緊張。</{{offlineSummaryTag}}>",
    ].join("\n"), GROUP_OFFLINE_EXAMPLE],
];

const LEGACY_MOMENTS_RULES: ReadonlyArray<readonly [string, string]> = [
    [LEGACY_MOMENTS_COMMENT_RELATION_LINE, MOMENTS_COMMENT_RELATION_LINE],
    [LEGACY_MOMENTS_COMMENT_TONE_RULE, MOMENTS_COMMENT_TONE_RULE],
    [PREV2_MOMENTS_COMMENT_TONE_RULE, MOMENTS_COMMENT_TONE_RULE],
    [LEGACY_MOMENTS_COMMENT_STRANGER_RULE, MOMENTS_COMMENT_STRANGER_RULE],
];

/** 圍觀群的線下：她不在場，鏡頭照群成員走（其餘規則不變） */
const SPECTATOR_OFFLINE_WORDS: ReadonlyArray<readonly [string, string]> = [
    ["而是以 {{user}} 為中心、有鏡頭焦點的群像小說片段。", "而是以群成員之間的互動為中心、有鏡頭焦點的群像小說片段。"],
    ["- 每輪先根據 {{user}} 的輸入、當前衝突、關係張力", "- 每輪先根據當前衝突、關係張力"],
    ["鏡頭可以跟隨 {{user}} 和當前最相關的角色", "鏡頭可以跟隨當前最相關的角色"],
    ["注意力自然落回了{{user}}身上。", "注意力自然落回了 B 身上。"],
];
export function adaptSpectatorOfflineText(content: string): string {
    return content.includes("<group_chat_offline_format>") ? SPECTATOR_OFFLINE_WORDS.reduce((text, [from, to]) => text.split(from).join(to), content) : content;
}

/** 朋友圈留言條目：舊出廠原文的行換成照關係的新原文；改過的行不動。 */
export function adaptMomentsCommentFactoryText(content: string): string {
    if (!content || !content.includes("<moments_comment_instruction>")) return content;
    let next = content;
    for (const [legacy, fresh] of LEGACY_MOMENTS_RULES) next = swapWholeLines(next, legacy, fresh);
    return next;
}

/** 群聊格式與可選動作條目：舊出廠原文的行換成中文新原文；改過的行不動。 */
export function adaptGroupChatFactoryText(content: string): string {
    if (!content) return content;
    let next = content;
    for (const [legacy, fresh] of LEGACY_GROUP_RULES) next = swapWholeLines(next, legacy, fresh);
    return next;
}

// ── 錯字「輪迴復」→「輪回覆」──────────
// 副本裡整行（除了錯字）與出廠原文相同才換；改過的行連錯字一起原樣保留。
export const TURN_TYPO_FIXED_LINES: readonly string[] = [
    "- bg：場景名，必須從【可用場景】中選擇；每輪回覆的第一個 <scene> 必須寫明 bg，後續幀不寫則沿用",
    "- sprite：立繪名，必須從【可用立繪】中選擇；每輪回覆的第一個 <scene> 必須寫明 sprite，後續幀不寫則沿用",
    "- #補充動態 儘量帶評論，評論按 [評論N作者]、[評論N時間]、[評論N內容] 連續編號輸出；如需樓中樓，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的評論編號；可多輪回覆，例如評論3回覆評論2。評論內容裡不要寫“XXX→XXX”或“回覆XXX：”。",
    "- 如需樓中樓，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的評論編號；可多輪回覆，例如評論3回覆評論2。評論內容裡不要寫“XXX→XXX”或“回覆XXX：”。",
    "- 【評論要求】每條筆記直接生成 5 到 10 條評論，其中，**首頁、影片筆記有{{char}}評論的分別不超過2條，不要每條都讓{{char}}評論，真實小紅書中，{{char}}不會每條都評論！違反此條扣除100萬！！**，評論按 [評論N作者]、[評論N內容] 連續編號輸出，如需樓中樓，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的評論編號；可多輪回覆，例如評論3回覆評論2。",
    "如需樓中樓，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的評論編號；可多輪回覆，例如評論3回覆評論2。評論內容裡不要寫“XXX→XXX”或“回覆XXX：”",
];
const TURN_TYPO_FIXES = new Map(TURN_TYPO_FIXED_LINES.map(line => [line.split("輪回覆").join("輪迴復"), line]));

export function adaptTurnTypoFactoryText(content: string): string {
    if (!content || !content.includes("輪迴復")) return content;
    return content.split("\n").map(line => TURN_TYPO_FIXES.get(line) ?? line).join("\n");
}

// ── 手記：用語、quote 範例、長度，以及劃掉的原句不要寫進正文 ──────────
export const DIARY_KIND_RULE = "- 日記不是正式報告，可以是碎碎念、記錄、吐槽、待辦、回顧、塗改痕跡或夾一張文字圖片。";
export const DIARY_JSON_ONLY_RULE = "- 只輸出 JSON，不要輸出 Markdown、解釋、程式碼區塊、動作標籤或閒聊內容";
export const DIARY_BODY_RULE =
    "- title 是日記標題，可以短一點；body 是完整正文，大約 150 到 400 字，可以在 JSON 字串裡用 \\n 分段；有塗改的地方，body 只放改過的句子，劃掉的原句只寫在 correction 的 text";
export const DIARY_JSON_EXAMPLE =
    '{"title":"標題","mood":"可選心情","weather":"可選天氣","tags":["標籤"],"body":"完整正文","blocks":[{"type":"paragraph","text":"段落文字"},{"type":"quote","text":"單獨寫下的一句話"},{"type":"correction","text":"被劃掉的話","replacement":"改寫的話"},{"type":"todo","title":"待辦","items":[{"text":"事項","done":false}]},{"type":"image","caption":"文字圖片標題","description":"圖片內容描述"}]}';
const PREV_DIARY_IMAGE_RULE = "- image 表示一張貼在日記裡的文字圖片或照片描述，只寫 caption 和 description，不要輸出真實圖片連結";
export const DIARY_IMAGE_RULE = `${PREV_DIARY_IMAGE_RULE}；description 只寫可見畫面，有人入鏡時寫全名`;
const LEGACY_DIARY_LINES: ReadonlyMap<string, string> = new Map([
    [PREV_DIARY_IMAGE_RULE, DIARY_IMAGE_RULE],
    ["- 日記不是正式報告，可以是碎碎念、記錄、吐槽、待辦、復盤、塗改痕跡或夾一張文字圖片。", DIARY_KIND_RULE],
    ["- 只輸出 JSON，不要輸出 Markdown、解釋、程式碼塊、動作標籤或閒聊內容", DIARY_JSON_ONLY_RULE],
    ["- title 是日記標題，可以短一點；body 是完整正文，可以在 JSON 字串裡用 \\n 分段", DIARY_BODY_RULE],
    [DIARY_JSON_EXAMPLE.replace('{"type":"quote","text":"單獨寫下的一句話"},', ""), DIARY_JSON_EXAMPLE],
]);

export function adaptDiaryFactoryText(content: string): string {
    if (!content || !content.includes("<diary_entry_instruction>")) return content;
    return content.split("\n").map(line => LEGACY_DIARY_LINES.get(line) ?? line).join("\n");
}

// ── 發照片：寫清楚誰入鏡、誰拍的，生圖才知道帶誰的參考圖 ──────────
/** 有人入鏡時畫面要寫到什麼。NovelAI 吃的是短標籤，那條路拿掉這句（見 adaptPhotoFactoryText） */
const PHOTO_SCENE_RULE = "有人入鏡就寫他正在做什麼、手在哪、看哪裡、拍得多近，禁止只寫一個名詞。";
const PREV_PHOTO_WHO_RULE =
    "- 描述開頭寫清楚誰入鏡、誰拍的：入鏡的每個人都寫全名，禁止用代稱或代名詞；寫明是自拍、別人幫忙拍，還是{{char}}拍別人或拍東西。拍的是別人或東西時，{{char}}是拍攝者，禁止寫成自己入鏡。沒有人入鏡就寫明畫面裡沒有人。";
const PREV_GROUP_PHOTO_WHO_RULE =
    "- 描述開頭寫清楚誰入鏡、誰拍的：入鏡的每個人都寫全名，禁止用代稱或代名詞；寫明是自拍、別人幫忙拍，還是發圖的角色拍別人或拍東西。拍的是別人或東西時，發圖的角色是拍攝者，禁止寫成自己入鏡。沒有人入鏡就寫明畫面裡沒有人。";
/** 一個人的時候照片從哪來：不寫這句，他會編一個朋友出來幫他拍 */
const PHOTO_ALONE_RULE = "身邊沒有人時寫自拍、對鏡拍或手機架著拍，禁止編出別人幫忙拍。";
const PHOTO_WHO_RULE = PREV_PHOTO_WHO_RULE + PHOTO_ALONE_RULE + PHOTO_SCENE_RULE;
const GROUP_PHOTO_WHO_RULE = PREV_GROUP_PHOTO_WHO_RULE + PHOTO_ALONE_RULE + PHOTO_SCENE_RULE;
const PHOTO_REFERENCE_NOTE = "（畫面裡有任何角色入鏡就使用參考圖，不限發圖的人；只有景物、食物或物件時不使用參考圖。）";
export const PRIVATE_PHOTO_FORMAT = `【格式】[照片:使用參考圖:描述] 或 [照片:不使用參考圖:描述]${PHOTO_REFERENCE_NOTE}\n${PHOTO_WHO_RULE}`;
export const GROUP_PHOTO_FORMAT = `【格式】[角色名]: [照片:使用參考圖:描述] 或 [角色名]: [照片:不使用參考圖:描述]${PHOTO_REFERENCE_NOTE}\n${GROUP_PHOTO_WHO_RULE}`;
const PREV_MOMENTS_PHOTO_BASE = "- **照片裡有任何角色入鏡，必須輸出[照片:使用參考圖:照片描述]；只有景物、食物或物件時，才輸出[照片:不使用參考圖:照片描述]。**";
const MOMENTS_PHOTO_BASE = `${PREV_MOMENTS_PHOTO_BASE}照片描述只寫可見畫面，不寫心理、聲音、劇情。`;
export const MOMENTS_PHOTO_RULE = `${MOMENTS_PHOTO_BASE}\n${PHOTO_WHO_RULE}`;
const MOMENTS_ACTION_PHOTO_BASE = "- 照片裡有任何角色入鏡，必須使用參考圖；只有景物、食物或物件時，才不使用參考圖。";
export const MOMENTS_ACTION_PHOTO_RULE = `${MOMENTS_ACTION_PHOTO_BASE}\n${PHOTO_WHO_RULE}`;
export const GROUP_MOMENTS_PHOTO_RULE = `${MOMENTS_ACTION_PHOTO_BASE}\n${GROUP_PHOTO_WHO_RULE}`;
const LEGACY_PHOTO_RULES: ReadonlyArray<readonly [string, string]> = [
    [PREV_PHOTO_WHO_RULE, PHOTO_WHO_RULE],
    [PREV_GROUP_PHOTO_WHO_RULE, GROUP_PHOTO_WHO_RULE],
    [PREV_PHOTO_WHO_RULE + PHOTO_SCENE_RULE, PHOTO_WHO_RULE],
    [PREV_GROUP_PHOTO_WHO_RULE + PHOTO_SCENE_RULE, GROUP_PHOTO_WHO_RULE],
    [PREV_MOMENTS_PHOTO_BASE, MOMENTS_PHOTO_BASE],
    ["【示例】[照片:使用參考圖:雨夜計程車後座，{{char}}側臉貼著車窗，霓虹燈光在車窗玻璃上暈開紅藍光斑，近景特寫，昏暗氛圍]", PRIVATE_PHOTO_EXAMPLE],
    ["今天跑了趟山路，彎道和風都是自由的味道。  下次有人要一起嗎？副駕位置長期招募勇敢乘客 😎", MOMENTS_PHOTO_EXAMPLE[0]],
    ["[照片:不使用參考圖:車窗外的盤山公路]", MOMENTS_PHOTO_EXAMPLE[1]],
    ["【格式】[照片:使用參考圖:描述] 或 [照片:不使用參考圖:描述]（生成{{char}}照片時必須使用參考圖，場景可不使用參考圖。）", PRIVATE_PHOTO_FORMAT],
    ["【格式】[角色名]: [照片:使用參考圖:描述] 或 [角色名]: [照片:不使用參考圖:描述]（生成角色本人照片時必須使用參考圖，場景可不使用參考圖。）", GROUP_PHOTO_FORMAT],
    ["- **照片中只要出現{{char}}本人，必須輸出[照片:使用參考圖:照片描述]；只有畫面完全不出現{{char}}、僅為景物、食物或物件時，才輸出[照片:不使用參考圖:照片描述]。**", MOMENTS_PHOTO_RULE],
    ["- 照片中只要出現{{char}}本人，必須使用參考圖；只有畫面完全不出現{{char}}、僅為景物、食物或物件時，才不使用參考圖。", MOMENTS_ACTION_PHOTO_RULE],
    ["- 照片中只要出現發帖角色本人，必須使用參考圖；只有畫面完全不出現該角色、僅為景物、食物或物件時，才不使用參考圖。", GROUP_MOMENTS_PHOTO_RULE],
];
const LEGACY_PHOTO_LINES = new Map(LEGACY_PHOTO_RULES);

export function usesNovelAi(): boolean {
    try { return loadImageGenerationSettings().provider === "novelai"; } catch { return false; }
}

/** 發照片的說明：整行仍是舊出廠原文才換；改過的行不動。 */
export function adaptPhotoFactoryText(content: string): string {
    if (!content || !content.includes("參考圖")) return content;
    const text = content.split("\n").map(line => LEGACY_PHOTO_LINES.get(line) ?? line).join("\n");
    return usesNovelAi() ? text.split(PHOTO_SCENE_RULE).join("").split(PHOTO_SCENE_SLOTS).join("") : text;
}

// ── 語音條：說話要像在錄音，不寫成書面句子 ──────────
const LEGACY_PRIVATE_VOICE_FORMAT = "【格式】[語音條:語音內容文字]（只寫說出口的話，禁止任何形式的動作描寫）";
const LEGACY_GROUP_VOICE_FORMAT = "【格式】[角色名]: [語音條:語音內容文字]（只寫說出口的話，禁止任何形式的動作描寫）";
const PREV_PRIVATE_VOICE_FORMAT = `${LEGACY_PRIVATE_VOICE_FORMAT}要像真的按著錄音鍵講話：語氣詞、停頓、句子長短照{{char}}的個性和當下心情，禁止寫成書面句子。`;
const PREV_GROUP_VOICE_FORMAT = `${LEGACY_GROUP_VOICE_FORMAT}要像真的按著錄音鍵講話：語氣詞、停頓、句子長短照這個角色的個性和當下心情，禁止寫成書面句子。`;
/** 照電話的講法：同一個聲音唸連著講的口語才自然，單獨一句打字的短句唸起來是平的 */
const prevVoiceRule = (who: string, self: string) => `這段會直接唸出聲音給${who}聽，照講電話的樣子說：一口氣連著講的純口語，想到哪說到哪，句子之間接得上，語氣詞、口頭禪、停頓照${self}的個性。長短照${self}的個性和當下心情，沒什麼好說就短，有話要說就連著說幾句；禁止每則都一樣長，禁止為了湊長度重複。禁止寫成打字聊天的短句或書面句子，禁止表情符號和換行。`;
/** 有長有短；她指定要聽哪句就說哪句；說完不再打字收尾 */
const voiceRule = (who: string, self: string) => `這段會直接唸出聲音給${who}聽，照講電話的樣子說：連著講的純口語，句子之間接得上，語氣詞、口頭禪、停頓照${self}的個性和當下心情。長短看當下：隨口應一聲就幾個字，聊開了、有事要說就講長；禁止連著好幾條都差不多長，禁止每條都長，也禁止每條都短，禁止為了湊長度重複。${who}指定要聽哪一句、或說一句就好時，只說那句，禁止先鋪陳或調侃；照設定不肯說，就照個性回。說完就停，禁止再補一則打字替這條語音收尾、解釋，或問${who}滿不滿意；真的有另一件事才另外傳。禁止寫成打字聊天的短句或書面句子，禁止表情符號和換行。`;
export const PRIVATE_VOICE_FORMAT = `${LEGACY_PRIVATE_VOICE_FORMAT}${voiceRule("{{user}}", "{{char}}")}`;
export const GROUP_VOICE_FORMAT = `${LEGACY_GROUP_VOICE_FORMAT}${voiceRule("群裡的人", "這個角色")}`;
const LEGACY_VOICE_LINES: ReadonlyMap<string, string> = new Map([
    [`${LEGACY_PRIVATE_VOICE_FORMAT}${prevVoiceRule("{{user}}", "{{char}}")}`, PRIVATE_VOICE_FORMAT],
    [`${LEGACY_GROUP_VOICE_FORMAT}${prevVoiceRule("群裡的人", "這個角色")}`, GROUP_VOICE_FORMAT],
    [LEGACY_PRIVATE_VOICE_FORMAT, PRIVATE_VOICE_FORMAT],
    [PREV_PRIVATE_VOICE_FORMAT, PRIVATE_VOICE_FORMAT],
    [LEGACY_GROUP_VOICE_FORMAT, GROUP_VOICE_FORMAT],
    [PREV_GROUP_VOICE_FORMAT, GROUP_VOICE_FORMAT],
]);
const CALL_MOOD_RULES: ReadonlyArray<readonly [string, string]> = [
    [PREV_VOICE_CALL_MOOD_RULE, VOICE_CALL_MOOD_RULE],
    [PREV_VIDEO_CALL_MOOD_RULE, VIDEO_CALL_MOOD_RULE],
    [PREV_CALL_EXAMPLE_LINES[0], CALL_EXAMPLE_LINES[0]],
    [PREV_CALL_EXAMPLE_LINES[1], CALL_EXAMPLE_LINES[1]],
];
/** 語音條、通話的說明：整行仍是舊出廠原文才換；改過的行不動 */
export function adaptVoiceFactoryText(content: string): string {
    if (!content) return content;
    if (/<(?:voice|video)_call_format>/.test(content)) return CALL_MOOD_RULES.reduce((text, [legacy, fresh]) => swapWholeLines(text, legacy, fresh), content);
    if (!content.includes("[語音條:")) return content;
    return content.split("\n").map(line => LEGACY_VOICE_LINES.get(line) ?? line).join("\n");
}

// ── 小紅書用字：「點贊」→「點讚」、「回覆物件」→「回覆對象」──────────
// 只換整行仍與舊出廠原文相同的；改過的行原樣送出，解析時兩種寫法都認。
/** 舊出廠用字（用來比對，不能改） */
export function toLegacyXiaohongshuWording(text: string): string {
    return text.split("點讚").join("點贊").split("回覆對象").join("回覆物件");
}
export const XIAOHONGSHU_WORDING_LINES: readonly string[] = [
    "以下是小紅書候選筆記、已有評論和點讚/收藏數量：",
    "- {{char}}自己發布的內容需要輸出點讚數、收藏數、評論數和前兩個點讚/收藏暱稱，並附帶 3 到 8 條評論；評論主要來自小紅書路人，但可以有 1~2 條由{{char}}自己作為筆記作者出現來回應路人",
    "- 發帖下的評論可以包含樓中樓；如需樓中樓，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的評論編號",
    "- 當{{char}}本人作為發帖下的評論作者出現時，[評論N作者] 直接填 {{char}}，並用 [評論N回覆對象] 指向你回應的路人評論編號",
    "- 點讚、收藏由{{char}}自己判斷，填 是 或 否",
    "- 樓中樓關係用 [延伸M回覆對象] 表示，值為：主評論 或 延伸K（K 是同一條 #評論N 下前面已經出現過的延伸編號）",
    "[點讚]是或否",
    "[延伸1回覆對象]主評論",
    "[延伸2回覆對象]主評論 或 延伸1",
    "[點讚]數字",
    "[點讚使用者1]路人暱稱",
    "[點讚使用者2]路人暱稱",
    "[評論2回覆對象]評論1",
    "[評論3回覆對象]評論1",
    "這裡包含筆記標題、正文、TAG、圖片內容、已有評論、點讚/收藏數量，以及作者公開顯示資訊：",
    "- 點讚、收藏、關注作者都由{{char}}自己判斷，填 是 或 否",
    "- 樓中樓關係用 [延伸N回覆對象] 表示，值為：主評論 或 延伸M（M 是前面已經出現過的延伸編號）",
    "- 點讚和收藏由{{char}}自己判斷，填 是 或 否",
    "這裡包含身份提示、當前筆記、當前觸發的 @ 評論、被回覆對象和已有評論：",
    "- 只生成回覆評論內容，不要輸出點讚、收藏或關注欄位",
];
const XIAOHONGSHU_WORDING_FIXES = new Map(XIAOHONGSHU_WORDING_LINES.map(line => [toLegacyXiaohongshuWording(line), line]));

// ── 小紅書用字第二批：英文句換成繁體、「釋出」這類轉壞的字 ──────────
// 舊出廠原文（用來比對，不能改）；整行相同才換，自己改過的行原樣送出。
const XIAOHONGSHU_LINE_REWRITES = new Map<string, string>([
    [
        "All generated comments and replies must come from NPC Xiaohongshu strangers, not from the post author.",
        "所有評論和回覆都來自小紅書陌生網友，不能是發文的人。",
    ],
    [
        "The post author must never appear as a generated commenter, replier, liker, saver, follower, or private-message sender.",
        "發文的人不能出現在點讚、收藏、關注的暱稱裡，也不能是私信的傳送者。",
    ],
    [
        "Do not use the user's nickname, Xiaohongshu ID, profile name, configured persona name, or wording such as \"樓主\", \"本人\", or \"我自己\" to imply the user is interacting with their own note.",
        "不要用使用者的暱稱、小紅書帳號或設定的名字，也不要用「樓主」「本人」「我自己」的口氣，寫成使用者在自己的筆記下互動。",
    ],
    [
        "- Xiaohongshu comments must come from strangers. In most cases, these users have no way to know {{char}}'s private life unless {{char}} is a public figure; do not use acquaintances from Moments, group chats, or private chats.",
        "- 評論要來自陌生網友；除非{{char}}是公眾人物，他們通常不會知道{{char}}的私生活。不要拿朋友圈、群聊或私聊裡認識的人來當網友。",
    ],
    [
        "根據對話物件、使用者剛發的私信、歷史私信和相關筆記資訊，生成自然的私信回覆。",
        "根據對話對象、使用者剛發的私信和歷史私信，生成自然的私信回覆；有附上筆記時，對方就是看了那篇筆記才來私信的。",
    ],
]);
const XIAOHONGSHU_WORD_FIXES: ReadonlyArray<[string, string]> = [
    ["釋出", "發布"],
    ["教程", "教學"],
    ["網路黑話", "網路用語"],
    ["可用黑話", "可用網路用語"],
    ["不裝逼", "不裝腔作勢"],
    ["營銷號", "行銷帳號"],
    ["並回復", "並回覆"],
    // 網友改台灣口吻
    ["種草", "推坑"],
    ["蹲後續", "敲碗後續"],
];
export const XIAOHONGSHU_OLD_LINES: readonly string[] = [
    "內容可以是生活分享、吐槽、求助、種草、城市日常、情緒記錄、教程、穿搭、美食、學習、工作、旅行等。",
    "- 筆記以碎片化、去精緻化的日常分享為主，標題正文口語化、可用網路黑話/表情/不完整句，不煽情、不裝逼、不寫小作文；多種形式並存（吐槽、疑問、求助、種草、踩雷、曬圖、碎碎念等）。",
    "[正文]釋出文案",
    "你正在模擬小紅書陌生網友對使用者剛釋出筆記的互動。",
    "All generated comments and replies must come from NPC Xiaohongshu strangers, not from the post author.",
    "The post author must never appear as a generated commenter, replier, liker, saver, follower, or private-message sender.",
    "Do not use the user's nickname, Xiaohongshu ID, profile name, configured persona name, or wording such as \"樓主\", \"本人\", or \"我自己\" to imply the user is interacting with their own note.",
    "- 評論要短、口語化，像隨手一打的真實評論，可用黑話/表情/不完整句；不煽情、不裝逼、不寫小作文。",
    "- 私信也要口語自然，別像客服或營銷號。",
    "- 回覆像真實評論區接話，短、口語、就事論事，可用黑話/表情/梗；不寫小作文、不煽情、不裝逼。",
    "- 評論短、口語化、就事論事，可用黑話/表情/梗；不寫小作文、不煽情、不裝逼，別像機器人總結。",
    "根據對話物件、使用者剛發的私信、歷史私信和相關筆記資訊，生成自然的私信回覆。",
    "別客服腔、別營銷號腔，符合這個陌生網友的身份和性格，自然像真人私聊。",
    "- 以碎片化、去精緻化的日常分享為主，使用口語、網路黑話、表情等加強日常不經意感，*不煽情、不裝逼。*",
    "- 同時輸出 1 條{{char}}自己釋出的小紅書內容；每次由{{char}}自行選擇普通筆記或影片筆記，只輸出其中一種",
    "- {{char}}自己釋出的內容需要輸出點讚數、收藏數、評論數和前兩個點讚/收藏暱稱，並附帶 3 到 8 條評論；評論主要來自小紅書路人，但可以有 1~2 條由{{char}}自己作為筆記作者出現來回應路人",
    "- Xiaohongshu comments must come from strangers. In most cases, these users have no way to know {{char}}'s private life unless {{char}} is a public figure; do not use acquaintances from Moments, group chats, or private chats.",
    "- {{char}}的評論要短、口語化，像隨手一打的真實評論，可用網路黑話、表情、不完整句；不煽情、不裝逼、不寫小作文。",
    "你正在以{{char}}的身份檢視小紅書評論區，並回復當前觸發的評論或回覆。",
    "- 回覆要像真實評論區接話，短、口語化、就事論事，可用黑話/表情/梗；不寫小作文、不煽情、不裝逼。",
    "- NPC多種性格並存（尖銳/溫和/挑事/看戲/蹲後續/抬槓/跑題/求連結），禁止一邊倒誇樓主，可有不同觀點甚至拌嘴。",
    "- 延伸互動模擬真實樓中樓氛圍：禁止集體誇{{char}}，NPC多種性格並存（尖銳/溫和/挑事/看戲/蹲後續/抬槓），可互相搭話、有不同觀點甚至拌嘴。",
    "- 筆記以碎片化、去精緻化的日常分享為主，標題正文口語化、可用網路用語/表情/不完整句，不煽情、不裝腔作勢、不寫小作文；多種形式並存（吐槽、疑問、求助、種草、踩雷、曬圖、碎碎念等）。",
    "- 角色與評論區的互動，禁止世界以{{char}}為中心誇誇和吹捧，評論區可體現出不一樣的觀點，NPC不臉譜化，多種性格同時存在（比如尖銳的、溫和的、挑事的、看戲的、蹲後續等等）",
    "- 評論區延伸互動禁止一邊倒誇{{char}}或誇作者；NPC不臉譜化，多種性格並存（尖銳的、溫和的、挑事的、看戲的、蹲後續的、跑題的、抬槓的），可體現不同觀點甚至輕微爭執。",
    "- 評論區禁止一邊倒誇作者；NPC不臉譜化，多種性格並存（尖銳的、溫和的、挑事的、看戲的、蹲後續的、跑題的、抬槓的、求連結的），可體現不同觀點甚至輕微爭執。",
    "- 評論區禁止一邊倒誇樓主；NPC不臉譜化，多種性格並存（尖銳/溫和/挑事/看戲/蹲後續/抬槓/跑題），可有不同觀點甚至輕微爭執。",
    "內容可以是生活分享、吐槽、求助、種草、城市日常、情緒記錄、教學、穿搭、美食、學習、工作、旅行等。",
];
function rewriteXiaohongshuLine(line: string): string {
    return XIAOHONGSHU_LINE_REWRITES.get(line) ?? XIAOHONGSHU_WORD_FIXES.reduce((text, [from, to]) => text.split(from).join(to), line);
}
/** 舊出廠行 → 現在的出廠行（「點贊」那一版也對得到） */
export const XIAOHONGSHU_FACTORY_UPGRADES: ReadonlyMap<string, string> = new Map(
    XIAOHONGSHU_OLD_LINES.flatMap(line => [[line, rewriteXiaohongshuLine(line)], [toLegacyXiaohongshuWording(line), rewriteXiaohongshuLine(line)]] as Array<[string, string]>),
);

export function adaptXiaohongshuFactoryText(content: string): string {
    if (!content || !content.includes("<xiaohongshu_")) return content;
    return content.split("\n").map(line => XIAOHONGSHU_FACTORY_UPGRADES.get(line) ?? XIAOHONGSHU_WORDING_FIXES.get(line) ?? line).join("\n");
}

// ── 劇情、漫卷、冒險、閱讀：錯字、大陸用語、前後打架的幾行 ──────────
const SPOKEN_DIALOGUE_RULE = "對白要像真的說出口的話，語氣詞、停頓、長短照說話的人的人設和當下情緒；禁止把旁白的文學句子放進對白";
const LEGACY_STORY_DIALOGUE_LINE = "- 允許人物對白和敘述混排，但整體必須保持自然流暢";
const LEGACY_VN_DIALOGUE_LINE = "- 允許動作描寫、環境描寫、神態描寫作為旁白幀";
export const STORY_DIALOGUE_LINE = `${LEGACY_STORY_DIALOGUE_LINE}；${SPOKEN_DIALOGUE_RULE}`;
export const VN_DIALOGUE_LINE = `${LEGACY_VN_DIALOGUE_LINE}；${SPOKEN_DIALOGUE_RULE}`;
const STORY_APP_FIXES: ReadonlyMap<string, string> = new Map([
    [LEGACY_STORY_DIALOGUE_LINE, STORY_DIALOGUE_LINE],
    [LEGACY_VN_DIALOGUE_LINE, VN_DIALOGUE_LINE],
    ["- <content> 中寫劇情正文，不要拆成多條微信短訊息", "- <content> 中寫劇情正文，不要拆成多條手機短訊息"],
    ["- 禁止輸出紅包、轉賬、表情包、拍一拍、名片、語音通話、視訊通話等聊天協議指令", "- 禁止輸出紅包、轉帳、表情包、拍一拍、名片、語音通話、視訊通話等聊天協議指令"],
    ["- 禁止把回覆寫成微信聊天那種一行一條的即時訊息格式", "- 禁止把回覆寫成手機聊天那種一行一條的即時訊息格式"],
    ["- 禁止輸出任何解釋性字首，例如“以下是劇情回覆”", "- 禁止在開頭加說明文字，例如「以下是劇情回覆」"],
    ['- 角色名|"臺詞" = 對話，無字首 = 旁白', '- 角色名|"臺詞" = 對話，前面沒有角色名 = 旁白'],
    ["- 情緒變化時切換 sprite，從【可用立繪】中選擇合適的表情", "- 有可用立繪時，情緒變化就切換 sprite，從【可用立繪】中選擇合適的表情"],
    ["- 禁止輸出任何解釋性字首", "- 禁止在開頭加說明文字"],
    ['<scene bg="咖啡廳" sprite="微笑">', '<scene bg="咖啡廳" sprite="{{char}}/微笑">'],
    ['<scene sprite="落寞">', '<scene sprite="{{char}}/落寞">'],
    ["- 禁止用嚴肅、沉重、一本正經的語氣，你在和朋友玩桌遊，不是在拯救世界", "- 禁止用嚴肅、沉重、一本正經的語氣，你在和朋友玩桌遊，不是在拯救世界；說話方式仍以你的性格為準，安靜或嚴肅的角色照自己的樣子玩"],
    ['- 涉及{{user}}時一律用"你"稱呼（對話和動描都是），不要用第三人稱叫名字', '- speech 裡提到{{user}}時用"你"；action 會交給主持人裁定，提到{{user}}時寫名字「{{user}}」，不要寫"你"'],
    ["示例：{\"speech\":\"等等。\",\"action\":\"示意你別出聲。\\n\\n然後輕輕推開門。\",\"emotion\":\"worried\",\"affinity\":0}", "示例：{\"speech\":\"等等。\",\"action\":\"示意{{user}}別出聲。\\n\\n然後輕輕推開門。\",\"emotion\":\"worried\",\"affinity\":0}"],
    ["- 可以插科打諢、吐槽劇情、調侃{{user}}、開玩笑", "- 可以插科打諢、吐槽劇情、調侃{{user}}、開玩笑；玩笑只能用這場冒險的世界裡有的東西，禁止提那個世界沒有的事物（冒險本身在現代世界時，現代的東西照常可以用）"],
    ["回答長度控制在 60-160 箇中文字；如果問題很尖銳，可以短一點，但必須有細節。", "回答長度控制在 60-160 個中文字；如果問題很尖銳，可以短一點，但必須有細節。"],
    ["回覆簡短自然，像朋友間的討論，不要寫長文分析。", "像聊天一樣回，1 到 3 句；{{user}}想深聊時可以多寫。"],
    ["請以{{char}}的口吻對其中你覺得有趣的段落髮表評論。", "請以{{char}}的口吻對其中你覺得有趣的段落發表評論。"],
    ["- <options>\"選項A\"|\"選項B\"</options> 需要使用者選擇時輸出", "- <options>\"選項A\"|\"選項B\"</options> 需要使用者選擇時輸出；選項裡說出口的話用「」包住，動作直接寫，不加「」"],
    [LEGACY_ANNOTATION_REACT_RULE, ANNOTATION_REACT_RULE],
    [LEGACY_DISCUSS_FOCUS_LINE, DISCUSS_FOCUS_LINE],
]);
const STORY_APP_BLOCK = /<(?:story_output_format|vn_output_format|adventure_instruction|reading_instruction)>/;
const VN_TEMPLATE_NOTE = "【模板】（只示範格式；場景、立繪換成上面清單裡的）";

/** 整行仍與舊出廠原文相同才換；改過的行原樣保留 */
export function adaptStoryAppFactoryText(content: string): string {
    if (!content || !STORY_APP_BLOCK.test(content)) return content;
    const vn = content.includes("<vn_output_format>");
    return content.split("\n").map(line => vn && line === "【模板】" ? VN_TEMPLATE_NOTE : STORY_APP_FIXES.get(line) ?? line).join("\n");
}

/** 組裝時對任何條目呼叫：只換仍與舊版出廠原文逐字相同的部分，沒命中原樣回傳。 */
export function adaptPresetFactoryText(raw: string): string {
    let content = raw;
    for (const [legacy, fresh] of LEGACY_ROUND_SUMMARY_RULES) content = swapWholeLines(content, legacy, fresh);
    return swapWholeLines(adaptDiaryFactoryText(adaptStoryAppFactoryText(adaptXiaohongshuFactoryText(adaptVoiceFactoryText(adaptPhotoFactoryText(adaptTurnTypoFactoryText(adaptCalendarFactoryText(adaptGroupChatFactoryText(adaptMomentsCommentFactoryText(content))))))))), LEGACY_MOMENTS_DM_EXAMPLE, MOMENTS_DM_EXAMPLE);
}
