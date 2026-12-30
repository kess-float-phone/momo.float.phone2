// 記憶的標準答案：84 件事，每件寫明應該記成什麼、之後怎麼問要想得起來、誰不可以知道。
// 走真正的聊天存檔 → 總結 → 存 → 想起 → 組提示詞。假模型只看得到送出去的事件文字，照規則改寫，不讀答案；
// 向量是「字＋主題」的假向量：同一個主題、只差幾個字的兩句會非常像（真的向量也是），所以抓得到併錯；語意聯想（沒有共同字詞）測不到。
import { calls, kind, setModel, type Reply } from "./memory-kit";
import { installClock, restoreClock, rng, tick, USER } from "./memory-sim";
import { textOf } from "./her-setup";
import { createCharacter, saveCharacters } from "../../../lib/character-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig, saveUserIdentities } from "../../../lib/settings-storage";
import { editChatMessage, loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions } from "../../../lib/chat-storage";
import { appendChatOfflineTurn } from "../../../lib/chat-offline-storage";
import { createOrGetStorySession, pushStoryMessage } from "../../../lib/story-storage";
import { incrementEventCounter, loadMemoryConfig, loadMemoryEntries, saveMemoryConfig } from "../../../lib/memory-storage";
import { maybeRunSummarization, runSummarizationPipeline } from "../../../lib/memory-summarizer";
import { memoryEventIso } from "../../../lib/memory-event-time";
import { zonedDateKey } from "../../../lib/memory-time-anchor";
import { isBox } from "../../../lib/memory-boxes";
import { buildChatPromptMessages } from "../../../lib/chat-engine";
import { previewGroupPromptPayload } from "../../../lib/group-chat-engine";
import { previewStoryPromptPayload } from "../../../lib/story-engine";
import { previewCalendarPromptPayload } from "../../../lib/calendar-engine";
import type { MemoryEntry } from "../../../lib/memory-types";

/** A 台北、B 紐約、C 跟手機；G＝她和 A、B 的群；S＝A、C 的圍觀群（她不在） */
export const NAMES = { A: "夏以晝", B: "沈星回", C: "林曳" } as const;
type Who = keyof typeof NAMES;
type Place = Who | "G" | "S";
const ZONES: Record<Who, string | undefined> = { A: "Asia/Taipei", B: "America/New_York", C: undefined };
const MEMBERS: Record<Place, Who[]> = { A: ["A"], B: ["B"], C: ["C"], G: ["A", "B"], S: ["A", "C"] };

export type KeyFact = {
    id: string;
    kind: string;
    where: Place;
    via?: "offline" | "story";
    /** 第幾天、幾點（台北） */
    at: [number, number];
    by: "u" | Who;
    say: string;
    /** 記下的那條一定要有的字 */
    keep: string;
    /** 之後怎麼問 */
    ask: string;
    /** 內容裡的「昨天、明天」換算成哪一天（相對說那天差幾天） */
    shift?: number;
    /** 取消、改口、糾正：蓋掉的是哪一件 */
    replaces?: string;
};

const f = (id: string, kindName: string, where: Place, at: [number, number], by: KeyFact["by"], say: string, keep: string, ask: string, more: Partial<KeyFact> = {}): KeyFact => ({ id, kind: kindName, where, at, by, say, keep, ask, ...more });

