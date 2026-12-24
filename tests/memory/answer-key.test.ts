// 標準答案：84 件事從聊天一路走到送出的提示詞，算漏記、記錯、記錯人、想不起來、外漏各幾件；另外看收回、改過、再次發生的事。
// ANSWER_KEY_OUT=檔案 時把明細存成 JSON，改規則前後可以比。
import { runAnswerKey, summaryLine, type KeyResult } from "./helpers/answer-key";
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const results: KeyResult[] = [];
for (const vectors of [true, false]) test(`標準答案（${vectors ? "有向量" : "沒向量"}）`, async t => {
    const r = await runAnswerKey({ vectors, tag: vectors ? "kv" : "kn" });
    results.push(r);
    t.diagnostic(summaryLine(r));
    if (process.env.ANSWER_KEY_OUT) { writeFileSync(process.env.ANSWER_KEY_OUT, JSON.stringify(results, null, 1)); return; }
    assert.deepEqual({ missing: r.missing, wrong: r.wrong, wrongPerson: r.wrongPerson, leaked: r.leaked, later: r.later },
        { missing: [], wrong: [], wrongPerson: [], leaked: [], later: { retractedKept: [], editStale: [], againLost: [], repeated: [] } });
    // 想得起多少看向量與排序，這裡只擋變差
    assert.ok(r.notRecalled.length <= 2, r.notRecalled.join("、"));
});
