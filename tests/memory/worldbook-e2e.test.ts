// 世界書與角色卡端到端：用 Float 真正的匯入函式（世界書 JSON、PNG 角色卡）讀進來，
// 再交給私聊真正的組裝入口 buildChatPromptMessages，檢查每一條在送給模型的訊息裡的樣子。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import type { WorldBookConfig } from "../../lib/settings-types";

// ── 測試資料：照她的世界書形狀（Float 自家格式：entries 陣列、key 是半形逗號字串） ──
const longText = (head: string, size: number) => {
    let s = head;
    for (let i = 1; s.length < size; i++) s += `第${i}段：這裡寫世界的規則、地名與人物關係，內容很長但每個字都要原樣送到模型。`;
    return s.slice(0, size) + "【完】";
};
const CONST_A = longText("【世界觀】這裡是遠空艦隊所在的平行世界，與使用者的世界不同。", 2400);
const CONST_B = longText("【時間線】故事從艦隊成立第三年開始，夏以晝現在是艦長。", 2400);
const LONG_KEYWORD = longText("【遠空艦隊】艦隊編制、艦名、指揮系統的詳細設定。", 2900);

const entry = (over: Record<string, unknown>) => ({
    uid: 0, key: "", content: "", comment: "", use_regex: false, disable: false, constant: false,
    position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, ...over,
});

function herWorldBookJson(): string {
    return JSON.stringify({
        id: "wb_her_original", name: "她的世界書", description: "測試用", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z",
        entries: [
            entry({ uid: 1, comment: "常駐世界觀", constant: true, position: 1, insertion_order: 10, content: CONST_A }),
            entry({ uid: 2, comment: "常駐時間線（按深度）", constant: true, position: 4, insertion_order: 20, content: CONST_B }),
            // 簡體關鍵字，聊天打繁體
            entry({ uid: 3, comment: "醫院", key: "医院,医生", insertion_order: 40, content: "【醫院】艦上醫務室設定。" }),
            // 繁體關鍵字混全形逗號，聊天打簡體；內容約 2,900 字
            entry({ uid: 4, comment: "艦隊", key: "遠空艦隊，艦橋", position: 4, insertion_order: 30, content: LONG_KEYWORD }),
            // 全形逗號後面那把
            entry({ uid: 5, comment: "夜班", key: "值夜，夜班", insertion_order: 50, content: "【夜班】夜班輪值表。" }),
            // 只出現在說話者名字裡（角色名的簡體寫法）
            entry({ uid: 6, comment: "名字", key: "夏以昼", insertion_order: 60, content: "【名字觸發】角色名條目。" }),
            // 停用：關鍵字有打到、甚至是常駐也不讀
            entry({ uid: 7, comment: "停用", key: "醫院", disable: true, content: "【停用】不該出現A。" }),
            entry({ uid: 8, comment: "停用常駐", constant: true, disable: true, content: "【停用】不該出現B。" }),
            // 機率
            entry({ uid: 9, comment: "機率關", key: "咖啡", useProbability: false, probability: 0, content: "【機率關】不看機率。" }),
            entry({ uid: 10, comment: "機率0", key: "咖啡", useProbability: true, probability: 0, content: "【機率0】不該出現。" }),
            entry({ uid: 11, comment: "機率50", key: "咖啡", useProbability: true, probability: 50, content: "【機率50】看運氣。" }),
            // 只在很早的訊息出現（超出預設掃描的最近 6 則）
            entry({ uid: 12, comment: "太舊", key: "古董", content: "【太舊】不該出現。" }),
            // 按深度、排序值很大（酒館常見 100～1000+）也要在第 4 則之前
            entry({ uid: 13, comment: "大排序", key: "艦橋", position: 4, insertion_order: 1500, content: "【大排序】深度4。" }),
            entry({ uid: 14, comment: "小排序", key: "艦橋", position: 1, insertion_order: 5, content: "【小排序】排最前。" }),
        ],
    });
}

