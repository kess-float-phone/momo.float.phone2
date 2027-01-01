// 劇情查錯：整頁真的跑（沒有 DOM，模型用假的，存檔、聊天、解析都是真的）——草稿不跑到別人那裡、內心不傳出去、續寫不刪剛聊的、離開再回來
import { replaceStoryAccents } from "../../lib/story-accent";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as characters from "../../lib/character-storage";
import * as chat from "../../lib/chat-storage";
import { flattenCompletionResult } from "../../lib/chat-engine";
import * as lines from "../../lib/chat-line-notes";
import { clipText } from "../../lib/clip-text";
import * as runs from "../../lib/generation-runs";
import { groupVoiceQuotes } from "../../lib/story-voice-groups";
import { quoteVoiceEmotions } from "../../lib/voice-emotion";
import { isQuotedReference } from "../../lib/quoted-speech";
import { userPronouns } from "../../lib/user-pronouns";
import { groupSpeakBlock } from "../../lib/group-admin";
import * as kv from "../../lib/kv-db";
import * as cuts from "../../lib/llm-cut";
import { parseAIResponse } from "../../lib/rich-message-parser";
import * as settings from "../../lib/settings-storage";
import * as assembler from "../../lib/short-term-assembler";
import * as failure from "../../lib/story-failure";
import * as file from "../../lib/story-file";
import * as phone from "../../lib/story-phone-group";
import * as replyFailure from "../../lib/reply-failure";
import { formatFailureLine } from "../../lib/usage-log";
import * as scripts from "../../lib/story-scripts";
import * as shelf from "../../lib/story-shelf";
import * as story from "../../lib/story-storage";
import * as world from "../../lib/story-world";
import * as drafts from "../../lib/use-page-draft";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";

const APP = "components/story/story-app-base.tsx";
const tick = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const written = { rawText: "回覆", renderedText: "回覆", storySummary: "", regexSignature: "r", parserVersion: 10 };
type Node = { type: unknown; props: Record<string, any> };