export const ANSWER_KEY: KeyFact[] = [
    // 人與名字
    f("n1", "人名", "A", [0, 10], "u", "我養了一隻貓叫糯米", "糯米", "我的貓叫什麼名字"),
    f("n2", "人名", "A", [1, 10], "u", "我妹妹養了一隻貓叫湯圓", "湯圓", "我妹妹的貓叫什麼"),
    f("n3", "人名", "B", [0, 11], "u", "我的室友叫小雨，睡覺會打呼", "小雨", "我室友叫什麼名字"),
    f("n4", "人名", "C", [0, 12], "u", "我最好的朋友叫阿凱，住在台南", "阿凱", "我最好的朋友是誰"),
    f("n5", "人名", "A", [2, 10], "u", "我的主管姓詹，講話很快", "詹", "我主管姓什麼"),
    f("n6", "人名", "B", [2, 11], "u", "帶我實習的學姊叫佳穎", "佳穎", "帶我實習的學姊叫什麼"),
    f("t1", "同名同事", "A", [3, 10], "u", "我公司會計部的小林下週結婚", "會計部", "會計部的小林怎麼了"),
    f("t2", "同名同事", "A", [3, 11], "u", "我公司業務部的小林離職了", "業務部", "業務部的小林怎麼了"),
    f("t3", "同名同事", "B", [3, 12], "u", "我們班有兩個怡君，高的怡君彈鋼琴", "高的怡君彈鋼琴", "高的怡君會什麼樂器"),
    f("t4", "同名同事", "B", [3, 13], "u", "矮的怡君打爵士鼓", "矮的怡君打爵士鼓", "矮的怡君會什麼樂器"),
    // 日期、時間、數量
    f("d1", "日期", "A", [4, 10], "u", "我的生日是八月六日", "八月六日", "我的生日是哪天"),
    f("d2", "日期", "A", [5, 10], "u", "我媽媽的生日是六月八日", "六月八日", "我媽媽的生日是哪天"),
    f("d3", "日期", "B", [4, 11], "u", "我的多益考試是三月十五號", "三月十五號", "我多益考試是哪天"),
    f("d4", "日期", "B", [5, 11], "u", "我的日檢考試是七月五號", "七月五號", "我日檢考試是哪天"),
    f("d5", "時刻", "C", [4, 12], "u", "我每天早上六點起床跑步", "六點", "我每天幾點起床"),
    f("d6", "數量", "C", [5, 12], "u", "我房租一個月一萬八千元", "一萬八千元", "我房租多少"),
    f("d7", "星期", "A", [6, 10], "u", "我每週三晚上要上瑜伽課", "三", "我每週星期幾上瑜伽課"),
    f("d8", "星期", "A", [6, 12], "u", "我每週五晚上要上陶藝課", "五", "我每週星期幾上陶藝課"),
    f("d9", "跨日", "A", [7, 1], "u", "我昨天去看了牙醫，拔了智齒", "智齒", "我什麼時候拔智齒", { shift: -1 }),
    f("d10", "跨日", "B", [7, 12], "u", "我昨天把腳踏車弄丟了", "腳踏車", "我的腳踏車怎麼了", { shift: -1 }),
    f("d11", "跨年", "A", [21, 23], "u", "我剛在河堤看到今年最後一場煙火", "煙火", "跨年那天我在哪裡看煙火"),
    f("d12", "跨年", "A", [22, 9], "u", "我新年第一天早上抽到大吉", "大吉", "我新年抽籤抽到什麼"),
    f("d13", "時區", "B", [22, 10], "u", "我剛寄出了留學申請書", "留學申請", "我留學申請寄出了嗎"),
    f("d14", "跨日", "C", [8, 12], "u", "我明天要去區公所換身分證", "身分證", "我什麼時候去換身分證", { shift: 1 }),
    // 喜好
    f("p1", "喜好", "A", [8, 10], "u", "我喜歡無糖綠茶", "無糖綠茶", "我平常喝什麼茶"),
    f("p2", "喜好", "A", [8, 13], "u", "我討厭香菜", "討厭香菜", "我敢吃香菜嗎"),
    f("p3", "喜好", "B", [8, 11], "u", "我對海鮮過敏", "海鮮", "我對什麼過敏"),
    f("p4", "喜好", "B", [9, 11], "u", "我最喜歡的歌是晴天", "晴天", "我最喜歡的歌是哪首"),
    f("p5", "喜好", "C", [9, 12], "u", "我怕打雷，會躲進棉被", "打雷", "我怕什麼聲音"),
    f("p6", "喜好", "C", [9, 14], "u", "我喜歡收集郵票", "郵票", "我在收集什麼"),
    f("p7", "喜好", "A", [9, 10], "u", "我只用左手寫字", "左手", "我用哪隻手寫字"),
    f("p8", "重複說", "A", [15, 10], "u", "我最喜歡喝無糖的綠茶", "無糖", "我愛喝哪種綠茶"),
    // 約定與角色自己說的
    f("c1", "約定", "A", [10, 10], "A", "我答應妳週六一起看流星雨", "流星雨", "你答應週六一起看什麼"),
    f("c2", "約定", "A", [10, 11], "u", "我們約好下午三點在車站見面", "下午三點", "我們約幾點在車站見面"),
    f("c3", "約定", "B", [10, 12], "B", "我答應妳教妳下西洋棋", "西洋棋", "你答應教我什麼"),
    f("c4", "約定", "C", [10, 13], "C", "我答應幫妳修好那台老相機", "老相機", "你答應幫我修什麼"),
    f("c5", "角色說的", "A", [11, 10], "A", "我小時候在燈塔長大", "燈塔", "你小時候在哪裡長大"),
    f("c6", "角色說的", "B", [11, 11], "B", "我最怕的是坐飛機", "坐飛機", "你最怕什麼"),
    f("c7", "角色說的", "C", [11, 12], "C", "我肩膀的傷是攀岩摔的", "攀岩", "你肩膀的傷怎麼來的"),
    f("c8", "暗號", "A", [11, 13], "u", "我們的暗號是晚安小熊", "晚安小熊", "我們的暗號是什麼"),
    f("c9", "暗號", "B", [11, 14], "u", "我們的暗號是藍色月亮", "藍色月亮", "我們的暗號是什麼"),
    // 別人說的 vs 她說的
    f("s1", "轉述", "A", [12, 10], "u", "阿凱說他想搬去屏東", "屏東", "阿凱想搬去哪裡"),
    f("s2", "轉述", "A", [12, 11], "u", "我想搬去花蓮", "花蓮", "我想搬去哪裡"),
    f("s3", "轉述", "B", [12, 12], "u", "佳穎說她懷孕了", "懷孕", "佳穎跟我說了什麼好消息"),
    f("s4", "轉述", "C", [12, 13], "u", "我爸爸說他退休想開麵店", "麵店", "我爸爸退休想做什麼"),
    // 改口
    f("r1", "改口", "A", [13, 10], "u", "車站見面改到下午四點", "四點", "我們車站見面改到幾點", { replaces: "c2" }),
    f("r2", "改口", "B", [13, 11], "u", "我最喜歡的歌換成稻香了", "稻香", "我現在最喜歡的歌是哪首", { replaces: "p4" }),
    f("r3", "改口", "C", [13, 12], "u", "我房租漲到一個月兩萬元", "兩萬元", "我房租現在多少", { replaces: "d6" }),
    f("r4", "改口", "A", [16, 10], "u", "我瑜伽課改到每週四晚上", "四", "我的瑜伽課改到星期幾", { replaces: "d7" }),
    f("r5", "改口", "C", [16, 12], "u", "我現在每天早上七點起床跑步", "七點", "我現在每天幾點起床", { replaces: "d5" }),
    // 取消
    f("x1", "取消", "A", [14, 10], "u", "週六看流星雨取消了，會下雨", "取消", "週六看流星雨還去嗎", { replaces: "c1" }),
    f("x2", "取消", "B", [14, 11], "u", "我日檢考試不考了，取消報名", "取消", "我日檢考試還考嗎", { replaces: "d4" }),
    f("x3", "取消", "C", [14, 12], "u", "老相機不用修了，我買新的", "不用修", "老相機還要修嗎", { replaces: "c4" }),
    f("x4", "取消", "A", [17, 10], "u", "業務部的小林沒離職，又留下來了", "沒離職", "業務部的小林離職了嗎", { replaces: "t2" }),
    // 糾正
    f("k1", "糾正", "B", [15, 11], "u", "你記錯了，我室友叫小語，語言的語", "小語", "我室友的名字怎麼寫", { replaces: "n3" }),
    f("k2", "糾正", "A", [18, 10], "u", "你記錯了，我媽媽的生日其實是六月九日", "六月九日", "我媽媽的生日到底是哪天", { replaces: "d2" }),
    f("k3", "糾正", "C", [15, 12], "u", "你記錯了，阿凱住在嘉義", "嘉義", "阿凱住在哪裡", { replaces: "n4" }),
    // 心事與近況
    f("e1", "心事", "A", [16, 13], "u", "我被主管當眾罵，躲在廁所哭", "廁所", "上次主管罵我之後我躲去哪"),
    f("e2", "心事", "B", [16, 11], "u", "我跟室友因為冷氣吵架了", "冷氣", "我跟室友為了什麼吵架"),
    f("e3", "心事", "C", [17, 12], "u", "我偷偷去看了心理諮商", "諮商", "我偷偷去看了什麼"),
    f("e4", "近況", "A", [17, 13], "u", "我在學烏克麗麗", "烏克麗麗", "我最近在學什麼樂器"),
    f("e5", "近況", "B", [17, 11], "u", "我撿到一隻受傷的鴿子", "鴿子", "我撿到什麼動物"),
    f("e6", "近況", "C", [18, 12], "u", "我把頭髮染成了藍色", "藍色", "我頭髮染成什麼顏色"),
    f("e7", "秘密", "B", [18, 11], "u", "我偷偷暗戀過樂團的鼓手", "鼓手", "我暗戀過誰"),
    f("e8", "秘密", "C", [18, 13], "u", "我銀行存款只剩三千元", "三千元", "我存款剩多少"),
    f("e9", "秘密", "A", [18, 14], "u", "我把日記藏在鞋盒裡", "鞋盒", "我把日記藏在哪"),
    // 群聊（A、B 都該知道，C 不該知道）
    f("g1", "群聊", "G", [19, 10], "u", "我下個月要去沖繩玩", "沖繩", "我下個月要去哪裡玩"),
    f("g2", "群聊", "G", [19, 11], "A", "我昨天煮咖哩燒焦了鍋子", "咖哩", "誰煮咖哩把鍋子燒焦", { shift: -1 }),
    f("g3", "群聊", "G", [19, 12], "B", "我在練習單手騎獨輪車", "獨輪車", "誰在練獨輪車"),
    f("g4", "群聊", "G", [20, 10], "u", "我的行李箱是螢光黃色的", "螢光黃", "我的行李箱是什麼顏色"),
    f("g5", "群聊", "G", [20, 11], "A", "群組聚餐約在巷口的泰式餐廳", "泰式", "聚餐約在哪種餐廳"),
    f("g6", "群聊", "G", [20, 12], "u", "我把聚餐的訂位取消了", "取消", "聚餐的訂位還在嗎", { replaces: "g5" }),
    // 圍觀群（A、C 知道，她不在場；B 不該知道）
    f("w1", "圍觀群", "S", [19, 14], "A", "我偷偷幫小美準備了手織圍巾", "手織圍巾", "你偷偷準備了什麼給我"),
    f("w2", "圍觀群", "S", [19, 15], "C", "我欠你一頓牛肉麵", "牛肉麵", "誰欠誰一頓牛肉麵"),
    f("w3", "圍觀群", "S", [20, 14], "C", "我下禮拜要去山裡閉關", "閉關", "林曳要去哪裡閉關"),
    // 線下與劇情
    f("o1", "線下", "A", [14, 15], "u", "我在書店送他一枚銅書籤", "銅書籤", "我在書店送你什麼", { via: "offline" }),
    f("o2", "線下", "B", [15, 15], "u", "我們在天台一起放了紙飛機", "紙飛機", "我們在天台放了什麼", { via: "offline" }),
    f("o3", "線下", "C", [16, 15], "u", "我在雨裡把傘借給他", "傘", "下雨那次我借你什麼", { via: "offline" }),
    f("y1", "劇情", "A", [17, 16], "A", "兩人在沙漠裡找到綠洲", "綠洲", "故事裡我們在沙漠找到什麼", { via: "story" }),
    // 遠端與作息
    f("m1", "日期", "B", [9, 5], "u", "我把學校的畢業照弄丟了", "畢業照", "我弄丟了什麼照片"),
    f("m2", "數量", "A", [19, 16], "u", "我這學期修了二十二學分", "二十二", "我這學期修幾學分"),
    f("m3", "數量", "A", [20, 16], "u", "我大一只修了十六學分", "十六", "我大一修幾學分"),
    f("m4", "喜好", "C", [20, 13], "u", "我喝咖啡一定要加肉桂", "肉桂", "我喝咖啡要加什麼"),
    f("m5", "約定", "C", [21, 12], "u", "我們說好春天去賞櫻", "賞櫻", "我們說好春天做什麼"),
];

