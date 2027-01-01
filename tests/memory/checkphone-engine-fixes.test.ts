// 查手機引擎：收回與隱藏的內容不再帶出去、壞回覆不蓋掉原本的、格式讀得準（假 API）
import { newChar } from "./helpers/memory-kit";
import Dexie from "dexie";
import test from "node:test";
import assert from "node:assert/strict";
import * as cp from "../../lib/checkphone-engine";
import { savePhoneSnapshot } from "../../lib/checkphone-storage";
import { CHECKPHONE_FIXED_APP_IDS, CHECKPHONE_OPTIONAL_POOL_APP_IDS, type CheckPhoneAppId, type CheckPhoneChatPayload } from "../../lib/checkphone-config";
import { createGroupSession, deleteChatMessagesByIds, loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { addMomentComment, addMomentPost, deleteMomentComment, deleteMomentPost, updateMomentPost } from "../../lib/moments-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("上次時間");

// 刪貼文、刪留言會動到資料庫，測試環境沒有：當成裡面是空的
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.get = async () => undefined;
table.where = () => ({ equals: () => ({ delete: async () => 0, toArray: async () => [] }) });

const SECRET = "鑰匙放在花盆底下";
const CHAT = "#補充會話1\n[名稱]小安\n[訊息1方向]incoming\n[訊息1正文]明天見";
const NOTE = "#備忘錄1\n[標題]買東西\n[正文]買兩瓶牛奶";
const lines = (count: number, make: (n: number) => string) => Array.from({ length: count }, (_, i) => make(i + 1)).join("\n");

function setup(reply: string | (() => string) = CHAT, userName = "小滿") {
    const { id, sid } = newChar();
    saveUserIdentities([{ id: "u", name: userName, persona: "" } as never]);
    const binding = loadBindingConfig();
    saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, userIdentityId: "u" } });
    const sent: string[] = [];
    const box = { reply, finish: "stop" };
    globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
        sent.push((JSON.parse(init.body).messages as Array<{ content: string }>).map(m => m.content).join("\n"));
        const content = typeof box.reply === "function" ? box.reply() : box.reply;
        return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: box.finish }] }), { status: 200 });
    }) as never;
    return {
        id, sid, sent, box,
        say: (content = SECRET, sessionId = sid) => pushChatMessage({ sessionId, role: "user", content } as never)!,
        post: () => addMomentPost({ authorType: "user", authorId: "user", visibility: [id], content: SECRET } as never)!,
        keep: (appId: CheckPhoneAppId, payload: unknown, updatedAt = "2026-01-02T00:00:00.000Z") =>
            savePhoneSnapshot({ id: `${id}:${appId}`, characterId: id, appId, generatedAt: updatedAt, updatedAt, summary: "", payload } as never),
    };
}
const has = (value: unknown, text = SECRET) => JSON.stringify(value).includes(text);

test("還在組提示詞時收回：送出去的內容裡沒有原文", async () => {
    const r = setup();
    for (const run of [() => cp.generateCheckPhoneChat(r.id), () => cp.generateCheckPhoneNotes(r.id), () => cp.generateCheckPhoneAppBatch(r.id, ["chat", "notes"]), () => cp.generateCheckPhoneManifest(r.id)]) {
        const message = r.say();
        const pending = run();
        retractChatMessage(message.id);
        await pending;
        assert.ok(r.sent.at(-1) && !has(r.sent.at(-1)));
    }
});

test("等回覆時收回或隱藏：成功、讀不懂、批次的結果都沒有原文", async () => {
    for (const reply of [CHAT, "讀不懂的回覆", ""]) {
        const r = setup();
        const message = r.say(), post = r.post();
        r.box.reply = () => { retractChatMessage(message.id); updateMomentPost(post.id, { visibility: [] }); return reply; };
        const { payload } = await cp.generateCheckPhoneChat(r.id);
        assert.equal(r.sent.length, 1);
        assert.ok(payload && !has(payload), reply);
    }
    const r = setup();
    const message = r.say();
    r.box.reply = () => { retractChatMessage(message.id); return `<<<APP:chat>>>\n${CHAT}\n<<<END_APP>>>\n<<<APP:notes>>>\n${NOTE}\n<<<END_APP>>>`; };
    const { items } = await cp.generateCheckPhoneAppBatch(r.id, ["chat", "notes"]);
    assert.ok(items.every(item => item.payload) && !has(items));
});