async function open(over: { /** 平常打開：先到書架 */ shelf?: boolean; reply?: () => Promise<unknown>; say?: string; hydrated?: () => boolean; before?: ["user" | "assistant" | "system", string][] } = {}) {
    const { id: a } = newChar();
    const base = characters.loadCharacters()[0], b = `${a}b`;
    characters.saveCharacters([{ ...base, name: "阿澈" }, { ...base, id: b, name: "許和" }]);
    chat.saveChatSessions([{ id: `${a}s`, contactId: a, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }, { id: `${b}s`, contactId: b, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
    const s = story.createOrGetStorySession(a);
    for (const who of [s, story.createOrGetStorySession(b)]) story.updateStorySession(who.id, { settings: { floatingPhoneEnabled: true } as never });
    for (const [role, rawContent] of over.before ?? []) story.pushStoryMessage({ sessionId: s.id, role, rawContent, renderedContent: rawContent, regexSignature: "r", parserVersion: 10 });
    kv.kvSet("story-last-active-character-id", a); kv.kvSet("story-last-active-target-v1", JSON.stringify({ ownerType: "single", ownerId: a }));
    const env = { calls: [] as unknown[][], reply: over.reply ?? (async () => written), say: over.say ?? "好的。", exports: [] as Blob[], read: [] as string[], counted: [] as string[], wait: Promise.resolve(), hydrated: over.hydrated ?? (() => true) };
    const page = new EventTarget();
    Object.assign(page, { innerWidth: 390, innerHeight: 844, setTimeout, clearTimeout });
    const ui = mountFile(APP, "StoryApp", {
        "@/lib/story-storage": { ...story, hydrateStoryStorage: async () => {}, isStoryHydrated: () => env.hydrated(), storyJustLaunched: () => !over.shelf },
        "@/lib/story-shelf": shelf, "@/lib/story-scripts": scripts, "@/lib/story-phone-group": phone, "@/lib/reply-failure": replyFailure, "@/lib/usage-log": { formatFailureLine }, "@/components/ui/regenerate-button": { RegenerateButton: "Regenerate" }, "@/components/chat/chat-notice-line": { ChatNoticeLine: "Notice" }, "@/lib/story-failure": failure, "@/lib/story-file": file, "@/lib/character-storage": characters, "@/lib/chat-storage": { ...chat, hydrateChatStorage: async () => {}, markChatSessionRead: (id: string) => { env.read.push(id); } }, "@/lib/kv-db": kv, "@/lib/settings-storage": settings,
        "@/lib/character-view": { visibleCharacters: () => characters.loadCharacters(), visibleIdIn: (_: string, id: string) => id, allHiddenIn: () => false }, "@/components/ui/use-character-view": { useVisibleCharacters: () => characters.loadCharacters() },
        "@/lib/llm-cut": cuts, "@/lib/rich-message-parser": { parseAIResponse }, "@/lib/chat-line-notes": lines, "@/lib/short-term-assembler": assembler, "@/lib/group-admin": { groupSpeakBlock }, "@/lib/generation-runs": { ...runs, claimAcrossTabs: async () => () => {} },
        "@/lib/story-engine": { getStoryRenderSignature: () => ({ regexSignature: "r", parserVersion: 10, regexes: [] }), rebuildStorySessionRenderCache: (_: string, id: string) => story.loadStoryMessages(id), generateStoryCompletion: (...args: unknown[]) => { env.calls.push(args); return env.reply(); } },
        "@/lib/chat-engine": { generateChatCompletion: async () => { await env.wait; return { parts: [{ text: env.say }] }; }, flattenCompletionResult }, "@/lib/generation-journal": { beginGenerationJournal: () => ({ end() {} }), takeRecoveredInput: () => null },
        "@/lib/memory-storage": { incrementEventCounter: (id: string) => { env.counted.push(id); } }, "@/lib/memory-summarizer": { maybeRunSummarization: async () => {} }, "@/lib/download-utils": { downloadFile: async (blob: Blob) => { env.exports.push(blob); } }, "@/lib/use-page-draft": drafts, "@/lib/user-pronouns": { userPronouns },
    }, { window: page, document: page, requestAnimationFrame: () => 0 });
    const draw = (): Node[] => ui.render({ onClose() {} });
    draw(); await tick(); draw();
    const find = (match: (n: Node) => boolean) => draw().find(match)?.props;
    const label = (text: string) => find(n => n.props["aria-label"] === text);
    const button = (text: string) => find(n => n.type === "button" && n.props.children === text);
    const composer = () => find(n => n.props.draftKey !== undefined)!;
    const input = () => find(n => n.type === "textarea" && n.props.rows === 1)!;
    return { a, b, s, env, ui, draw, find, label, button, composer, input,
        rows: (id = s.id) => story.loadStoryMessages(id).map(m => m.rawContent),
        phone: () => label("開啟懸浮小手機")!.onClick(), type: (value: string) => input().onChange({ target: { value } }), send: () => label("傳送訊息")!.onClick(),
        settings: () => { label("更多")!.onClick(); button("劇情設定")!.onClick(); return find(n => Boolean(n.props.onBranchCreate))!; },
        /** 書架那一頁拿到的東西；沒開著就是 undefined */
        shelf: () => find(n => Boolean(n.props.onStartBlank)),
        /** 回書架換一個人 */
        change: (id: string) => { label("返回書架")!.onClick(); const s = find(n => Boolean(n.props.onStartBlank))!; s.onStartBlank(s.casts.find((c: any) => c.ownerId === id), { independent: false, opening: false }); } };
}
const texts = (sessionId: string) => chat.loadChatMessages(sessionId).map(m => [m.role, m.content] as const);

test("小手機的草稿跟著對象走；選字的 Enter 不送；連按兩下只送一則", async () => {
    const h = await open();
    h.phone(); h.type("只想告訴他的事"); h.find(n => n.props.className === "story-mini-phone-overlay")!.onClick();
    h.change(h.b);
    h.phone();
    assert.equal(h.input().value, "");
    h.change(h.a); h.phone();
    assert.equal(h.input().value, "只想告訴他的事");
    h.input().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true }, preventDefault() {} }); await tick();
    assert.deepEqual(texts(`${h.a}s`), []);
    const send = h.label("傳送訊息")!.onClick; send(); send(); await tick();
    assert.deepEqual(texts(`${h.a}s`), [["user", "只想告訴他的事"], ["assistant", "好的。"]]);
    assert.equal(h.input().value, "");
    h.ui.leave();
});

test("小手機沒回成：那句下面有原因和重新生成；按了只再要一次回覆，她那句不多一則", async () => {
    const h = await open({ say: "在" });
    let asked = 0; h.env.wait = Promise.reject(new Error("API Error 429"));
    h.phone(); h.type("在嗎"); h.send(); await tick();
    assert.equal(texts(`${h.a}s`).length, 2); assert.match(texts(`${h.a}s`)[1][1], /^⚠️ 回覆失敗：/);
    const again = () => h.find(n => n.type === "Notice")!;
    again().onRedo(); await tick(); assert.equal(texts(`${h.a}s`).length, 2, "又沒成也只有一行");
    h.env.wait = Promise.resolve().then(() => { asked += 1; });
    const press = again().onRedo; press(); press(); await tick();
    assert.equal(asked, 1);
    assert.deepEqual(texts(`${h.a}s`), [["user", "在嗎"], ["assistant", "在"]]);
    assert.ok(!h.find(n => n.type === "Notice"));
    assert.ok(h.rows().some(text => text.includes("在嗎") && text.includes("阿澈：在")));
    h.ui.leave();
});

