// 閱讀：刪掉的書不會長回來、匯入不漏字、送出前收回的不送、書架和 PDF 出錯有得救。
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import { readerOf } from "./helpers/fake-reader";
import test from "node:test";
import assert from "node:assert/strict";
import * as oldTools from "../../lib/old-tool-results";
import * as clip from "../../lib/clip-text";
import * as cuts from "../../lib/llm-cut";
import * as wrap from "../../lib/reading-line-wrap";
import * as engine from "../../lib/reading-engine";
import * as parser from "../../lib/reading-parser";
import * as storage from "../../lib/reading-storage";
import * as appearance from "../../lib/reading-appearance";
import * as art from "../../components/reading/reading-book-art";
import * as chars from "../../lib/character-storage";
import * as settings from "../../lib/settings-storage";
import * as chat from "../../lib/chat-storage";
import * as reply from "../../lib/model-wrap";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = () => new Promise<void>(done => setImmediate(done));
const gate = () => { let open!: (value?: unknown) => void; const shut = new Promise<Any>(done => { open = done; }); return { open, shut }; };
const styles = { default: new Proxy({}, { get: (_, key) => key }) };

// ── 存檔 ──
/** 兩個分頁共用同一份資料；交易中途出錯就整筆退回 */
function shelfDb() {
    const data: Record<string, Map<string, Any>> = {};
    const fault: { op?: (name: string, kind: string) => void } = {};
    const delay: { get?: Promise<unknown> } = {};
    class Table {
        constructor(readonly name: string, readonly key: string) { data[name] ??= new Map(); }
        get rows() { return data[this.name]; }
        async get(id: string) { const row = this.rows.get(id); if (delay.get) await delay.get; return row; }
        async put(row: Any) { fault.op?.(this.name, "put"); this.rows.set(row[this.key], structuredClone(row)); }
        async bulkPut(rows: Any[]) { for (const row of rows) await this.put(row); }
        async delete(id: string) { fault.op?.(this.name, "delete"); this.rows.delete(id); }
        async bulkGet(ids: string[]) { return ids.map(id => this.rows.get(id)); }
        async bulkDelete(ids: string[]) { for (const id of ids) await this.delete(id); }
        async toArray() { return [...this.rows.values()].map(row => structuredClone(row)); }
        orderBy(field: string) { return { reverse: () => ({ toArray: async () => (await this.toArray()).sort((a, b) => a[field] < b[field] ? 1 : -1) }) }; }
        where(field: string) {
            const pick = (match: (row: Any) => boolean) => ({
                count: async () => (await this.toArray()).filter(match).length,
                toArray: async () => (await this.toArray()).filter(match), sortBy: async (by: string) => (await this.toArray()).filter(match).sort((a, b) => a[by] - b[by]),
                delete: async () => { fault.op?.(this.name, "delete"); for (const [id, row] of this.rows) if (match(row)) this.rows.delete(id); },
            });
            return {
                equals: (want: Any) => pick(row => Array.isArray(want) ? row.bookId === want[0] && row.chapterIndex === want[1] : row[field] === want),
                between: (low: Any[]) => pick(row => row.bookId === low[0]),
            };
        }
    }
    class Dexie {
        static minKey = -Infinity; static maxKey = Infinity;
        version() { return { stores: (list: Record<string, string>) => { for (const [name, spec] of Object.entries(list)) (this as Any)[name] = new Table(name, spec.split(",")[0].trim().replace("&", "")); } }; }
        async transaction(...args: Any[]) {
            const before = Object.entries(data).map(([name, rows]) => [name, new Map(rows)] as const);
            try { return await args.at(-1)(); } catch (err) { for (const [name, rows] of before) data[name] = rows; throw err; }
        }
    }
    const tab = () => mountFile("lib/reading-storage.ts", "loadBooks", { dexie: { default: Dexie }, "./kv-db": { registerKvMigration() {} } }, { indexedDB: { open() { throw new Error("測試不存原檔"); } } }).out as typeof storage;
    return { data, fault, delay, tab };
}
const book = (id = "b1", over = {}) => ({ id, title: `書${id}`, format: "txt" as const, totalChapters: 1, createdAt: "2026-01-01T00:00:00.000Z", ...over });
const page = (bookId = "b1", over = {}) => ({ id: `${bookId}-0`, bookId, index: 0, title: "一", paragraphs: ["河"], ...over });
const place = (bookId = "b1", scrollPosition = 0) => ({ bookId, chapterIndex: 0, scrollPosition, lastReadAt: "2026-01-02T00:00:00.000Z" });
const note = (id = "n1", over = {}) => ({ id, bookId: "b1", chapterIndex: 0, paragraphIndex: 0, characterId: "a", characterName: "周遠", content: id, createdAt: "", ...over });

