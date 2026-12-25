// 攻略本：各種壞回覆只送一次、不動存檔；結局沒寫標籤也收得下；生成中刪掉的局不會跑回來（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { answerStrategyQuiz, answerStrategyScene, deleteStrategyGame, draftStrategyQuiz, finishStrategyGame, gamesToDropForNew, loadStrategyGames, parseEndingOutput, parseSceneOutput, startStrategyGame } from "../../lib/strategy-book";

const SCENE = "他把傘往你那邊推了推，肩膀濕了一半，也沒有開口解釋，只是放慢腳步等你跟上。";
const good = (n: number) => `【心動】+${n}\n【劇情】\n${SCENE}\n【選項】\nA. 靠過去一點\nB. 把傘推回去\nC. 假裝沒看見`;

test("開局：錯誤、空白、逾時都只送一次，也不留半局；被截斷的劇情留得住", async () => {
    const { id } = newChar();
    const start = () => startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 });
    const before = loadStrategyGames().length;
    for (const bad of ["", "好", { status: 429 }, { status: 500 }] as const) {
        setModel(() => bad);
        await assert.rejects(start(), (e: Error) => /再試|等/.test(e.message));
        assert.equal(calls.length, 1);
    }
    assert.equal(loadStrategyGames().length, before);
    setModel(() => ({ truncated: `好的！\n\`\`\`\n【劇情】\n${SCENE}\n【選項】\nA. 靠過去` }));
    const game = await start();
    assert.equal(game.rounds[0].scene, SCENE);
    assert.deepEqual(game.rounds[0].options, ["靠過去"]);
    assert.equal(parseSceneOutput(SCENE)?.scene, SCENE);
});

test("回應失敗不動心動值與回合；刪掉的局不會被晚到的結果救回來", async () => {
    const { id } = newChar();
    setModel(() => good(5));
    const game = await startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 });
    setModel(() => ({ status: 500 }));
    await assert.rejects(answerStrategyScene(game, "靠過去一點"));
    assert.equal(loadStrategyGames()[0].affection, 30);
    assert.equal(loadStrategyGames()[0].rounds.length, 1);
    setModel(() => { deleteStrategyGame(game.id); return good(5); });
    await answerStrategyScene(game, "靠過去一點");
    assert.equal(loadStrategyGames().some(g => g.id === game.id), false);
});

test("結局沒寫【正文】標籤：整段當結局；出題最後一題存好才寫結局，結局失敗只補結局", async () => {
    const text = `${SCENE}${SCENE}`;
    assert.equal(parseEndingOutput(`【結局】雨停了\n${text}\n【評語】下次別淋雨`)?.text, text);
    assert.equal(parseEndingOutput("抱歉，我沒辦法"), null);
    const { id } = newChar();
    let game = await startStrategyGame({ characterId: id, mode: "quiz", totalRounds: 1 });
    const input = { question: "下雨了", options: [{ text: "撐傘", delta: 10 }, { text: "淋雨", delta: 0 }, { text: "叫車", delta: -5 }] };
    setModel(p => p.includes("出了一道題考你") ? "【選擇】B\n【理由】想走慢一點" : { status: 500 });
    await assert.rejects(answerStrategyQuiz(game, input));
    assert.equal(calls.length, 2);
    game = loadStrategyGames().find(g => g.id === game.id)!;
    assert.equal(game.rounds.length, 1);
    setModel(() => `【結局】雨停了\n【正文】${text}`);
    assert.equal((await finishStrategyGame(game)).status, "ended");
    assert.equal(calls.length, 1);
    setModel(() => "【題目】颱風天\n【A】在家\n【B】出門\n【C】睡覺");
    assert.equal((await draftStrategyQuiz(id)).options.length, 3);
    setModel(() => "【題目】颱風天\n【A】在家");
    await assert.rejects(draftStrategyQuiz(id));
});

test("滿 50 局：先列出要刪的最舊一局，沒答應前一局都不少", () => {
    const game = (i: number) => ({ id: `g${i}`, updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }) as never;
    const games = Array.from({ length: 50 }, (_, i) => game(i));
    assert.deepEqual(gamesToDropForNew(games.slice(0, 49)), []);
    assert.deepEqual(gamesToDropForNew([...games].reverse()).map(g => g.id), ["g0"]);
    assert.deepEqual(gamesToDropForNew([...games, game(50)]).map(g => g.id), ["g0", "g1"]);
});