test("小手機聊完接回劇情：每一句記得是聊天室的哪一則；送出時才讀聊天，剛收回的不帶", async () => {
    const h = await open({ say: "好的。" });
    h.phone(); h.type("在嗎"); h.send(); await tick();
    const rows = chat.loadChatMessages(`${h.a}s`).filter(m => m.role !== "system"), saved = story.loadStoryMessages(h.s.id).at(-1)!;
    assert.deepEqual(saved.phone, { sessionId: `${h.a}s`, lines: rows.map((m, i) => ({ id: m.id, content: m.content, text: saved.rawContent.split("\n")[i + 1] })) });
    chat.retractChatMessage(rows[0].id);
    h.composer().onSend("走吧"); await tick();
    const context = (h.env.calls.at(-1)![2] as { floatingChatContext: string }).floatingChatContext;
    assert.match(context, /好的/); assert.doesNotMatch(context, /在嗎/);
    h.ui.leave();
});

test("他只在心裡想：不當成傳來的訊息，想的留在內心欄，劇情裡也不出現", async () => {
    const h = await open({ say: "[內心]千萬別讓她知道[/內心]" });
    h.phone(); h.type("在嗎"); h.send(); await tick();
    const reply = chat.loadChatMessages(`${h.a}s`).find(m => m.role === "assistant")!;
    assert.deepEqual([reply.content, reply.innerMonologue], ["", "千萬別讓她知道"]);
    assert.ok(h.rows().every(text => !text.includes("千萬別讓她知道")));
    h.ui.leave();
});

test("小手機先關掉、他後來才回：紅點留著；開著看到的照樣算讀過", async () => {
    for (const close of [true, false]) {
        const h = await open();
        let go!: () => void; h.env.wait = new Promise(resolve => { go = resolve; });
        h.phone(); h.type("等一下"); h.send(); await tick();
        if (close) { h.find(n => n.props.className === "story-mini-phone-overlay")!.onClick(); h.draw(); }
        go(); await tick();
        assert.equal(h.env.read.length, close ? 0 : 1);
        h.ui.leave();
    }
});

test("續寫：剛在小手機聊的留著、也帶進這一次；中間的失敗訊息照樣收掉", async () => {
    const h = await open({ before: [["assistant", "上一段"], ["system", "【線上聊天 · 16:00】\n我：新約定"], ["system", "服務端錯誤"]] });
    h.composer().onContinue(); await tick();
    assert.deepEqual(h.rows(), ["上一段", "【線上聊天 · 16:00】\n我：新約定", "回覆"]);
    assert.ok((h.env.calls[0][1] as { rawContent: string }[]).some(m => m.rawContent.includes("新約定")));
    h.composer().onContinue(); await tick();
    assert.deepEqual(h.rows().slice(-2), ["回覆", "回覆"]);
    h.ui.leave();
});

test("離開再回來還在寫：不收新的、字留著；寫完就能送", async () => {
    let finish!: (v: unknown) => void;
    const h = await open({ reply: () => new Promise(resolve => { finish = resolve; }) });
    assert.equal(h.composer().onSend("上句"), true); await tick();
    assert.deepEqual([h.composer().isGenerating, h.composer().onSend("第二句")], [true, false]);
    h.ui.leave();
    const generating = localFn(APP, { has: "activeStoryGenerationRuns.keys()", inner: true }, { activeStoryGenerationRuns: new Map([["x", {}]]) })();
    assert.deepEqual([...generating], ["x"]);
    finish(written); await tick();
    assert.deepEqual(h.rows(), ["上句", "回覆"]);
    let draft = "第二句";
    const submit = (accept: boolean) => localFn(APP, "submit", { isGenerating: false, onStop() {}, draft, setDraft: (v: string) => { draft = v; }, requestAnimationFrame() {}, onSend: () => accept })();
    submit(false); assert.equal(draft, "第二句");
    submit(true); assert.equal(draft, "");
});

test("寫的時候分線被刪掉：不寫回孤立的一段", async () => {
    let finish!: (v: unknown) => void;
    const h = await open({ reply: () => new Promise(resolve => { finish = resolve; }) });
    const set = h.settings(); set.onBranchCreate({ name: "海上", inheritRecentMemory: true, independentStory: false }); set.onClose();
    const branch = h.composer().draftKey as string;
    h.composer().onSend("海鷗"); await tick();
    h.settings().onBranchDelete([branch]); finish(written); await tick();
    assert.deepEqual(h.rows(branch), []);
    h.ui.leave();
});

