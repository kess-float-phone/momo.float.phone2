// 背單字：滿了不擠掉舊的字、壞資料補得起來、陪伴一句失敗用內建句且只送一次（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvSet } from "../../lib/kv-db";
import { VOCAB_KEY, addWords, applyAnswer, dueWords, loadVocab, newWord, sayVocabCheer } from "../../lib/vocab";

test("滿了就不加，最早的字留著，放不下的交還", () => {
    const words = [newWord("a", "一"), newWord("b", "二")];
    const added = addWords(words, [{ word: "c", meaning: "三" }, { word: "d", meaning: "四" }], 3);
    assert.deepEqual(added.words.map(w => w.word), ["a", "b", "c"]);
    assert.deepEqual(added.left.map(w => w.word), ["d"]);
});

test("缺複習日、格數的字補上後照常輪得到", () => {
    kvSet(VOCAB_KEY, JSON.stringify([{ word: "x", meaning: "十" }, null, { word: 1 }, { word: "y", meaning: "廿", box: "3", due: 5, wrong: null }]));
    const words = loadVocab();
    assert.equal(words.length, 2);
    assert.equal(dueWords(words).length, 2);
    const next = applyAnswer(words[1], false);
    assert.equal(next.box, 1);
    assert.equal(next.wrong, 1);
    assert.equal(applyAnswer(words[0], true).box, 2);
});

test("結束那一句：空白、錯誤都用內建句，只送一次", async () => {
    const { id } = newChar();
    for (const bad of ["", { status: 500 }, { status: 429 }] as const) {
        setModel(() => bad);
        assert.ok(await sayVocabCheer(id, 3, 1));
        assert.equal(calls.length, 1);
    }
    setModel(() => "不錯嘛。\n（多的說明）");
    assert.equal(await sayVocabCheer(id, 3, 1), "不錯嘛。");
});
