// 特調畫面：兩局不串線、存不進去的字留著、編輯器不改掉沒動的東西、上架只認送出去那一版
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import * as storage from "../../lib/mixology/storage";
import * as engine from "../../lib/mixology/engine";
import * as types from "../../lib/mixology/types";
import * as state from "../../lib/mixology/state";
import * as numbers from "../../lib/number-draft";
import type { MixCharacterCard, MixMaterial, MixRecipe } from "../../lib/mixology/types";

const GAME = "components/mixology/mixology-game.tsx";
const APP = "components/mixology/mixology-app.tsx";
const PANEL = "components/mixology/mechanism-panel.tsx";
const noop = () => undefined;

const card = (patch: Partial<MixCharacterCard> = {}) => ({ id: "mix_s_char", kind: "character", name: "夜間電台", charName: "小滿", openings: ["「晚安。」"], createdAt: 1, updatedAt: 1, ...patch }) as MixCharacterCard;
function table(): string {
    storage.saveMixMaterial(card());
    const recipe = { id: "r_screen", name: "試喝", slots: { character: [{ materialId: "mix_s_char" }] }, createdAt: 1, updatedAt: 1 } as unknown as MixRecipe;
    return engine.startMixSession(recipe).id;
}

/** 掛一個畫面元件；有 ref 的節點給替身，effect 才摸得到 */
function mountWithRefs(file: string, name: string, modules: Record<string, unknown>, node: unknown, globals: Record<string, unknown> = {}) {
    const jsx = (type: unknown, props: Record<string, any>) => { if (props.ref && typeof props.ref === "object") props.ref.current = node; return { type, props }; };
    return mountFile(file, name, { "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...modules }, globals);
}

test("背景另一局裝了同一件機括，對白只遞給點的那一局", () => {
    // 同一份模組裡：兩局共用通道表
    const shared: Record<string, unknown[]> = { a: [], b: [] };
    let at = "a";
    const frames: Record<string, any> = {};
    for (const id of ["a", "b"]) frames[id] = { contentWindow: { postMessage: (m: { type?: string }) => { if (m.type === "dialogue") shared[id].push(m); } } };
    const jsx = (type: unknown, props: Record<string, any>) => { if (props.ref && typeof props.ref === "object") props.ref.current = frames[at]; return { type, props }; };
    const one = mountFile(PANEL, "MixMechanismInline", { "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, "@/lib/mixology/types": types });
    const props = { materialId: "m", name: "手記", html: "", state: {}, store: {}, onStore: noop, onState: noop, onSay: noop };
    one.render({ ...props, sessionId: "a" });
    window.dispatchEvent(Object.assign(new Event("message"), { data: { source: "mix-panel", name: "boot" }, source: frames.a.contentWindow }));
    one.out.sendMixDialogue("m", { id: "3", text: "別局" }, "b");
    assert.equal(shared.a.length, 0, "別局的對白不能進這一局");
    one.out.sendMixDialogue("m", { id: "4", text: "本局" }, "a");
    assert.equal(shared.a.length, 1);
    assert.match(String(localFn(GAME, { has: "sendMixDialogue(materialId", inner: true })), /sessionId\)/);
});

function editorFor(sessionId: string, draft: string, turnIndex = 0) {
    const session = storage.getMixSession(sessionId)!;
    const seen = { closed: false, toast: "" };
    const save = localFn(GAME, "saveEdit", {
        editing: { id: session.turns[turnIndex].id, draft }, session, sessionId,
        setEditing: (v: unknown) => { if (v === null) seen.closed = true; },
        setSession: noop, getMixSession: storage.getMixSession, editMixTurn: engine.editMixTurn,
        onToast: (m: string) => { seen.toast = m; }, run: noop, regenerateMixTail: noop, doEditSync: noop,
    });
    return { save, seen };
}

test("編輯存不進去（空白、那一條已收回）時編輯框留著；存得進去照舊關上", () => {
    const id = table();
    const blank = editorFor(id, "   ");
    blank.save();
    assert.equal(blank.seen.closed, false);
    assert.match(blank.seen.toast, /不能為空/);

    const gone = editorFor(id, "打了很久的字");
    storage.saveMixSession({ ...storage.getMixSession(id)!, turns: [] });
    gone.save();
    assert.equal(gone.seen.closed, false);

    // 那一條不在了，點到旁邊也不能把字收掉
    let closed = false;
    localFn(GAME, { has: "mixTurnRawText(editingTurn)) setEditing", inner: true }, { editingTurn: undefined, editing: { draft: "字" }, mixTurnRawText: () => "", setEditing: () => { closed = true; } })();
    assert.equal(closed, false);

    const fine = editorFor(table(), "改好的開場");
    fine.save();
    assert.equal(fine.seen.closed, true);
});

test("組字中的 Enter 不送出；一般 Enter 照送", () => {
    let sent = 0;
    const onKeyDown = localFn(GAME, { has: "handleSend();", inner: true }, { handleSend: () => { sent += 1; } });
    const key = (composing: boolean) => ({ key: "Enter", shiftKey: false, keyCode: composing ? 229 : 13, nativeEvent: { isComposing: composing }, preventDefault: noop });
    onKeyDown(key(true));
    assert.equal(sent, 0);
    onKeyDown(key(false));
    assert.equal(sent, 1);
});

test("複製沒成功要說失敗；成功照舊說已複製", () => {
    const said: string[] = [];
    let ok = false;
    const copy = localFn(GAME, "copyTurn", {
        onToast: (m: string) => said.push(m), navigator: {},
        document: { createElement: () => ({ select: noop }), body: { appendChild: noop, removeChild: noop }, execCommand: () => ok },
    });
    copy({ text: "甲" });
    ok = true;
    copy({ text: "甲" });
    assert.deepEqual(said, ["複製失敗", "已複製"]);
});

test("調背景不能用畫面上的舊資料蓋掉剛寫好的回覆", () => {
    const id = table();
    const stale = storage.getMixSession(id)!;
    storage.saveMixSession({ ...stale, turns: [...stale.turns, { id: "t_new", role: "user", text: "剛寫的", createdAt: 2 } as never] });
    localFn(GAME, "setBgTune", { session: stale, sessionId: id, getMixSession: storage.getMixSession, saveMixSession: storage.saveMixSession, setSession: noop })({ mask: 10, blur: 0 });
    assert.equal(storage.getMixSession(id)!.turns.at(-1)!.text, "剛寫的");
    assert.equal(storage.getMixSession(id)!.bgTune!.mask, 10);
});

function saveInEditor(initial: Record<string, unknown>) {
    const view = mountFile("components/mixology/mixology-editor.tsx", "MixMaterialEditor", {
        "@/lib/mixology/types": types,
        "@/lib/mixology/prose": { applyMixFilterRules: (t: string) => t },
    }, { document: { querySelector: () => null } });
    let saved: any;
    const props = { kind: initial.kind, initial, onSave: (m: unknown) => { saved = m; }, onCancel: noop };
    const button = () => view.render(props).find((n) => n.type === "button" && n.props.className === "mix-brew-btn")!;
    button().props.onClick();
    const error = view.render(props).find((n) => n.props.className === "mix-form-error")?.props.children;
    return { saved, error };
}
const material = (patch: Record<string, unknown>) => ({ id: "m1", name: "甲", createdAt: 1, updatedAt: 1, ...patch });

test("編輯器原樣儲存：角色名、含水平線的開場、濾網空格都不變；卡名角色名相同的照舊", () => {
    const radio = saveInEditor({ ...card({ openings: ["上半\n---\n下半"] }) });
    assert.equal(radio.saved.charName, "小滿");
    assert.deepEqual(radio.saved.openings, ["上半\n---\n下半"]);
    assert.equal(saveInEditor({ ...card({ name: "小滿" }) }).saved.charName, "小滿");
    assert.equal(saveInEditor(material({ kind: "filter", rules: [{ find: " 好 ", replace: "改", mode: "context" }] })).saved.rules[0].find, " 好 ");
});

test("空機括不能存；濾網錯誤序號照畫面；缺欄位的舊資料打得開", () => {
    assert.ok(!saveInEditor(material({ kind: "mechanism" })).saved);
    assert.ok(!saveInEditor(material({ kind: "mechanism", trusted: true, panelHtml: "<p>舊稿</p>" })).saved);
    assert.ok(saveInEditor(material({ kind: "mechanism", panelHtml: "<p>介面</p>" })).saved);
    const bad = saveInEditor(material({ kind: "filter", rules: [{ find: "", replace: "", mode: "context" }, { find: "(", replace: "", mode: "context" }] }));
    assert.match(String(bad.error), /第 2 條/);
    assert.doesNotThrow(() => saveInEditor(material({ kind: "filter" })));
    assert.doesNotThrow(() => saveInEditor(material({ kind: "ticket" })));
    const preview = mountFile("components/mixology/mixology-preview.tsx", "mixMatHasAutoCover", { "@/lib/mixology/types": types });
    assert.equal(preview.out.mixMatHasAutoCover(material({ kind: "garnish" })), false);
});

function condition(when: unknown, varNames: string[] = ["分數"]) {
    const view = mountFile("components/mixology/slot-editor.tsx", "ConditionSheet", { "@/lib/number-draft": numbers });
    let saved: unknown = "沒存";
    const nodes = view.render({ kind: "garnish", materialName: "甲", when, varNames, onSave: (v: unknown) => { saved = v; }, onClose: noop });
    nodes.find((n) => n.props.className === "mix-brew-btn")!.props.onClick();
    return saved;
}

test("條件填得不能用就不存；正常的照舊存", () => {
    for (const bad of [
        { type: "keyword", words: [] },
        { type: "keyword", words: [" "] },
        { type: "keyword", words: Array.from({ length: 13 }, (_, i) => `詞${i}`) },
        { type: "keyword", words: ["雨"], within: 11 },
        { type: "turn", after: 10000 },
        { type: "turn", after: -1 },
        { type: "chance", percent: "" },
        { type: "var", name: "已移除", op: ">", value: "1" },
        { type: "var", name: "分數", op: "=", value: "字".repeat(81) },
    ]) assert.equal(condition(bad), "沒存", JSON.stringify(bad));
    assert.deepEqual(condition({ type: "turn", after: 5 }), { type: "turn", after: 5 });
    assert.deepEqual(condition({ type: "keyword", words: ["雨"], within: 10 }), { type: "keyword", words: ["雨"], within: 10 });
    assert.deepEqual(condition({ type: "chance", percent: 0 }), { type: "chance", percent: 0 });
});

test("一定上場的槽不給設條件，其他槽照舊可點", () => {
    const view = mountFile("components/mixology/slot-editor.tsx", "MixSlotEditor", { "@/lib/mixology/types": types, "@/lib/mixology/state": state });
    const when = (kind: string) => view.render({ kind, entries: [{ materialId: "x" }], resolve: () => null, varNames: [], onChange: noop, onPickMore: noop, onClose: noop })
        .find((n) => n.props.className === "mix-stack-when")!.type;
    assert.equal(when("persona"), "span");
    assert.equal(when("garnish"), "button");
});

test("上架途中又改過：標成有未上架修改；沒改過的標成已上架", async () => {
    const share = async (rename: boolean) => {
        const id = `mix_share_${rename}`;
        storage.saveMixMaterial(card({ id }));
        const sent = storage.getMixMaterial(id)!;
        await localFn(APP, "handleShareMaterial", {
            sharing: false, setSharing: noop, showStickyToast: noop, showToast: noop, refresh: noop,
            shareHallMaterial: async () => {
                await new Promise((r) => setTimeout(r, 5));
                if (rename) storage.saveMixMaterial({ ...sent, name: "新名字" } as MixMaterial);
                return { id: "cloud_1" };
            },
            markMixMaterialSynced: storage.markMixMaterialSynced,
        })(sent);
        return types.mixCloudState(storage.getMixMaterial(id)!);
    };
    assert.equal(await share(true), "dirty");
    assert.equal(await share(false), "synced");
});

test("面板：記住的值照字面嵌入、超大音訊拒收、收起後展開會重新量寬", () => {
    const observed: unknown[] = [];
    class Observer { observe(n: unknown) { observed.push(n); } disconnect() { /* 不用做事 */ } }
    const node = { getBoundingClientRect: () => ({ width: 180, height: 100 }) };
    const view = mountWithRefs(PANEL, "MixMechanismPanel", { "@/lib/mixology/types": types }, node, { ResizeObserver: Observer });
    assert.ok(view.out.buildPanelDoc("<html><head></head></html>", { 地點: "$& $1" }, {}, false).includes('"$& $1"'));
    assert.equal(view.out.audioToBlob(`data:audio/mpeg,${"a".repeat(24 * 1024 * 1024 + 1)}`), null);
    assert.equal(view.out.audioToBlob("data:audio/mpeg,abc").size, 3);

    const props = { materialId: "m", name: "手記", html: "", state: {}, store: {}, onStore: noop, onState: noop, onSay: noop, onBox: noop,
        layout: { x: 0, y: 0, w: 50, h: 50, collapsed: true } };
    // 收起時沒有舞台節點
    const jsx = (type: unknown, p: Record<string, any>) => { if (p.ref && typeof p.ref === "object") p.ref.current = p.className === "mix-panel-stage" ? node : p.ref.current; return { type, props: p }; };
    const folded = mountFile(PANEL, "MixMechanismPanel", { "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, "@/lib/mixology/types": types }, { ResizeObserver: Observer });
    observed.length = 0;
    const fold = () => folded.render(props).find((n) => n.props.className === "mix-panel-fold")!;
    fold().props.onClick();
    folded.render(props);
    assert.equal(observed.length, 1);
});

test("對白遞出去的字照畫面，不帶強調符號；作者頭像不切半個字", () => {
    let said = "";
    const prose = mountFile("components/mixology/prose-view.tsx", "renderParagraph");
    const paragraph = { type: "para", segments: [{ type: "dialogue", text: "「我~想~你」", inner: [{ type: "text", text: "我" }, { type: "accent", text: "想" }, { type: "text", text: "你" }] }] };
    const tree = prose.out.renderParagraph(paragraph, 0, { actions: [{ key: "m", icon: "★" }], idPrefix: "A", onTap: (_: string, __: string, t: string) => { said = t; } });
    const find = (n: any): any => Array.isArray(n) ? n.map(find).find(Boolean) : n?.props ? (n.props.className === "mix-say-btn" ? n : find(n.props.children)) : undefined;
    find(tree).props.onClick();
    assert.equal(said, "我想你");

    const shared = mountFile("components/mixology/mixology-shared.tsx", "AuthorAvatar");
    assert.equal(shared.out.AuthorAvatar({ name: "🙂甲" }).props.children, "🙂");
    assert.equal(shared.out.AuthorAvatar({ name: "乙丙" }).props.children, "乙");
});

test("音訊放完會通知介面，再點同一句才能重放", () => {
    const posted: { type?: string; id?: string }[] = [];
    let end: () => void = noop;
    const handlePlay = localFn(PANEL, "handlePlay", { audioToBlob: () => ({}), playMixAudio: (_: unknown, hooks: { onEnd: () => void }) => { end = hooks.onEnd; } });
    handlePlay({ id: "句1", audio: "x" }, "m", undefined, undefined, (p: { type?: string; id?: string }) => posted.push(p));
    assert.equal(posted.length, 0);
    end();
    assert.deepEqual(posted, [{ type: "play-end", id: "句1" }]);
});
