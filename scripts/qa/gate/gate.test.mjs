// 驗收程式先考自己：故意弄壞，每一種都要擋得下來；正常的要會過。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JOBS, verdict } from "./final.mjs";
import { gaps, problemsOf, runPart, share, testFiles } from "./tests.mjs";
import { RULES, compare as compareArch, read as readCode, scan as scanArch } from "./arch.mjs";
import { changes, check as checkPrivacy, checkWords, kinds } from "./privacy.mjs";
import { agreed, bansIn, clashes, compare, leaks, senders, siteGaps } from "./prompts.mjs";
import { FORM, LINES, WHY, approval, changedFiles, fingerprint, git, judge, missingLines, needsReview, onlyShrinks, readReview } from "./review.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const temp = name => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

test("最後一關：每一項都要是成功；失敗、取消、跳過、少一項都擋", () => {
  const all = Object.fromEntries(JOBS.map(name => [name, { result: "success" }]));
  assert.deepEqual(verdict(all), []);
  for (const result of ["failure", "cancelled", "skipped", ""]) assert.equal(verdict({ ...all, tests: { result } }).length, 1, result);
  const { build, ...rest } = all; void build;
  assert.equal(verdict(rest).length, 1); assert.equal(verdict({}).length, JOBS.length);
  const flow = fs.readFileSync(path.join(ROOT, ".github/workflows/check-all.yml"), "utf8");
  assert.match(flow, new RegExp(`check-all:\\n    if: always\\(\\)\\n    needs: \\[${JOBS.join(", ")}\\]`), "流程裡等的項目跟這裡列的一樣");
  assert.doesNotMatch(flow, /continue-on-error|\|\| true/);
});

test("整套測試：失敗、跳過、待辦、空檔、跑一半就結束、讀不進來，都擋；正常的過", () => {
  const dir = temp("gate"), T = 'import test from "node:test"; import assert from "node:assert/strict";\n';
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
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
  assert.ok(f(".github/workflows/new.yml", "A", { added: ["x"] })); assert.ok(f("scripts/qa/gate/final.mjs", "M", { added: ["x"] })); assert.ok(f("next.config.mjs", "M", { added: ["x"] }));
  assert.ok(needsReview({ path: "docs/a.test.ts", from: "tests/a.test.ts", status: "R" }), "搬出測試資料夾也算");
  const list = (before, after) => f("scripts/qa/ui-rules-allowlist.json", "M", { before: JSON.stringify(before), after: JSON.stringify(after), removed: ["x"] });
  assert.equal(list({ a: { x: 3, y: 1 } }, { a: { x: 2 } }), null); assert.ok(list({ a: { x: 3 } }, { a: { x: 4 } })); assert.ok(list({ a: {} }, { a: { z: 1 } }));
  assert.ok(onlyShrinks(["a", "b"], ["b"])); assert.ok(!onlyShrinks(["a"], ["b"]));
  assert.equal(f("package.json", "M", { before: '{"scripts":{"a":"1"},"v":1}', after: '{"scripts":{"a":"1"},"v":2}' }), null);
  assert.ok(f("package.json", "M", { before: '{"scripts":{"a":"1"}}', after: '{"scripts":{"a":"true"}}' }));
});

const SHA = "a".repeat(40), DONE = { user: { login: "kess-float-phone", type: "User" }, body: `覆核結果：通過\n覆核的提交：${SHA}\n覆核的工作階段：https://claude.ai/code/session_new\n看了什麼：a.test.ts 的答案改得對` };
test("覆核：做過修改的不算、外人不算、少寫不算、最後一則為準、之後又改要再看", () => {
  const ask = (comments, same = sha => sha === SHA, made = "Claude-Session: https://claude.ai/code/session_maker") => approval({ comments, made, same }).ok, edit = (from, to) => ({ ...DONE, body: DONE.body.replace(from, to) });
  assert.equal(ask([DONE]), true); assert.equal(ask([{ user: DONE.user, body: DONE.body.replace(/^(.*?)：/gm, "- **$1**：") }]), true, "寫成清單粗體也讀得懂");
  assert.equal(ask([]), false); assert.equal(ask([edit("session_new", "session_maker")]), false); assert.equal(ask([DONE], () => false), false);
  assert.equal(ask([{ ...DONE, user: { login: "someone", type: "User" } }]), false); assert.equal(ask([{ ...DONE, user: { login: "github-actions[bot]", type: "Bot" } }]), false);
  for (const [from, to] of [[SHA, SHA.slice(0, 8)], ["https://claude.ai/code/session_new", "新的"], [/看了什麼：.*/, "看了什麼："], [/\n看了什麼：.*/, ""]]) assert.equal(ask([edit(from, to)]), false, String(from));
  assert.equal(ask([DONE, edit("通過", "要改")]), false); assert.equal(ask([edit("通過", "要改"), DONE]), true); assert.equal(ask([DONE, { ...DONE, body: "謝謝" }]), true);
  assert.equal(readReview({ ...DONE, body: FORM.join("\n") })?.commit, undefined, "只貼格式不算");
});

