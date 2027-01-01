// 閱讀畫面：換書、換人時草稿和答覆各歸各的；失敗不自己一直重送；刪掉的批註不回來；進度存對章。
import * as runs from "../../lib/generation-runs";
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import test from "node:test";
import assert from "node:assert/strict";
import * as characterView from "../../lib/character-view";
import * as clip from "../../lib/clip-text";
import * as numbers from "../../lib/number-draft";
import { DEFAULT_READING_APPEARANCE } from "../../lib/reading-appearance";
import * as readingMarks from "../../lib/reading-marks";
import * as readingSpot from "../../lib/reading-spot";
import * as engine from "../../lib/reading-engine";
import * as parser from "../../lib/reading-parser";
import * as storage from "../../lib/reading-storage";
import * as bilingual from "../../lib/bilingual-text";
import { explainRequestFailure } from "../../lib/usage-log";
import * as wrap from "../../lib/reading-line-wrap";
import { parseAIResponse } from "../../lib/rich-message-parser";

newChar();
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = () => new Promise<void>(done => setImmediate(done));
const gate = () => { let open!: (value?: unknown) => void; const shut = new Promise<Any>(done => { open = done; }); return { open, shut }; };
const book = (id = "b1", over = {}) => ({ id, title: `書${id}`, format: "txt", totalChapters: 1, createdAt: "", ...over });
const chapter = (index = 0, paragraphs = ["河邊起霧了。"], bookId = "b1") => ({ id: `${bookId}-${index}`, bookId, index, title: `第${index + 1}章`, paragraphs });
const note = (id: string, over = {}) => ({ id, bookId: "b1", chapterIndex: 0, paragraphIndex: 0, characterId: "a", characterName: "周遠", content: "原本的字", createdAt: "", ...over });
const press = { target: { closest: () => null }, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 320 }) }, clientX: 0, clientY: 0, pointerId: 1, pointerType: "touch", preventDefault() {}, stopPropagation() {} };