// ── 環境：角色、API、會話、綁定都寫進 Float 自己的儲存，跟 App 裡一樣 ──
async function setup(opts: { persona?: string; name?: string; globalBooks: string[]; charBooks?: string[]; characterId?: string }) {
    const { saveCharacters, createCharacter, loadCharacters } = await import("../../lib/character-storage");
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig } = await import("../../lib/settings-storage");
    const { saveChatSessions } = await import("../../lib/chat-storage");
    let character = opts.characterId ? loadCharacters().find(c => c.id === opts.characterId)! : null;
    if (!character) {
        character = createCharacter({ name: opts.name ?? "夏以晝", persona: opts.persona ?? "艦長。", avatar: null, tags: [] } as never);
        saveCharacters([...loadCharacters(), character]);
    }
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://localhost", apiKey: "k", defaultModel: "m" } as never]);
    const binding = loadBindingConfig();
    binding.globalDefaults = { ...binding.globalDefaults, apiConfigId: "api1", worldBookIds: opts.globalBooks };
    binding.characterBindings = binding.characterBindings.filter(b => b.characterId !== character!.id);
    if (opts.charBooks) binding.characterBindings.push({ characterId: character.id, defaults: { worldBookIds: opts.charBooks }, appOverrides: {} });
    saveBindingConfig(binding);
    const session = { id: `s_${character.id}`, contactId: character.id, isGroup: false, createdAt: "", updatedAt: "" };
    saveChatSessions([session as never]);
    return { character, session };
}

const at = (i: number) => new Date(Date.UTC(2026, 11, 23, 4, i)).toISOString();
function history(sessionId: string, lines: string[]) {
    return lines.map((content, i) => ({ id: `m${i}`, sessionId, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: at(i) }));
}
const CHAT = [
    "你家有古董嗎", "沒有。", "隨便聊聊", "嗯。", "今天喝了咖啡", "對。",
    "我今天去了醫院", "怎麼了？", "听说远空舰队今晚要值夜", "嗯，我在艦橋。",
];
const textOf = (m: LLMMessage) => typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : "").join("");

async function build(sessionInfo: { session: unknown }, lines = CHAT) {
    const { buildChatPromptMessages } = await import("../../lib/chat-engine");
    const s = sessionInfo.session as { id: string };
    const out = await buildChatPromptMessages(s as never, history(s.id, lines) as never);
    return out.llmMessages;
}

async function importHerBook(): Promise<WorldBookConfig> {
    const { parseWorldBookFromJson, saveWorldBooks, loadWorldBooks } = await import("../../lib/settings-storage");
    const book = parseWorldBookFromJson(herWorldBookJson(), "她的世界書.json")!;
    assert.ok(book, "她的格式要能匯入");
    saveWorldBooks([...loadWorldBooks().filter(b => b.name !== book.name), book]);
    return book;
}

test("匯入：她的 JSON 欄位全部原樣讀進來（不轉成酒館、不截字）", async () => {
    const book = await importHerBook();
    assert.equal(book.name, "她的世界書");
    assert.equal(book.description, "測試用");
    assert.equal(book.entries.length, 14);
    const byComment = Object.fromEntries(book.entries.map(e => [e.comment, e]));
    assert.equal(byComment["艦隊"].key, "遠空艦隊，艦橋", "key 字串原樣保留，全形逗號在觸發時才拆");
    assert.equal(byComment["艦隊"].content, LONG_KEYWORD);
    assert.equal(byComment["艦隊"].position, 4);
    assert.equal(byComment["艦隊"].depth, 4);
    assert.equal(byComment["常駐世界觀"].position, 1);
    assert.equal(byComment["常駐世界觀"].constant, true);
    assert.equal(byComment["停用"].disable, true);
    assert.equal(byComment["機率0"].probability, 0, "機率 0 不能被當成沒填而變 100");
    assert.equal(byComment["機率0"].useProbability, true);
    assert.equal(byComment["機率關"].useProbability, false);
    assert.equal(byComment["大排序"].insertion_order, 1500);
    assert.equal(byComment["醫院"].role, 0);
});

