// 生成配角的另外兩個來源：匯入自己的卡、選已有的。一次問完關係、攻略本只藏一次、中途關掉或失敗什麼都不留（假模型）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/character-storage";
import * as worlds from "../../lib/character-world-storage";
import * as view from "../../lib/character-view";
import * as moments from "../../lib/moments-storage";
import * as autopost from "../../lib/moments-autopost";
import * as npc from "../../lib/npc-import";
import * as strategy from "../../lib/strategy-book";
import * as settings from "../../lib/settings-storage";
import * as transfer from "../../lib/character-worldbook-transfer";
import * as versions from "../../lib/character-version-storage";
import * as batch from "../../lib/batch-import";
import * as board from "../../lib/character-board-view";
import * as cardNotes from "../../lib/character-card-notes";
import * as realWorld from "../../lib/real-world/types";
import * as realWorldCard from "../../lib/real-world/card";
import * as kv from "../../lib/kv-db";
import type { Character } from "../../lib/character-types";
import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
const json = (name: string, over: Rec = {}) => new File([JSON.stringify({ spec: "chara_card_v2", data: { name, description: `${name}的設定`, ...over } })], `${name}.json`, { type: "application/json" });
const byName = (name: string) => store.loadCharacters().find(c => c.name === name)!;
const linksOf = (id: string) => worlds.getCharacterWorldGroup(id)!.relations.map(r => {
    const name = (x: string) => store.loadCharacters().find(c => c.id === x)?.name;
    return `${name(r.fromCharacterId)}>${name(r.toCharacterId)}:${r.label}`;
}).sort();
const everything = () => JSON.stringify([store.loadCharacters(), worlds.loadCharacterWorldGroups().map(g => [g.id, g.memberIds, g.relations]), view.characterViewSnapshot(), moments.loadMomentsConfig()]);

/** 小滿是主角；小禾同世界；阿澈在別的世界 */
function start() {
    const { id: main } = newChar();
    const make = (id: string, name: string, tags: string[] = []): Character => ({ ...store.createCharacter({ name, persona: `${name}的設定`, avatar: null, tags }), id, canvasX: 1, canvasY: 1 });
    const he = `${main}h`, far = `${main}f`;
    const people = [make(main, "小滿"), make(he, "小禾", ["朋友"]), make(far, "阿澈")];
    kv.kvSet("ai_phone_characters_v1", JSON.stringify(people)); store.saveCharacters(people); // 早就在的人
    worlds.saveCharacterWorldGroups([
        { id: "w", name: "港口", description: "靠海的小鎮", memberIds: [main, he], relations: [{ id: "r", fromCharacterId: he, toCharacterId: main, label: "鄰居" }], createdAt: "", updatedAt: "" },
        { id: "far", name: "外地", description: "", memberIds: [far], relations: [], createdAt: "", updatedAt: "" },
    ]);
    view.showAllEverywhere(); view.resetCharacterOrder();
    return { main, he, far };
}

const cast = mountFile("components/character/npc-cast-view.ts", "hideNewCastInStrategy", { "@/lib/character-view": view, "@/lib/moments-autopost": autopost, "@/lib/strategy-book": strategy }).out as Rec;

/** 角色 App 真的那一份讀卡、存卡；只有詢問視窗的回答是給的 */
function app(answer: batch.ConflictChoice = "copy", over: { failLink?: boolean } = {}) {
    const asked: string[] = [];
    let shown = false;
    const mount = () => mountFile("components/phone-character-app.tsx", "CharListView", {
        "@/lib/character-storage": { ...store, hasSavedBackgroundItems: () => true }, "@/lib/character-view": view, "@/lib/character-board-view": board,
        "@/lib/character-world-storage": worlds, "@/lib/batch-import": batch, "@/lib/kv-db": kv, "@/lib/character-version-storage": versions, "@/lib/canvas-encode": {},
        "@/components/ui/batch-import-dialogs": { useBatchImportUi: (noun: string) => ({ begin() { }, setProgress() { }, setResults() { }, asking: false, askConflict: async (req: batch.ConflictRequest) => { asked.push(`${noun}:${req.itemName}`); return { choice: answer, applyAll: true }; } }) },
        "@/lib/real-world/types": realWorld, "@/lib/real-world/card": realWorldCard, "@/lib/character-worldbook-transfer": transfer, "@/lib/settings-storage": settings, "@/lib/character-card-notes": cardNotes,
        "@/components/character/npc-cast-view": cast, "@/lib/npc-import": { ...npc, linkSupportingCast: (...args: Parameters<typeof npc.linkSupportingCast>) => { npc.linkSupportingCast(...args); if (over.failLink) throw new Error("壞了"); } },
    }, { window: Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 840, setTimeout, clearTimeout }) });
    const screen = mount();
    const draw = () => {
        const characters = store.loadCharacters();
        return screen.render({ boardOpen: true, characters, bgItems: [], currentWorldId: "w", worldGroups: worlds.loadCharacterWorldGroups(), onNotice() { }, onUpdateChars: (next: Character[]) => store.saveCharacters(store.mergeCharacterEdits(characters, next, store.loadCharacters())) });
    };
    const actions = () => {
        let nodes = draw();
        if (!shown) { (nodes.find(n => n.props.footer)!.props.footer.props.children.props.children as Rec[]).find(n => n?.props?.children?.[1]?.props.children === "配角")!.props.onClick(); shown = true; nodes = draw(); }
        return nodes.find(n => n.props.castActions)!.props.castActions as Rec;
    };
    return { actions, asked };
}