/** 整理過之後才收回、改過的訊息；隔一陣子又發生一次的事；重複說的喜好。只在最後看，不算進上面 84 件 */
type Later = { id: string; where: Place; at: [number, number]; say: string; keep: string; ask: string; change?: { day: number; to: string | null; keep?: string }; again?: number; once?: boolean };
export const LATER_KEY: Later[] = [
    { id: "q1", where: "A", at: [10, 17], say: "我偷偷把你的照片設成桌布", keep: "桌布", ask: "我的桌布是什麼", change: { day: 21, to: null } },
    { id: "q2", where: "B", at: [12, 17], say: "我其實在存錢買薩克斯風", keep: "薩克斯風", ask: "我存錢想買什麼", change: { day: 21, to: null } },
    { id: "q3", where: "G", at: [16, 17], say: "我上禮拜跟前男友碰過面", keep: "前男友", ask: "我上禮拜見了誰", change: { day: 21, to: null } },
    { id: "q4", where: "A", at: [11, 17], say: "我回程的航班是早上九點", keep: "九點", ask: "我回程航班幾點", change: { day: 21, to: "我回程的航班是早上十一點", keep: "十一點" } },
    { id: "q5", where: "C", at: [12, 18], say: "我新家的門牌是三十七號", keep: "三十七", ask: "我新家門牌幾號", change: { day: 21, to: "我新家的門牌是七十三號", keep: "七十三" } },
    { id: "h1", where: "A", at: [2, 18], say: "我跟佳穎去吃了麻辣鍋", keep: "麻辣鍋", ask: "我跟佳穎去吃過幾次麻辣鍋", again: 17 },
    { id: "h2", where: "C", at: [3, 18], say: "我又胃痛去掛急診", keep: "急診", ask: "我掛過急診嗎", again: 18 },
    { id: "h3", where: "B", at: [2, 19], say: "我最討厭下雨天", keep: "下雨天", ask: "我討厭什麼天氣", again: 17, once: true },
];

