// 查手機的聊天、購物、簡訊、電話、郵件、備忘錄、外送：重開存著的內容、晚到的舊結果、時間、件數。整頁載進來按，不開瀏覽器。
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import * as moments from "../../lib/moments-storage";
import * as worlds from "../../lib/character-world-storage";
import * as engine from "../../lib/checkphone-engine";
import * as time from "../../lib/chat-time";
import * as money from "../../lib/checkphone-money";
import * as prices from "../../lib/shopping-price-display";
import * as bilingual from "../../lib/bilingual-text";
import * as clip from "../../lib/clip-text";
import * as compat from "../../lib/checkphone-text-compat";
import { parseActionTags } from "../../lib/action-parser";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import { tick } from "./helpers/mini-mount";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("聊天時間", "郵件、外送的時間");

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const file = (app: string) => `components/checkphone/checkphone-${app}-page.tsx`;
const at = (iso: string) => class extends Date {
    constructor(...args: Any[]) { super(...(args.length ? args : [Date.parse(iso)]) as [number]); }
    static now() { return Date.parse(iso); }
};
// 本來沒設 TZ 的電腦要還原成系統時區；寫回 undefined 會變成字面上的 "undefined"（當成 UTC）
const inZone = (zone: string, run: () => void) => { const home = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone; try { process.env.TZ = zone; run(); } finally { process.env.TZ = home; } };

/** 存著 stored、重新整理會得到 next 的一頁；slow 時進頁那次讀取等 release 才回 */
function page(app: string, stored: Any, next: Any = stored, { slow = false, modules = {} as Record<string, unknown> } = {}) {
    const name = app[0].toUpperCase() + app.slice(1);
    const wrap = (payload: Any) => payload && { id: `甲:${app}`, characterId: "甲", appId: app, generatedAt: "", updatedAt: "2025-01-01T00:00:00Z", summary: "", payload };
    let cache = wrap(stored), release!: () => void, sent: Any;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = cache;
    let reads = 0, busy = false;
    const ui = mountFile(file(app), `CheckPhone${name}Page`, {
        "@/lib/checkphone-storage": {
            loadPhoneSnapshot: async () => { if (reads++ === 0 && slow) { await gate; return first; } return cache; },
            savePhoneSnapshot: async (snapshot: Any) => { cache = snapshot; },
            clearPhoneSnapshot: async () => { cache = null; },
        },
        "@/lib/checkphone-engine": { ...engine, [`generateCheckPhone${name}`]: async (_id: string, old: Any) => { sent = old; return { payload: await next, summary: "" }; } },
        "@/lib/checkphone-refresh-tracker": { useCheckPhoneRefresh: () => [busy, (on: boolean) => { busy = on; }] },
        "./use-scroll-return": { useScrollReturn: () => null },
        "@/lib/chat-storage": chat, "@/lib/moments-storage": moments, "@/lib/character-world-storage": worlds,
        "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小滿" }) },
        "@/lib/chat-time": time, "@/lib/checkphone-money": money, "@/lib/shopping-price-display": prices, "@/lib/bilingual-text": bilingual,
        "@/lib/clip-text": clip, "@/lib/checkphone-text-compat": compat, "@/lib/action-parser": { parseActionTags },
        "@/lib/checkphone-config": { checkPhoneUiLabel: (text: string) => text },
        "@/lib/currency": { resolveCharacterCurrency: () => ({ symbol: "$" }) },
        "@/components/checkphone/checkphone-bilingual-text": { CheckPhoneBilingualText: "BT", normalizeCheckPhoneText: (text: string) => text },
        ...modules,
    });
    const view = () => ui.render({ character: { id: "甲", name: "🍍甲" }, onBack() {} });
    const text = () => { view(); return JSON.stringify(view().map(node => [node.props.children, node.props.text, node.props.item])); };
    const label = (word: RegExp) => view().find(node => word.test(node.props["aria-label"] ?? ""))!.props;
    return {
        view, text, label,
        open: async () => { view(); await tick(); view(); },
        release: async () => { release(); await tick(); await tick(); },
        refresh: () => label(/^重新整理$/).onClick(),
        clear: async () => { label(/^清除/).onClick(); await view().find(node => node.props.onConfirm)!.props.onConfirm(); },
        tab: (word: string) => view().find(node => node.type === "button" && JSON.stringify(node.props.children)?.includes(`"${word}"`) && !node.props["aria-label"])!.props.onClick(),
        saved: () => cache?.payload, sent: () => sent,
    };
}