test("存檔：平常存、讀、改、刪都對；另一個分頁打開看到一樣的", async () => {
    const db = shelfDb(), one = db.tab(), two = db.tab();
    await one.addBook(book()); await one.saveChapters("b1", [page()]); await one.saveProgress(place("b1", 0.4)); await one.saveAnnotations([note()]);
    await one.updateBook(book("b1", { title: "改名" })); await two.hydrateReadingStorage();
    assert.deepEqual([two.loadBooks()[0].title, (await two.loadChapters("b1"))[0].paragraphs, (await two.loadProgress("b1"))?.scrollPosition, (await two.loadAnnotations("b1", 0)).length], ["改名", ["河"], 0.4, 1]);
    await one.deleteBook("b1");
    assert.ok(Object.values(db.data).every(rows => rows.size === 0));
});

test("刪掉的書：晚到的改名、內文、進度、批註都不會把它寫回來；別頁重開書架也看不到舊的", async () => {
    const db = shelfDb(), one = db.tab(), two = db.tab();
    await one.addBook(book()); await one.saveChapters("b1", [page()]); await one.saveProgress(place()); await one.saveAnnotation(note());
    await two.hydrateReadingStorage(); await two.loadChapters("b1"); await two.loadProgress("b1"); await two.loadAnnotations("b1", 0);
    await one.deleteBook("b1");
    await two.updateBook(book()); await two.saveChapters("b1", [page()]); await two.saveProgress(place()); await two.saveAnnotation(note()); await two.saveAnnotations([note("n2")]);
    assert.ok(Object.values(db.data).every(rows => rows.size === 0));
    await two.hydrateReadingStorage();
    assert.deepEqual([two.loadBooks(), await two.loadChapters("b1"), await two.loadProgress("b1"), await two.loadAnnotations("b1", 0)], [[], [], null, []]);
});

test("刪到一半出錯：書和內容都還在，不會只剩一半", async () => {
    const db = shelfDb(), one = db.tab();
    await one.addBook(book()); await one.saveChapters("b1", [page()]);
    db.fault.op = (name, kind) => { if (name === "progress" && kind === "delete") throw new Error("忙碌"); };
    await assert.rejects(one.deleteBook("b1"));
    assert.deepEqual([db.data.books.size, db.data.chapters.size], [1, 1]);
});

test("批註：只存一筆，原本的還看得到；拿到的那份不會被偷改；書號有冒號也讀得到", async () => {
    const db = shelfDb(), one = db.tab();
    await one.addBook(book()); await one.addBook(book("x:1"));
    await db.tab().saveAnnotation(note("舊的")); await one.saveAnnotation(note("新的"));
    const held = await one.loadAnnotations("b1", 0); assert.deepEqual(held.map(n => n.id), ["舊的", "新的"]);
    await one.saveAnnotation(note("再一則")); assert.equal(held.length, 2); assert.equal((await one.loadAnnotations("b1", 0)).length, 3);
    await one.saveAnnotations([note("n9", { bookId: "x:1" })]); assert.equal((await one.loadAnnotations("x:1", 0)).length, 1);
});

test("進度讀得慢，中間翻了頁：用新的；書照真正的時間排", async () => {
    const db = shelfDb(), one = db.tab(), slow = gate();
    await one.addBook(book()); await db.tab().saveProgress(place("b1", 0.1));
    db.delay.get = slow.shut; const reading = one.loadProgress("b1"); db.delay.get = undefined;
    await one.saveProgress(place("b1", 0.8)); slow.open();
    assert.equal((await reading)?.scrollPosition, 0.8); assert.equal((await one.loadProgress("b1"))?.scrollPosition, 0.8);
    await one.addBook(book("早", { createdAt: "2025-01-01T00:01:00+08:00" })); await one.addBook(book("晚", { createdAt: "2024-12-31T23:30:00Z" }));
    assert.deepEqual(one.loadBooks().map(b => b.id), ["b1", "晚", "早"]);
});

// ── 送給他的內容 ──
/** 查記憶停在半路，好在這時候收回、解除、刪角色 */
function asking(opts: Any = {}) {
    const { id } = newChar(), log = { query: "", sent: [] as Any[] };
    const session = chat.createOrGetSession(id);
    const lib = mountFile("lib/reading-engine.ts", "generateReadingChat", {
        "./clip-text": clip, "./chat-storage": chat, "./character-storage": chars, "./reading-storage": storage, "./settings-storage": settings, "./model-wrap": reply,
        "./memory-storage": { loadMemoryConfig: () => ({}) }, "./memory-injector": { formatCoreMemories: () => "", formatLongTermMemories: () => "" },
        "./memory-access": readerOf({ retrieveCoreMemoriesForPrompt: async () => { await opts.memory; return []; }, retrieveMemoriesForPrompt: async (_: string, query: string) => { log.query = query; return []; } }),
        "./short-term-assembler": { prepareShortTermContext: (_: string, __: string, o: Any) => ({ recentBlocks: [], truncatedHistory: o.history ?? [], unifiedRecentItems: [] }) },
        "./llm-prompt-assembler": { assemblePromptPayload: (input: Any) => [input] },
        "./chat-engine": { sendLLMRequest: async (_: Any, __: Any, messages: Any) => { log.sent.push(messages[0]); return opts.answer ? opts.answer() : "嗯。"; } },
        "./old-tool-results": oldTools, "./bilingual-prompt-defaults": { resolveBilingualPrompt: () => "" },
    }).out as typeof engine;
    const context = { chapterTitle: "一", chapterContent: "[1] 河邊", annotations: [], paragraphIndexes: [0] };
    return {
        id, log, say: (content: string) => chat.pushChatMessage({ sessionId: session.id, role: "user", content } as never),
        discuss: () => lib.generateReadingChat(session, book(), context, id),
        batch: () => lib.generateAnnotationBatch(book(), "一", [{ chapterIndex: 0, paragraphIndex: 7, text: "河邊" }], [], id),
        text: () => JSON.stringify(log.sent),
    };
}