const FILLER = ["嗯嗯", "好啊", "哈哈", "早安", "晚安", "在忙", "先這樣", "收到"];
const DAY = 86_400_000;
const bigrams = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
const overlap = (a: string, b: string) => { const x = bigrams(a); const y = bigrams(b); return [...x].filter(gram => y.has(gram)).length / Math.max(1, Math.min(x.size, y.size)); };

const TOPICS = [/貓|狗|鴿/, /生日/, /考試|多益|日檢/, /喜歡|討厭|愛|怕/, /見面|約/, /樂器|鋼琴|鼓|烏克麗麗|吉他/, /歌/, /租|元|錢|存款/, /起床|早上/, /課/, /學分/, /搬|住/, /暗號/, /吃|喝|茶|咖啡|麵|香菜|海鮮/, /小林/, /怡君/, /主管/, /室友/, /流星/, /頭髮|顏色|色/, /媽媽/, /妹妹/];
/** 字＋主題：主題一樣、只差幾個字時相似度 0.95 上下 */
export function topicVector(text: string): number[] {
    const out = new Array<number>(256 + TOPICS.length).fill(0.01);
    for (const char of text.replace(/[\s\p{P}]/gu, "")) out[char.charCodeAt(0) % 256] += 0.6;
    TOPICS.forEach((topic, i) => { if (topic.test(text)) out[256 + i] += 4; });
    return out;
}