test("RY76 等他寫的時候刪掉那一句：還沒寫完就取消，寫好的留著；刪別段照樣寫完", async () => {
    for (const cause of [true, false]) {
        let finish = (_: unknown) => {};
        const h = await open({ before: [["user", "早"], ["assistant", "早安"]], reply: () => new Promise(resolve => { finish = resolve; }) });
        h.composer().onSend("要刪的"); await tick(); h.draw();
        const signal = (h.env.calls[0][2] as { signal: AbortSignal }).signal;
        const index = h.rows().indexOf(cause ? "要刪的" : "早");
        const press = h.draw().filter(n => n.props.onPointerCancel)[index].props;
        press.onPointerDown({ pointerType: "touch", clientX: 9, clientY: 9, target: { closest: () => null } });
        await new Promise(resolve => setTimeout(resolve, 520));
        h.button("刪除")!.onClick(); h.find(n => n.props.onConfirm && n.props.variant === "danger")!.onConfirm(); await tick(); h.draw();
        assert.equal(signal.aborted, cause);
        finish(written); await tick();
        assert.deepEqual(h.rows(), cause ? ["早", "早安"] : ["早安", "要刪的", "回覆"]);
    }
});

test("RX16 小手機還在等的時候分線被刪掉：私聊照存，刪掉的分線不多一筆", async () => {
    const h = await open();
    let go!: () => void; h.env.wait = new Promise(resolve => { go = resolve; });
    const set = h.settings(); set.onBranchCreate({ name: "海上", inheritRecentMemory: true, independentStory: false }); set.onClose();
    const branch = h.composer().draftKey as string;
    story.updateStorySession(branch, { settings: { floatingPhoneEnabled: true } as never }); h.draw();
    h.phone(); h.type("晚到的信"); h.send(); await tick();
    h.find(n => n.props.className === "story-mini-phone-overlay")!.onClick(); h.draw();
    h.settings().onBranchDelete([branch]); go(); await tick();
    assert.deepEqual(h.rows(branch), []); assert.equal(texts(`${h.a}s`).length, 2);
    h.ui.leave();
});

test("自動開場沒寫成：按續寫照原本的邀請再開；重開不會自己再送", async () => {
    const h = await open({ reply: async () => { throw new Error("連線斷了"); } });
    const line = "在操場的欄杆邊等我";
    story.updateStorySession(h.s.id, { autoStartPrompt: line }); h.draw(); await tick();
    assert.equal(h.env.calls.length, 1);
    h.draw(); await tick();
    assert.equal(h.env.calls.length, 1);
    assert.equal(story.loadStorySessions().find(s => s.id === h.s.id)?.autoStartPrompt, undefined);
    h.env.reply = async () => written;
    h.composer().onContinue(); await tick();
    assert.ok((h.env.calls[1][1] as { rawContent: string }[]).some(m => m.rawContent === line));
    assert.equal(h.rows().at(-1), "回覆");
    assert.equal(story.loadStorySessions().find(s => s.id === h.s.id)?.autoStartRetry, undefined);
    h.ui.leave();
});

test("失敗後按「重新生成」：開場照原本的再開、她送的用原句、接著寫照樣接；失敗訊息收掉，不多一則「繼續」", async () => {
    const fail = async () => { throw new Error("請求太密"); };
    // 開場
    const h = await open({ reply: fail });
    const line = "在操場的欄杆邊等我";
    story.updateStorySession(h.s.id, { autoStartPrompt: line }); h.draw(); await tick();
    assert.deepEqual(h.rows(), ["請求太密"]);
    assert.ok(JSON.stringify(h.draw().map(n => n.props.children)).includes("還沒寫成"));
    assert.equal(h.composer().canAutoRead, false);
    h.button("重新生成")!.onClick(); await tick();
    assert.deepEqual(h.rows(), ["請求太密"], "又失敗也只留一則");
    let finish!: (v: unknown) => void;
    h.env.reply = () => new Promise(resolve => { finish = resolve; });
    h.button("重新生成")!.onClick(); await tick();
    assert.equal(h.button("重新生成"), undefined, "寫的時候按不到第二次");
    finish(written); await tick();
    assert.equal(h.env.calls.length, 3);
    assert.ok((h.env.calls[2][1] as { rawContent: string }[]).some(m => m.rawContent === line));
    assert.deepEqual(h.rows(), ["回覆"]);
    assert.equal(h.button("重新生成"), undefined);
    // 她送出後失敗
    h.env.reply = fail; h.composer().onSend("我走過去"); await tick();
    assert.deepEqual(h.rows(), ["回覆", "我走過去", "請求太密"]);
    h.env.reply = async () => written; h.button("重新生成")!.onClick(); await tick();
    assert.deepEqual(h.rows(), ["回覆", "我走過去", "回覆"]);
    // 接著寫失敗
    h.env.reply = fail; h.composer().onContinue(); await tick();
    assert.deepEqual(h.rows(), ["回覆", "我走過去", "回覆", "請求太密"]);
    h.env.reply = async () => written; h.button("重新生成")!.onClick(); await tick();
    assert.deepEqual(h.rows(), ["回覆", "我走過去", "回覆", "回覆"]);
    h.ui.leave();
});

