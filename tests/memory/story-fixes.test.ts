// 劇情查錯（RY05～RY113）資料與提示詞那一半：編號不動錯條、相反的事分開、思考和舊摘要不送、讀不出來不擠掉主線
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { clipText } from "../../lib/clip-text";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import * as continuity from "../../lib/story-continuity";
import { generateStoryCompletion } from "../../lib/story-engine";
import * as file from "../../lib/story-file";
import { parseStoryResponse } from "../../lib/story-parser";
import { cleanScriptAnswer, storyScriptPrompt, STORY_SCRIPT_BOOKS } from "../../lib/story-scripts";
import * as story from "../../lib/story-storage";
import { isBlankStoryTail } from "../../lib/story-tail";
import * as world from "../../lib/story-world";
import { compareTime } from "../../lib/time-order";
import { mountFile } from "./helpers/mount-file";

let n = 0;
const id = () => `i${++n}`;
const ops = (block: string, shown: file.StoryFileItem[] = []) => file.parseStoryFileOps(block, shown, id);
const turn = (block: string, shown?: file.StoryFileItem[]) => ({ role: "assistant", fileOps: ops(block, shown) });
const texts = (...turns: ReturnType<typeof turn>[]) => file.buildStoryFile(turns).map(item => item.text);
const w = (block: string, shown: world.StoryWorldItem[] = []) => world.parseStoryWorldOps(block, shown, id);
const wTurn = (block: string, shown?: world.StoryWorldItem[], createdAt = "2026-01-01T00:00:00.000Z") => ({ id: id(), role: "assistant", createdAt, worldOps: w(block, shown) });

test("故事檔案的編號：負的、小數、兩個數字都不動別條；全形和「第 1 條」照認", () => {
    const shown = file.buildStoryFile([turn(Array.from({ length: 12 }, (_, i) => `說過｜第${"甲乙丙丁戊己庚辛壬癸子丑"[i]}件約定`).join("\n"))]);
    const target = (line: string) => (ops(line, shown)[0] as { target?: string } | undefined)?.target;
    for (const bad of ["更新｜-1｜改了", "更新｜1.2｜改了", "更新｜1、2｜改了"]) assert.equal(target(bad), undefined, bad);
    for (const ok of ["更新｜1｜改了", "更新｜第 1 條｜改了", "更新｜１｜改了", "更新｜#1｜改了"]) assert.equal(target(ok), shown[0].id, ok);
});

test("世界狀態的編號：負的不刪第一項，全形照認", () => {
    const { items } = world.buildStoryWorld([wTurn("未了｜看書｜未完\n場景｜地點｜公園")]);
    assert.equal(w("結束｜-1", items)[0].t, "check");
    assert.equal(w("結束｜1", items)[0].t, "end");
    assert.equal(w("更新｜２｜書店", items)[0].t, "set");
});

test("相反的事、不同的數字、不同的人都分開記；換個說法還是同一條", () => {
    assert.equal(texts(turn("說過｜她答應週六去看海\n說過｜她沒答應週六去看海")).length, 2);
    assert.equal(texts(turn("人物｜小山，二十歲，便利商店店員\n人物｜小雨，二十歲，便利商店店員")).length, 2);
    assert.equal(texts(turn("人物｜林小雨，二十歲，便利商店店員\n人物｜小雨，二十一歲，便利商店店員")).length, 1);
    assert.equal(texts(turn("說過｜他答應週六去看海\n說過｜他答應了要在週六去看海")).length, 1);
    const items = (block: string) => world.buildStoryWorld([wTurn(block)]).items;
    assert.deepEqual(items("秘密｜我打算離開這裡｜甲\n秘密｜我不打算離開這裡｜乙").map(i => [i.who, i.text]), [["我打算離開這裡", "甲"], ["我不打算離開這裡", "乙"]]);
    assert.equal(items("未了｜還款1.20元｜甲\n未了｜還款120元｜乙").length, 2);
    assert.equal(items("未了｜還沒把傘還給他｜甲\n未了｜把傘還給他｜乙").length, 1);
});

test("第一次：見親家不是親吻、抱行李不是擁抱；真的親、真的抱照算", () => {
    assert.deepEqual(["第一次見親家", "第一次抱著旅行箱", "親了她的臉頰", "第一次擁抱", "抱住她"].map(file.firstKey), ["見親家", "抱著旅行箱", "親吻", "擁抱", "擁抱"]);
});

test("解開過的問題：原本那段刪掉、她改過字，都還是解開", () => {
    const first = turn("未解｜他為什麼搬走？"), shown = file.buildStoryFile([first]);
    const edits = file.editStoryFileItem([], shown[0], "他為什麼突然搬走？");
    const later = turn("解開｜1", shown);
    assert.equal(file.buildStoryFile([first, later], edits)[0].done, true);
    assert.equal(file.buildStoryFile([later], edits)[0].done, true);
    assert.equal(file.buildStoryFile([first], edits)[0].done, undefined);
});