test("私聊組裝：常駐、關鍵字（簡繁、全形逗號、說話者名字）、停用、位置與深度、排序、長內容", async (t) => {
    await importHerBook();
    const { loadWorldBooks } = await import("../../lib/settings-storage");
    const ids = loadWorldBooks().filter(b => b.name === "她的世界書").map(b => b.id);
    const env = await setup({ globalBooks: ids });
    t.mock.method(Math, "random", () => 0.3); // 機率 50 的條目這次擲中（0.3×100 < 50）
    const msgs = await build(env);
    const all = msgs.map(textOf).join("\n");

    // 1. 常駐：兩條都在，而且整段沒被截
    assert.ok(all.includes(CONST_A), "常駐（位置1）全文");
    assert.ok(all.includes(CONST_B), "常駐（深度4）全文");
    assert.ok(CONST_A.length + CONST_B.length >= 4800);
    // 2. 關鍵字觸發
    assert.ok(all.includes("【醫院】"), "簡體鍵、繁體聊天");
    assert.ok(all.includes(LONG_KEYWORD), "繁體鍵、簡體聊天；約 2,900 字全文");
    assert.ok(LONG_KEYWORD.length >= 2900);
    assert.ok(all.includes("【夜班】"), "全形逗號後的那把鍵（值夜）");
    assert.ok(all.includes("【名字觸發】"), "鍵只出現在說話者名字（角色名）");
    assert.ok(!all.includes("【太舊】"), "只在第 1 則出現，超出最近 6 則的掃描範圍");
    // 3. 停用
    assert.ok(!all.includes("【停用】"), "停用的條目（含停用的常駐）一律不讀");
    // 5. 機率
    assert.ok(all.includes("【機率關】"), "useProbability=false：不管機率填多少都照觸發");
    assert.ok(!all.includes("【機率0】"), "useProbability=true、機率 0：永遠不出現");
    assert.ok(all.includes("【機率50】"), "機率 50、擲到 30：出現");

    // 4. 位置 1 → 角色設定之後（<worldInfoAfter>），照酒館的「角色定義之後」
    const sys = msgs.find(m => textOf(m).includes("<worldInfoAfter>"))!;
    const sysText = textOf(sys);
    assert.ok(sysText.indexOf("</charDescription>") < sysText.indexOf("<worldInfoAfter>"), "在角色描述後面");
    assert.ok(sysText.indexOf("<worldInfoAfter>") < sysText.indexOf("<shortTermMemory>"), "在聊天紀錄前面");
    // 6. 排序：insertion_order 小的在前（酒館同樣是小的在前、大的靠近結尾）
    const after = sysText.slice(sysText.indexOf("<worldInfoAfter>"), sysText.indexOf("</worldInfoAfter>"));
    const order = ["【小排序】", "【世界觀】", "【醫院】", "【夜班】", "【名字觸發】", "【機率關】", "【機率50】"].map(s => after.indexOf(s));
    assert.ok(order.every(i => i >= 0), "位置 1 的條目都在 worldInfoAfter 裡");
    assert.deepEqual([...order].sort((a, b) => a - b), order, "依 insertion_order 由小到大");
    assert.ok(!after.includes(CONST_B) && !after.includes("【遠空艦隊】"), "位置 4 的不在這裡");

    // 4. 位置 4、深度 4 → 插在聊天紀錄裡，後面剛好還有 4 則訊息（酒館 @D4 的意思）
    const chatEnd = msgs.findIndex(m => textOf(m).startsWith("</shortTermMemory>"));
    const historyAfter = (needle: string) => {
        const idx = msgs.findIndex(m => textOf(m).includes(needle));
        assert.ok(idx >= 0 && idx < chatEnd, `${needle} 在聊天紀錄區段裡`);
        assert.equal(msgs[idx].role, "system");
        assert.ok(textOf(msgs[idx]).startsWith("<worldInfo>\n"), "系統條目包 <worldInfo>");
        return msgs.slice(idx + 1, chatEnd).filter(m => m.role === "user" || m.role === "assistant").length;
    };
    assert.equal(historyAfter("【時間線】"), 4, "常駐深度 4");
    assert.equal(historyAfter("【遠空艦隊】"), 4, "關鍵字深度 4");
    assert.equal(historyAfter("【大排序】"), 4, "insertion_order 1500 也還是深度 4，不會被擠到聊天訊息後面");
    // 同深度依 insertion_order：時間線(20) → 艦隊(30) → 大排序(1500)
    const pos = ["【時間線】", "【遠空艦隊】", "【大排序】"].map(s => msgs.findIndex(m => textOf(m).includes(s)));
    assert.deepEqual([...pos].sort((a, b) => a - b), pos);
});

