// 等的時候情況變了：換圖、刪圖集、停用外掛、刪定時、關錢包、收回訊息…晚到的結果不能蓋過後來做的事
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as storage from "../../lib/chat-storage";
import * as wallet from "../../lib/wallet-storage";
import * as digits from "../../lib/number-draft";
import * as timed from "../../lib/timed-wake-storage";
import * as idle from "../../lib/idle-reconnect-storage";
import * as plugins from "../../lib/chat-plugin-storage";
import { getChatPluginHookBus } from "../../lib/chat-plugin-hooks";
import { clipText } from "../../lib/clip-text";
import { loadCharWallet, recordCharMoneyAction, setCharWalletBalance, setCharWalletEnabled } from "../../lib/char-wallet";
import { acceptFloatInvite, FLOAT_INVITES_KEY, getFloatInvite } from "../../lib/float-invites";
import { loadOwnerCalendarPlans } from "../../lib/calendar-storage";
import * as calendarUtils from "../../lib/calendar-utils";
import { findUserAvatarChangeIntent } from "../../lib/chat-avatar-intent";
import { buildChatContextExcerpt } from "../../lib/contact-card";
import { readCustomAppChatHistory } from "../../lib/custom-app-host-api";
import { recoverInterruptedGenerations } from "../../lib/generation-recovery";
import { giveBackInput, peekRecoveredInput, takeRecoveredInput } from "../../lib/generation-journal";
import * as kv from "../../lib/kv-db";
import { deleteMascotMessageWithLinkedTools } from "../../lib/mascot-chat-store";
import { parseActionTags, dispatchActions } from "../../lib/action-parser";
import { loadCharacters, saveCharacters, createCharacter } from "../../lib/character-storage";
import { isToolFlowMessage } from "../../lib/tool-flow-message";
import { retractMessage } from "../../lib/chat-money";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";

type MascotMsg = Parameters<typeof deleteMascotMessageWithLinkedTools>[0][number];
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const say = (sessionId: string, content: string, over: Partial<storage.ChatMessage> = {}) => storage.pushChatMessage({ sessionId, role: "user", content, ...over });

const photoModal = (globals: Record<string, unknown> = {}) => {
    const readers: { onload: () => void; onerror: () => void; result: string }[] = [];
    class FileReader { result = ""; error = new Error("壞"); onload!: () => void; onerror!: () => void; constructor() { readers.push(this); } readAsDataURL(file: { name: string }) { this.result = file.name; } }
    return { readers, ui: mountFile("components/chat/photo-pick-modal.tsx", "PhotoPickModal", { "@/lib/vision-size": { MAX_PHOTOS_PER_SEND: 9 }, "@/lib/download-utils": { isIOSBrowser: () => false } }, { FileReader, URL: { createObjectURL: (f: { name: string }) => `blob:${f.name}`, revokeObjectURL() {} }, ...globals }) };
};
const pics = (n: number) => Array.from({ length: n }, (_, i) => ({ name: String(i + 1) }));

test("傳照片：先選的那張讀得慢，還是照選的順序一次送出", async () => {
    const { readers, ui } = photoModal(), sent: string[][] = [];
    ui.render({ files: pics(3), videosAfter: 0, onSend: (urls: string[]) => sent.push(urls) }).find(n => n.props.children === "傳送")!.props.onClick();
    readers[2].onload(); readers[1].onload(); await tick(); assert.equal(sent.length, 0);
    readers[0].onload(); await tick();
    assert.deepEqual(sent, [["1", "2", "3"]]);
});

test("傳照片：最多 9 張、API 收得少就照它的；超過的不送也說清楚；讀不出來不送一半", async () => {
    const { readers, ui } = photoModal(), sent: string[][] = [], files = pics(11);
    const draw = (over = {}) => ui.render({ files, videosAfter: 0, onSend: (urls: string[]) => sent.push(urls), ...over });
    const words = (els: ReturnType<typeof draw>) => els.map(n => n.props.children).filter(c => typeof c === "string").join("|");
    assert.match(words(draw()), /一次最多 9 張，後面 2 張沒放進來/);
    assert.match(words(draw({ limit: 3 })), /一次最多 3 張，後面 8 張沒放進來/);
    draw().find(n => n.props.children === "傳送")!.props.onClick();
    assert.equal(readers.length, 9);
    readers[0].onerror(); await tick();
    assert.equal(sent.length, 0); assert.match(words(draw()), /有照片讀不出來/);
});

