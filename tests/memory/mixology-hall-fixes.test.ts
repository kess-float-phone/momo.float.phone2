// 特調大廳：自己的作品不被封成別人的、本機修改不被蓋掉、條件不遺失、未公開內容不送出、重試不重複、總數重新數
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as db from "../../lib/mixology/storage";
import * as types from "../../lib/mixology/types";
import * as parts from "../../lib/mixology/hall-parts";
import * as client from "../../lib/mixology/hall-client";
import { kvSet } from "../../lib/kv-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const later = () => { let done!: (v?: any) => void, fail!: (e: unknown) => void; const promise = new Promise<any>((a, b) => { done = a; fail = b; }); return { promise, done, fail }; };
const HALL = "components/mixology/mixology-hall.tsx";
const by = (nodes: any[], className: string) => nodes.find(n => n.props.className === className)?.props;
const button = (nodes: any[], label: string) => nodes.find(n => n.type === "button" && (n.props.children === label || n.props["aria-label"] === label))?.props;
const note = (id: string) => ({ id, authorId: "me", authorName: "甲", content: id });

async function thread(mock: Record<string, unknown>) {
    const changes: number[] = [];
    let confirm: any;
    const ui = mountFile(HALL, "CommentThread", { "@/lib/mixology/hall-client": { fetchHallComments: async () => [note("舊")], postHallComment: async () => note("新"), deleteHallComment: async (id: string) => [id], ...mock } });
    const draw = (targetId = "a") => ui.render({ type: "material", targetId, myId: "me", onToast: () => undefined, onCountChange: (n: number) => changes.push(n), requestConfirm: (c: any) => { confirm = c; } });
    draw();
    await tick();
    const type = (value: string) => by(draw(), "mix-input").onChange({ target: { value } });
    return { draw, changes, type, confirm: () => confirm.run() };
}
const shown = (nodes: any[]) => nodes.filter(n => n.props.className === "mix-comment-content").map(n => n.props.children);

test("評論：慢讀回不沖掉剛送的、讀失敗可重試、組字中不送出", async () => {
    const slow = later();
    let fails = true;
    const a = await thread({ fetchHallComments: () => slow.promise });
    a.type("新");
    button(a.draw(), "傳送").onClick();
    await tick();
    slow.done([]);
    await tick();
    assert.deepEqual(shown(a.draw()), ["新"]);

    const b = await thread({ fetchHallComments: async () => { if (fails) throw new Error("斷線"); return [note("舊")]; } });
    assert.equal(by(b.draw(), "mix-comment-empty"), undefined);
    fails = false;
    button(b.draw(), "重試").onClick();
    b.draw();
    await tick();
    assert.deepEqual(shown(b.draw()), ["舊"]);

    b.type("ㄚ");
    by(b.draw(), "mix-input").onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } });
    await tick();
    assert.deepEqual(b.changes, []);
    by(b.draw(), "mix-input").onKeyDown({ key: "Enter", nativeEvent: {} });
    await tick();
    assert.deepEqual(b.changes, [1]);
});

test("評論：刪掉回覆目標就取消回覆；送出途中改點別則會保留", async () => {
    const a = await thread({});
    button(a.draw(), "回覆").onClick();
    a.type("草稿");
    button(a.draw(), "刪除").onClick();
    a.confirm();
    await tick();
    assert.equal(by(a.draw(), "mix-comment-replying"), undefined);
    assert.equal(by(a.draw(), "mix-input").value, "草稿");

    const post = later();
    const b = await thread({ postHallComment: () => post.promise });
    b.type("首層");
    button(b.draw(), "傳送").onClick();
    button(b.draw(), "回覆").onClick();
    post.done(note("首層"));
    await tick();
    assert.ok(by(b.draw(), "mix-comment-replying"));
    b.draw("b");
    await tick();
    assert.equal(by(b.draw("b"), "mix-comment-replying"), undefined);
});

const entry = (id: string, authorId = "me") => ({ id, kind: "character", name: id, authorId, authorName: "甲", likeCount: 3, commentCount: 3, saveCount: 2, viewCount: 0, partNames: [],
    payload: { id, kind: "character", name: id, charName: id, openings: ["早"], createdAt: 1, updatedAt: 1 },
    parts: [{ id: "角", name: "角", kind: "character", authorId, material: { id: "角", kind: "character", name: "角", charName: "角", openings: ["早"] } }] });