test("討論：查記憶用看得到的最後一句；收回的不查也不送；表情不切半", async () => {
    const a = asking(); a.say("記得河堤嗎"); chat.retractChatMessage(a.say("藍色圍巾").id);
    await a.discuss(); assert.match(a.log.query, /記得河堤嗎/); assert.doesNotMatch(a.log.query, /藍色圍巾/);
    const b = asking(); b.say("一".repeat(799) + "🌟"); await b.discuss(); assert.ok((b.log.query as Any).isWellFormed());
    assert.match(b.text(), /🌟/);
});

test("送出前收回的話、解除的世界書，都照現在的送", async () => {
    const hold = gate(), a = asking({ memory: hold.shut });
    settings.saveWorldBooks([{ id: "w", name: "設定", entries: [{ uid: "1", content: "舊設定" }] }] as never);
    const bind = (ids: string[]) => { const all = settings.loadBindingConfig(); settings.saveBindingConfig({ ...all, globalDefaults: { ...all.globalDefaults, worldBookIds: ids } }); };
    bind(["w"]); a.say("早安"); const line = a.say("藍色圍巾"), going = a.discuss(); await tick();
    assert.equal(a.log.sent.length, 0); chat.retractChatMessage(line.id); bind([]); hold.open(); await going;
    const live = a.log.sent[0].history.filter((m: Any) => !m.isRetracted).map((m: Any) => m.content);
    assert.deepEqual(live, ["早安"]); assert.doesNotMatch(a.text(), /舊設定/);
});

test("等他回的時候把他刪掉：答覆和批註都不收", async () => {
    for (const kind of ["discuss", "batch"] as const) {
        const a = asking({ answer: () => { chars.saveCharacters([]); return "[批註:1]好[/批註]"; } });
        await assert.rejects(a[kind]() as Promise<unknown>, /角色不存在/);
    }
});

test("批註：一起寫了「無批註」不會丟掉其他的；一樣的只收一則；內文提到批註兩字不會被切斷", async () => {
    const a = asking({ answer: () => "[批註:1]這段[批註]很好[/批註]\n[批註:1]這段[批註]很好[/批註]\n[無批註]" });
    const got = await a.batch(); assert.deepEqual(got.map(n => [n.paragraphIndex, n.content]), [[7, "這段[批註]很好"]]);
    assert.deepEqual(await asking({ answer: () => "[無批註]" }).batch(), []);
});

test("動作：說明、圍起來的範例、心裡想的都不執行，字照留；照規定寫在最後的照做", () => {
    const run = (text: string) => engine.parseReadingDiscussResponse(text);
    for (const text of ["不要寫【刪除批註 ID=n1】", "格式是【修改批註 ID=n1】新字", "```\n【刪除批註 ID=n1】\n```\n這是範例", "【刪除批註 ID=n1】\n我只是示範"]) assert.deepEqual(run(text).actions, [], text);
    assert.equal(run("例如【刪除批註 ID=n1】").reply, "例如【刪除批註 ID=n1】");
    assert.deepEqual(run("<think>【刪除批註 ID=n1】</think>好啊。"), { reply: "好啊。", actions: [] });
    assert.deepEqual(run("好。\n【刪除批註 ID=n1】\n【修改批註 ID=n2】新字\n【新增批註 段落＝２】風大\n【新增批註 段落=2】風大").actions,
        [{ type: "delete_annotation", annotationId: "n1" }, { type: "update_annotation", annotationId: "n2", content: "新字" }, { type: "add_annotation", paragraphIndex: 1, content: "風大" }]);
    assert.equal(run("不用擔心，我寫在這\n【新增批註 段落=1】別怕").actions.length, 1);
    assert.equal(run("不能說出口的，【新增批註 段落=1】別怕").actions.length, 1);
});

// ── 匯入 ──
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
test("TXT：英文、數字、表情不變亂碼；別的編碼照樣認得", () => {
    for (const text of ["hello world!", "12345678", "😀😀😀😀", "河邊起霧了，我們往回走。"]) assert.equal(parser.decodeTxtArrayBuffer(bytes(text)).text, text);
    const gbk = new Uint8Array([0xba, 0xd3, 0xb1, 0xdf, 0xa3, 0xac, 0xce, 0xd2, 0xc3, 0xc7]); assert.equal(parser.decodeTxtArrayBuffer(gbk.buffer).text, "河边，我们");
});

