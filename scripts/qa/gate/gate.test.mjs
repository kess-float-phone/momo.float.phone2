// 驗收程式先考自己：故意弄壞，每一種都要擋得下來；正常的要會過。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JOBS, verdict } from "./final.mjs";
import { gaps, problemsOf, runPart, share, testFiles } from "./tests.mjs";
import { compare as compareArch } from "./arch.mjs";
import { agreed, bansIn, clashes, compare, leaks, senders, siteGaps } from "./prompts.mjs";
import { FORM, LINES, REVIEWERS, WHY, approval, changedFiles, fingerprint, git, judge, makersOf, missingLines, needsReview, onlyShrinks, readReview } from "./review.mjs";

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

const SHA = "a".repeat(40), DONE = { user: { login: "Rafayel-Phone", type: "User" }, body: `覆核結果：通過\n覆核的提交：${SHA}\n覆核的工作階段：https://claude.ai/code/session_new\n看了什麼：a.test.ts 的答案改得對` };
const MAKER = { login: "Evan-ClaudeDuet", type: "User" }, OWNER = { login: "kess-float-phone", type: "User" };
test("覆核：做過修改的不算、外人不算、少寫不算、最後一則為準、之後又改要再看", () => {
  const ask = (comments, same = sha => sha === SHA, made = "Claude-Session: https://claude.ai/code/session_maker") => approval({ makers: [MAKER.login], reviews: [], comments, made, same }).ok, edit = (from, to) => ({ ...DONE, body: DONE.body.replace(from, to) });
  assert.equal(ask([DONE]), true); assert.equal(ask([{ user: DONE.user, body: DONE.body.replace(/^(.*?)：/gm, "- **$1**：") }]), true, "寫成清單粗體也讀得懂");
  assert.equal(ask([]), false); assert.equal(ask([edit("session_new", "session_maker")]), false); assert.equal(ask([DONE], () => false), false);
  assert.equal(ask([{ ...DONE, user: { login: "someone", type: "User" } }]), false); assert.equal(ask([{ ...DONE, user: { login: "github-actions[bot]", type: "Bot" } }]), false);
  for (const [from, to] of [[SHA, SHA.slice(0, 8)], [/看了什麼：.*/, "看了什麼："], [/\n看了什麼：.*/, ""]]) assert.equal(ask([edit(from, to)]), false, String(from));
  assert.equal(ask([DONE, edit("通過", "要改")]), false); assert.equal(ask([edit("通過", "要改"), DONE]), true); assert.equal(ask([DONE, { ...DONE, body: "謝謝" }]), true);
  for (const line of ["", "覆核端：Codex\n"]) assert.equal(ask([edit(/覆核的工作階段：.*\n/, line)]), true, "不用再填工作階段");
  assert.equal(ask([{ ...DONE, created_at: "1", updated_at: "1" }]), true); assert.equal(ask([{ ...DONE, created_at: "1", updated_at: "2" }]), false, "能寫入的人改得到別人的留言，改過的不算");
  assert.equal(readReview({ ...DONE, body: FORM.join("\n") })?.commit, undefined, "只貼格式不算");
});

