// 驗收程式先考自己：故意弄壞，每一種都要擋得下來；正常的要會過。
import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { JOBS, verdict } from "./final.mjs";
import { gaps, problemsOf, runPart, share, testFiles } from "./tests.mjs";
import { RULES, compare as compareArch, read as readCode, readRef, scan as scanArch } from "./arch.mjs";
import { weakenings } from "./code.mjs";
import { changes, check as checkPrivacy, checkWords, kinds } from "./privacy.mjs";
import { VERSION, excused, verdict as verdictNews, visible } from "./news.mjs";
import { agreed, bansIn, clashes, compare, leaks, senders, siteGaps } from "./prompts.mjs";
import { LINES, WHY, changedFiles, fingerprint, git, inspect, judge, missingLines, needsReview, onlyShrinks, report } from "./review.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const temp = name => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

test("最後一關：每一項都要是成功；失敗、取消、跳過、少一項都擋", () => {
  const all = Object.fromEntries(JOBS.map(name => [name, { result: "success" }]));
  assert.deepEqual(verdict(all), []);
  for (const result of ["failure", "cancelled", "skipped", ""]) assert.equal(verdict({ ...all, tests: { result } }).length, 1, result);
  const { build, ...rest } = all; void build;
  assert.equal(verdict(rest).length, 1); assert.equal(verdict({}).length, JOBS.length);
  const flow = fs.readFileSync(path.join(ROOT, ".github/workflows/check-all.yml"), "utf8").replace(/\r/g, "");
  assert.match(flow, new RegExp(`check-all:\\n    if: always\\(\\)\\n    needs: \\[${JOBS.join(", ")}\\]`), "流程裡等的項目跟這裡列的一樣");
  assert.doesNotMatch(flow, /continue-on-error|\|\| true/);
});

test("整套測試：失敗、跳過、待辦、空檔、跑一半就結束、讀不進來，都擋；正常的過", () => {
  const dir = temp("gate"), T = 'import test from "node:test"; import assert from "node:assert/strict";\n';
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"), "junction");
  const run = (name, text) => {
    fs.writeFileSync(path.join(dir, name), text);
    const out = runPart({ zone: "Asia/Tokyo", files: [name], cwd: dir });
    return problemsOf(out, file => fs.readFileSync(path.join(dir, file), "utf8"));
  };
  assert.deepEqual(run("ok.test.ts", `${T}test("好", () => assert.equal(new Date(0).getHours(), 9));\ntest("裡面還有", async t => { await t.test("小的", () => {}); });`), []);
  for (const [name, text, want] of [
    ["fail", 'test("壞", () => assert.equal(1, 2));', /失敗/], ["skip", 'test.skip("跳過", () => {});', /被跳過/], ["skip2", 'test("跳過", t => t.skip());', /被跳過/],
    ["todo", 'test("待辦", { todo: true }, () => {});', /待辦/], ["empty", "", /一條都沒跑/], ["exit", 'test("一", () => { process.exit(0); });\ntest("二", () => {});', /跑到一半|一條都沒跑/],
    ["exit2", 'test("一", () => { setTimeout(() => process.exit(0), 20); });\ntest("二", () => new Promise(ok => setTimeout(ok, 500)));', /跑到一半|一條都沒跑/],
    ["broken", 'import "./沒有這個檔";', /失敗|一條都沒跑/],
  ]) assert.match(run(`${name}.test.ts`, T + text).join("\n"), want, name);
  assert.match(problemsOf({ zone: "Asia/Taipei", actual: "UTC", code: 0, files: [], results: [] }).join(), /時區沒生效.*沒有分到/s);
});

test("各份對起來：少一份、漏一個檔、跑兩次、條數不一樣，都擋", () => {
  const part = (zone, n, files, passed = files.length) => ({ zone, part: n, files, passed, problems: [] }), want = { zones: ["甲", "乙"], count: 2, files: ["a", "b"] };
  const good = [part("甲", 1, ["a"]), part("甲", 2, ["b"]), part("乙", 1, ["a"]), part("乙", 2, ["b"])];
  assert.deepEqual(gaps(good, want).bad, []);
  assert.match(gaps(good.slice(1), want).bad.join(), /只有 1 份[\s\S]*a 跑了 0 次/);
  assert.match(gaps([], want).bad.join(), /一條都沒過/);
  assert.match(gaps([...good.slice(0, 3), part("乙", 2, ["a", "b"])], want).bad.join(), /a 跑了 2 次/);
  assert.match(gaps([...good.slice(0, 3), part("乙", 2, ["b"], 0)], want).bad.join(), /條數不一樣/);
  const files = testFiles(path.join(ROOT, "tests")), both = [1, 2].flatMap(n => share(files, n, 2));
  assert.deepEqual(both.sort(), [...files].sort(), "分兩份沒有漏、沒有重複");
});

test("共用架構：新寫一套就擋，搬家和舊的不算，註解不算，看不準的只提醒", () => {
  const old = { "lib/a.ts": "const db = indexedDB.open('x');" };
  for (const text of ["class My extends Dexie {}", "indexedDB.open('y')", "async function fetchWithRetry() {}", "window.setInterval(tick, 1000)", "fetch(`${base}/v1/chat/completions`)"])
    assert.equal(compareArch(old, { ...old, "lib/new.ts": text }).block.length, 1, text);
  assert.deepEqual(compareArch(old, { "lib/b.ts": old["lib/a.ts"] }).block, []);
  assert.deepEqual(compareArch(old, { ...old, "lib/new.ts": "// indexedDB.open('y')\n/* setInterval( */" }).block, []);
  const soft = compareArch(old, { ...old, "components/x.tsx": '<div role="dialog">' });
  assert.deepEqual([soft.block.length, soft.remind.length], [0, 1]);
});

test("讀記憶只有一個入口：直接讀、自己接過濾、沒說清楚有沒有別人在，都擋；走入口的、註解、名單裡的不擋；名單不留空額", () => {
  const blocked = (file, text, old = {}) => compareArch(old, { [file]: text }).block;
  for (const [text, want] of [
    ['import { loadMemoryEntriesByType } from "./memory-storage";', /直接讀記憶庫/], ['const all = await (await import("./memory-storage")).loadMemoryEntries(id);', /直接讀記憶庫/], ["const { profile } = await loadProfile(id);", /直接讀記憶庫/], ["withoutStaleBoxes(list)", /直接讀記憶庫/],
    ["retrieveMemoriesForPrompt(id, text, config)", /繞過有沒有別人在/], ["retrieveCoreMemoriesForPrompt(id, config).then(forSharedScene)", /繞過有沒有別人在/],
    ["memoriesFor(false).core(id, config)", /沒有當成有別人在/], ["memoriesFor(!others, recall)", /沒有當成有別人在/], ["const read = memoriesFor;", /沒有當成有別人在/], ['import { memoriesFor as read } from "./memory-access";', /沒有當成有別人在/], ["await loadAppMemories(id, text)", /只有兩個人的那份/],
  ]) { assert.match(blocked("lib/new-engine.ts", text).join("\n"), want, text); assert.ok(blocked("lib/new-engine.ts", text, { "lib/new-engine.ts": text }).length, "main 裡本來就有也擋"); }
  // 換個寫法也一樣：自己叫預覽那份、存進物件或換名字、整包借過去、參數收到的自己叫
  for (const [text, want] of [
    ["const list = await recallForPreview(id, text, config);", /直接用預覽的那份/], ["const look = recallForPreview;\nlook(id);", /直接用預覽的那份/], ["const tools = { recallForPreview };", /直接用預覽的那份/], ["const tools = { look: recallForPreview };", /直接用預覽的那份/], ['import { recallForPreview as look } from "./prompt-preview-recall";', /直接用預覽的那份/], ["recallForPreview.call(null, id)", /直接用預覽的那份/],
    ["const tools = { memoriesFor };", /沒有當成有別人在/], ["const tools = { memoriesFor, other };", /沒有當成有別人在/], ["const tools = { read: memoriesFor };", /沒有當成有別人在/], ["const list = [memoriesFor, other];", /沒有當成有別人在/], ['const { memoriesFor } = await import("./memory-access");', /沒有當成有別人在/], ['export { memoriesFor } from "./memory-access";', /沒有當成有別人在/],
    ['import * as memory from "./memory-access";', /整包借用/], ['import * as store from "@/lib/memory-storage";', /整包借用/],
    ["async function build(id: string, recall?: RecallMemories) {\n  return recall?.(id);\n}", /拿到沒過濾的/], ["async function build(id: string, look: RecallMemories) {\n  return look(id, text, config);\n}", /拿到沒過濾的/],
  ]) assert.match(blocked("lib/new-engine.ts", text).join("\n"), want, text);
  // 記憶庫畫面一頁一頁列：新加的頁、列過的頁多讀一處都擋
  assert.match(blocked("components/memory/new-page.tsx", 'import { loadMemoryEntries } from "@/lib/memory-storage";').join("\n"), /直接讀記憶庫/); assert.match(blocked("components/memory/new-page.tsx", "const { profile } = await loadProfile(id);").join("\n"), /直接讀記憶庫/);
  assert.deepEqual(blocked("components/memory/unbox-row.tsx", "loadMemoryEntries(a); loadMemoryEntries(b);"), []); assert.equal(blocked("components/memory/unbox-row.tsx", "loadMemoryEntries(a); loadMemoryEntries(b); loadMemoryEntries(c);").length, 1);
  for (const text of ['import { recallForPreview, type RecallMemories } from "./prompt-preview-recall";\nimport { memoriesFor, type MemoryReader } from "./memory-access";\nbuild(id, recallForPreview); memoriesFor(true, recallForPreview).recall(id); memoriesFor(true, preview ? recallForPreview : undefined).core(id);\nbuild(\n  id,\n  recallForPreview,\n);', "async function build(id: string, recall?: RecallMemories) {\n  return memoriesFor(true, recall).recall(id, text, config);\n}"]) assert.deepEqual(blocked("lib/new-engine.ts", text), [], text);
  for (const text of ['import { memoriesFor } from "./memory-access";\nmemoriesFor(true).core(id, config); memoriesFor(true, recall).recall(id, text, config);', "// retrieveMemoriesForPrompt(id)\n/* loadMemoryEntries(id) memoriesFor(false) */"]) assert.deepEqual(blocked("lib/new-engine.ts", text), [], text);
  assert.deepEqual(blocked("lib/mood-tracker.ts", "memoriesFor(false).list(id)"), []); assert.equal(blocked("lib/mood-tracker.ts", "memoriesFor(false).list(id); memoriesFor(false).core(id, config)").length, 1, "名單裡的檔多一處也要看");
  const code = readCode(ROOT), found = scanArch(code);
  for (const rule of RULES.filter(one => one.always)) assert.deepEqual(Object.fromEntries(Object.entries(found[rule.name]).map(([file, lines]) => [file, lines.length])), rule.allow ?? {}, rule.name);
});