test("上次快照之後收回、隱藏、刪除：單查、批次、預覽都不再帶出原文，存檔不動", async () => {
    type Rig = ReturnType<typeof setup>;
    const gone: Array<(r: Rig) => () => void> = [
        r => { const m = r.say(); return () => retractChatMessage(m.id); },
        r => { const m = r.say(); return () => { deleteChatMessagesByIds(r.sid, [m.id]); }; },
        r => { const p = r.post(); return () => updateMomentPost(p.id, { visibility: [] }); },
        r => { const p = r.post(); return () => deleteMomentPost(p.id); },
    ];
    for (const make of gone) {
        const r = setup();
        const remove = make(r);
        const { payload } = await cp.generateCheckPhoneChat(r.id);
        assert.ok(has(payload));
        await r.keep("chat", payload);
        assert.ok(has((await cp.previewCheckPhonePromptPayload(r.id, "chat")).messages), "還看得到的照樣在預覽裡");
        remove();
        await cp.generateCheckPhoneChat(r.id, payload);
        assert.ok(!has(r.sent.at(-1)));
        assert.ok(r.sent.at(-1)!.includes("[上次完整快照摘要]\n") && has(r.sent.at(-1), "小安：明天見"), "補充的內容照舊接續");
        await cp.generateCheckPhoneAppBatch(r.id, ["chat", "notes"]);
        assert.ok(!has(r.sent.at(-1)) && has(r.sent.at(-1), "[聊天上次快照]"));
        assert.ok(!has((await cp.previewCheckPhonePromptPayload(r.id, "chat")).messages));
        assert.ok(has(payload));
    }
});

test("重看快照：收回的換成收回字樣，看不到的留言拿掉，其他原樣", async () => {
    const r = setup();
    const kept = r.say("早安"), taken = r.say(), post = r.post();
    const comment = addMomentComment({ postId: post.id, authorType: "user", authorId: "user", content: "補一句" } as never);
    const payload = (await cp.generateCheckPhoneChat(r.id)).payload!;
    assert.deepEqual(cp.recheckCheckPhoneChatPayload(r.id, payload), payload);
    retractChatMessage(taken.id);
    deleteMomentComment(comment.id);
    const next = cp.recheckCheckPhoneChatPayload(r.id, payload);
    assert.deepEqual(next.conversations[0].messages.map(m => [m.id, m.text]), [[kept.id, "早安"], [taken.id, "你撤回了一條訊息"]]);
    assert.equal(next.conversations[0].preview, "你撤回了一條訊息");
    assert.deepEqual([next.momentsFeed[0].comments.length, next.momentsFeed[0].commentCountLabel], [0, "0 評論"]);
    assert.deepEqual(next.conversations[1], payload.conversations[1]);
    assert.doesNotThrow(() => cp.recheckCheckPhoneChatPayload(r.id, {} as CheckPhoneChatPayload));
});

test("選好的 API 不見了就不送並說去哪裡改；沒選過的照舊用第一組", async () => {
    const r = setup();
    const use = (apiConfigId?: string) => { const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, apiConfigId } }); };
    use("gone");
    assert.match((await cp.generateCheckPhoneChat(r.id)).error ?? "", /「API 套用規則」/);
    assert.match((await cp.generateCheckPhoneAppBatch(r.id, ["notes"])).error ?? "", /「API 套用規則」/);
    assert.equal(r.sent.length, 0);
    use(undefined);
    assert.equal((await cp.generateCheckPhoneChat(r.id)).error, undefined);
    assert.equal(r.sent.length, 1);
});

