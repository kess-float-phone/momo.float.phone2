import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { deleteScene, getScene, loadScene, saveScene } from "../../components/world-builder/scene-db";
import { createSceneObject } from "../../components/world-builder/scene-store";
import "./helpers/fake-idb";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";

const dir = "components/world-builder/";
const net = globalThis.fetch;
const clock = Date.now;
test.afterEach(() => { globalThis.fetch = net; Date.now = clock; });

const model = () => new Response(new Blob(["model"]));
const gate = () => { let open!: () => void; const wait = new Promise<void>(r => { open = r; }); return { open, wait }; };
/** 讓下一次讀附件卡住 */
const holdFetch = () => {
    const reached = gate(), release = gate();
    globalThis.fetch = (async () => { reached.open(); await release.wait; return model(); }) as typeof fetch;
    return { reached, release };
};
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test("同一毫秒新建兩份，各自留著", async () => {
    Date.now = () => 1800000000000;
    const [a, b] = await Promise.all(["甲", "乙"].map(n => saveScene(n, [])));
    assert.notEqual(a, b);
    assert.equal((await getScene(a))?.name, "甲");
    assert.equal((await getScene(b))?.name, "乙");
});

test("附件讀不到整次不寫，舊存檔原樣；錯誤說得出是哪個模型", async () => {
    const id = await saveScene("屋", [createSceneObject("light://spot", "舊燈")]);
    globalThis.fetch = (async () => { throw new Error("gone"); }) as typeof fetch;
    await assert.rejects(saveScene("屋", [createSceneObject("blob:x", "新桌")], id), /儲存失敗.*新桌/);
    await assert.rejects(saveScene("另一間", [createSceneObject("blob:x", "新桌")]), /儲存失敗/);
    assert.equal((await loadScene(id))?.objects[0].name, "舊燈");
});

test("同一個模型只讀一次", async () => {
    let count = 0;
    globalThis.fetch = (async () => { count += 1; return model(); }) as typeof fetch;
    await saveScene("一排", Array.from({ length: 20 }, () => createSceneObject("blob:y", "桌")));
    assert.equal(count, 1);
});

test("覆蓋途中被刪掉不復活；晚到的舊儲存不蓋新的；比較早按的先寫完，後按的照樣寫得進", async () => {
    const gone = await saveScene("甲", []);
    let held = holdFetch();
    let late = saveScene("甲", [createSceneObject("blob:a", "桌")], gone);
    await held.reached.wait;
    await deleteScene(gone);
    held.release.open();
    await assert.rejects(late, /刪掉/);
    assert.equal(await getScene(gone), null);
    await assert.rejects(saveScene("甲", [], gone), /刪掉/);

    const id = await saveScene("屋", []);
    held = holdFetch();
    late = saveScene("屋", [createSceneObject("blob:b", "舊")], id);
    await held.reached.wait;
    await saveScene("屋", [createSceneObject("light://spot", "新")], id);
    held.release.open();
    await assert.rejects(late, /更新過/);
    assert.equal((await getScene(id))?.objects[0].name, "新");

    const first = saveScene("屋", [createSceneObject("light://spot", "先按")], id);
    const second = saveScene("屋", [createSceneObject("light://spot", "後按")], id);
    await Promise.all([first, second]);
    assert.equal((await getScene(id))?.objects[0].name, "後按");
});

type Item = { id: string; name: string; objects: unknown[]; updatedAt: number };
const item = (id: string): Item => ({ id, name: id, objects: [], updatedAt: 0 });
function modal(mode: "save" | "load", db: Record<string, unknown> = {}) {
    const loaded: unknown[] = [], saved: boolean[] = [];
    let closed = 0;
    const c = mountFile(dir + "SceneSaveLoadModal.tsx", "SceneSaveLoadModal", {
        "./scene-db": { getAllScenes: async () => [item("A"), item("B")], loadScene: async () => null, saveScene: async () => "x", ...db },
    }, { console: { warn() { } } });
    const render = (open = true) => c.render({ open, mode, currentObjects: [], onLoad: (o: unknown) => loaded.push(o), onSaved: (v: boolean) => saved.push(v), onClose: () => { closed += 1; } });
    const text = () => render().map(n => n.props.children).filter(x => typeof x === "string").join("|");
    const button = (label: string, index = 0) => render().filter(n => n.type === "button" && n.props.children === label)[index]?.props;
    const input = () => render().find(n => n.props.className === "wb-modal-input")!.props;
    render();
    return { render, text, button, input, loaded, saved, closed: () => closed };
}

test("存檔寫不進去：留著名稱、顯示原因；連按只存一次", async () => {
    let writes = 0;
    const done = gate();
    const slow = modal("save", { saveScene: async () => { writes += 1; await done.wait; } });
    slow.input().onChange({ target: { value: "屋" } });
    const enter = slow.input().onKeyDown;
    enter({ key: "Enter" }); enter({ key: "Enter" });
    assert.equal(writes, 1);
    assert.equal(slow.button("儲存").disabled, true);
    done.open(); await tick();
    assert.deepEqual([slow.saved, slow.closed()], [[true], 1]);

    const full = modal("save", { saveScene: async () => { throw new Error("QuotaExceeded"); } });
    full.input().onChange({ target: { value: "屋" } });
    await full.button("儲存").onClick();
    assert.equal(full.input().value, "屋");
    assert.match(full.text(), /儲存失敗/);
    assert.doesNotMatch(full.text(), /Quota/);
    assert.deepEqual([full.saved, full.closed()], [[], 0]);
});

