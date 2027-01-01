// 同一件事記了很多條：模型在同一次整理裡標「已經記過」，程式核對後把新的細節補進那條；對不上的照原本另外存
import { newChar, put, setModel, calls, kind } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import { appendChatOfflineTurn } from "../../lib/chat-offline-storage";
import { loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { loadMemoryConfig, loadMemoryEntriesByType, patchMemoryEntry, saveMemoryConfig } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadTextMergeRecords } from "../../lib/memory-text-dedupe";
import { undoTextMerge } from "../../lib/memory-text-merge-runner";
import { newDetails, repeatClash } from "../../lib/memory-repeat";
import type { MemoryEntry } from "../../lib/memory-types";

const DAY = 86_400_000;
const names = { user: "小滿", she: "她", character: "阿澈" };
const day = (offset: number) => new Date(Date.now() + 8 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
const md = (offset: number) => day(offset).slice(5).split("-").map(Number).join("/");
const PLAN = `${md(5)}小滿要來找我，我們說好一起去看燈會`;
const AGAIN = `小滿${md(5)}會來找我一起看燈會，她要帶相機`;

type Reply = Record<string, unknown>;
function setup() {
    saveUserIdentities([{ id: "u1", name: "小滿", gender: "女", bio: "" } as never]);
    const bindings = loadBindingConfig();
    saveBindingConfig({ ...bindings, globalDefaults: { ...bindings.globalDefaults, userIdentityId: "u1" } });
    const made = newChar();
    let clock = Date.now() - 3 * 3_600_000;
    const talk = (...texts: string[]) => texts.map((content, i) => chat.pushChatMessage({ sessionId: made.sid, role: i % 2 ? "user" : "assistant", content, createdAt: new Date(clock += 60_000).toISOString() }));
    const all = async () => loadMemoryEntriesByType(made.id, "long_term");
    return { ...made, talk, all, texts: async () => (await all()).map(entry => entry.content) };
}
/** 記憶裡的話換成她親口說的那句：出處核對要找得到 */
const said = (content: string) => content.replace(/小滿|她/g, "\u0001").replace(/我們/g, "\u0002").replace(/我/g, "你").replace(/\u0001/g, "我").replace(/\u0002/g, "我們");
/** 每條各配她說過的一句，附上出處 */
const proven = (items: Reply[], from = 2) => JSON.stringify(items.map((item, i) => ({ importance: 3, category: "promise", room: "hopes", about_user: true, proof: [[`T${from + i * 2}`, said(String(item.content))]], ...item })));
/** 舊記憶 PLAN 三天前記下；reply 用代號 M? 指到它 */
async function round(reply: (code: (text: string) => string) => Reply[], old: Partial<MemoryEntry> = {}, during?: (id: string) => Promise<unknown>) {
    const x = setup(), id = `${x.id}_plan`;
    await put(x.id, id, PLAN, { category: "promise", tags: ["燈會"], metadata: { room: "hopes", hopeState: "active" }, ...old });
    const says = reply(() => "").map(item => said(String(item.content)));
    x.talk("燈會", says[0], "那天呢", says[1] ?? "早安", "好");
    setModel(async prompt => {
        if (kind(prompt) !== "sum") return "[]";
        await during?.(id);
        const code = (text: string) => new RegExp(`\\[(M\\d+)\\] [^\\n]*${text}`).exec(prompt)?.[1] ?? "M99";
        return proven(reply(code));
    });
    const result = await runSummarizationPipeline(x.id, "阿澈");
    return { ...x, plan: id, result, asked: calls.length, texts: await x.texts() };
}

test("標了已經記過：那條的字不動、不另外存；只打一次；分開後兩條逐字相同", async () => {
    const x = await round(code => [{ content: AGAIN, repeat_of: code("燈會") }]);
    assert.equal(x.asked, 1);
    assert.match(calls[0], /- act：/);
    assert.deepEqual(x.texts, [PLAN]);
    const [record] = loadTextMergeRecords(x.id);
    assert.deepEqual(await undoTextMerge(x.id, record.id), { success: true, restoredTarget: true });
    const back = await x.all();
    assert.deepEqual(back.map(entry => entry.content).sort(), [AGAIN, PLAN].sort());
    const { embedding: _embedding, ...plan } = back.find(entry => entry.id === x.plan)!;
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), JSON.parse(JSON.stringify(record.targetBefore)));
});