test("機率：擲到 70 時機率 50 不出現；沒打到關鍵字時機率關的也不出現", async (t) => {
    await importHerBook();
    const { loadWorldBooks } = await import("../../lib/settings-storage");
    const env = await setup({ globalBooks: loadWorldBooks().filter(b => b.name === "她的世界書").map(b => b.id) });
    t.mock.method(Math, "random", () => 0.7);
    const withCoffee = (await build(env, [...CHAT.slice(0, 8), "要喝咖啡嗎", "好。"])).map(textOf).join("\n");
    assert.ok(!withCoffee.includes("【機率50】"));
    assert.ok(withCoffee.includes("【機率關】"));
    const without = (await build(env, ["在嗎", "在。"])).map(textOf).join("\n");
    assert.ok(!without.includes("【機率關】") && !without.includes("【醫院】"), "關鍵字條目沒打到就不讀");
    assert.ok(without.includes(CONST_A) && without.includes(CONST_B), "常駐每次都在");
});

// ── PNG 角色卡：tEXt「ai_phone_character」放 base64 JSON ──
const CRC = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
    return (buf: Uint8Array) => { let c = 0xffffffff; for (const b of buf) c = (c >>> 8) ^ table[(c ^ b) & 0xff]; return (c ^ 0xffffffff) >>> 0; };
})();
function chunk(type: string, data: Uint8Array): Buffer {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), Buffer.from(data)]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(CRC(body));
    return Buffer.concat([len, body, crc]);
}
function cardPng(cardJson: string): ArrayBuffer {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
    const b64 = Buffer.from(cardJson, "utf8").toString("base64");
    const png = Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", ihdr),
        chunk("tEXt", Buffer.concat([Buffer.from("ai_phone_character", "latin1"), Buffer.from([0]), Buffer.from(b64, "latin1")])),
        chunk("IEND", new Uint8Array()),
    ]);
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength);
}

test("PNG 角色卡：約 13,000 字的描述匯入、存檔、讀回、送進私聊都一字不少；角色綁的世界書蓋過全域", async () => {
    const { parseCharacterFromPng, readCharacterJsonFromPng, createCharacter, saveCharacters, loadCharacters } = await import("../../lib/character-storage");
    const { readCardWorldBooks, restoreCharacterWorldBooks } = await import("../../lib/character-worldbook-transfer");
    const { createWorldBook, loadWorldBooks, loadBindingConfig } = await import("../../lib/settings-storage");
    const description = longText("【角色】顧言，海港城的調香師🌙。\n\n", 13000);
    assert.ok(description.length >= 13000);
    const cardJson = JSON.stringify({
        schema: "ai_phone_character", schema_version: "1.0", name: "顧言", description, personality: "", avatar: "none", tags: ["測試"],
        worldBooks: [{ name: "顧言的世界書", entries: [entry({ uid: 1, constant: true, content: "【角色書】海港城設定。" })], bind: { defaults: true, apps: [] } }],
    });
    const buffer = cardPng(cardJson);
    assert.equal(readCharacterJsonFromPng(buffer), cardJson, "PNG 裡的 JSON 原樣讀出");
    const data = parseCharacterFromPng(buffer)!;
    assert.equal(data.persona, description, "解析後描述完整");
    const c = createCharacter({ ...data, avatar: null });
    saveCharacters([...loadCharacters(), c]);
    assert.equal(loadCharacters().find(x => x.id === c.id)!.persona, description, "存檔再讀回完整");
    const restored = restoreCharacterWorldBooks(c.id, readCardWorldBooks(readCharacterJsonFromPng(buffer)), createWorldBook);
    assert.equal(restored.created, 1);
    const charBookId = restored.bookIds[0];
    assert.deepEqual(loadBindingConfig().characterBindings.find(b => b.characterId === c.id)!.defaults.worldBookIds, [charBookId]);

    // 全域綁她的世界書；這個角色自己綁了卡裡的書
    await importHerBook();
    const globalIds = loadWorldBooks().filter(b => b.name === "她的世界書").map(b => b.id);
    const env = await setup({ characterId: c.id, globalBooks: globalIds, charBooks: [charBookId] });
    const msgs = await build(env);
    const all = msgs.map(textOf).join("\n");
    const charDesc = msgs.map(textOf).find(t => t.includes("<charDescription>"))!;
    assert.ok(charDesc.includes(`<charDescription>\nYou are 顧言.\n${description}\n</charDescription>`), "描述整段送進提示詞");
    // 9. 角色有自己綁的世界書時取代全域的（不是合併）：全域那本的常駐也不會出現
    assert.ok(all.includes("【角色書】"));
    assert.ok(!all.includes(CONST_A), "角色綁定覆蓋全域綁定（現有行為）");
});
