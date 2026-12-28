import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/vocab.test";
import {kvSet} from "../../lib/kv-db";
import {VOCAB_KEY,loadVocab,dueWords,applyAnswer,newWord,parseBulk} from "../../lib/vocab";
test("control 閏年跨月與換行",()=>{
 const w=newWord(" rain "," 雨 ");assert.equal(applyAnswer(w,true,"2024-02-28").due,"2024-03-01");
 assert.equal(parseBulk("a：一\r\nb - 二").length,2);
});
test("V01 非法複習日不可讓單字永久消失",()=>{
 kvSet(VOCAB_KEY,JSON.stringify([{word:"x",meaning:"甲",due:"bad"}]));assert.equal(dueWords(loadVocab()).length,1);
});
test("V02 補配缺少的 ID 不能撞到原有 ID",()=>{
 kvSet(VOCAB_KEY,JSON.stringify([{id:"vw_fix_1",word:"x",meaning:"甲"},{word:"y",meaning:"乙"}]));
 assert.equal(new Set(loadVocab().map(w=>w.id)).size,2);
});