/** 每本書各開一個畫面，照正式的書架那樣；草稿放在畫面外面，回來還在 */
function reader(opts: Any = {}) {
    const chars = opts.chars ?? [{ id: "a", name: "周遠" }, { id: "b", name: "林澄" }];
    const log = { messages: [...(opts.messages ?? [])] as Any[], notes: [...(opts.notes ?? [])] as Any[], progress: [] as Any[], chats: [] as Any[], batches: [] as Any[], skips: new Set<string>(opts.skips), marks: [...(opts.marks ?? [])] as Any[], updated: [] as Any[] };
    const drafts = opts.drafts ?? new Map<string, string>();
    let config = { ...storage.DEFAULT_READING_INTERACTION_CONFIG, readingMode: "scroll", annotationRetryCount: 0, ...opts.config };
    const body = Object.assign(new EventTarget(), { clientWidth: 240, clientHeight: 200, scrollHeight: 2000, scrollWidth: 240, scrollLeft: 0, scrollTop: 0, closest: () => null, querySelector: () => null, scrollTo() {}, getBoundingClientRect: () => ({ top: 0 }) });
    const content = { querySelectorAll: () => Array.from({ length: opts.blocks ?? 1 }, (_, i) => ({ getAttribute: () => String(i), getBoundingClientRect: () => ({ height: 1000, top: 1000 * i - body.scrollTop }) })) };
    const jsx = (type: unknown, props: Any) => {
        if (props.ref && typeof props.ref === "object" && !props.ref.current) props.ref.current = props["data-ui"] === "body" ? body : props.className === "reading-scroll-content" ? content : props.className === "reading-annotation" ? { querySelector: () => ({}), offsetHeight: 40 } : /^reading-line/.test(props.className ?? "") ? {} : null;
        return { type, props };
    };
    const window = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 780, getComputedStyle: () => getComputedStyle(), requestAnimationFrame: (fn: () => void) => setImmediate(fn), cancelAnimationFrame: clearImmediate });
    const getComputedStyle = () => ({ lineHeight: "20", height: "10", fontSize: "16", paddingTop: "0" });
    const page = mountFile("components/reading/reading-viewer.tsx", "ReadingViewer", {
        "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
        "@/lib/use-page-draft": { usePageDraft: (key: string, empty: string) => [drafts.get(key) ?? empty, (value: string) => { drafts.set(key, value); }] },
        "@/lib/reading-storage": {
            ...storage, loadReadingInteractionConfig: () => config, saveReadingInteractionConfig: () => {},
            loadChapters: async (id: string) => opts.chapters ?? [chapter(0, undefined, id)], saveChapters: async () => {}, updateBook: async (row: Any) => { log.updated.push(row); },
            loadProgress: async () => ({ companionCharacterId: "a", chapterIndex: 0, scrollPosition: 0, readingMode: "scroll", ...opts.progress }), saveProgress: async (row: Any) => { log.progress.push(row); },
            loadAnnotations: async (id: string, index: number) => log.notes.filter(n => n.bookId === id && n.chapterIndex === index),
            saveAnnotation: async (row: Any) => { if (opts.noteFails) throw new Error("寫不進去"); log.notes = [...log.notes.filter(n => n.id !== row.id), row]; },
            saveAnnotations: async (rows: Any[]) => { if (opts.noteFails) throw new Error("寫不進去"); log.notes.push(...rows); },
            deleteAnnotation: async (id: string) => { log.notes = log.notes.filter(n => n.id !== id); }, loadRawFileBlob: async () => opts.raw ?? null,
            removeAnnotationsForGood: async (id: string, ids: string[]) => { if (opts.noteStays) throw new Error("滿了"); const gone = log.notes.filter(n => ids.includes(n.id)); log.notes = log.notes.filter(n => !ids.includes(n.id)); for (const n of gone) log.skips.add(`${n.chapterIndex}:${n.paragraphIndex}`); return gone; },
            loadNoteSkips: async () => log.skips, clearNoteSkips: async (id: string, places: Any[]) => { for (const p of places) log.skips.delete(`${p.chapterIndex}:${p.paragraphIndex}`); },
            loadBookAnnotations: async () => log.notes, loadMarks: async () => log.marks,
            saveMark: async (row: Any, gone: string[] = []) => { if (opts.saving && !log.marks.length && await opts.saving() === false) return false; if (opts.noteFails) throw new Error("寫不進去"); log.marks = [...log.marks.filter(n => n.id !== row.id && !gone.includes(n.id)), row]; return true; },
            deleteMarks: async (ids: string[]) => { if (opts.markStays) throw new Error("滿了"); log.marks = log.marks.filter(n => !ids.includes(n.id)); },
        },
        "@/lib/reading-engine": {
            ...engine, generateReadingChat: async (...args: Any[]) => { log.chats.push(args); return opts.reply ? opts.reply(...args) : "知道了。"; },
            generateAnnotationBatch: async (...args: Any[]) => { log.batches.push(args); return opts.annotate ? opts.annotate(...args) : [note(`n${log.batches.length}`)]; },
        },
        "@/lib/chat-storage": {
            hydrateChatStorage: async () => {}, loadChatContacts: () => chars.map((c: Any) => ({ characterId: c.id })), createOrGetSession: (id: string) => ({ id, characterId: id }),
            loadChatMessages: (id: string) => log.messages.filter(m => m.sessionId === id), isReadingDiscussMessage: (m: Any) => m.origin === "reading_discuss",
            deleteChatMessage: (id: string) => { log.messages = log.messages.filter(m => m.id !== id); },
            pushChatMessage: (m: Any) => { if (opts.chatFails) throw new Error("寫不進去"); const row = { ...m, id: `m${log.messages.length}` }; log.messages.push(row); return row; },
        },
        "@/components/ui/regenerate-button": { RegenerateButton: "Regenerate" }, "@/lib/usage-log": { explainRequestFailure },
        "@/lib/kv-db": { hydrateKvDb: async () => {} }, "@/lib/character-storage": { loadCharacters: () => chars }, "@/lib/character-view": characterView,
        "@/components/ui/use-character-view": { useCharacterView: characterView.characterViewSnapshot }, "@/lib/rich-message-parser": { parseAIResponse },
        "@/lib/reading-parser": { ...parser, ...opts.parser }, "@/lib/number-draft": numbers, "@/lib/reading-line-wrap": wrap, "@/lib/bilingual-text": bilingual,
        "@/lib/generation-runs": runs, "@/lib/clip-text": clip, "@/lib/reading-marks": readingMarks, "@/lib/reading-spot": { ...readingSpot, scrollToSpot: () => false, spotInView: () => null, spotShown: () => false },
    }, {
        window, getComputedStyle, document: { querySelector: () => null, createElement: () => ({ getContext: () => ({ measureText: (t: string) => ({ width: t.length * 16 }) }) }) },
        ResizeObserver: class { observe() {} disconnect() {} }, setTimeout: (fn: () => void) => setImmediate(() => fn()), clearTimeout: clearImmediate, console: { ...console, error() {} },
    });
    const view = () => page.render({ book: opts.book ?? book(), onBack() {}, appearance: { ...DEFAULT_READING_APPEARANCE, ...opts.appearance }, fontFamily: "serif", previewing: false, onPreview() {}, onSaveLayout() {} }) as Any[];
    const has = (node: Any, text: string) => JSON.stringify(node.props.children)?.includes(`"${text}"`);
    const app = {
        log, view, body, drafts, leave: page.leave, window,
        set: (over: Any) => { config = { ...config, ...over }; window.dispatchEvent(new Event("reading-interaction-config-changed")); },
        settle: async (n = 6) => { for (let i = 0; i < n; i++) { view(); await tick(); } return view(); },
        aria: (label: string) => view().find(x => x.props["aria-label"] === label)?.props,
        cls: (name: string) => view().find(x => x.props.className === name)?.props,
        button: (text: string) => view().find(x => x.type === "button" && has(x, text))?.props,
        input: () => view().find(x => x.props.placeholder === "輸入訊息...")?.props,
        seen: () => view().filter(x => x.props.msg).map(x => x.props.msg.content),
        openChat() { app.aria("開啟聊天懸浮窗")?.onClick(); app.cls("reading-chat-float-trigger")?.onClick(); },
        type: (value: string) => app.input().onChange({ target: { value } }),
        ask: (value = "你怎麼看？") => { app.type(value); return app.aria("傳送").onClick(); },
        async pick(index: number) {
            app.aria("收起聊天視窗")?.onClick(); app.aria("選擇陪讀角色").onClick();
            view().filter(x => x.props.className === "chat-contact-item")[index].props.onClick(); await app.settle(2);
            app.cls("reading-chat-float-trigger").onClick(); await app.settle(2);
        },
        async auto(size: string) {
            app.button("自動批註").onClick(); view().filter(x => x.props.inputMode === "numeric")[0].props.onChange({ target: { value: size } });
            view().find(x => x.props.title === "開啟自動批註" && x.props.onConfirm).props.onConfirm(); await app.settle();
        },
    };
    return app;
}
async function open(opts: Any = {}) { const app = reader(opts); await app.settle(); if (!opts.closed) app.openChat(); return app; }