const entry = (name, text, more = {}) => ({ group: "私聊", name, calls: text === null ? [] : [[{ role: "system", content: text }]], ...more });
test("提示詞：少一條禁止、少一個入口、沒組出來就擋；同意過的放行；換位置、加字不擋", () => {
  const main = [entry("打字", "你是甲。禁止替對方說話。\n- 不要編造行程。語氣自然。"), entry("通話", "禁止唸標點。")];
  assert.deepEqual(compare(main, main).block, []);
  assert.deepEqual(compare(main, [entry("打字", "1. 不要編造行程\n**禁止替對方說話**。你是甲。多一句。"), main[1]]).block, []);
  const lost = compare(main, [entry("打字", "你是甲。不要編造行程。語氣自然。"), main[1]]);
  assert.match(lost.block.join(), /少了禁令：「禁止替對方說話」/);
  assert.match(compare(main, [entry("打字", "你是甲。請別替對方說話。不要編造行程。"), main[1]]).block.join(), /少了禁令/, "改得比較軟也算少");
  assert.match(compare(main, [main[0]]).block.join(), /少了一個入口：私聊・通話/);
  assert.match(compare(main, [main[0], entry("通話", null)]).block.join(), /沒有組出內容/);
  const note = "# 決策\n## 換掉的禁令\n- 換掉：禁止替對方說話。\n  負責人同意：2027-01-01\n";
  const now = [entry("打字", "你是甲。不要編造行程。語氣自然。"), main[1]];
  assert.deepEqual(compare(main, now, agreed(note)).block, []);
  assert.equal(compare(main, now, agreed(note.replace(/負責人同意.*/, ""))).block.length, 1, "沒寫負責人同意不算");
  const twice = compare(main, [{ ...main[0], calls: [...main[0].calls, ...main[0].calls] }, main[1], entry("新的", "好。")]);
  assert.equal(twice.calls.length, 1); assert.equal(twice.added.length, 1);
  assert.equal(clashes(["禁止主動提起前任的事", "可以主動提起前任的事"]).length, 1);
});

test("提示詞情境：別人的私聊漏出來、改口沒帶到、群裡混在一起，都擋", () => {
  assert.equal(leaks(entry("打字", "鑰匙圈", { never: ["鑰匙圈"] })).length, 1);
  assert.equal(leaks(entry("打字", "搬去南邊", { must: ["北邊"] })).length, 1);
  const own = text => `<private_with_user>${text}</private_with_user>`;
  assert.deepEqual(leaks(entry("群", own("甲事") + own("乙事"), { apart: ["甲事", "乙事"] })), []);
  assert.notEqual(leaks(entry("群", own("甲事、乙事"), { apart: ["甲事", "乙事"] })).length, 0);
  assert.notEqual(leaks(entry("群", `甲事${own("甲事")}${own("乙事")}`, { apart: ["甲事", "乙事"] })).length, 0);
  const files = { "lib/a.ts": "await simpleLLMCall(config, [])", "lib/b.ts": "// simpleLLMCall(" };
  assert.deepEqual(siteGaps(files, "lib/a.ts  私聊・打字", ["私聊・打字"]).block, []);
  assert.match(siteGaps(files, "", []).block.join(), /lib\/a\.ts 會送模型，但沒人檢查/);
  assert.match(siteGaps(files, "lib/a.ts  私聊・沒有", ["私聊・打字"]).block.join(), /沒有這個入口/);
  assert.equal(siteGaps(files, "lib/a.ts  沒測：試連線", []).untested.length, 1);
});

test("「以下一律禁止：」底下的條目也是禁令；一般清單不算", () => {
  const text = "文風\n\n以下一律禁止：\n- 油膩樣板：土味情話。\n- 極端的深情話\n\n可以寫：\n- 天氣";
  assert.deepEqual([...bansIn(text)], ["以下一律禁止：", "油膩樣板：土味情話", "極端的深情話"]);
  const one = content => [{ group: "私聊", name: "打字", calls: [[{ role: "system", content }]] }];
  assert.equal(compare(one(text), one(text.replace("- 極端的深情話\n", ""))).block.length, 1); assert.equal(compare(one(text), one(text.replace("- 天氣", "- 晚餐"))).block.length, 0);
});

test("字串裡的 image/* 和網址不是註解：後面的程式照樣查得到", () => {
  const pick = 'export const A = () => <><input accept="image/*" /><p>看 https://a.b // 這不是註解</p></>;\n', send = "export const go = () => simpleLLMCall(1);\n", end = "/* 說明 setInterval( */ // simpleLLMCall(\n";
  assert.deepEqual(senders({ "lib/a.tsx": pick + send + end, "lib/b.ts": end }), ["lib/a.tsx"]);
  const base = { "lib/a.tsx": pick + end }, hit = more => compareArch(base, { "lib/a.tsx": pick + more + end }).block.length;
  assert.equal(hit('const db = new Dexie("x");\n'), 1); assert.equal(hit("// new Dexie(\n"), 0); assert.equal(compareArch({ "lib/a.ts": 'const t = "image/*"; setInterval(x, 1); /* */\n' }, { "lib/a.ts": "setInterval(x, 1);\n" }).block.length, 0);
});

test("測試不能關掉：新加的跳過、待辦、只跑一條都擋；正常的測試、字串、註解、剛好叫 skip 的資料不擋", () => {
  const file = "tests/a.test.ts", head = 'import test, { describe } from "node:test";\n', hit = (now, before = "", name = file) => compareArch({ [file]: head + before }, { [name]: head + now }).block.length;
  for (const bad of ['test.skip("一", () => {});', 'test.only("一", () => {});', 'test.todo("一");', 'it.skip("一", () => {});', 'describe.only("一", () => {});', 'test["skip"]("一", () => {});', 'const off = test.skip;',
    'test("一", { skip: true }, () => {});', 'test("一", { todo: true }, () => {});', 'test("一", { only: true }, () => {});', 'test("一", { skip: "之後修" }, () => {});', 'test("一", { skip: !process.env.X }, () => {});', 'test("一", { skip }, () => {});', 'const off = { skip: true };\ntest("一", off, () => {});', 'const a = { skip: true }, b = { ...a, timeout: 1 };\ntest("一", b, () => {});', 'test("一", (process.env.X ? { todo: true } : {}), () => {});', 'test("一", { "skip": true } as any, () => {});',
    'const s = test.skip;\ns("一", () => {});', 'const { skip } = test;\nskip("一", () => {});', 'const { only: one } = describe;', '(test.skip)("一", () => {});', '(test as any).skip("一", () => {});', 'const check = test;\ncheck.only("一", () => {});', 'import * as all from "node:test";\nall.skip("一", () => {});', 'const { test: run } = require("node:test");\nrun.skip("一", () => {});', 'const run = require("node:test");\nrun("一", { skip: true }, () => {});', 'require("node:test")("一", { todo: true }, () => {});', 'import run = require("node:test");\nrun("一", { skip: true }, () => {});', 'const all = await import("node:test");\nall.test("一", { skip: true }, () => {});',
    'test("一", { ["skip"]: true }, () => {});', 'test("一", { [("todo")]: "之後" }, () => {});', 'const { ["skip"]: off } = test;', 'test[("skip")]("一", () => {});', 'test("一", { skip: (true) }, () => {});',
    'test("一", t => t.skip());', 'test("一", async ctx => { ctx.skip("忙"); });', 'test("一", t => { t.todo(); });', 'test("一", async t => { await t.test("小的", { skip: true }, () => {}); });', 'test("一", t => { const { skip } = t; skip(); });', 'test("一", ({ skip }) => skip());', 'const later = (t: TestContext) => t.skip();', 'const later = (why: string, one: any) => one.skip(why);\ntest("一", t => later("忙", t));', 'function body(x: any) { x.skip(); }\ntest("一", body);', 'import { skip } from "node:test";', 'import { test as check } from "node:test";\ncheck.skip("一", () => {});'])
    assert.ok(hit(bad) > 0, bad);
  for (const fine of ['test("一", () => {});', 'test("一", { skip: false, timeout: 5 }, () => {});', '// test.skip("一")\n/* { skip: true } */', 'const text = \'test.skip("一")\';', 'const plans = f({ plans: [], skip: [], only: ids });', 'const hints = { skip: "甲句" };', 'list.skip(); rows.only(1);', 'const { only, skip } = made;\nskip(); only("一", () => {});',
    'const row = { skip: true, only: true, todo: true };\nsend(row); test("一", () => { send({ skip: true }); });', 'const names = rows.map(t => t.skip); rows.forEach(t => t.skip());', 'const t = load(); t.skip(); t.todo();', 'test("一", () => { for (const t of rows) t.skip(); });', 'test("一", t => { rows.map(t => t.skip()); });', 'const run = (test: any) => test.skip("一");', 'test("一", { skip: undefined }, () => {});', 'test("一", { skip: (false) }, () => {});', 'test("一", { ["skip"]: (false as boolean), todo: ((undefined)) }, () => {});', 'const load = require("node:fs");\nload("一", { skip: true });', 'test("跳過 .skip 的字", () => { assert.ok(log[5].skip.has("0")); });']) assert.equal(hit(fine), 0, fine);
  const old = 'test.skip("舊的", () => {});\n';
  assert.equal(hit(old, old), 0, "本來就有的不算"); assert.equal(hit(old, old, "tests/memory/b.test.ts"), 0, "搬檔不算"); assert.equal(hit('test.skip(\n  "舊的",\n  () => {},\n);', old), 0, "重新排版不算"); assert.equal(hit("test.skip('舊的', () => {});", old), 0, "換引號不算"); assert.equal(hit('(test.skip)(`舊的`, () => {});', old), 0); assert.equal(hit('test("舊的", () => {});', old), 0, "打開來當然可以");
  assert.equal(hit('test.skip("新的", () => {});', old), 1, "拿掉一個再加另一個還是算"); assert.equal(hit(old + old, old), 1);
  // 同名的兩個互換：同一個檔、不同檔都要擋；真的搬過去才不算
  const on = 'test("舊的", () => {});\n', other = "tests/b.test.ts", two = (before, now) => compareArch(before, now).block.length;
  assert.equal(hit(on + old, old + on), 1, "同檔同名互換"); assert.equal(hit(old + on, old + on), 0); assert.equal(hit('test("別的", () => {});\n' + old, old), 0, "前面加別的測試不算");
  assert.equal(two({ [file]: old, [other]: on }, { [file]: on, [other]: old }), 1, "不同檔同名互換"); assert.equal(two({ [file]: old, [other]: on }, { [file]: on, [other]: on + old }), 1, "打開這個、在別檔加一個同名的跳過");
  assert.equal(two({ [file]: old + on, [other]: on }, { [file]: on, [other]: on + old }), 0, "真的搬過去"); assert.equal(two({ [file]: old, [other]: on }, { [other]: old }), 1, "刪掉一個、關掉另一個同名的");
  assert.equal(hit('test.skip("一", () => {});', "", "scripts/qa/gate/gate.test.mjs"), 1, "驗收程式自己的考試也算"); assert.equal(compareArch({}, { "lib/a.ts": "list.skip(); const a = { skip: true };" }).block.length, 0, "只看測試");
  assert.equal(compareArch({}, { [file]: "setInterval(x, 1); indexedDB.open('x');" }).block.length, 0, "共用架構的規則不管測試"); assert.deepEqual(weakenings(file, '\ntest.skip("一", () => {});'), [{ how: ".skip", title: "一", nth: 1, line: 2 }]);
  const mail = ["someone", "mail.com"].join("@"), secret = compareArch({}, { [`tests/${mail}.test.ts`]: `test.skip("寄給 ${mail}", () => {});`, [`lib/${mail}.ts`]: "setInterval(x, 1);", [`app/${mail}.tsx`]: "setInterval(x, 1);" });
  assert.equal(secret.block.length, 2); assert.equal(secret.remind.length, 1); assert.ok(!JSON.stringify(secret).includes(mail), "檔名和測試名稱不印出來"); assert.match(secret.block.join(), /第 1 行（\.skip「測試名稱不能公開」）/);
});

