// 築境生成、匯入、素材庫與 Tripo 路由的修正（全部用假網址和替身，不打真服務）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as flow from "../../components/world-builder/generate-flow";
import * as store from "../../components/world-builder/scene-store";
import { getAllModels, getUserCategories, saveModel } from "../../components/world-builder/model-db";
import "./helpers/fake-idb";

const dir = "components/world-builder/";

function load(file: string, imports: Record<string, unknown>, env: Record<string, unknown> = {}) {
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
        fileName: file,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const out: Record<string, any> = {};
    Function("exports", "require", ...Object.keys(env), js)(out, (id: string) => imports[id] ?? {}, ...Object.values(env));
    return out;
}

/** 最小的 React 替身：狀態放陣列，事件後自己再 render 一次 */
function mount(file: string, imports: Record<string, unknown>, env: Record<string, unknown> = {}) {
    const slots: any[] = [];
    let cursor = 0;
    const effects: (() => void)[] = [];
    const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
    const react = {
        useState(initial: unknown) {
            const i = cursor++;
            if (!(i in slots)) slots[i] = initial;
            return [slots[i], (next: any) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
        },
        useRef(initial: unknown) { return slots[cursor++] ??= { current: initial }; },
        useMemo(fn: () => unknown, deps: unknown[]) {
            const i = cursor++;
            if (!same(slots[i]?.deps, deps)) slots[i] = { value: fn(), deps };
            return slots[i].value;
        },
        useEffect(fn: () => any, deps: unknown[]) {
            const i = cursor++, prev = slots[i];
            if (same(prev?.deps, deps)) return;
            effects.push(() => { prev?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
        },
    };
    const jsx = (type: unknown, props: any) => ({ type, props });
    const Component = load(file, { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...imports }, env).default;
    return (props: Record<string, unknown>) => {
        cursor = 0;
        const root = Component(props);
        for (const run of effects.splice(0)) run();
        const nodes: any[] = [];
        const walk = (node: any) => {
            if (Array.isArray(node)) return node.forEach(walk);
            if (!node?.props) return;
            nodes.push(node);
            walk(node.props.children);
        };
        walk(root);
        return nodes;
    };
}

const button = (nodes: any[], text: string) => nodes.find((n) => n.type === "button" && n.props.children === text)?.props;
const byClass = (nodes: any[], name: string) => nodes.find((n) => n.props.className === name)?.props;
const links = (nodes: any[]) => nodes.filter((n) => n.type === "a").map((n) => [n.props.href, n.props.children]);
const json = (x: unknown) => Response.json(x);

function generate(opts: { fetch?: (url: string, body: any) => Response | undefined; save?: () => void } = {}) {
    const saved: any[] = [];
    let open = true;
    const render = mount(dir + "GenerateModal.tsx", {
        "./generate-flow": flow,
        "./WbConfirm": { default: "confirm" },
        "@/lib/kv-db": { kvGet: () => "test-key", kvSet() {} },
        "./model-db": { saveModel: async (m: unknown) => { opts.save?.(); saved.push(m); } },
        "./model-optimize": { optimizeModelBlob: async (b: Blob) => b },
    }, {
        setTimeout: (done: () => void) => done(),
        document: { hidden: false },
        fetch: async (url: string, init?: { body?: unknown }) => {
            const custom = opts.fetch?.(url, init?.body);
            if (custom) return custom;
            if (url.includes("/status/")) return json({ status: "success", modelUrl: "https://example.test/a.glb" });
            if (url.startsWith("https://")) return new Response("data");
            return json({ taskId: "task" });
        },
    });
    const draw = () => render({
        open, categories: ["匯入"], characters: [{ id: "a", name: "甲" }],
        onClose() { open = false; }, onModelAdded() {},
    });
    draw();
    const press = (text: string) => button(draw(), text).onClick();
    const describe = (value: string) => draw().find((n) => n.props.placeholder?.includes("描述")).props.onChange({ target: { value } });
    return { draw, press, describe, saved, reopen() { open = true; }, isOpen: () => open, progress: () => byClass(draw(), "wb-modal-progress")?.children };
}

test("沒下載成功的成品：之後再生成、收下別的，取回連結都還在，丟棄才清掉", async () => {
    let n = 0;
    const g = generate({
        fetch: (url) => {
            if (url.endsWith("/generate")) n++;
            if (url.includes("/status/")) return json({ status: "success", modelUrl: `https://example.test/${n}.glb` });
            if (url.endsWith("/1.glb")) return new Response("", { status: 403 });
            return undefined;
        },
    });
    g.describe("第一件");
    await g.press("開始生成");
    assert.deepEqual(links(g.draw()), [["https://example.test/1.glb", "手動下載模型"]]);
    g.describe("第二件");
    await g.press("重新生成");
    assert.deepEqual(links(g.draw()), [["https://example.test/1.glb", "手動下載先前的「第一件」（文字生成）"]]);
    await g.press("新增到庫");
    assert.equal(g.saved.length, 1);
    assert.equal(g.isOpen(), false);
    g.reopen();
    assert.equal(links(g.draw()).length, 1);
    g.press("✕");
    g.draw().find((x) => x.type === "confirm").props.onConfirm();
    g.reopen();
    assert.equal(links(g.draw()).length, 0);
});

test("綁骨失敗：已經做好的基礎模型還拿得回來", async () => {
    const g = generate({ fetch: (url, body) => (url.endsWith("/animate") && String(body).includes('"rig"') ? json({ error: "動畫任務建立失敗" }) : undefined) });
    g.press("角色化身");
    g.draw().find((n) => n.type === "select").props.onChange({ target: { value: "a" } });
    g.draw().find((n) => n.props.type === "file").props.onChange({ target: { files: [new File(["x"], "甲.png", { type: "image/png" })] } });
    await g.press("開始生成");
    assert.match(g.progress(), /動畫任務建立失敗.*基礎模型/);
    assert.deepEqual(links(g.draw()), [["https://example.test/a.glb", "手動下載模型"]]);
});

test("任務結束狀態用中文說明", async () => {
    for (const [status, words] of [["expired", "任務已過期"], ["banned", "禁止"], ["failed", "生成失敗"], ["cancelled", "已取消"]]) {
        const g = generate({ fetch: (url) => (url.includes("/status/") ? json({ status, error: status }) : undefined) });
        g.describe("小屋");
        await g.press("開始生成");
        assert.ok(g.progress().includes(words), `${status}: ${g.progress()}`);
    }
});

test("新增到庫失敗留著成品可再按；自訂分類不能空白或叫全部", async () => {
    let fail = true;
    const g = generate({ save: () => { if (fail) throw new Error("quota"); } });
    g.describe("小屋");
    await g.press("開始生成");
    await g.press("新增到庫");
    assert.match(g.progress(), /失敗/);
    assert.ok(button(g.draw(), "新增到庫"));
    fail = false;
    g.press("自訂");
    await g.press("新增到庫");
    assert.match(g.progress(), /分類名/);
    g.draw().find((n) => n.props.placeholder === "輸入新分類名").props.onChange({ target: { value: " 全部 " } });
    await g.press("新增到庫");
    assert.match(g.progress(), /保留字/);
    assert.equal(g.saved.length, 0);
});

test("匯入：空檔、保留字都擋下並提示；沒擋的名稱會修剪", async () => {
    const writes: any[] = [];
    const run = async (file: File, custom?: string) => {
        const render = mount(dir + "ImportModal.tsx", { "./model-db": { saveModel: async (m: unknown) => { writes.push(m); } } });
        const draw = () => render({ open: true, categories: [], onClose() {}, onModelAdded() {} });
        draw().find((n) => n.props.type === "file").props.onChange({ target: { files: [file] } });
        if (custom !== undefined) {
            button(draw(), "自定義").onClick();
            draw().find((n) => n.props.placeholder === "輸入新分類名").props.onChange({ target: { value: custom } });
        }
        await button(draw(), "新增到庫").onClick();
        return byClass(draw(), "wb-modal-progress")?.children;
    };
    assert.match(await run(new File([], "空.glb")), /空的/);
    assert.match(await run(new File(["x"], "屋.glb"), "全部"), /保留字/);
    assert.equal(writes.length, 0);
    await run(new File(["x"], " 屋 .glb"), " 家具 ");
    assert.deepEqual([writes[0].name, writes[0].category], ["屋", "家具"]);
});

test("素材庫：舊資料裡叫「全部」的分類可以單獨看", () => {
    const render = mount(dir + "ModelPalette.tsx", { "./scene-store": store, "./thumbnail-generator": { getThumbnail: async () => "" } });
    const draw = () => render({ userModels: [{ id: "q", name: "桌", category: "全部" }], onPlace() {} });
    const items = () => draw().filter((n) => n.props.className === "wb-model-item").length;
    const tabs = () => draw().filter((n) => n.type === "button" && n.props.children === "全部");
    const total = items();
    tabs()[1].props.onClick();
    assert.equal(items(), 1);
    tabs()[0].props.onClick();
    assert.equal(items(), total);
});

test("只列分類不建立臨時網址，讀模型照樣有", async () => {
    await saveModel({ name: "樣品", category: "匯入", blob: new Blob(["m"]) });
    const make = URL.createObjectURL;
    let made = 0;
    URL.createObjectURL = (b) => { made++; return make(b); };
    try {
        assert.deepEqual(await getUserCategories(), ["匯入"]);
        assert.equal(made, 0);
        assert.match((await getAllModels())[0].blobUrl!, /^blob:/);
    } finally {
        URL.createObjectURL = make;
    }
});

function route(name: string, reply: unknown = { data: { task_id: "t", image_token: "u" } }) {
    const calls: any[] = [];
    const tripo = { tripoFetch: async (_url: string, init: unknown) => { calls.push(init); return json(reply); } };
    const module = load(`app/api/tripo/${name}/route.ts`, {
        "next/server": { NextResponse: { json: (x: unknown, init?: ResponseInit) => Response.json(x, init) } },
        "../proxy-fetch": tripo, "../../proxy-fetch": tripo,
    });
    const post = (body: unknown) => module.POST(
        new Request("http://localhost", { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) }),
        { params: Promise.resolve({ taskId: "t" }) },
    );
    return { calls, post };
}

test("路由：金鑰去空白、圖種照實際、看不懂的面數不送單", async () => {
    for (const name of ["verify", "animate", "generate"]) {
        const r = route(name, { code: 0, data: { task_id: "t" } });
        await r.post({ apiKey: "  test  ", mode: "rig", taskId: "x", prompt: "屋" });
        assert.equal(r.calls[0].headers.Authorization, "Bearer test", name);
    }
    const r = route("generate");
    const form = new FormData();
    form.set("apiKey", "test");
    form.append("files", new File(["x"], "a.webp", { type: "image/webp" }));
    form.append("files", new File(["x"], "b.JPEG"));
    await r.post(form);
    assert.deepEqual(JSON.parse(r.calls.at(-1).body).files.map((f: { type: string }) => f.type), ["webp", "jpg"]);
    const bad = route("generate");
    form.set("faceLimit", "1,000");
    assert.equal((await bad.post(form)).status, 400);
    assert.equal(bad.calls.length, 0);
});

test("路由：金鑰不對講金鑰不對，其他查不到仍是任務不存在，訊息不帶金鑰", async () => {
    const denied = await route("status/[taskId]", { code: 1002, message: "auth" }).post({ apiKey: "secret-test" });
    assert.equal(denied.status, 401);
    const text = await denied.text();
    assert.match(text, /API Key/);
    assert.doesNotMatch(text, /secret-test/);
    const missing = await route("status/[taskId]", { code: 2001 }).post({ apiKey: "test" });
    assert.equal((await missing.json()).error, "任務不存在");
});