test("寫入中途關掉視窗：照樣回報存好了，但標明已經關掉", async () => {
    const done = gate();
    const m = modal("save", { saveScene: async () => { await done.wait; } });
    m.input().onChange({ target: { value: "屋" } });
    const p = m.button("儲存").onClick();
    m.render(false);
    done.open(); await p;
    assert.deepEqual([m.saved, m.closed()], [[false], 0]);
});

test("載入：只套用最後按的那個；刪掉的有提示；清單讀不到不說成沒存檔", async () => {
    const slow = gate();
    const m = modal("load", { loadScene: async (id: string) => { if (id === "A") await slow.wait; return { objects: [id] }; } });
    await tick();
    const a = m.button("載入", 0).onClick();
    await m.button("載入", 1).onClick();
    slow.open(); await a;
    assert.deepEqual(m.loaded, [["B"]]);

    const gone = modal("load");
    await tick();
    await gone.button("載入").onClick();
    assert.match(gone.text(), /刪掉/);
    assert.equal(gone.closed(), 0);

    const broken = modal("load", { getAllScenes: async () => { throw new Error("storage"); } });
    await tick();
    assert.match(broken.text(), /讀不到存檔清單/);
    assert.doesNotMatch(broken.text(), /暫無存檔/);
    assert.ok(broken.button("重試"));
});

test("關掉重開，上一輪晚到的清單不套用", async () => {
    const slow = gate();
    let calls = 0;
    const m = modal("load", { getAllScenes: async () => { if (calls++ === 0) { await slow.wait; return [item("舊")]; } return []; } });
    m.render(false); m.render(); await tick();
    slow.open(); await tick();
    assert.match(m.text(), /暫無存檔/);
});

test("打字的欄位裡不當場景快捷鍵，滑桿照常", () => {
    const typing = localFn(dir + "WorldBuilder.tsx", "isTypingTarget");
    for (const type of ["text", "number", "password", "search"]) assert.equal(typing({ tagName: "INPUT", type }), true, type);
    assert.equal(typing({ tagName: "TEXTAREA" }), true);
    for (const type of ["range", "checkbox", "color"]) assert.equal(typing({ tagName: "INPUT", type }), false, type);
    assert.equal(typing({ tagName: "BODY" }), false);
    assert.equal(typing(null), false);
});

test("只改燈光也算沒存；陣列帶著燈光設定", () => {
    const mark = localFn(dir + "WorldBuilder.tsx", "sceneMark");
    const lamp = createSceneObject("light://spot", "燈");
    assert.notEqual(mark([lamp]), mark([{ ...lamp, light: { ...lamp.light!, intensity: 0 } }]));

    let made: ReturnType<typeof createSceneObject>[] = [];
    const source = { ...lamp, light: { ...lamp.light!, color: "red", intensity: 0 } };
    localFn(dir + "WorldBuilder.tsx", { has: "spacing === 0", inner: true }, {
        objects: [source], THREE, createSceneObject, pushHistory: () => { }, setObjects: (fn: (v: never[]) => typeof made) => { made = fn([]); },
    })(source.id, 0, 3, 1);
    assert.equal(made.length, 2);
    for (const copy of made) {
        assert.deepEqual(copy.light, source.light);
        assert.notEqual(copy.light, source.light);
    }
});

test("偏好：kv 晚讀完照樣套用，先前改過的不被蓋掉", () => {
    let stored: string | null = null;
    const slot: unknown[] = [];
    let at = 0;
    const react = {
        useState: (init: unknown) => { const i = at++; if (!(i in slot)) slot[i] = init; return [slot[i], (v: unknown) => { slot[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(slot[i]) : v; }]; },
        useRef: (current: unknown) => slot[at++] ??= { current },
        useCallback: (fn: unknown) => fn,
        useEffect: () => { },
    };
    const host = mountFile(dir + "SettingsModal.tsx", "useSceneSettings", { react, "@/lib/kv-db": { kvGet: () => stored, kvSet: () => { } } });
    const hook = () => { at = 0; return host.out.useSceneSettings(); };
    hook().update({ shadows: true });
    stored = JSON.stringify({ avatarMotion: false, shadows: false, snap: true });
    hook().reload();
    const { settings } = hook();
    assert.deepEqual([settings.avatarMotion, settings.snap, settings.shadows], [false, true, true]);
});

test("面板：尺寸晚到照目前的軸；觸控中斷就停；間距要是完整而算得出的數字", async () => {
    const size = gate();
    const calls: unknown[][] = [];
    const c = mountFile(dir + "PropertyPanel.tsx", "PropertyPanel", { three: THREE, "./scene-store": { getModelSize: async () => { await size.wait; return [1, 2, 3]; } } });
    const selected = createSceneObject("blob:o", "桌");
    const render = () => c.render({ selected, onArray: (...x: unknown[]) => calls.push(x) });
    const by = (name: string) => render().find(n => n.props.className === name)!.props;
    by("wb-array-toggle").onClick();
    render().find(n => n.type === "button" && n.props.children === "Y")!.props.onClick();
    render();
    size.open(); await tick();
    by("wb-array-apply").onClick({});
    assert.deepEqual(calls.pop()!.slice(1), [1, 3, 2]);

    by("wb-array-toggle").onClick();
    for (const value of ["1,000", "2\n3", "1e308", "", "0"]) {
        by("wb-spacing-input num-field").onChange({ target: { value } });
        by("wb-array-apply").onClick({});
    }
    assert.equal(calls.length, 0);

    const head = by("wb-float-header");
    head.onPointerDown({ pointerId: 1, clientX: 10, clientY: 10, target: { setPointerCapture() { } } });
    head.onPointerCancel({ pointerId: 1 });
    head.onPointerMove({ clientX: 90, clientY: 90 });
    assert.equal(by("wb-float-panel").style.transform, "translate(0px, 0px)");
});