test("問關係只打一次 API；禁止編造、不提戀愛；沒寫的留空，已經有的不動", async () => {
    const { main, he } = start();
    const people = store.loadCharacters().filter(c => c.id === main || c.id === he).map(c => ({ ...c, fresh: false }));
    const guest = { ...store.createCharacter({ name: "周遠", persona: "小滿的哥哥，{{user}}的同事", avatar: null }), fresh: true, bookTexts: ["小禾欠周遠一頓飯", "燈塔在北邊"] };
    setModel(() => "0>2｜妹妹\n[2]>[0]: 哥哥\n1>0｜室友\n2>2｜自己\n9>0｜朋友\n1>2｜無");
    const before = calls.length, kept = everything();
    const got = await npc.suggestCastRelations([...people, guest]);
    assert.equal(calls.length - before, 1);
    assert.deepEqual(got, [{ from: main, to: guest.id, label: "妹妹" }, { from: guest.id, to: main, label: "哥哥" }]);
    const sent = JSON.stringify(calls.at(-1));
    for (const text of ["禁止編造", "靠海的小鎮", "小禾欠周遠一頓飯", "1>0｜鄰居"]) assert.ok(sent.includes(text), text);
    for (const text of ["燈塔在北邊", "戀愛", "曖昧"]) assert.ok(!sent.includes(text), text);
    assert.equal(everything(), kept);
});

test("一條都沒寫到：回空的；讀不懂、失敗：說明，不寫入", async () => {
    const { main, he } = start();
    const people = store.loadCharacters().filter(c => c.id === main || c.id === he).map(c => ({ ...c, fresh: false }));
    setModel(() => "無"); assert.deepEqual(await npc.suggestCastRelations(people), []);
    setModel(() => "他們看起來是好朋友"); await assert.rejects(npc.suggestCastRelations(people), /讀不懂/);
});

test("匯入兩張卡：按建立之前什麼都沒寫；建立後標配角、連關係、攻略本藏一次、排在最後、不自動發文", async () => {
    const { main, he } = start();
    const kept = everything(), { actions } = app();
    const picked = await actions().pickCards([json("周遠"), json("林澄", { character_book: { name: "碼頭", entries: [{ content: "周遠是林澄的房東", keys: ["碼頭"] }] } })], main);
    assert.equal(everything(), kept); assert.equal(settings.loadWorldBooks().some(b => b.name === "碼頭"), false);
    const [zhou, lin] = picked.members;
    assert.deepEqual(lin.bookTexts, ["周遠是林澄的房東"]);
    const done = await actions().confirm(main, picked, [{ from: zhou.id, to: main, label: "哥哥" }, { from: main, to: zhou.id, label: "妹妹" }, { from: zhou.id, to: lin.id, label: "房東" }], false);
    assert.deepEqual(linksOf(main), ["周遠>小滿:哥哥", "周遠>林澄:房東", "小滿>周遠:妹妹", "小禾>小滿:鄰居"].sort());
    assert.deepEqual([byName("周遠").tags, byName("林澄").tags, byName("小禾").tags], [["配角"], ["配角"], ["朋友"]]);
    assert.deepEqual(view.visibleCharacters("strategy", store.loadCharacters()).map(c => c.name), ["小滿", "小禾", "阿澈"]);
    assert.deepEqual(view.visibleCharacters("dwelling", store.loadCharacters()).map(c => c.name), ["小滿", "小禾", "阿澈", "周遠", "林澄"]);
    assert.deepEqual(done.hidden.map((m: Rec) => m.name), ["周遠", "林澄"]); assert.equal(done.rows.length, 2);
    assert.ok(moments.loadMomentsConfig().autoPostDisabledCharacterIds.includes(byName("周遠").id));
    assert.equal(settings.loadWorldBooks().some(b => b.name === "碼頭"), true);
    // 她改成要出現以後，再選一次也不會又藏起來
    view.setHiddenIn("strategy", byName("周遠").id, false);
    await actions().confirm(main, { plan: null, notes: [], members: [{ ...byName("周遠"), fresh: false }] }, [], false);
    assert.equal(view.isHiddenIn("strategy", byName("周遠").id), false);
    assert.equal(view.isHiddenIn("strategy", he), false);
});