test("發朋友圈的圖：移除了就不附；換了一張，舊的晚存好不算；還在讀的時候不能發", async () => {
    const images: { onload: () => void }[] = [], saves: ((id: string) => void)[] = [], posts: { photoUrl?: string }[] = [];
    const ui = mountFile("components/chat/moments-compose.tsx", "MomentsCompose", {
        "@/lib/chat-storage": { loadChatContacts: () => [] }, "@/lib/character-storage": { loadCharacters: () => [] }, "@/lib/character-view": { orderCharacters: (x: unknown) => x, orderByCharacter: (x: unknown) => x },
        "@/lib/chat-asset-storage": { saveChatImageToIndexedDB: () => new Promise(resolve => saves.push(resolve)) }, "@/lib/moments-storage": { addMomentPost: (p: { photoUrl?: string }) => { posts.push(p); return p; } },
    }, { Image: class { onload!: () => void; constructor() { images.push(this); } }, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: (fn: (b: object) => void) => fn({}) }) }, window: { requestAnimationFrame() {}, cancelAnimationFrame() {} } });
    const draw = () => ui.render({ onPublished() {}, onUserPost() {} }), go = () => draw().find(n => n.props["aria-label"] === "發表")!.props;
    const pick = () => draw().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{}] } });
    draw().find(n => n.type === "textarea")!.props.onChange({ target: { value: "今天" } });
    pick(); assert.equal(go().disabled, true);
    images[0].onload(); draw().find(n => n.props.children === "×")!.props.onClick();
    saves[0]("舊"); await tick(); go().onClick();
    assert.equal(posts[0].photoUrl, undefined);
    pick(); images[1].onload(); pick(); images[2].onload();
    saves[1]("舊"); await tick(); assert.equal(go().disabled, true);
    saves[2]("新"); await tick(); go().onClick();
    assert.equal(posts[1].photoUrl, "asset://新");
});

test("支付碼：換了對象就不顯示上一張，也不說已複製；還在產生時不說失敗", async () => {
    const made: ((x: string) => void)[] = [];
    const ui = mountFile("components/chat/scan-pay-card.tsx", "ScanPayCard", { qrcode: { default: { toDataURL: () => new Promise(resolve => made.push(resolve)) } } }, { navigator: { clipboard: { writeText: async () => {} } }, setTimeout() {} });
    assert.ok(!ui.render({ url: "weixin://a" }).some(n => n.props.children === "二維碼生成失敗"));
    made[0]("甲"); await tick();
    assert.equal(ui.render({ url: "weixin://a" }).find(n => n.type === "img")?.props.src, "甲");
    await ui.render({ url: "weixin://a" }).find(n => n.type === "button")!.props.onClick();
    const next = ui.render({ url: "weixin://b" });
    assert.ok(!next.some(n => n.type === "img") && !next.some(n => n.props.children === "已複製"));
});

test("他的電腦：先點開檔案又換資料夾，儲存的還是原本那個檔案", async () => {
    const waiting = new Map<string, (x: unknown) => void>();
    const ui = mountFile("components/chat/character-computer-page.tsx", "CharacterComputerPage", { "@/lib/agent-computer": { characterWorkspace: (id: string) => id, agentComputerRequest: (op: string, _: string, { path }: { path: string }) => new Promise(resolve => waiting.set(op + path, resolve)) } });
    const draw = () => ui.render({ characterId: "a", characterName: "阿澈" }), done = async (key: string, data: unknown) => { waiting.get(key)!(data); await tick(); };
    draw(); await done("list/", { entries: [{ name: "B", dir: true }, { name: "n.txt", dir: false }] });
    const rows = draw().filter(n => n.type === "button"); rows[1].props.onClick(); rows[0].props.onClick();
    await done("list/B", { entries: [] }); await done("read/n.txt", { content: "字" });
    draw().find(n => n.props.children === "儲存")!.props.onClick();
    assert.ok(waiting.has("read_base64/n.txt") && !waiting.has("read_base64/B/n.txt"));
});

