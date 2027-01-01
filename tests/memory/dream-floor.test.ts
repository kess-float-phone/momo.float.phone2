// 寫一場夢：字數放整包最後、只講一次；誰的事就是誰的；他不去想是不是夢；停在半路看得出來
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { buildDreamStoryMessages, generateDreamStoryTurn, newDreamStory, type DreamStory, type DreamStoryAction, type DreamStoryTurn } from "../../lib/dream-story";
import { loadDreamContext } from "../../lib/dream-theatre";
import { LENGTH_APPS, saveLengthLimit } from "../../lib/length-limits";
import { llmStoppedShort } from "../../lib/llm-cut";
import { whoseFactRule } from "../../lib/writing-habits";
import { buildOfflineTurnReminder, buildStoryTurnReminder } from "../../lib/chat-offline-bridge";
import { storyRules } from "../../lib/strategy-book";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";

const he = (text: string, over: Partial<DreamStoryTurn> = {}): DreamStoryTurn => ({ role: "char", text, at: 1, ...over });
const ctx = { name: "周遠", userName: "小滿", realWorld: "", wakeReality: "" };
const story = (turns: DreamStoryTurn[], over: Partial<DreamStory> = {}): DreamStory => ({ ...newDreamStory("x", "海邊"), turns, ...over });
const build = (turns: DreamStoryTurn[], action: DreamStoryAction, over: Partial<DreamStory> = {}) => buildDreamStoryMessages(ctx as never, story(turns, over), action);
const STEPS: Array<[string, DreamStoryTurn[], DreamStoryAction]> = [
    ["開場", [], { kind: "start" }], ["送出", [he("他站著。")], { kind: "user", text: "我走過去" }], ["繼續", [he("他站著。")], { kind: "continue" }],
    ["接著寫", [he("他站著", { cut: "length" })], { kind: "resume" }], ["醒來", [he("他站著。")], { kind: "wake" }], ["醒來接著寫", [he("他站著。"), he("他睜開眼", { role: "wake", cut: "length" })], { kind: "resume" }],
];
beforeEach(() => { for (const app of LENGTH_APPS) saveLengthLimit(app.id, {}); });

test("填了 1000～3000：每一種都在最後一則的最後一段，整包只講一次，前面沒有別的字數", () => {
    saveLengthLimit("dream", { minChars: 1000, maxChars: 3000 });
    for (const [name, turns, action] of STEPS) {
        const sent = build(turns, action), last = sent.at(-1)!, all = sent.map(item => item.content).join("\n");
        assert.equal(last.role, "user", name);
        const note = last.content.split("\n").at(-1)!;
        assert.match(note, /^（最後，這一段照做：長短先看小滿在主題.*禁止少於 1000 字，最多 3000 字。先把這一段寫足/, name);
        assert.match(note, /禁止照前文的長短寫，禁止湊字，禁止重複/, name);
        assert.equal(all.split("1000").length, 2, `${name}：只講一次`);
        assert.doesNotMatch(all, /每輪寫|不硬湊字數|300～500 字/, name);
    }
    assert.match(build([he("海".repeat(400), { cut: "length" })], { kind: "resume" }).at(-1)!.content, /連同已經寫好的 400 字合計禁止少於 1000 字/);
    const enough = build([he("海".repeat(1500), { cut: "length" })], { kind: "resume" }).at(-1)!.content;
    assert.match(enough, /最多 3000 字，把斷掉的地方接完/); assert.doesNotMatch(enough, /禁止少於/);
});

test("沒填字數：長短那幾句跟原本一樣，最後那段不提字數", () => {
    for (const [name, turns, action] of STEPS) {
        const sent = build(turns, action), note = sent.at(-1)!.content.split("\n").at(-1)!;
        // 醒來有自己的長短（300～500 字），1000 字那行不送，免得兩個數字打架
        if (action.kind === "wake" || turns.at(-1)?.role === "wake") assert.doesNotMatch(sent[0].content, /1000 字/, name);
        else assert.match(sent[0].content, /- \*\*篇幅\*\*：每輪以 1000 字左右為準，分成幾個段落，很重要的場面可以稍微超過一些；不重複前文、不硬湊字數。/, name);
        assert.doesNotMatch(note.replace("禁止為了湊字數或對白替小滿演", ""), /字|長短/, name);
    }
    assert.match(build([he("他站著。")], { kind: "wake" }).at(-1)!.content, /沒有寫明才是 300～500 字/);
});