test("PR 說明：少一行、留空、只剩範本都擋；改到測試還要寫理由", () => {
  const body = LINES.map(name => `- **${name}**：無`).join("\n"), template = fs.readFileSync(path.join(ROOT, ".github/pull_request_template.md"), "utf8");
  assert.deepEqual(missingLines(body, LINES), []); assert.deepEqual(missingLines(template, LINES), LINES); assert.deepEqual(missingLines("", LINES), LINES);
  assert.deepEqual(missingLines(body.replace("影響哪些功能**：無", "影響哪些功能**："), LINES), ["影響哪些功能"]);
  assert.deepEqual(missingLines(body.replace("影響哪些功能**：無", "影響哪些功能**：\n  - 聊天"), LINES), []);
  const flagged = [{ path: "tests/a.test.ts", why: "改了既有的答案" }], base = { made: "", same: () => true };
  assert.equal(judge({ ...base, body, flagged: [], comments: [] }).problems.length, 0);
  assert.equal(judge({ ...base, body, flagged, comments: [] }).problems.length, 2);
  assert.equal(judge({ ...base, body: `${body}\n- ${WHY}：用詞換了`, flagged, comments: [DONE] }).problems.length, 0);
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

test("草稿不跑完整的，也一定不算過；標成可以合併會再跑", () => {
  for (const [file, last] of [["check-all.yml", "check-all"], ["ui-check.yml", "check-ui"]]) {
    const text = fs.readFileSync(path.join(ROOT, ".github/workflows", file), "utf8"), end = text.split(`\n  ${last}:\n`)[1];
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

test("隱私：PR 標題、說明、分支名在覆核那一關查，每次重新讀", () => {
  const mail = ["someone", "mail.com"].join("@");
  assert.deepEqual(checkWords({ title: "好", body: `一\n${mail}`, branch: mail }), ["PR 分支名：信箱", "PR 說明第 2 行：信箱"]); assert.deepEqual(checkWords({ title: "好", body: null, branch: "a" }), []);
  const body = LINES.map(one => `- ${one}：無`).join("\n"), ask = { flagged: [], comments: [], made: "", same: () => true };
  assert.equal(judge({ ...ask, body }).problems.length, 0); assert.equal(judge({ ...ask, body: `${body}\n${mail}` }).problems.length, 1);
});

test("隱私：只看這次新增的行，行號對得上；讀不到的檔說出來", () => {
  const dir = temp("privacy"), put = (name, text) => fs.writeFileSync(path.join(dir, name), text), mail = ["old", "mail.com"].join("@");
  git(["init", "-q"], dir); git(["config", "user.email", "a@example.com"], dir); git(["config", "user.name", "a"], dir);
  put("甲.md", `一\n${mail}\n三\n`); git(["add", "-A"], dir); git(["commit", "-qm", "1"], dir);
  put("甲.md", `一\n${mail}\n三\n++ 四\n${mail}\n`); put("乙.ts", "a\0b"); git(["add", "-A"], dir); git(["commit", "-qm", "2"], dir);
  assert.deepEqual(checkPrivacy(changes("HEAD^1", dir)), ["甲.md 第 5 行：信箱", "乙.ts：讀不到內容，存成一般的 UTF-8 文字"]);
  assert.throws(() => changes("HEAD", dir), /沒有讀到/);
});

test("流程檔不用 pull_request_target：公開倉庫預設不讓它跑，用了等於沒檢查", () => {
  const dir = path.join(ROOT, ".github/workflows"), text = file => fs.readFileSync(path.join(dir, file), "utf8").replace(/^\s*#.*$/gm, "");
  for (const file of fs.readdirSync(dir)) assert.doesNotMatch(text(file), /pull_request_target/, file);
  const start = text("review-start.yml").match(/^name: (.+)$/m)[1]; assert.ok(text("check-review.yml").includes(`workflows: [${start}]`), "check-review 等的名字要對得上");
});