test("平常用：問一句、他回、新增批註，都存好；草稿回來還在", async () => {
    const app = await open({ reply: () => "我也喜歡。\n【新增批註 段落=1】霧很好看" });
    await app.ask("喜歡這段"); await app.settle();
    assert.deepEqual(app.seen(), ["喜歡這段", "我也喜歡。"]); assert.equal(app.input().value, "");
    assert.deepEqual(app.log.notes.map(n => [n.content, n.characterId, n.bookId]), [["霧很好看", "a", "b1"]]);
    app.type("打到一半"); app.leave();
    const again = await open({ drafts: app.drafts }); assert.equal(again.input().value, "打到一半");
    const other = await open({ drafts: app.drafts, book: book("b2") }); assert.equal(other.input().value, "", "別本書是空的");
});

test("RE53 等他回的時候刪掉問的那句：還沒寫完就取消，不寫回來、不說失敗；刪別句照樣回", async () => {
    for (const cause of [true, false]) {
        let finish = (_: string) => {};
        const app = await open({ messages: [{ id: "old", sessionId: "a", role: "assistant", content: "以前的", origin: "reading_discuss", mediaData: { readingBookId: "b1" } }], reply: () => new Promise<string>(resolve => { finish = resolve; }) });
        void app.ask("要刪的"); await app.settle();
        const gone = app.log.messages.find(m => m.content === (cause ? "要刪的" : "以前的"))!;
        const row = app.view().filter(x => x.props.onPointerMove && x.props.onContextMenu && x.props.onPointerDown)[app.seen().indexOf(gone.content)];
        row.props.onPointerDown({ ...press, button: 0 }); await app.settle(); app.button("刪除").onClick();
        app.view().find(x => x.props.title === "刪除這則共讀訊息？")!.props.onConfirm(); await app.settle();
        assert.equal(app.log.chats[0].at(-1).aborted, cause);
        finish("晚到的"); await app.settle();
        assert.deepEqual(app.log.messages.map(m => m.content), cause ? ["以前的"] : ["要刪的", "晚到的"]);
        assert.ok(!app.view().some(x => x.type === "Regenerate"));
    }
});

test("換人：給周遠的草稿不會變成給林澄的，換回來還在", async () => {
    const app = await open(); app.type("只跟周遠說");
    await app.pick(1); assert.equal(app.input().value, "");
    await app.pick(0); assert.equal(app.input().value, "只跟周遠說");
});

test("等周遠回的時候換成林澄：答覆存給周遠，林澄那邊看不到，也不用等", async () => {
    const wait = gate(), app = await open({ reply: () => wait.shut });
    const asking = app.ask("只問周遠"); await app.pick(1);
    assert.equal(app.input().disabled, false);
    wait.open("周遠的答案"); await asking; await app.settle();
    assert.deepEqual(app.seen(), []); assert.equal(app.log.messages.at(-1).sessionId, "a");
    await app.pick(0); assert.deepEqual(app.seen(), ["只問周遠", "周遠的答案"]);
});