test("線下：只收到開頭標籤就關掉，重開把她寫的還回來；輸入框已經有新稿就先留著舊的", async () => {
    const { sid } = newChar();
    localStorage.setItem(`float_generation_journal_v1:offline:${sid}`, JSON.stringify({ key: `offline:${sid}`, kind: "offline", ownerId: sid, text: "<content>", input: "我還沒講完", startedAt: Date.now() - 9000 }));
    await recoverInterruptedGenerations();
    assert.equal(takeRecoveredInput(`offline:${sid}`), "我還沒講完");
    const key = `offline:${sid}`, box = { text: "新寫的" };
    const restore = localFn("components/chat/chat-room.tsx", "restoreInput", {
        offlineMode: true, session: { id: sid }, showChatToast() {}, peekRecoveredInput, takeRecoveredInput,
        offlineTextInputRef: { current: { restoreIfEmpty: (text: string) => { if (box.text) return false; box.text = text; return true; } } },
    });
    giveBackInput(key, "舊的"); restore();
    assert.deepEqual([box.text, peekRecoveredInput(key)], ["新寫的", "舊的"]);
    box.text = ""; restore();
    assert.deepEqual([box.text, peekRecoveredInput(key)], ["舊的", ""]);
});

test("貼圖：圖還在存的時候刪圖集、另建一包、同時加兩張，都不會弄丟或又跑回來", async t => {
    const image = new Blob(["gif"], { type: "image/gif" });
    let fail = false;
    const stickers = mountFile("lib/custom-sticker-storage.ts", "", { "./kv-db": kv, "./clip-text": { clipText }, "./theme-storage": { isAnimatedImageBlob: () => true, saveThemeAssetFromBlob: async () => "x", deleteThemeAsset: async () => { if (fail) throw new Error("刪不掉"); } } }).out as typeof import("../../lib/custom-sticker-storage");
    const gone = stickers.createStickerPack("甲"), adding = stickers.addStickerToPack(gone.id, "喵", image);
    await stickers.deleteStickerPack(gone.id);
    assert.equal(await adding, null);
    const a = stickers.createStickerPack("乙"), batch = stickers.addStickersToPack(a.id, [{ name: "一", blob: image }]);
    stickers.createStickerPack("丙");
    assert.deepEqual(await batch, { added: 1, failed: 0, failedAt: [] });
    await Promise.all(["二", "三"].map(name => stickers.addStickerToPack(a.id, name, image)));
    assert.deepEqual(stickers.loadStickerPacks().map(p => [p.name, p.stickers.length]), [["乙", 3], ["丙", 0]]);
    stickers.togglePackAssignment(a.id, "c"); fail = true; t.mock.method(console, "warn", () => {});
    await stickers.deleteStickerPack(a.id);
    assert.deepEqual(stickers.getCharacterPackIds("c"), []);
});