test("有新的細節：模型寫成完整一句換掉舊的，舊的留底", async () => {
    const x = await round(code => [{ content: AGAIN, old: code("燈會"), act: "update", was: "說好一起去看燈會", rest: [], open: true }]);
    assert.deepEqual(x.texts, [AGAIN]); assert.equal(x.asked, 1);
    assert.equal((await x.all())[0].metadata?.correctedFrom, PLAN);
});

test("代號寫錯、抄的那段是真的：改到抄的那條；兩個都不對就不動舊的", async () => {
    for (const [old, was, left] of [["M99", "說好一起去看燈會", [AGAIN]], ["M1", "她把鑰匙弄丟了", [AGAIN, PLAN]]] as const) {
        const x = await round(() => [{ content: AGAIN, old, act: "update", was, rest: [], open: true }]);
        assert.deepEqual(x.texts.sort(), [...left].sort(), was);
    }
});

test("只是在期待記過的那件事：不多一條，那條的字也不動", async () => {
    const x = await round(code => [{ content: `我很期待${md(5)}小滿來找我`, category: "emotion", repeat_of: code("燈會") }]);
    assert.deepEqual(x.texts, [PLAN]);
    assert.equal(loadTextMergeRecords(x.id).length, 1, "留底照樣有");
});

test("沒標、標錯、標成別種編號、標到別的角色：照原本另外存", async () => {
    for (const mark of [undefined, "M99", "T1", "C1", "M0", "#1", "燈會", 3]) assert.deepEqual((await round(() => [{ content: AGAIN, ...(mark === undefined ? {} : { repeat_of: mark }) }])).texts.sort(), [AGAIN, PLAN].sort(), String(mark));
    const x = setup();
    await put("someone_else", "other_plan", PLAN);
    x.talk("一", said(AGAIN), "三", "四");
    setModel(() => proven([{ content: AGAIN, repeat_of: "M1" }]));
    await runSummarizationPipeline(x.id, "阿澈");
    assert.deepEqual(await x.texts(), [AGAIN]);
    assert.deepEqual((await loadMemoryEntriesByType("someone_else", "long_term")).map(entry => entry.content), [PLAN]);
});


test("同一批裡兩條同一件事：併成一條，可以分開；一起指到舊的那條也只留一條，先分開哪筆都逐字還原", async () => {
    const x = setup();
    x.talk("一", said(PLAN), "三", "我吃了牛肉麵", "五", said(AGAIN));
    setModel(() => proven([{ content: PLAN }, { content: "她吃了牛肉麵", category: "daily", proof: [["T4", "我吃了牛肉麵"]] }, { content: AGAIN, repeat_of: "#1" }]));
    await runSummarizationPipeline(x.id, "阿澈");
    assert.deepEqual((await x.texts()).sort(), [PLAN, "她吃了牛肉麵"].sort());
    await undoTextMerge(x.id, loadTextMergeRecords(x.id)[0].id);
    assert.deepEqual((await x.texts()).sort(), [PLAN, "她吃了牛肉麵", AGAIN].sort());

    const third = `${md(5)}小滿來找我看燈會，想吃糖葫蘆`;
    for (const order of [[0, 1], [1, 0]]) {
        const y = await round(code => [{ content: AGAIN, repeat_of: code("燈會") }, { content: third, repeat_of: "#1" }]);
        assert.deepEqual(y.texts, [PLAN]);
        const records = loadTextMergeRecords(y.id);
        assert.equal((await undoTextMerge(y.id, records[order[0]].id)).success, true);
        const taken = order[0] ? third : AGAIN;
        assert.deepEqual((await y.all()).map(entry => entry.content).sort(), [PLAN, taken].sort(), "只拿掉分開的那筆");
        assert.equal((await undoTextMerge(y.id, records[order[1]].id)).success, true);
        assert.deepEqual((await y.all()).map(entry => entry.content).sort(), [AGAIN, PLAN, third].sort(), String(order));
    }
});

