// 提示詞盤點用的整套假資料：照她的使用形狀（6 個角色、約 20 條世界書、記憶、現實世界、作息、目標、約 300 則私聊）。
// 全部透過 Float 自己的存檔函式寫進去，跟 App 裡一樣；名字、城市都是通用範例。
import type { LLMMessage } from "../../../lib/llm-prompt-assembler";
import { planConsolidation } from "../../../lib/memory-consolidation";
import type { MemoryEntry } from "../../../lib/memory-types";

export const HOUR = 3_600_000;
export const MIN = 60_000;
export const USER_NAME = "小美";
export const XIA = "c_xia";
export const XIA_NAME = "夏以晝";

export const longText = (head: string, size: number, unit = "這裡寫角色的經歷、習慣、說話方式與人際關係，每個字都要原樣送到模型。") => {
    let s = head;
    for (let i = 1; s.length < size; i++) s += `第${i}段：${unit}`;
    return s.slice(0, size) + "【完】";
};

export const XIA_PERSONA = longText(
    "【角色】夏以晝，遠空艦隊艦長，住在與使用者不同的平行世界，只能透過小手機聯絡，兩人見不到面。\n說話簡短、會逗人，關心時嘴硬。\n\n",
    13000,
);
export const CONST_WORLD = longText("【世界觀】遠空艦隊所在的平行世界，與使用者的世界隔著時空，只有小手機相通。", 2400, "世界的規則、地名與勢力。");
export const CONST_TIMELINE = longText("【時間線】艦隊成立第三年，夏以晝現在是艦長。", 2400, "年表與事件。");

const wbEntry = (over: Record<string, unknown>) => ({
    uid: 0, key: "", keysecondary: "", content: "", comment: "", use_regex: false, disable: false, constant: false,
    position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, ...over,
});

