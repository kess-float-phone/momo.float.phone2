// 特調：組裝、小卷工具、匯入匯出、聯結器與官方朗讀
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { kvSet } from "../../lib/kv-db";
import { applyMixMacros, assembleMixPrompt } from "../../lib/mixology/assembler";
import { createBuiltinChecklist, createBuiltinPreface, createBuiltinReader, upgradeMixFactoryText } from "../../lib/mixology/builtin";
import { mixCardWorldText, normalizeMixCardProfile, parseMixCardFreeformText, MIX_CARD_PROFILE_FIELDS } from "../../lib/mixology/card-freeform";
import { buildMixConnectorRequest, findBadMixConnectorHeaderLine, maskMixUrlSecrets, renderMixConnectorTemplate, runMixConnector } from "../../lib/mixology/connectors";
import * as tools from "../../lib/mixology/mascot-tools";
import { normalizeHookResult } from "../../lib/mixology/mechanism-protocol";
import * as db from "../../lib/mixology/storage";
import * as tr from "../../lib/mixology/transfer";
import * as v from "../../lib/mixology/types";

const mat = (kind: string, id = kind, more: object = {}): any => ({ id, name: id, kind, createdAt: 1, updatedAt: 1, ...more });
const card = (more: object = {}, id = "c"): any => mat("character", id, { charName: "小滿", openings: ["嗨"], ...more });
const recipe = (id = "r", name = id): any => ({ id, name, createdAt: 1, updatedAt: 1, slots: { character: [{ materialId: "c" }] } });
const read = (id = "c"): any => db.getMixMaterial(id);
const update = tools.mixToolUpdateMaterial;
const conn = (more: object = {}): any => ({ id: "k", name: "tts", url: "https://example.invalid/say", method: "GET", response: "text", headers: {}, body: "", createdAt: 1, updatedAt: 1, ...more });
test.beforeEach(() => { for (const k of ["sessions", "recipes", "cabinet", "connectors"]) kvSet(`mixology_${k}_v1`, "[]"); });

test("組裝：名字照原樣；空的角色名標題補卡名；官方核對跟著改過的段名；平常照舊", () => {
    assert.equal(applyMixMacros("{{char}}／{{user}}／{{狀態.分}}", "甲{{狀態.分}}", "乙$&", { 分: 5 }), "甲{{狀態.分}}／乙$&／5");
    assert.equal(applyMixMacros("{{狀態.{{char}}分}}", "甲", "乙", { 甲分: 3 }), "3");
    const system = (input: object) => assembleMixPrompt({ character: card(), materials: {}, ...input }).system;
    assert.ok(system({ character: card({ charName: "甲{{user}}" }) }).includes("## 角色名\n甲{{user}}"));
    const free = (profileText: string) => system({ character: card({ profileMode: "freeform", profileText }) });
    assert.ok(free("## 角色名\n\n## 性格\n害羞").includes("## 角色名\n小滿\n"));
    assert.equal(free("## 角色名\n阿甲").includes("小滿"), false);
    const checklist = createBuiltinChecklist();
    const plain = system({ materials: { checklist: [checklist] } });
    assert.ok(plain.includes(checklist.content));
    const renamed = system({ materials: { checklist: [checklist], preface: [{ ...createBuiltinPreface(), sectionTitles: { glass: "回答規則" } }] } });
    assert.ok(renamed.includes("正文符合「回答規則」"));
    const own = mat("checklist", "own", { content: "正文符合「正文輸出要求」。" });
    assert.ok(system({ materials: { checklist: [own], preface: [{ ...createBuiltinPreface(), sectionTitles: { glass: "回答規則" } }] } }).includes(own.content));
    assert.equal(assembleMixPrompt({ character: card(), materials: {}, openingIndex: 0.5 }).opening, "嗨");
    const old = "以小說正文的形式輸出，第三人稱敘述，每輪 2~4 個自然段，段落之間空一行。";
    assert.equal(upgradeMixFactoryText(`${old}\r\n其他\r\n`), `${upgradeMixFactoryText(old)}\r\n其他\r\n`);
});

test("卡片換算不丟段落；標籤、圖示、狀態值不切半個表情；擺放設定照填的", () => {
    assert.ok(mixCardWorldText(normalizeMixCardProfile(card({ appearance: "綠髮", worldText: "## 世界觀\n星海" }))).includes("星海"));
    assert.ok(JSON.stringify(parseMixCardFreeformText("## 角色名\n小滿\n記得海邊的信", MIX_CARD_PROFILE_FIELDS, "background").values).includes("海邊的信"));
    assert.deepEqual(parseMixCardFreeformText("## 角色名\n小滿", MIX_CARD_PROFILE_FIELDS, "background"), { values: {}, unmatched: 0 });
    const long = (n: number) => "a".repeat(n) + "🦊";
    assert.equal(v.normalizeMixTags([long(23)])[0], "a".repeat(23));
    assert.equal(v.normalizeMixDialogueButton({ icon: "🦊好🐯", title: long(23) })!.icon, "🦊好");
    const hook = normalizeHookResult({ state: { [long(39)]: long(199) } }).state!;
    assert.deepEqual(hook, { ["a".repeat(39)]: "a".repeat(199) });
    const layout = v.normalizeMixPanelLayout({ drag: false, h: 4, y: 0, z: 2.5 })!;
    assert.deepEqual([layout.drag, layout.y, layout.z], [false, 0, 3]);
    assert.equal(v.normalizeMixPanelLayout({})!.drag, true);
});

