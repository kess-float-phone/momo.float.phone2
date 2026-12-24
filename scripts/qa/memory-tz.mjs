// 記憶測試在四個時區各跑一次：npm run -s test:memory:tz（可接檔名只跑幾個；TZS=UTC,Asia/Tokyo 只跑幾個時區）
// 平常的 test:memory 只跑一次；動到日期、時區時再跑這個。
import { spawn } from "node:child_process";

const zones = (process.env.TZS ?? "Asia/Taipei,UTC,America/New_York,Asia/Tokyo").split(",");
const picked = process.argv.slice(2);
const files = picked.length ? picked : ["tests/memory/*.test.ts"];

const run = zone => new Promise(resolve => {
    const env = { ...process.env, TZ: zone };
    const probe = spawn(process.execPath, ["-p", "Intl.DateTimeFormat().resolvedOptions().timeZone"], { env });
    let actual = "";
    probe.stdout.on("data", data => { actual += data; });
    probe.on("close", () => {
        const child = spawn("npx tsx --test --test-reporter=tap " + files.map(file => `"${file}"`).join(" "), { env, shell: true });
        let out = "";
        child.stdout.on("data", data => { out += data; });
        child.stderr.on("data", data => { out += data; });
        child.on("close", code => {
            const count = name => Number(out.match(new RegExp(`^# ${name} (\\d+)`, "m"))?.[1] ?? NaN);
            const failed = [...out.matchAll(/^ *not ok \d+ - (.*)$/gm)].map(match => match[1]);
            resolve({ zone, actual: actual.trim(), code, pass: count("pass"), fail: count("fail"), failed, out });
        });
    });
});

let bad = false;
for (const zone of zones) {
    const r = await run(zone);
    // 沒生效的時區（例如 Windows 認不得）等於沒測
    const applied = r.actual === zone;
    bad ||= r.code !== 0 || !applied;
    console.log(`${zone}：過 ${r.pass}、失敗 ${r.fail}${applied ? "" : `（時區沒生效，實際是 ${r.actual}）`}`);
    for (const name of r.failed) console.log(`  ✗ ${name}`);
    if (process.env.VERBOSE && r.failed.length) console.log(r.out);
}
process.exit(bad ? 1 : 0);