test("桌面清單：空的或錯誤訊息不算成功，角色排的順序照用，漏排的補齊", async () => {
    const r = setup();
    for (const raw of ["{}", "[]", '{"message":"稍後再試"}', '{"optionalAppIds":["不認得"]}']) {
        r.box.reply = raw;
        const { manifest, error } = await cp.generateCheckPhoneManifest(r.id);
        assert.ok(!manifest && error, raw);
    }
    const optionalAppIds = CHECKPHONE_OPTIONAL_POOL_APP_IDS.slice(0, 8);
    const topAppIds = [...optionalAppIds, ...CHECKPHONE_FIXED_APP_IDS].reverse();
    r.box.reply = JSON.stringify({ optionalAppIds, topAppIds });
    assert.deepEqual((await cp.generateCheckPhoneManifest(r.id)).manifest?.topAppIds, topAppIds);
    r.box.reply = JSON.stringify({ optionalAppIds });
    assert.deepEqual((await cp.generateCheckPhoneManifest(r.id)).manifest?.topAppIds, [...CHECKPHONE_FIXED_APP_IDS, ...optionalAppIds]);
});

test("真實朋友圈連看得到的留言一起給，只帶最近八則貼文的", async () => {
    const r = setup();
    for (let i = 1; i <= 9; i += 1) {
        const post = addMomentPost({ authorType: "user", authorId: "user", visibility: [r.id], content: `貼文${i}`, createdAt: `2026-01-0${i}T00:00:00.000Z` } as never)!;
        addMomentComment({ postId: post.id, authorType: "user", authorId: "user", content: `留言${i}` } as never);
    }
    await cp.generateCheckPhoneChat(r.id);
    const section = r.sent[0].split("[真實朋友圈]")[1].split("[真實聯絡人]")[0];
    assert.equal(section.match(/- 朋友圈 /g)?.length, 9);
    assert.equal(section.match(/ {2}- 留言 小滿｜留言/g)?.length, 8);
});

test("群聊：同名的兩個群都在；只留名字的舊訊息照名字分左右；名字是單字不誤擋", async () => {
    const r = setup("#補充群聊1\n[名稱]球隊\n[訊息1作者]小安\n[訊息1正文]明天打球", "明");
    for (const text of ["去花市", "去逛街"]) r.say(text, createGroupSession("好友", [r.id, "other"]).id);
    const old = createGroupSession("同學", [r.id, "other"]).id;
    for (const senderName of ["小乙", "阿澈"]) pushChatMessage({ sessionId: old, role: "assistant", senderName, content: "下課了" } as never);
    pushChatMessage({ sessionId: old, role: "assistant", content: "走吧" } as never);
    const groups = async () => (await cp.generateCheckPhoneChat(r.id)).payload!.groups;
    const all = await groups();
    assert.deepEqual(all.map(g => g.name).sort(), ["同學", "好友", "好友", "球隊"]);
    assert.deepEqual(all.find(g => g.name === "同學")!.messages.map(m => m.direction), ["incoming", "outgoing", "outgoing"]);
    for (const text of ["@明 明天來嗎", "收到\n[訊息2作者]明\n[訊息2正文]好"]) {
        r.box.reply = `#補充群聊1\n[名稱]球隊\n[訊息1作者]小安\n[訊息1正文]${text}`;
        assert.ok(!(await groups()).some(g => g.name === "球隊"), text);
    }
});

test("補充聊天沒有能用的內容：有舊的就留舊的，第一次先顯示真實資料", async () => {
    const r = setup();
    r.say("早安");
    const old = (await cp.generateCheckPhoneChat(r.id)).payload!;
    assert.equal(old.conversations.length, 2);
    for (const raw of ["#補充會話1\n[名稱]小安", "#補充會話1\n[標籤]朋友", CHAT.replace("小安", "小滿")]) {
        r.box.reply = raw;
        const again = await cp.generateCheckPhoneChat(r.id, old);
        assert.ok(!again.payload && /已保留上次內容/.test(again.error ?? ""), raw);
        const first = await cp.generateCheckPhoneChat(r.id);
        assert.ok(first.payload?.conversations.length === 1 && first.error, raw);
    }
    r.box.reply = "#補充聯絡人1\n[名稱]小安";
    assert.equal((await cp.generateCheckPhoneChat(r.id, old)).payload?.contacts.length, 1);
});