const thread = (id: string, name: string, messages: Any[], more = {}) => ({ id, name, preview: messages.at(-1).text, timeLabel: "10:00", muted: false, tagLabel: "會話", memberCountLabel: "3", activityLabel: "10:00", messages, ...more });
const bubble = (id: string, text: string) => ({ id, text, timeLabel: "10:00", direction: "incoming" });
const chatPage = (part: Any) => ({ headerTitle: "", headerSubtitle: "", conversations: [], groups: [], momentsFeed: [], contacts: [], ...part });

beforeEach(() => {
    chat.saveChatSessions([]);
    moments.saveMomentPosts([]);
});

test("重開存著的聊天：收回的私聊、群聊只剩收回提示，刪掉的不見，存檔不動；沒收回的和角色自己補的照舊", async () => {
    const direct = chat.createOrGetSession("甲").id, group = chat.createGroupSession("一群", ["甲", "乙"]).id;
    const say = (sessionId: string, content: string) => chat.pushChatMessage({ sessionId, role: "user", content } as Any)!;
    const kept = say(direct, "晚點買花生"), taken = say(direct, "門牌是九月"), gone = { id: "刪掉的那則", content: "寫錯的一句" }, told = say(group, "群裡的門牌");
    const copy = (message: Any) => bubble(message.id, message.content);
    const stored = chatPage({
        conversations: [thread(`real_conv_${direct}`, "小滿", [kept, taken, gone].map(copy)), thread("supp_conv_1", "阿春", [bubble("s1", "門牌是八月")])],
        groups: [thread(`real_group_${group}`, "一群", [copy(told)]), thread("supp_group_1", "二群", [bubble("s2", "補的群聊")])],
    });
    const before = JSON.stringify(stored);
    const usual = page("chat", stored); await usual.open();
    assert.match(usual.text(), /門牌是九月|寫錯的一句/); usual.tab("群組"); assert.match(usual.text(), /群裡的門牌/);

    chat.retractChatMessage(taken.id); chat.retractChatMessage(told.id);
    const ui = page("chat", stored); await ui.open();
    assert.doesNotMatch(ui.text(), /九月|寫錯/); assert.match(ui.text(), /撤回了一條訊息/); assert.match(ui.text(), /門牌是八月/);
    ui.tab("小滿"); assert.match(ui.text(), /晚點買花生/); assert.doesNotMatch(ui.text(), /九月|寫錯/);
    const groups = page("chat", stored); await groups.open(); groups.tab("群組");
    assert.doesNotMatch(groups.text(), /群裡的門牌/); assert.match(groups.text(), /補的群聊/);
    assert.equal(JSON.stringify(ui.saved()), before);
    await groups.refresh(); assert.doesNotMatch(JSON.stringify(groups.sent()), /九月|寫錯|群裡的門牌/);

    chat.saveChatSessions(chat.loadChatSessions().filter(session => session.id !== direct));
    const empty = page("chat", stored); await empty.open(); assert.doesNotMatch(empty.text(), /晚點買花生/); assert.match(empty.text(), /阿春/);
});

