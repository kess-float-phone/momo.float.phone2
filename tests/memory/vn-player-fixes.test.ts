// 漫卷播放畫面：不重複呼叫、不丟使用者的內容、離開或換幕後不再播、刪掉的不留在畫面上。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";
import * as chapter from "../../lib/vn-chapter";
import * as parser from "../../lib/vn-parser";
import * as edits from "../../lib/vn-edit";
import * as bilingual from "../../lib/bilingual-text";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const tick = () => new Promise<void>(done => setImmediate(done));
const wait = () => { let finish!: (value?: Any) => void; const pending = new Promise<Any>(done => { finish = done; }); return { finish, pending }; };
const line = '<scene>甲|"是我"</scene>';
const photo = '<scene bg="海" sprite="海">甲|"是我"</scene>';
const choice = `${line}<options>"要"|"不要"</options>`;
const click = { stopPropagation() {}, preventDefault() {}, clientX: 0, clientY: 0 };

/** 只在記憶體的漫卷資料 */
async function storage() {
    const done = async () => {};
    class DurableTable { put = done; putMany = done; deleteMany = done; replaceAll = done; change = done; isPending = () => false; unsaved = () => []; }
    const table = () => ({ toArray: async () => [] });
    class Dexie { version() { return { stores: () => { Object.assign(this, { sessions: table(), messages: table(), config: table() }); } }; } }
    const vn = mountFile("lib/vn-storage.ts", "loadVnSessions", {
        dexie: { default: Dexie }, "./vn-chapter": chapter, "./llm-prompt-assembler": { formatChatTimestamp: () => "" },
        "./durable-table": { DurableTable, readWithReopen: (_: unknown, read: () => unknown) => read(), waitForWrites: done },
        "./vn-deleted": { readVnDeleted: () => empty, markVnDeleted() {}, VN_DELETED_KEY: "x" },
    }).out as Any;
    // 先讓開檔讀完，之後寫的才不會被蓋掉
    await vn.hydrateVnStorage(); await tick();
    return vn;
}
const empty = { sessions: [], chapters: [] };

/** 兩個分頁共用的瀏覽器鎖 */
function browserLocks() {
    const held = new Set<string>();
    return { locks: { request: async (name: string, _: unknown, run: (lock: unknown) => Any) => { if (held.has(name)) return run(null); held.add(name); try { return await run({}); } finally { held.delete(name); } } } };
}
function tracker(navigator: unknown = {}) {
    const runs = mountFile("lib/generation-runs.ts", "beginGenerationRun", {}, { navigator }).out;
    return { runs: runs as Any, reply: mountFile("lib/vn-reply-tracker.ts", "beginVnReply", { "./generation-runs": runs }, { navigator }).out as Any };
}

