// 漫卷的章節清單、選角設定、資源頁：晚到的結果不蓋掉現在的、只存改過的、看不到的不列。
import { newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/vn-storage";
import * as runs from "../../lib/generation-runs";
import * as assets from "../../lib/vn-asset-storage";
import * as builtin from "../../lib/vn-builtin-scenes";
import * as theme from "../../lib/theme-storage";
import { previewVnPromptPayload } from "../../lib/vn-engine";
import { kvSet } from "../../lib/kv-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
// 存圖會用到瀏覽器的讀檔器
(globalThis as Any).FileReader = class {
    result = ""; onload?: () => void;
    readAsDataURL(file: Blob) { void file.arrayBuffer().then(data => { this.result = `data:${file.type};base64,${Buffer.from(data).toString("base64")}`; this.onload?.(); }); }
};
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise<void>(done => setImmediate(done)); };
const gate = () => { let open!: (value?: Any) => void; const wait = new Promise<Any>(done => open = done); return { open, wait }; };
const byClass = (nodes: Any[], name: string, i = 0) => nodes.filter(n => n.props.className === name)[i]?.props;
const byLabel = (nodes: Any[], name: string) => nodes.find(n => n.props["aria-label"] === name)?.props;
const button = (nodes: Any[], name: string) => nodes.find(n => n.type === "button" && n.props.children === name)?.props;
const text = (nodes: Any[]) => JSON.stringify(nodes.map(n => n.props.children));
const event = { stopPropagation() {} };
// 不標成圖片：存檔時才不會走瀏覽器的圖片處理
const blob = () => new Blob(["x"], { type: "application/octet-stream" });

function chapters() {
    const id = `c${Math.random()}`, sid = db.createOrGetVnSession(id).id;
    const mock = { sum: async () => "摘要", calls: 0 };
    const ui = mountFile("components/vn/vn-chapters.tsx", "VnChapters", {
        "@/lib/character-storage": { loadCharacters: () => [{ id, name: "甲" }] },
        "@/lib/vn-storage": db, "@/lib/generation-runs": runs,
        "@/lib/use-generation-running": { useGenerationRunning: runs.isGenerationRunning, useGenerationFailure() {} },
        "@/lib/vn-chapter": { autoVnChapterTitle: (n: number) => `第 ${n}` },
        "@/lib/vn-engine": { summarizeVnChapter: () => { mock.calls++; return mock.sum(); } },
        "@/lib/usage-log": { explainRequestFailure: (error: Error) => error.message },
    });
    const view = () => ui.render({ characterId: id, onSelect() {} });
    const list = () => db.createOrGetVnSession(id).chapters;
    return { sid, mock, view, list };
}

test("章節：連按只開一章；歸檔後照常開下一章", () => {
    const r = chapters();
    const open = byClass(r.view(), "vnc-new").onClick;
    open(); open();
    assert.equal(r.list().length, 1);
    db.archiveChapter(r.sid, 0);
    byClass(r.view(), "vnc-new").onClick();
    assert.equal(r.list().length, 2);
});

test("整理記憶：原文沒變就存；等待中被刪、改、多一則就不存、說明原因、不自己重送", async () => {
    for (const kind of ["沒變", "刪", "改", "加"]) {
        const r = chapters();
        db.startNewChapter(r.sid, "雨夜");
        const message = db.pushVnMessage({ sessionId: r.sid, chapterIndex: 0, role: "user", rawContent: "原句" });
        db.archiveChapter(r.sid, 0);
        const reply = gate();
        r.mock.sum = () => reply.wait;
        const pending = byLabel(r.view(), "生成全域記憶").onClick();
        await tick();
        if (kind === "刪") db.deleteVnMessage(message.id);
        if (kind === "改") db.editVnMessage(message.id, "新句");
        if (kind === "加") db.pushVnMessage({ sessionId: r.sid, chapterIndex: 0, role: "assistant", rawContent: "後到" });
        reply.open("摘要");
        await pending;
        assert.equal(r.list()[0].summaryContent, kind === "沒變" ? "摘要" : undefined, kind);
        assert.equal(r.mock.calls, 1);
        assert.equal(r.view().some(n => n.props.role === "alert"), kind !== "沒變", kind);
    }
});