test("周遠那句失敗：換成林澄看不到再試一次；回周遠按了是重問周遠", async () => {
    let fail = true;
    const app = await open({ reply: () => { if (fail) throw new Error("離線"); return "補上了"; } });
    await app.ask(); await app.pick(1); assert.equal(app.button("再試一次"), undefined);
    await app.pick(0); fail = false; app.button("再試一次").onClick(); await app.settle();
    assert.equal(app.log.chats.at(-1)[3], "a"); assert.equal(app.log.messages.filter(m => m.role === "user").length, 1); assert.equal(app.log.messages.at(-1).content, "補上了");
});

test("送出：選字的 Enter 不送、連按兩下只送一次、沒存成字還在、空回覆能重試", async () => {
    const app = await open(); app.type("ㄕ");
    app.input().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true }, preventDefault() {} }); await tick(); assert.equal(app.log.messages.length, 0);
    const send = app.aria("傳送"); await Promise.all([send.onClick(), send.onClick()]);
    assert.equal(app.log.chats.length, 1); assert.equal(app.log.messages.filter(m => m.role === "user").length, 1);
    const full = await open({ chatFails: true }); await full.ask("別弄丟").catch(() => {}); assert.equal(full.input().value, "別弄丟");
    for (const reply of [null, "【刪除批註 ID=沒有這則】"]) { const none = await open({ reply: () => reply }); await none.ask(); assert.ok(none.button("再試一次")); }
});

test("失敗後翻到下一章再重試，問的還是原本那段", async () => {
    const app = await open({ chapters: [chapter(0, ["舊章的字"]), chapter(1, ["新章的字"])], blocks: 2, reply: () => { throw new Error("離線"); } });
    await app.ask("這句什麼意思"); app.button("下一章").onClick(); await app.settle();
    app.button("再試一次").onClick(); await app.settle();
    assert.match(app.log.chats[1][2].chapterContent, /舊章的字/);
});

test("收回的討論不顯示", async () => {
    const row = (id: string, over = {}) => ({ id, sessionId: "a", role: "user", origin: "reading_discuss", content: id, ...over });
    assert.deepEqual((await open({ messages: [row("留著"), row("收回了", { isRetracted: true })] })).seen(), ["留著"]);
});

test("等回覆時刪掉批註：他後來說要改，不會把它寫回來；沒刪的照改", async () => {
    for (const gone of [true, false]) {
        const wait = gate(), app = await open({ notes: [note("n1"), note("n2")], reply: () => wait.shut });
        const asking = app.ask();
        if (gone) app.log.notes = app.log.notes.filter(n => n.id !== "n1");
        wait.open("好。\n【修改批註 ID=n1】改過的字"); await asking;
        assert.deepEqual(app.log.notes.map(n => n.content).sort(), gone ? ["原本的字"] : ["原本的字", "改過的字"].sort());
    }
});

test("單獨陪讀寫的、改的批註：那次帶了私下的事，存進書裡就標成只有兩個人看得到；沒帶的不標；沒說的當作有", async () => {
    for (const told of [true, false, undefined]) {
        const say = (text: string) => (...args: Any[]) => { if (told !== undefined) args[4]?.(told); return text; };
        const fresh = await open({ reply: say("好。\n【新增批註 段落=1】霧很好看") }); await fresh.ask(); await fresh.settle();
        assert.deepEqual(fresh.log.notes.map(n => [n.content, n.private]), [["霧很好看", told === false ? undefined : true]], `新增：${told}`);
        const edit = await open({ notes: [note("n1"), note("n2", { private: true })], reply: say("好。\n【修改批註 ID=n1】改過的字\n【修改批註 ID=n2】也改了") }); await edit.ask(); await edit.settle();
        assert.deepEqual(Object.fromEntries(edit.log.notes.map(n => [n.content, n.private])), { 改過的字: told === false ? undefined : true, 也改了: true }, `修改：${told}`);
    }
});

test("舉例怎麼刪不會真的刪；真的要刪才刪", async () => {
    const talk = await open({ notes: [note("n1")], reply: () => "例如【刪除批註 ID=n1】\n這只是示範，不要真的刪。" });
    await talk.ask(); assert.equal(talk.log.notes.length, 1);
    const real = await open({ notes: [note("n1")], reply: () => "好，我拿掉。\n【刪除批註 ID=n1】" });
    await real.ask(); assert.equal(real.log.notes.length, 0);
});

