import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

type Files = Record<string, string>;
/** 驗收程式是 .mjs 又用了最外層 await，直接 import 會被轉成 CJS 而讀不進來：交給 node 自己跑 */
const gate = <T>(code: string, input: unknown = null): T => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e",
    `import * as arch from "./scripts/qa/gate/arch.mjs"; import { BOUNDARIES } from "./scripts/qa/gate/boundaries.mjs";
    import fs from "node:fs"; const input = JSON.parse(fs.readFileSync(0, "utf8")); process.stdout.write(JSON.stringify((() => { ${code} })()));`],
    { input: JSON.stringify(input), encoding: "utf8", maxBuffer: 1 << 24 }));
/** 一次問很多組 [之前, 之後]，每組回擋下的訊息 */
const blockedAll = (cases: [Files, Files][]) => gate<string[][]>("return input.map(([before, now]) => arch.compare(before, { ...before, ...now }).block);", cases);
const blocked = (now: Files, before: Files = {}) => blockedAll([[before, now]])[0];

/** 一條規則的對照：違規要擋而且講得清楚、走共用層要過、共用層自己要過、main 裡本來就有的不擋 */
function pair(rule: RegExp, hint: RegExp, file: string, bad: string[], good: string[], owner: string) {
    const other = { "lib/other.ts": "export const n = 1;" };
    const results = blockedAll([
        ...bad.flatMap((text): [Files, Files][] => [
            [{}, { [file]: text }],
            [{}, { [owner]: text }],
            [{ [file]: text }, other],
            [{ [file]: text }, { [file]: `${text}\nexport const n = 1;` }],
            [{ [file]: text }, { [file]: `${text}\n${text}` }],
        ]),
        ...good.map((text): [Files, Files] => [{}, { [file]: text }]),
    ]);
    bad.forEach((text, i) => {
        const [fresh, own, old, edited, more] = results.slice(i * 5, i * 5 + 5);
        assert.equal(fresh.length, 1, `${text} → ${fresh.join("／")}`);
        assert.match(fresh[0], rule, text);
        assert.match(fresh[0], hint, text);
        assert.ok(fresh[0].includes(file) && fresh[0].includes("第 1"), fresh[0]);
        assert.deepEqual(own, [], `共用層自己：${text}`);
        assert.deepEqual(old, [], `舊的不算：${text}`);
        assert.deepEqual(edited, [], `改到舊檔別的地方不算：${text}`);
        assert.equal(more.length, 1, `舊檔再多一處要擋：${text}`);
    });
    good.forEach((text, i) => assert.deepEqual(results[bad.length * 5 + i], [], text));
}

test("開資料庫要走共用函式", () => {
    pair(/另外開一個資料庫/, /lib\/idb-open\.ts/, "components/x/db.ts",
        ['const r = indexedDB.open("a", 1);', 'const r = window.indexedDB?.open("a");', 'const r = indexedDB?.open ("db");', 'const r = indexedDB.open\n("db");'],
        ['import { openIndexedDbAtLeast } from "@/lib/idb-open";\nopenIndexedDbAtLeast("a", 1, up);', '// indexedDB.open("a")'],
        "lib/idb-open.ts");
});

test("伺服器端的 Supabase 標頭要走共用層", () => {
    pair(/Supabase 的金鑰標頭/, /lib\/server\/supabase-rest\.ts/, "app/api/x/route.ts",
        [
            "fetch(u, { headers: { apikey: config.key, Authorization: `Bearer ${config.key}` } });",
            "const h = { apikey: key,\n  Authorization: `Bearer ${key}` };",
            'const h = { "Authorization": `Bearer ${key}`, "apikey": key };',
            'headers.set("apikey", key);',
            'const h = { apikey: key, "Content-Type": "application/json", authorization: `Bearer ${key}` };',
            'const h = { AUTHORIZATION: token, accept: "*/*", ApiKey: key };',
            'const h = new Headers(); h.append("ApiKey", key);',
            'function f(h: Headers) { h.set("apikey", key); }',
            'init.headers["apikey"] = key;',
            'const h = new Headers([["apikey", key]]);',
        ],
        [
            'import { supabaseRestFetch } from "@/lib/server/supabase-rest";\nsupabaseRestFetch("t?select=id");',
            'const h = { Authorization: `Bearer ${config.apiKey}` };',
            'const q = { apikey: publicKey };',
            'const params = new URLSearchParams(); params.set("apikey", token);',
            'url.searchParams.set("apikey", token);',
            'new URLSearchParams(query).append("apikey", token);',
            'const form = new FormData(); form.set("apikey", token);',
            'const k = headers.get("apikey");',
        ],
        "lib/server/supabase-rest.ts");
    // 瀏覽器端用使用者自己金鑰的不歸這條
    assert.deepEqual(blocked({ "lib/cloud-backup/x.ts": "const h = { apikey: key, Authorization: `Bearer ${key}` };" }), []);
});