test("哪些要覆核：改答案、刪測試、快照、驗收程式、流程要；只新增、只補匯入、清單變少不用", () => {
  const f = (file, status = "M", more = {}) => needsReview({ path: file, status, ...more });
  assert.equal(f("lib/a.ts"), null); assert.equal(f("docs/evan-progress.md"), null);
  assert.equal(f("tests/memory/new.test.ts", "A", { after: "test('x', () => {});" }), null); assert.ok(f("tests/memory/new.test.ts", "A", { after: "test.skip('x', () => {});" }));
  assert.ok(f("tests/memory/a.test.ts", "D")); assert.ok(f("tests/memory/fixtures/a.json", "M", { before: "[1]", after: "[1,2]", added: ["2"] }), "快照、對照表有動就要看");
  const old = 'import { a } from "./x";\ntest("一", () => {\n  const v = a();\n  assert.equal(v, 1);\n  assert.ok(v);\n});\n', edit = (from, to) => f("tests/memory/a.test.ts", "M", { before: old, after: old.replace(from, to) });
  for (const [from, to] of [[/$/, '\ntest("二", () => { assert.ok(1); });'], ["{ a }", "{ a, b }"], ["  assert.ok(v);", "  assert.ok(v);\n  assert.ok(v > 0);"], ["test(", "// 說明\ntest("], [/$/, "\nconst tool = () => 1;"]]) assert.equal(edit(from, to), null, to);
  for (const [from, to] of [["v, 1", "v, 2"], ["{ a }", "{ b }"], ["  assert.ok(v);\n", ""], ["  assert.equal(v, 1);", "  /*\n  assert.equal(v, 1);\n  */"], ["  assert.equal(v, 1);", "  // assert.equal(v, 1);"],
    ["  assert.equal(v, 1);", "  if (false) {\n  assert.equal(v, 1);\n  }"], ["  const v", "  if (a) return;\n  const v"], ["  const v", "  return;\n  const v"], ["() =>", "{ skip: true }, () =>"], ['test("一"', 'test.skip("一"'],
    ["test(", 'onTaipeiDevice("一");\ntest('], ["test(", 'process.env.TZ = "Asia/Taipei";\ntest('], ["test(", "const z = (process.env.TZ = 'UTC');\ntest("], ["test(", 'import "./helpers/quiet";\ntest('], ["test(", "if (false) test("], [/$/, "\nprocess.exit(0);"]]) assert.ok(edit(from, to), to);
  const sites = added => f("scripts/qa/prompt-sites.txt", "M", { added: [added] }); assert.equal(sites("lib/a.ts 私聊・打字"), null); assert.ok(sites("lib/a.ts 沒測：之後補"));
  assert.ok(f(".github/workflows/new.yml", "A", { added: ["x"] })); assert.ok(f("scripts/qa/gate/final.mjs", "M", { added: ["x"] })); assert.ok(f("next.config.mjs", "M", { added: ["x"] })); assert.ok(f("lib/any-allowlist.json", "A", { added: ["x"] }));
  assert.ok(needsReview({ path: "docs/a.test.ts", from: "tests/a.test.ts", status: "R" }), "搬出測試資料夾也算");
  const list = (before, after) => f("scripts/qa/ui-rules-allowlist.json", "M", { before: JSON.stringify(before), after: JSON.stringify(after), removed: ["x"] });
  assert.equal(list({ a: { x: 3, y: 1 } }, { a: { x: 2 } }), null); assert.ok(list({ a: { x: 3 } }, { a: { x: 4 } })); assert.ok(list({ a: {} }, { a: { z: 1 } }));
  assert.ok(onlyShrinks(["a", "b"], ["b"])); assert.ok(!onlyShrinks(["a"], ["b"]));
  assert.equal(f("package.json", "M", { before: '{"scripts":{"a":"1"},"v":1}', after: '{"scripts":{"a":"1"},"v":2}' }), null);
  assert.ok(f("package.json", "M", { before: '{"scripts":{"a":"1"}}', after: '{"scripts":{"a":"true"}}' }));
});

test("核准和 check-review 只由 App 簽：倉庫裡的流程和程式都不能自己發、不能自己核准", () => {
  const dir = path.join(ROOT, ".github/workflows"), plain = file => fs.readFileSync(file, "utf8").replace(/^\s*(?:#|\/\/).*$/gm, "");
  const signs = text => /check-review|write-all|\b(?:statuses|checks|pull-requests)\s*:\s*["']?write|[/`'"](?:statuses|check-runs|reviews|merge(?!-))\b|\bgh\s+(?:pr\s+(?:review|merge)|api)\b/.test(text);
  for (const bad of ["context: check-review", "permissions: write-all", "  statuses: write", "permissions: { checks: write }", "  pull-requests: 'write'", "gh pr review 1 --approve", "gh pr merge 1", "api(`statuses/${head}`)", "pulls/1/reviews"]) assert.ok(signs(bad), bad);
  assert.ok(!signs("permissions: { contents: read, pull-requests: read }"));
  for (const file of fs.readdirSync(dir)) assert.ok(!signs(plain(path.join(dir, file))), file);
  const review = plain(path.join(ROOT, "scripts/qa/gate/review.mjs")); assert.ok(!signs(review)); assert.doesNotMatch(review, /method\s*:/, "只讀");
});

test("PR 說明：少一行、留空、只剩範本都擋；改到測試還要寫理由", () => {
  const body = LINES.map(name => `- **${name}**：無`).join("\n"), template = fs.readFileSync(path.join(ROOT, ".github/pull_request_template.md"), "utf8");
  assert.deepEqual(missingLines(body, LINES), []); assert.deepEqual(missingLines(template, LINES), LINES); assert.deepEqual(missingLines("", LINES), LINES);
  assert.deepEqual(missingLines(body.replace("影響哪些功能**：無", "影響哪些功能**："), LINES), ["影響哪些功能"]);
  assert.deepEqual(missingLines(body.replace("影響哪些功能**：無", "影響哪些功能**：\n  - 聊天"), LINES), []);
  const flagged = [{ path: "tests/a.test.ts", why: "改了既有的答案" }];
  assert.deepEqual(judge({ body, flagged: [] }), []);
  assert.match(judge({ body, flagged }).join(), new RegExp(WHY));
  assert.deepEqual(judge({ body: `${body}\n- ${WHY}：用詞換了`, flagged }), []);
});

test("真的 git：看得出改答案；覆核後只併 main、只改說明不用重看，再改測試或程式就要", () => {
  const dir = temp("repo"), put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  const g = (...args) => git(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], dir).trim(), save = text => { g("add", "-A"); g("commit", "-qm", text); return g("rev-parse", "HEAD"); };
  g("init", "-qb", "main"); put("tests/a.test.ts", "1\n2\n3\n"); put("lib/a.ts", "a\n"); save("起點");
  g("checkout", "-qb", "work"); put("tests/a.test.ts", "1\n二\n3\n"); put("tests/新的.test.ts", "x\n"); const asked = save("改答案");
  const flagged = (base, head) => changedFiles(g("merge-base", base, head), head, dir).filter(needsReview).map(file => file.path);
  assert.deepEqual(flagged("main", "work"), ["tests/a.test.ts"]);
  g("checkout", "-q", "main"); put("lib/a.ts", "b\n"); put("tests/a.test.ts", "0\n1\n2\n3\n"); save("main 往前");
  g("checkout", "-q", "work"); g("merge", "-q", "--no-edit", "main"); const merged = g("rev-parse", "HEAD"), print = commit => fingerprint("main", commit, dir);
  assert.equal(print(asked), print(merged));
  put("docs/進度.md", "x\n"); assert.equal(print(asked), print(save("只改說明")));
  put("lib/b.ts", "x\n"); assert.notEqual(print(asked), print(save("改程式"))); g("rm", "-q", "lib/b.ts"); save("拿掉");
  put("tests/a.test.ts", "0\n1\n貳\n3\n"); assert.notEqual(print(asked), print(save("又改")));
});

test("真的跑一次：本機查得到高風險和私人資料，只讀、輸出看得懂的 JSON；讀舊版本不用另外拉資料夾", () => {
  const dir = temp("inspect"), put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); }, g = (...args) => git(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], dir);
  const save = text => { g("add", "-A"); g("commit", "-qm", text); }, mail = ["someone", "mail.com"].join("@"), body = LINES.map(one => `- ${one}：無`).join("\n"), pr = { number: 7, title: "好", body, head: { ref: "work" } };
  g("init", "-qb", "main"); put("tests/甲.test.ts", "1\n"); put("lib/a.ts", "一\n"); put("lib/空.ts", ""); save("起點"); g("checkout", "-qb", "work");
  put("lib/a.ts", "二\n"); save("一般修改"); pr.head.sha = g("rev-parse", "HEAD").trim(); const plain = inspect({ base: "main", pr, local: true, cwd: dir });
  assert.deepEqual([plain.ok, plain.highRisk, plain.flagged, plain.problems, plain.pr], [true, false, [], [], 7]);
  assert.match(inspect({ base: "main", pr: { ...pr, head: { ref: "work", sha: "a".repeat(40) } }, local: true, cwd: dir }).problems.join(), /不是 PR 7 的最新提交/, "看錯版本不能算過");
  put("tests/甲.test.ts", "2\n"); put("lib/b.ts", `// ${mail}\n`); save("改答案"); const before = g("status", "--porcelain"), risky = inspect({ base: "main", local: true, cwd: dir });
  assert.deepEqual([risky.ok, risky.highRisk, risky.pr], [false, true, null]); assert.deepEqual(risky.flagged, [{ path: "tests/甲.test.ts", why: "動到既有的測試或答案" }]); assert.deepEqual(risky.problems, ["lib/b.ts 第 1 行：信箱"]);
  assert.match(risky.head, /^[0-9a-f]{40}$/); assert.notEqual(risky.fingerprint, plain.fingerprint); assert.ok(!JSON.stringify(risky).includes(mail)); assert.equal(g("status", "--porcelain"), before);
  put(`tests/${mail}.test.ts`, 'test.skip("一", () => {});\n'); fs.rmSync(path.join(dir, "lib/空.ts")); save("檔名有信箱"); const named = inspect({ base: "main", local: true, cwd: dir }), at = named.problems.find(one => one.includes("檔名有信箱"))?.match(/^這次的第 \d+ 個檔/)?.[0];
  assert.ok(at && named.flagged.some(one => one.path === at), "兩邊說的是同一個檔"); assert.ok(!(JSON.stringify(named) + report(named) + report(inspect({ base: "main", cwd: dir }))).includes(mail), "JSON 和日誌都不印檔名"); g("reset", "-q", "--hard", "HEAD^");
  assert.match(inspect({ base: "main", pr, cwd: dir }).problems.join(), new RegExp(WHY), "改到測試要寫理由"); assert.match(report(risky), /擋下[\s\S]*高風險[\s\S]*甲\.test\.ts/);
  assert.deepEqual(readRef("main", ["lib", "tests"], dir), { "lib/a.ts": "一\n", "lib/空.ts": "", "tests/甲.test.ts": "1\n" });
  const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/qa/gate/review.mjs"), "--verify-local", "--base", "main"], { cwd: dir, encoding: "utf8" }); assert.equal(run.status, 1, run.stderr); assert.deepEqual(JSON.parse(run.stdout), risky);
});