test("等的時候她刪掉那一項：更新不把它放回來，留給她核對；先後照實際時刻", () => {
    const start = wTurn("場景｜地點｜公園"), { items } = world.buildStoryWorld([start]);
    const edits = world.removeStoryWorldItem([], items[0], "2026-01-01T01:00:00.000Z");
    const late = wTurn("更新｜1｜書店", items, "2026-01-01T02:00:00.000Z"), after = world.buildStoryWorld([start, late], edits);
    assert.deepEqual([after.items.length, after.checks.length], [0, 1]);
    const mine = [{ kind: "scene" as const, who: "地點", text: "公園", mine: true, id: "m", at: "2026-01-01T00:10:00+08:00" }];
    assert.equal(world.buildStoryWorld([wTurn("場景｜地點｜機場", [], "2025-12-31T23:30:00Z")], mine).items[0].text, "機場");
});

test("文字：錢號不少一個、狀態兩格都空就不顯示、思考裡的摘要不算、名字裡的「我」不換掉", () => {
    const parse = (raw: string, foldTags = "think") => parseStoryResponse(raw, [], { foldTags });
    assert.match(parse("<think>價格 $$10</think>\n<content>正文</content>").renderedText, /\$\$10/);
    assert.deepEqual([isBlankStoryTail("時間｜無  地點｜無"), isBlankStoryTail("時間｜無  地點｜公園")], [true, false]);
    assert.equal(parse("<think>打算寫 <summary>假約定</summary>").summaryText, "");
    assert.equal(parse("<think>想好了</think><content>正文</content><summary>真的約定</summary>").summaryText, "真的約定");
    const book = STORY_SCRIPT_BOOKS.find(b => b.fields.some(f => !f.secret && f.id !== "feel" && /他/.test(f.label)))!, field = book.fields.find(f => !f.secret && f.id !== "feel" && /他/.test(f.label))!;
    const prompt = storyScriptPrompt({ bookId: book.id, answers: { [field.id]: "咖啡" } } as never, { char: "忘我", user: "小晴" });
    assert.match(prompt, /忘我/);
    assert.doesNotMatch(prompt, /忘小晴/);
    assert.equal(cleanScriptAnswer(`${"字".repeat(119)}😀`), "字".repeat(119));
});

test("自己寫的文風引用舊句子當例子：不替她換；整段是舊出廠的照換", () => {
    const old = "貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡。";
    const mine = `不要寫成這樣：「${old}」要更冷。`;
    assert.equal(story.upgradeStoryProsePrompt(mine), mine);
    assert.match(story.upgradeStoryProsePrompt(`細膩優美。${old}`), /^細膩優美。側重內心/);
});

test("前文縮短時：中間那句取消留著、場外指示不說成她說的；一般長話照舊留頭尾", () => {
    const say = (content: string) => continuity.keptWords({ role: "user", content }, "小晴")!;
    assert.match(say(`${"前".repeat(90)}原訂約會已取消${"後".repeat(90)}`), /原訂約會已取消/);
    assert.match(say("（不要再讓他靠近）"), /場外指示/);
    assert.equal(say("以後別再這樣"), "小晴說：「以後別再這樣」");
    assert.ok(say(`約好了${"話".repeat(300)}尾巴`).endsWith("尾巴」"));
    assert.doesNotMatch(continuity.storyTail(`開頭😀${"花".repeat(199)}`), /^…[\uDC00-\uDFFF]/);
    assert.equal(continuity.storyProseOf("<think>例如 <content>範例</content></think><content>真的正文</content>"), "真的正文");
    assert.equal(continuity.storyProseOf("<think>沒收尾的假對白"), "");
    assert.doesNotMatch(continuity.usedPhrasesNote({ texts: ["他像阿澈一樣安靜。", "他像阿澈一樣安靜。"], names: { char: "阿澈", user: "小晴" } } as never), /\u0001/);
});

