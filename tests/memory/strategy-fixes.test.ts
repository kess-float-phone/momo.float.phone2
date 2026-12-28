// 攻略本查錯（ST01～ST55）：拒絕算數、他選哪個不猜、選項不夾帶別的欄位、等的時候打的字不清掉、收回的私聊不送
import { parseOptions as parseTidyOptions } from "../../lib/strategy-book";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as book from "../../lib/strategy-book";
import { localFn } from "./helpers/local-fn";
import { localUi } from "./helpers/local-ui";

const save = (games: unknown[] = []) => kvSet(book.STRATEGY_KEY, JSON.stringify(games));
const OPTS = "【選項】\nA. 點頭\nB. 轉身\nC. 離開";
const game = (over: Partial<book.StrategyGame> = {}): book.StrategyGame => ({ id: `g${Math.random()}`, characterId: "x", mode: "novel", totalRounds: 5, affection: 90, rounds: [], status: "playing", fromZero: true, createdAt: "", updatedAt: new Date().toISOString(), ...over });
const ending = (text: string) => `【心動】0\n【結局】河邊\n【正文】${text}\n【評語】晚安。`;

test("選項：負號、表情、漏寫一個、行首沒括號的欄位都讀對，不夾帶他私下的事", () => {
    assert.deepEqual(book.parseOptions("A. -10 度\nB. - 0 度\nC. 10 度"), ["-10 度", "0 度", "10 度"]);
    assert.deepEqual(book.parseOptions("A. 👍\nB. 👋\nC. 😭"), ["👍", "👋", "😭"]);
    assert.deepEqual(book.parseOptions("A. 點頭\nC. 離開"), ["點頭", "離開"]);
    assert.deepEqual(book.parseOptions("A. ……\nB. 轉身\nC. 離開"), ["轉身", "離開"]);
    const bare = book.parseSceneOutput("劇情：他望著門外。\n選項：\nA. 點頭\nB. 轉身\nC. 離開\n以為：他誤認了她。\n他那邊：偷偷買了戒指。")!;
    assert.deepEqual([bare.options, bare.belief, bare.hisSide], [["點頭", "轉身", "離開"], "他誤認了她。", "偷偷買了戒指。"]);
    const early = book.parseSceneOutput("劇情：他望著門外。\n【以為】他誤認了她。\n選項：\nA. 點頭\nB. 轉身\nC. 離開")!;
    assert.deepEqual([early.options.length, early.belief], [3, "他誤認了她。"]);
    const usual = book.parseSceneOutput(`【心動】+5\n【劇情】他說：「他那邊：很遠。」\n${OPTS}\n【以為】無\n【他那邊】去買咖啡`)!;
    assert.deepEqual([usual.delta, usual.scene, usual.options.length, usual.belief, usual.hisSide], [5, "他說：「他那邊：很遠。」", 3, undefined, "去買咖啡"]);
    assert.equal(book.parseSceneOutput(`【招】${"風".repeat(39)}🙂\n【劇情】河邊。\n${OPTS}`)?.move, "風".repeat(39));
    for (const [raw, delta] of [["＋１，０００", 15], ["-.5", 0], ["-5", -5], ["+3", 3]] as const) assert.equal(book.parseSceneOutput(`【心動】${raw}\n【劇情】河邊。\n${OPTS}`)?.delta, delta, raw);
});

test("他選哪個：否定的、還沒決定的、英文單字都不算；一般寫法照讀", () => {
    const pick = (text: string) => { const p = book.parseQuizPick(`【選擇】${text}\n【理由】我愛看【風】這本書。`); return p && "ABC"[p.picked]; };
    for (const text of ["A、B 或 C", "A 或 B", "A 或", "ＣＡＮＮＯＴ", "cannot", ""]) assert.equal(pick(text), null, text);
    for (const [text, want] of [["不是 A，我選 B", "B"], ["B", "B"], ["Ｂ", "B"], ["c", "C"], ["A. 去看海", "A"], ["B（維他命 C）", "B"], ["選 C，不選 A 或 B", "C"], ["我選A", "A"], ["選項 B", "B"]] as const) assert.equal(pick(text), want, text);
    assert.equal(book.parseQuizPick("【選擇】A\n【理由】我愛看【風】這本書。")?.reason, "我愛看【風】這本書。");
    assert.equal(book.parseQuizDraft("【題目】在【台南】要吃什麼？\n【A】牛肉湯\n【B】鹹粥\n【C】豆花")?.question, "在【台南】要吃什麼？");
});