test("草稿不跑完整的，也一定不算過；標成可以合併會再跑", () => {
  for (const [file, last] of [["check-all.yml", "check-all"], ["ui-check.yml", "check-ui"]]) {
    const text = fs.readFileSync(path.join(ROOT, ".github/workflows", file), "utf8").replace(/\r/g, ""), end = text.split(`\n  ${last}:\n`)[1];
    assert.match(text, /types: \[.*synchronize.*ready_for_review\]/, file); assert.match(text, /cancel-in-progress: true/, file);
    assert.match(end, /^    if: always\(\)$/m, `${last} 在草稿也要跑：被跳過的話 GitHub 會當成過`);
  }
  assert.equal(verdict({ rules: { result: "success" }, types: { result: "success" }, build: { result: "skipped" }, prompts: { result: "skipped" }, tests: { result: "skipped" } }).length, 3);
});

test("隱私：每一種寫法都擋，只寫位置和種類、不印內容；假的不擋", () => {
  const j = (...parts) => parts.join(""), key = j("sk-", "ant-api03-", "Ab3dEf6hIj9kLmN0pQr5tUv"), long = j("a8Kd02mQ", "x7Zp41Lc9Vt3"), K = "像金鑰或密碼", T = "電話號碼", P = "精確座標";
  const lat = j("23.", "97565"), lng = j("120.", "97388");
  const bad = [[key, K], [j("AI", "za", "SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q"), K], [j("-----BEGIN RSA ", "PRIVATE KEY-----"), K], [j("postgres://me:", "p4ss@db/x"), K], [j("sk_", "live_", long, long), K], [j("sk_", long, long), K], [j("xai-", long, long), K], [j("Authorization: Bearer ", long), K],
    [j("CRON_SECRET=", long), K], [j('"LINE_CHANNEL_ACCESS_TOKEN": "', long, '"'), K], [j("const apiKey = '", long, "'"), K], [j("process.env.PUSH_SECRET ?? '", long, "'"), K], [j('ADMIN_PASSWORD = "', "correct-horse-battery", '"'), K],
    [j("someone", "@", "mail.com"), "信箱"], [j("0912", "-345-", "678"), T], [j("0912", " 345 ", "678"), T], [j("+886 ", "912 345 ", "678"), T], [j("(02) ", "2345-", "6789"), T], [j("A1234", "56789"), "身分證字號"],
    [`lat: ${lat}, lng: ${lng}`, P], [`[${lng}, ${lat}]`, P], [`?lat=${lat}&lng=${lng}`, P], [`@${lat},${lng},17z`, P]];
  for (const [text, kind] of bad) assert.deepEqual(kinds(`前面 ${text} 後面`), [kind], `${kind} ${text.slice(0, 6)}`);
  for (const text of ["1.2345 版", j("sk-", "x".repeat(40)), "a@example.com", "noreply@anthropic.com", "0912000111", "A123456788", "25.03396, 121.56447", "npm i tsx@4.19.2", 'const STORAGE_KEY = "float-chat-settings-v2"', "token: createdAccessTokenValue,", 'CRON_SECRET: "fake-secret-for-test"', "cubic-bezier(0.1234, 0.5678)", "left: 27.3632%; top: 26.3158%", 'd=\\"M10 18.0098V18C10 16.8954\\"', 'const SLOT_TOKEN = "__FLOAT_HISTORY_SLOT__"', "2027-01-02 123456"]) assert.deepEqual(kinds(text), [], text);
  const slow = Date.now(); kinds("a1".repeat(150_000)); assert.ok(Date.now() - slow < 3000, "很長的一行不會卡住");
  const secret = `docs/${j("someone", "@", "mail.com")}.md`, lines = [...bad.map(([text]) => text), "{", `  "lat": ${lat},`, `  "lng": ${lng}`, "}"];
  const out = checkPrivacy({ added: lines.map((text, i) => ({ file: secret, line: i + 1, text })), files: [secret] });
  assert.equal(out.length, bad.length + 2); assert.ok(out.includes(`這次的第 1 個檔 第 ${bad.length + 2} 行：${P}`), "分行寫的座標");
  for (const text of [secret, lat, ...bad.map(([text]) => text)]) assert.ok(!out.join("\n").includes(text), "不印內容");
  const put = (...files) => checkPrivacy({ files, unread: files }).length;
  assert.equal(put("shot.png", "components/a.webp", "lib/b.zip", "public/c.zip", "docs/d.pdf", "lib/utf16.ts"), 6); assert.equal(put("public/art/a.webp", "public/fonts/a.woff2", "custom-apps/x/icon.png"), 0);
});

test("隱私：檔名裡的號碼黏著副檔名、底線、連字號也認得，三支檢查都擋、都不印", () => {
  const phone = ["0912", "345", "678"].join(""), dashed = ["0912", "345", "678"].join("-"), spot = [["23", "97565"].join("."), ["120", "97388"].join(".")].join(",");
  const names = [`${phone}.test.ts`, `${phone}.ts`, `call_${phone}.ts`, `call-${phone}-old.ts`, `a.${phone}.b.ts`, `${dashed}.test.ts`, `call-${dashed}.ts`, `${phone}/a.ts`, `${spot}.ts`].map(name => `tests/${name}`);
  for (const name of names) {
    const found = checkPrivacy({ files: [name] }); assert.equal(found.length, 1, name); assert.match(found[0], /^這次的第 1 個檔：檔名有(?:電話號碼|精確座標)$/);
    const arch = compareArch({}, { [name]: 'test.skip("一", () => {});', [name.replace("tests/", "lib/")]: "setInterval(x, 1); loadMemoryEntries(id);" }).block; assert.equal(arch.length, 3); for (const secret of [phone, dashed, spot]) assert.ok(!(arch.join() + found.join()).includes(secret), name);
  }
  assert.deepEqual(checkPrivacy({ files: ["tests/memory/next-fixes-1228.test.ts", "docs/handoff-2027-01-02.md", "lib/a.v1.2.3.ts", "tests/1767312000000.test.ts"] }), []); assert.deepEqual(checkWords({ branch: `fix-${phone}` }), ["PR 分支名：電話號碼"]);
  const dir = temp("phone"), g = (...args) => git(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], dir), put = (name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  g("init", "-qb", "main"); put("a.md", "一"); g("add", "-A"); g("commit", "-qm", "1"); g("checkout", "-qb", "work"); put(names[0], 'test.skip("一", () => {});\n'); g("add", "-A"); g("commit", "-qm", "2");
  const result = inspect({ base: "main", local: true, cwd: dir }); assert.deepEqual(result.problems, ["這次的第 1 個檔：檔名有電話號碼"]); assert.equal(result.flagged[0].path, "這次的第 1 個檔"); assert.ok(!(JSON.stringify(result) + report(result)).includes(phone));
});