test("外掛：啟動到一半停用就真的停；全部清空後重裝，不會帶回舊資料和舊提示詞", async () => {
    const code = "x", manifest = { id: "abc", name: "x", apiVersion: 1 };
    plugins.persistChatPlugin(manifest as never, code);
    let begun!: () => void, finish!: () => void;
    const started = new Promise<void>(resolve => { begun = resolve; }), gate = new Promise<void>(resolve => { finish = resolve; });
    const runtime = mountFile("lib/chat-plugin-runtime.ts", "", {
        "./kv-db": kv, "./chat-storage": { hydrateChatStorage: async () => {} }, "./chat-plugin-storage": plugins, "./chat-plugin-types": { CHAT_PLUGIN_API_VERSION: 1 }, "./chat-plugin-hooks": { getChatPluginHookBus },
        "./chat-plugin-loader": { loadChatPluginModule: async () => ({ module: { manifest, setup: () => { begun(); return gate; } } }) },
    }).out.getChatPluginRuntime();
    const starting = runtime.ensureStarted(); await started;
    plugins.setChatPluginEnabled("abc", false);
    finish(); await starting; await runtime.reloading;
    assert.deepEqual(runtime.activePluginIds(), []);
    plugins.writeChatPluginData("abc", { memo: "舊" }); plugins.setChatPluginPromptFragment("abc", "舊提示");
    plugins.uninstallAllChatPlugins();
    plugins.persistChatPlugin(manifest as never, code);
    assert.deepEqual([plugins.readChatPluginData("abc"), plugins.buildChatPluginPromptFragments("s")], [{}, ""]);
});

const mem = () => { const box = new Map<string, string>(); return { kvGet: (key: string) => box.get(key) ?? null, kvSet: (key: string, value: string) => void box.set(key, value), registerKvMigration() {} }; };
test("定時和冷場：換新的、改安靜時段、組到一半刪掉，雲端都不會留下舊的預約", async () => {
    const jobs = new Set<string>(), now = Date.now();
    let gate = Promise.resolve(), quiet = false;
    const session = { id: "s", contactId: "c" };
    const mods: Record<string, unknown> = {
        "./push-client": { hasAccountPushSubscription: async () => true, peekAccountPushSubscribed: () => true, loadPushQuietHours: () => "", isWithinPushQuietHours: () => quiet }, "./timed-wake-storage": timed, "./idle-reconnect-storage": idle,
        "./auto-api-pause": { isAutoApiPaused: () => false }, "./push-cloud-cap": { cloudGenerationLimits: () => ({}) }, "./plan-wakes": { wakeIntentText: () => "" }, "./proactive-timing": { nextAwakeAt: (_: string, at: number) => at },
        "./personal-push-cloud": { isPersonalPushCloudActive: () => true, pushJobsFetch: async (o: { method: string; body: string }) => {
            const b = JSON.parse(o.body);
            if (o.method === "POST") jobs.add(b.triggerKey); else for (const key of [...jobs]) if (b.triggerKey ? key === b.triggerKey : key.startsWith(b.triggerPrefix) && key !== b.excludeKey) jobs.delete(key);
            return { ok: true };
        } },
        "./chat-storage": { loadChatSessions: () => [session], loadChatMessages: () => [{ role: "user", createdAt: new Date(now).toISOString() }], addChatContact() {}, createOrGetSession: () => session },
        "./chat-engine": { buildChatPromptMessages: async () => { await gate; return { llmMessages: [], character: { name: "阿澈" }, config: {}, regexes: [] }; } },
        "./llm-provider-adapter": { toLlmRequestMessages: (m: unknown) => m, stripPromptCacheControl: (m: unknown) => m, buildProviderRequest: () => ({ body: {} }) }, "./kv-db": mem(),
    }, page = { window: { setTimeout() {}, addEventListener() {} } };
    mods["./cloud-jobs"] = mountFile("lib/cloud-jobs.ts", "", mods, page).out;
    const push = mountFile("lib/push-bailout-client.ts", "", mods, page).out;
    const wake = (id: string) => ({ id, sessionId: "s", characterId: "c", fireAt: now + 600_000, createdAt: now, delayMinutes: 10, intent: "" });
    const create = (name: string, extra: Record<string, unknown>) => localFn("components/chat/user-profile-panel.tsx", name, {
        ...storage, ...timed, ...idle, createOrGetSession: () => session, addChatContact() {}, tmBusy: false, tmCharId: "c", setTmHint() {}, setTmBusy() {}, refreshTimedSchedules() {}, UNIT_MS: { minute: 60_000 }, UNIT_LABEL: { minute: "分鐘" },
        armTimedWakeBailout: push.armTimedWakeBailout, armIdleReconnectBailout: push.armIdleReconnectBailout, cancelBailoutKey: push.cancelBailoutKey, cancelBailoutPrefix: push.cancelBailoutPrefix, ...extra,
    })();
    for (const tmValue of ["5", "10"]) { await create("handleCreateTimedMsg", { tmValue, tmUnit: "minute" }); await tick(); }
    assert.equal(jobs.size, 1);
    jobs.clear();
    for (const tmIdleValue of ["5", "10"]) { await create("handleCreateIdleRule", { tmIdleValue, tmIdleUnit: "minute" }); await new Promise(r => setTimeout(r, 2)); }
    assert.equal(jobs.size, 1);
    jobs.clear();
    timed.saveTimedWakeSchedule(wake("一")); await push.armTimedWakeBailout(wake("一"));
    assert.equal(jobs.size, 1);
    quiet = true;
    assert.equal((await push.armTimedWakeBailout(wake("一"))).ok, false);
    assert.equal(jobs.size, 0, "後來才設的安靜時段：掛過的也撤");
    quiet = false;
    let open!: () => void; gate = new Promise(resolve => { open = resolve; });
    const arming = push.armTimedWakeBailout(wake("一")); await tick();
    timed.removeTimedWakeSchedule("一"); open();
    assert.equal((await arming).ok, false);
    assert.equal(jobs.size, 0);
});

