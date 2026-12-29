// 特調引擎：等回覆、等機括的時候她做的事不能被蓋掉；平常一來一往照舊、只送一次（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/mixology/engine";
import * as db from "../../lib/mixology/storage";
import * as s from "../../lib/mixology/state";
import * as trusted from "../../lib/mixology/trusted-runtime";
import { extractMixBlocks } from "../../lib/mixology/prose";
import { buildMixTicketDoc } from "../../lib/mixology/ticket-doc";
import { cupKindFor } from "../../lib/mixology/cup-kind";
import { mixCloudState } from "../../lib/mixology/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
let answer = "好啊";
let calls: string[] = [];
let during: () => Promise<void> = async () => undefined;
(globalThis as { fetch: unknown }).fetch = async (_url: unknown, init: { body: string }) => {
    calls.push(String(init.body));
    const text = answer;
    await during();
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
};

const mat = (kind: string, id: string, more: Record<string, unknown> = {}) => ({ id, kind, name: id, content: "內容", createdAt: 1, updatedAt: 1, ...more }) as any;
const card = (more: Record<string, unknown> = {}) => mat("character", "c", { charName: "甲", openings: ["嗨"], ...more });
const ticket = (id: string, more: Record<string, unknown> = {}) => mat("ticket", id, { contract: "分數：數字", renderHtml: "<p>{{RAW}}</p>", vars: [{ name: "分數", initial: "5" }], ...more });
const noop = () => undefined;
const get = (id: string) => db.getMixSession(id)!;
const texts = (id: string) => get(id).turns.map((t) => t.text);
const send = (id: string, text = "喝茶") => e.generateMixReply(id, text, undefined, undefined, noop);

function start(slots: Record<string, any[]> = {}, mats: any[] = [], character = card()): string {
    newChar();
    calls = [];
    answer = "好啊";
    during = async () => undefined;
    for (const m of [character, ...mats]) db.saveMixMaterial(m);
    return e.startMixSession({ id: "r", name: "r", createdAt: 1, updatedAt: 1, slots: { character: [{ materialId: "c" }], ...slots } } as any).id;
}

/** 裝一件信任式機括（不需要沙盒就能在測試裡跑鉤子） */
let serial = 0;
function hooked(script: string, when?: unknown, extra: Record<string, any[]> = {}, mats: any[] = []) {
    const m = mat("mechanism", `m${++serial}`, { trusted: true, script });
    const id = start({ mechanism: [{ materialId: m.id, when }], ...extra }, [m, ...mats]);
    trusted.ensureMixTrusted(id, m, { toast: (t: string) => { throw new Error(t); } } as any);
    return { id, mid: m.id as string, material: m };
}

/** 讓這一次請求卡住，回傳放行函式 */
async function held(run: () => Promise<unknown>) {
    let release: () => void = noop;
    let reached: () => void = noop;
    const gate = new Promise<void>((r) => { release = r; });
    const arrived = new Promise<void>((r) => { reached = r; });
    during = async () => { reached(); await gate; };
    const job = run().then(() => "寫入", () => "沒寫");
    await arrived;
    during = async () => undefined;
    return async () => { release(); return job; };
}

test("平常一來一往：照舊、只送一次", async () => {
    const id = start({ ticket: [{ materialId: "t" }] }, [ticket("t")]);
    answer = "[狀態列]\n分數：8\n[/狀態列]\n好啊";
    const { turn } = await send(id);
    assert.equal(calls.length, 1);
    assert.deepEqual(texts(id), ["嗨", "喝茶", "好啊"]);
    assert.equal(get(id).state?.分數, 8);
    assert.equal(turn.rawText, answer);
    assert.ok(!("mechanismIds" in turn) && !("mechanismStoreEdits" in turn) && !("mechanismBefore" in turn));
    answer = "再一杯";
    await e.rerollMixReply(id, undefined, noop);
    assert.equal(calls.length, 2);
    assert.deepEqual(texts(id), ["嗨", "喝茶", "再一杯"]);
});