async function rig(initial: string[] = [], options: { archived?: boolean; sameName?: boolean; navigator?: unknown; vn?: Any } = {}) {
    const vn = options.vn ?? await storage();
    const sid = vn.createOrGetVnSession("a").id as string;
    if (!vn.createOrGetVnSession("a").chapters.length) vn.startNewChapter(sid, "第一章");
    const push = (rawContent: string, role = "assistant") => vn.pushVnMessage({ sessionId: sid, chapterIndex: 0, rawContent, role });
    for (const raw of initial) push(raw);
    if (options.archived) vn.archiveChapter(sid, 0);
    const { runs, reply: turns } = tracker(options.navigator);
    const mock = { reply: async () => line, voice: async () => new Blob(["a"]) as Blob | null, assetFailure: false };
    const calls: Any[] = [], played: string[] = [], alerts: string[] = [], timers = new Map<() => void, number>();
    let ends = 0;
    const character = { id: "a", name: "甲", avatar: "actor" };
    const ui = mountFile("components/vn/vn-player.tsx", "VnPlayer", {
        "@/lib/vn-storage": { ...vn, loadVnConfig: () => "0" }, "@/lib/vn-chapter": chapter, "@/lib/vn-parser": parser, "@/lib/vn-edit": edits, "@/lib/bilingual-text": bilingual,
        "@/lib/vn-reply-tracker": { ...turns, useVnReplyRunning: (key: string) => runs.isGenerationRunning(`vn-reply:${key}`) },
        "@/lib/use-page-draft": { usePageDraft: draft }, "@/lib/steady-tap": { steadyTap: {} }, "@/lib/usage-log": { explainRequestFailure: (e: Error) => e.message },
        "@/lib/character-storage": { loadCharacters: () => [character] },
        "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: options.sameName ? "甲" : "滿", avatarUrl: "reader" }) },
        "@/lib/vn-builtin-scenes": { isVnBuiltinUrl: () => false },
        "@/lib/vn-asset-storage": {
            loadVnScenes: () => [{ id: "sea", name: "海" }], findVnScene: (list: Any[], name: string) => list.find(s => s.name === name), getVnSceneLayout: () => ({}), getVnSpriteLayout: () => ({}),
            resolveVnAssetMap: async (names: string[], type: string) => { if (mock.assetFailure && names.length) throw new Error("圖片讀取失敗"); return Object.fromEntries(names.map(n => [n, `${type}-${n}`])); },
        },
        "@/lib/vn-engine": { generateVnCompletion: async (_: string, history: Any[]) => { calls.push(history); return parser.parseVnResponse(await mock.reply()); } },
        "./vn-ui": { readVnTones: async () => null, breakVnLine: (text: string) => text },
        "@/lib/tts-service": {
            unlockAudioPlayback() {}, resolveVoiceConfig: () => ({ enableTTS: true }), synthesizeSpeech: () => mock.voice(),
            playAudioBlobViaMediaElement: () => { played.push("play"); return { abort() {}, promise: Promise.resolve() }; },
        },
    }, {
        Image: class { onload = () => {}; set src(_: string) { this.onload(); } }, FileReader: class { result = "data:,"; onload = () => {}; readAsDataURL() { this.onload(); } },
        alert: (text: string) => alerts.push(text), console: { ...console, warn() {}, error() {} },
        setTimeout: (run: () => void, ms: number) => { timers.set(run, ms); return run; }, clearTimeout: (run: () => void) => timers.delete(run), requestAnimationFrame: (run: () => void) => run(),
    });
    const props = { characterId: "a", chapterIndex: 0, onChapterEnd: () => { ends++; }, onClose: () => ui.leave() };
    const view = () => ui.render(props);
    const find = (match: (node: Any) => boolean) => view().find(match)?.props as Any;
    const cls = (name: string) => find(n => n.props.className === name);
    const button = (text: string) => find(n => n.type === "button" && n.props.children === text);
    const titled = (title: string) => find(n => n.props.title === title);
    const label = (text: string) => find(n => n.props["aria-label"] === text);
    const settle = async () => { for (let i = 0; i < 5; i++) { view(); await tick(); } view(); };
    const menu = (title: string) => { label("更多").onClick(); const item = titled(title); item.onClick(click); cls("vn-menu-layer").onClick(click); };
    const history = () => { if (cls("vn-history-overlay")) return; const open = titled("回顧"); if (open) open.onClick(click); else menu("回顧"); };
    const act = (name: string, at = 0) => { history(); view().filter(n => n.props.className === "vn-history-msg")[at].props.onContextMenu(click); button(name).onClick(); };
    const dialog = () => find(n => Boolean(n.props.onConfirm));
    return {
        vn, sid, push, mock, calls, played, alerts, timers, view, find, cls, button, titled, label, settle, menu, history, act, dialog, turns,
        ends: () => ends, leave: () => ui.leave(),
        read: () => vn.loadVnMessages(sid) as Any[],
        chapter: () => vn.createOrGetVnSession("a").chapters[0],
        add: (text: string) => { cls("vn-input-field").onChange({ target: { value: text } }); label("新增").onClick(); },
        send: () => label("傳送").onClick() as Promise<void>,
        advance: () => cls("vn-shell").onClick(),
        shown: () => find(n => String(n.props.className).startsWith("vn-text "))?.children as string | undefined,
        clock: (ms: number) => { for (const [run, at] of [...timers]) if (at === ms) { timers.delete(run); run(); } },
    };
}
const drafts = new WeakMap<object, unknown>();
// 草稿用一般狀態代替
function draft(key: string, initial: unknown) {
    let box = keys.get(key);
    if (!box) keys.set(key, box = {});
    if (!drafts.has(box)) drafts.set(box, initial);
    return [drafts.get(box), (next: Any) => drafts.set(box!, typeof next === "function" ? next(drafts.get(box!)) : next)];
}
const keys = new Map<string, object>();
test.beforeEach(() => keys.clear());

test("連按選項或傳送只呼叫一次、只存一句", async () => {
    const a = await rig([choice]); await a.settle(); a.advance();
    const want = a.button("要"); want.onClick(); want.onClick(); await a.settle();
    assert.equal(a.calls.length, 1); assert.equal(a.read().filter(m => m.role === "user").length, 1);

    keys.clear();
    const b = await rig(); await b.settle(); b.add("你好");
    const send = b.label("傳送"); await Promise.all([send.onClick(), send.onClick()]);
    assert.deepEqual(b.read().map(m => m.role), ["user", "assistant"]); assert.equal(b.calls.length, 1);
});