test("重開存著的朋友圈：不再給他看、刪掉的貼文和留言不露出來；看得到的和角色補的照舊", async () => {
    const add = (content: string) => moments.addMomentPost({ authorType: "user", authorId: "user", visibility: ["甲"], content } as Any)!;
    const open = add("給他看的花"), hidden = add("不給他看的樹"), erased = add("刪掉的草");
    const note = moments.addMomentComment({ postId: open.id, authorType: "user", authorId: "user", content: "留言一" } as Any);
    const off = { id: "刪掉的留言", content: "留言二" };
    const copy = (post: Any, comments: Any[] = []) => ({ id: `real_moment_${post.id}`, authorLabel: "小滿", authorAccent: "", timeLabel: "10:00", body: post.content, mediaLabel: "文字", likeCountLabel: "0 贊", commentCountLabel: `${comments.length} 評論`, comments: comments.map(comment => ({ id: comment.id, authorLabel: "小滿", timeLabel: "", text: comment.content })) });
    const stored = chatPage({ momentsFeed: [copy(open, [note, off]), copy(hidden), copy(erased), { ...copy({ id: "x", content: "補的動態" }), id: "supp_moment_1" }] });
    const usual = page("chat", stored); await usual.open(); usual.tab("動態");
    for (const word of ["給他看的花", "不給他看的樹", "刪掉的草", "補的動態"]) assert.ok(usual.text().includes(word), word);

    moments.updateMomentPost(hidden.id, { visibility: [] }); moments.saveMomentPosts(moments.getAllPosts().filter(post => post.id !== erased.id));
    const ui = page("chat", stored, null); await ui.open(); ui.tab("動態");
    assert.doesNotMatch(ui.text(), /不給他看的樹|刪掉的草|留言二/);
    for (const word of ["給他看的花", "留言一", "補的動態"]) assert.ok(ui.text().includes(word), word);
});

test("重開存著的朋友圈：圖說拿掉、留言改過，畫面跟著現在的樣子，存檔不動", async () => {
    const post = moments.addMomentPost({ authorType: "user", authorId: "user", visibility: ["甲"], content: "陽台", photoDescription: "舊的圖說" } as Any)!;
    const note = moments.addMomentComment({ postId: post.id, authorType: "user", authorId: "user", content: "舊的留言" } as Any);
    const stored = chatPage({ momentsFeed: [{ id: `real_moment_${post.id}`, authorLabel: "小滿", authorAccent: "", timeLabel: "10:00", body: "陽台", mediaLabel: "有圖", photoDescription: "舊的圖說", likeCountLabel: "0 贊", commentCountLabel: "1 評論", comments: [{ id: note.id, authorLabel: "小滿", timeLabel: "", text: "舊的留言" }] }] });
    const before = JSON.stringify(stored);
    const usual = page("chat", stored); await usual.open(); usual.tab("動態");
    assert.match(usual.text(), /舊的圖說/); assert.match(usual.text(), /舊的留言/);

    moments.updateMomentPost(post.id, { photoDescription: undefined }); moments.updateMomentComment(note.id, { content: "新的留言" });
    const ui = page("chat", stored); await ui.open(); ui.tab("動態");
    assert.doesNotMatch(ui.text(), /舊的|有圖/); assert.match(ui.text(), /新的留言/);
    assert.equal(JSON.stringify(ui.saved()), before);
});

test("核對只在讀進來時做一次，重畫、換分頁不再翻聊天紀錄", async () => {
    const sid = chat.createOrGetSession("甲").id;
    const message = chat.pushChatMessage({ sessionId: sid, role: "user", content: "早安" } as Any)!;
    let reads = 0;
    const ui = page("chat", chatPage({ conversations: [thread(`real_conv_${sid}`, "小滿", [bubble(message.id, "早安")])] }), null, { modules: { "@/lib/checkphone-engine": { ...engine, recheckCheckPhoneChatPayload: (id: string, payload: Any) => { reads += 1; return engine.recheckCheckPhoneChatPayload(id, payload); } } } });
    await ui.open(); ui.tab("群組"); ui.view(); ui.tab("聊天"); ui.view();
    assert.equal(reads, 1);
});