test("隱私：PR 標題、說明、分支名在覆核那一關查，每次重新讀", () => {
  const mail = ["someone", "mail.com"].join("@");
  assert.deepEqual(checkWords({ title: "好", body: `一\n${mail}`, branch: mail }), ["PR 分支名：信箱", "PR 說明第 2 行：信箱"]); assert.deepEqual(checkWords({ title: "好", body: null, branch: "a" }), []);
  const body = LINES.map(one => `- ${one}：無`).join("\n"), ask = { flagged: [] };
  assert.equal(judge({ ...ask, body }).length, 0); assert.equal(judge({ ...ask, body: `${body}\n${mail}` }).length, 1);
});

test("隱私：只看這次新增的行，行號對得上；讀不到的檔說出來", () => {
  const dir = temp("privacy"), put = (name, text) => fs.writeFileSync(path.join(dir, name), text), mail = ["old", "mail.com"].join("@");
  git(["init", "-q"], dir); git(["config", "user.email", "a@example.com"], dir); git(["config", "user.name", "a"], dir);
  put("甲.md", `一\n${mail}\n三\n`); git(["add", "-A"], dir); git(["commit", "-qm", "1"], dir);
  put("甲.md", `一\n${mail}\n三\n++ 四\n${mail}\n`); put("乙.ts", "a\0b"); git(["add", "-A"], dir); git(["commit", "-qm", "2"], dir);
  assert.deepEqual(checkPrivacy(changes("HEAD^1", dir)), ["甲.md 第 5 行：信箱", "乙.ts：讀不到內容，存成一般的 UTF-8 文字"]);
  assert.throws(() => changes("HEAD", dir), /沒有讀到/);
});