test("他的錢包：太大的數字不收、原本的留著；不到一分的不記", () => {
    const { id } = newChar();
    setCharWalletEnabled(id, true); setCharWalletBalance(id, 100);
    setCharWalletBalance(id, Number("9".repeat(307)));
    recordCharMoneyAction(id, "accept_transfer", { amount: 0.001 });
    assert.deepEqual([loadCharWallet(id).balance, loadCharWallet(id).entries.length], [100, 0]);
});

test("銀行卡：看好的那張被刪掉，不會轉進別張；餘額大到算不準就不動", () => {
    const base = wallet.createWalletCard({ title: "甲" }), a = base.cards[0].id;
    wallet.setDefaultWalletCard(a);
    const ui = mountFile("components/chat/wallet-panel.tsx", "WalletPanel", { "@/lib/wallet-storage": wallet, "@/lib/number-draft": digits }), draw = () => ui.render({});
    const button = (text: string) => draw().find(n => n.type === "button" && [n.props.children].flat().includes(text))!.props;
    button("轉入帳戶").onClick(); draw().find(n => n.props.type === "number")!.props.onChange({ target: { value: "37" } });
    const others = wallet.loadWalletState().cards.filter(c => c.id !== a).map(c => c.balance);
    wallet.deleteWalletCard(a);
    button("確認轉入").onClick();
    assert.deepEqual(wallet.loadWalletState().cards.map(c => c.balance), others);
    assert.ok(draw().some(n => String(n.props.children).includes("已經刪掉了")));
    button("確認轉入").onClick();
    assert.equal(wallet.loadWalletState().cards.reduce((sum, c) => sum + c.balance, 0), others.reduce((x, y) => x + y, 0) + 37);
    const big = wallet.createWalletCard({ balance: 1e16 }).cards[0];
    assert.equal(wallet.adjustWalletCardAccount(big.id, 1, "out").ok, false);
    ui.leave();
});

test("進位：看到的、存的、記的都一樣", () => {
    assert.deepEqual([1.005, -1.005, 2.675, 0.1 + 0.2, 100, 1e-9].map(digits.roundMoney), [1.01, -1.01, 2.68, 0.3, 100, 0]);
});