test("模型自己寫的「真實會話」標籤不會把配角變成使用者；真的私聊照舊顯示使用者的名字", async () => {
    const sid = chat.createOrGetSession("甲").id;
    const message = chat.pushChatMessage({ sessionId: sid, role: "user", content: "早安" } as Any)!;
    const fake = page("chat", chatPage({ conversations: [thread("supp_conv_1", "阿春", [bubble("s", "嗨")], { tagLabel: "真實會話" })] })); await fake.open();
    assert.match(fake.text(), /阿春/); assert.doesNotMatch(fake.text(), /小滿/);
    const real = page("chat", chatPage({ conversations: [thread(`real_conv_${sid}`, "舊名", [bubble(message.id, "早安")])] })); await real.open();
    assert.match(real.text(), /小滿/);
});

const item = { id: "i", title: "雨傘", merchantLabel: "店", priceLabel: "NT$10", quantityLabel: "x3", subtitle: "", detail: "" };
const shop = (cartItems: Any[] = [item]) => ({ recommendations: [], savedItems: [], cartItems, orders: [{ id: "o", merchantLabel: "店", summary: "雨傘", statusLabel: "已收貨", totalLabel: "$30", timeLabel: "昨天", items: [item, { ...item, id: "j", quantityLabel: undefined }] }] });
const samples: Record<string, [Any, string]> = {
    chat: [chatPage({ conversations: [thread("supp_conv_1", "阿春", [bubble("s", "新的一句")])] }), "新的一句"],
    shopping: [{ ...shop(), recommendations: [{ ...item, title: "新的傘" }] }, "新的傘"],
    messages: [{ threads: [{ id: "t", kind: "personal", sender: "新的人", preview: "", timeLabel: "", messages: [] }] }, "新的人"],
    phone: [{ recents: [{ id: "r", direction: "incoming", name: "新的人", summary: "", innerThought: "", createdAt: "昨天" }], contacts: [], voicemails: [] }, "新的人"],
    email: [{ emails: [{ id: "m", subject: "新的信", senderName: "乙", senderAddress: "", preview: "", body: "", timeLabel: "1月2日 12:00" }] }, "新的信"],
    notes: [{ notes: [{ id: "n", title: "新的筆記", body: "", tagLabel: "", updatedLabel: "" }] }, "新的筆記"],
    takeout: [{ orders: [{ id: "k", shopName: "新的店", category: "美食", status: "已送達", items: ["蛋"], amount: 10, createdAt: "昨天" }] }, "新的店"],
};
test("進頁讀到的舊結果晚到：不蓋掉剛重新整理的，也不讓清空的又跑回來；沒重新整理時照舊顯示", async () => {
    for (const [app, [payload, word]] of Object.entries(samples)) {
        const usual = page(app, payload, null, { slow: true }); usual.view(); await usual.release();
        assert.ok(usual.text().includes(word), `${app} 照舊顯示`);
        const late = page(app, null, payload, { slow: true }); late.view(); await late.refresh(); await late.release();
        assert.ok(late.text().includes(word), `${app} 保留新的`);
    }
    for (const app of ["chat", "shopping", "email"]) {
        const [payload, word] = samples[app];
        const ui = page(app, payload, null, { slow: true }); ui.view(); await ui.clear(); await ui.release();
        assert.ok(!ui.text().includes(word), `${app} 清空後不回來`);
    }
});

test("重新整理到一半不能按清除，平常可以", async () => {
    for (const app of ["chat", "shopping", "email"]) {
        const ui = page(app, samples[app][0], new Promise(() => {})); await ui.open();
        assert.ok(!ui.label(/^清除/).disabled); void ui.refresh();
        assert.equal(ui.label(/^清除/).disabled, true, app);
    }
});

