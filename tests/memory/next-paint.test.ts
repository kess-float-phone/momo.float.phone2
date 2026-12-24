// 先畫面、後重工作：等的是「下一格畫完」，背景或沒有畫面時不能卡住。
import test from "node:test";
import assert from "node:assert/strict";
import { nextPaint } from "../../lib/next-paint";

type Env = { window?: unknown; document?: unknown; requestAnimationFrame?: unknown };
const env = globalThis as unknown as Env;

async function withScreen(visibility: string, raf: (cb: () => void) => void, run: () => Promise<void>) {
    const old = { window: env.window, document: env.document, raf: env.requestAnimationFrame };
    env.window = globalThis;
    env.document = { visibilityState: visibility };
    env.requestAnimationFrame = raf;
    try { await run(); } finally {
        env.window = old.window;
        env.document = old.document;
        env.requestAnimationFrame = old.raf;
    }
}

test("有畫面：先跑完這一格才繼續；連叫兩次都會回來", async () => {
    const order: string[] = [];
    await withScreen("visible", cb => { setTimeout(() => { order.push("畫面"); cb(); }, 5); }, async () => {
        await Promise.all([nextPaint().then(() => order.push("工作")), nextPaint()]);
    });
    assert.deepEqual(order.slice(0, 2).sort(), ["畫面", "畫面"].sort());
    assert.equal(order.at(-1), "工作");
});

test("App 在背景：不等畫面（背景不會有下一格）", async () => {
    let asked = 0;
    await withScreen("hidden", () => { asked++; }, async () => { await nextPaint(); });
    assert.equal(asked, 0);
});

test("畫面一直沒來（剛切到背景）：最多等一下就往下做", async () => {
    const at = Date.now();
    await withScreen("visible", () => {}, async () => { await nextPaint(); });
    assert.ok(Date.now() - at < 1000);
});