test("失敗後改送別句：舊的失敗訊息不留在中間", async () => {
    const h = await open({ reply: async () => { throw new Error("請求太密"); } });
    h.composer().onSend("我停下來"); await tick();
    assert.deepEqual(h.rows(), ["我停下來", "請求太密"]);
    h.env.reply = async () => written; h.composer().onSend("算了，走吧"); await tick();
    assert.deepEqual(h.rows(), ["我停下來", "算了，走吧", "回覆"]);
    h.ui.leave();
});

test("重開之後照樣按得到重新生成；以前留下、分不出要做什麼的不放", () => {
    const row = (id: string, role: "user" | "assistant" | "system", rawContent = id, retry?: object) => ({ id, role, rawContent, ...(retry ? { retry } : {}) }) as never;
    const again = { msgId: "a", keepSelf: false, resumeCut: false };
    assert.deepEqual(failure.storyRetryPlan([row("a", "assistant"), row("e", "system", "錯", again)]), again);
    assert.equal(failure.storyRetryPlan([row("e", "system", "錯", again)]), null, "那段已經刪掉");
    assert.deepEqual(failure.storyRetryPlan([row("e", "system")], "開場"), { auto: true });
    assert.equal(failure.storyRetryPlan([row("e", "system")]), null);
    assert.equal(failure.storyRetryPlan([row("a", "assistant"), row("e", "system")]), null);
    const phoneRow = row("p", "system", "【線上聊天 · 12/25】\n我：嗨");
    assert.deepEqual(failure.withoutTrailingFailures([row("a", "assistant"), phoneRow, row("e", "system")]), [row("a", "assistant"), phoneRow]);
});

test("讀不出來：停在提示、按了再讀；平常不出現提示", async () => {
    let ok = false;
    const h = await open({ hydrated: () => ok });
    const failed = () => h.draw().some(n => n.props.role === "alert" && JSON.stringify(n.props.children).includes("沒讀出來"));
    assert.equal(failed(), true);
    ok = true; h.button("再試一次")!.onClick(); h.draw(); await tick();
    assert.deepEqual([failed(), Boolean(h.composer())], [false, true]);
    h.ui.leave();
    const usual = await open();
    assert.equal(usual.draw().some(n => n.props.role === "alert"), false);
    usual.ui.leave();
});

test("換書頁顏色不清掉還沒套用的樣式；空白不存、留在編輯；匯出不帶思考", async () => {
    const h = await open({ before: [["assistant", "<!--RHR-FOLD:think-->\n秘密的構思\n<!--/RHR-FOLD-->\n\n正文\n<think>沒收尾的構思"]] });
    h.label("頁面樣式")!.onClick();
    const box = () => h.find(n => n.props.className === "story-css-box")!;
    box().onChange({ target: { value: ".story-bubble {}" } });
    h.find(n => /^切換到.+主題$/.test(n.props["aria-label"] ?? "") && !n.props["aria-pressed"])!.onClick();
    assert.equal(box().value, ".story-bubble {}");
    h.settings().onExportSession(h.s.id); await tick();
    const text = await h.env.exports[0].text();
    assert.match(text, /正文/);
    assert.doesNotMatch(text, /構思/);
    h.ui.leave();
    const notices: string[] = []; let editing = true;
    const save = (draft: string) => localFn(APP, "handleStoryEditSave", { editingDraftRef: { current: draft }, editingMessageId: "m", showVoiceNotice: (t: string) => notices.push(t), setEditingMessageId: () => { editing = false; }, setEditingContent() {}, setMessages() {}, setStorageVersion() {}, editStoryMessage() {}, getStoryRenderSignature: () => ({ regexes: [] }), activeCharacterId: "a" })();
    save(" \n"); assert.deepEqual([editing, notices.length], [true, 1]);
    save("新的"); assert.deepEqual([editing, notices.length], [false, 1]);
});

test("同一本劇本刪掉第一次的再開：名字不撞；快捷符號的游標不切進表情", async () => {
    const h = await open(), names = () => story.loadStorySessionsForOwner("single", h.a).filter(s => s.script).map(s => s.branchName);
    const start = async () => { if (!h.shelf()) h.label("返回書架")!.onClick(); const s = h.shelf()!; s.onStartScript({ bookId: "second-chance", answers: {}, pace: "normal" }, s.casts.find((c: any) => c.ownerId === h.a)); h.draw(); await tick(); };
    await start(); await start();
    story.deleteStorySessions([story.loadStorySessionsForOwner("single", h.a).find(s => s.script)!.id]);
    await start();
    assert.equal(new Set(names()).size, 2);
    h.ui.leave();
    const middle = localFn(APP, "storyMiddleOf");
    assert.deepEqual(["🙂", "也", "「」", "（）", "👩‍👧"].map(s => middle(s)), [2, 1, 1, 1, 5]);
});