/** 約 20 條：2 條常駐（位置 1、位置 4 深度 4）、簡繁與全形逗號關鍵字、停用、沒打到的 */
export function herWorldBookJson(): string {
    const entries = [
        wbEntry({ uid: 1, comment: "常駐世界觀", constant: true, position: 1, insertion_order: 10, content: CONST_WORLD }),
        wbEntry({ uid: 2, comment: "常駐時間線", constant: true, position: 4, depth: 4, insertion_order: 20, content: CONST_TIMELINE }),
        wbEntry({ uid: 3, comment: "醫務室", key: "医院,医生", insertion_order: 40, content: "【醫務室】艦上醫務室設定。" }),
        wbEntry({ uid: 4, comment: "艦橋", key: "遠空艦隊，艦橋", position: 4, depth: 4, insertion_order: 30, content: longText("【艦橋】艦橋編制與值勤規則。", 1200, "指揮系統。") }),
        wbEntry({ uid: 5, comment: "夜班", key: "值夜，夜班", insertion_order: 50, content: "【夜班】夜班輪值表。" }),
        wbEntry({ uid: 6, comment: "考試", key: "考试、期末", insertion_order: 60, content: "【考試】使用者那邊的期末考週。" }),
        wbEntry({ uid: 7, comment: "停用", key: "醫院", disable: true, content: "【停用】不該出現。" }),
    ];
    // 其餘 13 條沒被打到的關鍵字條目（地名、人物）
    for (let i = 0; i < 13; i++) entries.push(wbEntry({ uid: 100 + i, comment: `地名${i}`, key: `星港${i}號,星港${i}号`, insertion_order: 200 + i, content: `【星港${i}】設定。` }));
    return JSON.stringify({ id: "wb_her", name: "她的世界書", description: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z", entries });
}

/** 約 300 則私聊：三段晚上的聊天（每段約 4 小時、100 則），最後一段在 6 小時前結束，這一輪是剛傳的一則 */
export function herHistory(sessionId: string, now: number, lineSize = 60): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [];
    const userLines = ["今天好累", "下週三要期末考", "我養的貓叫麻糬", "晚餐吃了拉麵", "你在艦橋嗎", "我最近在學吉他", "好想你", "今天下雨了"];
    const charLines = ["嗯，在。", "早點睡。", "麻糬又踩鍵盤了？", "我剛交完班。", "妳又熬夜。", "考完帶妳慶祝——用語音。"];
    const pad = (s: string) => s.length >= lineSize ? s : s + "，" + "然後又說了一些日常的細節和感受".repeat(Math.ceil((lineSize - s.length) / 15)).slice(0, lineSize - s.length - 1);
    let i = 0;
    for (let day = 2; day >= 0; day--) {
        const end = now - 6 * HOUR - day * 24 * HOUR;
        const n = day === 0 ? 97 : 100;
        for (let k = 0; k < n; k++, i++) {
            const user = i % 2 === 0;
            const base = user ? userLines[(i >> 1) % userLines.length] : charLines[(i >> 1) % charLines.length];
            out.push({ id: `h${i}`, sessionId, role: user ? "user" : "assistant", content: `${pad(base)}（${i}）`, status: "sent", createdAt: new Date(end - (n - k) * 2.4 * MIN).toISOString() });
        }
    }
    out.push({ id: "h_prev", sessionId, role: "assistant", content: "晚安，夢裡見。", status: "sent", createdAt: new Date(now - 6 * HOUR).toISOString() });
    out.push({ id: "h_now", sessionId, role: "user", content: "我起床了，昨天說的考試好緊張", status: "sent", createdAt: new Date(now - 1 * MIN).toISOString() });
    return out;
}

function memory(id: string, over: Partial<MemoryEntry> & { ageH: number }, now: number): MemoryEntry {
    const at = new Date(now - over.ageH * HOUR).toISOString();
    const { ageH: _ageH, ...rest } = over;
    return { id, characterId: XIA, sourceApp: "chat", type: "long_term", content: "", importance: 0.5, createdAt: at, updatedAt: at, ...rest, metadata: { timeSpan: at, ...(rest.metadata ?? {}) } } as MemoryEntry;
}

export function herMemories(now: number): MemoryEntry[] {
    const list: MemoryEntry[] = [
        memory("core1", { type: "core", content: "【核心】小美是夏以晝最在意的人；兩人隔著平行世界，只能用小手機聯絡。", ageH: 200 }, now),
        memory("core2", { type: "core", content: "【核心】小美怕打雷，夏以晝答應下雨天會陪她聊天。", ageH: 150 }, now),
        memory("pin1", { content: "小美下週三期末考（要記得問）", ageH: 30, metadata: { pinnedUntil: new Date(Math.max(now, Date.now()) + 5 * 24 * HOUR).toISOString() } }, now),
        memory("m_cat", { content: "小美養了一隻叫麻糬的貓，會踩鍵盤。", category: "daily", tags: ["麻糬", "貓"], ageH: 60 }, now),
        memory("m_guitar", { content: "小美最近在學吉他，手指會痛。", category: "experience", tags: ["吉他"], ageH: 40 }, now),
        memory("m_ramen", { content: "小美喜歡豚骨拉麵，不加蔥。", category: "preference", tags: ["拉麵"], ageH: 50 }, now),
        memory("m_promise", { content: "夏以晝答應小美考完要用語音陪她慶祝。", category: "promise", tags: ["考試"], importance: 0.9, ageH: 20 }, now),
        memory("box1_a", { content: "小美工作上被主管罵，哭了一晚。", category: "emotion", ageH: 100, metadata: { boxId: "box1" } }, now),
        memory("box1_b", { content: "隔天小美說主管道歉了。", category: "emotion", ageH: 80, metadata: { boxId: "box1" } }, now),
        memory("box1", { content: "小美被主管罵到哭，夏以晝陪她到半夜；隔天主管道歉，事情過去。", importance: 0.8, ageH: 80, tags: ["主管"], metadata: { origin: "box", title: "被主管罵的那一週", memberIds: ["box1_a", "box1_b"], integratedIds: ["box1_a", "box1_b"], integratedCount: 1, rule: "same_event" } }, now),
    ];
    for (let i = 0; i < 30; i++) list.push(memory(`m_fill${i}`, { content: `日常小事 ${i}：小美提到第 ${i} 件小事。`, category: "daily", ageH: 70 + i }, now));
    return list;
}

export type Captured = { messages: LLMMessage[] };
export const textOf = (m: LLMMessage) => typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : "").join("");

