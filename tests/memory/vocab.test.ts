// 背單字：滿了不擠掉舊的字、壞資料補得起來、陪伴一句失敗用內建句且只送一次（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvSet } from "../../lib/kv-db";
import { isEnglishWord, pickEnglishVoice, splitPhonetic } from "../../lib/vocab-speech";
import { VOCAB_KEY, addWords, applyAnswer, dueWords, loadVocab, newWord, parseBulk, sayVocabCheer } from "../../lib/vocab";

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

test("音標：寫在單字後面或意思前面都拆得出來，文法註記和一般斜線不誤認，看不準就照原樣", () => {
    const [row] = parseBulk("serene /səˈriːn/：寧靜的");
    assert.deepEqual(splitPhonetic(row), { word: "serene", phonetic: "/səˈriːn/", meaning: "寧靜的" });
    assert.deepEqual(splitPhonetic({ word: "dusk", meaning: "[dʌsk] 黃昏" }), { word: "dusk", phonetic: "[dʌsk]", meaning: "黃昏" });
    for (const [word, meaning] of [["tell [sb]", "告訴"], ["and/or", "和／或"], ["either/or/both", "x"], ["serene", "[adj] 寧靜的"], ["cat", "/貓/ 動物"]]) {
        assert.deepEqual(splitPhonetic({ word, meaning }), { word, phonetic: "", meaning });
    }
});

test("喇叭：只給英文字，沒有英文語音就沒有", () => {
    assert.ok(isEnglishWord("to make a mountain") && !isEnglishWord("寧靜") && !isEnglishWord("こんにちは"));
    const voice = (lang: string, localService = true) => ({ lang, localService, default: false });
    assert.equal(pickEnglishVoice([voice("zh-TW"), voice("ja-JP")]), null);
    assert.equal(pickEnglishVoice([voice("zh-TW"), voice("en-GB"), voice("en-US")])?.lang, "en-US");
});

test("一次貼很多：音標裡的冒號、連字號不當分隔，其他斜線寫法跟以前一樣", () => {
    const one = (line: string) => parseBulk(line)[0];
    for (const line of ["serene /sə'ri:n/：寧靜的", "serene /sə'ri:n/: 寧靜的", "serene /sə'ri:n/ - 寧靜的", "serene /sə'ri:n/\t寧靜的"]) {
        assert.deepEqual(one(line), { word: "serene /sə'ri:n/", meaning: "寧靜的" });
    }
    assert.deepEqual(one("green /gri:n/：綠色"), { word: "green /gri:n/", meaning: "綠色" });
    assert.deepEqual(one("dusk [dʌs:k]：黃昏"), { word: "dusk [dʌs:k]", meaning: "黃昏" });
    assert.deepEqual(one("self-made /ˌself-ˈmeɪd/ - 白手起家"), { word: "self-made /ˌself-ˈmeɪd/", meaning: "白手起家" });
    // 以下照舊
    const old = (line: string) => {
        for (const sep of [/\t/, /[：:]/, /\s[-–—]\s/, /-/]) {
            const m = sep.exec(line);
            if (m) return { word: line.slice(0, m.index).trim(), meaning: line.slice(m.index + m[0].length).trim() };
        }
    };
    for (const line of ["and/or：和／或", "a/b/c：三個", "either/or: this/that", "and/or: 和/或", "he/she - they/ them", "km/h：時速", "w/ - 有", "tell [sb: a]：告訴", "http://a.b/ - 網址", "apple：蘋果", "banana - 香蕉", "serene：/sə'ri:n/ 寧靜的"]) {
        assert.deepEqual(one(line), old(line), line);
    }
});

test("書籤是選填欄位：讀回、答題後都留著，沒加的字不會多出欄位", () => {
    kvSet(VOCAB_KEY, JSON.stringify([{ ...newWord("a", "一"), mark: true }, newWord("b", "二")]));
    const words = loadVocab();
    assert.equal(applyAnswer(words[0], true).mark, true);
    assert.equal(applyAnswer(words[0], false).mark, true);
    assert.ok(!("mark" in words[1]));
});