test("答應邀約：日曆沒寫進去就還沒約好；過期的不能答應；23:59 也排得進去", t => {
    const { id } = newChar(), soon = calendarUtils.formatIsoDate(new Date(Date.now() + 2 * 86_400_000));
    const notices: string[] = [], note = (e: Event) => { notices.push(String((e as CustomEvent).detail)); };
    window.addEventListener("global-notice", note); t.after(() => window.removeEventListener("global-notice", note));
    const invite = (over: object) => kv.kvSet(FLOAT_INVITES_KEY, JSON.stringify([{ id: "i", characterId: id, status: "pending", place: "橋", date: soon, time: "23:59", message: "來嗎", createdAt: new Date().toISOString(), ...over }]));
    invite({ date: "2020-01-01" });
    assert.equal(acceptFloatInvite("i"), false);
    assert.equal(getFloatInvite("i")?.status, "pending");
    invite({ time: "18:00" });
    const broken = mountFile("lib/float-invites.ts", "", { "./kv-db": kv, "./calendar-utils": calendarUtils, "./calendar-storage": { upsertCalendarScheduleItem: () => { throw new Error("寫不進去"); } }, "./chat-storage": storage }).out;
    t.mock.method(console, "warn", () => {});
    assert.equal(broken.acceptFloatInvite("i"), false);
    assert.equal(storage.loadChatSessions().find(s => s.contactId === id) && storage.loadChatMessages(storage.loadChatSessions().find(s => s.contactId === id)!.id).length, 0);
    assert.equal(getFloatInvite("i")?.status, "pending");
    assert.equal(notices.length, 2);
    invite({});
    assert.equal(acceptFloatInvite("i"), true);
    const item = loadOwnerCalendarPlans("character", id).flatMap(p => p.items).find(x => x.date === soon)!;
    assert.ok(item.startTime < item.endTime);
});

test("收回的：自訂 App 只拿到收回的記號；圖不當換頭像的來源；話不進名片的材料", () => {
    const { id, sid } = newChar();
    const image = say(sid, "", { mediaType: "image", mediaUrl: "data:x", mediaData: { label: "私密照" } });
    say(sid, "把這張換成你的頭像");
    assert.equal(findUserAvatarChangeIntent(storage.loadChatMessages(sid), sid, id)?.image.id, image.id);
    const secret = say(sid, "不想再看到");
    say(sid, "[執行動作:查天氣({})]", { role: "assistant", mediaType: "tool_call" });
    for (const m of [image, secret]) retractMessage(m);
    assert.equal(findUserAvatarChangeIntent(storage.loadChatMessages(sid), sid, id), null);
    const given = readCustomAppChatHistory({ sessionId: sid });
    assert.ok(!JSON.stringify(given).includes("不想再看到") && !JSON.stringify(given).includes("私密照"));
    assert.deepEqual(given.messages.map(m => m.isRetracted), [true, false, true, false]);
    const card = say(sid, "", { role: "assistant", mediaType: "contact_card", mediaData: { label: "小北" } });
    const excerpt = buildChatContextExcerpt(sid, card.id, "阿澈");
    assert.match(excerpt, /換成你的頭像/);
    assert.ok(!excerpt.includes("不想再看到") && !excerpt.includes("查天氣"));
    for (const [file, name] of [["components/app-market/custom-app-runner.tsx", "serializeBridgeChatMessage"], ["components/desktop-shell.tsx", "serializeCustomAppBackgroundMessage"]] as const) {
        const show = localFn(file, name, { contentForApps: (m: storage.ChatMessage) => m.isRetracted ? { content: "", mediaData: undefined } : m });
        assert.equal(show(storage.loadChatMessages(sid)[2]).content, "", name);
    }
});

test("一起看的小聊天欄：不畫工具紀錄", () => {
    const row = (over: object) => ({ role: "assistant", content: "[執行動作:x({})]", ...over }) as storage.ChatMessage;
    assert.deepEqual([row({ mediaType: "tool_call" }), row({ mediaType: "tool_result" }), row({ content: "", nativeToolCalls: [{}] }), row({ content: "早安" }), row({ content: "早安", nativeToolCalls: [{}] })].map(isToolFlowMessage), [true, true, true, false, false]);
    assert.match(readFileSync("components/chat/watch-together-view.tsx", "utf8"), /isRetracted \|\| isToolFlowMessage\(m\)/);
});