const formal = (state = "APPROVED", more = {}) => ({ user: DONE.user, state, commit_id: SHA, submitted_at: "2027-01-02T01:00:00Z", body: "看過 a.test.ts，答案改得對", ...more });
test("正式核可：只認另一個授權帳號看過現在這一版；自己、機器人、外人、舊的、撤掉的、沒寫內容的都擋", () => {
  const ask = (reviews, { makers = [MAKER.login], comments = [], same = sha => sha === SHA } = {}) => approval({ makers, reviews, comments, made: "", same });
  assert.deepEqual(ask([formal()]), { ok: true, by: "Rafayel-Phone" }); assert.equal(ask([formal("APPROVED", { user: OWNER })]).ok, true);
  assert.equal(ask([formal("APPROVED", { body: DONE.body.replace(SHA, "b".repeat(40)) })]).ok, true, "以 GitHub 記的提交為準");
  assert.ok(!REVIEWERS.includes(MAKER.login), "開發端不能當覆核"); assert.equal(ask([formal("APPROVED", { user: MAKER })], { makers: [OWNER.login] }).ok, false);
  for (const makers of [["Rafayel-Phone"], ["rafayel-phone"], [MAKER.login, "Rafayel-Phone"]]) assert.match(ask([formal()], { makers, comments: [DONE] }).why, /不能自己過自己的/);
  assert.equal(ask([formal()], { makers: [] }).ok, false, "查不到是誰做的就不放行");
  for (const user of [{ login: "someone", type: "User" }, { login: "Rafayel-Phone", type: "Bot" }, { login: "github-actions[bot]", type: "Bot" }, null]) assert.equal(ask([formal("APPROVED", { user })]).ok, false);
  const old = ask([formal("APPROVED", { commit_id: "b".repeat(40) })]); assert.equal(old.ok, false); assert.equal(old.since, "b".repeat(40));
  for (const body of ["", null, "  \n", "<!-- x -->", "覆核結果：通過", FORM.join("\n"), "覆核結果：要改\n看了什麼：x"]) assert.equal(ask([formal("APPROVED", { body })]).ok, false, String(body));
  for (const state of ["COMMENTED", "PENDING", "DISMISSED", "CHANGES_REQUESTED"]) assert.equal(ask([formal(state)]).ok, false, state);
  const later = { submitted_at: "2027-01-02T02:00:00Z" }, more = { ...DONE, created_at: "2027-01-02T03:00:00Z", updated_at: "2027-01-02T03:00:00Z" };
  for (const state of ["CHANGES_REQUESTED", "DISMISSED"]) { assert.equal(ask([formal(), formal(state, later)]).ok, false, `${state} 之後，更早的核可不復活`); assert.equal(ask([formal(state), formal("APPROVED", later)]).ok, true); }
  assert.equal(ask([formal(), formal("COMMENTED", later)]).ok, true, "之後只是留話，核可還在");
  assert.equal(ask([formal("CHANGES_REQUESTED")], { comments: [more] }).ok, false, "正式的要改不能用留言解除");
  assert.equal(ask([formal("CHANGES_REQUESTED", { user: OWNER }), formal("APPROVED", later)]).ok, false, "另一個人說要改，也要他自己解除");
  assert.equal(ask([formal("CHANGES_REQUESTED", { user: OWNER }), formal("APPROVED", later)], { makers: [OWNER.login] }).ok, true, "做的人自己說的不算覆核");
});

test("誰做的：開 PR、寫提交、推過改動的都算；只按更新分支併 main 的不算", () => {
  const login = name => ({ login: name }), pr = { user: MAKER }, make = (commits, pushes = [], changed = () => true) => makersOf({ pr, commits, pushes, changed });
  assert.deepEqual(make([]), ["Evan-ClaudeDuet"]);
  assert.deepEqual(make([{ parents: [1], author: login("claude"), committer: login("Rafayel-Phone") }, { parents: [1], author: null, committer: null }]), ["Evan-ClaudeDuet", "claude", "Rafayel-Phone"]);
  const merge = [{ parents: [1, 2], author: login("Rafayel-Phone"), committer: login("web-flow") }], push = [{ actor: login("Rafayel-Phone"), before: "a", after: "b" }];
  assert.deepEqual(make(merge, push, () => false), ["Evan-ClaudeDuet"], "內容沒變"); assert.deepEqual(make(merge, push), ["Evan-ClaudeDuet", "Rafayel-Phone"], "併的時候順手改了東西");
  assert.deepEqual(make([{ parents: [1], author: login("claude"), committer: login("claude") }], push), ["Evan-ClaudeDuet", "claude", "Rafayel-Phone"], "提交寫別人的名字，推的人還是看得出來");
  assert.deepEqual(makersOf({ pr: { user: null }, commits: [], pushes: [], changed: () => true }), []);
});