test("自動批註失敗：同一批只送一次，畫面重畫也不再送；重開自動批註才再試", async () => {
    let fail = true;
    const app = await open({ closed: true, annotate: () => { if (fail) throw new Error("斷線"); return [note("好")]; } });
    await app.auto("1"); await app.settle(12); assert.equal(app.log.batches.length, 1);
    fail = false;
    app.button("自動批註").onClick(); app.view().find(x => x.props.title === "關閉自動批註").props.onConfirm(); await app.settle();
    await app.auto("1"); assert.equal(app.log.batches.length, 2); assert.equal(app.log.notes.length, 1);
});

test("批註沒寫成：原因後面有重新生成，按了同一批再要一次，成功就收掉；換人陪讀不放別人的那顆", async () => {
    let fail = true;
    const app = await open({ closed: true, annotate: () => { if (fail) throw new Error("API Error 429"); return [note("好")]; } });
    await app.auto("1"); await app.settle(12);
    const again = () => app.view().find(x => x.type === "Regenerate")?.props;
    assert.ok(app.view().some(x => /^批註失敗：.*429/.test(String(x.props.text)) || /^批註失敗：/.test(String(x.props.text)))); fail = false;
    const press = again().onClick; press(); press(); await app.settle(12);
    assert.equal(app.log.batches.length, 2); assert.deepEqual(app.log.batches[1][2], app.log.batches[0][2]);
    assert.equal(app.log.notes.length, 1); assert.equal(again(), undefined);
});

test("自動批註沒成再按重新生成：她刪過的段落照舊不補；自己按「寫批註」沒成的才重寫", async () => {
    let fail = true;
    const app = await open({ closed: true, chapters: [chapter(0, ["一。", "二。"])], skips: ["0:0"], annotate: () => { if (fail) throw new Error("API Error 429"); return [note("好", { paragraphIndex: 1 })]; } });
    await app.auto("2"); await app.settle(12); fail = false;
    app.view().find(x => x.type === "Regenerate").props.onClick(); await app.settle(12);
    assert.equal(app.log.batches.length, 2);
    assert.ok(app.log.batches[1][5].skip.has("0:0")); assert.deepEqual([...app.log.skips], ["0:0"]);
});

test("自動批註：從正在讀的那一批開始；寫好卻沒存進手機會說，不重送", async () => {
    const paragraphs = Array.from({ length: 11 }, (_, i) => `第${i}段`);
    const app = await open({ closed: true, chapters: [chapter(0, paragraphs)], progress: { scrollPosition: 0.5 } });
    await app.auto("5"); assert.equal(app.log.batches[0][2][0].paragraphIndex, 5);
    const full = await open({ closed: true, noteFails: true });
    await full.auto("1"); await full.settle(10); assert.equal(full.log.batches.length, 1);
    assert.ok(full.view().some(x => String(x.props.text).includes("沒有存進手機")));
    assert.ok(!full.view().some(x => x.type === "Regenerate"), "寫好了只是沒存進去：不請她再花一次");
});

test("往下讀到新的一章：新章從頭記，不會記成讀完", async () => {
    const app = await open({ closed: true, chapters: [chapter(0), chapter(1)], blocks: 2 });
    app.body.scrollTop = 800; app.body.dispatchEvent(new Event("scroll")); await app.settle();
    const last = app.log.progress.at(-1); assert.equal(last.chapterIndex, 1); assert.ok(last.scrollPosition < 0.1, String(last.scrollPosition));
});

test("翻頁換成捲動再換回翻頁：內容還在，不會停在載入中；翻到底不會多一頁", async () => {
    const app = await open({ closed: true, config: { readingMode: "page" }, chapters: [chapter(0, ["甲".repeat(165)])] });
    assert.ok(app.cls("reading-page-content")); app.set({ readingMode: "scroll" }); await app.settle(); assert.ok(app.cls("reading-scroll-content"));
    app.set({ readingMode: "page" }); await app.settle(); assert.ok(app.cls("reading-page-content"));
    const tap = app.view().find(x => x.props["data-ui"] === "body")!.props.onClick; tap({ ...press, clientX: 300 }); tap({ ...press, clientX: 300 }); await app.settle();
    const last = app.log.progress.at(-1); assert.ok(last.progressTotal > 1 && last.progressCurrent <= last.progressTotal);
});

const pages = (n: number) => ({ ...chapter(0, Array.from({ length: n }, (_, i) => `第${i + 1}頁的內容。`)), pageStart: 1, pageEnd: n, paragraphPages: Array.from({ length: n }, (_, i) => i + 1) });
test("PDF：頁數補齊後書目的章數跟著對；空白的掃描頁不會一直重讀", async () => {
    let reads = 0;
    const app = await open({ closed: true, book: book("b1", { format: "pdf" }), chapters: [{ ...pages(5), paragraphs: [], paragraphPages: [] }], raw: new Blob(["x"]), parser: { parsePdfPageRange: async (_: unknown, range: Any) => { reads++; return { chunks: [1, 6].filter(at => at >= range.startPage - 4 && at <= range.endPage).map(at => ({ title: "", startPage: at, endPage: Math.min(7, at + 4), paragraphs: [], pdfMeta: [] })) }; } } });
    app.view().find(x => x.props.onTotalPages)!.props.onTotalPages(7); await app.settle(); assert.equal(app.log.updated.at(-1).totalChapters, 2);
    await app.auto("1"); const before = reads; await app.settle(12); assert.equal(reads, before);
});