test("同一段手動再整理：自動記過的那條會列給模型，標了就不多一條；請求次數一樣", async () => {
    const x = setup();
    const [first] = x.talk("燈會那天你會來嗎", said(PLAN), "好", said(AGAIN), ...Array.from({ length: 30 }, () => "河堤甜湯天燈猜謎".repeat(25)));
    for (let i = 0; i < 14; i += 1) await put(x.id, `${x.id}_other${i}`, `河堤甜湯天燈猜謎第${i + 10}次`, { importance: 1 });
    let listed = "";
    setModel(prompt => { listed = prompt; return proven([{ content: PLAN }]); });
    await runSummarizationPipeline(x.id, "阿澈");
    assert.equal((await x.all()).length, 15);
    setModel(prompt => {
        listed = prompt;
        return proven([{ content: AGAIN, repeat_of: /\[(M\d+)\] [^\n]*小滿要來找我，我們說好/.exec(prompt)?.[1] ?? "" }], 4);
    });
    await runSummarizationPipeline(x.id, "阿澈", { sinceTimestamp: new Date(Date.parse(first.createdAt) - 1).toISOString() });
    assert.match(listed, /\[M\d+\] [^\n]*小滿要來找我，我們說好/);
    assert.equal(calls.length, 1);
    assert.equal((await x.all()).length, 15);
    assert.ok((await x.texts()).includes(PLAN));
});

test("留底寫不進去、記憶寫不進去：都不併，原本那條一字不動，下次再整理", async () => {
    for (const broken of ["backup", "memory"]) {
        const x = setup();
        await put(x.id, `${x.id}_plan`, PLAN, { category: "promise" });
        x.talk("一", said(AGAIN), "三", "四");
        setModel(prompt => {
            if (broken === "backup") idbFaults.kv = key => { if (key.startsWith("float_memory_text_merge_v1_")) throw new Error("滿了"); };
            else idbFaults.op = action => { if (action === "put") throw new Error("滿了"); };
            return proven([{ content: AGAIN, repeat_of: /\[(M\d+)\]/.exec(prompt)?.[1] }]);
        });
        const result = await runSummarizationPipeline(x.id, "阿澈");
        idbFaults.kv = undefined; idbFaults.op = undefined;
        assert.match(result.error ?? "", /記憶寫入失敗/, broken);
        assert.deepEqual(await x.texts(), [PLAN], broken);
    }
});

test("她親手寫的、等模型的時候她改過的：說已經記過，字都不動", async () => {
    const mark = (code: (text: string) => string) => [{ content: AGAIN, repeat_of: code("燈會") }];
    assert.deepEqual((await round(mark, { metadata: { origin: "user_manual" } })).texts, [PLAN]);
    const edited = await round(mark, {}, id => patchMemoryEntry(id, entry => ({ ...entry, content: "她剛改過" })));
    assert.deepEqual(edited.texts, ["她剛改過"], "她改的字不動");
});

test("算得出是同一天的不擋；隔一週的同一個星期幾、做過的事隔幾天又做分開", () => {
    const side = (content: string, at: string, entities: string[] = []) => ({ content, day: at, entities });
    const same = (a: string, x: string, b: string, y: string, e: string[] = []) => !repeatClash(side(a, x, e), side(b, y, e), names);
    assert.ok(same("還有兩天小滿就來找我", "2026-12-29", "還有五天小滿就來找我", "2026-12-26"));
    assert.ok(same("明天小滿來找我", "2026-12-30", "後天小滿來找我", "2026-12-29"));
    assert.ok(same("12/31小滿來找我", "2026-12-29", "週四小滿來找我", "2026-12-26"));
    assert.ok(same("這週六小滿來找我", "2026-12-28", "下週六小滿來找我", "2026-12-26"));
    assert.ok(!same("明天小滿來找我", "2026-12-30", "明天小滿來找我", "2026-12-27"));
    assert.ok(!same("週六小滿來找我", "2026-12-30", "週六小滿來找我", "2026-12-20"));
    assert.ok(!same("12/31小滿來找我", "2026-12-29", "週五小滿來找我", "2026-12-26"));
    assert.ok(!same("我和林澄去看燈會", "2026-12-29", "我和許和去看燈會", "2026-12-29", ["林澄", "許和"]));
    assert.equal(newDetails("小滿會帶那把紅色的傘來找我", "小滿會帶那把藍色的傘來找我", names), "小滿會帶那把紅色的傘來找我");
});