function select() {
    const state = { people: [{ id: "a", name: "甲", personality: `${"字".repeat(19)}😃` }], summary: "自訂總結", bilingual: "自訂翻譯", books: [] as Any[] };
    const picked: string[] = [], drafts = new Map<string, unknown[]>();
    const open = () => {
        const ui = mountFile("components/vn/vn-select.tsx", "VnSelect", {
            "@/lib/character-storage": { loadCharacters: () => state.people },
            "@/lib/character-view": { visibleCharacters: (_: string, list: unknown) => list },
            "@/lib/use-page-draft": { usePageDraft: (key: string, empty: unknown[]) => [drafts.get(key) ?? empty, (next: unknown[]) => next.length ? drafts.set(key, next) : drafts.delete(key)] },
            "@/lib/desktop-config": { APP_PLAIN_DESCRIPTIONS: {} },
            "@/lib/app-styles": { savedAppStyle: () => ({ id: "a" }) },
            "@/lib/vn-engine": { DEFAULT_VN_SUMMARY_PROMPT: "預設總結" },
            "@/lib/bilingual-prompt-defaults": { DEFAULT_VN_BILINGUAL_PROMPT: "預設翻譯" },
            "@/lib/memory-storage": { loadMemoryConfig: () => ({ vnSummaryPrompt: state.summary }), saveMemoryConfig: (v: Any) => { state.summary = v.vnSummaryPrompt; } },
            "@/lib/vn-storage": {
                getVnStorageVersion: () => 0, loadVnSessions: () => state.books, loadVnConfig: (key: string) => key === "bilingualTranslationPrompt" ? state.bilingual : "1",
                saveVnConfig: (key: string, v: string) => { if (key === "bilingualTranslationPrompt") state.bilingual = v; },
            },
        });
        const view = () => ui.render({ onSelect: (id: string) => picked.push(id), onOpenAssets() {} });
        return {
            view,
            settings: () => byLabel(view(), "設定").onClick(),
            panel: (i: number) => byClass(view(), "vns-prompt-toggle", i).onClick(),
            type: (label: string, value: string) => byLabel(view(), label).onChange({ target: { value } }),
        };
    };
    return { state, picked, open };
}

test("提示詞：只存改過的那一個；沒存就離開，草稿還在並標示未儲存", () => {
    const r = select();
    let ui = r.open();
    ui.settings();
    r.state.summary = "別處剛改";
    ui.panel(1);
    ui.type("雙語提示詞", "新翻譯");
    assert.equal(r.state.bilingual, "自訂翻譯");
    byClass(ui.view(), "vns-asset-entry-btn").onClick();
    ui = r.open(); // 去資源庫再回來是重新掛上的畫面
    ui.settings();
    assert.ok(text(ui.view()).includes("（未儲存）"));
    ui.panel(1);
    assert.equal(byLabel(ui.view(), "雙語提示詞").value, "新翻譯");
    button(ui.view(), "儲存").onClick();
    assert.deepEqual([r.state.summary, r.state.bilingual], ["別處剛改", "新翻譯"]);
});

test("恢復預設：兩個都收著時只打開，看得到目標再按一次才改", () => {
    const r = select(), ui = r.open();
    ui.settings();
    button(ui.view(), "恢復預設提示詞").onClick();
    assert.equal(byLabel(ui.view(), "歸檔總結提示詞").value, "自訂總結");
    button(ui.view(), "恢復預設提示詞").onClick();
    button(ui.view(), "儲存").onClick();
    assert.deepEqual([r.state.summary, r.state.bilingual], ["預設總結", "自訂翻譯"]);
});

test("選角：摘要不切半個表情；展開時看得到新章；角色不在了就進不去", () => {
    const r = select(), ui = r.open();
    assert.ok(byClass(ui.view(), "vns-strip-sub").children.isWellFormed());
    r.state.books = [{ characterId: "a", chapters: [{ index: 0, title: "新章" }] }];
    byClass(ui.view(), "vns-frame").onClick();
    assert.ok(text(ui.view()).includes("新章"));
    button(ui.view(), "開始").onClick();
    assert.deepEqual(r.picked, ["a"]);
    r.state.people = [];
    button(ui.view(), "開始").onClick();
    assert.deepEqual(r.picked, ["a"]);
    assert.equal(byClass(ui.view(), "vns-frame"), undefined);
});

function studio() {
    kvSet("ai_phone_vn_scenes_v1", "[]");
    kvSet("ai_phone_vn_sprites_v1", "[]");
    return mountStudio();
}

/** 不清資料，直接掛上資源頁 */
function mountStudio() {
    const notices: string[] = [], reads: string[] = [];
    const mock = { save: null as null | (() => Promise<string>), clean: async () => ({ removedPixels: 3, blob: blob() }) };
    const spy = {
        ...theme,
        saveThemeAssetFromBlob: (b: Blob, type: Any, id?: string) => theme.saveThemeAssetFromBlob(b, type, id),
        getThemeAssetDataUrl: (id: string) => { reads.push(id); return theme.getThemeAssetDataUrl(id); },
    };
    const people = [{ id: "a", name: "甲" }, { id: "b", name: "乙" }];
    const pickable = people.slice(0, 1);
    const ui = mountFile("components/vn/vn-asset-page.tsx", "VnAssetPage", {
        "react-dom": { createPortal: (node: unknown) => node },
        "@/lib/vn-asset-storage": {
            ...assets,
            // 畫面給的是假檔案，換成讀得到的
            addVnScene: async (c: string, n: string) => { await mock.save?.(); return assets.addVnScene(c, n, blob()); },
        },
        "@/lib/vn-builtin-scenes": builtin, "@/lib/theme-storage": spy,
        "@/lib/character-storage": { loadCharacters: () => people },
        "@/components/ui/use-character-view": { useVisibleCharacters: () => pickable },
        "@/lib/image-background-removal": { removeConnectedEdgeBackgroundFromDataUrl: () => mock.clean() },
    }, { document: { body: {}, querySelector: () => null }, setTimeout: () => 0 });
    const view = () => ui.render({ onNotice: (message: string) => notices.push(message) });
    view();
    return {
        notices, reads, mock, view,
        choose: (id: string) => byLabel(view(), "角色").onChange({ target: { value: id } }),
        spriteTab: () => byClass(view(), "vna-tab", 1).onClick(),
        add: (name: string) => view().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{ name: `${name}.png`, type: "image/png" }], value: "" } }),
        input: () => byClass(view(), "vna-naming-input"),
        confirm: () => button(view(), "確認"),
    };
}