test("另一個分頁正在寫同一章：這邊不存也不送，那邊寫完照常", async () => {
    const navigator = browserLocks();
    const other = tracker(navigator);
    const a = await rig([], { navigator }); await a.settle(); a.add("你好");
    const release = await other.reply.claimVnReply(`${a.sid}:0`);
    await a.send(); assert.equal(a.calls.length, 0); assert.equal(a.read().length, 0);
    assert.equal(a.find(n => n.props.className === "vn-pending-text")?.children, "你好");
    release(); await tick();
    await a.send(); await a.settle(); assert.equal(a.calls.length, 1); assert.equal(a.read().length, 2);
});

test("回應存好後圖片讀不到：不說沒寫出來、不能再生成一次；生成失敗照樣提示", async () => {
    const a = await rig(); await a.settle(); a.mock.reply = async () => photo; a.mock.assetFailure = true; a.add("走"); await a.send(); await a.settle();
    assert.equal(a.read().length, 2); assert.ok(!a.cls("vn-reply-failed")); assert.equal(a.shown(), "是");

    keys.clear();
    const b = await rig(); await b.settle(); b.mock.reply = async () => { throw new Error("斷線"); }; b.add("走"); await b.send();
    assert.ok(b.cls("vn-reply-failed")); assert.equal(b.read().length, 1);
});

test("等回應時刪掉提問：不存孤立的回應", async () => {
    const a = await rig(); await a.settle(); const reply = wait(); a.mock.reply = () => reply.pending; a.add("走");
    const sent = a.send(); await tick(); a.act("刪除"); a.dialog().onConfirm(); reply.finish(line); await sent;
    assert.equal(a.read().length, 0);
});

test("刪除確認開著時又來了回應：不一起刪，照新的則數再問一次", async () => {
    const a = await rig(); await a.settle(); const reply = wait(); a.mock.reply = () => reply.pending; a.add("走");
    const sent = a.send(); await tick(); a.act("刪除以下"); assert.match(a.dialog().message, /^共 1 則/);
    reply.finish(line); await sent; a.dialog().onConfirm();
    assert.equal(a.read().length, 2); assert.match(a.dialog().message, /內容剛有變動。共 2 則/);
    a.dialog().onConfirm(); assert.equal(a.read().length, 0);
});

test("重寫等回應時改了原本那段：問過才換；沒改就直接換", async () => {
    for (const keep of [true, false]) {
        keys.clear();
        const a = await rig([line]); await a.settle(); const reply = wait(); a.mock.reply = () => reply.pending; a.act("重試"); await tick();
        a.act("編輯"); a.label("甲說的話").onChange({ target: { value: "剛改" } }); a.button("儲存").onClick();
        reply.finish("<scene>新句</scene>"); await a.settle();
        assert.match(a.read()[0].rawContent, /剛改/); assert.equal(a.dialog().cancelLabel, "留著改過的");
        if (keep) a.dialog().onCancel(); else a.dialog().onConfirm();
        await a.settle(); assert.equal(a.read().length, 1); assert.match(a.read()[0].rawContent, keep ? /剛改/ : /新句/);
    }
    keys.clear();
    const b = await rig([line]); await b.settle(); b.mock.reply = async () => "<scene>新句</scene>"; b.act("重試"); await b.settle();
    assert.ok(!b.dialog()); assert.match(b.read()[0].rawContent, /新句/);
});

test("空的歸檔章不能再送；只剩切景也不出現輸入欄；沒歸檔的照常能輸入", async () => {
    const a = await rig([], { archived: true }); await a.settle(); assert.ok(!a.cls("vn-input-field"));
    keys.clear();
    const b = await rig([line, '<scene bg="海"></scene>'], { archived: true }); await b.settle(); b.advance(); await b.settle();
    assert.ok(!b.cls("vn-input-field")); assert.equal(b.shown(), "是我");
    keys.clear();
    const c = await rig(); await c.settle(); assert.ok(c.cls("vn-input-field"));
});

test("等回應時歸檔：章末指向回應；歸檔途中離開就不再跳頁", async () => {
    const a = await rig(); await a.settle(); const reply = wait(); a.mock.reply = () => reply.pending; a.add("走");
    const sent = a.send(); await tick(); a.menu("歸檔章節"); const archiving = a.button("確認").onClick();
    a.label("返回").onClick(); a.clock(600); await archiving; reply.finish(line); await sent;
    assert.equal(a.chapter().endMessageId, a.read().at(-1).id); assert.equal(a.ends(), 0);
    keys.clear();
    const b = await rig([line]); await b.settle(); b.menu("歸檔章節"); const ok = b.button("確認").onClick(); b.clock(600); await ok; assert.equal(b.ends(), 1);
});