/** 把整套資料寫進 Float 的存檔。回傳私聊、群聊會話。 */
export async function setupHer(now: number) {
    const { saveCharacters, createCharacter } = await import("../../../lib/character-storage");
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig, parseWorldBookFromJson, saveWorldBooks, saveUserIdentities } = await import("../../../lib/settings-storage");
    const { saveChatSessions } = await import("../../../lib/chat-storage");
    const { saveRealWorldSettings, defaultRealWorldSettings, defaultRealWorldCharacter } = await import("../../../lib/real-world/types");
    const { saveCharRoutine } = await import("../../../lib/char-routine");
    const { addCharGoal } = await import("../../../lib/char-goals");
    const { upsertCalendarScheduleItem } = await import("../../../lib/calendar-storage");
    const { zonedWallClock } = await import("../../../lib/calendar-storage");
    const { getWeekStartIso } = await import("../../../lib/calendar-utils");
    const { saveMemoryEntry } = await import("../../../lib/memory-storage");
    const { kvSet } = await import("../../../lib/kv-db");

    const xia = { ...createCharacter({ name: XIA_NAME, persona: XIA_PERSONA, avatar: null, tags: [] } as never), id: XIA, timeZone: "Asia/Taipei" };
    const others = ["沈星回", "黎深", "祁煜", "秦徹", "顧言"].map((name, i) => ({
        ...createCharacter({ name, persona: longText(`【角色】${name}。`, 1500), avatar: null, tags: [] } as never), id: `c_${i}`,
    }));
    saveCharacters([xia, ...others]);
    // 這些是早就在的人：「自己傳語音」是開的（新角色才預設關）
    const { setVoiceSometimesOn } = await import("../../../lib/voice-sometimes");
    for (const item of [xia, ...others]) setVoiceSometimesOn(item.id, true);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]);
    const book = parseWorldBookFromJson(herWorldBookJson(), "她的世界書.json")!;
    saveWorldBooks([book]);
    const binding = loadBindingConfig();
    binding.globalDefaults = { ...binding.globalDefaults, apiConfigId: "api1", worldBookIds: [book.id] };
    saveBindingConfig(binding);
    saveUserIdentities([{ id: "u1", name: USER_NAME, bio: "大學生，住在海邊城市。", gender: "女", age: "21", occupation: "學生", customSettings: "怕打雷，愛吃拉麵。" } as never]);

    const rw = defaultRealWorldSettings();
    rw.user = { city: "海港市", virtualName: "", timeZone: "Asia/Taipei", rhythm: { mode: "regular", sleepAt: "00:30", wakeAt: "08:00" } };
    rw.weatherEnabled = true;
    rw.holidaysEnabled = true;
    rw.location = { ...rw.location, enabled: true };
    rw.characters[XIA] = { ...defaultRealWorldCharacter(), worldView: "parallel", meetMode: "no", relations: ["曖昧"], relationNote: "隔著平行世界的遠距離" };
    saveRealWorldSettings(rw);
    kvSet("float_real_world_weather_cache_v1", JSON.stringify({
        "海港市": { city: "海港市", resolvedName: "海港市", fetchedAt: now - 5 * MIN, tempC: 18, feelsC: 16, humidity: 80, text: "小雨", maxC: 20, minC: 15, rainChance: 70, timezone: "Asia/Taipei" },
    }));

    saveCharRoutine(XIA, { sleepStart: "01:00", sleepEnd: "07:30", busy: [{ label: "艦橋值勤", start: "09:00", end: "18:00", days: [] }], regularity: "normal" });
    addCharGoal(XIA, "long", "讓艦隊平安回到母港");
    addCharGoal(XIA, "short", "這週把新兵訓練報告寫完");
    // 照角色那邊的今天建行程；執行機在別的時區、又剛好跨週時才不會建到上一週
    const d = zonedWallClock(new Date(now), "Asia/Taipei");
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    upsertCalendarScheduleItem("character", XIA, getWeekStartIso(d), { date: ymd, startTime: "19:00", endTime: "21:00", location: "艦橋", title: "艦隊會議", source: "manual" });

    // App 每小時會整理一次房間：先跑一次，才是平常送出時的樣子
    const memories = herMemories(now), tidied = new Map(planConsolidation(memories, {}, now).updates.map(entry => [entry.id, entry]));
    for (const entry of memories) await saveMemoryEntry(tidied.get(entry.id) ?? entry);

    const priv = { id: "s_xia", contactId: XIA, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" };
    // 群組要有 contactId（App 建群時是 group_<時間>），空的會在存檔時被丟掉
    const group = { id: "g1", contactId: "group_g1", isGroup: true, groupName: "艦隊群", participantIds: [XIA, "c_0", "c_1"], unreadCount: 0, isPinned: false, updatedAt: "" };
    saveChatSessions([priv as never, group as never]);
    return { priv, group };
}

/** 假手機定位與網路：反查地名、模型請求（記下送出的 messages） */
export function installFakeNetwork(sink: Captured[]) {
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
            permissions: { query: async () => ({ state: "granted" }) },
            geolocation: { getCurrentPosition(ok: (p: unknown) => void) { setTimeout(() => ok({ coords: { latitude: 25, longitude: 121, accuracy: 20 } }), 0); } },
        },
    });
    (globalThis as { fetch: unknown }).fetch = async (url: string, init?: { body?: string }) => {
        const u = String(url);
        if (u.includes("llm.test")) {
            const body = JSON.parse(init?.body ?? "{}");
            sink.push({ messages: body.messages });
            const content = "<content>好。</content>\n<summary>好。</summary>";
            return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ city: "海港市", locality: "港區", countryName: "臺灣", countryCode: "TW" }), { status: 200, headers: { "content-type": "application/json" } });
    };
}
