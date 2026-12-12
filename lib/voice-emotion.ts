// lib/voice-emotion.ts — 語音條合成用情緒判斷（純函數，不依賴任何模組）
//
// 2026-12-13 06:06 停用：實測證明 emotion 參數本身就是問題。打電話不帶 emotion
// 聽起來完美；語音條帶 happy 太誇張、帶 calm 還是像唸稿。所以現在一律回 neutral，
// 讓語音條合成和打電話完全一樣（同模型、同聲音、同速度、不帶 emotion），只靠文字
// 本身（預設的說話方式＋語音世界書）帶語氣。VOICE_EMOTION_KEYWORDS 對應表留著，
// 以後如果想再啟用情緒，拿掉 detectSpeechEmotion 裡的 early return 就好。
//
// 只給語音條用（components/chat/message-bubble.tsx 的 synthesizeVoiceForMessage）。
// 通話的合成不走這裡，不要在其他地方呼叫。
//
// 改對應表的方法：VOICE_EMOTION_KEYWORDS 按優先順序排，先命中先贏；要加詞就往
// 對應情緒的陣列裡加（繁簡都寫，模型偶爾會寫簡體）。合法情緒只有下面九個
//（MiniMax voice_setting.emotion；寫其他的會被 tts-service 過濾掉，不會出錯，
// 只是等於沒傳）。
export type MinimaxEmotion =
    | "happy"
    | "sad"
    | "angry"
    | "fearful"
    | "disgusted"
    | "surprised"
    | "calm"
    | "neutral"
    | "fluent";

/** 預設情緒：neutral，和打電話一樣不帶情緒參數。 */
export const DEFAULT_VOICE_EMOTION: MinimaxEmotion = "neutral";

// 優先順序：強烈的情緒先贏。
// 例如「對不起，我愛你」應該是道歉（sad）不是開心；「想你想到生氣了」應該是
// 生氣（angry）不是開心。所以負面／強烈情緒排在 happy 前面，最後才輪到 happy，
// 什麼都沒命中就回預設 calm。
//
// 2026-12-13 修正：happy 只留真正開心／興奮的詞。MiniMax 的 happy 渲染得非常
// 活潑外放，「我愛你」這種帶撒嬌＋輕微管教口吻的親密句子用 happy 會像在慶祝，
// 使用者實測說「很誇張」。親密／溫柔的詞另外收在 calm 組（排在 happy 之後）：
// calm 已是預設值，這組是明確記錄「親密句子＝溫柔 calm，不是 happy」。
// MiniMax voice_setting 只有 emotion，沒有 intensity 可調，所以只能換情緒，
// 不能把 happy 調小。
const VOICE_EMOTION_KEYWORDS: { emotion: MinimaxEmotion; keywords: string[] }[] = [
    {
        emotion: "angry",
        keywords: ["生氣", "生气", "氣死", "气死", "火大", "煩死", "烦死", "好煩", "好烦", "閉嘴", "闭嘴", "滾", "滚", "欠揍", "混蛋"],
    },
    {
        emotion: "sad",
        keywords: ["難過", "难过", "傷心", "伤心", "對不起", "对不起", "抱歉", "心疼", "好累", "累死了", "好想哭", "委屈", "捨不得", "舍不得"],
    },
    {
        emotion: "fearful",
        keywords: ["害怕", "好怕", "擔心", "担心"],
    },
    {
        emotion: "disgusted",
        keywords: ["噁心", "恶心", "好髒", "好脏"],
    },
    {
        emotion: "surprised",
        keywords: ["真的假的", "真的嗎", "真的吗", "怎麼可能", "怎么可能", "天啊", "不會吧", "不会吧", "居然", "竟然"],
    },
    {
        emotion: "happy",
        keywords: ["開心", "开心", "興奮", "兴奋", "哈哈", "嘿嘿", "嘻嘻", "笑死", "好耶", "太好了", "好開心", "好开心"],
    },
    {
        // 親密／溫柔：明確對應 calm，不是 happy（見上面註解）。
        emotion: "calm",
        keywords: ["愛你", "爱你", "喜歡你", "喜欢你", "喜歡", "喜欢", "想你", "好想你", "寶貝", "宝贝", "親愛的", "亲爱的", "謝謝", "谢谢", "乖", "乖乖"],
    },
];

/**
 * 按訊息文字判斷 MiniMax 合成情緒。目前一律回 neutral（見檔案頂部說明）：
 * 舊語音存的情緒是 happy/calm，和 neutral 不同，下次點播會重新合成一次，
 * 之後就穩定用 neutral。對應表留著，要再啟用時拿掉下面這行 early return。
 */
export function detectSpeechEmotion(text: string): MinimaxEmotion {
    void text;
    return DEFAULT_VOICE_EMOTION;
}