test("TXT：每行都像章名時留著原文；正常的章節照分", () => {
    assert.deepEqual(parser.parseTxtContent("第一回合我選了紅隊。\n第二回合他回家了。").chapters, [{ title: "全文", paragraphs: ["第一回合我選了紅隊。", "第二回合他回家了。"] }]);
    assert.deepEqual(parser.parseTxtContent("第一章 起\n雨\n第二章 落\n晴").chapters.map(c => [c.title, c.paragraphs]), [["第一章 起", ["雨"]], ["第二章 落", ["晴"]]]);
});

async function epub(html: string) {
    const zip = new (await import("jszip")).default();
    zip.file("META-INF/container.xml", '<container><rootfile full-path="b.opf"/></container>');
    zip.file("b.opf", '<package><metadata><dc:title>小冊</dc:title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>');
    zip.file("c.xhtml", `<html>${html}</html>`);
    return (await parser.parseEpubFile(await zip.generateAsync({ type: "arraybuffer" }))).chapters[0];
}
test("EPUB：製版標題不混進正文、跟標題一樣的台詞留著、註腳位置對；空的不當成一本書", async () => {
    const one = await epub("<head><title>製版用</title></head><body><h1>停</h1><p>你說什麼？</p><p>停</p></body>");
    assert.deepEqual([one.title, one.paragraphs], ["停", ["你說什麼？", "停"]]);
    assert.deepEqual(await epub("<head><title>開場</title></head><body><p>開場</p><p>雨</p></body>"), { title: "開場", paragraphs: ["雨"] });
    const ref = '<a epub:type="noteref" href="#n">1</a>', def = '<aside epub:type="footnote" id="n">註</aside>';
    const alone = await epub(`<body><p>首段</p><p>${ref}</p>${def}</body>`); assert.deepEqual([alone.paragraphs, alone.footnotes?.map(f => [f.paragraphIndex, f.offset])], [["首段"], [[0, 2]]]);
    const lead = await epub(`<body><p>${ref} 甲${ref}乙</p>${def}</body>`); assert.deepEqual([lead.paragraphs, lead.footnotes?.map(f => f.offset)], [["甲乙"], [0, 1]]);
    await assert.rejects(epub("<body> </body>"), /沒有可以讀的文字/);
});

function pdfLib(opts: Any = {}) {
    const log = { closed: 0, revoked: 0, scripts: 0 };
    const at = (str: string, y: number) => ({ str, transform: [1, 0, 0, 1, 0, y] });
    const doc = {
        numPages: 1, getMetadata: async () => ({}), destroy: async () => { log.closed++; },
        getPage: async () => { if (opts.pageFails) throw new Error("斷線"); return { getTextContent: async () => ({ items: opts.items(at) }), getViewport: () => ({ height: 700 }) }; },
    };
    const window: Any = opts.offline ? {} : { pdfjsLib: { getDocument: () => ({ promise: opts.openFails ? Promise.reject(new Error("壞檔")) : Promise.resolve(doc) }) } };
    const lib = mountFile("lib/reading-parser.ts", "parsePdfPageRange", {}, {
        window, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => { log.revoked++; } },
        document: { createElement: () => ({ remove() {} }), head: { appendChild: (script: Any) => { log.scripts++; script.onerror(); } } },
    }).out as typeof parser;
    return { log, read: () => lib.parsePdfPageRange(new Blob(["x"]), { startPage: 1, endPage: 1 }) };
}
test("PDF 文字：短句留著、頁碼不算、英文單字不黏、中文不多空格", async () => {
    const lib = pdfLib({ items: (at: Any) => [at("別再來找我", 600), at("the", 500), at(" ", 500), at("window", 500), at("河", 400), at(" ", 400), at("邊", 400), at("- 3 -", 50)] });
    assert.deepEqual((await lib.read()).chunks[0].paragraphs, ["別再來找我", "the window", "河邊"]);
    assert.deepEqual([lib.log.closed, lib.log.revoked], [1, 1]);
});
test("PDF 出錯：讀到一半壞了也關檔；沒網路載不到，下次會重抓", async () => {
    const half = pdfLib({ pageFails: true }); await assert.rejects(half.read(), /斷線/); assert.deepEqual([half.log.closed, half.log.revoked], [1, 1]);
    const bad = pdfLib({ openFails: true }); await assert.rejects(bad.read(), /壞檔/); assert.equal(bad.log.revoked, 1);
    const off = pdfLib({ offline: true }); await assert.rejects(off.read(), /沒有載入/); await assert.rejects(off.read(), /沒有載入/); assert.equal(off.log.scripts, 2);
});

test("PDF 畫面：離開就關檔，還沒開好就離開的也關", async () => {
    for (const early of [false, true]) {
        const hold = gate(); let closed = 0;
        const doc = { numPages: 1, destroy: () => { closed++; }, getPage: async () => { throw new Error("不畫"); } };
        const window = Object.assign(new EventTarget(), { pdfjsLib: { getDocument: () => ({ promise: hold.shut }) } });
        const view = mountFile("components/reading/reading-pdf-viewer.tsx", "PdfPageRenderer", { "@/lib/reading-storage": { loadRawFileBlob: async () => new Blob(["x"]) } }, { window });
        view.render({ bookId: "b1" }); await tick(); await tick();
        if (early) { view.leave(); hold.open(doc); } else { hold.open(doc); await tick(); assert.equal(closed, 0); view.leave(); }
        await tick(); assert.equal(closed, 1);
    }
});