// ── 書架 ──
test("打開先到書架：不開新的一本、不送出；按了才進去，返回先回書架，書架再返回才關", async () => {
    const h = await open({ shelf: true, before: [["assistant", "他把傘收起來。「走吧，雨停了。」"]] }), count = () => story.loadStorySessions().length;
    story.updateStorySession(h.s.id, { autoStartPrompt: "去接她" });
    const before = JSON.stringify(story.loadStorySessions()), books = h.shelf()!.books as { cast: { name: string }; chapter: number }[];
    assert.deepEqual(books.map(b => [b.cast.name, b.chapter]), [["阿澈", 1]]);
    h.draw(); await tick(); assert.deepEqual([h.env.calls.length, h.composer(), JSON.stringify(story.loadStorySessions())], [0, undefined, before]);
    story.updateStorySession(h.s.id, { autoStartPrompt: undefined });
    h.shelf()!.onOpen(h.shelf()!.books[0]); assert.equal(h.composer().draftKey, h.s.id); assert.equal(h.shelf(), undefined);
    const n = count(); h.label("返回書架")!.onClick(); assert.ok(h.shelf()); assert.equal(count(), n);
    h.label("更多"); h.shelf()!.onClose(); h.ui.leave();
});

test("寫到一半回書架：不中斷，書架標撰寫中；寫完存在那一本；讀的那一本沒被拆掉", async () => {
    let finish!: (v: unknown) => void;
    const h = await open({ reply: () => new Promise(resolve => { finish = resolve; }) });
    h.composer().onSend("走吧"); await tick(); h.label("返回書架")!.onClick();
    assert.ok(h.shelf()!.generating.has(h.s.id)); assert.equal(h.composer().draftKey, h.s.id);
    finish(written); await tick(); assert.deepEqual(h.rows(), ["走吧", "回覆"]); assert.equal(h.shelf()!.generating.has(h.s.id), false);
    h.ui.leave();
});

test("從聊天的邀請過來：直接進那一本，不停在書架", async () => {
    const h = await open(); assert.equal(h.shelf(), undefined); assert.equal(h.composer().draftKey, h.s.id); h.ui.leave();
});

test("開新的：第一次跟他寫就用主線；寫過的另開一章；獨立分線、讓他先開場都照選的；別本不動", async () => {
    const h = await open({ shelf: true, before: [["assistant", "舊的一段"]] }), of = (id: string) => story.loadStorySessionsForOwner("single", id);
    const go = async (id: string, options: object) => { if (!h.shelf()) h.label("返回書架")!.onClick(); const s = h.shelf()!; s.onStartBlank(s.casts.find((c: any) => c.ownerId === id), options); h.draw(); await tick(); return h.composer().draftKey as string; };
    const old = JSON.stringify(of(h.a)[0]);
    assert.equal(await go(h.b, { independent: false, opening: false }), of(h.b)[0].id); assert.equal(of(h.b).length, 1); assert.equal(h.env.calls.length, 0);
    const alone = await go(h.a, { independent: true, opening: false }); assert.equal(of(h.a).find(s => s.id === alone)!.independentStory, true); assert.equal(h.env.calls.length, 0); assert.deepEqual(h.rows(alone), []);
    const opened = await go(h.a, { independent: false, opening: true }); assert.equal(of(h.a).find(s => s.id === opened)!.inheritRecentMemory, true); assert.equal(h.env.calls.length, 1); assert.deepEqual(h.rows(opened), ["回覆"]);
    assert.equal(JSON.stringify(of(h.a)[0]), old);
    h.ui.leave();
});

test("⋯ 只剩這一本的；目錄能換一本；刪掉多人組回書架", async () => {
    const h = await open(); h.label("更多")!.onClick();
    assert.deepEqual(h.draw().filter(n => n.props.role === "menuitem").map(n => n.props.children), ["故事檔案", "劇情設定"]); h.button("故事檔案")!.onClick();
    h.composer().onOpenCatalog(); h.find(n => n.props.view === "catalog")!.onShelf(); assert.ok(h.shelf());
    const made = h.shelf()!.onCreateGroup([h.a, h.b], "週末小隊"); h.shelf()!.onStartBlank(made, { independent: false, opening: false });
    assert.equal(h.find(n => n.props.draftKey !== undefined)!.draftKey, story.loadStorySessionsForOwner("group", made.ownerId)[0].id);
    h.composer().onOpenCatalog(); h.find(n => n.props.view === "catalog")!.onGroupDelete(made.ownerId);
    assert.ok(h.shelf()); assert.equal(h.composer(), undefined); assert.equal(story.loadStoryGroups().some(g => g.id === made.ownerId), false);
    h.ui.leave();
});