test("選已有的：只加標籤和關係，人設和原本的關係不變；調過顯示、攻略過的不藏", async () => {
    const { main, he } = start(), { actions } = app();
    const old = byName("小禾");
    const pick = (fresh = false) => ({ plan: null, notes: [], members: [{ ...byName("小禾"), fresh }] });
    view.setHiddenIn("diary", he, true);
    await actions().confirm(main, pick(), [{ from: main, to: he, label: "房客" }], true);
    assert.deepEqual({ ...byName("小禾") }, { ...old, tags: ["朋友", "配角"] });
    assert.deepEqual(linksOf(main), ["小滿>小禾:房客", "小禾>小滿:鄰居"].sort());
    assert.equal(view.isHiddenIn("strategy", he), false);
    assert.ok(!moments.loadMomentsConfig().autoPostEnabledCharacterIds.includes(he));

    const again = start(), next = app();
    await next.actions().confirm(again.main, { plan: null, notes: [], members: [{ ...byName("小禾"), fresh: false }] }, [], false);
    assert.equal(view.isHiddenIn("strategy", again.he), true);
});

test("同名照平常那套問：另存是新的配角，覆蓋留在原本那位，略過就不收；主角自己和別的世界的不當配角", async () => {
    let { main, he, far } = start();
    const copy = app("copy"), one = await copy.actions().pickCards([json("小禾")], main);
    assert.deepEqual(copy.asked, ["角色:小禾"]); assert.deepEqual(one.members.map((m: Rec) => [m.name, m.fresh]), [["小禾（2）", true]]);

    const over = app("overwrite"), two = await over.actions().pickCards([json("小禾", { description: "新的設定" }), json("小滿"), json("阿澈")], main);
    assert.deepEqual(two.members.map((m: Rec) => [m.id, m.fresh]), [[he, false]]);
    assert.equal(two.notes.length, 2); assert.match(two.notes.join(), /主角自己.*別的世界/);
    await over.actions().confirm(main, two, [], false);
    assert.equal(store.loadCharacters().find(c => c.id === he)!.persona, "新的設定"); assert.ok(byName("小禾").tags!.includes("配角"));
    assert.deepEqual(linksOf(main), ["小禾>小滿:鄰居"]); assert.equal(worlds.getCharacterWorldGroupId(far), "far");

    ({ main, he, far } = start());
    const kept = everything(), skip = await app("skip").actions().pickCards([json("小禾")], main);
    assert.equal(skip.members.length, 0); assert.match(skip.notes.join(), /選已有的/); assert.equal(everything(), kept);
});

test("視窗：按了才問一次；自己填的不被蓋掉，原本的關係不能改；關掉什麼都不存", async () => {
    const { main, he } = start(), kept = everything();
    const zhou = { ...store.createCharacter({ name: "周遠", persona: "哥哥", avatar: null }), fresh: true };
    const screen = mountFile("components/character/npc-import-sheet.tsx", "NpcImportSheet", { "@/lib/npc-import": { ...npc, hasCastApi: () => true }, "@/lib/batch-import": batch });
    let sent: Rec[] = [];
    const props = { source: "card", characters: store.loadCharacters().filter(c => c.id !== `${main}f`), otherWorlds: true, targetId: main, onTarget() { }, onSource() { }, onClose() { },
        actions: { asking: false, pickCards: async () => ({ plan: {}, notes: [], members: [zhou, { ...byName("小禾"), fresh: false }] }), confirm: async (_: string, __: unknown, relations: Rec[]) => { sent = relations; return { rows: [], members: [zhou], hidden: [zhou], relations: relations.length }; } } };
    const draw = () => screen.render(props), tick = () => new Promise(r => setTimeout(r, 60));
    const input = (from: string, to: string) => draw().find(n => n.props.id === `npc-${from}>${to}`)!.props;
    const press = async (text: string) => { draw().find(n => n.type === "button" && n.props.children === text)!.props.onClick(); await tick(); };
    draw().find(n => n.type === "input")!.props.onChange({ target: { files: [json("周遠")], value: "" } }); await tick();
    assert.equal(input(he, main).value, "鄰居"); assert.equal(input(he, main).disabled, true);
    input(zhou.id, main).onChange({ target: { value: "堂哥" } });
    setModel(() => "1>0｜哥哥\n0>1｜妹妹\n1>2｜房東"); await press("請 AI 填關係");
    assert.equal(calls.length, 1);
    assert.deepEqual([input(zhou.id, main).value, input(main, zhou.id).value, input(zhou.id, he).value, input(he, zhou.id).value], ["堂哥", "妹妹", "房東", ""]);
    assert.equal(everything(), kept);
    await press("建立 2 位");
    assert.deepEqual(sent.map(r => r.label).sort(), ["堂哥", "妹妹", "房東"].sort()); assert.equal(calls.length, 1);
});