// ── 書架 ──
async function shelf(opts: Any = {}) {
    const box = { books: [...(opts.books ?? [])] as Any[], removed: 0, alerts: [] as string[] };
    let active = true;
    const view = mountFile("components/reading/reading-shelf.tsx", "ReadingShelf", {
        "./reading-shelf.module.css": styles, "./reading-book-art": art, "@/lib/reading-parser": parser, "@/lib/kv-db": { kvGet: () => "", kvSet() {}, kvRemove() {} },
        "@/lib/reading-storage": {
            ...storage, loadBooks: () => box.books, loadProgress: opts.progress ?? (async () => null), addBook: async (row: Any) => { box.books = [row, ...box.books]; },
            saveChapters: async () => { if (opts.saveFails) throw new Error("寫不進去"); }, deleteBook: async (id: string) => { box.removed++; await opts.deleting; if (opts.deleteFails && !opts.stillGone) throw opts.deleteFails; box.books = box.books.filter(b => b.id !== id); if (opts.deleteFails) throw opts.deleteFails; },
        },
        "react/jsx-runtime": (() => { const jsx = (type: unknown, props: Any) => { if (props["data-shelf-row"] === "" && props.ref) props.ref.current ??= row; if (props.className === "ruler" && props.ref) props.ref.current ??= { offsetHeight: 260 }; return { type, props }; }; return { jsx, jsxs: jsx, Fragment: "f" }; })(),
    }, { ResizeObserver: class { observe() {} disconnect() {} }, window: { setTimeout: () => 1, clearTimeout() {} }, CSS: { escape: (text: string) => text }, confirm: () => true, alert(text: string) { box.alerts.push(text); }, console: { ...console, error() {} } });
    const row = { clientWidth: 390, clientHeight: 310, scrollLeft: 0, getBoundingClientRect: () => ({ top: 100 }), querySelector: () => null, querySelectorAll: () => [], closest: () => ({ clientWidth: 390, clientHeight: 720, getBoundingClientRect: () => ({ width: 390, top: 0 }) }) };
    const draw = () => view.render({ active, onOpenBook() {} }) as Any[];
    const app = {
        box, draw, back: () => { active = false; draw(); active = true; draw(); }, on: (id: string) => draw().find(x => x.props["data-book"] === id)?.props, aria: (label: string) => draw().find(x => x.props["aria-label"] === label)?.props,
        put: async (name: string, text: string) => { await draw().find(x => x.props.type === "file")!.props.onChange({ target: { files: [new File([text], name)], value: name } }); await tick(); },
    };
    draw(); await tick(); draw(); return app;
}
test("匯入：有字的上架；空白的、內文沒存成的都不上架並說明", async () => {
    const good = await shelf(); await good.put("河.txt", "河邊起霧了。"); assert.equal(good.box.books.length, 1); assert.equal(good.aria("匯入失敗"), undefined);
    for (const text of ["", " \n\t　"]) { const blank = await shelf(); await blank.put("空.txt", text); assert.equal(blank.box.books.length, 0); assert.ok(blank.draw().some(x => String(x.props.children).includes("沒有可以讀的文字"))); }
    const broken = await shelf({ saveFails: true }); await broken.put("河.txt", "河邊。"); assert.equal(broken.box.books.length, 0); assert.ok(broken.aria("匯入失敗"));
});
test("書架：搜尋前後空格不影響、慢到的舊進度不蓋新的、連按刪除只刪一次", async () => {
    const wind = { ...book("a"), title: "風的故事" };
    const find = await shelf({ books: [wind] }); find.aria("搜尋書籍").onChange({ target: { value: " 風的故事　" } }); assert.ok(find.on("a"));
    let n = 0; const slow = gate(), read = (progressFraction: number) => ({ chapterIndex: 0, progressFraction, lastReadAt: "2026-01-01T00:00:00Z" });
    const late = await shelf({ books: [wind], progress: async () => ++n === 1 ? slow.shut : read(0.8) });
    late.back(); await tick(); slow.open(read(0.1)); await tick(); assert.equal(late.aria("閱讀進度")["aria-valuenow"], 80);
    const hold = gate(), gone = await shelf({ books: [wind], deleting: hold.shut }); gone.on("a").onContextMenu({ preventDefault() {} });
    gone.aria("刪除《風的故事》").onClick(); gone.aria("刪除《風的故事》").onClick(); hold.open(); await tick(); await tick(); assert.deepEqual([gone.box.removed, gone.box.books.length], [1, 0]);
});

