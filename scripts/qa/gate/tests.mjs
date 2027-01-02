// 跑整套測試的其中一份，並把「真的跑了什麼」記下來；最後再把各份對起來。
//   node scripts/qa/gate/tests.mjs --zone Asia/Taipei --part 1/2 --out output/gate/a.json   跑一份
//   node scripts/qa/gate/tests.mjs --check output/gate --zones Asia/Taipei,UTC --parts 2     對齊全部
// 失敗、被跳過、一條都沒有、跑到一半就結束、時區沒生效、少了哪個檔，都算不通過。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const testFiles = (dir = "tests") => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? testFiles(`${dir}/${entry.name}`) : /\.test\.[cm]?[jt]sx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : []).sort();
const posix = file => file.split(path.sep).join("/");

/** 最外層、一定會登記的測試有幾條：跑完的比這個少，就是跑到一半結束了 */
export const writtenTests = text => (text.match(/^(?:test|it)\(/gm) ?? []).length;

/** 一份的結果有什麼問題 */
export function problemsOf({ zone, actual, code, files, results }, read = file => fs.readFileSync(file, "utf8")) {
  const bad = [];
  if (actual !== zone) bad.push(`時區沒生效：要 ${zone}，實際 ${actual}`);
  if (!files.length) bad.push("這一份沒有分到任何測試檔");
  for (const r of results) if (r.state !== "pass") bad.push(`${{ fail: "失敗", skip: "被跳過", todo: "標成待辦" }[r.state]}：${r.file}「${r.name}」`);
  for (const file of files) {
    const ran = results.filter(r => r.file === file && r.name !== file);
    if (!ran.length) bad.push(`一條都沒跑：${file}`);
    else { const top = ran.filter(r => r.nesting === 0).length, want = writtenTests(read(file)); if (top < want) bad.push(`跑到一半就結束：${file} 寫了 ${want} 條，只跑了 ${top} 條`); }
  }
  if (code !== 0 && !bad.length) bad.push(`測試程式中斷，結束碼 ${code}`);
  return bad;
}

/** 各份對起來：每個時區、每個檔都要剛好有一份，四個時區跑的條數一樣 */
export function gaps(parts, { zones, count, files }) {
  const bad = parts.flatMap(part => part.problems.map(text => `${part.zone} 第 ${part.part} 份：${text}`)), totals = {};
  for (const zone of zones) {
    const mine = parts.filter(part => part.zone === zone);
    if (mine.length !== count) bad.push(`${zone}：要有 ${count} 份結果，只有 ${mine.length} 份`);
    const ran = mine.flatMap(part => part.files);
    for (const file of files) { const times = ran.filter(one => one === file).length; if (times !== 1) bad.push(`${zone}：${file} 跑了 ${times} 次`); }
    totals[zone] = mine.reduce((sum, part) => sum + part.passed, 0);
    if (!totals[zone]) bad.push(`${zone}：一條都沒過`);
  }
  if (new Set(Object.values(totals)).size > 1) bad.push(`各時區跑的條數不一樣：${Object.entries(totals).map(([zone, n]) => `${zone} ${n}`).join("、")}`);
  return { bad, totals };
}

/** 照檔案大小分，讓每份差不多久 */
export function share(files, index, count, size = file => fs.statSync(file).size) {
  const bins = Array.from({ length: count }, () => ({ sum: 0, files: [] }));
  for (const file of [...files].sort((a, b) => size(b) - size(a) || a.localeCompare(b))) { const bin = bins.reduce((a, b) => b.sum < a.sum ? b : a); bin.sum += size(file); bin.files.push(file); }
  return bins[index - 1].files.sort();
}

export function runPart({ zone, files, cwd = process.cwd() }) {
  const env = { ...process.env, TZ: zone };
  delete env.NODE_TEST_CONTEXT; // 測試裡面再開測試時，不拿掉就不會真的跑
  const actual = spawnSync(process.execPath, ["-p", "Intl.DateTimeFormat().resolvedOptions().timeZone"], { env, encoding: "utf8" }).stdout.trim();
  const log = path.join(fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), "gate-")), "log.jsonl");
  const run = files.length ? spawnSync(process.execPath, ["--import", "tsx", "--test", `--test-reporter=${pathToFileURL(path.join(HERE, "reporter.mjs"))}`, `--test-reporter-destination=${log}`, ...files], { env, cwd, stdio: ["ignore", "ignore", "inherit"] }) : { status: 1 };
  const results = (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "").split("\n").filter(Boolean).map(line => JSON.parse(line)).map(r => ({ ...r, file: posix(path.relative(cwd, r.file)), name: path.isAbsolute(r.name) ? posix(path.relative(cwd, r.name)) : r.name }));
  return { zone, actual, code: run.status ?? 1, files, results };
}

function summary(text) { console.log(text); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`); }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = name => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
  let bad;
  if (arg("check")) {
    const dir = arg("check"), parts = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith(".json")).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"))) : [];
    const result = gaps(parts, { zones: arg("zones").split(","), count: Number(arg("parts")), files: testFiles() });
    bad = result.bad;
    summary(`### 整套測試\n${testFiles().length} 個檔，${Object.entries(result.totals).map(([zone, n]) => `${zone} ${n} 條`).join("、")}，${bad.length ? `**${bad.length} 個問題**` : "全過"}`);
  } else {
    const [index, count] = arg("part").split("/").map(Number), from = Date.now();
    const files = share(testFiles(), index, count), run = runPart({ zone: arg("zone"), files });
    bad = problemsOf(run);
    fs.mkdirSync(path.dirname(arg("out")), { recursive: true });
    fs.writeFileSync(arg("out"), JSON.stringify({ zone: run.zone, part: index, files, passed: run.results.filter(r => r.state === "pass").length, problems: bad }));
    for (const r of run.results) if (r.state === "fail") console.log(`✗ ${r.file}「${r.name}」\n${r.error}\n`);
    summary(`### ${run.zone} 第 ${index} 份\n${files.length} 個檔，過 ${run.results.filter(r => r.state === "pass").length} 條，${Math.round((Date.now() - from) / 1000)} 秒`);
  }
  if (bad.length) summary(bad.map(text => `- ${text}`).join("\n"));
  process.exit(bad.length ? 1 : 0);
}