test("小助手：不同輪用了同一個編號，刪掉一輪不會連另一輪一起刪", () => {
    const pair = (): MascotMsg[] => [{ role: "mascot", text: "", toolCalls: [{ id: "a", name: "x", args: {} }] } as never, { role: "tool", text: "完成", toolCallId: "a" }];
    for (const at of [0, 1, 3, 4]) {
        const left = deleteMascotMessageWithLinkedTools([...pair(), { role: "user", text: "第二輪" }, ...pair()], at).messages;
        assert.deepEqual(left.map(m => m.role), at < 2 ? ["user", "mascot", "tool"] : ["mascot", "tool", "user"], `刪第 ${at} 則`);
    }
});

test("角色的動作：私聊只能用自己的身分；同名不會送錯人；已經刪掉的角色不做", async () => {
    const { id: a, sid } = newChar(), b = `${a}_b`;
    const people = loadCharacters();
    saveCharacters([{ ...createCharacter({ name: people[0].name, persona: "", avatar: null, tags: [] } as never), id: b }, ...people]);
    storage.saveChatSessions([...storage.loadChatSessions(), { id: `s_${b}`, contactId: b, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    const act = (text: string, characterId = a) => dispatchActions(parseActionTags(text).actions, { characterId, sessionId: sid, sourceEngine: "chat" });
    await act(`["${people[0].name}"私信]給妳的[/私信]`);
    assert.deepEqual(storage.loadChatMessages(sid).map(m => m.content), ["給妳的"]);
    await act('["別人"私信]冒名[/私信]');
    await act("[私信]晚到[/私信]", "已刪掉的");
    assert.equal(storage.loadChatMessages(sid).length, 1);
    assert.equal(storage.loadChatMessages(`s_${b}`).length, 0);
    assert.ok(!storage.loadChatSessions().some(s => s.contactId === "已刪掉的"));
});

test("讀動作標記：順序、漏寫收尾、空的、一般標題、原文的引號", () => {
    const read = (text: string) => { const { actions, cleanText } = parseActionTags(text); return [actions.map(x => `${x.type}:${x.content}`), cleanText]; };
    assert.deepEqual(read("[私信]甲\n[訊息]乙[/訊息]"), [["私信:甲", "訊息:乙"], ""]);
    assert.deepEqual(read("[私信]甲\n[私信]乙[/私信]"), [["私信:甲", "私信:乙"], ""]);
    assert.deepEqual(read('早安[評論 "散步"]  [/評論]'), [[], "早安"]);
    assert.deepEqual(read("[訊息通知]還在忙"), [[], "[訊息通知]還在忙"]);
    assert.deepEqual(read("她說「好」\n[私信]甲[/私信]"), [["私信:甲"], "她說「好」"]);
    assert.deepEqual(read("早安\n[朋友圈]今天很好\n\n晚點聊"), [["朋友圈:今天很好"], "早安\n\n晚點聊"]);
});

test("購物代付：付過、取消的不能被晚到的回覆翻案；兩個編號對不起來就都不動", () => {
    const order = (id: string, paymentStatus = "payment_requested") => ({ id, paymentRequestId: `r${id}`, paymentStatus });
    let state = { orders: [order("a"), order("b")], settings: {} };
    const status = () => state.orders.map(o => o.paymentStatus);
    const { settleShoppingPaymentRequest } = mountFile("lib/shopping-payment-request.ts", "", { "./shopping-storage": { loadShoppingState: () => state, saveShoppingState: (next: typeof state) => { state = next; } }, "./number-draft": digits }).out;
    settleShoppingPaymentRequest({ orderId: "a", requestId: "rb", accepted: true });
    assert.deepEqual(status(), ["payment_requested", "payment_requested"]);
    settleShoppingPaymentRequest({ orderId: "a", requestId: "ra", accepted: true });
    settleShoppingPaymentRequest({ orderId: "a", requestId: "ra", accepted: false });
    state = { ...state, orders: [state.orders[0], order("b", "payment_canceled")] };
    settleShoppingPaymentRequest({ requestId: "rb", accepted: true });
    assert.deepEqual(status(), ["paid_by_character", "payment_canceled"]);
});