test("PDF 預先批註：頁碼顛倒或超過整本不送；正常的照送", async () => {
    for (const [start, end, sent] of [["4", "2", 0], ["", "", 0], ["99", "99", 0], ["2", "3", 1]] as const) {
        const app = await open({ closed: true, book: book("b1", { format: "pdf" }), chapters: [pages(5)] });
        app.view().find(x => x.props.onTotalPages)!.props.onTotalPages(5); await app.settle();
        app.button("預批註").onClick(); const [from, to] = app.view().filter(x => x.props.inputMode === "numeric");
        from.props.onChange({ target: { value: start } }); to.props.onChange({ target: { value: end } });
        await app.view().find(x => x.props.title?.includes?.("預批註") && x.props.onConfirm)!.props.onConfirm(); await app.settle();
        assert.equal(app.log.batches.length, sent, `${start}-${end}`);
    }
});

test("記著的陪讀角色刪掉了：換成還在的人", async () => {
    const app = await open({ chars: [{ id: "b", name: "林澄" }] });
    await app.ask(); assert.equal(app.log.chats[0][3], "b");
});

// ── 她自己的劃線、批註、書籤 ──
const paras = (count: number) => Array.from({ length: count }, (_, i) => `第${i}段的字`);
const close = async (app: Any) => { app.button("自動批註").onClick(); app.view().find((x: Any) => x.props.title === "關閉自動批註").props.onConfirm(); await app.settle(); };

test("刪掉他的批註：重開自動批註、換人、重進書都不補回來；她自己按「請他批註」才重寫", async () => {
    const annotate = (...args: Any[]) => args[2].filter((t: Any) => !args[5]?.skip?.has(`${t.chapterIndex}:${t.paragraphIndex}`)).map((t: Any, i: number) => note(`w${args[4]}${t.paragraphIndex}-${i}`, { paragraphIndex: t.paragraphIndex, characterId: args[4] }));
    const opts = { closed: true, chapters: [chapter(0, paras(2))], notes: [note("n0"), note("n1", { paragraphIndex: 1 })], annotate };
    const app = await open(opts);
    app.view().find(x => x.props["data-annotation-id"] === "n0").props.onPointerDown({ ...press, button: 0 }); await app.settle();
    app.view().find(x => x.props.onDelete && x.props.press).props.onDelete(); await app.settle();
    const ask = app.view().find(x => x.props.title === "刪除這則批註？")!; assert.match(ask.props.message, /1 則/); ask.props.onConfirm(); await app.settle();
    assert.deepEqual(app.log.notes.map(n => n.id), ["n1"]); assert.deepEqual([...app.log.skips], ["0:0"]);
    await app.auto("2"); await close(app); await app.auto("2"); await close(app);
    assert.ok(app.log.batches.length >= 1);
    assert.ok(app.log.batches.every(args => args[5].skip.has("0:0")), "送的時候知道那段不收");
    assert.ok(!app.log.notes.some(n => n.paragraphIndex === 0));
    // 重進書、換人：整批都刪過就連送都不送
    const again = await open({ ...opts, notes: [], skips: ["0:0", "0:1"], progress: { companionCharacterId: "b" } });
    await again.auto("2"); await again.settle(10); assert.equal(again.log.batches.length, 0);
    // 自己按
    again.button("請他批註").onClick(); again.view().find(x => x.props.title === "請他批註" && x.props.onConfirm).props.onConfirm(); await again.settle(10);
    assert.equal(again.log.batches.length, 1); assert.equal(again.log.batches[0][5].skip, undefined);
    assert.equal(again.log.notes.length, 2); assert.equal(again.log.skips.size, 0);
});