test("綠燈之後改 PR 標題或說明也會重跑", () => {
  const text = fs.readFileSync(path.join(ROOT, ".github/workflows/check-all.yml"), "utf8").replace(/\r/g, "").replace(/#.*$/gm, ""), on = text.split(/^on:\n/m)[1].split(/^\S/m)[0];
  assert.deepEqual(on.match(/^  pull_request:\s+types: \[(.*)\]/m)?.[1].split(",").map(one => one.trim()).sort(), ["edited", "opened", "ready_for_review", "reopened", "synchronize"]);
});

test("流程檔不用 pull_request_target：公開倉庫預設不讓它跑，用了等於沒檢查", () => {
  const dir = path.join(ROOT, ".github/workflows"), text = file => fs.readFileSync(path.join(dir, file), "utf8").replace(/^\s*#.*$/gm, "");
  for (const file of fs.readdirSync(dir)) assert.doesNotMatch(text(file), /pull_request_target/, file);
  const flow = text("check-all.yml"); for (const one of ["gate.test.mjs", "arch.mjs --base", "privacy.mjs --base", "review.mjs --base"]) assert.ok(flow.includes(one), `check-all 要跑 ${one}`);
});

test("決策紀錄：真的那一份讀得懂；加在「換掉的禁令」裡才放行，格式範例和別的段落不算", () => {
  const text = fs.readFileSync(path.join(ROOT, "docs/decisions.md"), "utf8").replace(/\r/g, ""), head = "## 換掉的禁令\n", item = "\n- 換掉：禁止試試看這一句。\n  改成：拿掉\n  負責人同意：2027-01-02，測試\n";
  assert.equal(text.split(head).length, 2, "只有一段"); assert.ok(!agreed(text).includes("原本那一句的全文"));
  assert.ok(agreed(text.replace(head, head + item)).includes("禁止試試看這一句")); assert.ok(!agreed(item + text).includes("禁止試試看這一句"));
  const ask = after => needsReview({ path: "docs/decisions.md", status: "M", before: text, after }); assert.ok(ask(text.replace(head, head + item))); assert.equal(ask(text.replace("\n## ", "\n多一行\n\n## ")), null);
});

test("更新內容：改到看得到的卻沒寫就擋；寫了新的一版、只改註解、說明寫了「無（原因）」才過", async () => {
  const old = JSON.stringify([{ version: "2027.01.02.9", date: "2027-01-02", lines: ["舊的"] }]), add = (version, more = {}) => JSON.stringify([{ version, date: "2027-01-03", lines: ["新的"], ...more }, ...JSON.parse(old)]);
  const page = { path: "components/a.tsx", before: "const a = 1;", after: "const a = 2;" };
  const run = (files, after = old, body = "") => verdictNews({ files, before: old, after, readBody: async () => body }).then(result => result.ok);
  assert.equal(await run([page]), false);
  for (const path of ["lib/a.ts", "styles/a.css", "app/page.tsx", "public/a.svg"]) assert.equal(await run([{ ...page, path }]), false, path);
  assert.equal(await run([{ path: "components/b.tsx", before: "", after: "新檔" }]), false); assert.equal(await run([{ path: "components/b.tsx", before: "舊檔", after: "" }]), false, "拿掉東西也要寫");
  assert.equal(await run([page], add("2027.01.02.10")), true, "版本照數字比");
  for (const [why, after] of [["版本沒有比較新", add("2027.01.02.8")], ["同一版", add("2027.01.02.9")], ["沒寫日期", add("2027.01.03.1", { date: undefined })], ["沒有內容", add("2027.01.03.1", { lines: [" "] })], ["只改舊的", old.replace("舊的", "改過")]]) assert.equal(await run([page], after), false, why);
  assert.equal(await run([{ ...page, after: "// 說明\nconst a  = 1; /* 好 */" }]), true, "只改註解");
  assert.equal(await run([{ path: "components/a.tsx", before: 'const t = "image/*", a = 1; /* 好 */', after: 'const t = "image/*", a = 2; /* 好 */' }]), false, "字串裡的 /* 不是註解");
  for (const path of ["tests/memory/a.test.ts", "docs/a.md", "scripts/qa/a.mjs", ".github/workflows/a.yml"]) assert.equal(await run([{ ...page, path }]), true, path);
  for (const body of ["- 使用者看得到的改變：無（搬檔案，畫面一樣）", "- **使用者看得到的改變**：無，只改型別"]) assert.equal(await run([page], old, body), true, body);
  for (const body of ["", "- 使用者看得到的改變：", "- 使用者看得到的改變：無", "- 使用者看得到的改變：無（）", "- 使用者看得到的改變：按鈕變大", "<!-- 使用者看得到的改變：無（範例文字） -->"]) assert.equal(await run([page], old, body), false, body);
  const flow = fs.readFileSync(path.join(ROOT, ".github/workflows/check-all.yml"), "utf8");
  assert.match(flow, /node scripts\/qa\/gate\/news\.mjs/, "check-all 真的有跑");
});

const OLD_NEWS = [{ version: "2027.01.02.9", lines: ["舊的"] }, { version: "2027.01.02.8", lines: ["更舊"] }];
const news = list => JSON.stringify(list), added = (more = {}) => news([{ version: "2027.01.03.1", date: "2027-01-03", lines: ["新的"], ...more }, ...OLD_NEWS]);

test("更新內容：要實際新增一版；版本、日期不合格的擋，只改更新內容檔也要驗", async () => {
  assert.ok(fs.readFileSync(path.join(ROOT, "lib/whats-new.ts"), "utf8").includes(`${VERSION}.test(item.version)`), "版本格式跟 App 讀的一樣");
  const page = { path: "components/a.tsx", before: "const a = 1;", after: "const a = 2;" };
  const run = (after, files = [page]) => verdictNews({ files, before: news(OLD_NEWS), after, readBody: async () => "" }).then(result => result.ok);
  const bumped = { version: "2027.01.03.1", date: "2027-01-03", lines: ["舊的"] };
  assert.equal(await run(added()), true, "合法新增首筆");
  for (const [why, after] of [
    ["舊首筆升版補日期", news([bumped, OLD_NEWS[1]])], ["舊首筆升版改字", news([{ ...bumped, lines: ["改過"] }, OLD_NEWS[1]])],
    ["舊首筆升版、底下墊一版湊數", news([{ ...bumped, lines: ["改過"] }, OLD_NEWS[1], { version: "1", date: "2027-01-01", lines: ["墊"] }])],
    ["照抄舊內容", added({ lines: ["舊的"] })],
  ]) assert.equal(await run(after), false, why);
  const only = [{ path: "data/whats-new.json", before: news(OLD_NEWS), after: "" }];
  for (const [why, after] of [["版本帶字", added({ version: "2027.01.03.bad" })], ["版本是數字", added({ version: 2028 })], ["版本太長", added({ version: "2027".repeat(6) })],
    ["月日不存在", added({ date: "2027-99-99" })], ["二月三十", added({ date: "2027-02-30" })], ["不是閏年", added({ date: "2027-02-29" })],
    ["新版沒日期", added({ date: undefined })], ["版本沒比較新", added({ version: "2027.01.02.1" })], ["版本重複", added({ version: "2027.01.02.9" })],
    ["內容不是陣列", added({ lines: "新的" })], ["內容不是文字", added({ lines: [1] })], ["壞掉的 JSON", "[{"], ["不是陣列", "{}"], ["檔案刪掉", ""]]) {
    assert.equal(await run(after), false, why); assert.equal(await run(after, only), false, `只改更新內容檔：${why}`);
  }
  assert.equal(await run(news([{ ...OLD_NEWS[0], lines: ["修錯字"] }, OLD_NEWS[1]]), only), true, "只修舊版錯字，舊版不必補日期");
  assert.equal(await run(added({ date: "2028-02-29" }), only), true);
});

test("更新內容豁免：同一行、括號要閉合、要有實際原因，程式碼區塊和註解裡的不算", () => {
  const line = value => `- 使用者看得到的改變：${value}`;
  for (const value of ["無（修 UI）", "無(修 UI)。", "無（只搬檔案 (lib)，畫面一樣）", "無：改型別"]) assert.equal(excused(line(value)), true, value);
  assert.equal(excused("**使用者看得到的改變：無（修 UI）**"), true);
  assert.equal(excused(`\`\`\`\n範例\n\`\`\`\n${line("無（修 UI）")}`), true, "程式碼區塊之後照常讀");
  for (const value of ["無（原因）", "無（**）", "無（……）", "無（修 UI", "無（修 (UI）"]) assert.equal(excused(line(value)), false, value);
  const good = line("無（修 UI）");
  for (const body of [`\`\`\`\n${good}\n\`\`\``, `~~~md\n${good}\n~~~`, `\`\`\`\`\n\`\`\`\n${good}\n\`\`\`\``, `\`\`\`\n${good}`, `    ${good}`, `<!--\n${good}\n-->`, `<!--\n${good}`,
    "使用者看得到的改變：\n無（修 UI）", line("無（\n修 UI）")]) assert.equal(excused(body), false, body);
  assert.equal(excused(fs.readFileSync(path.join(ROOT, ".github/pull_request_template.md"), "utf8")), false, "範本原樣");
  const flow = fs.readFileSync(path.join(ROOT, ".github/workflows/check-all.yml"), "utf8");
  assert.match(flow, /pull_request:\r?\n(?: *#.*\r?\n)* *types: \[[^\]]*\]/, "有指定哪些時候要跑");
  const types = flow.match(/types: \[([^\]]*)\]/)[1].split(",").map(one => one.trim());
  for (const type of ["opened", "synchronize", "reopened", "edited"]) assert.ok(types.includes(type), `${type}：改 PR 說明要重驗；可以再加別的（例如 ready_for_review）`);
});

test("更新內容偵測：斷句換行、字串內容、入口檔算改變；排版和註解不算", () => {
  const seen = (path, before, after) => visible([{ path, before, after }]).length === 1;
  for (const [path, before, after] of [
    ["components/a.tsx", "const A = () => { return <b/>; };", "const A = () => { return\n<b/>; };"],
    ["lib/a.ts", "function f() { return x; }", "function f() { return\nx; }"],
    ["components/a.tsx", "const A = <p>甲 {b}</p>;", "const A = <p>甲{b}</p>;"],
    ["lib/a.ts", "const t = 'a  b';", "const t = 'a b';"], ["lib/a.ts", "const t = `a\nb`;", "const t = `a b`;"],
    ["styles/a.css", 'a::after { content: "/*A*/"; }', 'a::after { content: "/*B*/"; }'],
    ["styles/a.css", 'a { content: "x  y"; }', 'a { content: "x y"; }'], ["styles/a.css", "a :hover {}", "a:hover {}"], ["styles/a.css", "a b {}", "ab {}"],
    ["middleware.ts", 'const e = "請先登入帳號。";', 'const e = "請登入。";'], ["next.config.mjs", "export default { a: 1 };", "export default { a: 2 };"],
    ["lib/empty.ts", "", "// 新檔"],
  ]) assert.equal(seen(path, before, after), true, `${path} ${after}`);
  for (const [path, before, after] of [
    ["lib/a.ts", "let x=1", "let x = 1"], ["lib/a.ts", "f(a,b);", "f(\n  a, // 甲\n  b\n);"],
    ["components/a.tsx", "const A = <div><p>甲</p></div>;", "const A = <div>\n  {/* 說明 */}\n  <p>\n    甲\n  </p>\n</div>;"],
    ["styles/a.css", "a{color:red}", "/* 說明 */\na {\n  color: red;\n}\n"],
  ]) assert.equal(seen(path, before, after), false, `${path} ${after}`);
});

test("更新內容：實際跑指令，擋下回 1、放行回 0", () => {
  const dir = temp("news"), base = temp("news-base");
  const put = (root, file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  const g = (...args) => git(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], dir);
  const start = { "data/whats-new.json": news(OLD_NEWS), "lib/a.ts": "let x=1\n", "lib/b.ts": "function f() { return 1; }\n", "styles/a.css": 'a { content: "/*A*/"; }\n', "middleware.ts": 'export const e = "甲";\n' };
  g("init", "-qb", "main");
  for (const [file, text] of Object.entries(start)) { put(dir, file, text); put(base, file, text); }
  g("add", "-A"); g("commit", "-qm", "起點"); const first = g("rev-parse", "HEAD").trim();
  // 不連網路：把讀 PR 說明換成環境變數
  const stub = "data:text/javascript,globalThis.fetch=async()=>({ok:true,json:async()=>({body:process.env.BODY})})";
  const run = (changes, body = "") => {
    g("reset", "-q", "--hard", first);
    for (const [file, text] of Object.entries(changes)) put(dir, file, text);
    g("add", "-A"); g("commit", "-qm", "改");
    const out = spawnSync(process.execPath, ["--import", stub, path.join(import.meta.dirname, "news.mjs"), "--base", base], { cwd: dir, encoding: "utf8", env: { ...process.env, BODY: body, GITHUB_STEP_SUMMARY: "" } });
    assert.match(out.stdout, /### 更新內容/, out.stderr);
    assert.equal(out.status, out.stdout.includes("**擋下**") ? 1 : 0, out.stderr || out.stdout);
    return out.status;
  };
  const page = { "middleware.ts": 'export const e = "乙";\n' }, file = text => ({ "data/whats-new.json": text });
  assert.equal(run(page), 1, "middleware.ts");
  assert.equal(run({ ...page, ...file(added()) }), 0, "合法新增首筆");
  assert.equal(run({ ...page, ...file(news([{ version: "2027.01.03.1", date: "2027-01-03", lines: ["舊的"] }, OLD_NEWS[1]])) }), 1, "舊首筆升版");
  for (const more of [{ version: "2027.01.03.bad" }, { version: 2028 }, { date: "2027-99-99" }]) assert.equal(run(file(added(more))), 1, JSON.stringify(more));
  assert.equal(run(file("[{")), 1, "只改更新內容檔但格式錯");
  assert.equal(run(file(added())), 0);
  for (const value of ["無（原因）", "無（**）", "無（修 UI"]) assert.equal(run(page, `- 使用者看得到的改變：${value}`), 1, value);
  assert.equal(run(page, "```\n- 使用者看得到的改變：無（修 UI）\n```"), 1, "程式碼區塊");
  assert.equal(run(page, "- 使用者看得到的改變：無（修 UI）"), 0);
  assert.equal(run({ "lib/b.ts": "function f() { return\n1; }\n" }), 1, "return 換行");
  assert.equal(run({ "styles/a.css": 'a { content: "/*B*/"; }\n' }), 1, "content 字串");
  assert.equal(run({ "lib/a.ts": "let x = 1\n" }), 0, "純排版");
  for (const body of ["![使用者看得到的改變：無（修 UI）](a.png)", "~~使用者看得到的改變：無（修 UI）~~"]) assert.equal(run(page, body), 1, body);
  assert.equal(run({ ...page, ...file(added({ lines: [..."123456"].map(() => "\u200b").concat("第七行") })) }), 1, "前六行看不見");
  assert.equal(run({ "styles/a.css": 'a { content: "/*A*/"; margin:0.5em }\n' }), 1, "多一個值");
});

test("更新內容：原有版本原順序留著，新版只能從第 1 版加；版本號一段一段的數字", async () => {
  const before = news(OLD_NEWS), one = (version, lines = ["新的"]) => ({ version, date: "2027-01-03", lines });
  const page = { path: "components/a.tsx", before: "const a = 1;", after: "const a = 2;" }, file = { path: "data/whats-new.json", before, after: "" };
  const run = (after, files) => verdictNews({ files, before, after, readBody: async () => "" }).then(result => result.ok);
  const [top, last] = OLD_NEWS;
  for (const [why, list] of [["清空", []], ["刪首版", [last]], ["刪末版", [top]], ["換順序", [last, top]], ["新版放末尾", [...OLD_NEWS, one("2027.01.03.1")]],
    ["新版插中間", [top, one("2027.01.03.1"), last]], ["清掉舊內容", [{ ...top, lines: [] }, last]], ["兩個新版上小下大", [one("2027.01.03.1"), one("2027.01.03.2", ["另一件"]), ...OLD_NEWS]],
    ...["2028..-", "2028.", ".2028", "2027.01..03", "-"].map(version => [version, [one(version), ...OLD_NEWS]])]) {
    assert.equal(await run(news(list), [file]), false, `只改更新內容檔：${why}`); assert.equal(await run(news(list), [page, file]), false, why);
  }
  for (const lines of [["舊 的"], ["  舊的  ", "更舊"], ["舊的\u200b"], ["更　舊"]]) assert.equal(await run(news([one("2027.01.03.1", lines), ...OLD_NEWS]), [page]), false, `舊文只加空白：${lines}`);
  assert.equal(await run(news([{ ...top, lines: ["舊 的"] }, last]), [page]), false, "改舊版的空白不算寫了");
  assert.equal(await run(news([one("2027.01.03.2", ["另一件"]), one("2027.01.03.1"), ...OLD_NEWS]), [page]), true, "一次加兩版，上大下小");
  assert.equal(await run(news([one("2027.01.03-1"), ...OLD_NEWS]), [page]), true);
  assert.equal(await run(before, [page]), false, "沒動更新內容");
});

test("更新內容豁免：照 Markdown 結構讀，整行只能是無（原因）", () => {
  const good = "使用者看得到的改變：無（修 UI）";
  for (const value of ["無（實際原因）", "無（ 原因。）", "無（理由）", "無（填入原因）", "無（原因換成實際理由）", "無（待補）", "無（TODO）", "無：實際原因",
    "無（修 UI）有改畫面", "無（修 UI）有改（畫面）", "無（修 UI）（畫面）", "無（修 UI），另外改了按鈕"]) assert.equal(excused(`- 使用者看得到的改變：${value}`), false, value);
  for (const body of [`- 步驟\n\n  ~~~md\n  ${good}\n  ~~~`, `1. 步驟\n\n   ~~~md\n   - ${good}\n   ~~~`, `10. ~~~md\n    ${good}\n    ~~~`, `- a\n  - b\n\n        ~~~\n        ${good}\n        ~~~`,
    `1. 步驟\n\n   \`\`\`\n   ${good}\n   \`\`\``, `- ~~~md\n  ${good}`, `> ${good}`, `<pre>\n${good}\n</pre>`, `\`\n${good}\n\``, `說明 <!--\n${good}\n-->`]) assert.equal(excused(body), false, body);
  for (const body of [good, `- ${good}`, `1. ${good}`, `## ${good}`, `- **使用者看得到的改變**：無（修 UI）。`, `- 步驟\n\n  ~~~md\n  範例\n  ~~~\n\n- ${good}`,
    "- 使用者看得到的改變：無（只改 `a.ts` 的型別）", "- 使用者看得到的改變：無（搬檔案（lib），畫面一樣）", `- 上一行\r\n- ${good}\r\n- 下一行`]) assert.equal(excused(body), true, body);
});

test("樣式偵測：複合和後代選擇器不同；子、兄弟選擇器和值的排版空白不算", () => {
  const seen = (before, after) => visible([{ path: "styles/a.css", before, after }]).length === 1;
  for (const [before, after] of [
    [".a/**/.b {}", ".a .b {}"], [".a.b {}", ".a .b {}"], [".a /**/ .b {}", ".a.b {}"], ["div/**/p {}", "divp {}"], ["div/**/p {}", "div p {}"], ["a { margin: 1px/**/2px }", "a { margin: 1px2px }"],
    ["a { width: calc(1px + 2px) }", "a { width: calc(1px+2px) }"], ["a { margin: 0 +2px }", "a { margin: 0+2px }"], ["@media (x) and (y) {}", "@media (x) and(y) {}"],
    [".a>.b {}", ".a .b {}"], [".a>.b {}", ".a~.b {}"], ["@media x { a :hover {} }", "@media x { a:hover {} }"],
  ]) assert.equal(seen(before, after), true, `${before} → ${after}`);
  for (const [before, after] of [
    [".a>.b{}", ".a > .b {}"], [".a+.b~.c{}", ".a + .b ~ .c {}"], [".a/**/.b{}", ".a.b {}"], [".a>/* 說明 */.b{}", ".a > .b {}"],
    ["a:not(.b>.c),d{}", "a:not( .b > .c ),\nd {}"], ["@media x{.a>.b{}}", "@media x {\n  .a > .b {\n  }\n}"], ["a{color:red!important}", "a {\n  color: red !important;\n}"], ["a{b:c}", "a {\n  b: c;\n}\n"],
  ]) assert.equal(seen(before, after), false, `${before} → ${after}`);
});

test("更新內容：圖片替代文字、刪除線不能當豁免；照 App 截行；值裡的註解不黏字", async () => {
  const good = "使用者看得到的改變：無（修 UI）";
  for (const body of [`![${good}](a.png)`, `- ![${good}](a.png)`, `~~${good}~~`, `- ~~${good}~~`, `~${good}~`, `<del>${good}</del>`, `<del>\n${good}\n</del>`, `\`${good}\``,
    "使用者看得到的改變：無（![修 UI](a.png)）", "使用者看得到的改變：無（~~修 UI~~）", `${good}~~，畫面有改~~`, `${good}![有改](a.png)`, "使用者看得到的改變：無（\u3164\u3164）"]) assert.equal(excused(body), false, body);
  for (const body of [`- ${good} <!-- 說明 -->`, `- _${good}_`, `~~舊的寫法~~\n\n${good}`, "使用者看得到的改變：無（只改 [型別](a.md)）"]) assert.equal(excused(body), true, body);

  const app = fs.readFileSync(path.join(ROOT, "lib/whats-new.ts"), "utf8");
  assert.ok(app.includes('line.trim() !== "").map(line => line.trim().slice(0, 80)).slice(0, 12)') && app.includes("const MAX_LINES = 6;"), "App 改了截行方式，這裡要跟著改");
  const blank = ["\u200b", "\u200c", "\u200d", "\u2060", "\u200b\u200b", "\u3164"], page = { path: "components/a.tsx", before: "const a = 1;", after: "const a = 2;" };
  const run = lines => verdictNews({ files: [page], before: news(OLD_NEWS), after: added({ lines }), readBody: async () => "" }).then(result => result.ok);
  assert.equal(await run([...blank, "第七行才寫"]), false);
  assert.equal(await run([...blank.slice(1), "第六行寫"]), true);
  assert.equal(await run(["", "  ", "\uFEFF", "", "", "", "空行 App 不算"]), true);
  // 更新紀錄看得到十二行：照抄舊版第七行以後的字也算照抄
  const long = [{ ...OLD_NEWS[0], lines: [..."一二三四五六七"] }, OLD_NEWS[1]];
  assert.equal((await verdictNews({ files: [page], before: news(long), after: news([{ version: "2027.01.03.1", date: "2027-01-03", lines: ["七"] }, ...long]), readBody: async () => "" })).ok, false);

  const seen = (before, after) => visible([{ path: "styles/a.css", before, after }]).length === 1;
  for (const [before, after] of [["a{margin:0/**/.5em}", "a{margin:0.5em}"], ["a{margin:1px/**/-2px}", "a{margin:1px-2px}"], ["a{margin:0/**/#f}", "a{margin:0#f}"], ["a{width:5/**/%}", "a{width:5%}"], [".a/**/.b{}", ".a .b{}"]]) assert.equal(seen(before, after), true, `${before} → ${after}`);
  for (const [before, after] of [["a{margin:0/**/.5em}", "a {\n  margin: 0 .5em;\n}"], [".a/**/.b{}", ".a.b {}"], [".a>.b{}", ".a > .b {}"], ["a{color:red/* 紅 */}", "a { color: red; }"]]) assert.equal(seen(before, after), false, `${before} → ${after}`);
});

test("更新內容：擋下時列檔名，不能公開的檔名換掉，畫面和摘要都不印", () => {
  const dir = temp("news-name"), base = temp("news-name-base"), summary = path.join(temp("news-summary"), "summary.md");
  const g = (...args) => git(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], dir);
  // 拆開寫，這一行本身才不會被隱私檢查擋
  const secret = ["someone.private", "@", "gmail", ".com"].join("");
  const put = file => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), "x"); };
  g("init", "-qb", "main"); put("README.md"); g("add", "-A"); g("commit", "-qm", "起點");
  put(`public/${secret}.txt`); put("public/ok.txt"); g("add", "-A"); g("commit", "-qm", "改");
  const stub = "data:text/javascript,globalThis.fetch=async()=>({ok:true,json:async()=>({body:String()})})";
  const out = spawnSync(process.execPath, ["--import", stub, path.join(import.meta.dirname, "news.mjs"), "--base", base], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summary } });
  assert.equal(out.status, 1, out.stderr);
  for (const text of [out.stdout, fs.readFileSync(summary, "utf8")]) {
    assert.match(text, /- public\/ok\.txt/); assert.match(text, /檔名不能公開/);
    assert.ok(!text.includes(secret) && !text.includes("someone.private"), "敏感檔名沒有印出來");
  }
  assert.ok(!out.stderr.includes(secret));
});

