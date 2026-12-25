// 時光信：慢信回信只自動寫一次，沒寫成等她按；寫信重複按、壞回覆、截斷（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { deliverDueFutureLetters, isLetterReplyStuck, loadFutureLetters, parseLetterOutput, sendSlowLetter, writeFutureLetter, writeSlowLetterReply } from "../../lib/future-letters";
import { saveApiConfigs } from "../../lib/settings-storage";
import { isGenerationRunning } from "../../lib/generation-runs";

const settle = async (id: string) => { for (let i = 0; i < 200 && isGenerationRunning(`letter-reply:${id}`); i += 1) await new Promise(resolve => setTimeout(resolve, 5)); };
const past = new Date(Date.now() - 10 * 86400000);

test("慢信到期：自動回一次，沒寫成就停，不再自己重送；她按了才再送一次", async () => {
    const { id } = newChar();
    const sent = sendSlowLetter(id, "今天的雲很好看", 1, past);
    assert.ok(sent.ok);
    const letterId = sent.ok ? sent.letter.id : "";
    const mine = () => loadFutureLetters().find(l => l.id === letterId)!;
    setModel(() => ({ status: 500 }));
    for (let i = 0; i < 5; i += 1) { deliverDueFutureLetters(); await settle(letterId); }
    assert.equal(calls.length, 1); // 以前會自己送 3 次
    assert.equal(isLetterReplyStuck(mine()), true);
    setModel(() => "我也看到了。");
    const first = writeSlowLetterReply(letterId);
    assert.equal(isGenerationRunning(`letter-reply:${letterId}`), true);
    await assert.rejects(writeSlowLetterReply(letterId));
    await first;
    assert.equal(calls.length, 1);
    assert.equal(mine().reply, "我也看到了。");
    assert.equal(isLetterReplyStuck(mine()), false);
    await writeSlowLetterReply(letterId); // 已經回過
    assert.equal(calls.length, 1);
});

test("還沒設 API 不算一次；設好後照樣自動回", async () => {
    const { id } = newChar();
    saveApiConfigs([]);
    const sent = sendSlowLetter(id, "等你", 1, past);
    const letterId = sent.ok ? sent.letter.id : "";
    setModel(() => "回你");
    deliverDueFutureLetters(); await settle(letterId);
    assert.equal(calls.length, 0);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]);
    deliverDueFutureLetters(); await settle(letterId);
    assert.equal(calls.length, 1);
    assert.equal(loadFutureLetters().find(l => l.id === letterId)?.reply, "回你");
});

test("請他寫信：包了程式碼框、多了說明、被截斷都收得下；空白、錯誤說得出原因且只送一次", async () => {
    const { id } = newChar();
    setModel(() => ({ truncated: "好的，這是信：\n```text\n寄達日：2027-02-30\n標題：「雨」\n外面在下雨，我想到\n```" }));
    const cut = await writeFutureLetter(id);
    assert.ok(cut.ok && cut.cut);
    if (cut.ok) { assert.equal(cut.letter.title, "雨"); assert.equal(cut.letter.body, "外面在下雨，我想到"); }
    for (const bad of ["", "寄達日：2027-01-01\n標題：空的", { status: 429 }] as const) {
        setModel(() => bad);
        const result = await writeFutureLetter(id);
        assert.equal(result.ok, false);
        assert.ok(!result.ok && result.error);
        assert.equal(calls.length, 1);
    }
    assert.equal(parseLetterOutput("{\"寄達日\":1}")?.title, "給未來的信");
});