test("打開閱讀：書架讀不到有得重試、有得離開；換書整個換一份，不沿用上一本的頁碼", async () => {
    let fail = true, left = 0;
    const keys: unknown[] = [], jsx = (type: unknown, props: Any, key?: unknown) => { if (props.book) keys.push(key); return { type, props }; };
    const view = mountFile("components/reading/reading-app.tsx", "ReadingApp", {
        "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "f" }, "./reading-shelf.module.css": styles, "./reading-book.module.css": styles, "./reading-chrome.module.css": styles, "./reading-book-flight": { prefersStill: () => true },
        "@/lib/reading-storage": { hydrateReadingStorage: async () => { if (fail) throw new Error("讀不到"); } },
        "@/lib/reading-appearance": { ...appearance, loadReadingAppearance: () => appearance.DEFAULT_READING_APPEARANCE, loadReadingBackground: async () => null, loadReadingCustomFont: async () => null },
    });
    const draw = () => view.render({ onClose: () => { left++; } }) as Any[], press = (text: string) => draw().find(x => x.type === "button" && x.props.children === text)!.props.onClick();
    draw(); await tick(); press("返回"); assert.equal(left, 1);
    fail = false; press("再試一次"); await tick();
    for (const id of ["a", "b"]) { draw().find(x => x.props.onOpenBook)!.props.onOpenBook(book(id)); draw().find(x => x.props.book)!.props.onBack(); draw(); }
    assert.equal(new Set(keys).size, 2); assert.deepEqual(keys.at(-1), "b");
});

test("劃線、批註、書籤：存、併、刪；刪書一起刪、別本不動；刪他的批註會記下那幾段", async () => {
    const db = shelfDb(), tab = db.tab();
    await tab.addBook(book()); await tab.addBook(book("b2"));
    const mark = (id: string, bookId = "b1", over = {}) => ({ id, bookId, kind: "text" as const, chapterIndex: 0, paragraphIndex: 0, start: 0, end: 1, quote: "河", createdAt: "2026-01-0" + id.at(-1) + "T00:00:00Z", ...over });
    assert.equal(await tab.saveMark(mark("m1")), true); await tab.saveMark(mark("m2")); await tab.saveMark(mark("m3", "b2"));
    await tab.saveMark(mark("m4"), ["m1"]);
    assert.deepEqual((await tab.loadMarks("b1")).map(item => item.id), ["m2", "m4"]);
    assert.equal(await tab.saveMark(mark("m9", "沒有這本")), false);
    const his = (id: string, paragraphIndex: number, bookId = "b1") => ({ id, bookId, chapterIndex: 0, paragraphIndex, characterId: "a", characterName: "周遠", content: "字", createdAt: "" });
    await tab.saveAnnotations([his("n1", 0), his("n2", 1), his("n3", 2), his("n4", 0, "b2")]);
    assert.deepEqual(await tab.countBookNotes("b1"), { marks: 2, notes: 3 });
    assert.equal((await tab.removeAnnotationsForGood("b1", ["n1", "n2", "n4"])).length, 2, "別本的不刪");
    assert.deepEqual((await tab.loadBookAnnotations("b1")).map(item => item.id), ["n3"]);
    assert.deepEqual([...await db.tab().loadNoteSkips("b1")], ["0:0", "0:1"], "重開也記得");
    await tab.clearNoteSkips("b1", [{ chapterIndex: 0, paragraphIndex: 0 }]); assert.deepEqual([...await tab.loadNoteSkips("b1")], ["0:1"]);
    await tab.deleteBook("b1");
    assert.deepEqual([...db.data.marks.keys()], ["m3"]); assert.equal(db.data.noteSkips.size, 0); assert.deepEqual([...db.data.annotations.keys()], ["n4"]);
});

test("RE43 PDF 原始檔案沒刪成：不當成都刪好了，書架說得出來；一般的書不受影響", async () => {
    const db = shelfDb(), tab = db.tab();
    await tab.addBook(book("p", { format: "pdf" })); await tab.addBook(book("t"));
    await tab.deleteBook("t");
    await assert.rejects(tab.deleteBook("p"), { name: "RawFileLeftError" });
    assert.equal(db.data.books.size, 0); assert.deepEqual(tab.loadBooks(), []);
    const remove = async (opts: Any) => { const s = await shelf({ books: [{ ...book("a"), title: "風的故事" }], ...opts }); s.on("a").onContextMenu({ preventDefault() {} }); s.aria("刪除《風的故事》").onClick(); await tick(); await tick(); return s; };
    const left = await remove({ deleteFails: Object.assign(new Error("留著"), { name: "RawFileLeftError" }), stillGone: true });
    assert.match(left.box.alerts[0], /原始檔案還留在手機裡/); assert.equal(left.on("a"), undefined);
    const kept = await remove({ deleteFails: new Error("忙碌") }); assert.match(kept.box.alerts[0], /沒有刪掉/); assert.ok(kept.on("a"));
});

test("QZ01、QZ02、QZ04、QZ05 上一行說是例句、說不想刪、一組例句連著寫：都不動批註；真的要動的照做", () => {
    const run = (text: string) => engine.parseReadingDiscussResponse(text);
    const cut = "【刪除批註 ID=n1】", fix = "【修改批註 ID=n1】新字";
    for (const text of ["我不會刪除，例如：\n" + cut, "我不會刪除，例如：\n\n- **" + cut + "**", "請不要這樣寫：\n" + fix, "我不想刪" + cut, "我不想刪：\n" + cut, "範例：" + cut + cut, "範例：" + cut + "、" + cut, "例如：\n" + cut + "\n" + fix]) {
        assert.deepEqual(run(text).actions, [], text); assert.ok(run(text).reply.includes("批註 ID=n1"), "字照留");
    }
    for (const text of ["好，我拿掉。\n" + cut, "這則不要了：\n" + cut, "我改寫成：\n" + fix, "特別想改這句：\n" + fix, "不想改了，直接刪掉" + cut, "不要再這樣寫了，改成：\n" + fix, "格式是【修改批註 ID=x】字，好，我改這則：\n" + fix]) assert.equal(run(text).actions.length, 1, text);
    assert.equal(run("例如：\n【新增批註 段落=1】風大").actions.length, 1, "新增照舊收");
});