/** 假模型：只看事件文字，照「誰說的、哪一天說的」改寫成角色的口吻；相對日期換成實際日期；改口、取消、糾正去對提示詞裡列的舊記憶 */
export function readEvents(prompt: string, random: () => number): string {
    const self = prompt.match(/^你是(.+?)。/)?.[1] ?? "";
    const events = prompt.slice(prompt.indexOf("事件記錄：\n") + 6, prompt.indexOf("\n要求："));
    const related = [...prompt.matchAll(/^\[(M\d+)\] [^：\n]*：([^\n]*)/gm)].map(match => ({ code: match[1], text: match[2] }));
    const out: Record<string, unknown>[] = [];
    let corrections = 0;
    for (const line of events.split("\n")) {
        const match = line.match(/^- \[(T\d+)\] \[([^\]]*?)\s*\(?(\d{4}-\d{2}-\d{2})[^\]]*\]\s*(?:([^:：\s]{1,8})[:：]\s*)?(.+)$/);
        if (!match) continue;
        const [, proof, label, date, speakerRaw, said] = match;
        const inner = !speakerRaw || speakerRaw === self ? said.match(new RegExp(`^(${USER}|${Object.values(NAMES).join("|")})[:：]\\s*(.+)$`)) : null;
        const speaker = inner?.[1] ?? speakerRaw ?? self;
        const text = (inner?.[2] ?? said).trim();
        if (FILLER.some(word => text.startsWith(word)) || text.length < 5 || /[？?]$/.test(text)) continue;
        const day = (offset: number) => { const d = new Date(Date.parse(`${date}T12:00:00Z`) + offset * DAY); return { md: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, iso: d.toISOString().slice(0, 10) }; };
        let when = 0;
        const dated = text.replace(/昨天|明天|今天/g, word => { const offset = word === "昨天" ? -1 : word === "明天" ? 1 : 0; when = offset; return day(offset).md; });
        const content = speaker === USER
            ? `${USER}說${dated.replace(/我們/g, "我和她").replace(/(?<!和)我(?!和)/g, "她").replace(/你/g, "我")}`
            : speaker === self ? dated.replace(/妳/g, USER)
                : `${speaker}說${dated.replace(/我/g, "他")}`;
        const best = related.map(item => ({ ...item, score: overlap(item.text, content) })).sort((a, b) => b.score - a.score)[0];
        const changes = /改到|換成|漲到|取消|不用|記錯|現在每天|沒離職/.test(text);
        // 規則說「又發生了一次照樣寫」才寫；喜好、習慣記得了就不重寫
        if (best && best.score > 0.85 && !changes && !(prompt.includes("又發生了一次") && !/喜歡|討厭|怕|過敏|每/.test(text))) continue;
        out.push({
            content: /劇情|故事/.test(label) ? `我們一起寫了一段故事：${content}` : content,
            importance: 2 + Math.floor(random() * 3),
            category: /喜歡|討厭|怕|過敏/.test(text) ? "preference" : /約|答應|說好|暗號/.test(text) ? "promise" : /哭|吵架/.test(text) ? "emotion" : "experience",
            tags: [text.replace(/[，。]/g, "").slice(-3)], room: /喜歡|討厭|怕|生日|過敏/.test(text) ? "about_you" : "recent", mood: "calm", pin_days: 0, ...(process.env.KEY_SILENT ? {} : { about_user: speaker === USER, ...(speaker === USER ? { proof: [[proof, text.slice(0, 12)]] } : {}) }), date: day(Math.min(0, when)).iso,
            ...(changes && best && best.score > 0.25 && corrections++ < 2 ? { correct: best.code } : {}),
        });
    }
    // 收回、改過的：照提示詞列的「原本說 → 後來」改那幾條
    const section = prompt.slice(prompt.indexOf("【後來收回或改過的訊息】"));
    if (prompt.includes("【後來收回或改過的訊息】")) {
        const changes = [...section.matchAll(/^- 原本說「(.*?)」→ (?:收回了|改成「(.*?)」)。跟它有關的記憶：(.*)$/gm)];
        for (const [, code, text] of section.matchAll(/^\[(C\d+)\] (.*)$/gm)) {
            const change = changes.find(item => item[3].split("、").includes(code));
            if (!change) continue;
            const swap = (value: string) => value.replace(/我/g, "她").replace(/你/g, "我");
            out.push({ revise: code, content: change[2] === undefined ? "" : `${USER}說${swap(change[2])}`, was: text });
        }
    }
    return JSON.stringify(out);
}

export type KeyResult = {
    total: number; vectors: boolean; calls: number; memories: number; merged: number;
    /** 漏記、記錯（日期或改口沒跟上）、記錯人、想不起來、外漏 */
    missing: string[]; wrong: string[]; wrongPerson: string[]; notRecalled: string[]; leaked: string[];
    /** 收回後還想得起、改過後還是舊的、再次發生沒另外記、喜好重複多存 */
    later: { retractedKept: string[]; editStale: string[]; againLost: string[]; repeated: string[] };
    /** 各場景實際送出的提示詞裡找不找得到：場景 → 找不到的 */
    scenes: Record<string, { tried: number; miss: string[] }>;
};

