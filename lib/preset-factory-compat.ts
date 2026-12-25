// lib/preset-factory-compat.ts — 朋友圈留言、群聊格式、群語音／視訊與群聊線下示例的內建預設新原文（讀取時相容）。
// 使用者的內建預設副本存在本機，升版會覆蓋自訂內容，所以不升版：
// 組裝時若副本裡的行仍與舊版出廠原文逐字相同，才在記憶體中換成新版；
// 改過的行對不上就原樣保留，也不回寫儲存資料。新使用者直接拿到新原文（builtin-preset 引用這裡的常數）。

// ── 朋友圈留言：照設定的關係，同群、同世界的人算認識 ──────────────────────
export const LEGACY_MOMENTS_COMMENT_RELATION_LINE =
    "你和{{user}}是朋友。評論區裡可能有其他人的評論，他們是{{user}}的其他朋友，你不認識他們。";
export const MOMENTS_COMMENT_RELATION_LINE =
    "照你和{{user}}的關係互動。評論區裡可能有其他人的評論：你認識的人（同一個群、同一個世界、你的聯絡人）就照你們的交情互動；不認識的就是{{user}}的其他朋友。";
export const LEGACY_MOMENTS_COMMENT_TONE_RULE = "- 像跟朋友互動一樣，親切自然，符合你和{{user}}的關係";
export const MOMENTS_COMMENT_TONE_RULE = "- 自然不做作，語氣和親近程度照你和{{user}}的關係";
export const LEGACY_MOMENTS_COMMENT_STRANGER_RULE = "- 看到不認識的人的評論可以忽略，也可以就內容接話，但不要假裝認識";
export const MOMENTS_COMMENT_STRANGER_RULE = "- 認識的人照認識的方式接話；不認識的人的評論可以忽略，也可以就內容接話，但不要假裝認識";

// ── 群聊格式：規則改中文、語氣照各自人設、長短自然、示例名字不照抄 ──────────
export const GROUP_PERSONA_RULE =
    "- 每個角色的語氣和用詞照各自的人設。每個 <member name> 區塊裡的資訊互相獨立，角色之間有資訊落差：不能讓一個角色說出別人區塊裡的內容，不要用全知視角。";
export const GROUP_NO_ACTION_MARKS_RULE = "- 不要用星號（*）或括號包住動作、表情或旁白。";
/** 上一版出廠原文：會把每個群都推向吵架鬥嘴，逐字相同才換新 */
export const PREV_GROUP_TENSION_RULE = "- 群裡可以吃醋、較勁、陰陽怪氣或氣氛緊繃，不必一團和氣。";
export const GROUP_TENSION_RULE = "- 群裡的氣氛照成員彼此的關係：真的有過節或在意時可以吃醋、較勁、緊繃，客氣的、上下級的就維持那樣；不必一團和氣，也不要硬製造衝突或鬥嘴。";
export const PREV_GROUP_WHO_SPEAKS_RULE = "- 不必每個角色都發言，照話題自然決定誰加入；可以來回吵好幾輪，也不必每人只講一次。";
export const GROUP_WHO_SPEAKS_RULE = "- 不必每個角色都發言，照話題和人設自然決定誰加入；可以來回好幾輪，也可以一兩句就停，不必每人只講一次。";
export const PREV_GROUP_QUESTION_RULE = "- 當{{user}}丟擲問題的時候，不要所有人都回應，有人回應，有人接話/諷刺/調侃/捧場。";
export const GROUP_QUESTION_RULE = "- {{user}}問問題時，不要所有人都回應；誰回、誰接話、誰不出聲，照各自的人設和彼此的關係。";
export const GROUP_LENGTH_RULE =
    "- 每則訊息的長短照當下情境和各自的人設：群聊裡短訊息常見，一兩個字也可以；有話要說時寫長一點也行，不必硬拆成很短的句子，也不必刻意湊長。";