test("等回覆時撤回、改字、回溯、又發一句：舊回覆不寫回", async () => {
    let id = start();
    let done = await held(() => send(id, "家址"));
    e.undoMixLastRound(id);
    assert.equal(await done(), "沒寫");
    assert.deepEqual(texts(id), ["嗨"]);

    id = start();
    done = await held(() => send(id, "家址"));
    e.editMixTurn(id, get(id).turns.at(-1)!.id, "不給了");
    await done();
    assert.deepEqual(texts(id), ["嗨", "不給了"]);

    id = start();
    await send(id);
    done = await held(() => e.rerollMixReply(id, undefined, noop));
    e.truncateMixAfterTurn(id, get(id).turns[0].id);
    await done();
    assert.deepEqual(texts(id), ["嗨"]);

    id = start();
    done = await held(() => send(id, "第一句"));
    answer = "別忘了水";
    await send(id, "第二句");
    await done();
    assert.deepEqual(texts(id), ["嗨", "第一句", "第二句", "別忘了水"]);
});

test("等回覆時的面板寫入、記住的值與本局設定都留著（重說也一樣）", async () => {
    const id = start({ ticket: [{ materialId: "t" }] }, [ticket("t")]);
    const write = (note: string, historyLimit: number) => {
        const current = get(id);
        db.saveMixSession(e.recordMixPanelStore({ ...current, historyLimit, state: { ...current.state, 心情: note } }, "p", { 手記: note }));
    };
    let done = await held(() => send(id));
    write("買茶", 3);
    assert.equal(await done(), "寫入");
    const check = (note: string) => {
        assert.equal(get(id).mechanismStore?.p.手記, note);
        assert.equal(get(id).turns.at(-1)!.mechanismStore?.p.手記, note);
        assert.equal(get(id).turns.at(-1)!.state?.心情, note);
        assert.equal(get(id).state?.分數, 5);
    };
    assert.equal(get(id).historyLimit, 3);
    check("買茶");
    done = await held(() => e.rerollMixReply(id, undefined, noop));
    write("買水", 2);
    await done();
    assert.equal(get(id).historyLimit, 2);
    assert.equal(get(id).turns.at(-1)!.mechanismStoreEdits?.p.手記, "買水");
    check("買水");
});

test("動工前就刪掉的局不會跑回來，也不多送", async () => {
    for (const run of [(id: string) => send(id), (id: string) => e.continueMix(id, undefined, noop)]) {
        const id = start();
        const job = run(id);
        db.deleteMixSession(id);
        await job.catch(noop);
        assert.equal(db.getMixSession(id), null);
    }
});

test("重畫中又改了一次：舊的那趟作廢", async () => {
    const id = start();
    const turnId = (await send(id)).turn.id;
    e.editMixTurn(id, turnId, "第一版");
    const job = e.runMixEditSync(id, turnId);
    e.editMixTurn(id, turnId, "第二版");
    assert.equal(await job, false);
    assert.equal(texts(id).at(-1), "第二版");
});

test("手改、洗過的開場重進不被蓋掉；沒動過的照舊跟著卡更新", () => {
    let id = start();
    db.saveMixMaterial(card({ openings: ["晚安"] }));
    assert.equal(e.refreshMixOpening(id)!.changed, true);
    e.editMixTurn(id, get(id).turns[0].id, "自訂開場");
    e.refreshMixOpening(id);
    assert.deepEqual(texts(id), ["自訂開場"]);

    const filter = mat("filter", "f", { rules: [{ mode: "context", find: "秘密", replace: "略" }] });
    id = start({ filter: [{ materialId: "f" }] }, [filter], card({ openings: ["秘密"] }));
    e.rerunMixFilters(id);
    e.refreshMixOpening(id);
    assert.deepEqual(texts(id), ["略"]);
    assert.equal(e.mixTurnRawText(get(id).turns[0]), "秘密");
});

test("只剩狀態列的回覆與空殼編輯都不存", async () => {
    const id = start();
    answer = "[狀態列]\n分數：1\n[/狀態列]";
    await assert.rejects(send(id));
    assert.equal(texts(id).at(-1), "喝茶");
    answer = "好";
    const turn = (await e.continueMix(id, undefined, noop)).turn;
    assert.throws(() => e.editMixTurn(id, turn.id, "[狀態列][/狀態列]"));
    assert.equal(texts(id).at(-1), "好");
});