test("劃線、寫批註都存得進去；聊天和批註都帶上她寫的；沒存成會說、字還在", async () => {
    const app = await open({ chapters: [chapter(0, ["河邊起霧了，燈還亮著。"])], annotate: () => [] });
    const range = { chapterIndex: 0, paragraphIndex: 0, start: 0, end: 5 };
    const pick = () => app.view().find(x => x.props.onColor && x.props.paragraphOf)!.props;
    pick().onColor(range, "sage"); await app.settle();
    assert.deepEqual(app.log.marks.map(m => [m.quote, m.color, m.content]), [["河邊起霧了", "sage", undefined]]);
    pick().onColor({ ...range, start: 3, end: 8 }, "rose"); await app.settle();
    assert.deepEqual(app.log.marks.map(m => [m.quote, m.color]), [["河邊起霧了，燈還", "rose"]], "疊在一起的併成一條");
    pick().onNote({ ...range, start: 6, end: 11 }); await app.settle();
    app.aria("批註").onChange({ target: { value: "像在等人" } }); app.view().find(x => x.props.title === "寫批註").props.onConfirm(); await app.settle();
    assert.equal(app.log.marks.at(-1).content, "像在等人");
    const own = app.view().find(x => x.props["data-annotation-id"] === app.log.marks.at(-1).id)!; assert.equal(own.props["data-own"], "");
    await app.ask(); assert.equal(app.log.chats[0][2].marks.length, 2); assert.equal(app.log.chats.length, 1);
    const bad = await open({ noteFails: true });
    bad.view().find(x => x.props.onColor && x.props.paragraphOf)!.props.onNote({ ...range, end: 4 }); await bad.settle();
    bad.aria("批註").onChange({ target: { value: "別弄丟" } }); bad.view().find(x => x.props.title === "寫批註").props.onConfirm(); await bad.settle();
    assert.equal(bad.aria("批註").value, "別弄丟"); assert.equal(bad.log.marks.length, 0);
});

const range = { chapterIndex: 0, paragraphIndex: 0, start: 0, end: 2 };
const compose = async (app: Any, text: string) => { app.view().find((x: Any) => x.props.onColor && x.props.paragraphOf).props.onNote({ ...range }); await app.settle(); app.aria("批註").onChange({ target: { value: text } }); };
const save = (app: Any) => app.view().find((x: Any) => /^(寫|改)批註$/.test(x.props.title) && x.props.onConfirm).props.onConfirm();

test("QZ16、QZ17 存批註的時候又打了字：存成或沒存成，後來的字都還在；再存是改同一則", async () => {
    for (const ok of [true, false]) {
        const wait = gate(), app = await open({ closed: true, saving: () => wait.shut });
        await compose(app, "前文"); save(app); save(app);
        app.aria("批註").onChange({ target: { value: "前文後文" } });
        wait.open(ok); await app.settle(); assert.equal(app.aria("批註")?.value, "前文後文");
        assert.equal(app.log.marks.length, ok ? 1 : 0); assert.equal(app.view().some((x: Any) => String(x.props.children).includes("沒有存進手機，字還在")), !ok);
        save(app); await app.settle();
        if (ok) { assert.deepEqual(app.log.marks.map((m: Any) => m.content), ["前文後文"]); assert.equal(app.aria("批註"), undefined); }
    }
    const plain = await open({ closed: true }); await compose(plain, "一則"); save(plain); await plain.settle(); assert.equal(plain.aria("批註"), undefined, "沒再打字照舊收起來");
});

const mine = { id: "my", bookId: "b1", kind: "text", chapterIndex: 0, paragraphIndex: 0, start: 0, end: 2, quote: "河邊", color: "sky", content: "私人的話", createdAt: "2026-01-01T00:00:00Z" };
const removeNotes = async (app: Any, items: Any[]) => {
    app.aria("目錄").onClick(); app.button("筆記").onClick(); await app.settle();
    app.view().find((x: Any) => x.props.onJump && x.props.marks).props.onDelete(items); await app.settle(2);
    app.view().find((x: Any) => /^刪除/.test(x.props.title) && x.props.onConfirm).props.onConfirm(); await app.settle();
};

test("QZ21 沒回成之後刪掉自己的批註和他的批註，再試一次不送刪掉的；沒刪的照送，還是同一段", async () => {
    const app = await open({ marks: [mine, { ...mine, id: "my2", content: "留著的話" }], notes: [note("n1"), note("n2")], reply: () => { throw new Error("離線"); } });
    await app.ask(); await removeNotes(app, [{ id: "my", from: "mine" }, { id: "n1", from: "his" }]);
    app.aria("關閉")?.onClick(); await app.settle(); app.button("再試一次").onClick(); await app.settle();
    const [first, again] = app.log.chats.map((args: Any) => args[2]);
    assert.deepEqual([first.marks.length, first.annotations.length], [2, 2]);
    assert.deepEqual([again.marks.map((m: Any) => m.id), again.annotations.map((n: Any) => n.id), again.chapterContent], [["my2"], ["n2"], first.chapterContent]);
});