test("QZ03 同一行說是舉例的 [批註:1]…[/批註]：不貼到書上，字照留；平常寫的照貼", () => {
    const run = (text: string) => engine.parseReadingDiscussResponse(text);
    const shown = run("舉例： [批註:1]這只是示範[/批註]"); assert.deepEqual(shown.actions, []); assert.match(shown.reply, /這只是示範/);
    assert.deepEqual(run("我寫一句。[批註:1]風大[/批註]").actions, [{ type: "add_annotation", paragraphIndex: 0, content: "風大" }]);
});

test("RE137 進度沒讀到：不說成未開始閱讀；真的沒看過的照舊", async () => {
    for (const fails of [true, false]) {
        const app = await shelf({ books: [{ ...book("a"), title: "風的故事" }], progress: async () => { if (fails) throw new Error("斷線"); return null; } });
        app.on("a").onContextMenu({ preventDefault() {} });
        assert.equal(app.draw().some(x => x.props.children === "未開始閱讀"), !fails); assert.equal(app.draw().some(x => x.props.children === "進度暫時讀不到"), fails);
    }
});

test("RE142 讀不出來的字型：說一聲、不存，原本的外觀照舊；好的照存", async () => {
    for (const bad of [true, false]) {
        const saved: string[] = [];
        const view = mountFile("components/reading/reading-app.tsx", "ReadingApp", {
            "./reading-shelf.module.css": styles, "./reading-book.module.css": styles, "./reading-chrome.module.css": styles, "./reading-book-flight": { prefersStill: () => true }, "@/lib/reading-storage": { hydrateReadingStorage: async () => {} },
            "@/lib/reading-appearance": { ...appearance, loadReadingAppearance: () => appearance.DEFAULT_READING_APPEARANCE, saveReadingAppearance: (next: Any) => { saved.push("外觀"); return next; }, loadReadingBackground: async () => null, loadReadingCustomFont: async () => null, saveReadingCustomFont: async () => { saved.push("字型"); } },
        }, { URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, document: { fonts: { add() {} } }, FontFace: class { async load() { if (bad) throw new Error("壞檔"); } } });
        const draw = () => view.render({ onClose() {} }) as Any[]; draw(); await tick();
        const save = draw().find(x => x.props.onSaveAppearance)!.props.onSaveAppearance(appearance.DEFAULT_READING_APPEARANCE, { backgroundFile: null, clearBackground: false, customFontFile: new File(["x"], "a.ttf"), clearCustomFont: false });
        if (bad) await assert.rejects(save, /字型檔讀不出來/); else await save;
        assert.deepEqual(saved, bad ? [] : ["外觀", "字型"]);
    }
});

test("QZ24 批註的提示詞預覽也有她寫的字，跟真的送出去的一樣", async () => {
    const { id } = newChar(), chapter = { id: "c", bookId: "b1", index: 0, title: "一", paragraphs: ["春天想喝檸檬茶"] };
    const mark = { id: "m", kind: "text", bookId: "b1", chapterIndex: 0, paragraphIndex: 0, start: 0, end: 2, quote: "春天", content: "我以前也等過夜車", createdAt: "2026-01-01T00:00:00Z" };
    assert.match(JSON.stringify((await engine.previewReadingAnnotationPrompt(book("b1") as Any, chapter as Any, [], id, [mark as Any])).messages), /等過夜車/);
});

// ── 標「低」的（2026-12-29） ──
test("匯入：檔案最後多一個換行不會把整份併成一段；全形章號也分章", () => {
    const three = ["霧起了。", "河很寬。", "他回家了。"]; for (const tail of ["", "\n", "\n\n"]) assert.deepEqual(parser.parseTxtContent(three.join("\n") + tail).chapters[0].paragraphs, three);
    assert.equal(parser.parseTxtContent("一\n二\n\n三\n四").chapters[0].paragraphs.length, 2);
    assert.deepEqual(parser.parseTxtContent("第１章 起\n雨\n第２章 落\n晴").chapters.map(c => c.title), ["第１章 起", "第２章 落"]);
});

test("旗子、合起來的表情：斷行和書脊書名都不拆開；一般書名照舊", () => {
    const lines = wrap.wrapTextToLines("甲🇹🇼🇯🇵", 2, text => [...text].length); assert.ok(lines.every(line => [...line].filter(c => /\p{Regional_Indicator}/u.test(c)).length % 2 === 0)); assert.equal(lines.join(""), "甲🇹🇼🇯🇵");
    for (const n of [23, 24]) assert.doesNotMatch(art.spineTitle("書".repeat(n) + "👩‍🌾" + "後面還有字").text, /\u200D…|👩…/);
    assert.equal(art.spineTitle("河邊的霧").text, "河邊的霧"); assert.equal(art.spineTitle("書".repeat(26)).text, "書".repeat(25) + "…");
});