test("重畫時濾網逐輪判", async () => {
    const filter = mat("filter", "f", { rules: [{ mode: "context", find: "秘密", replace: "略" }] });
    for (const [one, two, want] of [["山", "海", "略"], ["海", "山", "秘密"]]) {
        const id = start({ filter: [{ materialId: "f", when: { type: "keyword", words: ["海"], within: 1 } }] }, [filter]);
        const turnId = (await send(id, one)).turn.id;
        answer = "秘密";
        await send(id, two);
        e.editMixTurn(id, turnId, "新的第一則");
        await e.runMixEditSync(id, turnId);
        assert.equal(texts(id).at(-1), want);
    }
});

test("換掉設成不回傳的小票、小劇場後，舊塊仍不回傳", async () => {
    for (const [kind, tag] of [["ticket", "狀態列"], ["encore", "小劇場"]] as const) {
        const one = ticket("a", { kind, historyFeed: "none" });
        const two = ticket("b", { kind });
        const id = start({ [kind]: [{ materialId: "a" }] }, [one, two]);
        answer = `[${tag}]\n不回傳的內容\n[/${tag}]\n嗨`;
        await send(id);
        const current = get(id);
        current.recipe.slots[kind] = [{ materialId: "b" }];
        db.saveMixSession(current);
        answer = "好";
        await send(id);
        assert.ok(!calls.at(-1)!.includes("不回傳的內容"));
    }
});

test("開局鉤子的值撤回後還在；重畫讀到的分數與出杯時一樣", async () => {
    const opening = hooked("mix.on('sessionStart',()=>({state:{分數:88}}))");
    await e.runMixSessionStart(opening.id);
    await send(opening.id);
    e.undoMixLastRound(opening.id);
    assert.equal(get(opening.id).state?.分數, 88);

    const { id } = hooked("mix.on('afterReply',c=>({text:'分數'+c.state.分數}))", undefined, { ticket: [{ materialId: "t" }] }, [ticket("t")]);
    answer = "[狀態列]\n分數：8\n[/狀態列]\n好";
    const { turn } = await send(id);
    assert.equal(turn.text, "分數8");
    e.editMixTurn(id, turn.id, answer);
    await e.runMixEditSync(id, turn.id);
    assert.equal(texts(id).at(-1), "分數8");
});

test("重畫照當時的機括名單；落杯前記下的東西不掉", async () => {
    const off = hooked("mix.on('afterReply',()=>({text:'跑了'}))", { type: "chance", percent: 0 });
    let turnId = (await send(off.id)).turn.id;
    e.editMixTurn(off.id, turnId, "改了");
    await e.runMixEditSync(off.id, turnId);
    assert.equal(texts(off.id).at(-1), "改了");

    const note = hooked("mix.on('beforeSend',()=>({store:{手記:'一起買茶'}}));mix.on('afterReply',c=>({store:{...c.store,結果:'買完'}}))");
    turnId = (await send(note.id)).turn.id;
    e.editMixTurn(note.id, turnId, answer);
    await e.runMixEditSync(note.id, turnId);
    assert.deepEqual(get(note.id).mechanismStore?.[note.mid], { 手記: "一起買茶", 結果: "買完" });
});

test("機括的關鍵詞條件看得到正要發的這一句", async () => {
    const script = "mix.on('afterReply',()=>({text:'海邊'}))";
    const when = { type: "keyword", words: ["海"] };
    assert.equal((await send(hooked(script, when).id, "看海")).turn.text, "海邊");
    assert.equal((await send(hooked(script, when).id, "看山")).turn.text, "好啊");
});

test("開局、收攤鉤子跑的時候面板寫的東西留著", async () => {
    for (const run of [e.runMixSessionStart, e.runMixSessionEnd]) {
        const id = start();
        const job = run(id);
        db.saveMixSession(e.recordMixPanelStore(get(id), "p", { 手記: "乙" }));
        await job;
        assert.equal(get(id).mechanismStore?.p.手記, "乙");
    }
});