async function hall(mode: "menu" | "hall", mock: Record<string, unknown> = {}, who: Promise<unknown> = Promise.resolve({ account: { id: "me" } })) {
    const ui = mountFile(HALL, "MixologyHall", {
        "@/lib/mixology/types": types, "@/lib/mixology/storage": db, "react-dom": { createPortal: (node: unknown) => node },
        "@/lib/account-client": { fetchCurrentAccount: () => who },
        "@/lib/mixology/hall-client": {
            fetchHallMaterials: async () => ({ entries: [entry("甲"), entry("乙")] }), fetchHallRecipes: async () => ({ entries: [entry("甲"), entry("乙")] }),
            fetchHallMaterial: async (id: string) => entry(id), fetchHallRecipe: async (id: string) => entry(id), markHallSaved: async () => ({ saveCount: 3 }), ...mock,
        },
    }, { document: { querySelector: () => ({}) } });
    const draw = (scope = "all", kind = "character") => ui.render({ mode, kind, scope, onToast: () => undefined, onImported: () => undefined });
    const cards = () => mode === "menu" ? draw().filter(n => n.props.stats) : draw().filter(n => n.props.className === "mix-recipe-card");
    const open = async (i = 0) => { cards()[i].props.onClick(); await tick(); };
    draw();
    await tick();
    return { draw, open, cards, title: () => by(draw(), "mix-sheet-title")?.children };
}
const reset = () => { for (const key of ["cabinet", "recipes"]) kvSet(`mixology_${key}_v1`, "[]"); };
const confirmNode = (nodes: any[]) => nodes.find(n => n.props.confirmText && n.props.onConfirm).props;

test("帳號還沒讀回來就按入櫃：自己的作品不被封成別人的，別人的照常", async () => {
    for (const authorId of ["me", "他"]) for (const mode of ["menu", "hall"] as const) {
        reset();
        const who = later();
        const read = { fetchHallMaterial: async (id: string) => entry(id, authorId), fetchHallRecipe: async (id: string) => entry(id, authorId) };
        const ui = await hall(mode, read, who.promise);
        await ui.open();
        by(ui.draw(), "mix-brew-btn").onClick();
        if (mode === "hall") confirmNode(ui.draw()).onConfirm();
        await tick();
        who.done({ account: { id: "me" } });
        await tick();
        const saved = mode === "menu" ? db.getMixMaterial("甲") : db.getMixRecipe("甲");
        assert.ok(saved, `${mode} ${authorId}`);
        assert.equal(Boolean(saved.imported), authorId !== "me", `${mode} ${authorId}`);
        if (mode === "hall") assert.equal(Boolean(db.getMixMaterial("角")?.imported), authorId !== "me");
    }
});

test("自己的配方有沒上架的修改時不被拉回蓋掉；已同步的照常拉回", async () => {
    for (const dirty of [true, false]) {
        reset();
        db.saveMixRecipe({ id: "r", name: "本機名稱", createdAt: 1, updatedAt: 1, slots: {} });
        db.markMixRecipeSynced("r", "甲");
        if (dirty) db.saveMixRecipe({ ...db.getMixRecipe("r")!, publishedAt: 1 });
        const ui = await hall("hall");
        await ui.open();
        by(ui.draw(), "mix-brew-btn").onClick();
        confirmNode(ui.draw()).onConfirm();
        await tick();
        assert.equal(db.getMixRecipe("r")?.name, dirty ? "本機名稱" : "甲");
    }
});

test("舊的詳情回應不關掉新開的、不退回剛按的讚；舊清單不蓋新清單；兩次評論增減都算", async () => {
    const slow = later();
    const a = await hall("menu", { fetchHallMaterial: (id: string) => id === "甲" ? slow.promise : Promise.resolve(entry(id)) });
    await a.open();
    button(a.draw(), "關閉").onClick();
    await a.open(1);
    slow.fail(new Error("慢回斷線"));
    await tick();
    assert.equal(a.title(), "乙");

    const full = later();
    const b = await hall("hall", { fetchHallRecipe: () => full.promise, toggleHallLike: async () => ({ liked: true, likeCount: 4 }) });
    await b.open();
    button(b.draw(), "按讚").onClick();
    await tick();
    full.done(entry("甲"));
    await tick();
    assert.equal(button(b.draw(), "按讚").children[1], 4);
    const count = b.draw().find(n => n.props.onCountChange)!.props.onCountChange;
    count(-1);
    count(-1);
    assert.match(JSON.stringify(b.cards()[0].props.children), /評論 1/);

    const first = later();
    let reads = 0;
    const c = await hall("menu", { fetchHallMaterials: async () => ++reads === 1 ? first.promise : { entries: [entry(reads === 2 ? "我的" : "新")] } });
    c.draw("mine");
    await tick();
    c.draw();
    await tick();
    first.done({ entries: [entry("舊")] });
    await tick();
    assert.equal(c.cards()[0].props.name, "新");
});