test("命名：組字中不送出、連按只存一張、長檔名不切半、立繪同名擋下", async () => {
    const r = studio();
    r.add(`${"晴".repeat(29)}🌧`);
    assert.ok(r.input().value.isWellFormed());
    r.input().onChange({ target: { value: "山" } });
    r.input().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } });
    await tick();
    assert.equal(assets.loadVnScenes().length, 0);
    const save = r.confirm().onClick;
    await Promise.all([save(), save()]);
    assert.equal(assets.loadVnScenes().length, 1);
    assert.equal(r.input(), undefined);

    await assets.addVnSprite("a", "笑", blob());
    r.spriteTab();
    r.choose("a");
    r.add("笑");
    assert.equal(r.confirm().disabled, true);
    r.input().onChange({ target: { value: "哭" } });
    assert.equal(r.confirm().disabled, false);
});

test("存圖：失敗要說、名稱留著可再試；晚到的結果不關掉新的命名框", async () => {
    const r = studio();
    r.add("山");
    r.mock.save = async () => { throw new Error("容量不足"); };
    const log = console.error;
    console.error = () => {};
    await r.confirm().onClick();
    console.error = log;
    assert.equal(r.input().value, "山");
    assert.ok(r.notices.at(-1)?.includes("沒有存起來"));
    assert.ok(r.view().some(n => n.props.role === "alert"));
    const slow = gate();
    r.mock.save = () => slow.wait;
    const pending = r.confirm().onClick();
    button(r.view(), "取消").onClick();
    r.add("海");
    slow.open();
    await pending;
    assert.equal(r.input().value, "海");
    assert.deepEqual(assets.loadVnScenes().map(s => s.name), ["山"]);
});

test("清單：隱藏角色的不列也不讀圖；只看甲時含共用場景；缺圖不會一直載入", async () => {
    studio();
    const hidden = await assets.addVnScene("b", "乙的臥室", blob());
    await assets.addVnScene("", "海", blob());
    kvSet("ai_phone_vn_scenes_v1", JSON.stringify([...assets.loadVnScenes(), { id: "lost", characterId: "a", name: "舊", assetId: "不在了" }]));
    const again = mountStudio();
    again.view();
    await tick();
    again.choose("a");
    assert.equal(byClass(again.view(), "vna-count").children, assets.loadVnScenes("a").length);
    assert.ok(!text(again.view()).includes("乙的臥室"));
    assert.ok(!again.reads.includes(hidden.assetId));
    again.view().filter(n => n.props.className === "vna-card" && n.props["data-kind"] === "scene")[1].props.onClick();
    await tick();
    assert.ok(text(again.view()).includes("讀不到這張圖"));
    assert.ok(!text(again.view()).includes("載入中"));
});

test("去底：進行中其他張不能按；期間刪掉的立繪不會把圖存回去", async () => {
    studio();
    const first = await assets.addVnSprite("a", "笑", blob());
    await assets.addVnSprite("a", "哭", blob());
    const page = mountStudio();
    page.spriteTab();
    page.view();
    await tick();
    const card = (i: number) => page.view().filter(n => n.props["data-kind"] === "sprite")[i].props.onClick();
    const slow = gate();
    page.mock.clean = () => slow.wait;
    card(0);
    byLabel(page.view(), "自動去底").onClick(event);
    page.view().find(n => n.props.onConfirm)!.props.onConfirm();
    button(page.view(), "完成").onClick();
    card(1);
    assert.equal(byLabel(page.view(), "自動去底").disabled, true);
    await assets.deleteVnSprite(first.id);
    slow.open({ removedPixels: 3, blob: blob() });
    await tick();
    assert.equal(await theme.getThemeAssetDataUrl(first.assetId), null);
    assert.equal(byLabel(page.view(), "自動去底").disabled, false);
});

test("叫「暫無」的唯一場景照樣列給模型；沒有場景時照舊說不要寫", async () => {
    kvSet("ai_phone_vn_scenes_v1", "[]");
    const id = newChar().id;
    const sent = async () => JSON.stringify((await previewVnPromptPayload(id, [])).messages);
    assert.equal(assets.getVnSceneNames(id), "暫無");
    assert.ok((await sent()).includes("目前沒有場景"));
    assets.addBuiltinVnScene(id, "builtin:vn/cafe", "暫無");
    assert.ok(!(await sent()).includes("目前沒有場景"));
});