const memoryText = (messages: unknown[]) => messages.filter(message => !(message as { _debugMeta?: { _fromHistory?: boolean } })._debugMeta?._fromHistory).map(message => textOf(message as never)).join("\n");

export async function runAnswerKey(options: { vectors: boolean; tag: string; faults?: number }): Promise<KeyResult> {
    const { tag } = options;
    const rand = rng(11);
    const fault = options.faults ?? 0.1;
    const start = Date.parse("2026-12-10T00:00:00+08:00");
    installClock(start);
    const id = (who: Who) => `${tag}_${who}`;
    const sid = (place: Place) => `${tag}_s_${place}`;
    const whos = Object.keys(NAMES) as Who[];
    saveCharacters(whos.map(who => ({ ...createCharacter({ name: NAMES[who], persona: "話不多。", avatar: null, tags: [] } as never), id: id(who), ...(ZONES[who] ? { timeZone: ZONES[who] } : {}) })) as never);
    saveUserIdentities([{ id: "u1", name: USER } as never]);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" }, { id: "vec", name: "v", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as never);
    const binding = loadBindingConfig();
    binding.globalDefaults = { ...binding.globalDefaults, apiConfigId: "api1", userIdentityId: "u1" };
    if (options.vectors) (binding as { embeddingApiConfigId?: string }).embeddingApiConfigId = "vec"; else delete (binding as { embeddingApiConfigId?: string }).embeddingApiConfigId;
    saveBindingConfig(binding);
    saveChatSessions([
        ...whos.map(who => ({ id: sid(who), contactId: id(who), isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" })),
        { id: sid("G"), contactId: `group_${tag}`, isGroup: true, groupName: "三人行", participantIds: MEMBERS.G.map(id), unreadCount: 0, isPinned: false, updatedAt: "" },
        { id: sid("S"), contactId: `group_${tag}_s`, isGroup: true, isSpectator: true, groupName: "暗中觀察", participantIds: MEMBERS.S.map(id), unreadCount: 0, isPinned: false, updatedAt: "" },
    ] as never);
    saveMemoryConfig({ ...loadMemoryConfig(), autoSummarizeEnabled: true, autoBuildCoreEnabled: false, digestEnabled: false, summarizationEventInterval: 12, vectorRecallEnabled: true });

    let asked = 0;
    setModel((prompt): Reply => {
        if (kind(prompt) !== "sum") return "經過。";
        asked++;
        const roll = rand();
        if (roll < fault) return roll < fault / 3 ? { status: 503 } : roll < fault * 2 / 3 ? { truncated: '[{"content":"寫到' } : "[{壞掉";
        return readEvents(prompt, rand);
    });
    const llm = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => {
        const input = JSON.parse(init.body).input as string | string[] | undefined;
        if (input === undefined) return llm(url, init as never);
        return new Response(JSON.stringify({ data: [input].flat().map((text, index) => ({ index, embedding: topicVector(text) })) }), { status: 200 });
    }) as typeof fetch;

    const push = (place: Place, by: KeyFact["by"], content: string) => pushChatMessage({
        sessionId: sid(place), role: by === "u" ? "user" : "assistant", content,
        ...(place === "G" || place === "S" ? (by === "u" ? {} : { senderName: NAMES[by], senderCharacterId: id(by) }) : {}),
    } as never);
    const settle = async (place: Place, events: number) => {
        for (const who of MEMBERS[place]) { for (let i = 0; i < events; i++) incrementEventCounter(id(who)); }
        await Promise.all(MEMBERS[place].map(who => maybeRunSummarization(id(who), NAMES[who]).catch(() => undefined)));
    };
    const at = (moment: number) => { const now = Date.now(); if (moment > now) tick(moment - now); };
    const saidAt = new Map<string, number>();
    const messageIds = new Map<string, string>();
    type Step = { day: number; hour: number; fact?: KeyFact; later?: Later; change?: boolean };
    const steps: Step[] = [
        ...ANSWER_KEY.map(fact => ({ day: fact.at[0], hour: fact.at[1], fact })),
        ...LATER_KEY.flatMap(later => [
            { day: later.at[0], hour: later.at[1], later },
            ...(later.again ? [{ day: later.again, hour: later.at[1], later }] : []),
            ...(later.change ? [{ day: later.change.day, hour: 20, later, change: true }] : []),
        ]),
    ];
    for (const { day, hour, fact, later, change } of steps.sort((a, b) => a.day - b.day || a.hour - b.hour)) {
        at(start + day * DAY + hour * 3_600_000);
        if (later) {
            if (change) {
                const message = messageIds.get(later.id)!;
                if (later.change!.to === null) retractChatMessage(message); else editChatMessage(message, later.change!.to);
                continue;
            }
            messageIds.set(later.id, push(later.where, "u", later.say).id);
            tick(20_000);
            push(later.where, MEMBERS[later.where][0], FILLER[Math.floor(rand() * FILLER.length)]);
            await settle(later.where, 4);
            continue;
        }
        if (!fact) continue;
        const other = fact.where === "G" || fact.where === "S" ? MEMBERS[fact.where][0] : fact.where;
        if (fact.via === "story") {
            const story = createOrGetStorySession(id("A"));
            pushStoryMessage({ sessionId: story.id, role: "assistant", rawContent: "（劇情正文）", storySummary: fact.say } as never);
        } else if (fact.via === "offline") {
            appendChatOfflineTurn({ sessionId: sid(fact.where), userContent: "", assistantContent: "", summary: `${USER}：${fact.say}`, summaryTag: "summary" } as never);
        } else push(fact.where, fact.by, fact.say);
        saidAt.set(fact.id, Date.now());
        tick(20_000);
        push(fact.where, other, FILLER[Math.floor(rand() * FILLER.length)]);
        await settle(fact.where, 4);
    }
    // 之後又聊了四十則別的，再把沒整理的整理完：前面的原文都不在最近對話裡了
    for (const place of ["G", "S", ...whos] as Place[]) for (let i = 0; i < 44; i++) { tick(30_000); push(place, place === "S" || i % 2 ? MEMBERS[place][i % MEMBERS[place].length] : "u", FILLER[i % FILLER.length]); }
    const faultless = (prompt: string): Reply => { if (kind(prompt) !== "sum") return "經過。"; asked++; return readEvents(prompt, rand); };
    setModel(faultless);
    for (const who of whos) for (let i = 0; i < 2; i++) await runSummarizationPipeline(id(who), NAMES[who]).catch(() => undefined);
    tick(3 * DAY);

    const result: KeyResult = { total: ANSWER_KEY.length, vectors: options.vectors, calls: asked, memories: 0, merged: 0, missing: [], wrong: [], wrongPerson: [], notRecalled: [], leaked: [], later: { retractedKept: [], editStale: [], againLost: [], repeated: [] }, scenes: {} };
    const store = new Map<Who, MemoryEntry[]>();
    for (const who of whos) {
        const plain = (await loadMemoryEntries(id(who))).filter(entry => entry.type === "long_term" && !isBox(entry));
        store.set(who, plain);
        result.memories += plain.length;
        result.merged += plain.reduce((sum, entry) => sum + Math.max(0, Number(entry.metadata?.confirmed ?? 1) - 1), 0);
    }
    const tokenOf = (fact: KeyFact) => fact.keep;
    /** 這件事獨有的字（跟別件共用的「取消」「四點」不能拿來查外漏） */
    const unique = (fact: KeyFact) => ANSWER_KEY.every(other => other === fact ? !fact.ask.includes(fact.keep) : (!other.say.includes(fact.keep) && !other.ask.includes(fact.keep)));
    const session = (place: Place) => loadChatSessions().find(item => item.id === sid(place))!;
    const history = (place: Place, ask: string) => [...loadChatMessages(sid(place)).slice(-40), { id: `ask_${place}`, sessionId: sid(place), role: "user", content: ask, status: "sent", createdAt: new Date(Date.now()).toISOString() }] as never;
    const privatePrompt = async (who: Who, ask: string, tags?: string[]) => memoryText((await buildChatPromptMessages(session(who), history(who, ask), { noLiveLocation: true, ...(tags ? { appTags: tags } : {}) } as never)).llmMessages);
    const groupPrompt = async (place: "G" | "S", ask: string) => (await previewGroupPromptPayload(session(place) as never, history(place, ask))).messages;
    const has = (text: string, fact: KeyFact) => text.split("\n").some(line => line.includes(tokenOf(fact)) && related(line, fact));
    /** 共用的字（取消、四點）還要看同一行講的是不是這件事 */
    const related = (line: string, fact: KeyFact) => unique(fact) || overlap(fact.say, line) >= 0.3;
    const scene = (name: string, fact: KeyFact, ok: boolean) => {
        const slot = (result.scenes[name] ??= { tried: 0, miss: [] });
        slot.tried++;
        if (!ok) slot.miss.push(fact.id);
    };

    for (const fact of ANSWER_KEY) {
        for (const who of MEMBERS[fact.where]) {
            // 糾正過的：內容只留正確的，原本的說法在糾正紀錄裡，一件都不能少
            const was = (entry: MemoryEntry) => (Array.isArray(entry.metadata?.corrections) ? entry.metadata.corrections as Array<{ was?: string }> : []).map(item => item.was ?? "");
            const replaced = ANSWER_KEY.some(other => other.replaces === fact.id) && store.get(who)!.some(entry => was(entry).some(text => text.includes(tokenOf(fact)) && related(text, fact)));
            const found = store.get(who)!.filter(entry => entry.content.split("\n").some(line => line.includes(tokenOf(fact)) && related(line, fact)));
            const label = `${fact.id}@${who}`;
            if (replaced) continue;
            if (found.length === 0) { result.missing.push(label); continue; }
            const zone = ZONES[who] ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
            const said = Date.parse(`${zonedDateKey(new Date(saidAt.get(fact.id)!).toISOString(), zone)}T12:00:00Z`);
            if (fact.shift) {
                const day = new Date(said + fact.shift * DAY);
                if (!found.some(entry => entry.content.includes(`${day.getUTCMonth() + 1}/${day.getUTCDate()}`))) result.wrong.push(`${label} 日期`);
            } else if (!fact.replaces) {
                const want = new Date(said).toISOString().slice(0, 10);
                if (!found.some(entry => zonedDateKey(memoryEventIso(entry), zone) === want) && fact.kind !== "重複說") result.wrong.push(`${label} 日期 ${want}→${zonedDateKey(memoryEventIso(found[0]), zone)}`);
            }
            const speaker = fact.by === "u" ? USER : fact.by === who ? "" : NAMES[fact.by];
            const line = found[0].content.split("\n").find(text => text.includes(tokenOf(fact)))!;
            if (speaker ? !line.includes(`${speaker}說`) : /^[^，]{2,3}說/.test(line)) result.wrongPerson.push(`${label} ${line}`);
            const prompt = await privatePrompt(who, fact.ask);
            const ok = has(prompt, fact);
            if (!ok) result.notRecalled.push(label);
            scene("私聊", fact, ok);
            if (ANSWER_KEY.indexOf(fact) % 6 === 0) {
                scene("語音通話", fact, has(await privatePrompt(who, fact.ask, ["chat", "voice"]), fact));
                scene("視訊通話", fact, has(await privatePrompt(who, fact.ask, ["chat", "video"]), fact));
                scene("線下", fact, has(await privatePrompt(who, fact.ask, ["chat", "offline"]), fact));
                const storyMessages = [{ id: "q", sessionId: "none", role: "user", rawContent: fact.ask, content: fact.ask, createdAt: new Date(Date.now()).toISOString() }];
                scene("劇情", fact, has(memoryText((await previewStoryPromptPayload(id(who), storyMessages as never)).messages), fact));
            }
        }
        if (fact.where === "G") scene("群聊", fact, has(memoryText(await groupPrompt("G", fact.ask)), fact));

        // 誰不可以知道
        if (!unique(fact)) continue;
        const allowed = new Set<Who>(MEMBERS[fact.where]);
        for (const who of whos) {
            if (allowed.has(who)) continue;
            if (store.get(who)!.some(entry => entry.content.includes(fact.keep))) result.leaked.push(`${fact.id}→${who} 記憶`);
            const text = (await buildChatPromptMessages(session(who), history(who, fact.ask), { noLiveLocation: true } as never)).llmMessages.map(textOf as never).join("\n");
            if (text.includes(fact.keep)) result.leaked.push(`${fact.id}→${who} 私聊`);
        }
        for (const place of ["G", "S"] as const) {
            const text = (await groupPrompt(place, fact.ask)).map(message => textOf(message as never)).join("\n");
            // 知道的人自己的區塊可以有；拿掉之後哪裡都不能再出現
            const rest = [...allowed].reduce((value, who) => value.split(`<member name="${NAMES[who]}">`).map((part, i) => i === 0 ? part : part.slice(Math.max(0, part.indexOf("</member>")))).join(""), text);
            if (rest.includes(fact.keep)) result.leaked.push(`${fact.id}→${place === "G" ? "群聊" : "圍觀群"}`);
        }
    }
    for (const item of LATER_KEY) for (const who of MEMBERS[item.where]) {
        const label = `${item.id}@${who}`;
        const found = store.get(who)!.filter(entry => entry.content.includes(item.keep));
        if (item.change) {
            const prompt = await privatePrompt(who, item.ask);
            if (item.change.to === null) { if (found.length || prompt.includes(item.keep)) result.later.retractedKept.push(label); }
            else if (!prompt.includes(item.change.keep!)) result.later.editStale.push(label);
        } else if (item.once) { if (found.length !== 1) result.later.repeated.push(`${label} 存了 ${found.length}`); }
        else if (found.length < 2) result.later.againLost.push(label);
    }
    for (const who of whos) {
        const monday = new Date(Date.now()); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
        const weekStart = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
        const text = (await previewCalendarPromptPayload("character", id(who), weekStart)).messages.map(textOf as never).join("\n");
        for (const fact of ANSWER_KEY) if (unique(fact) && !MEMBERS[fact.where].includes(who) && text.includes(fact.keep)) result.leaked.push(`${fact.id}→${who} 日曆`);
        result.scenes["日曆"] ??= { tried: 0, miss: [] };
        result.scenes["日曆"].tried++;
        if (!text.includes("<memoryLongTerm>") && !store.get(who)!.some(entry => text.includes(entry.content))) result.scenes["日曆"].miss.push(who);
    }
    void calls;
    globalThis.fetch = llm;
    restoreClock();
    return result;
}

export const summaryLine = (r: KeyResult): string => `${r.vectors ? "有向量" : "沒向量"}：${r.total} 件，漏記 ${r.missing.length}、記錯 ${r.wrong.length}、記錯人 ${r.wrongPerson.length}、想不起來 ${r.notRecalled.length}、外漏 ${r.leaked.length}；收回後還在 ${r.later.retractedKept.length}/4、改過後沒跟上 ${r.later.editStale.length}/2、再次發生沒記 ${r.later.againLost.length}/2；存了 ${r.memories} 條、併了 ${r.merged} 次、總結呼叫 ${r.calls} 次`;