test("刪掉訊息後舊選項、背景、立繪不留著；回答過的選項重開不再出現", async () => {
    const a = await rig([`${photo}<options>"要"</options>`]); await a.settle();
    assert.equal(a.cls("vn-sprite").style.backgroundImage, "url(sprite-海)"); assert.equal(a.cls("vn-scene").style.backgroundImage, "url(scene-海)");
    a.act("刪除"); a.dialog().onConfirm(); a.label("關閉").onClick(); await a.settle();
    assert.ok(!a.button("要")); assert.deepEqual([a.cls("vn-scene").layerKey, a.cls("vn-sprite").layerKey], ["", ""]);
    keys.clear();
    const b = await rig([choice]); b.push('<scene>滿|"好"</scene>', "user"); await b.settle(); b.advance();
    assert.ok(b.button("再試一次")); assert.ok(!b.button("要"));
});

test("只排切景：拿掉就換回原本的景；送出時看得到寫作中", async () => {
    const a = await rig(); await a.settle(); a.menu("切換場景"); a.cls("vn-scene-picker-item").onClick(); await a.settle();
    assert.equal(a.cls("vn-scene").layerKey, "海|1");
    a.label("移除").onClick(); await a.settle(); assert.equal(a.cls("vn-scene").layerKey, "");
    a.menu("切換場景"); a.cls("vn-scene-picker-item").onClick(); await a.settle();
    const sent = a.send(); assert.ok(a.find(n => n.props.role === "status")); await sent;
});

test("刪節點後選中的不變；組字中的 Enter 不新增節點", async () => {
    const a = await rig(); a.vn.updateChapterBeats(a.sid, 0, ["前", "中", "後"].map(title => ({ id: title, title }))); a.vn.setActiveBeatIndex(a.sid, 0, 1);
    await a.settle(); a.menu("情節控制"); a.label("刪除節點").onClick(click); a.dialog().onConfirm();
    assert.equal(a.chapter().beats[a.chapter().activeBeatIndex].title, "中");
    a.cls("vn-beat-input").onChange({ target: { value: "末" } });
    a.cls("vn-beat-input").onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } }); assert.equal(a.chapter().beats.length, 2);
    a.cls("vn-beat-input").onKeyDown({ key: "Enter", nativeEvent: { isComposing: false } }); assert.equal(a.chapter().beats.length, 3);
});

test("清空後儲存：編輯框留著；同名時角色用角色的頭像；舊訊息照當時的署名", async () => {
    const a = await rig([line], { sameName: true }); await a.settle();
    assert.equal(a.cls("vn-name").children[0].props.src, "actor");
    a.act("編輯"); a.label("甲說的話").onChange({ target: { value: " " } });
    assert.equal(a.button("儲存").disabled, true); a.button("儲存").onClick(); assert.ok(a.label("甲說的話")); assert.equal(a.read()[0].rawContent, line);
    keys.clear();
    const b = await rig(); b.push('<scene>舊名|"信物"</scene>', "user"); await b.settle(); b.history();
    assert.equal(b.cls("vn-history-msg-role").children, "舊名");
});

test("回放從開頭的景開始，單獨的切景照樣換", async () => {
    const a = await rig([line, '<scene bg="海"></scene>', line]); await a.settle(); a.titled("回放").onClick(); a.button("確認").onClick(); await a.settle();
    assert.equal(a.cls("vn-scene").layerKey, ""); a.advance(); a.advance(); await a.settle(); assert.equal(a.cls("vn-scene").layerKey, "海|1");
});

test("打字：換句不互相覆蓋、表情不切半、首幕切景直接進正文、離開後不再排", async () => {
    const a = await rig(); await a.settle(); a.add("漫長的一段對話"); a.add("另一句"); a.mock.reply = async () => "<scene>雨</scene>"; await a.send(); await a.settle();
    a.clock(40); assert.equal(a.shown(), "雨");
    keys.clear();
    const b = await rig(); await b.settle(); b.add("看"); b.mock.reply = async () => '<scene bg="海"></scene><scene>😃雨</scene>'; await b.send(); await b.settle();
    assert.equal(b.shown(), "😃"); b.leave(); assert.ok(![...b.timers.values()].includes(40));
});