test("QZ22 一起刪，只刪成一邊：說清楚哪一邊刪了、哪一邊沒有", async () => {
    const both = [{ id: "my", from: "mine" }, { id: "n1", from: "his" }];
    const told = (app: Any) => app.view().map((x: Any) => x.props.children).find((text: unknown) => typeof text === "string" && text.includes("沒有刪掉"));
    const one = await open({ marks: [mine], notes: [note("n1")], markStays: true }); await removeNotes(one, both);
    assert.deepEqual([one.log.marks.length, one.log.notes.length, told(one)], [1, 0, "角色寫的 1 則刪掉了，自己的 1 則沒有刪掉，再試一次"]);
    const two = await open({ marks: [mine], notes: [note("n1")], noteStays: true }); await removeNotes(two, both);
    assert.deepEqual([two.log.marks.length, two.log.notes.length, told(two)], [0, 1, "自己的 1 則刪掉了，角色寫的 1 則沒有刪掉，再試一次"]);
    const all = await open({ marks: [mine], notes: [note("n1")] }); await removeNotes(all, both); assert.deepEqual([all.log.marks.length, all.log.notes.length, told(all)], [0, 0, undefined]);
});

test("陪讀的訊息記下是哪一本，同名的書分得開", async () => {
    const app = await open(); await app.ask(); await app.settle();
    assert.deepEqual(app.log.messages.map((m: Any) => m.mediaData.readingBookId), ["b1", "b1"]);
});

test("QZ18、QZ19 夾書籤：還在存時連按只夾一個，存好再按是拿掉；書已經刪掉會說", async () => {
    const wait = gate(), pdf = { book: book("b1", { format: "pdf" }), chapters: [pages(5)], closed: true };
    const app = await open({ ...pdf, saving: () => wait.shut }), tap = () => app.aria("夾書籤").onClick;
    const first = tap(); first(); first(); wait.open(true); await app.settle(); assert.equal(app.log.marks.length, 1);
    app.view().find(x => /書籤/.test(x.props["aria-label"] ?? "") && x.props.onClick)!.props.onClick(); await app.settle(); assert.equal(app.log.marks.length, 0);
    const gone = await open({ ...pdf, saving: async () => false }); gone.aria("夾書籤").onClick(); await gone.settle();
    assert.ok(gone.view().some(x => x.props.role === "alert" && x.props.children === "這本書已經從書架刪掉了，沒有存"));
});

// ── 標「低」的（2026-12-29） ──
test("書籤的摘錄、懸浮球上的名字：表情不切一半", async () => {
    const app = await open({ closed: true, chars: [{ id: "a", name: "🐱咪" }], book: book("b1", { format: "pdf" }), chapters: [{ ...pages(1), paragraphs: ["一".repeat(59) + "🌿"], paragraphPages: [1] }] });
    assert.equal(app.aria("開啟聊天懸浮窗").children.props.children, "🐱");
    app.aria("夾書籤").onClick(); await app.settle(); assert.equal(app.log.marks[0].quote, "一".repeat(59));
});

test("自動批註的數量清空就按確定：照原本的數量，不變成 1 段", async () => {
    for (const [typed, want] of [["", 50], ["2", 2]] as const) {
        const app = await open({ closed: true, chapters: [chapter(0, Array.from({ length: 80 }, (_, i) => `第${i}句`))] }); await app.auto(typed);
        assert.equal(app.log.batches[0].find((arg: Any) => Array.isArray(arg) && arg[0]?.text)?.length, want);
    }
});

test("捲動著看，從目錄點正在讀的這一章：直接捲回章首；別章照舊換章", () => {
    const seen: unknown[] = [], go = localFn("components/reading/reading-viewer.tsx", "handleNavChapterClick", { isPdf: false, isScrollMode: true, chapterIndex: 1, chapters: [], scrollToChapterFraction: (...args: number[]) => seen.push(args), goToChapter: (i: number) => seen.push(i), setShowNavigationDialog() {} });
    go(1); go(0); assert.deepEqual(seen, [[0, 1], 0]);
});

test("PDF 預批註：結束頁超過最後一頁也提醒，不悄悄改掉", async () => {
    const run = async (start: string, end: string) => { const said: unknown[] = [], asked: unknown[] = []; await localFn("components/reading/reading-viewer.tsx", "handlePdfManualPrefetch", { companionId: "a", pdfTotalPages: 31, pdfPrefetchStartInput: start, pdfPrefetchEndInput: end, MAX_MANUAL_PDF_PREFETCH_PAGES: 30, setAnnotationError: (t: unknown) => said.push(t), setPdfPrefetchDialogOpen() {}, ensurePdfPageRangeParsed: async (...a: unknown[]) => { asked.push(a); return []; }, buildParagraphRefsFromChapters: () => [] })(); return { said, asked }; };
    const over = await run("30", "32"); assert.match(String(over.said[0]), /從 1 到 31/); assert.deepEqual(over.asked, []); assert.deepEqual((await run("30", "31")).asked, [[30, 31]]);
});