test("新增批註和內容中間空了一行：照樣接回去；兩個動作之間空行不亂接", () => {
    const run = (text: string) => engine.parseReadingDiscussResponse(text).actions;
    assert.deepEqual(run("好。\n【新增批註 段落=1】\n\n霧很好看"), [{ type: "add_annotation", paragraphIndex: 0, content: "霧很好看" }]);
    assert.equal(run("【新增批註 段落=1】\n\n【刪除批註 ID=n1】").filter(a => a.type === "add_annotation").length, 0);
});

test("打開閱讀：背景圖還在讀就離開，不留下沒回收的；沒離開照樣換上", async () => {
    for (const quit of [true, false]) {
        const slow = gate(), made: string[] = [];
        const view = mountFile("components/reading/reading-app.tsx", "ReadingApp", {
            "./reading-shelf.module.css": styles, "./reading-book.module.css": styles, "./reading-chrome.module.css": styles, "./reading-book-flight": { prefersStill: () => true }, "@/lib/reading-storage": { hydrateReadingStorage: async () => {} },
            "@/lib/reading-appearance": { ...appearance, loadReadingAppearance: () => appearance.DEFAULT_READING_APPEARANCE, loadReadingBackground: () => slow.shut, loadReadingCustomFont: async () => null },
        }, { URL: { createObjectURL: () => { made.push("x"); return "blob:x"; }, revokeObjectURL() {} } });
        view.render({ onClose() {} }); if (quit) view.leave(); slow.open(new Blob(["圖"])); await tick(); assert.equal(made.length, quit ? 0 : 1);
    }
});

test("RE106 批註寫到上限停在半句：最後那則不留，前面寫完的照收；有說完的、平常收尾的都不動", async () => {
    const run = async (text: string, finish = "length") => {
        const { id } = newChar(), said: string[] = [];
        const lib = mountFile("lib/reading-engine.ts", "generateAnnotationBatch", {
            "./clip-text": clip, "./chat-storage": chat, "./character-storage": chars, "./reading-storage": storage, "./settings-storage": settings, "./model-wrap": reply, "./llm-cut": { ...cuts, noticeLlmCut: (reason: string) => { said.push(reason); } },
            "./memory-storage": { loadMemoryConfig: () => ({}) }, "./memory-injector": { formatCoreMemories: () => "", formatLongTermMemories: () => "" }, "./memory-access": readerOf({ retrieveCoreMemoriesForPrompt: async () => [], retrieveMemoriesForPrompt: async () => [] }),
            "./short-term-assembler": { prepareShortTermContext: () => ({ recentBlocks: [], truncatedHistory: [], unifiedRecentItems: [] }) }, "./llm-prompt-assembler": { assemblePromptPayload: () => [] }, "./old-tool-results": oldTools, "./bilingual-prompt-defaults": { resolveBilingualPrompt: () => "" },
            "./chat-engine": { sendLLMRequest: async (_: Any, __: Any, ___: Any, ____: Any, _____: Any, options: Any) => { options.onFinishReason(finish); return text; } },
        }).out as typeof engine;
        const got = await lib.generateAnnotationBatch(book() as Any, "一", [0, 1].map(paragraphIndex => ({ chapterIndex: 0, paragraphIndex, text: "河邊" })) as Any, [], id);
        assert.deepEqual(said, [finish], "內容可能不完整的提醒照舊"); return got.map(item => item.content);
    };
    assert.deepEqual(await run("[批註:1]霧很好看。[/批註]\n[批註:2]我們說好在"), ["霧很好看。"]);
    assert.deepEqual(await run("[批註:1]霧很好看。[/批註]\n[批註:2]我們說好了。"), ["霧很好看。", "我們說好了。"]);
    assert.deepEqual(await run("[批註:1]霧很好看[/批註]\n[批註:2]再走一段", "stop"), ["霧很好看", "再走一段"]); assert.deepEqual(await run("[批註:1]我們說好在"), ["我們說好在"]);
});

test("RE21 EPUB 書名：寫在 CDATA 裡的讀得到；書名本來就有 &lt; 這幾個字時照樣，不多解一次", async () => {
    const titled = async (title: string) => {
        const zip = new (await import("jszip")).default();
        zip.file("META-INF/container.xml", '<container><rootfile full-path="b.opf"/></container>');
        zip.file("b.opf", `<package><metadata><dc:title>${title}</dc:title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`);
        zip.file("c.xhtml", "<html><p>雨</p></html>");
        return (await parser.parseEpubFile(await zip.generateAsync({ type: "arraybuffer" }), "檔名.epub")).title;
    };
    assert.equal(await titled("<![CDATA[晴天]]>"), "晴天");
    assert.equal(await titled("寫出 &amp;lt;"), "寫出 &lt;");
    assert.equal(await titled("茶 &amp; 雨"), "茶 & 雨");
});