test("聊天時間：換夏令時間那天、閏日、寫錯的時間、還沒到的時間都不會算成別天", () => {
    const fns = (iso: string) => {
        const Date = at(iso), parseCheckPhoneTimeRank = localFn(file("chat"), "parseCheckPhoneTimeRank", { Date });
        const get = (name: string) => localFn(file("chat"), name, { Date, parseCheckPhoneTimeRank });
        return { rank: parseCheckPhoneTimeRank, show: get("formatCheckPhoneDisplayTime"), day: get("formatCheckPhoneDisplayDate"), ago: get("formatCheckPhoneRelativeTime") };
    };
    inZone("America/New_York", () => {
        const spring = fns("2024-03-11T09:30:00-04:00");
        assert.equal(spring.rank("昨天 09:00"), new Date(2024, 2, 10, 9).getTime());
        assert.equal(spring.rank("週日 09:00"), new Date(2024, 2, 10, 9).getTime());
        assert.equal(spring.rank("前天 09:00"), new Date(2024, 2, 9, 9).getTime());
        const autumn = fns("2024-11-04T09:30:00-05:00");
        assert.equal(autumn.show("2024-11-03 00:35"), "昨天 00:35");
        assert.equal(autumn.day("2024-11-03"), "昨天");
    });
    const now = fns("2025-03-02T01:00:00+08:00");
    for (const label of ["2月29日 10:00", "2-29 10:00"]) assert.equal(now.rank(label), new Date(2024, 1, 29, 10).getTime());
    assert.equal(now.rank("2月30日 10:00"), 0);
    assert.equal(now.rank("25:70"), 0);
    assert.equal(now.rank("1月2日 10:00"), new Date(2025, 0, 2, 10).getTime());
    assert.equal(now.rank("12月31日 10:00"), new Date(2024, 11, 31, 10).getTime());
    assert.equal(now.rank("2023年12月31日 10:00"), new Date(2023, 11, 31, 10).getTime());
    assert.equal(now.ago("2025-03-03 00:00"), "2025-03-03 00:00");
    assert.equal(now.ago("2025-03-02 00:30"), "30分鐘前");
});

test("郵件、外送的時間：閏日不變成三月一日，明天的不寫今天；今天、昨天照舊", () => {
    const email = (iso: string, label: string) => {
        const Date = at(iso), parseEmailTimeLabel = localFn(file("email"), "parseEmailTimeLabel", { Date });
        return [parseEmailTimeLabel(label), localFn(file("email"), "formatEmailTimeLabel", { Date, parseEmailTimeLabel })(label)];
    };
    assert.equal(email("2025-03-01T18:00:00+08:00", "2月29日 08:00")[0].getFullYear(), 2024);
    assert.equal(email("2025-02-28T23:30:00+08:00", "3月1日 08:00")[1], "3月1日 08:00");
    assert.equal(email("2025-02-28T23:30:00+08:00", "2月28日 08:00")[1], "今天 08:00");
    assert.equal(email("2025-03-01T23:30:00+08:00", "2月28日 08:00")[1], "昨天 08:00");
    const takeout = localFn(file("takeout"), "formatTakeoutTime", { ...time, Date: at("2024-12-31T23:30:00+08:00") });
    assert.doesNotMatch(takeout("2025-01-01T01:00:00+08:00"), /今天/);
    assert.match(takeout("2024-12-31T01:00:00+08:00"), /今天/); assert.match(takeout("2024-12-30T01:00:00+08:00"), /昨天/);
});