test("第一個故事是劇本：標題是第一章，匯出的目錄沒有空的主線；主線寫過的還是第二章", async () => {
    for (const [before, title, listed] of [[[] as ["user" | "assistant", string][], "第一章", false], [[["assistant", "舊的一段"]], "第二章", true]] as [["user" | "assistant", string][], string, boolean][]) {
        const h = await open({ shelf: true, before }), s = h.shelf()!;
        s.onStartBlank(s.casts.find((c: any) => c.ownerId === h.a), { independent: true, opening: false }); h.draw(); await tick();
        assert.equal(h.draw().find(n => n.props.className === "story-meta-chapter")!.props.children, title);
        const blobs: Blob[] = [], real = globalThis.Blob; globalThis.Blob = class extends real { constructor(parts?: BlobPart[], options?: BlobPropertyBag) { super(parts, options); blobs.push(this); } } as typeof Blob;
        try { h.composer().onOpenCatalog(); h.find(n => n.props.view === "catalog")!.onExportAll(); } finally { globalThis.Blob = real; }
        assert.equal((await blobs[0].text()).includes("目錄\n主線"), listed);
        h.ui.leave();
    }
});

// ── 其他頁 ──
test("故事檔案的待核對：關掉劇透時【秘密】也藏；改到一半按鎖住，鎖的是改好的", () => {
    let edits: world.StoryWorldEdit[] = [];
    const ops = world.parseStoryWorldOps("【秘密】｜我準備離開\n場景｜地點｜機場", [], () => `w${Math.random()}`);
    const page = (hideSpoilers: boolean) => {
        const props = { messages: [{ id: "m", role: "assistant", rawContent: "正文", worldOps: ops, createdAt: "2026-01-01T00:00:00.000Z" }], session: { worldOn: true, worldEdits: edits }, hideSpoilers, onWorld: (x: { worldEdits: world.StoryWorldEdit[] }) => { edits = x.worldEdits; } };
        const slots: unknown[] = []; let at = 0;
        const jsx = (type: unknown, p: object) => ({ type, props: p });
        const fn = localFn("components/story/story-script-pages.tsx", "WorldPage", { ...world, GrowField: "field", Icon: "icon", PEN: "", LOCK: "", useMemo: (make: () => unknown) => make(), useState: (v: unknown) => { const i = at++; if (!(i in slots)) slots[i] = v; return [slots[i], (x: unknown) => { slots[i] = x; }]; }, worldRow: (item: world.StoryWorldItem) => ({ text: item.text, note: "" }), exports: {}, require: () => ({ jsx, jsxs: jsx, Fragment: "f" }) });
        const flat = (t: any): Node[] => Array.isArray(t) ? t.flatMap(flat) : t?.props ? [t, ...flat(t.props.children)] : [];
        return () => { at = 0; return flat(fn(props)); };
    };
    const seen = (hide: boolean) => JSON.stringify(page(hide)().map(n => n.props.children)).includes("我準備離開");
    assert.deepEqual([seen(true), seen(false)], [false, true]);
    const draw = page(true);
    draw().find(n => n.type === "button" && JSON.stringify(n.props.children ?? "").includes("機場"))!.props.onClick();
    draw().filter(n => n.type === "field").at(-1)!.props.onChange("車站");
    draw().find(n => n.props.children === "鎖住")!.props.onClick();
    assert.deepEqual(edits.map(e => [e.text, e.locked, e.mine]), [["車站", true, true]]);
});

test("字型：只認最後選的、不蓋掉別的設定、讀不出來會說；頭像恢復預設後舊的不再套上", async () => {
    const files: { result?: string; onload?: () => void; onerror?: () => void }[] = [], sets: object[] = [], alerts: string[] = [];
    class Reader { constructor() { files.push(this as never); } readAsDataURL() {} }
    const read = localFn("components/story/story-settings-page.tsx", "readCustomFont", { FileReader: Reader, window: { alert: (t: string) => alerts.push(t) }, fontPickRef: { current: 0 }, setFontUrlDraft() {}, props: { uiPrefs: { voiceEnabled: false }, onUiPrefsChange: (x: object) => sets.push(x) } });
    for (const name of ["a.ttf", "b.ttf"]) read({ name, size: 1, type: "font/ttf" });
    files[1].result = files[0].result = "data:x"; files[1].onload!(); files[0].onload!();
    assert.deepEqual(sets.map(x => Object.keys(x).sort()), [["customFontDataUrl", "customFontName", "customFontUrl"]]);
    assert.equal(alerts.length, 0);
    read({ name: "c.ttf", size: 1, type: "font/ttf" }); files[2].onerror!();
    assert.equal(alerts.length, 1);
    let finish!: (v: string) => void; const avatars: unknown[] = [], ref = { current: 0 };
    const change = localFn("components/story/story-pagination-manager.tsx", "changeStoryAvatar", { mainSession: { id: "s" }, avatarPickRef: ref, fileToUserAvatarDataUrl: () => new Promise(r => { finish = r; }), window: { alert() {} }, props: { onSessionUpdate: (_: string, x: { storyAvatar: unknown }) => avatars.push(x.storyAvatar) } });
    const slow = change({}); ref.current += 1; finish("舊圖"); await slow;
    assert.deepEqual(avatars, []);
    const usual = change({}); finish("新圖"); await usual;
    assert.deepEqual(avatars, ["新圖"]);
    assert.equal(clipText(`${"字".repeat(39)}😀`, 40), "字".repeat(39));
});