test("三天裡換四種說法講同一件事（自動兩次、手動兩次）：剩一條；整理和向量的請求次數不因為有標而變多", async () => {
    const llm = globalThis.fetch;
    const bindings = loadBindingConfig() as unknown as Record<string, unknown>;
    const seen: Array<{ texts: string[]; asked: number; vectors: number }> = [];
    for (const marked of [false, true]) {
        const x = setup();
        saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: true });
        saveApiConfigs([...loadApiConfigs(), { id: "emb", name: "e", baseUrl: "http://emb.test/v1", apiKey: "k", defaultModel: "e", modelType: "embedding" } as never]);
        saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: "emb" } as never);
        let vectors = 0, asked = 0;
        globalThis.fetch = (async (url: string, init: { body: string }) => {
            const input = JSON.parse(init.body).input as string | string[] | undefined;
            if (input === undefined) { asked += 1; return llm(url, init as never); }
            vectors += 1;
            // 每段字一個方向：幾乎一樣的才會被舊的比對併掉
            return new Response(JSON.stringify({ data: [input].flat().map((text, index) => ({ index, embedding: Array.from({ length: 8 }, (_, i) => Math.sin((i + 1) * [...text].reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 99991, marked ? 7 : 5))) })) }), { status: 200 });
        }) as typeof fetch;
        const told = [PLAN, AGAIN, `我很期待${md(5)}小滿來找我看燈會`, `${md(5)}小滿要來找我，看完燈會她想吃糖葫蘆`];
        try {
            for (const [i, content] of told.entries()) {
                const [first] = x.talk("燈會", said(content), "好", "嗯嗯");
                setModel(prompt => kind(prompt) !== "sum" ? "[]" : proven([{ content, ...(marked && i ? { repeat_of: /\[(M\d+)\] [^\n]*我們說好/.exec(prompt)?.[1] } : {}) }]));
                assert.equal((await runSummarizationPipeline(x.id, "阿澈", i > 1 ? { sinceTimestamp: new Date(Date.parse(first.createdAt) - 1).toISOString() } : {})).success, true);
            }
        } finally { globalThis.fetch = llm; delete bindings.embeddingApiConfigId; saveBindingConfig(bindings as never); }
        seen.push({ texts: await x.texts(), asked, vectors });
    }
    assert.equal(seen[0].texts.length, 4, "沒標：照原本四條");
    assert.deepEqual(seen[1].texts, [PLAN]);
    assert.equal(seen[0].asked, 4); assert.equal(seen[1].asked, 4);
    assert.ok(seen[1].vectors <= seen[0].vectors, `${seen[1].vectors} / ${seen[0].vectors}`);
});

test("群聊、線下整理出來的也走同一套", async () => {
    for (const where of ["group", "offline"]) {
        const x = setup();
        await put(x.id, `${x.id}_plan`, PLAN, { category: "promise" });
        const texts = ["燈會那天呢", said(AGAIN), "好", "嗯嗯"], at = (i: number) => new Date(Date.now() - 3_600_000 + i * 60_000).toISOString();
        if (where === "group") {
            chat.saveChatSessions([...chat.loadChatSessions(), { id: `${x.id}_g`, contactId: `${x.id}_g`, isGroup: true, groupName: "燈會團", participantIds: [x.id, "someone"], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
            texts.forEach((content, i) => chat.pushChatMessage({ sessionId: `${x.id}_g`, role: i % 2 ? "user" : "assistant", content, createdAt: at(i), ...(i % 2 ? {} : { senderCharacterId: x.id, senderName: "阿澈" }) }));
        } else for (let i = 0; i < 4; i += 1) appendChatOfflineTurn({ sessionId: x.sid, userContent: i ? "嗯嗯" : said(AGAIN), assistantContent: "好", summary: `第${i}段：${said(AGAIN)}`, summaryTag: "summary", rawText: "" });
        let seen = "";
        setModel(prompt => {
            if (kind(prompt) !== "sum") return "[]";
            seen = prompt;
            const from = Number([...prompt.matchAll(/\[T(\d+)\][^\n]*相機/g)][0]?.[1] ?? 1);
            return proven([{ content: AGAIN, repeat_of: /\[(M\d+)\] [^\n]*我們說好/.exec(prompt)?.[1] }], from);
        });
        const result = await runSummarizationPipeline(x.id, "阿澈");
        assert.equal(result.success, true, `${where} ${result.error}`);
        assert.match(seen, /相機/, where);
        assert.deepEqual(await x.texts(), [PLAN], where);
    }
});