test("購物車負的單價當折抵：訂單金額只算正的，付款總額不低於 0；沒有折抵的照舊", async () => {
    const sums = async (items: Any[]) => {
        const ui = page("shopping", shop(items)); await ui.open(); ui.tab("購物車");
        const row = (label: string) => ui.view().find(node => Array.isArray(node.props.children) && node.props.children[0]?.props?.children === label)!.props.children[1].props.children as string;
        return ["訂單金額", "折扣", "付款總額"].map(label => Number(row(label).replace(/[$,]/g, "")));
    };
    const off = { ...item, id: "off", priceLabel: "-NT$2", quantityLabel: "x1" };
    const plain = await sums([item]);
    assert.equal(plain[0], 30); assert.ok(plain[1] < 0); assert.equal(plain[2], 30 + plain[1]);
    const cut = await sums([item, off]);
    assert.equal(cut[0], 30); assert.ok(cut[1] <= -2); assert.ok(Math.abs(cut[2] - (30 + cut[1])) < 0.001);
    assert.equal((await sums([item, { ...off, priceLabel: "-NT$500" }]))[2], 0);
    assert.deepEqual(await sums([off]), [0, -2, 0]);
});

test("購物：件數和金額對得上，不同幣別不加在一起，訂單寫幾件就是幾件", async () => {
    const cart = async (items: Any[]) => {
        const ui = page("shopping", shop(items)); await ui.open(); ui.tab("購物車");
        const kids = (test: (children: Any[]) => boolean) => ui.view().find(node => Array.isArray(node.props.children) && test(node.props.children))!.props.children;
        return [Number(kids(c => c[0]?.props?.children === "-" && c[2]?.props?.children === "+")[1].props.children), kids(c => c[0]?.props?.children === "訂單金額")[1].props.children];
    };
    for (const [quantityLabel, count, total] of [["x3", 3, "$30"], ["×３", 3, "$30"], ["x0", 0, "$0"], ["1,200", 1200, "$12,000"], ["-2", 1, "$10"], [undefined, 1, "$10"]] as const)
        assert.deepEqual(await cart([{ ...item, quantityLabel }]), [count, total], String(quantityLabel));
    assert.equal((await cart([item, { ...item, id: "j", priceLabel: "US$10" }]))[1], "$30");
    const ui = page("shopping", shop()); await ui.open(); ui.tab("訂單");
    assert.ok(ui.view().some(node => node.props.children?.[0] === 4 && node.props.children[1] === " 件"));
});

test("名字開頭是表情不切壞；語音預覽也是；普通名字照舊", () => {
    for (const [app, name] of [["chat", "getInitial"], ["phone", "getContactInitial"]]) {
        const initial = localFn(file(app), name);
        assert.equal(initial(" 🍍阿春"), "🍍"); assert.equal(initial("amy"), "A"); assert.equal(initial("小白"), "小");
    }
    const preview = localFn(file("phone"), "buildVoicemailPreview", { ...clip, getPhoneListPlainText: (text: string) => text });
    assert.ok(preview("甲".repeat(56) + "🍍今天天氣").isWellFormed()); assert.equal(preview("短短一句"), "短短一句");
});

test("電話：兩個同名的聯絡人不都標成剛通過話；看得到的號碼搜得到；清空也清掉搜尋", async () => {
    const contact = (id: string, name: string, accentLabel: string) => ({ id, name, tagLabel: "朋友", note: "", accentLabel });
    const call = (name: string) => ({ id: name, direction: "incoming", name, summary: "", innerThought: "", createdAt: "2024-03-01T00:30:00+08:00" });
    const ui = page("phone", { recents: [call("小白"), call("乙")], voicemails: [], contacts: [contact("1", "小白", "091231"), contact("2", "小白", "091232"), contact("3", "乙", "091233")] });
    await ui.open(); ui.tab("聯絡人");
    assert.equal(ui.view().filter(node => node.type === "time" && node.props.children).length, 1);
    const search = () => ui.view().find(node => node.type === "input")!.props;
    search().onChange({ target: { value: "091232" } });
    assert.equal(ui.view().filter(node => node.type === "strong").length, 1);
    await ui.clear(); await ui.refresh(); assert.equal(search().value, "");
});