test("小卷改角色卡：切換寫法不丟內容、無效欄位要拒絕、本名保留", () => {
    db.saveMixMaterial(card({ profileMode: "freeform", profileText: "## 性格\n舊", worldText: "## 世界觀\n海島" }));
    assert.ok(update({ id: "c", profileMode: "form", personality: "新" }).success);
    assert.deepEqual([read().personality, read().worldview, read().profileText, read().worldText], ["新", "海島", undefined, undefined]);
    assert.equal(update({ id: "c", profileMode: "form", profileText: "丟掉" }).success, false);
    assert.ok(update({ id: "c", profileText: "## 性格\n整段" }).success);
    assert.deepEqual([read().personality, read().profileText, read().worldText], [undefined, "## 性格\n整段", "## 世界觀\n海島"]);
    assert.ok(tools.mixToolCreateMaterial({ kind: "character", name: "拆框", openings: ["嗨"], profileMode: "form", profileText: "## 性格\n靜" }).success);
    db.saveMixMaterial(card({ name: "午夜電台" }));
    assert.match(String(tools.mixToolReadMaterial({ id: "c" }).data), /角色名（\{\{char\}\}）：小滿/);
    update({ id: "c", name: "週末電台" });
    assert.equal(read().charName, "小滿");
    db.saveMixMaterial(card({ name: "小滿" }));
    assert.doesNotMatch(String(tools.mixToolReadMaterial({ id: "c" }).data), /角色名（/);
    update({ id: "c", name: "阿甲" });
    assert.equal(read().charName, "阿甲");
});

test("小卷：序言標題、零初值、重名配方與材料、聯結器名單", () => {
    assert.ok(tools.mixToolCreateMaterial({ kind: "preface", name: "導讀", content: "序", sectionTitles: { base: "總綱" } }).success);
    assert.equal(tools.mixToolCreateMaterial({ kind: "preface", name: "錯", content: "序", sectionTitles: "總綱" }).success, false);
    assert.ok(tools.mixToolCreateMaterial({ kind: "ticket", name: "票", contract: "分", renderHtml: "<p></p>", vars: [{ name: "分", initial: 0 }] }).success);
    assert.equal((db.listMixMaterials("ticket")[0] as any).vars[0].initial, "0");
    for (const id of ["甲", "乙"]) db.saveMixRecipe(recipe(id, "重名"));
    db.saveMixMaterial(card({ name: "相同" }, "新"));
    db.saveMixMaterial(card({ name: "相同" }, "另"));
    assert.equal(tools.mixToolSaveRecipe({ name: "重名", slots: [{ kind: "character", material: "新" }] }).success, false);
    assert.deepEqual(db.loadMixRecipes().map((r) => v.mixSlotFirstId(r.slots, "character")), ["c", "c"]);
    assert.match(String(tools.mixToolSaveRecipe({ name: "杯", slots: [{ kind: "character", material: "相同" }] }).error), /\[另\].*\[新\]|\[新\].*\[另\]/);
    assert.ok(tools.mixToolSaveRecipe({ name: "杯", slots: [{ kind: "character", material: "新" }] }).success);
    db.saveMixMaterial(mat("mechanism", "m", { script: "//", connectors: ["tts"] }));
    assert.equal(update({ id: "m", connectors: "錯誤名稱" }).success, false);
    assert.deepEqual(read("m").connectors, ["tts"]);
    assert.ok(update({ id: "m", connectors: [] }).success);
    assert.equal(read("m").connectors, undefined);
});

test("聯結器：金鑰打碼、GET 參數完整、標頭格式、回應按位元組算", async () => {
    db.saveMixConnector(conn({ url: "https://example.invalid/?key=QA_FAKE&text={{text}}&token={{k|QA_DEF}}" }));
    const listed = String(tools.mixToolListConnectors().data);
    assert.doesNotMatch(listed, /QA_FAKE|QA_DEF/);
    assert.ok(listed.includes("text={{text}}"));
    assert.equal(maskMixUrlSecrets("https://example.invalid/a?voice=b"), "https://example.invalid/a?voice=b");
    for (const value of ["茶&咖啡", "C++", "早#晚", "甲\n乙"]) {
        const url = new URL(buildMixConnectorRequest(conn({ url: "https://example.invalid/{{path}}?text={{text}}" }), { path: "a/b", text: value }).url);
        assert.deepEqual([url.pathname, url.searchParams.get("text")], ["/a/b", value]);
    }
    assert.equal(renderMixConnectorTemplate("{{constructor|甲}}", {}, false), "甲");
    assert.equal(findBadMixConnectorHeaderLine("A: 1\n\nAuthorization TEST"), 3);
    assert.equal(findBadMixConnectorHeaderLine("A: 1\nB:\n"), 0);
    const real = globalThis.fetch;
    try {
        const run = async (body: string) => { globalThis.fetch = async () => new Response(body); return (await runMixConnector(conn(), {})).ok; };
        assert.equal(await run("茶".repeat(8 * 1024 * 1024 + 1)), false);
        assert.equal(await run("茶"), true);
    } finally { globalThis.fetch = real; }
});