test("他不去想是不是夢：以為是真的和知道的各一句；醒來那段不帶；開場的錯位感還在", () => {
    for (const [name, turns, action] of STEPS.slice(0, 4)) {
        assert.match(build(turns, action).at(-1)!.content, /禁止周遠在內心、旁白、對白裡懷疑、否認或推敲這是不是夢，肯定、否定、假設、反問都算[\s\S]*前文寫錯過的從這一段起也停用/, name);
        assert.match(build(turns, action, { aware: true }).at(-1)!.content, /周遠知道但不說破\*\*：禁止用懷疑、否認、假設或反問是不是夢的句子點破/, name);
    }
    for (const [, turns, action] of STEPS.slice(4)) assert.doesNotMatch(build(turns, action).at(-1)!.content, /推敲這是不是夢|知道但不說破/);
    const wild = buildDreamStoryMessages(ctx as never, { ...story([]), seed: "", oddness: undefined, direction: undefined }, { kind: "start" }).at(-1)!.content;
    assert.match(wild, /開場就有對不上的地方/); assert.match(wild, /隱約覺得哪裡怪、又說不上來的感覺可以寫/);
});

test("兩個人住哪裡都送得到；靠地名觸發的世界書夢裡不帶，寫到醒來才帶；換一個角色一樣", async () => {
    const entry = (key: string, content: string) => ({ uid: key, key, content, constant: false, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, keysecondary: "", comment: "", use_regex: false, disable: false, preventRecursion: false });
    for (const [name, his, hers] of [["周遠", "雲嶺市", "望海市"], ["林澄", "北港", "南城"]]) {
        const { id } = newChar({ name, persona: "話少。" });
        saveWorldBooks([{ id: "w", name: "設定", entries: [entry(his, `${name}的宿舍在${his}。`), entry(hers, `小滿的家在${hers}。`)] }] as never);
        saveUserIdentities([{ id: "u", name: "小滿", persona: "" }] as never);
        const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u", worldBookIds: ["w"] } });
        const real = loadRealWorldSettings();
        saveRealWorldSettings({ ...real, user: { ...real.user, city: hers }, characters: { [id]: { ...real.characters[id], worldView: "same", city: his } } } as never);
        const sent = buildDreamStoryMessages(await loadDreamContext(id), { ...newDreamStory(id, "") }, { kind: "start" });
        assert.ok(sent[0].content.includes(`【平常各自住的地方】\n${name}住在${his}；小滿住在${hers}。夢裡另外定了地方就照夢裡的。`));
        assert.doesNotMatch(sent[0].content, /的宿舍在|的家在/, "地名不是這場夢的主題");
        const woke = buildDreamStoryMessages(await loadDreamContext(id, "", { atHome: true }), { ...newDreamStory(id, ""), turns: [he("他站著。")] }, { kind: "wake" });
        assert.ok(woke[0].content.includes(`${name}的宿舍在${his}`) && woke[0].content.includes(`小滿的家在${hers}`));
        assert.doesNotMatch(sent[0].content, /背景說明/);
        assert.ok(sent.at(-1)!.content.includes(whoseFactRule(name, "小滿", "夢的主題或方向另外定了世界、身分的，以夢為準")));
        saveRealWorldSettings({ ...real, characters: {} }); assert.equal((await loadDreamContext(id)).homes, "", "沒填就不帶");
    }
});

test("線下、群聊線下、劇情、攻略本用同一句，各只出現一次", () => {
    const once = (text: string, rule: string) => assert.equal(text.split(rule).length, 2, rule);
    const offline = { charName: "周遠", userName: "小滿", novel: true, rand: () => 0 };
    once(buildOfflineTurnReminder(offline), whoseFactRule("周遠", "小滿"));
    once(buildOfflineTurnReminder({ ...offline, group: true }), whoseFactRule("一個角色", "別的角色或小滿"));
    const told = buildStoryTurnReminder({ charName: "周遠", userName: "小滿", allowInner: true, length: { minChars: 800, maxChars: 1500 } });
    once(told, whoseFactRule("周遠", "小滿")); assert.match(told.split("\n").at(-1)!, /^- 篇幅/, "字數還是最後一條");
    once(storyRules({ character: { name: "周遠" }, userName: "小滿" } as never, { mode: "world", world: "都市" }), whoseFactRule("周遠", "小滿", "這一局另外定了世界、身分的，以這一局為準"));
});

test("停在半路：沒說原因又停在半句、不認得的原因都看得出來；正常寫完、寫完但沒說原因的不誤標", async (t) => {
    assert.deepEqual([["length", "他走。"], ["insufficient_system_resource", "他走。"], [undefined, "他走到門"], ["", "他說：「好"]].map(([reason, text]) => llmStoppedShort(reason, text!)), ["length", "other", "other", "other"]);
    for (const [reason, text] of [["stop", "他走到門"], ["end_turn", "他走。"], ["STOP", "他走"], [undefined, "他走。"], [undefined, "他說：「好。」"]]) assert.equal(llmStoppedShort(reason, text!), undefined, `${reason} ${text}`);
    const { id } = newChar(); let sent = 0;
    t.mock.method(globalThis, "fetch", async () => { sent += 1; return new Response(JSON.stringify({ choices: [{ message: { content: "他推開門，看見她站在" } }] }), { status: 200 }); });
    const saved = await generateDreamStoryTurn(newDreamStory(id, "海邊"), { kind: "start" });
    assert.deepEqual([saved.turns[0].cut, sent], ["other", 1], "有斷點可以接著寫，不自動重送");
});