test("伺服器端的 Supabase 環境變數只有共用層讀", () => {
    pair(/Supabase 的環境變數/, /getSupabaseServerConfig/, "lib/server/x.ts",
        ["const u = process.env.SUPABASE_URL;", "const k = process.env.SUPABASE_SERVICE_ROLE_KEY;", 'const u = process.env["NEXT_PUBLIC_SUPABASE_URL"];',
            "const { SUPABASE_URL } = process.env;", "const { SUPABASE_SECRET_KEY: key = \"\" } = process.env;", "const env = process.env; use(env.SUPABASE_URL);"],
        ['import { getSupabaseServerConfig } from "./supabase-rest";\nconst c = getSupabaseServerConfig();', "const a = process.env.SUPABASE_ANON_KEY;", "const m = process.env.MIXOLOGY_SUPABASE_URL;",
            'const p = process.env["SUPABASE_URL-preview"];', "const q = process.env.SUPABASE_URL_PREVIEW;", "const { SUPABASE_ANON_KEY } = process.env;", "const { SUPABASE_URL } = testConfig;"],
        "lib/server/supabase-rest.ts");
});

test("原生 Anthropic 的判斷只有一份", () => {
    pair(/是不是原生 Anthropic/, /isNativeAnthropicApi/, "components/x.tsx",
        [
            'if (config.provider === "Anthropic" && !config.baseUrl) go();',
            "const native = provider == 'Anthropic' && !baseUrl;",
            'const native = !config.baseUrl?.trim() && config.provider === "Anthropic";',
            'const native = config.provider === "Anthropic" && (!config.baseUrl);',
            'const native = (config.provider === "Anthropic") && !(config.baseUrl);',
            'const native = ready && "Anthropic" === provider && !baseUrl;',
        ],
        [
            'import { isNativeAnthropicApi } from "@/lib/api-helpers";\nif (isNativeAnthropicApi(config)) go();',
            'if (config.provider === "Anthropic") label();',
            'const other = provider !== "Anthropic" && !baseUrl;',
            'const other = provider === "Anthropic" && !baseUrl.startsWith("https://");',
            'const other = provider === "Anthropic" || !baseUrl;',
        ],
        "lib/api-helpers.ts");
});

test("Anthropic 官方端點的標頭只有一份", () => {
    pair(/Anthropic 官方端點的標頭/, /buildRequestHeaders/, "lib/new-engine.ts",
        ['headers["anthropic-dangerous-direct-browser-access"] = "true";', 'const h = { "anthropic-version": "2023-06-01" };',
            'headers.set("Anthropic-Version", version);', 'h.append("anthropic-version", version);', 'const h = { "Anthropic-Version": version };', 'extra["ANTHROPIC-VERSION"] = version;'],
        ['import { buildRequestHeaders } from "./api-helpers";\nconst h = buildRequestHeaders(config, url);',
            'const v = buildRequestHeaders(config, url)["anthropic-version"];', 'const v = headers.get("anthropic-version");', 'if (headers["anthropic-version"] === "x") go();', 'params.searchParams.set("anthropic-version", v);'],
        "lib/api-helpers.ts");
});

test("邊界引擎只看給它的設定：換一組名字一樣管用，路徑當成字面、不當樣式", () => {
    const got = gate<unknown[]>(`
        const [rule, open] = arch.boundaryRules([{ name: "n", use: "u", owners: ["src/one.ts"], only: ["src/"], patterns: [/\\braw\\(/, /\\bdirect\\(/] }, { name: "m", use: "u", owners: ["a.ts"], patterns: [/x/] }]);
        return [rule.block, rule.only.test("src/a.ts"), rule.only.test("lib/a.ts"), rule.not.test("src/one.ts"), rule.not.test("src/oneXts"), rule.not.test("src/one.tsx"), [..."raw(1); direct(2); drawraw(3)".matchAll(rule.re)].length, open.only === undefined];`);
    assert.deepEqual(got, [true, true, false, true, false, false, 2, true]);
});

test("宣告的共用檔都還在，沒有寫錯路徑", () => {
    const missing = gate<string[]>(`const files = arch.read("."); return BOUNDARIES.flatMap(one => one.owners).filter(owner => !(owner in files));`);
    assert.deepEqual(missing, []);
});