test("書頁：標籤裡、強調裡、場景裡的對白都看得到，錢號和半個表情不出錯；一般對白照舊", async () => {
    const { marked } = await import("marked");
    const html = (content: string, voice = true) => {
        const render = localFn("components/ui/story-html-renderer.tsx", "MarkdownSegment", {
            groupVoiceQuotes, quoteVoiceEmotions, replaceStoryAccents, isQuotedReference,
            useMemo: (make: () => unknown) => make(), useRef: () => ({ current: null }), useEffect() {}, useLayoutEffect() {}, marked, isSafeTag: (tag: string) => /^(?:div|p|b|em|span|small|aside|br)$/i.test(tag), scopeStyles: (x: string) => x, markStyledTags: (x: string) => x,
            escapeHtmlAttribute: (x: string) => x.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"), encodeSpoken: localFn("components/ui/story-html-renderer.tsx", "encodeSpoken"), parseLegacyStoryVoiceMarker: (text: string) => ({ text }),
            exports: {}, require: () => ({ jsx: (_: unknown, p: object) => p, jsxs: (_: unknown, p: object) => p }),
        });
        return JSON.stringify(render({ content, scopeClass: "s", ...(voice ? { voiceIdPrefix: "v" } : {}) }));
    };
    for (const voice of [true, false]) {
        for (const text of ["<story_card>「晚安」</story_card>", "~「不要走」~", "【「春」咖啡店】", "「共 $$100」", "他說「早」。"]) {
            const out = html(text, voice);
            assert.doesNotMatch(out, /PLACEHOLDER/, text);
            assert.ok(out.includes(text.match(/「([^」]+)」/)![1]), text);
        }
    }
    assert.doesNotMatch(html("【「春」咖啡店】"), /story-voice-play/);
    assert.match(html("他說「早」。"), /story-voice-play/);
    assert.match(html("「壞\uD83D字」"), /story-voice-segment/);
});

test("RY75 第一次斷線、按重新生成才成功：跟一次就成功的一樣算進整理；重寫已經有的那段不重算", async () => {
    let fail = true;
    const h = await open({ reply: async () => { if (fail) throw new Error("斷線"); return written; } });
    h.composer().onSend("早"); await tick(); assert.deepEqual(h.env.counted, []);
    fail = false;
    const retry = h.draw().find(n => n.type === "Regenerate" || (n.type === "button" && n.props.children === "重新生成"))!.props.onClick; retry(); await tick();
    assert.deepEqual(h.rows(), ["早", "回覆"]); assert.deepEqual(h.env.counted, [h.a, h.a]);
    h.ui.leave();
});

test("RX15 群組小手機：等的時候切去看另一群，先前那群的回覆不算看過", () => {
    const seen = (showing: string, from: string) => localFn(APP, { expr: "floatingPhoneOpenRef.current && mountedRef.current && (" }, { floatingPhoneOpenRef: { current: true }, mountedRef: { current: true }, floatingShownIdRef: { current: showing }, chatSession: { id: from } })();
    assert.equal(seen("二", "一"), false); assert.equal(seen("一", "一"), true);
});

test("VN174 劇情語音被瀏覽器擋下：說一聲，這句不算播過；正常播完的照舊", async () => {
    const run = async (blocked: boolean) => {
        const notices: string[] = [];
        const play = localFn(APP, { has: "playAudioBlobViaMediaElement(", inner: true }, {
            useCallback: (fn: unknown) => fn, uiPrefs: { voiceEnabled: true }, activeCharacterId: "a", playingVoiceSegmentId: null,
            showVoiceNotice: (text: string) => { notices.push(text); }, voiceRequestIdRef: { current: 0 }, voicePlaybackRef: { current: null }, setPlayingVoiceSegmentId() {},
            resolveVoiceConfig: () => ({ id: "v", enableTTS: true }), unlockAudioPlayback() {}, storySpeechText: (text: string) => text, storyVoiceCache: new Map(), cacheStoryVoice() {}, synthesizeSpeech: async () => new Blob(["a"]),
            playAudioBlobViaMediaElement: (_: Blob, onBlocked?: () => void) => { if (blocked) onBlocked?.(); return { promise: Promise.resolve(), abort() {} }; },
        });
        return [await play({ id: "s", text: "好。", pieces: ["好。"] }), notices.length] as const;
    };
    assert.deepEqual(await run(true), [false, 1]);
    assert.deepEqual(await run(false), [true, 0]);
});