test("下架回應晚到只關那一篇", async () => {
    const gone = later();
    const ui = await hall("menu", { removeHallEntry: () => gone.promise });
    await ui.open();
    button(ui.draw(), "下架").onClick();
    confirmNode(ui.draw()).onConfirm();
    button(ui.draw(), "關閉").onClick();
    await ui.open(1);
    gone.done();
    await tick();
    assert.equal(ui.title(), "乙");
});

test("補封面只拍已上架的那個版本", async () => {
    reset();
    const ticket = (id: string) => ({ id, name: id, kind: "ticket" as const, previewRaw: id, contract: "約", renderHtml: "<b></b>", createdAt: 1, updatedAt: 1 });
    for (const id of ["改過", "同步"]) { db.saveMixMaterial(ticket(id)); db.markMixMaterialSynced(id, id); }
    db.saveMixMaterial({ ...db.getMixMaterial("改過")!, publishedAt: 1 } as never);
    const sent: string[] = [];
    const ui = await hall("menu", { fetchHallMaterials: async () => ({ entries: ["改過", "同步"].map(id => ({ ...entry(id), kind: "ticket" })) }), backfillHallThumb: async (id: string) => { sent.push(id); return ""; } });
    ui.draw("mine", "ticket");
    await tick();
    assert.deepEqual(sent, ["同步"]);
});

// ── 路由 ──

const ok = (data: unknown[] = []) => ({ ok: true, data, status: 200 });
const down = { ok: false, status: 503, error: "暫時離線" };
function api(page: string, db_: (path: string, init?: any) => unknown, extra: Record<string, unknown> = {}) {
    const route = mountFile(`app/api/mixology/${page}/route.ts`, "GET", {
        "next/server": { NextResponse: Response }, "@/lib/server/account-auth": { getCurrentAccount: async () => ({ id: "a", displayName: "甲" }) }, "@/lib/mixology/hall-parts": parts,
        "@/lib/server/mixology-supabase": { getMixologySupabaseConfig: () => ({}), mixologyRestFetch: async (p: string, i?: any) => db_(p, i), encodeMixologyFilter: encodeURIComponent, formatMixologyError: String, ...extra },
    }).out;
    return async (method: string, data: Record<string, unknown>): Promise<any> => {
        const query = method === "GET" ? `?${new URLSearchParams(data as Record<string, string>)}` : "";
        const res: Response = await route[method](new Request(`https://example.invalid/${page}${query}`, { method, ...(query ? {} : { body: JSON.stringify(data) }) }));
        return res.status === 302 ? { redirect: res.headers.get("Location") } : res.json();
    };
}
const card = { kind: "character", name: "甲", id: "人", payload: { name: "甲" } };
const material = { id: "m", kind: "base", name: "乙", payload: { content: "內容" } };
const when = { type: "chance", percent: 0 };
const recipeRow = { id: "杯", name: "綠茶", materials: [card, { ...material, when }, { id: "mix_builtin_base", kind: "base", name: "官方", builtin: true, when: { type: "turn", after: 5 } }] };

test("詳情讀回條件；材料查詢失敗不當成下架；讚讀不到不回沒按過", async () => {
    let broken = "";
    const call = api("hall", path => broken && path.startsWith(broken) ? down : path.startsWith("mixology_recipes?") ? ok([recipeRow]) : path.startsWith("mixology_items?") ? ok([card, material]) : ok());
    const read = () => call("GET", { type: "recipe", id: "杯" });
    const normal = await read();
    assert.deepEqual(normal.entry.parts.slice(1).map((p: any) => p.when), [when, { type: "turn", after: 5 }]);
    assert.equal(normal.entry.likedByMe, false);
    broken = "mixology_likes?";
    assert.equal((await read()).entry.likedByMe, undefined);
    broken = "mixology_items?";
    assert.equal((await read()).ok, false);
});

test("條件超過上限就擋下；上限內照收", () => {
    const run = (cond: unknown) => parts.normalizeRecipeParts([{ id: "人", kind: "character", name: "甲" }, { id: "m", kind: "base", name: "乙", when: cond }], { materialKinds: ["character", "base"], maxPayload: 100_000 });
    for (const cond of [{ type: "turn", after: 10000 }, { type: "keyword", words: Array(13).fill("詞") }, { type: "keyword", words: ["字".repeat(41)] }, { type: "var", name: "進度", op: "=", value: "字".repeat(81) }]) assert.ok("error" in run(cond));
    for (const cond of [{ type: "turn", after: 9999 }, { type: "keyword", words: Array(12).fill("字".repeat(40)) }, { type: "var", name: "進度", op: "=", value: "" }]) assert.ok("parts" in run(cond));
});

