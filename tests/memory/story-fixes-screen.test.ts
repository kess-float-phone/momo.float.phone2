// 劇情查錯：整頁真的跑（沒有 DOM，模型用假的，存檔、聊天、解析都是真的）——草稿不跑到別人那裡、內心不傳出去、續寫不刪剛聊的、離開再回來
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as characters from "../../lib/character-storage";
import * as chat from "../../lib/chat-storage";
import { flattenCompletionResult } from "../../lib/chat-engine";
import * as lines from "../../lib/chat-line-notes";
import { clipText } from "../../lib/clip-text";
import * as runs from "../../lib/generation-runs";
import { groupSpeakBlock } from "../../lib/group-admin";
import * as kv from "../../lib/kv-db";
import * as cuts from "../../lib/llm-cut";
import { parseAIResponse } from "../../lib/rich-message-parser";
import * as settings from "../../lib/settings-storage";
import * as assembler from "../../lib/short-term-assembler";
import * as failure from "../../lib/story-failure";
import * as file from "../../lib/story-file";
import * as phone from "../../lib/story-phone-group";
import * as scripts from "../../lib/story-scripts";
import * as story from "../../lib/story-storage";
import * as world from "../../lib/story-world";
import * as drafts from "../../lib/use-page-draft";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";

const APP = "components/story/story-app-base.tsx";
const tick = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const written = { rawText: "回覆", renderedText: "回覆", storySummary: "", regexSignature: "r", parserVersion: 10 };
type Node = { type: unknown; props: Record<string, any> };

async function open(over: { reply?: () => Promise<unknown>; say?: string; hydrated?: () => boolean; before?: ["user" | "assistant" | "system", string][] } = {}) {
    const { id: a } = newChar();
    const base = characters.loadCharacters()[0], b = `${a}b`;
    characters.saveCharacters([{ ...base, name: "阿澈" }, { ...base, id: b, name: "許和" }]);
    chat.saveChatSessions([{ id: `${a}s`, contactId: a, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }, { id: `${b}s`, contactId: b, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
    const s = story.createOrGetStorySession(a);
    for (const who of [s, story.createOrGetStorySession(b)]) story.updateStorySession(who.id, { settings: { floatingPhoneEnabled: true } as never });
    for (const [role, rawContent] of over.before ?? []) story.pushStoryMessage({ sessionId: s.id, role, rawContent, renderedContent: rawContent, regexSignature: "r", parserVersion: 10 });
    kv.kvSet("story-last-active-character-id", a); kv.kvSet("story-last-active-target-v1", JSON.stringify({ ownerType: "single", ownerId: a }));
    const env = { calls: [] as unknown[][], reply: over.reply ?? (async () => written), say: over.say ?? "好的。", exports: [] as Blob[], read: [] as string[], wait: Promise.resolve(), hydrated: over.hydrated ?? (() => true) };
    const page = new EventTarget();
    Object.assign(page, { innerWidth: 390, innerHeight: 844, setTimeout, clearTimeout });
    const ui = mountFile(APP, "StoryApp", {
        "@/lib/story-storage": { ...story, hydrateStoryStorage: async () => {}, isStoryHydrated: () => env.hydrated(), storyJustLaunched: () => false },
        "@/lib/story-scripts": scripts, "@/lib/story-phone-group": phone, "@/lib/story-failure": failure, "@/lib/story-file": file, "@/lib/character-storage": characters, "@/lib/chat-storage": { ...chat, hydrateChatStorage: async () => {}, markChatSessionRead: (id: string) => { env.read.push(id); } }, "@/lib/kv-db": kv, "@/lib/settings-storage": settings,
        "@/lib/character-view": { visibleCharacters: () => characters.loadCharacters(), visibleIdIn: (_: string, id: string) => id, allHiddenIn: () => false }, "@/components/ui/use-character-view": { useVisibleCharacters: () => characters.loadCharacters() },
        "@/lib/llm-cut": cuts, "@/lib/rich-message-parser": { parseAIResponse }, "@/lib/chat-line-notes": lines, "@/lib/short-term-assembler": assembler, "@/lib/group-admin": { groupSpeakBlock }, "@/lib/generation-runs": { ...runs, claimAcrossTabs: async () => () => {} },
        "@/lib/story-engine": { getStoryRenderSignature: () => ({ regexSignature: "r", parserVersion: 10, regexes: [] }), rebuildStorySessionRenderCache: (_: string, id: string) => story.loadStoryMessages(id), generateStoryCompletion: (...args: unknown[]) => { env.calls.push(args); return env.reply(); } },
        "@/lib/chat-engine": { generateChatCompletion: async () => { await env.wait; return { parts: [{ text: env.say }] }; }, flattenCompletionResult }, "@/lib/generation-journal": { beginGenerationJournal: () => ({ end() {} }), takeRecoveredInput: () => null },
        "@/lib/memory-summarizer": { maybeRunSummarization: async () => {} }, "@/lib/download-utils": { downloadFile: async (blob: Blob) => { env.exports.push(blob); } }, "@/lib/use-page-draft": drafts,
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
        settings: () => { label("更多")!.onClick(); button("劇情設定")!.onClick(); return find(n => Boolean(n.props.onCharacterChange))!; } };
}
const texts = (sessionId: string) => chat.loadChatMessages(sessionId).map(m => [m.role, m.content] as const);

test("小手機的草稿跟著對象走；選字的 Enter 不送；連按兩下只送一則", async () => {
    const h = await open();
    h.phone(); h.type("只想告訴他的事"); h.find(n => n.props.className === "story-mini-phone-overlay")!.onClick();
    const set = h.settings(); set.onCharacterChange(h.b); set.onClose();
    h.phone();
    assert.equal(h.input().value, "");
    const back = h.settings(); back.onCharacterChange(h.a); back.onClose();
    assert.equal(h.input().value, "只想告訴他的事");
    h.input().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true }, preventDefault() {} }); await tick();
    assert.deepEqual(texts(`${h.a}s`), []);
    const send = h.label("傳送訊息")!.onClick; send(); send(); await tick();
    assert.deepEqual(texts(`${h.a}s`), [["user", "只想告訴他的事"], ["assistant", "好的。"]]);
    assert.equal(h.input().value, "");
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
    const start = async () => { localFn(APP, "handleScriptStart", { ...story, ...scripts, activeOwnerId: h.a, activeCharacterId: h.a, activeOwnerType: "single", currentSession: undefined, activeGroup: undefined, ownerMainSession: undefined, storyDisplayName: "阿澈", setSheet() {}, activateStorySession() {} })({ bookId: scripts.STORY_SCRIPT_BOOKS[0].id, answers: {} }); };
    await start(); await start();
    story.deleteStorySessions([story.loadStorySessionsForOwner("single", h.a).find(s => s.script)!.id]);
    await start();
    assert.equal(new Set(names()).size, 2);
    h.ui.leave();
    const middle = localFn(APP, "storyMiddleOf");
    assert.deepEqual(["🙂", "也", "「」", "（）", "👩‍👧"].map(s => middle(s)), [2, 1, 1, 1, 5]);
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