test("建立前移除的不存；連關係失敗整批退回；主角或選好的人不在了就什麼都不寫", async () => {
    const { main, he } = start();
    const ok = app(), two = await ok.actions().pickCards([json("周遠"), json("林澄")], main);
    const done = await ok.actions().confirm(main, { ...two, members: [two.members[0]], dropped: [two.members[1].id] }, [], false);
    assert.equal(byName("林澄"), undefined); assert.equal(done.rows[1].outcome, "skip"); assert.ok(byName("周遠"));

    start(); const kept = everything();
    const bad = app("copy", { failLink: true }), now = store.loadCharacters()[0].id;
    const picked = await bad.actions().pickCards([json("周遠")], now);
    await assert.rejects(bad.actions().confirm(now, picked, [], false), /壞了/);
    assert.equal(everything(), kept);

    const last = await ok.actions().pickCards([json("周遠")], now);
    store.saveCharacters(store.loadCharacters().filter(c => c.id !== now));
    const gone = everything();
    await assert.rejects(ok.actions().confirm(now, last, [], false), /刪掉/);
    assert.equal(everything(), gone); void main; void he;
});

test("新匯入的先不主動寫信、不定時寫日記；原本全部參加的一位都不少；選已有的不動；打開後照她的", async () => {
    const letters = await import("../../lib/his-letters"), diary = await import("../../lib/diary-entry-storage"), plan = await import("../../lib/diary-entry-timer-plan");
    const ids = () => store.loadCharacters().map(c => c.id), writing = () => plan.resolveDiaryTimerIds(diary.loadDiaryEntryTimerSettings(), ids());
    const { main, he, far } = start();
    diary.saveDiaryEntryTimerSettings({ enabled: true, intervalHours: 24, characterIds: [], lastRunAtByCharacter: {} });
    const page = app(), picked = await page.actions().pickCards([json("周遠")], main);
    await page.actions().confirm(main, picked, [], false);
    const zhou = byName("周遠").id;
    assert.equal(letters.isHisLettersOn(zhou), false); assert.ok(letters.isHisLettersOn(main)); assert.deepEqual(writing().sort(), [main, he, far].sort());
    // 之後新增的一般角色也不算在全部裡
    const later = store.createCharacter({ name: "許和", persona: "", avatar: null }); store.saveCharacters([...store.loadCharacters(), later]); assert.ok(!writing().includes(later.id)); assert.equal(letters.isHisLettersOn(later.id), false);
    // 已有的角色當配角：兩樣都不動
    await page.actions().confirm(main, { plan: null, notes: [], members: [{ ...byName("小禾"), fresh: false }] }, [], false);
    assert.ok(letters.isHisLettersOn(he)); assert.ok(writing().includes(he));
    // 她在主動功能打開
    const list = (await import("../../lib/auto-api")).listAutoApiFeatures() as Rec[];
    list.find(item => item.id === "diary")!.setPerson(zhou, 1); list.find(item => item.id === "letter")!.setPerson(zhou, 7);
    assert.ok(letters.isHisLettersOn(zhou)); assert.deepEqual(writing().sort(), [main, he, far, zhou].sort());
    // 失敗整批退回
    const before = [kv.kvGet(letters.HIS_LETTERS_KEY), JSON.stringify(diary.loadDiaryEntryTimerSettings())], bad = app("copy", { failLink: true });
    await assert.rejects(bad.actions().confirm(main, await bad.actions().pickCards([json("林澄")], main), [], true), /壞了/);
    assert.deepEqual([kv.kvGet(letters.HIS_LETTERS_KEY), JSON.stringify(diary.loadDiaryEntryTimerSettings())], before);
    diary.saveDiaryEntryTimerSettings({ enabled: false, intervalHours: 24, characterIds: [], lastRunAtByCharacter: {} });
});