test("匯出匯入：不帶出別人的正文與雲端關聯、缺角色卡要說、缺欄位補空、寫完才廣播", async (t) => {
    let dumped: Blob | null = null;
    const g = globalThis as any;
    const before = { document: g.document, create: URL.createObjectURL };
    t.after(() => { g.document = before.document; URL.createObjectURL = before.create; });
    g.document = { createElement: () => ({ style: {}, click() {}, remove() {} }), body: { appendChild() {}, removeChild() {} } };
    URL.createObjectURL = (blob: any) => { dumped = blob; return "blob:x"; };
    db.saveMixMaterial(card({ imported: true, personality: "封存正文" }));
    await assert.rejects(tr.exportMixRecipeFile(recipe()), /不能匯出/);
    assert.equal(dumped, null);
    await tr.exportMixMaterial(card({ publishedId: "測試關聯", publishedAt: 5 }));
    assert.doesNotMatch(await dumped!.text(), /測試關聯/);
    kvSet("mixology_cabinet_v1", "[]");

    assert.match(tr.importMixRecipePack({ recipe: recipe(), materials: [] }), /缺少角色卡/);
    assert.equal(db.loadMixRecipes().length, 0);
    let seen = -1;
    const on = () => { seen = db.loadMixRecipes().length; };
    window.addEventListener(db.MIX_CABINET_UPDATED_EVENT, on);
    try { assert.match(tr.importMixRecipePack({ recipe: recipe(), materials: [card()] }), /已入吧檯/); }
    finally { window.removeEventListener(db.MIX_CABINET_UPDATED_EVENT, on); }
    assert.equal(seen, 1);

    const one = (kind: string, more: object = {}): any => tr.parseMixMaterialsFromJson(JSON.stringify({ kind, name: "雨", ...more }))[0];
    assert.equal(one("garnish").css, "");
    assert.deepEqual(one("filter").rules, []);
    assert.deepEqual(one("filter", { rules: [null, { find: "a", mode: "display" }] }).rules, [{ find: "a", mode: "display", replace: "" }]);
    assert.deepEqual([one("ticket").contract, one("ticket").renderHtml, one("base").content], ["", "", ""]);
    assert.equal(one("ticket", { contract: "原文" }).contract, "原文");
});

test("官方朗讀：等待中不重送、只播最後點的、放完可重播、改字重念", async () => {
    const requests: { text: string; done: (hex?: string) => Promise<void> }[] = [];
    const played: string[] = [];
    const marks: Record<string, string> = {};
    const win: any = { mix: {
        dialogueButton() {}, stop() {}, toast() {},
        mark: (id: string, state: string) => { marks[id] = state; },
        play: (id: string) => { played.push(id); },
        call: (_: string, p: { text: string }) => new Promise((resolve) => {
            requests.push({ text: p.text, done: async (hex = "ff00") => { resolve({ status: 200, data: { data: { audio: hex } } }); await new Promise(setImmediate); } });
        }),
    } };
    Function("window", createBuiltinReader().panelHtml!.replace(/^<script>|<\/script>$/g, ""))(win);
    const tap = (id: string, text: string) => win.onMixDialogue({ id, text });
    tap("A", "茶"); tap("A", "茶");
    assert.equal(requests.length, 1);
    tap("B", "雨");
    await requests[1].done(); await requests[0].done();
    assert.deepEqual([played, marks.A], [["B"], ""]);
    win.onMixPlayEnd("B"); tap("B", "雨");
    assert.deepEqual(played, ["B", "B"]);
    tap("B", "雨"); // 播放中再點是停止
    assert.equal(played.length, 2);
    tap("B", "下雨");
    assert.equal(requests.at(-1)!.text, "下雨");
    await requests.at(-1)!.done("n/a");
    assert.equal(played.length, 2);
    tap("C", "constructor");
    tap("D", "好".repeat(1999) + "🐯");
    assert.deepEqual(requests.slice(-2).map((r) => r.text), ["constructor", "好".repeat(1999)]);
});

test("解鎖用的靜音晚播完，不會暫停正式音訊", async (t) => {
    const g = globalThis as any;
    let finish!: () => void;
    let pauses = 0;
    const beforeAudio = g.Audio;
    t.after(() => { g.Audio = beforeAudio; });
    g.Audio = class {
        paused = true; muted = false; src = ""; currentTime = 0;
        setAttribute() {}
        pause() { pauses += 1; }
        play() { return this.src && !finish ? new Promise<void>((r) => { finish = r; }) : Promise.resolve(); }
    };
    const audio = await import("../../lib/mixology/audio-player");
    audio.primeMixAudio();
    audio.playMixAudio(new Blob(["x"]), {});
    finish(); await new Promise(setImmediate);
    assert.equal(pauses, 0);
    audio.stopMixAudio();
});
