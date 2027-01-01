// 驗收程式先考自己：故意弄壞，每一種都要擋得下來；正常的要會過。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JOBS, verdict } from "./final.mjs";
import { gaps, problemsOf, runPart, share, testFiles } from "./tests.mjs";
import { compare as compareArch } from "./arch.mjs";
import { VERSION, excused, verdict as verdictNews, visible } from "./news.mjs";
import { spawnSync } from "node:child_process";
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

test("流程檔不用 pull_request_target：公開倉庫預設不讓它跑，用了等於沒檢查", () => {
  const dir = path.join(ROOT, ".github/workflows"), text = file => fs.readFileSync(path.join(dir, file), "utf8").replace(/^\s*#.*$/gm, "");
  for (const file of fs.readdirSync(dir)) assert.doesNotMatch(text(file), /pull_request_target/, file);
  const start = text("review-start.yml").match(/^name: (.+)$/m)[1]; assert.ok(text("check-review.yml").includes(`workflows: [${start}]`), "check-review 等的名字要對得上");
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
  assert.ok(fs.readFileSync(path.join(ROOT, "lib/float-update.ts"), "utf8").includes(`${VERSION}.test(item.version)`), "版本格式跟 App 讀的一樣");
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