const twoNew = lines => news([{ version: "2027.01.03.2", date: "2027-01-03", lines: lines("甲") }, { version: "2027.01.03.1", date: "2027-01-03", lines: lines("乙") }, ...OLD_NEWS]);
const runTwo = lines => verdictNews({ files: [{ path: "components/a.tsx", before: "const a = 1;", after: "const a = 2;" }], before: news(OLD_NEWS), after: twoNew(lines), readBody: async () => "" }).then(result => result.ok);

test("更新內容：一次加兩版共用彈窗六行，第四行才寫的跳不出來，擋", async () => {
  const app = fs.readFileSync(path.join(ROOT, "lib/whats-new.ts"), "utf8");
  assert.ok(app.includes("while (left > 0) entries.forEach((entry, i) => { if (left > 0 && take[i] < entry.lines.length) { take[i]++; left--; } });"), "App 改了挑重點的方式，這裡要跟著改");
  assert.equal(await runTwo(name => ["\u200b", "\u200b", "\u200b", `${name}的新字`]), false);
});

test("更新內容：一次加兩版，第三行的新字進得了彈窗，過", async () => {
  assert.equal(await runTwo(name => ["\u200b", "\u200b", `${name}的新字`]), true);
});

// 流程檔的結構：必要檢查的名字、等哪幾項、每一步真的有跑、快取和打包共用。js-yaml 是 eslint 帶進來的
const yaml = createRequire(import.meta.url)("js-yaml");
const FLOW_FILES = [".github/workflows/check-all.yml", ".github/workflows/ui-check.yml", ".github/workflows/cache-warm.yml", ".github/workflows/android-shell.yml", ".github/actions/setup/action.yml", ".github/actions/browser/action.yml"];
const readFlows = () => Object.fromEntries(FLOW_FILES.map(file => [file.split("/").at(-2) === "workflows" ? path.basename(file) : file.split("/").at(-2), fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r/g, "")]));

// 每個 job 一定要真的跑的指令，一字不差：改成 echo、多一個參數、加條件、換掉執行它的 shell 都算拿掉
const AUDIT = 'node scripts/qa/ui/ui-audit.cjs --changed --base "origin/$GITHUB_BASE_REF"', NOW = '"$RUNNER_TEMP/now.json"', MAIN = '"$RUNNER_TEMP/main.json"';
const REQUIRED = {
  "check-all.yml": {
    rules: ["node --test scripts/qa/gate/gate.test.mjs", 'git worktree add -q "$RUNNER_TEMP/main" HEAD^1 && node scripts/qa/gate/arch.mjs --base "$RUNNER_TEMP/main"', 'node scripts/qa/gate/news.mjs --base "$RUNNER_TEMP/main"',
      "node scripts/qa/gate/review.mjs --base HEAD^1 --pr ${{ github.event.pull_request.number }}", "node scripts/qa/gate/privacy.mjs --base HEAD^1", "npm run check:tw && npm run check:sdk && npm run check:weixin && npm run check:push"],
    types: ["node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit --incremental false"],
    build: ["npm run build"],
    prompts: [`node scripts/qa/gate/prompts.mjs ${MAIN} ${NOW}`],
    "tests-part": ['node scripts/qa/gate/tests.mjs --zone "${{ matrix.zone }}" --part ${{ matrix.part }}/2 --out "$RUNNER_TEMP/gate/${{ strategy.job-index }}.json"'],
    tests: ['node scripts/qa/gate/tests.mjs --check gate --zones "$ZONES" --parts 2', 'test "${{ needs.tests-part.result }}" = success'],
    "check-all": ["node scripts/qa/gate/final.mjs"],
  },
  "ui-check.yml": {
    rules: ["node scripts/qa/ui-rules.cjs --check", "node scripts/qa/type-scale.cjs --check", "node scripts/qa/ui/surfaces.cjs --check", "npx --yes tsx --test tests/memory/ui-rules.test.ts tests/memory/type-scale.test.ts tests/memory/ui-audit-judge.test.ts"],
    "ui-build": [`${AUDIT} --build`],
    screens: ["node scripts/qa/ui/self-test.cjs", `${AUDIT} --shard \${{ matrix.part }}/8 --workers 3 --prebuilt`],
    "check-ui": [["rules", "ui-build", "screens"].map(one => `test "\${{ needs.${one}.result }}" = success`).join(" && ")],
  },
};