test("合成好之前離開、換幕、關掉自動語音就不播；留在原句照常播", async () => {
    for (const away of ["返回", "換幕", "不動"]) {
        keys.clear();
        const a = await rig([line]); await a.settle(); const voice = wait(); a.mock.voice = () => voice.pending; a.titled("合成語音").onClick(click);
        if (away === "返回") a.label("返回").onClick();
        if (away === "換幕") { a.advance(); a.add("換句"); await a.send(); await a.settle(); }
        voice.finish(new Blob(["a"])); await tick(); await tick();
        assert.equal(a.played.length, away === "不動" ? 1 : 0, away);
    }
    keys.clear();
    const b = await rig(); await b.settle(); b.menu("開啟語音"); const voice = wait(); b.mock.voice = () => voice.pending; b.add("你"); await b.send(); await b.settle();
    b.menu("關閉語音"); voice.finish(new Blob(["a"])); await tick(); await tick(); assert.equal(b.played.length, 0);
    keys.clear();
    const c = await rig([line]); await c.settle(); c.mock.voice = async () => null; c.titled("合成語音").onClick(click); await c.settle();
    assert.match(c.alerts[0], /沒有回傳聲音/);
});

test("自動播放在回顧、隱藏、回放確認時停住，關掉後照常前進", async () => {
    for (const title of ["回顧", "隱藏", "回放"]) {
        keys.clear();
        const a = await rig([line]); await a.settle(); a.titled("自動").onClick(); a.view(); a.titled(title).onClick(); a.view(); a.clock(2000);
        assert.ok(!a.cls("vn-input-field"), title);
    }
    keys.clear();
    const b = await rig([line]); await b.settle(); b.titled("自動").onClick(); b.view(); b.clock(2000); assert.ok(b.cls("vn-input-field"));
});

test("語音本文卡住也會超時；瀏覽器擋下播放會通知，自己按停不算", async () => {
    const timers = new Set<() => void>(); let signal!: AbortSignal; let blocked = 0; const body = wait();
    class Audio { setAttribute() {} removeAttribute() {} pause() {} load() {} async play() { throw new Error("禁止播放"); } }
    const tts = mountFile("lib/tts-service.ts", "synthesizeSpeech", {}, {
        window: { addEventListener() {} }, Audio,
        fetch: async (_: string, init: RequestInit) => { signal = init.signal!; return { ok: true, blob: () => body.pending }; },
        setTimeout: (run: () => void) => { timers.add(run); return run; }, clearTimeout: (run: () => void) => timers.delete(run),
    }).out as Any;
    const speech = tts.synthesizeSpeech("晚安", { provider: "OpenAI", apiKey: "stub" }); await tick();
    for (const run of timers) run(); assert.ok(signal.aborted);
    body.finish(new Blob(["a"])); await speech; assert.equal(timers.size, 0);
    await tts.playAudioBlobViaMediaElement(new Blob(["a"]), () => { blocked++; }).promise; assert.equal(blocked, 1);
    const stopped = tts.playAudioBlobViaMediaElement(new Blob(["a"]), () => { blocked++; }); stopped.abort(); await stopped.promise; await tick(); assert.equal(blocked, 1);
});

test("矮視窗、選項很多時對話框和選單自己捲", () => {
    const css = readFileSync("styles/vn.css", "utf8");
    assert.match(css, /\.vn-dialogue\[data-input\] \.vn-dialogue-inner \{[^}]*overflow-y: auto/);
    assert.match(css, /\.vn-menu \{[^}]*max-height:[^}]*overflow-y: auto/);
});

test("舊訊息分幕變了：以前合成的聲音照台詞對回去，不必再合成一次", () => {
    const tag = mountFile("components/vn/vn-player.tsx", "tagFramesWithMessage", { "@/lib/bilingual-text": bilingual }).out.tagFramesWithMessage as Any;
    const audio = (text: string) => ({ audioDataUrl: `data:${text}`, synthesizedFromText: text, updatedAt: "" });
    // 以前幕外的「他推開門。」不算一幕，「走吧。」記在 0
    const message = { id: "m", role: "assistant", createdAt: "", rawContent: '<content>他推開門。<scene>甲|"走吧。"</scene><scene>甲|"Hi.|嗨。"</scene></content>', frameAudio: { 0: audio("走吧。"), 1: audio("Hi.") } };
    const frames = tag(parser.parseVnResponse(message.rawContent).frames, message);
    assert.deepEqual(frames.map((f: Any) => f.voiceAudio?.synthesizedFromText), [undefined, "走吧。", "Hi."]);
});