test("前情：分段的空行也算、開頭不留半個字、再長也不超過上限並寫明略過", () => {
    const long = book.strategyTranscript("小晴", Array.from({ length: 81 }, () => ({ scene: "風".repeat(600), choice: "等".repeat(400), affectionAfter: 1 })));
    assert.ok(long.length <= book.TRANSCRIPT_LIMIT);
    assert.match(long, /^（前面 \d+ 段太長，略過）/);
    assert.match(long, /第 81 段/);
    const two = [{ scene: "甲。".repeat(200), affectionAfter: 1 }, { scene: "乙。", affectionAfter: 1 }], full = book.strategyTranscript("小晴", two);
    assert.ok(book.strategyTranscript("小晴", two, full.length - 2).length <= full.length - 2);
    assert.equal(book.strategyTranscript("小晴", two, full.length), full);
    assert.doesNotMatch(book.strategyTranscript("小晴", [{ scene: `${"風".repeat(100)}🙂${"花".repeat(199)}`, affectionAfter: 1 }, { scene: "夜", affectionAfter: 1 }], 250), /（前面略）[\uDC00-\uDFFF]/);
});

test("拒絕：換行、正式、答應別的事、之後只道別都還是拒絕；拒絕別人、改口、玩笑不算", () => {
    for (const text of ["我不想跟你\n交往。", "我拒絕跟你正式交往。", "我不想跟你交往。我答應你明天還書。"]) assert.equal(book.isClearRefusal(text), true, text);
    for (const text of ["我不想跟他交往，我喜歡的是你。", "我答應你", "我答應你的告白", "我不想跟你交往才怪", "好\n我們走吧"]) assert.equal(book.isClearRefusal(text), false, text);
    const no = "我不想跟你交往。";
    assert.deepEqual([book.refusalStands([no, "我先走了，再見。"]), book.refusalStands([no, "其實我也喜歡你"]), book.refusalStands([no, "好，我們在一起吧"]), book.refusalStands(["好", "再見"])], [true, false, false, false]);
});

test("結局有沒有寫成在一起：她們、毫不猶豫、原本下雨都認得；東西裝在一起不算", () => {
    const said = (text: string) => book.saysTogether({ title: "河邊", text, comment: "晚安。" });
    for (const text of ["她們從此是一對。", "原本天在下雨，雨停後兩人正式交往了。", "兩人毫不猶豫地開始交往了。", "他們在一起了。"]) assert.equal(said(text), true, text);
    for (const text of ["書本全都裝在一起了。", "他原本以為會在一起了。", "他們沒有交往。", "如果當初開始交往了會怎樣。"]) assert.equal(said(text), false, text);
});

test("真的走到結局：上一回拒絕過、最後只道別，寫成交往就不存；平常的結局照存", async () => {
    const play = async (choices: string[], text: string) => {
        const { id } = newChar();
        const g = game({ characterId: id, rounds: Array.from({ length: 5 }, (_, i) => ({ scene: "河邊。", affectionAfter: 90, ...(i < 4 ? { choice: choices[i] ?? "好。", delta: 1 } : {}) })) });
        save([g]); setModel(() => ending(text));
        await book.answerStrategyScene(g, choices[4]).catch(e => { if (!/你已經拒絕/.test(e.message)) throw e; });
        return book.loadStrategyGames()[0].status;
    };
    assert.equal(await play(["好。", "好。", "好。", "我不想跟你交往。", "我先走了，再見。"], "他們在一起了。"), "playing");
    assert.equal(await play(["好。", "好。", "好。", "我不想跟你交往。", "我先走了，再見。"], "他接受了，兩人各自離開。"), "ended");
    assert.equal(await play(["好。", "好。", "好。", "好。", "我也喜歡你。"], "他們在一起了。"), "ended");
});

test("模型只說不能寫：不開成一局；正文斷了只補選項不算寫完；出題停在半路要再試", async () => {
    save(); const { id } = newChar();
    setModel(() => "真的非常抱歉，我無法完成這個請求，請您換一個問題再試一次。");
    await assert.rejects(book.startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 }));
    assert.equal(book.loadStrategyGames().length, 0);
    setModel(() => ({ truncated: "【劇情】他拉住她的" }));
    const g = await book.startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 });
    setModel(() => OPTS);
    await assert.rejects(book.retryStrategyOptions(g), /還沒接上/);
    assert.equal(book.sceneCutMidway(book.loadStrategyGames()[0].rounds[0]), true);
    setModel(() => `【劇情】手。\n${OPTS}`);
    const done = await book.retryStrategyOptions(g);
    assert.deepEqual([done.rounds[0].scene, done.rounds[0].options?.length], ["他拉住她的手。", 3]);
    const quiz = "【題目】早餐？\n【A】牛奶\n【B】豆漿\n【C】茶";
    setModel(() => ({ truncated: `${quiz}和` })); await assert.rejects(book.draftStrategyQuiz(id));
    setModel(() => quiz); assert.equal((await book.draftStrategyQuiz(id)).options[2], "茶");
});