// ── 送出去的提示詞 ──
let sent = "";
const real = globalThis.fetch;
(globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => { sent = init.body; return real(url, init as never); };
const row = (role: "user" | "assistant" | "system", rawContent: string, over: Partial<story.StoryMessage> = {}): story.StoryMessage => ({ id: id(), sessionId: "s", role, rawContent, createdAt: new Date(1.7e12 + ++n * 60_000).toISOString(), ...over });
async function prompt(history: story.StoryMessage[], options: Record<string, unknown> = {}) {
    const { id: characterId } = newChar();
    setModel(() => "<content>好</content>");
    await generateStoryCompletion(characterId, history, options as never);
    return sent;
}

test("送出前：帶屬性的、沒收尾的思考和小劇場都不送；正文照送", async () => {
    const out = await prompt([row("user", "早"), row("assistant", '<think lang="zh">雪塔的秘密</think><content>他推開門。</content>'), row("assistant", "<content>他坐下。</content><story_theater>驚喜藏在橋下"), row("assistant", "<think>還沒寫完的念頭"), row("user", "然後")]);
    for (const secret of ["雪塔的秘密", "驚喜藏在橋下", "還沒寫完的念頭"]) assert.doesNotMatch(out, new RegExp(secret));
    for (const kept of ["他推開門", "他坐下", "然後"]) assert.match(out, new RegExp(kept));
});

test("送出前：失敗訊息不送、小手機的紀錄照送；改過正文的舊摘要不跟著送", async () => {
    const out = await prompt([row("user", "早"), row("system", "服務端錯誤碼 503"), row("system", "【線上聊天 · 16:00】\n我：新約定"), row("assistant", "<content>約在樹下。</content><summary>約在紅磚牆</summary>", { storySummary: "約在紅磚牆", summaryStale: true }), row("assistant", "<content>天黑了。</content><summary>天色暗下</summary>", { storySummary: "天色暗下" }), row("user", "走吧")]);
    assert.doesNotMatch(out, /503|紅磚牆/);
    for (const kept of ["新約定", "約在樹下", "天色暗下"]) assert.match(out, new RegExp(kept));
});

test("獨立分線也照她自訂的「最近幾則」；沒自訂就照舊全帶", async () => {
    const history = [row("user", "門牌五六七"), ...Array.from({ length: 10 }, (_, i) => row(i % 2 ? "user" : "assistant", `第${i}句`))];
    const config = loadMemoryConfig();
    try {
        for (const [skipSummarizedRaw, has] of [[false, false], [true, true]] as const) {
            newChar({}, { skipSummarizedRaw, contextMessageLimit: 10 });
            assert.equal((await prompt(history, { storyMemory: { independent: true } })).includes("門牌五六七"), has);
        }
    } finally { saveMemoryConfig(config); }
});

// ── 存檔 ──
test("最後一段刪掉又放回來：清單上的預覽跟著回來，也不切壞表情；排序照實際時刻", () => {
    const { id: characterId } = newChar(), s = story.createOrGetStorySession(characterId);
    const m = story.pushStoryMessage({ sessionId: s.id, role: "assistant", rawContent: `${"字".repeat(63)}😀`, renderedContent: `${"字".repeat(63)}😀` });
    const preview = () => story.loadStorySessions().find(x => x.id === s.id)!.lastMessagePreview;
    assert.equal(preview(), "字".repeat(63));
    story.deleteStoryMessage(m.id); assert.equal(preview(), "");
    story.replaceStoryMessages(s.id, [m]); assert.equal(preview(), "字".repeat(63));
    story.replaceStoryMessages(s.id, [{ ...m, id: "晚", createdAt: "2025-12-31T23:30:00Z" }, { ...m, id: "早", createdAt: "2026-01-01T00:10:00+08:00" }]);
    assert.deepEqual(story.loadStoryMessages(s.id).map(x => x.id), ["早", "晚"]);
    story.deleteStoryMessagesFrom(s.id, "晚");
    assert.deepEqual(story.loadStoryMessages(s.id).map(x => x.id), ["早"]);
});

test("第一次沒讀出來：不開新主線；讀好後原本的主線還在，就算已經多了一條空的也不被擠掉", async () => {
    const old = { id: "舊主線", characterId: "a", updatedAt: "2025-01-01T00:00:00Z" };
    let offline = true, sessions: { id: string }[] = [old];
    class FakeDexie { version() { return { stores: () => { Object.assign(this, { sessions: { toArray: async () => sessions.slice() }, messages: { toArray: async () => [{ id: "m", sessionId: "舊主線", role: "assistant", rawContent: "老家", createdAt: "2025-01-01T00:00:00Z" }] } }); } }; } }
    class Table { async put(x: { id: string }) { sessions.push(x); } async putMany() {} async deleteMany() {} async replaceAll(rows: { id: string }[]) { sessions = rows.slice(); } }
    const kv = new Map<string, string>();
    const db = mountFile("lib/story-storage.ts", "", { dexie: { default: FakeDexie }, "./durable-table": { DurableTable: Table, readWithReopen: (_: unknown, fn: () => unknown) => { if (offline) throw new Error("讀不出來"); return fn(); } }, "./time-order": { compareTime }, "./clip-text": { clipText }, "./kv-db": { kvGet: (k: string) => kv.get(k) ?? null, kvSet: (k: string, v: string) => kv.set(k, v), registerKvMigration() {}, hydrateKvDb: async () => {} } }, { window: {} }).out as typeof story;
    await db.hydrateStoryStorage();
    assert.equal(db.isStoryHydrated(), false);
    assert.throws(() => db.createOrGetStorySession("a"), /沒讀出來/);
    sessions.push({ id: "空主線", characterId: "a", updatedAt: "2026-01-01T00:00:00Z" } as never);
    offline = false;
    await db.hydrateStoryStorage();
    assert.deepEqual([db.isStoryHydrated(), db.loadStorySessions().map(s => s.id), db.createOrGetStorySession("a").id], [true, ["舊主線"], "舊主線"]);
});