test("補充聊天的讀法：七個人都在、留最新十句、壞時間不蓋掉好的、有編號的對話體讀得到", async () => {
    const r = setup();
    const read = async (raw: string) => { r.box.reply = raw; return (await cp.generateCheckPhoneChat(r.id)).payload!; };
    assert.equal((await read(lines(7, n => CHAT.replace("會話1", `會話${n}`).replace("小安", `朋友${n}`)))).conversations.length, 7);
    for (const [kind, key] of [["會話", "conversations"], ["群聊", "groups"]] as const) {
        const thread = (await read(`#補充${kind}1\n[名稱]小安\n${lines(11, n => `[訊息${n}正文]第${n}句`)}`))[key][0];
        assert.deepEqual([thread.messages.length, thread.preview], [10, "第11句"]);
    }
    const timed = (await read(`#補充會話1\n[名稱]小安\n[訊息1時間]2026-01-02 12:34\n[訊息1正文](99:90)晚點說\n[訊息2時間]2026-01-02 12:35\n[訊息2正文](01:20) 睡了`)).conversations[0].messages;
    assert.deepEqual(timed.map(m => [m.timeLabel, m.text]), [["2026-01-02 12:34", "(99:90)晚點說"], ["01:20", "睡了"]]);
    for (const mark of ["", "1"]) assert.equal((await read(`#補充會話${mark}\n[私聊] 小安 小安：早安\n阿澈：吃了嗎`)).conversations[0]?.preview, "吃了嗎");
    const feed = (await read("#補充動態\n[朋友圈] 小安 今天08:30見\n[朋友圈] 小乙：下雨了")).momentsFeed;
    assert.deepEqual(feed.map(m => [m.authorLabel, m.body]), [["小安", "今天08:30見"], ["小乙", "下雨了"]]);
});

test("上次時間：別的時區寫他當地的時間，同一區照舊；批次照實際先後挑最晚的", async () => {
    assert.match(cp.buildCheckPhoneTimeAnchor("America/New_York", "2024-12-31T17:00:00Z"), /上次刷新這支手機：2024-12-31 12:00 America\/New_York。/);
    assert.match(cp.buildCheckPhoneTimeAnchor(null, "2024-12-31T17:00:00Z"), /上次刷新這支手機：2025-01-01 01:00。/);
    const r = setup();
    await r.keep("notes", { notes: [{ title: "a", body: "b" }] }, "2024-12-31T23:30:00-05:00");
    await r.keep("email", { emails: [] }, "2025-01-01T00:01:00+08:00");
    await cp.generateCheckPhoneAppBatch(r.id, ["notes", "email"]);
    assert.ok(r.sent[0].includes("上次刷新這支手機：2025-01-01 12:30"));
});