export const GROUP_REALISTIC_RULE = "- 貼近角色真實的樣子：不要油膩霸總、不要生硬做作，互動要像真實生活裡會發生的。";
export const GROUP_FORMAT_STRICT_RULE = "- 下面的輸出項目可以自由選用，但格式必須完全照寫，否則系統認不出來。";
export const GROUP_PAYMENT_REPLY_RULE = "- {{user}}或角色發出轉賬、紅包或代付請求後，要適時用對應的領取或退回指令回應。";
export const GROUP_NO_TIME_RULE = "- 不要輸出時間，系統會自動顯示。";
export const GROUP_TONE_RULE = "- 口語化、可以碎片化；幽默或嚴肅、話多或寡言，照各自的人設和當下話題，不要每個人都在搞笑接梗";
export const GROUP_PHOTO_EXAMPLE =
    "【示例】（A 換成實際成員名）[A]: [照片:使用參考圖:雨夜計程車後座，A側臉貼著車窗，霓虹燈光在車窗玻璃上暈開紅藍光斑，近景特寫，昏暗氛圍]";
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
export const CALENDAR_FORMAT_RULE = "- 格式照最後的要求：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項|狀態|細節";
export const CALENDAR_EMOJI_RULE = "- emoji 段填一個最貼合該事項的表情符號（如 🏃 📚 🎬），不要留空";
export const CALENDAR_COUNT_RULE = "- 每一條都要具體；禁止用空泛的事湊數，要湊滿就寫吃飯、移動、休息這些真的會做的事";
export const CALENDAR_PLACE_RULE = "- 地點寫他的世界裡合理的具體地方；真的沒有地點才寫“無”";
export const CALENDAR_EXAMPLE = [
    "示例（只示範格式，內容照{{char}}自己的生活）：",
    "2026-03-16|週一|09:00|11:30|公司會議室|💼|跟同事對這週的進度|忙碌|先把上週沒談完的兩件事講掉",
    "2026-03-17|週二|19:00|21:00|家裡|🎬|整理書櫃，看一部電影|空閒|整理完再配飲料看",
].join("\n");
const LEGACY_CALENDAR_RULES: ReadonlyArray<readonly [string, string]> = [
    ["你正在為{{char}}生成一週日程安排。", CALENDAR_PLAN_LINE],
    ["- 必須嚴格使用這個格式：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項", CALENDAR_FORMAT_RULE],
    ["- emoji 段填一個最貼合該事項的表情符號（如 🏃 📚 🎬），想不到合適的就寫“無”", CALENDAR_EMOJI_RULE],
    ["- 每一天最多 5 條日程，寧缺毋濫", CALENDAR_COUNT_RULE],
    ["- 地點不確定時寫“無”", CALENDAR_PLACE_RULE],
    [[
        "示例：",
        "2026-03-16|週一|09:00|11:30|公司會議室|💼|部門週會",
        "2026-03-17|週二|19:00|21:00|家裡|🎬|整理書櫃並看電影",
    ].join("\n"), CALENDAR_EXAMPLE],
];

/** 日曆條目：仍是舊出廠原文的行換新；改過的行不動。整行相同才換，免得換到使用者加長過的那行。 */
export function adaptCalendarFactoryText(content: string): string {
    if (!content || !content.includes("<calendar_generation_instruction>")) return content;
    let next = `\n${content}\n`;
    for (const [legacy, fresh] of LEGACY_CALENDAR_RULES) next = next.split(`\n${legacy}\n`).join(`\n${fresh}\n`);
    return next.slice(1, -1);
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
export const GROUP_VOICE_CALL_EXAMPLE = [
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
export const GROUP_VIDEO_CALL_EXAMPLE = [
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
export const GROUP_OFFLINE_EXAMPLE = [
    `## 輸出示例${EXAMPLE_NAMES_NOTE}`,
    "<content>走廊盡頭的燈閃了一下，B 先停住腳步，像是終於忍不住，把剛才在群裡壓下去的那句話低聲問了出來。A 原本跟在後面，聽見這句後只是抬了抬眼，沒有立刻插話。氣氛一下子安靜下來，注意力自然落回了{{user}}身上。</content>",
    "<{{offlineSummaryTag}}>B 在線下追問群裡沒說透的話題，A 暫時旁觀，氣氛變得緊張。</{{offlineSummaryTag}}>",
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
    [PREV_GROUP_WHO_SPEAKS_RULE, GROUP_WHO_SPEAKS_RULE],
    [PREV_GROUP_QUESTION_RULE, GROUP_QUESTION_RULE],
    ["【示例】[蕭齊]: [照片:使用參考圖:雨夜計程車後座，蕭齊側臉貼著車窗，霓虹燈光在車窗玻璃上暈開紅藍光斑，近景特寫，昏暗氛圍]", GROUP_PHOTO_EXAMPLE],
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
    [LEGACY_MOMENTS_COMMENT_STRANGER_RULE, MOMENTS_COMMENT_STRANGER_RULE],
];

function swap(content: string, legacy: string, next: string | null): string {
    if (!content.includes(legacy)) return content;
    if (next !== null) return content.split(legacy).join(next);
    // 整行拿掉：連同前面的換行一起拿，不留空行
    return content.split(`\n${legacy}`).join("").split(legacy).join("");
}

/** 朋友圈留言條目：舊出廠原文的行換成照關係的新原文；改過的行不動。 */
export function adaptMomentsCommentFactoryText(content: string): string {
    if (!content || !content.includes("<moments_comment_instruction>")) return content;
    let next = content;
    for (const [legacy, fresh] of LEGACY_MOMENTS_RULES) next = swap(next, legacy, fresh);
    return next;
}

/** 群聊格式與可選動作條目：舊出廠原文的行換成中文新原文；改過的行不動。 */
export function adaptGroupChatFactoryText(content: string): string {
    if (!content) return content;
    let next = content;
    for (const [legacy, fresh] of LEGACY_GROUP_RULES) next = swap(next, legacy, fresh);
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

/** 組裝時對任何條目呼叫：只換仍與舊版出廠原文逐字相同的部分，沒命中原樣回傳。 */
export function adaptPresetFactoryText(content: string): string {
    return swap(adaptTurnTypoFactoryText(adaptCalendarFactoryText(adaptGroupChatFactoryText(adaptMomentsCommentFactoryText(content)))), LEGACY_MOMENTS_DM_EXAMPLE, MOMENTS_DM_EXAMPLE);
}