test("簡訊類型照範例的中文寫法顯示；清空後重新整理不會被舊搜尋擋住", async () => {
    const kind = localFn(file("messages"), "getThreadKindLabel");
    assert.deepEqual(["私人事務", "驗證碼", "personal", "logistics", "service"].map(kind), ["聯絡人", "驗證碼", "聯絡人", "物流通知", "服務訊息"]);
    const ui = page("messages", samples.messages[0]); await ui.open();
    ui.view().find(node => node.type === "input")!.props.onChange({ target: { value: "阿冬" } }); assert.ok(!ui.text().includes("新的人"));
    await ui.clear(); await ui.refresh(); assert.ok(ui.text().includes("新的人"));
});

test("備忘錄置頂的排最前面，標籤還在；郵件星號點開也一樣，勾號看信箱不看名字；取消的外送不寫實付", async () => {
    const notes = page("notes", { notes: [1, 2, 3].map(n => ({ id: `n${n}`, title: `第${n}則`, body: "", updatedLabel: "", pinned: n === 3, tagLabel: "心情" })) }); await notes.open();
    assert.deepEqual(notes.view().filter(node => /^第/.test(node.props.text ?? "")).map(node => node.props.text), ["第3則", "第1則", "第2則"]);
    assert.ok(notes.view().some(node => node.props.children?.[0] === "✓ 置頂" && node.props.children.includes("心情")));

    const mail = (more: Any) => ({ ...samples.email[0].emails[0], unread: true, ...more });
    for (const [starred, address, name] of [[true, "a@example.invalid", "Google 假帳號"], [false, "no-reply@accounts.google.com", "Google"]] as const) {
        const ui = page("email", { emails: [mail({ starred, senderAddress: address, senderName: name })] }); await ui.open();
        const has = (cls: string) => ui.view().some(node => node.props.className === cls);
        assert.equal(has("cp-email-check-icon"), !starred);
        ui.view().find(node => /cp-email-item /.test(node.props.className ?? ""))!.props.onClick();
        assert.equal(has("cp-email-star-active"), starred);
    }
    for (const status of ["已取消", "已送達"]) {
        const ui = page("takeout", { orders: [{ ...samples.takeout[0].orders[0], status }] }); await ui.open();
        ui.view().find(node => node.props.className === "cp-takeout-order-card")!.props.onClick();
        assert.equal(ui.view().find(node => node.props.className === "cp-takeout-detail-total")!.props.children[0], status === "已取消" ? "訂單金額" : "實付款");
    }
});

test("同一格換了貼圖就換圖，沒換的照舊", () => {
    const ui = mountFile(file("chat"), "CheckPhoneSticker", { "@/lib/custom-sticker-storage": { findCustomStickerByName: (_: string, name: string) => ({ externalUrl: `mock:${name}` }) } });
    const src = (label: string) => { const show = () => ui.render({ label, characterId: "甲" }).find(node => node.type === "img")?.props.src; show(); return show(); };
    assert.equal(src("一"), "mock:一"); assert.equal(src("二"), "mock:二"); assert.equal(src("二"), "mock:二");
});

test("CZ14～17 沒有的日子和時刻不往後挪：13 月、平年 2/29、24:59、28:60 都當讀不出來；真的有的照排", () => {
    const rank = localFn(file("chat"), "parseCheckPhoneTimeRank", { Date: at("2026-03-01T12:00:00") });
    for (const label of ["2023-02-29 12:00", "2023年2月29日 12:00", "13月1日 12:00", "13/1 12:00", "24:59", "昨天 24:30", "2024年2月29日 28:60"]) assert.equal(rank(label), 0, label);
    assert.equal(rank("2024年2月29日 23:30"), new Date(2024, 1, 29, 23, 30).getTime()); assert.equal(rank("2024-02-29 08:05"), new Date(2024, 1, 29, 8, 5).getTime());
    assert.equal(rank("昨天 24:00"), new Date(2026, 2, 1).getTime()); assert.ok(rank("2月29日 12:00") === new Date(2024, 1, 29, 12).getTime());
});