test("重整只回外殼：單查和批次都留著原本的；內容完整就換新", async () => {
    const profile = "[暱稱]月亮\n[使用者名稱]moon\n";
    const cases: Array<[CheckPhoneAppId, keyof typeof cp, string, string]> = [
        ["notes", "generateCheckPhoneNotes", NOTE, "#備忘錄1\n[標題]寫到一半"],
        ["email", "generateCheckPhoneEmail", "#郵件1\n[寄件人]客服\n[正文]已寄出", "#郵件1\n[寄件人]客服"],
        ["photos", "generateCheckPhonePhotos", "#相簿1\n[名稱]旅行\n##照片1\n[標題]海邊", "#相簿1"],
        ["instagram", "generateCheckPhoneInstagram", `${profile}#貼文\n##貼文1\n[正文]散步`, `${profile}#貼文`],
        ["douyin", "generateCheckPhoneDouyin", `${profile}#作品\n##貼文1\n[貼文標題]散步`, `${profile}#作品\n##貼文1`],
        ["telegram", "generateCheckPhoneTelegram", "#會話1\n[標題]朋友\n[訊息1正文]散步", "#會話1"],
    ];
    for (const [appId, name, full, shell] of cases) {
        const r = setup(full);
        const go = cp[name] as (id: string, old?: unknown) => Promise<{ payload: unknown; error?: string }>;
        const old = (await go(r.id)).payload;
        assert.ok(old, appId);
        assert.ok((await go(r.id, old)).payload, appId);
        await r.keep(appId, old);
        r.box.reply = shell;
        const again = await go(r.id, old);
        assert.deepEqual([again.payload, again.error], [null, cp.PHONE_KEPT_OLD], appId);
        assert.equal((await cp.generateCheckPhoneAppBatch(r.id, [appId])).items[0].payload, null, appId);
    }
    // 模型說寫完了、最後一段其實只剩標題
    const r = setup();
    await r.keep("notes", { notes: [{ title: "a", body: "b" }] });
    r.box.reply = `<<<APP:chat>>>\n${CHAT}\n<<<END_APP>>>\n<<<APP:notes>>>\n#備忘錄1\n[標題]送到一半`;
    const { items } = await cp.generateCheckPhoneAppBatch(r.id, ["chat", "notes"]);
    assert.deepEqual(items.map(item => !!item.payload), [true, false]);
});

test("備忘錄與信箱：摘要不切壞表情、最多置頂兩則、全形編號讀得到", async () => {
    const r = setup(`#備忘錄１\n[置頂]是\n[正文]${"想".repeat(47)}😀\n${lines(3, n => `#備忘錄${n + 1}\n[置頂]是\n[正文]事項${n}`)}`);
    const notes = (await cp.generateCheckPhoneNotes(r.id)).payload!.notes;
    assert.deepEqual(notes.map(note => note.pinned), [true, true, false, false]);
    assert.equal(notes[0].preview, "想".repeat(47));
    r.box.reply = `#郵件1\n[正文]${"花".repeat(116)}🌸好漂亮\n#郵件2\n[正文]短短一句`;
    const emails = (await cp.generateCheckPhoneEmail(r.id)).payload!.emails;
    assert.deepEqual(emails.map(mail => mail.preview), [`${"花".repeat(116)}...`, "短短一句"]);
    r.box.reply = `[暱稱]${"林".repeat(11)}𠮷\n#貼文\n##貼文1\n[正文]早安`;
    assert.equal((await cp.generateCheckPhoneX(r.id)).payload!.profile.handle, `@${"林".repeat(11)}𠮷`);
});

test("相簿：最多三十六張都留著，張數、封面、精選對得上；超過才截", async () => {
    const albums = (counts: number[]) => counts.map((count, i) => `#相簿${i + 1}\n[名稱]旅行${i}\n${lines(count, n => `##照片${n}\n[標題]晴天${i}之${n}\n[精選]${i === counts.length - 1 && n === count ? "是" : "否"}`)}`).join("\n");
    for (const [counts, want] of [[[10, 8, 6], [10, 8, 6]], [[14, 10, 12], [14, 10, 12]], [[20, 14, 6, 3], [20, 14, 2]]] as const) {
        const r = setup(albums([...counts]));
        const { photos, albums: list, featuredPhotoId } = (await cp.generateCheckPhonePhotos(r.id)).payload!;
        assert.deepEqual(list.map(album => album.count), want);
        for (const album of list) {
            assert.equal(photos.filter(photo => photo.albumId === album.id).length, album.count);
            assert.ok(photos.some(photo => photo.id === album.coverPhotoId));
        }
        assert.ok(photos.some(photo => photo.id === featuredPhotoId));
    }
});

test("沒有收回也沒有隱藏時，一次生成照舊：只送一次，真實與補充都在", async () => {
    const r = setup();
    r.say("早安");
    const { payload, error } = await cp.generateCheckPhoneChat(r.id);
    assert.equal(error, undefined);
    assert.equal(r.sent.length, 1);
    assert.deepEqual(payload!.conversations.map(c => [c.name, c.preview]), [["小滿", "早安"], ["小安", "明天見"]]);
    assert.equal(loadChatMessages(r.sid).length, 1);
});
