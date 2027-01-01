// 記憶測驗的實跑：真的瀏覽器、正式打包、假模型。四種收場（跑完、API 一直壞、按停止、測到一半關掉再打開）
// 前後把使用者那邊的資料庫、localStorage、sessionStorage 全部倒出來比，一個字都不能變，臨時資料要清乾淨。
//   先照 scripts/qa/ui/ui-audit.cjs 的做法把 seed-page.tsx 放成 app/qa-preview 打包並開站（要帶 VERCEL_GIT_REPO_OWNER、VERCEL_GIT_REPO_SLUG，才會顯示這一列），再跑：
//   URL=http://localhost:3420 npx tsx --test scripts/qa/memory-exam.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { examModel } from "../../tests/memory/helpers/exam-model";

const need = createRequire(__filename), { chromium, devices } = need("playwright"), { reply } = need("./ui/mock-net.cjs");
const BASE = process.env.URL ?? "http://localhost:3420", LAST = "float_memory_exam_last_v1";

/** 全部倒出來：每一筆一行。測驗自己留的「上次結果」不比 */
const dump = (page: any): Promise<Record<string, string>> => page.evaluate(async (last: string) => {
    const out: Record<string, string> = {}, say = (value: unknown) => JSON.stringify(value, (_k, v) => v instanceof Blob ? `blob ${v.size}` : v) ?? "";
    for (const [where, store] of [["local", localStorage], ["session", sessionStorage]] as const) for (let i = 0; i < store.length; i++) out[`${where}|${store.key(i)}`] = store.getItem(store.key(i)!)!;
    for (const { name } of await indexedDB.databases()) {
        const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(name!); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        out[`db|${name}`] = String(db.version);
        for (const table of Array.from(db.objectStoreNames)) {
            const store = db.transaction(table).objectStore(table), all = <T,>(r: IDBRequest<T>) => new Promise<T>(ok => { r.onsuccess = () => ok(r.result); });
            const [keys, rows] = await Promise.all([all(store.getAllKeys()), all(store.getAll())]);
            keys.forEach((key, i) => { if (key !== last) out[`${name}|${table}|${say(key)}`] = say(rows[i]); });
        }
        db.close();
    }
    return out;
}, LAST);
const changed = (a: Record<string, string>, b: Record<string, string>) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => a[key] !== b[key]);