test("找記憶的時候她收回了訊息：不送出去；沒收回的照帶", async () => {
    for (const undo of [true, false]) {
        const { sid, id } = newChar();
        pushChatMessage({ sessionId: sid, role: "user", content: "秘密門牌" });
        setModel(() => "【題目】早餐？\n【A】牛奶\n【B】豆漿\n【C】茶");
        const work = book.draftStrategyQuiz(id);
        if (undo) retractChatMessage(loadChatMessages(sid)[0].id);
        await work;
        assert.equal(calls.some(prompt => prompt.includes("秘密門牌")), !undo);
    }
});

test("滿 50 局：同時間先挑排在後面的；已經有空位、她又去玩過的不刪", () => {
    const at = (i: number, updatedAt: string) => game({ id: `n${i}`, updatedAt });
    const full = Array.from({ length: 50 }, (_, i) => at(i, "2026-01-01T00:00:00.000Z"));
    assert.equal(book.gamesToDropForNew(full)[0].id, "n49");
    const zones = [at(0, "2026-12-31T23:30:00Z"), at(1, "2027-01-01T00:10:00+08:00"), ...Array.from({ length: 48 }, (_, i) => at(i + 2, "2027-06-01T00:00:00Z"))];
    assert.equal(book.gamesToDropForNew(zones)[0].id, "n1");
    const ids = () => book.loadStrategyGames().map(g => g.id);
    save([at(99, "2026-02-01T00:00:00.000Z"), ...full]); book.dropAgreedGames([full[49]]);
    assert.deepEqual([ids().length, ids().includes("n49")], [50, false]);
    save(full); book.dropAgreedGames([full[49]]);
    assert.equal(ids().length, 50, "已經有空位就不刪");
    save([at(99, "2026-02-01T00:00:00.000Z"), ...full.map(g => g.id === "n49" ? { ...g, updatedAt: "2026-03-01T00:00:00.000Z" } : g)]); book.dropAgreedGames([full[49]]);
    assert.equal(ids().includes("n49"), true, "她又去玩過的不刪");
});

test("存檔壞掉：原文另存；讀不懂的那幾筆跟著留下", () => {
    kvSet(book.STRATEGY_KEY, '[{"id":"舊的"');
    book.deleteStrategyGame("沒有這局");
    assert.match(kvGet(UNREADABLE_SAVES_KEY) ?? "", /舊的/);
    save([{ odd: true }, game({ id: "a" }), game({ id: "b" })]);
    book.deleteStrategyGame("a");
    assert.deepEqual(book.loadStrategyGames().map(g => g.id), ["b"]);
    assert.match(kvGet(book.STRATEGY_KEY)!, /odd/);
});

// ── 畫面 ──
const file = "components/strategy/strategy-app.tsx";
const shell = { ...book, useEffect() {}, useMemo: (make: () => unknown) => make(), useGenerationRunning: () => false, useGenerationFailure() {}, LETTERS: ["A", "B", "C"], ROUND_CHOICES: [5], NEW_GAME_RUN_KEY: "k", modeLabel: () => "小說", pad2: String, isGenerationRunning: () => false, LLM_CUT_MESSAGES: {},
    ...Object.fromEntries(["StrategyPage", "NameTitle", "Meter", "DeltaTag", "NovelText", "HisSide", "OptionRow", "QuizResult", "Review", "StyleChoice", "NoOneHere", "ConfirmDialog", "ErrorText", "FootButton", "BookIcon", "Check", "Cloud", "Plus", "Pencil", "Undo2", "X"].map(name => [name, name])) };