test("PR 說明：少一行、留空、只剩範本都擋；改到測試還要寫理由", () => {
  const body = LINES.map(name => `- **${name}**：無`).join("\n"), template = fs.readFileSync(path.join(ROOT, ".github/pull_request_template.md"), "utf8");
  assert.deepEqual(missingLines(body, LINES), []); assert.deepEqual(missingLines(template, LINES), LINES); assert.deepEqual(missingLines("", LINES), LINES);
  assert.deepEqual(missingLines(body.replace("影響哪些功能**：無", "影響哪些功能**："), LINES), ["影響哪些功能"]);
  assert.deepEqual(missingLines(body.replace("影響哪些功能**：無", "影響哪些功能**：\n  - 聊天"), LINES), []);
  const flagged = [{ path: "tests/a.test.ts", why: "改了既有的答案" }], base = { makers: [MAKER.login], reviews: [], made: "", same: () => true };
  assert.equal(judge({ ...base, body, flagged: [], comments: [] }).problems.length, 1, "一般修改也要另一個帳號覆核");
  assert.equal(judge({ ...base, body, flagged: [], comments: [DONE] }).problems.length, 0);
  assert.equal(judge({ ...base, body: "", flagged: [], comments: [DONE] }).problems.length, 1, "覆核過了，說明還是要寫齊");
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
  const okay = head => approval({ makers: [MAKER.login], reviews: [formal("APPROVED", { commit_id: asked })], comments: [], made: "", same: commit => print(commit) === print(head) }).ok; assert.equal(okay(merged), true, "只併 main，核可還算");
  put("docs/進度.md", "x\n"); assert.equal(print(asked), print(save("只改說明")));
  put("lib/b.ts", "x\n"); const more = save("改程式"); assert.notEqual(print(asked), print(more)); assert.equal(okay(more), false, "又改了程式，舊的核可不算"); g("rm", "-q", "lib/b.ts"); save("拿掉");
  put("tests/a.test.ts", "0\n1\n貳\n3\n"); assert.notEqual(print(asked), print(save("又改")));
});

test("流程檔不用 pull_request_target：公開倉庫預設不讓它跑，用了等於沒檢查", () => {
  const dir = path.join(ROOT, ".github/workflows"), text = file => fs.readFileSync(path.join(dir, file), "utf8").replace(/^\s*#.*$/gm, "");
  for (const file of fs.readdirSync(dir)) assert.doesNotMatch(text(file), /pull_request_target/, file);
  const start = text("review-start.yml").match(/^name: (.+)$/m)[1]; assert.ok(text("check-review.yml").includes(`workflows: [${start}]`), "check-review 等的名字要對得上");
  assert.match(text("review-start.yml"), /pull_request_review:\s+types: \[submitted, dismissed\]/, "核可、要改、撤掉都要重看"); assert.match(text("review-start.yml"), /permissions: \{\}/);
  assert.doesNotMatch(text("check-review.yml"), /pull_request_review/, "直接聽會跑到 PR 自己帶的那一份"); assert.match(text("check-review.yml"), /ref: main/);
  assert.match(text("check-review.yml"), /group: review-.*issue\.number.*pull_requests\[0\]\.number/, "同一個 PR 的兩種時機排同一隊");
});

test("決策紀錄：真的那一份讀得懂；加在「換掉的禁令」裡才放行，格式範例和別的段落不算", () => {
  const text = fs.readFileSync(path.join(ROOT, "docs/decisions.md"), "utf8").replace(/\r/g, ""), head = "## 換掉的禁令\n", item = "\n- 換掉：禁止試試看這一句。\n  改成：拿掉\n  負責人同意：2027-01-02，測試\n";
  assert.equal(text.split(head).length, 2, "只有一段"); assert.ok(!agreed(text).includes("原本那一句的全文"));
  assert.ok(agreed(text.replace(head, head + item)).includes("禁止試試看這一句")); assert.ok(!agreed(item + text).includes("禁止試試看這一句"));
  const ask = after => needsReview({ path: "docs/decisions.md", status: "M", before: text, after }); assert.ok(ask(text.replace(head, head + item))); assert.equal(ask(text.replace("\n## ", "\n多一行\n\n## ")), null);
});