test("記憶測驗：四種收場，真資料一個字都沒變、臨時資料清乾淨", { timeout: 240_000 }, async () => {
    const browser = await chromium.launch(), context = await browser.newContext({ ...devices["iPhone 13"], timezoneId: "Asia/Taipei", locale: "zh-TW", permissions: ["clipboard-read", "clipboard-write"] });
    await context.addInitScript("globalThis.__name = f => f"); // 測試工具轉出來的程式會用到
    let mode: "good" | "broken" | "slow" = "good", calls = 0; const model = examModel(), other: string[] = [];
    await context.route((url: URL) => url.hostname !== "localhost" || url.pathname.startsWith("/api/"), async (route: any) => {
        const request = route.request(), url = new URL(request.url()), body = request.postData() ?? "", inside = request.frame().url().includes("/memory-exam");
        const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        if (!inside) { const answer = reply(url); return answer === null ? route.abort() : route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(answer) }); }
        let sent = JSON.parse(body || "{}"); if (url.pathname === "/api/llm-proxy") sent = typeof sent.body === "string" ? JSON.parse(sent.body) : sent.body ?? sent;
        if (!Array.isArray(sent.messages)) { other.push(request.url()); return route.abort(); }
        calls++;
        if (mode === "broken") return route.fulfill({ status: 500, headers, body: "壞了" });
        if (mode === "slow") await new Promise(done => setTimeout(done, 4000));
        const text = model(sent.messages.map((m: any) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n"));
        const json = sent.stream ? `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n` : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: "stop" }] });
        return route.fulfill({ status: 200, contentType: sent.stream ? "text/event-stream" : "application/json", headers, body: json }).catch(() => undefined);
    });
    try {
        let page = await context.newPage();
        const press = (name: string) => page.locator("button", { hasText: name }).last().click({ timeout: 15_000 });
        const enter = async () => {
            await page.goto(BASE); await page.waitForSelector(".splash-enter-button"); await page.waitForTimeout(500); await page.evaluate(() => (document.querySelector(".splash-enter-button") as HTMLElement).click()); await page.waitForTimeout(2500);
            for (let i = 0; i < 4; i++) { const closed = await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find(x => /^(我知道了|知道了|稍後|永不顯示)$/.test(x.innerText.trim())); b?.click(); return Boolean(b); }); if (!closed) break; await page.waitForTimeout(400); }
            await page.evaluate(() => window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "settings" } }))); await page.waitForTimeout(800); await press("記憶測驗"); await page.waitForTimeout(500);
        };
        await page.goto(`${BASE}/qa-preview?set=`); await page.waitForFunction(() => document.querySelector("#seed")?.textContent?.startsWith("done"), null, { timeout: 60_000 });
        await enter();
        // App 打開後自己會整理一次房間（一小時一次），等它做完才開始比
        let idle = await dump(page); for (let i = 0; i < 30 && !Object.keys(idle).some(key => key.includes("float_memory_maintenance_v1")); i++) { await page.waitForTimeout(1500); idle = await dump(page); } await page.close(); page = await context.newPage(); await enter(); await page.waitForTimeout(3000); const before = await dump(page);
        // 沒有測驗、只是重開 App 也會變的（例如開啟次數）先找出來，印給人看；沒有就是空的
        const noise = changed(idle, before); process.stdout.write(`比 ${Object.keys(before).length} 筆；只是重開也會變的：${noise.join("、") || "沒有"}\n`);
        const check = async (name: string) => {
            await page.waitForFunction(() => !document.querySelector('iframe[title="記憶測驗"]') && [...document.querySelectorAll("button")].some(b => b.innerText.trim() === "開始測驗"), null, { timeout: 60_000 }); await page.waitForTimeout(1500);
            const after = await dump(page);
            assert.deepEqual(changed(before, after).filter(key => !noise.includes(key)), [], `${name}：有資料變了`);
            assert.deepEqual(Object.keys(after).filter(key => /floatexam__|float_memory_exam_(open|dbs)/.test(key)), [], `${name}：臨時資料沒清`);
            process.stdout.write(`${name}：${calls} 次 API，${(await page.locator(".memory-exam [role=status]").first().innerText()).trim()}\n`);
        };
        const begin = async (next: typeof mode) => { mode = next; calls = 0; await press("開始測驗"); };

        await begin("good"); await page.waitForTimeout(700);
        assert.ok(await page.locator("button", { hasText: "停止" }).count(), "看得到停止"); await check("跑完"); assert.equal(calls, 9);
        assert.match(await page.locator(".memory-exam").innerText(), /通過 15、沒過 0、要人看 0，用了 9 次 API/);
        if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
        await press("複製結果"); const copied = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(copied, /【每題】[\s\S]*【每次送出】[\s\S]*【模型原始回覆】/); assert.doesNotMatch(copied, /https?:\/\//);

        await begin("broken"); await check("API 一直壞"); assert.ok(calls > 0 && calls <= 12, String(calls));
        await begin("slow"); await page.waitForFunction(() => /已用 [1-9]/.test(document.querySelector(".memory-exam")?.textContent ?? ""), null, { timeout: 30_000 }); await press("停止"); await check("按停止"); assert.match(await page.locator(".memory-exam [role=status]").first().innerText(), new RegExp(`用了 ${calls} 次`));
        const stopped = calls; await page.waitForTimeout(5000); assert.equal(calls, stopped, "停了之後不再打");

        await begin("slow"); await page.waitForFunction(() => /已用 [1-9]/.test(document.querySelector(".memory-exam")?.textContent ?? ""), null, { timeout: 30_000 });
        assert.ok(Object.keys(await dump(page)).some(key => key.includes("floatexam__")), "測到一半時臨時資料在自己的名字下");
        await page.close(); page = await context.newPage(); await enter(); await page.waitForTimeout(4000); await check("中途關掉再打開");
        assert.match(await page.locator(".memory-exam").innerText(), /上次的結果/);
        assert.deepEqual(other, [], "只連模型");
    } finally { await browser.close(); }
});