test("信任式機括：開局等例項建好；收攤只收沒被重新認領的", async () => {
    const m = mat("mechanism", "late", { trusted: true, script: "mix.on('sessionStart',()=>({state:{開始:1}}));mix.on('sessionEnd',()=>({state:{退出:1}}))" });
    const id = start({ mechanism: [{ materialId: "late" }] }, [m]);
    const job = e.runMixSessionStart(id);
    const host = { toast: noop } as any;
    trusted.ensureMixTrusted(id, m, host);
    await job;
    assert.equal(get(id).state?.開始, 1);

    let ending = e.runMixSessionEnd(id);
    trusted.ensureMixTrusted(id, m, host); // 收攤還沒跑完又進場
    await ending;
    assert.equal(get(id).state?.退出, 1);
    assert.ok(trusted.getMixTrusted(id, "late"));
    ending = e.runMixSessionEnd(id);
    await ending;
    assert.equal(trusted.getMixTrusted(id, "late"), undefined);
});

test("酒櫃改了角色本名，舊局下一次生成跟著改", async () => {
    const id = start();
    db.saveMixMaterial(card({ charName: "乙" }));
    await send(id);
    assert.equal(get(id).charName, "乙");
});

test("上傳期間又改、時鐘調回：仍算有未上架修改；沒再改就是已同步", () => {
    newChar();
    db.saveMixMaterial(card());
    const sent = db.getMixMaterial("c")!.updatedAt;
    db.markMixMaterialSynced("c", "pub", sent);
    assert.equal(mixCloudState(db.getMixMaterial("c")!), "synced");
    const now = Date.now;
    try {
        Date.now = () => 1;
        db.saveMixMaterial({ ...db.getMixMaterial("c")!, name: "後改" });
    } finally { Date.now = now; }
    db.markMixMaterialSynced("c", "pub", sent);
    assert.equal(mixCloudState(db.getMixMaterial("c")!), "dirty");

    db.saveMixRecipe({ id: "rr", name: "甲", slots: {}, createdAt: 1, updatedAt: 1 } as any);
    const old = db.getMixRecipe("rr")!.updatedAt;
    db.saveMixRecipe({ ...db.getMixRecipe("rr")!, name: "乙" });
    db.markMixRecipeSynced("rr", "pub", old);
    assert.equal(mixCloudState(db.getMixRecipe("rr")!), "dirty");
});

test("記住的值與條件的讀法", () => {
    const t = ticket("t");
    assert.equal(s.advanceMixState({ 分數: 5 }, t, "分數：   \n地點：海邊").分數, 5);
    assert.equal(s.extractMixVar("分數：\r\n姓名：小滿", "分數"), undefined);
    assert.equal(s.extractMixVar("分數： 8", "分數"), 8);
    const ctx = { turnCount: 0, state: { a: 1200, b: "１１" }, recentTexts: ["海", ...Array<string>(10).fill("風")].reverse() };
    assert.ok(s.matchMixCondition({ type: "var", name: "a", op: ">=", value: "1,200" }, ctx));
    assert.ok(s.matchMixCondition({ type: "var", name: "b", op: ">", value: "１０" }, ctx));
    assert.ok(!s.matchMixCondition({ type: "var", name: "constructor", op: "!=", value: "1" }, ctx));
    assert.equal(s.initialMixState(ticket("t", { vars: [{ name: "constructor", initial: "1" }] })).constructor, 1);
    const turns = ["海", ...Array<string>(10).fill("風")].map((text) => ({ text }));
    assert.ok(s.matchMixCondition({ type: "keyword", words: ["海"], within: 11 }, s.buildMixConditionContext({ turns } as any)));
});

test("字面符號、杯型、沒收尾的狀態列", () => {
    assert.ok(buildMixTicketDoc("<div>{{RAW}}</div>", "$&", { 綽號: "$1" }).includes('window.TICKET_RAW="$&";window.ENCORE_RAW=window.TICKET_RAW;window.MIX_STATE={"綽號":"$1"}'));
    assert.equal(cupKindFor("platter"), "tulip");
    assert.equal(cupKindFor("熱拿鐵 latte"), "hot-drink");
    assert.ok(extractMixBlocks("[狀態列]\n分數：8\n\n「你好」\n\n*怎麼辦*").text.includes("你好"));
    assert.equal(extractMixBlocks("[狀態列]\n* 分數：8\n\n「你好」").ticketRaw, "* 分數：8");
});