test("讚與收藏：總數重新數、只寫那一欄，寫不回去也回成功", async () => {
    const rows: Record<string, number> = { mixology_likes: 0, mixology_saves: 0 };
    const values: Record<string, unknown> = { id: "杯", like_count: 0, save_count: 0 };
    let patchFails = false;
    const call = api("hall", (path, init) => {
        const table = path.split("?")[0];
        if (table in rows) {
            if (init?.method === "POST") rows[table] += 1;
            if (init?.method === "DELETE") rows[table] -= 1;
            return ok(Array.from({ length: rows[table] }, () => ({ target_id: "杯" })));
        }
        if (init?.method === "PATCH") { if (patchFails) return down; Object.assign(values, JSON.parse(init.body)); return ok(); }
        return ok([{ ...values }]);
    });
    const send = (action: string) => call("PATCH", { type: "recipe", id: "杯", action });
    await Promise.all([send("toggle_like"), send("save")]);
    assert.deepEqual([values.like_count, values.save_count], [1, 1]);
    patchFails = true;
    assert.deepEqual([(await send("toggle_like")).ok, rows.mixology_likes], [true, 0]);
    patchFails = false;
    await send("save");
    assert.deepEqual([values.save_count, rows.mixology_saves], [1, 1]);
});

test("評論：超長整則退回、總數重新數、寫總數失敗仍回成功、最新的讀得到", async () => {
    const rows: any[] = [];
    let count = 30, mode = "";
    const call = api("comments", (path, init) => {
        if (init?.method === "POST") { rows.push({ ...JSON.parse(init.body), created_at: String(rows.length).padStart(4, "0") }); return ok([rows.at(-1)]); }
        if (init?.method === "PATCH") { if (mode === "write") throw new Error("斷線"); count = JSON.parse(init.body).comment_count; return ok(); }
        if (path.startsWith("mixology_comments?")) {
            if (mode === "count" && path.includes("select=id")) return down;
            const query = new URL(`https://example.invalid/${path}`).searchParams;
            const list = query.get("order") === "created_at.desc" ? [...rows].reverse() : rows;
            return ok(list.slice(0, Number(query.get("limit") ?? list.length)));
        }
        return ok([{ id: "杯" }]);
    });
    const post = (content: string) => call("POST", { type: "recipe", targetId: "杯", content });
    assert.equal((await post("字".repeat(599) + "🙂")).ok, false);
    assert.equal(rows.length, 0);
    assert.equal((await post("字".repeat(600))).comment.content.length, 600);
    assert.equal(count, 1);
    mode = "count";
    count = 30;
    assert.ok((await post("二")).ok);
    assert.equal(count, 30);
    mode = "write";
    assert.ok((await post("三")).ok);
    mode = "";
    await Promise.all([post("四"), post("五")]);
    assert.equal(count, 5);
    for (let i = 0; i < 500; i++) rows.push({ ...rows[0], id: `x${i}`, created_at: `1${String(i).padStart(4, "0")}` });
    const listed = (await call("GET", { type: "recipe", targetId: "杯" })).comments;
    assert.equal(listed.at(-1).id, "x499");
});

test("舊封面轉存期間換了新圖，不蓋回舊的；沒換就照常寫回", async () => {
    for (const changes of [true, false]) {
        const row = { cover: "data:image/png;base64,AA==", updated_at: "2026-01-01T00:00:00+00:00" };
        const call = api("cover", (path, init) => {
            if (init?.method === "PATCH") {
                const stamp = new URL(`https://example.invalid/${path}`).searchParams.get("updated_at");
                if (stamp === `eq.${row.updated_at}` && row.cover.startsWith("data:")) Object.assign(row, JSON.parse(init.body));
            }
            return ok([{ ...row }]);
        }, { uploadMixologyCoverToStorage: async () => { if (changes) Object.assign(row, { cover: "https://example.invalid/new", updated_at: "2026-02-01T00:00:00+00:00" }); return "https://example.invalid/old"; } });
        await call("GET", { type: "recipe", id: "杯" });
        assert.equal(row.cover, `https://example.invalid/${changes ? "new" : "old"}`);
    }
});

test("狀態碼成功但內容是網頁：不當成做好了", async () => {
    const real = globalThis.fetch;
    let body = "<html></html>";
    globalThis.fetch = (async () => new Response(body)) as typeof fetch;
    try {
        for (const run of [() => client.removeHallEntry("material", "甲"), () => client.toggleHallLike("material", "甲"), () => client.fetchHallMaterials(), () => client.updateHallRecipe("甲", { name: "乙", partNames: [], parts: [] })]) await assert.rejects(run);
        body = JSON.stringify({ ok: true, entries: [] });
        assert.deepEqual((await client.fetchHallMaterials()).entries, []);
    } finally { globalThis.fetch = real; }
});
