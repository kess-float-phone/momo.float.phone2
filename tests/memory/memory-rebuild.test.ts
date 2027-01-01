// 記憶引擎重整的驗收：改一件事只影響那件事、收回會還原、手動約定、原話。三組換過名字、東西、說法的題目都要過，不打真模型。
import { newChar, put, setModel, kind, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { deleteChatMessagesByIds, editChatMessage, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { loadCognitionState, saveCognitionBlock } from "../../lib/memory-cognition";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { restoreCoreVersion } from "../../lib/core-memory-restore";
import { editCognitionItem } from "../../lib/memory-cognition";
import { mergeDuplicates, undoDuplicateMerge } from "../../lib/memory-duplicates-runner";
import { groupPlans } from "../../lib/group-topic-share-runner";
import { userEditMeta } from "../../lib/memory-patch";
import { deleteMemoryEntry, saveMemoryEntry } from "../../lib/memory-storage";
import { loadUnproven } from "../../lib/memory-proof";
import { withoutRetracted } from "../../lib/memory-revise";
import { closeEntry, stateOf } from "../../lib/memory-state";

(window as unknown as { location: unknown }).location ??= { origin: "http://localhost", reload() {} };
// JSZip 讀 Blob 要用瀏覽器的 FileReader
(globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};

const DAY = 86_400_000;
type Item = Record<string, unknown> & { content: string };
type Ask = { old: (about: string) => string; said: (words: string) => [string, string]; prompt: string };
function room(user: string) {
    const { id, sid } = newChar({ persona: "船長" }), other = `${id}b`, gid = `g${id}`, first = loadCharacters().find(item => item.id === id)!;
    saveCharacters([first, { ...first, id: other, name: "周遠" }]);
    saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group_${id}`, isGroup: true, groupName: "群", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
    saveUserIdentities([{ id: "u1", name: user } as never]);
    const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1" }; saveBindingConfig(binding);
    let clock = Date.now() - 5 * 3_600_000;
    /** 說幾句、整理一次：reply 給的是模型讀得懂時會回的東西 */
    const talk = async (lines: string[], reply: (ask: Ask) => Item[]) => {
        const sent = lines.map((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(clock += 60_000).toISOString() } as never));
        setModel(prompt => {
            if (kind(prompt) !== "sum") return "[]";
            const rows = prompt.split("\n"), ask: Ask = { prompt, old: about => rows.find(line => /^\[M\d+\]/.test(line) && line.includes(about))?.match(/M\d+/)?.[0] ?? "M99", said: words => [/\[(T\d+)\]/.exec(rows.find(line => /\[T\d+\]/.test(line) && line.includes(words)) ?? "")?.[1] ?? "T99", words] };
            return JSON.stringify(reply(ask).map(item => ({ importance: 3, category: "daily", tags: [], about_user: true, said_as: "fact", ...item })));
        });
        const result = await runSummarizationPipeline(id, "阿澈");
        assert.ok(result.success, JSON.stringify(result));
        return sent;
    };
    const now = [{ id: "now", role: "user", content: "我回來了", createdAt: new Date().toISOString() }];
    const chat = async () => (await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, now.map(item => ({ ...item, sessionId: sid })) as never)).llmMessages.map(item => typeof item.content === "string" ? item.content : JSON.stringify(item.content)).join("\n");
    /** 只看記憶那幾段，不算聊天紀錄 */
    const memory = async () => (await chat()).split("\n").filter(line => /【|^- |^\d+\./.test(line)).join("\n");
    const group = async () => {
        const seen: string[] = [], real = globalThis.fetch;
        globalThis.fetch = (async (_url: string, init: { body: string }) => { seen.push(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: "[阿澈]: 好" } }] }), { status: 200 }); }) as never;
        try { await generateGroupRawCompletion(loadChatSessions().find(item => item.id === gid)!, now.map(item => ({ ...item, sessionId: gid })) as never); } finally { globalThis.fetch = real; }
        return seen.join("");
    };
    const interview = async () => JSON.stringify((await previewInterviewMagazinePromptPayload({ characterIds: id, theme: "近況", question: "近況", mode: "answer" })).messages);
    const all = () => loadMemoryEntriesByType(id, "long_term");
    const promises = async () => (await loadCognitionState(id, { shown: true })).promises.map(item => item.text);
    return { id, sid, talk, chat, memory, group, interview, all, promises };
}

// 三組：名字、東西、說法都換過
const SETS = [
    { user: "小滿", a: "蝦", b: "芒果", two: "我對蝦過敏，芒果也會過敏", ok: "我複檢過了，芒果可以吃了", fine: "芒果已經可以吃了", class: "陶藝課", ban: "鋼琴比賽", show: "看電影", off: "電影不看了，我要加班", wish: "不要再提鋼琴比賽" },
    { user: "阿寧", a: "花生", b: "牛奶", two: "花生跟牛奶我都不能碰，會起疹子", ok: "醫生說我牛奶沒事了，昨天喝了一整杯", fine: "牛奶後來檢查沒事，可以喝了", class: "游泳課", ban: "前公司", show: "聽演唱會", off: "演唱會那張票我退掉了", wish: "別再提前公司" },
    { user: "Mia", a: "蜂蜜", b: "奇異果", two: "蜂蜜和奇異果我一吃喉嚨就癢", ok: "奇異果上禮拜試了一整顆都沒怎樣", fine: "奇異果上週試吃沒有反應了", class: "吉他課", ban: "高中那件事", show: "逛夜市", off: "夜市下次再說，我那天回老家", wish: "高中那件事以後不要再提" },
];

for (const set of SETS) {
    test(`${set.user}：兩種過敏寫在同一句，好了一種，另一種到最後送出的內容都還在；收回那句就還原`, async () => {
        const x = room(set.user), both = `${set.user}對${set.a}和${set.b}都過敏`;
        await x.talk([set.two, "記住了", "嗯", "好"], ask => [{ content: both, keep: true, proof: [ask.said(set.two)], importance: 5 }]);
        const [line] = await x.talk([set.ok, "太好了", "對啊", "那下次買"], ask => [{ content: set.fine, keep: true, act: "update", old: ask.old(both), was: both, rest: [{ content: `${set.user}對${set.a}過敏`, open: false }], proof: [ask.said(set.ok)] }]);
        const texts = (await x.all()).filter(entry => stateOf(entry) === "open").map(entry => entry.content);
        assert.ok(texts.some(text => text.includes(set.a) && /過敏/.test(text)), texts.join("／")); assert.ok(texts.includes(set.fine)); assert.ok(!texts.includes(both));
        for (const place of [x.chat, x.group]) { const text = await place(); assert.ok(text.includes(`${set.user}對${set.a}過敏`), "另一種還在"); assert.ok(text.includes(set.fine), "好了的也寫明"); assert.ok(!text.includes(both), "舊的整句沒有補回來"); }
        // 「好了」那句收回：兩種都照原本的
        retractChatMessage(line.id);
        const back = async (when: string) => { const text = await x.memory(); assert.ok(text.includes(set.a) && text.includes(both) && !text.includes(set.fine), `${when}：${text.slice(0, 1200)}`); };
        await back("還沒整理");
        await x.talk(["今天好冷", "多穿點", "嗯", "好"], () => []);
        await back("整理之後");
    });

    test(`${set.user}：上課、不要提的、約好的寫在同一條，只取消約好的那件`, async () => {
        const x = room(set.user), mixed = `${set.user}每週四上${set.class}，${set.wish}，我們還約好週六去${set.show}`;
        await x.talk([mixed.replaceAll(set.user, "我"), "好", "嗯", "好"], ask => [{ content: mixed, keep: true, open: true, category: "promise", proof: [ask.said(mixed.replaceAll(set.user, "我"))] }]);
        assert.equal((await x.promises()).length, 1);
        await x.talk([set.off, "沒關係", "嗯", "好"], ask => [{ content: `${set.user}取消了週六去${set.show}的約定`, act: "cancelled", old: ask.old(mixed.slice(0, 8)), was: mixed.slice(0, 12), rest: [{ content: `${set.user}每週四上${set.class}`, open: false }, { content: `${set.user}說${set.wish}`, open: false }], proof: [ask.said(set.off)] }]);
        assert.deepEqual(await x.promises(), [], "約定清單沒有它");
        const text = await x.chat();
        assert.ok(text.includes(`一定要記得】`) && text.slice(text.indexOf("一定要記得】")).split("\n")[0].includes(set.ban), "不要提的還在");
        assert.ok((await x.all()).some(entry => stateOf(entry) === "open" && entry.content.includes(set.class)), "上課那件還在");
        assert.ok(!(await x.memory()).includes(`約好週六去${set.show}`), "沒有留著還在約的說法");
    });
}

test("模型沒交代裡面其他的事：字不動、不整條結掉，只在後面寫明哪件變了", async () => {
    const x = room("小滿"), both = "小滿對蝦和芒果都過敏";
    await x.talk(["我對蝦和芒果都過敏", "好", "嗯", "好"], ask => [{ content: both, keep: true, proof: [ask.said("我對蝦和芒果都過敏")] }]);
    await x.talk(["芒果好了", "好", "嗯", "好"], ask => [{ content: "小滿的芒果好了，可以吃", act: "update", old: ask.old(both), was: both, proof: [ask.said("芒果好了")] }]);
    const text = await x.chat();
    assert.match(text, /小滿對蝦和芒果都過敏（裡面有一部分後來變了：小滿的芒果好了，可以吃。其他的照舊）/);
});

test("附的原話是現在的樣子：改成「不要再提」就附改過的；收回就不附", async () => {
    const x = room("小滿");
    const [line] = await x.talk(["你要再提比賽的事喔", "好", "嗯", "好"], ask => [{ content: "小滿說比賽的事要再提，不要提的是輸掉那場", keep: true, proof: [ask.said("要再提比賽")] }]);
    assert.match(await x.memory(), /原話：小滿說「你要再提比賽的事喔」/);
    editChatMessage(line.id, "你不要再提比賽的事喔");
    const text = await x.memory();
    assert.doesNotMatch(text, /「你要再提比賽/); assert.doesNotMatch(text, /說「要再提比賽」/);
});

test("普通約定、私密的原話：群聊和訪談的標題、附註、引文都沒有；私聊照附", async () => {
    const x = room("小滿"), words = "週六看展，晚上去開房間，我想跟你上床";
    await x.talk([words, "好", "嗯", "好"], ask => [{ content: "我和小滿約好週六去看展", category: "promise", open: true, proof: [ask.said(words)], title: "上床" }]);
    assert.ok((await x.memory()).includes("上床"), "私聊有");
    for (const [name, place] of [["群聊", x.group], ["訪談", x.interview]] as const) { const text = await place(); assert.ok(text.includes("週六去看展"), `${name}約定還在`); assert.ok(!/開房間/.test(text.replace(words, name === "訪談" ? words : words)) || !text.includes("原話：小滿說「週六看展"), `${name}不附私密原話`); assert.ok(!text.includes("（原話："), `${name}一律不附`); }
});

test("她手動加的約定：取消後字一樣、清單不列、新的記憶寫明取消；收回又回來；重開、匯入後一樣", async () => {
    const x = room("小滿"), hers = "7/5 帶麻吉去海邊跑一跑！！";
    await saveCognitionBlock(x.id, "promises", [{ text: hers, manual: true }]);
    const [line] = await x.talk(["麻吉腳受傷，海邊不去了", "好", "嗯", "好"], ask => [{ content: "小滿取消了 7/5 帶麻吉去海邊", act: "cancelled", old: ask.old("海邊"), was: "麻吉去海邊", proof: [ask.said("海邊不去了")] }]);
    assert.deepEqual(await x.promises(), []);
    const stored = (await loadMemoryEntriesByType(x.id, "cognition")).find(entry => entry.metadata?.block === "promises")!;
    assert.ok(JSON.stringify(stored).includes(hers), "原文一字不動");
    assert.ok((await x.all()).some(entry => /取消/.test(entry.content)));
    // 真的匯出、匯入一次，再換回舊的核心：都不會把取消的帶回來，原文也一字不差
    for (const [n, text] of [[1, "我記得小滿約了海邊。"], [2, "我喜歡小滿。"]] as const) await put(x.id, `${x.id}c${n}`, text, { type: "core", metadata: { coreVersion: n } });
    const { blob } = await createBackupBlob(["memory"]);
    await saveCognitionBlock(x.id, "promises", []);
    await importBackupBlob(blob, ["memory"], { overwrite: true });
    assert.deepEqual(await x.promises(), []);
    assert.deepEqual((await loadMemoryEntriesByType(x.id, "cognition")).find(entry => entry.metadata?.block === "promises")!.metadata, stored.metadata);
    assert.ok((await restoreCoreVersion(x.id, `${x.id}c1`)).success);
    assert.deepEqual(await x.promises(), []);
    retractChatMessage(line.id);
    await x.talk(["今天好冷", "嗯", "對", "好"], () => []);
    assert.deepEqual(await x.promises(), [hers], "取消那句收回，約定回來");
});

test("她手動加、改過的長期記憶：字句不動，有新的原話時狀態會更新；那句收回就照原本的", async () => {
    for (const metadata of [{ origin: "user_manual" }, { contentEditedAt: "x", editedByUser: true }]) {
        const x = room("小滿"), hers = "我們約好6月去看海，小滿說想帶相機！";
        await put(x.id, `${x.id}h`, hers, { category: "promise", metadata });
        const [line] = await x.talk(["看海那次不去了", "好", "嗯", "好"], ask => [{ content: "小滿取消了6月看海的約定", act: "cancelled", old: ask.old("看海"), was: "去看海", rest: [], proof: [ask.said("看海那次不去了")] }]);
        const mine = async () => (await x.all()).find(entry => entry.id === `${x.id}h`)!;
        assert.equal((await mine()).content, hers); assert.equal(stateOf(await mine()), "cancelled"); assert.deepEqual(await x.promises(), []);
        retractChatMessage(line.id);
        await x.talk(["今天好冷", "嗯", "對", "好"], () => []);
        assert.equal((await mine()).content, hers); assert.equal(stateOf(await mine()), "open"); assert.deepEqual(await x.promises(), [hers]);
    }
});

test("同一件事約了兩天：只關講到的那一次；做完和取消分得開", async () => {
    const x = room("小滿");
    await put(x.id, `${x.id}a`, "我們約好週六去爬山", { category: "promise" }); await put(x.id, `${x.id}b`, "我們約好下個月也去爬山", { category: "promise" });
    await x.talk(["今天爬完山好累", "辛苦了", "嗯", "好"], ask => [{ content: "我和小滿週六爬完山了", act: "done", old: ask.old("週六去爬山"), was: "週六去爬山", rest: [], proof: [ask.said("今天爬完山好累")] }]);
    assert.deepEqual(await x.promises(), ["我們約好下個月也去爬山"]);
    const states = Object.fromEntries((await x.all()).map(entry => [entry.id, stateOf(entry)]));
    assert.equal(states[`${x.id}a`], "done"); assert.equal(states[`${x.id}b`], "open");
    assert.equal(calls.filter(prompt => kind(prompt) === "sum").length, 1, "沒有多打");
});

test("擋得住的：引用別人的訊息說成她說的、沒有的原話、照抄的那段不存在", async () => {
    const x = room("小滿");
    await put(x.id, `${x.id}keep`, "小滿喜歡藍色");
    await x.talk(["今天好累", "我對貓毛過敏，我也想去東京", "喔", "好"], ask => [
        { content: "小滿對貓毛過敏", keep: true, source: "user", proof: [ask.said("我對貓毛過敏")] },
        { content: "小滿想去東京", source: "user", proof: [ask.said("我也想去東京")] },
        { content: "小滿說她會潛水", source: "user", proof: [["T1", "我會潛水"]] },
        { content: "小滿喜歡紅色", act: "update", old: "M1", was: "喜歡吃辣", rest: [], proof: [ask.said("今天好累")] },
    ]);
    const texts = (await x.all()).filter(entry => stateOf(entry) === "open").map(entry => entry.content);
    assert.ok(!texts.includes("小滿想去東京"), "引用錯人的訊息");
    assert.equal((await x.all()).find(entry => entry.content === "小滿對貓毛過敏")?.metadata?.howKnown, "unsure", "過敏先存著，標不太確定，照有過敏處理"); assert.ok(!texts.includes("小滿說她會潛水"), "沒有這句原話"); assert.ok(texts.includes("小滿喜歡藍色"), "舊的沒有被蓋掉");
});

// 這幾種程式擋不住，照實記下來：意思是模型讀的，原話有附、說話的人也對。靠附在後面的原話讓他自己對，和她之後糾正
test("擋不住的（照實列）：不怕寫成怕、不要寫成要、引用她的原話卻換了主詞；但送出去時後面附著原話", async () => {
    const x = room("小滿");
    await x.talk(["我不怕打雷", "好", "不要再提比賽的事", "好", "我會過敏的是貓毛", "好"], ask => [
        { content: "小滿怕打雷", proof: [ask.said("我不怕打雷")] },
        { content: "小滿要我多提比賽的事", keep: true, proof: [ask.said("不要再提比賽的事")] },
        { content: "我對貓毛過敏", keep: true, about_user: false, proof: [ask.said("我會過敏的是貓毛")] },
    ]);
    const texts = (await x.all()).map(entry => entry.content);
    for (const wrong of ["小滿怕打雷", "小滿要我多提比賽的事", "我對貓毛過敏"]) assert.ok(texts.includes(wrong), `現在擋得住了就更新這份清單：${wrong}`);
    const text = await x.memory();
    assert.match(text, /小滿要我多提比賽的事[^；\n]*（原話：小滿說「不要再提比賽的事」）/); assert.match(text, /我對貓毛過敏[^；\n]*（原話：小滿說「我會過敏的是貓毛」）/);
});

test("畫面上的約定：改了算她寫的，刪了不再算回來，記憶本身不動；沒列出來的照留", async () => {
    const x = room("小滿"), plan = "我們約好下個月去看海", text = "小滿想改成看夕陽";
    await put(x.id, `${x.id}p`, plan, { category: "promise" });
    const listed = async () => (await loadCognitionState(x.id, { shown: true })).promises;
    const first = await listed(); assert.deepEqual(first.map(item => item.text), [plan]);
    await saveCognitionBlock(x.id, "promises", first.map(item => editCognitionItem(item, text, new Date().toISOString())), first);
    const edited = await listed(); assert.deepEqual(edited.map(item => item.text), [text]); assert.ok(edited[0].edited);
    await saveCognitionBlock(x.id, "promises", [], edited);
    assert.deepEqual(await listed(), [], "刪掉改過的，也不會從記憶再算出原本那條");
    assert.equal((await x.all())[0].content, plan);
});

test("便利貼到期、日子過了：只是不再提醒，不寫成做過，也不寫成取消", async () => {
    const x = room("小滿");
    await put(x.id, `${x.id}n`, "我們約好要去看海", { category: "promise", metadata: { pinnedUntil: new Date(Date.now() - DAY).toISOString() } });
    await x.talk(["今天好冷", "嗯", "對", "好"], () => []);
    const entry = (await x.all())[0];
    assert.equal(stateOf(entry), "open"); assert.equal(entry.content, "我們約好要去看海"); assert.equal(entry.metadata?.closedBy, undefined);
});

// 覆核抓到的五項：每條在修之前都不會過

test("rest 寫空的、少寫一樣：同一條裡其他的過敏、不要提的還在，原文不動", async () => {
    const cases: Array<[string, string, string, "update" | "done" | "cancelled", Array<{ content: string; open: boolean }>, RegExp]> = [
        ["小滿對蝦和芒果都過敏", "芒果好了", "小滿的芒果過敏好了", "update", [], /蝦/],
        ["小滿對蝦和芒果都過敏", "芒果好了", "小滿的芒果過敏好了", "done", [], /蝦/],
        ["小滿對螃蟹、桃子和花生都過敏", "桃子好了", "小滿的桃子過敏好了", "update", [{ content: "小滿對花生過敏", open: false }], /螃蟹/],
        ["小滿下週五要去看牙醫，她說不要再提鋼琴比賽", "牙醫取消了", "小滿取消了下週五的牙醫", "cancelled", [], /鋼琴/],
    ];
    for (const [old, line, content, act, rest, still] of cases) {
        const x = room("小滿");
        await x.talk([old, "好", "嗯", "好"], ask => [{ content: old, keep: true, proof: [ask.said(old)] }]);
        await x.talk([line, "好", "嗯", "好"], ask => [{ content, act, old: ask.old(old), was: old.slice(2, 10), rest, proof: [ask.said(line)] }]);
        assert.match(await x.memory(), still, old); assert.ok((await x.all()).some(entry => entry.content === old), old);
    }
});

test("rest 寫齊的照舊換掉：變了的那件不留舊的", async () => {
    const x = room("小滿"), old = "小滿對蝦和芒果都過敏";
    await x.talk([old, "好", "嗯", "好"], ask => [{ content: old, keep: true, proof: [ask.said(old)] }]);
    await x.talk(["芒果好了", "好", "嗯", "好"], ask => [{ content: "小滿的芒果過敏好了", act: "update", old: ask.old(old), was: old, rest: [{ content: "小滿對蝦過敏", open: false }], proof: [ask.said("芒果好了")] }]);
    assert.ok(!(await x.all()).some(entry => entry.content === old)); assert.match(await x.memory(), /對蝦過敏/);
});

test("過敏、不要提的只有她自己說才改得動：他說的不存，列在沒存進去的，也不再試", async () => {
    const x = room("小滿"), old = "小滿對蝦過敏";
    await x.talk(["我對蝦過敏", "好", "嗯", "好"], ask => [{ content: old, keep: true, proof: [ask.said("我對蝦過敏")] }]);
    await x.talk(["今天好累", "蝦你現在應該可以吃了", "嗯", "好"], ask => [{ content: "小滿現在可以吃蝦了", act: "update", source: "self", old: ask.old(old), was: old, rest: [], proof: [ask.said("應該可以吃了")] }]);
    await x.talk(["今天好冷", "嗯", "對", "好"], () => []);
    assert.deepEqual((await x.all()).map(entry => entry.content), [old]); assert.equal(stateOf((await x.all())[0]), "open");
    assert.deepEqual(loadUnproven(x.id).map(item => [item.entry.content, item.tries]), [["小滿現在可以吃蝦了", 1]]);
});

test("私聊約好、寫到另一位成員的事：不進群聊話題的整理；在這個群約的照帶", async () => {
    const x = room("小滿");
    await put(x.id, `${x.id}p`, "我和小滿約好瞞著周遠，7/5 幫他辦驚喜生日會", { category: "promise", createdAt: new Date().toISOString(), metadata: { sourceSessionIds: [x.sid] } });
    await put(x.id, `${x.id}g`, "大家約好 7/6 一起吃火鍋", { category: "promise", createdAt: new Date().toISOString(), metadata: { sourceSessionIds: [`g${x.id}`] } });
    assert.deepEqual((await groupPlans(`g${x.id}`, [x.id, `${x.id}b`])).map(plan => plan.text), ["大家約好 7/6 一起吃火鍋"]);
});

test("寫著取消的那兩條併成一條：約定不復活；分開後一樣；整條刪掉才回來", async () => {
    const x = room("小滿"), at = new Date().toISOString(), plan = "我和小滿約好一起看電影", off = "小滿取消了一起看電影的約定，因為要加班";
    for (const by of ["n1", "n2"]) {
        for (const entry of await x.all()) await deleteMemoryEntry(entry.id);
        await put(x.id, `${x.id}p`, plan, closeEntry({ id: `${x.id}p`, characterId: x.id, sourceApp: "chat", type: "long_term", content: plan, importance: 0.5, category: "promise", createdAt: at, updatedAt: at } as never, "cancelled", at, { by: `${x.id}${by}` }) as never);
        await put(x.id, `${x.id}n1`, off, { importance: 0.9 }); await put(x.id, `${x.id}n2`, off);
        const merged = await mergeDuplicates(x.id, (await x.all()).filter(entry => entry.content === off));
        assert.equal(merged.status, "ok"); assert.deepEqual(await x.promises(), [], by);
        assert.equal(await undoDuplicateMerge(x.id, (merged as Extract<typeof merged, { status: "ok" }>).done), "ok"); assert.deepEqual(await x.promises(), [], by);
        for (const entry of await x.all()) if (entry.content === off) await deleteMemoryEntry(entry.id);
        assert.deepEqual(await x.promises(), [plan], by);
    }
});

test("手動約定取消後，她改成新的約：照她現在寫的列，後面不接舊的狀態", async () => {
    const x = room("小滿"), id = `${x.id}_manual_1`, next = "改約下週六看電影";
    await put(x.id, id, "週六看電影", { category: "promise", metadata: { origin: "user_manual" } });
    await x.talk(["電影取消了", "好", "嗯", "好"], ask => [{ content: "小滿取消了週六的電影", act: "cancelled", old: ask.old("看電影"), was: "週六看電影", rest: [], proof: [ask.said("電影取消了")] }]);
    assert.deepEqual(await x.promises(), []);
    const old = (await x.all()).find(entry => entry.id === id)!, now = new Date().toISOString();
    await saveMemoryEntry({ ...old, content: next, updatedAt: now, metadata: { ...old.metadata, ...userEditMeta(old, true, now) } });
    assert.deepEqual(await x.promises(), [next]); assert.doesNotMatch((await x.memory()).split("\n").filter(line => line.includes(next)).join(""), /後來/);
});

test("「騙你的啦」：已經存了的那條改成在開玩笑，留底；收回那句就還原；單純的玩笑改不動舊的", async () => {
    const x = room("小滿"), fake = "小滿搬去日本了";
    await x.talk(["我搬去日本了", "真的？", "嗯", "好"], ask => [{ content: fake, proof: [ask.said("我搬去日本了")] }]);
    await x.talk(["我昨天飛去月球吃早餐", "喔？", "嘿", "好"], ask => [{ content: "小滿開玩笑說搬去月球了", source: "joke", act: "update", old: ask.old("日本"), was: fake, rest: [], proof: [ask.said("飛去月球")] }]);
    assert.ok((await x.all()).some(entry => entry.content === fake), "玩笑蓋不掉真的");
    const [line] = await x.talk(["騙你的啦，我沒搬", "齁", "嘿", "好"], ask => [{ content: "小滿說搬去日本是在開玩笑，其實沒搬", source: "joke", act: "joke", old: ask.old("日本"), was: fake, rest: [], proof: [ask.said("騙你的啦")] }]);
    assert.ok(!(await x.all()).some(entry => entry.content === fake)); assert.equal((await x.all()).find(entry => /其實沒搬/.test(entry.content))?.metadata?.correctedFrom, fake);
    retractChatMessage(line.id);
    const sent = withoutRetracted(await x.all(), [{ id: line.id, before: "騙你的啦，我沒搬", after: null }] as never).find(entry => entry.content === fake)!;
    assert.ok(sent, "送出去的換回原本那句"); assert.notEqual(sent.metadata?.howKnown, "joke"); assert.equal((sent.metadata?.proof as Array<{ quote: string }>)[0].quote, "我搬去日本了");
});

test("寫得含蓄的私下約定：整理時標成私下的，私聊照帶；群聊、訪談的記憶、約定清單、便利貼都不帶，同一批普通的約定照帶", async () => {
    const x = room("小滿"), secret = "說好下次見面先把門鈴拔掉，把那天沒做完的做完", plain = "約好週六去看海";
    const sent = await x.talk([`我們${secret}`, "好", `${plain}喔`, "好"], ask => {
        assert.match(ask.prompt, /- private：/);
        return [{ content: secret, category: "promise", open: true, private: true, pin_days: 7, proof: [ask.said(secret)] }, { content: plain, category: "promise", open: true, pin_days: 7, proof: [ask.said(plain)] }];
    });
    assert.deepEqual((await x.all()).map(entry => entry.metadata?.private === true).sort(), [false, true]);
    assert.ok((await x.memory()).includes("門鈴"), "私聊照帶");
    // 聊天紀錄不算：只看記憶和常駐那幾段
    deleteChatMessagesByIds(x.sid, sent.map(message => message.id));
    for (const [where, place] of [["群聊", x.group], ["訪談", x.interview]] as const) { const text = await place(); assert.ok(text.includes("去看海"), `${where}少了普通約定`); assert.ok(!text.includes("門鈴"), `${where}帶了私下的`); }
    // 併成一條之後，標記還在
    const same = "她說那天的燈關得剛剛好", at = new Date().toISOString();
    for (const [n, metadata] of [{}, { private: true }].entries()) await saveMemoryEntry({ id: `${x.id}same${n}`, characterId: x.id, sourceApp: "chat", type: "long_term", content: same, importance: 0.5 - n / 10, createdAt: at, updatedAt: at, metadata });
    const merged = await mergeDuplicates(x.id, (await x.all()).filter(entry => entry.content === same)); assert.equal(merged.status, "ok", JSON.stringify(merged));
    assert.deepEqual((await x.all()).filter(entry => entry.content === same).map(entry => entry.metadata?.private), [true]);
});

test("從私下的記憶寫進常駐認知的那一條，群聊也不帶", async () => {
    const x = room("小滿");
    await saveMemoryEntry({ id: `${x.id}p`, characterId: x.id, sourceApp: "chat", type: "long_term", content: "她喜歡我那天的樣子", importance: 0.5, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), metadata: { private: true } });
    await saveCognitionBlock(x.id, "user_likes", [{ text: "喜歡我那天慢慢來的樣子", from: [`${x.id}p`] }, { text: "喜歡喝無糖茶", from: [] }] as never);
    assert.match(await x.chat(), /慢慢來的樣子/); const text = await x.group(); assert.match(text, /無糖茶/); assert.doesNotMatch(text, /那天慢慢來|那天的樣子/);
});