function flowProblems(texts) {
  const out = [], need = (ok, what) => { if (!ok) out.push(what); };
  let docs; try { docs = Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, yaml.load(text)])); } catch (error) { return [`YAML 壞了：${error.reason}`]; }
  const all = docs["check-all.yml"]?.jobs ?? {}, ui = docs["ui-check.yml"]?.jobs ?? {};
  const steps = job => job?.steps ?? [], uses = (job, what) => steps(job).some(step => step.uses === what), SETUP = "./.github/actions/setup", BROWSER = "./.github/actions/browser";
  const DRAFT = "${{ !github.event.pull_request.draft }}";
  for (const [name, text] of Object.entries(texts)) need(!/continue-on-error|\|\| *(?:true\b|:|exit 0)|--passWithNoTests/.test(text), `${name}：失敗被吞掉`);

  for (const [jobs, last, needs] of [[all, "check-all", JOBS], [ui, "check-ui", ["rules", "ui-build", "screens"]]]) {
    need(jobs[last]?.if === "always()" && !jobs[last]?.name, `${last} 要在、名字不能改、一定要跑`);
    need(JSON.stringify(jobs[last]?.needs) === JSON.stringify(needs), `${last} 要等 ${needs}`);
    for (const one of needs) need(jobs[one] && !jobs[one].name && [undefined, DRAFT, `\${{ always() && !github.event.pull_request.draft }}`].includes(jobs[one].if), `${one} 要在、名字不能改、只有草稿能不跑`);
  }
  for (const [file, jobs] of Object.entries(REQUIRED)) {
    need(!docs[file]?.defaults, `${file}：不能改預設的 shell`);
    for (const [name, commands] of Object.entries(jobs)) {
      const job = docs[file]?.jobs?.[name];
      need(!job?.defaults, `${name}：不能改預設的 shell`);
      for (const command of commands) need(steps(job).some(step => step.run === command && [undefined, "always()"].includes(step.if) && !step.shell), `${name} 要跑 ${command}`);
    }
  }
  need(steps(ui["check-ui"]).length === 1 && steps(ui["check-ui"])[0].if === undefined, "check-ui 只有一步判定，不能加條件");
  need(steps(all["check-all"]).some(step => step.run === "node scripts/qa/gate/final.mjs" && step.if === undefined && step.env?.NEEDS === "${{ toJSON(needs) }}"), "check-all 的判定要拿到每一項的結果、不能加條件");
  // PR 帶進來的名字、文字不能直接插進指令，要走環境變數
  for (const [name, doc] of Object.entries(docs)) for (const step of [...Object.values(doc.jobs ?? {}).flatMap(steps), ...(doc.runs?.steps ?? [])]) need(!/\$\{\{[^}]*(?:base_ref|head_ref|\.title|\.body|\.head\.ref)/.test(step.run ?? ""), `${name}：PR 的內容插進了指令`);
  for (const one of ["rules", "types", "build", "prompts", "tests-part"]) need(uses(all[one], SETUP), `${one} 要用共用環境和快取`);
  for (const one of ["rules", "ui-build", "screens"]) need(uses(ui[one], SETUP), `ui ${one} 要用共用環境和快取`);

  need(ui.screens?.needs?.includes("ui-build"), "screens 要等打包");
  need(JSON.stringify(ui.screens?.strategy?.matrix) === JSON.stringify({ part: [1, 2, 3, 4, 5, 6, 7, 8] }), "screens 要分八台、一台都不能少");
  need(uses(ui.screens, BROWSER), "screens 要裝瀏覽器和字型");
  need(steps(ui["ui-build"]).some(step => step.uses?.startsWith("actions/upload-artifact@") && step.with?.name === "ui-build") && steps(ui.screens).some(step => step.uses?.startsWith("actions/download-artifact@") && step.with?.name === "ui-build"), "打包結果要傳給 screens");

  const cached = name => (docs[name]?.runs?.steps ?? []).some(step => step.uses?.startsWith("actions/cache@"));
  need(cached("setup"), "套件要有快取"); need(cached("browser"), "系統套件安裝檔要有快取");
  need(/fonts-noto-cjk fonts-noto-core/.test(texts.browser) && /playwright install --with-deps chromium/.test(texts.browser), "字型和瀏覽器要裝齊");
  const warm = docs["cache-warm.yml"];
  need(warm?.on?.push?.branches?.includes("main") && uses(warm.jobs?.warm, SETUP) && uses(warm.jobs?.warm, BROWSER), "main 要預熱快取");
  return out;
}

test("流程結構：現在的過；拿掉或放鬆必過檢查、快取、打包共用都擋", () => {
  const good = readFlows();
  assert.deepEqual(fs.readdirSync(path.join(ROOT, ".github/workflows")).sort(), Object.keys(good).filter(name => name.endsWith(".yml")).sort(), "新流程要列進 FLOW_FILES");
  assert.deepEqual(flowProblems(good), []);
  for (const [name, from, to] of [
    ["ui-check.yml", "  check-ui:\n", "  check-ui-2:\n"], ["check-all.yml", "  check-all:\n", "  check-all:\n    name: 別的名字\n"],
    ["ui-check.yml", "needs: [rules, ui-build, screens]", "needs: [rules, screens]"], ["ui-check.yml", ` && test "\${{ needs.ui-build.result }}" = success`, ""],
    ["check-all.yml", "needs: [rules, types, build, prompts, tests]", "needs: [rules, types, build, prompts]"], ["ui-check.yml", "part: [1, 2, 3, 4, 5, 6, 7, 8]", "part: [1, 2, 3, 4]"],
    ["ui-check.yml", " --workers 3 --prebuilt", " --workers 3 --prebuilt --app chat"], ["ui-check.yml", "--changed --base \"origin/$GITHUB_BASE_REF\" --shard", "--app chat --shard"],
    ["ui-check.yml", "run: node scripts/qa/ui/self-test.cjs", "run: echo"], ["ui-check.yml", "- run: node scripts/qa/type-scale.cjs --check", "- if: false\n        run: node scripts/qa/type-scale.cjs --check"],
    ["ui-check.yml", "  screens:\n    if: ${{ !github.event.pull_request.draft }}", "  screens:\n    if: ${{ false }}"], ["ui-check.yml", "name: ui-build, path: \"${{ runner.temp }}/ui-build\"", "name: other, path: x"],
    ["check-all.yml", "- run: npm run build", "- run: npm run build || exit 0"], ["check-all.yml", "timeout-minutes: 30\n", "timeout-minutes: 30\n    continue-on-error: true\n"],
    ["setup", "uses: actions/cache@v4", "uses: actions/checkout@v4"], ["browser", "fonts-noto-cjk ", ""], ["cache-warm.yml", "branches: [main]", "branches: [dev]"], ["check-all.yml", "jobs:\n", "jobs: [\n"],
    ["ui-check.yml", "      - run: test \"${{ needs.rules.result }}\"", "      - if: false\n        run: test \"${{ needs.rules.result }}\""],
    ["check-all.yml", "run: node scripts/qa/gate/final.mjs", "run: echo scripts/qa/gate/final.mjs"], ["check-all.yml", "      - run: node scripts/qa/gate/final.mjs", "      - if: false\n        run: node scripts/qa/gate/final.mjs"],
    ["check-all.yml", "NEEDS: \"${{ toJSON(needs) }}\"", "NEEDS: \"{}\""],
    ["ui-check.yml", "      - run: node scripts/qa/ui-rules.cjs --check\n      - run: node scripts/qa/type-scale.cjs --check\n", ""],
    ["ui-check.yml", "      - run: node scripts/qa/ui/surfaces.cjs --check\n", ""], ["ui-check.yml", " tests/memory/ui-rules.test.ts tests/memory/type-scale.test.ts", ""],
    ["check-all.yml", "run: node scripts/qa/gate/privacy.mjs --base HEAD^1", "run: echo node scripts/qa/gate/privacy.mjs --base HEAD^1"],
    ["check-all.yml", "- run: npm run build", "- run: npm run build\n        shell: echo {0}"],
    ["ui-check.yml", "origin/$GITHUB_BASE_REF\" --build", "origin/${{ github.base_ref }}\" --build"],
  ]) {
    assert.ok(good[name].includes(from), `${name} 裡找不到要弄壞的那一段：${from}`);
    assert.ok(flowProblems({ ...good, [name]: good[name].replace(from, to) }).length, `${name}：${from} → ${to} 沒被擋`);
  }
});

test("介面驗收：--prebuilt 沒有打包好的網站就停", () => {
  const { needBuild } = createRequire(import.meta.url)("../ui/ui-audit.cjs"), dir = temp("prebuilt");
  assert.throws(() => needBuild(dir), /找不到打包好的/);
  fs.mkdirSync(path.join(dir, ".next-ui")); fs.writeFileSync(path.join(dir, ".next-ui/BUILD_ID"), "x"); needBuild(dir);
});

test("瀏覽器和字型：任何一步失敗，整步就失敗", () => {
  const script = yaml.load(readFlows().browser).runs.steps.find(step => step.run?.includes("playwright install")), dir = temp("browser").replaceAll("\\", "/");
  assert.equal(script.if, undefined); assert.equal(script.shell, "bash");
  // 用同名函式頂替真的指令，FAIL 指到的那一步回傳失敗；參數跟 GitHub 跑 bash 步驟的一樣
  const stubs = 'sudo() { "$@"; }; apt-get() { [ "$1" != "$FAIL" ]; }; npm() { [ "$1" != "$FAIL" ]; }; npx() { [ "$FAIL" != playwright ]; }; find() { [ "$FAIL" != find ]; }\n';
  const run = FAIL => spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", stubs + script.run], { env: { ...process.env, FAIL, RUNNER_TEMP: dir, HOME: dir }, encoding: "utf8" });
  const ok = run(""); assert.equal(ok.status, 0, ok.stderr);
  for (const step of ["update", "install", "init", "i", "playwright", "autoclean", "find"]) assert.notEqual(run(step).status, 0, `${step} 失敗要擋`);
});