test("自己寫世界觀：打到剛好跟現成的同名也不清空", () => {
    const draw = localUi(file, "NewGame", { ...shell, pickDefaultCharacterId: () => "a", savedAppStyle: () => ({ id: "s" }), saveAppStyle() {}, lastStartedId: null });
    const props = { chars: [{ id: "a", name: "阿澈" }], pickable: [{ id: "a", name: "阿澈" }], onBack() {}, onStarted() {} };
    draw(props).find(n => n.type === "button" && n.props["aria-checked"] === false && String((n.props.children as unknown[])?.[1] && JSON.stringify(n.props.children)).includes("遊戲世界"))!.props.onClick();
    const field = () => draw(props).find(n => String(n.props.placeholder).startsWith("或自己寫"))!.props;
    const chosen = () => draw(props).find(n => n.type === "button" && n.props["aria-checked"] === true && book.STRATEGY_WORLDS.includes(n.props.children))?.props.children;
    for (const [typed, chip] of [["都", undefined], ["都市", "都市"], ["都市傳說", undefined], ["", book.STRATEGY_WORLDS[0]]] as const) { field().onChange({ target: { value: typed } }); assert.deepEqual([field().value, chosen()], [typed, chip]); }
});

test("角色刪掉的舊局：說清楚、選項不能按；角色還在就照常", () => {
    const g = game({ rounds: [{ scene: "河邊。", options: ["一", "二", "三"], affectionAfter: 0 }] });
    for (const char of [undefined, { id: "x", name: "阿澈", avatar: null }]) {
        const ui = localUi(file, "GameView", { ...shell, workByGame: new Map(), EMPTY_WORK: { draft: "", quizQ: "", quizOpts: [] }, patchWork: () => ({}), seenBeats: new Set() })({ game: g, char, onBack() {}, onNew() {}, onList() {} });
        assert.equal(ui.text.includes("這位角色已經刪掉了"), !char);
        assert.equal(ui.find(n => n.type === "OptionRow")!.props.disabled, !char);
    }
});

test("等的時候她又打了字：不清掉、不蓋掉；沒動過的照清、照填", async () => {
    const EMPTY = { draft: "", quizQ: "", quizOpts: [{ text: "", delta: 10 }, { text: "", delta: 0 }, { text: "", delta: -5 }] };
    const sameQuiz = localFn(file, "sameQuiz");
    const rig = (start: object, change?: object) => {
        const work = new Map<string, any>([["g", { ...EMPTY, ...start }]]);
        const patchWork = (id: string, patch: object) => { work.set(id, { ...work.get(id), ...patch }); return work.get(id); };
        const wait = async () => { if (change) patchWork("g", change); };
        return { work, bind: { workByGame: work, EMPTY_WORK: EMPTY, DEFAULT_QUIZ: EMPTY.quizOpts, patchWork, sameQuiz, game: { id: "g", characterId: "x" }, setWriting() {}, answerStrategyScene: wait, answerStrategyQuiz: wait, draftStrategyQuiz: async () => { await wait(); return { question: "他的題", options: ["一", "二", "三"] }; } } };
    };
    for (const [change, left] of [[undefined, ""], [{ draft: "又想到的" }, "又想到的"]] as const) {
        const { work, bind } = rig({ draft: "原本的" }, change);
        await localFn(file, { has: "await answerStrategyScene(game, draft)", inner: true }, { ...bind, draft: "原本的" })();
        assert.equal(work.get("g").draft, left);
    }
    for (const [change, left] of [[undefined, ""], [{ quizQ: "下一題" }, "下一題"]] as const) {
        const { work, bind } = rig({ quizQ: "這題" }, change), now = work.get("g");
        await localFn(file, { has: "await answerStrategyQuiz(game,", inner: true }, { ...bind, work: now, quizQ: now.quizQ, quizOpts: now.quizOpts, guess: undefined })();
        assert.equal(work.get("g").quizQ, left);
    }
    const ok = rig({ quizQ: "舊的" });
    await localFn(file, { has: "await draftStrategyQuiz(", inner: true }, ok.bind)();
    assert.deepEqual([ok.work.get("g").quizQ, ok.work.get("g").quizOpts[2].text], ["他的題", "三"]);
    const mine = rig({ quizQ: "舊的" }, { quizQ: "我改的" });
    await assert.rejects(localFn(file, { has: "await draftStrategyQuiz(", inner: true }, mine.bind)(), /沒有蓋上去/);
    assert.equal(mine.work.get("g").quizQ, "我改的");
});

test("選項前後多的符號照樣清掉：結尾的分號、斜線、空白，開頭的編號；負號留著", () => {
    assert.deepEqual(parseTidyOptions("A. 牽起他的手； \nB. 先回家 /\nC. -10 度也要出門｜"), ["牽起他的手", "先回家", "-10 度也要出門"]);
});
