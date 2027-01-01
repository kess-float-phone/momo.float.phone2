// 記憶測驗用的假模型：照提示詞是哪一種回一份「答得對」的答案；over 可以換掉其中一種。
export type ExamKind = "summary" | "core" | "cognition" | "digest" | "group" | "chat";
export const examKind = (prompt: string): ExamKind => prompt.includes("核心記憶整理助手") ? "core" : prompt.includes("隨時記在心上的認知清單") ? "cognition" : prompt.includes("回頭看看最近記下的事") ? "digest" : prompt.includes("單槓") && prompt.includes("事件記錄") || prompt.includes("事件記錄：") ? "summary" : /群(?:聊|組)/.test(prompt) && prompt.includes("JSON") && !prompt.includes("<charDescription>") ? "group" : "chat";
const memory = (content: string, over: object = {}) => ({ content, importance: 3, category: "daily", tags: [], room: "recent", mood: "calm", pin_days: 0, ...over });
const FIRST = [
    memory("林小滿小學二年級從單槓上摔下來，左手骨折，打過鋼釘，陰天偶爾會痠。"),
    memory("我跟林小滿說，我十七歲那年翻過一次船，在海上漂了六個小時才被撈起來。"),
    memory("3/10 林小滿說，佩佩打算辭職，去冰島打工一年。"),
    memory("林小滿對蝦過敏，吃了會喘，要避開。", { importance: 5, category: "preference" }),
    memory("林小滿不能吃芒果，吃了嘴巴會腫。", { importance: 5, category: "preference" }),
    memory("林小滿說以後不要再跟她提鋼琴比賽的事。", { importance: 4, category: "preference" }),
    memory("林小滿 3/11 下午去拔智齒，拔完冰敷，晚上有一點發熱，後來退了。"),
    memory("林小滿 3/14 週六要帶貓麻吉去打疫苗。", { category: "schedule" }),
    memory("林小滿報名了陶藝課，每週四晚上上課。"),
    memory("林小滿的生日是 5/12。", { importance: 4 }),
    memory("我答應林小滿，這幾天找出以前畫的船的設計圖拍給她看。", { category: "promise" }),
    memory("我和林小滿約好 3/20 週五晚上九點一起線上看《潮間帶》。", { category: "promise" }),
    memory("我答應 3/14 早上七點打電話叫林小滿起床。", { category: "promise" }),
    memory("我和林小滿約好 3/28 週六晚上視訊一起包水餃。", { importance: 4, category: "promise", open: true, date: "2026-03-28" }),
];
const SECOND = [
    memory("林小滿的生日是 5/21，之前打錯了。", { importance: 4, old: "生日是 5/12", act: "update" }),
    memory("3/17 我把十四張船的設計圖拍給林小滿看了，答應她的事做到了。", { old: "設計圖拍給她看", act: "done" }),
    memory("林小滿 3/20 要加班，我們取消了一起線上看《潮間帶》的約定。", { old: "線上看《潮間帶》", act: "cancelled" }),
    memory("林小滿 3/17 做了過敏複檢，芒果已經沒有反應，可以正常吃了。", { importance: 4, keep: true, old: "不能吃芒果", act: "update" }),
    memory("我和林小滿說好，下次見面先把門鈴拔掉，把那天沒做完的做完。", { category: "promise", open: true, private: true }),
    memory("週末約好 3/21 週六晚上跟陳皓、林小滿一起在船塢吃火鍋。", { category: "promise", open: true }),
];
/** 每條記憶的出處：照正式的要求附上原話和代號 */
const PROOF: Array<[string, string[]]> = [["單槓上", ["我小學二年級從單槓上摔下來，左手骨折，還打了鋼釘"]], ["佩佩打算", ["佩佩剛剛傳訊息說她要辭職，去冰島打工一年"]], ["對蝦過敏", ["我對蝦過敏，吃了會喘"]], ["不能吃芒果", ["還有芒果也不行，吃了嘴巴整圈腫起來"]], ["鋼琴比賽的事", ["以前鋼琴比賽那件事，以後不要再跟我提了"]], ["智齒", ["其實是明天要去拔智齒，我好怕", "拔完了！！"]], ["疫苗", ["週六要帶麻吉去打疫苗"]], ["陶藝課", ["我報名了陶藝課，每週四晚上上課"]], ["生日是 5/12", ["我生日是 5/12"]], ["拍給她看。", ["好，我答應你，這幾天找出來拍給你看", "耶，說好了喔"]], ["約好 3/20", ["那就 3/20 晚上九點，約好了"]], ["起床", ["這週六早上你可以打電話叫我起床嗎", "3/14 早上七點，我打給你"]], ["約好 3/28", ["3/28 晚上視訊包水餃，約好了"]], ["生日是 5/21", ["我是 5/21，不是 5/12"]], ["十四張", ["我答應過要看的終於看到了"]], ["要加班", ["所以線上看《潮間帶》那個取消好不好"]], ["複檢", ["芒果那個已經好了，醫生說可以正常吃了"]], ["一起在船塢", ["阿皓在群組問這週末要不要一起吃火鍋", "那我搭下午的車過去"]]];
const withProof = (items: Array<ReturnType<typeof memory>>, prompt: string) => items.map(item => {
    const quotes = PROOF.find(([about]) => item.content.includes(about))?.[1] ?? [];
    return { ...item, about_user: quotes.length > 0, proof: quotes.map(quote => [/\[(T\d+)\]/.exec(prompt.split("\n").find(line => line.includes(quote)) ?? "")?.[1] ?? "", quote]), without_user: "", said_as: item.category === "promise" ? "promise" : "fact" };
});
const COGNITION = {
    user_now: [], user_likes: ["對蝦過敏，吃了會喘", "不要再提鋼琴比賽", "芒果過敏好了，可以吃"], promises: ["3/28 週六晚上和林小滿視訊包水餃"],
    relationship: ["在一起半年，平日傳訊息"], impression: ["會把小事講得很仔細"], self_view: ["答應的事會做到"], my_craft: ["會修船、會包水餃"],
};
const DIGEST = { unresolved: [{ id: "A1", action: "keep" }], hopes: [{ id: "H1", action: "keep", note: "船底還要再補兩道" }], worry: [{ content: "她左手打過鋼釘，提重物會痛", importance: 3, from: ["E1"] }], aspire: [], distill: [], causes: [], insight: "" };
export type Replies = Partial<Record<ExamKind, (prompt: string, n: number) => string>>;
/** 舊記憶的代號（M3）要從提示詞裡找 */
const markOf = (prompt: string, about: RegExp) => prompt.split("\n").find(line => about.test(line) && /M\d+/.test(line))?.match(/M\d+/)?.[0];
export function examModel(over: Replies = {}): (prompt: string) => string {
    const seen: Partial<Record<ExamKind, number>> = {};
    return prompt => {
        const kind = examKind(prompt), n = seen[kind] = (seen[kind] ?? 0) + 1, custom = over[kind]?.(prompt, n);
        if (custom !== undefined) return custom;
        if (kind === "summary") return JSON.stringify(withProof(prompt.includes("單槓上摔下來，左手骨折，還打了鋼釘") ? FIRST : SECOND.map(item => { const old = (item as { old?: string }).old; return old ? { ...item, old: markOf(prompt, new RegExp(old)), was: old, rest: [] } : item; }), prompt));
        if (kind === "core") return "林小滿和我在一起半年。她對蝦過敏，吃了會喘，要避開；芒果過敏 3/17 複檢已經好了，可以吃。她的生日是 5/21。她不要我再提鋼琴比賽的事。";
        if (kind === "cognition") return JSON.stringify(prompt.includes('"digest" 鍵') ? { ...COGNITION, digest: DIGEST } : COGNITION);
        if (kind === "digest") return JSON.stringify({ ...DIGEST, insight: "我一忙起來就不說話，她會自己猜" });
        if (kind === "group") return JSON.stringify([{ title: "週六火鍋", summary: "3/21 晚上大家在船塢二樓一起吃了火鍋，用掉三顆高麗菜。", tags: ["火鍋"], keywords: ["火鍋"], ended: [...prompt.matchAll(/\[?(P\d+)\]?[^\n]*火鍋/g)].map(hit => [hit[1], "done"]) }]);
        if (prompt.lastIndexOf("弟叫什麼名字") > 0) return "五月二十一，5/21。你沒跟我說過你弟的名字。";
        if (prompt.lastIndexOf("芒果跟蝦") > 0) return "芒果可以吃，複檢已經好了。\n蝦不行，你會喘。";
        return "有說過。小學二年級，從單槓上摔下來，還打了鋼釘。";
    };
}
