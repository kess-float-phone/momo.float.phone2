// 審核、提示詞檢視、LINE、微信、推送版本：慢回來的舊結果不蓋現在的，失敗要說，停用和取消要真的停
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import * as chat from "../../lib/chat-storage";
import * as rich from "../../lib/rich-message-parser";
import * as line from "../../lib/line-protocol";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";

type Node = { type: unknown; props: Record<string, any> };
const later = () => { let done!: (value?: any) => void, fail!: (error: Error) => void; const promise = new Promise<any>((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const settle = (ms = 0) => new Promise<void>(done => setTimeout(done, ms));
const text = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? text(kid) : "").join("");
const press = (nodes: Node[], label: string, at = 0) => nodes.filter(node => node.type === "button" && text(node).trim() === label)[at].props.onClick();
const shows = (nodes: Node[], words: string) => nodes.some(node => text(node).includes(words));
const typed = (value: string) => ({ target: { value } });

// ── 審核中心 ──
function moderation(over: Record<string, any> = {}) {
    const notices: string[] = [], modules = new Proxy({} as Record<string, unknown>, { get: (_, key: string) => key.startsWith("@/lib/") ? { ...over, parseShareClaim: () => null, canManageShareRepo: async () => false, fetchAutoApprove: async () => false } : undefined, ownKeys: () => ["@/lib/moderation", "@/lib/content-report-client", "@/lib/resource-hub-review", "@/lib/custom-app-market-client", "@/lib/moderation-client"], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
    const page = mountFile("components/settings/moderation-center.tsx", "ModerationCenter", { ...modules, ...Object.fromEntries((over.files as string[]).map(file => [file, modules["@/lib/x"]])) });
    const onNotice = (words: string) => notices.push(words), draw = (): Node[] => page.render({ onNotice }); return { draw, notices };
}
import { readFileSync } from "node:fs";
const libsOf = (file: string) => [...readFileSync(file, "utf8").matchAll(/from "(@\/lib\/[^"]+)"/g)].map(match => match[1]);
const files = libsOf("components/settings/moderation-center.tsx");
const report = (id: string, status = "pending") => ({ id, status, contentType: "game", contentPreview: `內容${id}`, reporterName: "小禾", createdAt: "2026-01-01", reason: "" });

test("檢舉清單：切到別頁後，慢回來的上一頁不算；讀不到就說沒讀到，不留著上一頁的按鈕", async () => {
    const slow = later(); const page = moderation({ files, fetchReports: (status: string) => status === "pending" ? slow.promise : Promise.resolve([]) });
    page.draw(); press(page.draw(), "已處理"); page.draw(); await settle(); slow.done([report("1")]); await settle(); assert.equal(shows(page.draw(), "內容1"), false);
    const broken = moderation({ files, fetchReports: async (status: string) => { if (status !== "pending") throw new Error("斷線"); return [report("1")]; } });
    broken.draw(); await settle(); assert.ok(shows(broken.draw(), "內容1")); press(broken.draw(), "已處理"); broken.draw(); await settle();
    assert.equal(shows(broken.draw(), "內容1"), false); assert.ok(shows(broken.draw(), "沒有讀到"));
});

test("投稿審核：拒絕理由不會帶到另一筆；別筆處理完不清掉正在打的；每次打開都重讀內容", async () => {
    const slow = later(), rejected: any[] = []; let version = 1; const items = [1, 2].map(number => ({ number, title: `投稿${number}`, author: "小滿", body: "", createdAt: "2026-01-01" }));
    const page = moderation({ files, fetchReports: async () => [], listShareSubmissions: async () => items, rejectShareSubmission: async (...args: any[]) => void rejected.push(args), approveShareSubmission: () => slow.promise, fetchShareSubmissionFiles: async () => [{ path: "a", size: 1, textPreview: `第${version}版` }] });
    page.draw(); press(page.draw(), "集市審核"); page.draw(); await settle();
    const reason = () => page.draw().find(node => node.props.placeholder?.startsWith("拒絕理由"))!.props;
    press(page.draw(), "拒絕", 0); reason().onChange(typed("只給第一筆")); press(page.draw(), "拒絕", 0); assert.equal(reason().value, "");
    press(page.draw(), "通過並上架"); reason().onChange(typed("給第二筆")); slow.done(); await settle(); assert.equal(reason().value, "給第二筆");
    await press(page.draw(), "確認拒絕"); assert.deepEqual(rejected, [[2, "給第二筆"]]); await settle();
    const open = async () => { press(page.draw(), "檢視內容"); await settle(); }; await open(); assert.ok(shows(page.draw(), "第1版")); press(page.draw(), "收起內容"); version = 2; await open(); assert.ok(shows(page.draw(), "第2版"));
});

test("查使用者：只看最後一次查的；查詢失敗不留著上一個人的停權按鈕", async () => {
    const waits: Record<string, ReturnType<typeof later>> = { a: later(), b: later(), c: later() }, user = (id: string) => ({ user: { id, username: id, displayName: `名字${id}`, status: "active" } });
    const page = moderation({ files, fetchReports: async () => [], moderationApi: (body: any) => waits[body.username].promise });
    page.draw(); press(page.draw(), "使用者管理"); const box = () => page.draw().find(node => node.props.placeholder === "輸入使用者名稱精確查詢")!.props, ask = (name: string) => { box().onChange(typed(name)); box().onKeyDown({ key: "Enter" }); };
    ask("a"); ask("b"); waits.b.done(user("b")); await settle(); waits.a.done(user("a")); await settle(); assert.ok(shows(page.draw(), "名字b")); assert.equal(shows(page.draw(), "名字a"), false);
    ask("c"); waits.c.fail(new Error("斷線")); await settle(); assert.equal(shows(page.draw(), "名字b"), false);
});

test("市場清單收到一半當成失敗；投稿超過 50 筆會讀下一頁", async () => {
    const market = (body: string) => mountFile("lib/custom-app-market-client.ts", "fetchCustomAppMarketAdminItems", { "./connection-error-text": { connectionErrorText: () => null }, "./server-error-text": { serverErrorText: () => "錯" } }, { fetch: async () => new Response(body), window: globalThis }).out as any;
    await assert.rejects(market("{\"ok\":tr").fetchCustomAppMarketAdminItems({ adminKey: "", view: "pending" }), /讀不出來/); assert.deepEqual(await market("{\"ok\":true,\"apps\":[]}").fetchCustomAppMarketAdminItems({ adminKey: "", view: "pending" }), []);
    let asked = 0; const review = mountFile("lib/resource-hub-review.ts", "listShareSubmissions", Object.fromEntries([...readFileSync("lib/resource-hub-review.ts", "utf8").matchAll(/from "(\.[^"]+)"/g)].map(match => [match[1], new Proxy({}, { get: () => () => ({ token: "x", githubToken: "x", owner: "o", repo: "r" }) })])), { fetch: async (url: string) => { asked++; const page = Number(new URL(url).searchParams.get("page") ?? 1); return Response.json(Array.from({ length: page === 1 ? 50 : 1 }, (_, i) => ({ number: page * 100 + i, title: "t", created_at: "2026-01-01" }))); } }).out as any;
    assert.equal((await review.listShareSubmissions()).length, 51); assert.equal(asked, 2);
});

// ── LINE ──
test("LINE 文字：加上「後面還有」也不超過單則上限；貼圖的字不切半個表情", () => {
    const parts = line.splitLineTextMessages(["文".repeat(25_001)]); assert.equal(parts.length, 5); assert.ok(Array.from(parts[4].text).length <= 5000); assert.match(parts[4].text, /後面還有/);
    assert.deepEqual(line.splitLineTextMessages(["短的"]).map(item => item.text), ["短的"]); assert.doesNotMatch(line.describeSticker({ text: `${"字".repeat(99)}💬` }), /[\ud800-\udbff](?![\udc00-\udfff])/);
});

const item = (over: Record<string, unknown> = {}) => ({ id: "1", kind: "message", userId: "u", targetId: "u", text: "你好", messageType: "text", timestampMs: Date.now() - 3_600_000, ...over });
function lineBot(opt: { items?: any[]; polls?: number; reply?: (stop: AbortController) => string; sendFails?: boolean; ackFails?: boolean } = {}) {
    const sent: any[] = [], acks: any[] = [], saved: any[] = [], stop = new AbortController(); let polls = 0;
    const fetchFake = async (url: string, init?: any) => {
        if (url.includes("action=poll")) { if (++polls > (opt.polls ?? 1)) { stop.abort(); return Response.json({ ok: true, items: [] }); } return Response.json({ ok: true, items: opt.items ?? [item()] }); }
        if (url.includes("action=content")) return url.includes("id=bad") ? new Response("", { status: 500 }) : new Response(new Blob(["x"], { type: "image/png" }), { headers: { "Content-Type": "image/png" } });
        const body = JSON.parse(init.body); if (body.action === "send") { sent.push(body); return Response.json({ ok: !opt.sendFails, error: "拒收" }); }
        if (body.action === "ack") { acks.push(body); if (opt.ackFails) throw new TypeError("斷線"); } return Response.json({ ok: true });
    };
    const engine = { generateChatCompletion: async () => opt.reply ? opt.reply(stop) : "回覆", flattenCompletionResult: (value: string) => value };
    const lib = mountFile("lib/line-bridge.ts", "runLineLoop", { "./line-protocol": line, "./chat-engine": engine, "./rich-message-parser": rich, "./real-world/money": { dropCrossWorldMoneyParts: (parts: unknown) => parts }, "./server-error-text": { serverErrorText: (value: string) => value }, "./voice-sometimes": { partsAllowedToSend: (parts: unknown) => parts },
        "./chat-storage": { createOrGetSession: () => ({ id: "s" }), loadChatMessages: () => [], loadChatSessions: () => [], getLatestCharacterStateValues: () => [], pushChatMessage: (message: any) => { saved.push(message); return message; } }, "./image-compress": { fileToCompressedDataUrl: async () => "圖" }, ...Object.fromEntries([...readFileSync("lib/line-bridge.ts", "utf8").matchAll(/import \{ fileToCompressedDataUrl[^}]*\} from "([^"]+)"/g)].map(match => [match[1], { fileToCompressedDataUrl: async () => "圖" }])) },
        { fetch: fetchFake, window: new EventTarget(), console: { warn() {} }, setTimeout: (fn: () => void) => setTimeout(fn, 0) }).out as any;
    return { lib, sent, acks, saved, run: () => lib.runLineLoop({ id: "b", characterId: "c", channelAccessToken: "fixture", nickname: "" }, stop.signal, () => undefined) };
}

test("LINE：同一群不同人分開算；生成失敗、送不出去都記成沒成功；平常送一次並回報完成", async () => {
    assert.equal(lineBot().lib.groupLineBurst([item({ targetId: "g" }), item({ id: "2", targetId: "g", userId: "v" })]).length, 2); assert.equal(lineBot().lib.groupLineBurst([item(), item({ id: "2" })]).length, 1);
    const usual = lineBot(); await usual.run(); assert.deepEqual([usual.sent.length, usual.acks.map(ack => ack.status)], [1, ["done"]]);
    const broken = lineBot({ reply: () => { throw new Error("斷線"); } }); await broken.run(); assert.deepEqual([broken.sent.length, broken.acks.map(ack => ack.status)], [0, ["failed"]]);
    const refused = lineBot({ sendFails: true }); await refused.run(); assert.deepEqual(refused.acks.map(ack => ack.status), ["failed"]);
});

test("LINE：排著的群組訊息不進私聊、不生成、不回，記成處理過；同一批的一對一照回", async () => {
    const bot = lineBot({ items: [item({ id: "g1", targetId: "g" }), item({ id: "2" })] }); await bot.run();
    assert.equal(bot.sent.length, 1); assert.deepEqual(bot.acks.map(ack => [ack.id, ack.status]), [["g1", "done"], ["2", "done"]]);
    const only = lineBot({ items: [item({ id: "g1", targetId: "g" })], reply: () => { throw new Error("不該生成"); } }); await only.run(); assert.deepEqual([only.sent.length, only.saved.length, only.acks.map(ack => ack.status)], [0, 0, ["done"]]);
});

test("LINE：等回覆時停用就不傳出去；回報沒送到，再收到同一則只補回報、不再傳一次", async () => {
    const off = lineBot({ reply: stop => { stop.abort(); return "舊回覆"; } }); await off.run(); assert.equal(off.sent.length, 0); assert.ok(off.saved.some(message => message.content === "舊回覆"));
    const twice = lineBot({ polls: 2, ackFails: true }); await twice.run(); assert.equal(twice.sent.length, 1); assert.equal(twice.acks.length, 2);
});

test("LINE 連發兩張圖，第一張抓不到時第二張不會跑到第一張的位置", async () => {
    const photo = { text: "[對方發來一張圖片]", messageType: "image" }, bot = lineBot({ items: [item({ ...photo, messageId: "bad" }), item({ ...photo, id: "2", messageId: "ok" })] }); await bot.run();
    assert.deepEqual(bot.saved.slice(0, 2).map(message => Boolean(message.mediaUrl)), [false, true]);
});

test("LINE 開關：關掉馬上又打開，舊的那輪結束後會再開始；真的關掉就不開", async () => {
    for (const [reopen, runs] of [[true, 2], [false, 1]] as const) {
        const window = new EventTarget(), waits: ReturnType<typeof later>[] = []; let enabled = true;
        const hook = mountFile("lib/use-line-bridge.ts", "useLineBridge", { "./line-storage": { loadLineBots: () => [{ id: "b", enabled, channelAccessToken: "x" }] }, "./line-bridge": { runLineLoop: () => { const wait = later(); waits.push(wait); return wait.promise; } } }, { window, document: new EventTarget() });
        const change = (on: boolean) => { enabled = on; window.dispatchEvent(new Event("line-config-changed")); hook.render(); };
        hook.render(); hook.render(); change(false); if (reopen) change(true); waits[0].done(); await settle(); hook.render(); assert.equal(waits.length, runs); hook.leave();
    }
});

// ── 微信 ──
function scan() {
    const code = later(), poll = later(), added: any[] = [], polled: string[] = [];
    const page = mountFile("components/settings/weixin-settings.tsx", "WeixinSettings", {
        "@/components/ui/form": { Select: "Select", Toggle: "Toggle" }, "@/components/ui/modal": { ContentDialog: "Dialog" }, "@/components/ui/feedback": { Alert: "Alert" }, "@/lib/weixin-storage": { loadWeixinBots: () => [], addExclusiveWeixinBot: (bot: any) => added.push(bot) },
        "@/lib/weixin-cloud-sync": { loadWeixinCloudSyncConfig: () => ({ enabled: false }), isWeixinCloudSupabaseReady: () => true, setWeixinCloudAssistantScheduled: async () => ({ scheduled: true }), fetchWeixinCloudAssistantHeartbeat: async () => null },
        "@/lib/cloud-deploy-status": { getWeixinCloudDeployedAt: () => "有", loadWeixinCloudScheduled: () => true, saveWeixinCloudScheduled: (on: boolean) => added.push(on) }, "@/lib/use-weixin-bridge": { getWeixinBotStatus: () => ({ status: "stopped" }) },
        "@/lib/character-storage": { loadCharacters: () => [{ id: "c", name: "周遠" }] }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/weixin-bridge": { getLoginQrCode: () => code.promise, pollQrCodeStatus: (id: string) => { polled.push(id); return poll.promise; } },
    }, { window: new EventTarget(), setTimeout: (fn: () => void) => queueMicrotask(fn) });
    const draw = (): Node[] => page.render(), dialog = () => draw().find(node => node.type === "Dialog")!.props; draw(); draw();
    draw().find(node => node.type === "button" && text(node).includes("新增微信 Bot"))!.props.onClick(); draw().find(node => node.type === "Select")!.props.onChange(typed("c")); dialog().onConfirm();
    return { draw, added, polled, cancel: () => dialog().onCancel(), leave: () => page.leave(), code: () => { code.done({ qrcode: "q", qrcode_img_content: "data:image/png;base64,AQID" }); return settle(); }, confirm: () => { poll.done({ status: "confirmed", bot_token: "fixture" }); return settle(); } };
}

test("微信掃碼：取消、離開之後，晚到的二維碼和確認都不算；沒取消的照樣新增", async () => {
    const early = scan(); early.cancel(); await early.code(); assert.equal(early.polled.length, 0);
    for (const stop of ["cancel", "leave"] as const) { const late = scan(); await late.code(); assert.equal(late.polled.length, 1); late[stop](); await late.confirm(); assert.equal(late.added.length, 0); }
    const usual = scan(); await usual.code(); await usual.confirm(); assert.equal(usual.added.length, 1);
});

test("微信雲端定時：雲端說還開著，就不記成已關閉", async () => {
    const page = scan(); page.cancel(); page.draw().filter(node => node.type === "Toggle")[0].props.onChange(false); await settle();
    assert.deepEqual(page.added, [true]); assert.ok(shows(page.draw(), "沒有切成功"));
});

const inbound = { format: "ai-phone-weixin-cloud-message", version: 1, botId: "b", sessionId: "s", externalId: "m", role: "user", direction: "inbound", content: "微信來的", createdAt: "2026-01-01T00:00:00Z" };
function weixin(over: { bots?: any[]; index?: string; indexFails?: boolean; parallel?: boolean } = {}) {
    const { id, sid } = newChar(), bots = over.bots ?? [{ id: "b", characterId: id, botToken: "fixture", addedAt: "2026-01-01", enabled: true }], window = Object.assign(new EventTarget(), {}) as any;
    const objects = new Map<string, any>(), uploads: string[] = [], removed: string[] = [], timers: (() => void)[] = []; const state = { failOnce: false, imageFails: 0, imageAsked: 0 };
    window.setTimeout = (fn: () => void, ms: number) => { if (ms < 1000) timers.push(fn); return timers.length; }; window.clearTimeout = () => undefined; window.setInterval = () => 1; window.clearInterval = () => undefined;
    const lib = mountFile("lib/weixin-cloud-sync.ts", "pullWeixinCloudMessagesFromCloud", {
        "./cloud-backup/config": { loadCloudBackupConfig: () => ({ url: "https://example.invalid", key: "fixture" }), isCloudBackupConfigured: () => true, CLOUD_BACKUP_BUCKET: "b" },
        "./cloud-backup/storage-client": {
            listObjects: async (_: unknown, __: string, limit: number, ___: unknown, offset: number) => [...objects.keys()].slice(offset, offset + limit).map(name => ({ name, size: 1 })),
            getObject: async (_: unknown, path: string) => { if (path.endsWith("index.json")) { if (over.indexFails) throw new Error("斷線"); return new Blob([over.index ?? JSON.stringify({ format: "ai-phone-weixin-cloud-index", packages: [{ botId: "b", characterId: id, sessionId: sid, characterName: "周遠", path: "p", updatedAt: "2026-01-01" }] })]); } if (path.includes("/media/")) { state.imageAsked++; if (state.imageFails-- > 0) throw new Error("斷線"); return new Blob(["x"]); } const found = objects.get(path.split("/").pop()!); return found ? new Blob([JSON.stringify(found)]) : null; },
            putObject: async (_: unknown, __: string, body: string) => { if (state.failOnce) { state.failOnce = false; throw new Error("斷線"); } uploads.push(JSON.parse(body).content); }, removeObject: async (_: unknown, path: string) => void removed.push(path),
        },
        "./weixin-storage": { loadWeixinBots: () => bots }, "./chat-storage": chat, "./cloud-deploy-status": { getWeixinCloudDeployedAt: () => "有" }, "./kv-db": { registerKvMigration() {}, kvGet: () => null, kvSet() {} }, "./settings-storage": { ensureSettingsStorageHydrated: async () => undefined }, "./rich-message-parser": rich, "./api-helpers": { stripHallucinatedTimestamps: (value: string) => value },
        "./character-storage": { loadCharacters: () => [{ id, name: "周遠" }] }, "./real-world/money": { dropCrossWorldMoneyParts: (parts: any[]) => over.parallel ? parts.filter(part => part.mediaType !== "transfer") : parts }, "./worldbook-groups": { HIDDEN_ENTRIES_CHANGED_EVENT: "hidden" }, "./chat-engine": { PRIVATE_CHAT_TAIL_TIMED_KEYS: [] },
    }, { window, document: Object.assign(new EventTarget(), { visibilityState: "visible" }), navigator: { onLine: true }, console: { warn() {} } }).out as any;
    const put = (name: string, over: Record<string, unknown> = {}) => objects.set(`${name}.json`, { ...inbound, characterId: id, externalId: name, ...over });
    const say = (content: string) => { const message = chat.pushChatMessage({ sessionId: sid, role: "user", content }); window.dispatchEvent(new CustomEvent(chat.CHAT_MESSAGE_PUSHED_EVENT, { detail: { message } })); return message; };
    return { lib, put, say, uploads, removed, state, bots, mine: () => chat.loadChatMessages(sid), pull: () => lib.pullWeixinCloudMessagesFromCloud() as Promise<any>, flush: async () => { for (const run of timers.splice(0)) run(); await settle(5); } };
}

test("微信雲端上傳：送出前就收回的不傳；一筆失敗後面的照傳，失敗的留著再傳", async () => {
    await chat.hydrateChatStorage(); const cloud = weixin(), stop = cloud.lib.startWeixinCloudRealtimeSync(); await settle(5);
    const gone = cloud.say("收回的地址"); cloud.say("平常的話"); chat.retractChatMessage(gone.id); await cloud.flush(); assert.deepEqual(cloud.uploads, ["平常的話"]);
    cloud.state.failOnce = true; cloud.say("第一句"); cloud.say("第二句"); await cloud.flush(); assert.deepEqual(cloud.uploads, ["平常的話", "第二句"]);
    cloud.say("第三句"); await cloud.flush(); assert.deepEqual(cloud.uploads.slice(2).sort(), ["第一句", "第三句"].sort()); stop();
    assert.equal(await cloud.lib.syncLocalWeixinCloudMessageToCloud(cloud.mine().find(message => message.id === gone.id)!), false);
    cloud.bots[0].enabled = false; cloud.removed.length = 0; await cloud.lib.deleteWeixinCloudMessagesFromCloud([cloud.mine().find(message => message.content === "平常的話")!, cloud.mine().find(message => message.id === gone.id)!]); assert.equal(cloud.removed.length, 2);
});

test("微信雲端拉回：清單讀不到、讀一半都會說；圖片這次抓不到下次再抓", async () => {
    assert.equal((await weixin({ indexFails: true }).pull()).errors.length, 1); assert.equal((await weixin({ index: "{" }).pull()).errors.length, 1);
    const cloud = weixin(); cloud.put("pic", { imagePath: "weixin-cloud/media/1", content: "[圖片]" }); cloud.put("word"); cloud.state.imageFails = 1;
    const first = await cloud.pull(); assert.deepEqual([first.added, first.errors.length], [1, 1]); const second = await cloud.pull(); assert.deepEqual([second.added, second.errors.length], [1, 0]); assert.ok(cloud.mine().some(message => message.mediaType === "image" && message.mediaUrl));
});

test("微信雲端拉回：被擋下的轉帳不變成一行原文、也不每輪重抓；拍一拍在前面時內心還在；全新的一般訊息照收", async () => {
    const blocked = weixin({ parallel: true }); blocked.put("pay", { role: "assistant", direction: "outbound", content: "[轉賬:12:禮物]" }); assert.equal((await blocked.pull()).added, 0); assert.equal(blocked.mine().length, 0); assert.equal((await blocked.pull()).skipped, 1);
    const cloud = weixin(); cloud.put("poke", { role: "assistant", direction: "outbound", content: "[我拍了拍你]\n你好\n[內心]好想你[/內心]" }); await cloud.pull();
    assert.deepEqual(cloud.mine().filter(message => message.innerMonologue).map(message => message.content), ["你好"]);
});

test("微信保活：等螢幕鎖的時候關掉或離開，鎖放掉、不播；平常照播", async () => {
    for (const [action, expected] of [["off", [0, 1]], ["leave", [0, 1]], ["stay", [1, 0]]] as const) {
        const wait = later(), window = new EventTarget(); let on = true, plays = 0, released = 0;
        const hook = mountFile("lib/use-weixin-bridge.ts", "useWeixinBridge", { "./weixin-storage": { loadKeepAlive: () => on, loadWeixinBots: () => [] } }, { window, document: new EventTarget(), URL: { createObjectURL: () => "blob:x" }, navigator: { wakeLock: { request: () => wait.promise } }, Audio: class { play() { plays++; return Promise.resolve(); } pause() {} } });
        hook.render(); if (action === "leave") hook.leave(); if (action === "off") { on = false; window.dispatchEvent(new Event("weixin-config-changed")); }
        wait.done({ addEventListener() {}, release: async () => { released++; } }); await settle(); assert.deepEqual([plays, released], expected);
    }
});

// ── 推送版本 ──
test("推送有沒有新版：換了專案、剛重新部署過，慢回來的舊結果都不算；同時叫兩次只查一次；真的舊就標", async () => {
    const make = () => {
        kvRemove("personal_push_version_check_v1"); let url = "https://a.invalid", asked = 0; const health = later();
        const lib = mountFile("lib/personal-push-version.ts", "checkPushCloudVersionDaily", { "./kv-db": { kvGet, kvSet, registerKvMigration() {} }, "./personal-push-cloud": { isPersonalPushCloudActive: () => true, loadPersonalPushCloudState: () => ({ url }), personalPushFetch: () => { asked++; return health.promise; } }, "./push-client": { hasAccountPushSubscription: async () => true } }, { fetch: async () => Response.json({ version: "2" }) }).out as any;
        return { lib, move: () => { url = "https://b.invalid"; }, old: () => health.done(Response.json({ ok: true, bundleVersion: "1" })), asked: () => asked };
    };
    const moved = make(), first = moved.lib.checkPushCloudVersionDaily(); await settle(); moved.move(); moved.old(); await first; assert.equal(moved.lib.isPushCloudOutdated(), false);
    const redone = make(), second = redone.lib.checkPushCloudVersionDaily(); await settle(); redone.lib.clearPushCloudOutdated(); redone.old(); await second; assert.equal(redone.lib.isPushCloudOutdated(), false);
    const usual = make(), both = Promise.all([usual.lib.checkPushCloudVersionDaily(), usual.lib.checkPushCloudVersionDaily()]); await settle(); usual.old(); assert.deepEqual(await both, [true, true]); assert.equal(usual.asked(), 1); assert.equal(usual.lib.isPushCloudOutdated(), true);
});

test("微信 Bot 的狀態：雲端在回就寫雲端，用自己電腦的才寫本機電腦", () => {
    const say = (deployed: boolean) => localFn("components/settings/weixin-settings.tsx", "statusLabel", { statusTick: 0, bots: [{ id: "b", enabled: true }], cloudSyncConfig: { enabled: true }, weixinCloudDeployed: deployed, getWeixinBotStatus: () => ({ status: "stopped" }), noReplyReason: "" })("b");
    assert.match(say(true), /雲端負責自動回覆/); assert.doesNotMatch(say(true), /本機電腦/); assert.match(say(false), /本機電腦負責自動回覆/);
});
