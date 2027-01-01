// 當掉前停在哪：畫面開著就斷掉才算，正常離開不算；只記 App 和動作
import test from "node:test";
import assert from "node:assert/strict";

type Module = typeof import("../../lib/last-stop");
let boots = 0;

/** 重開一次 Float：程式整個重新載入，只有 data（localStorage）留著 */
async function boot(data: Record<string, string>) {
    const on: Record<string, Array<(event: unknown) => void>> = {};
    const addEventListener = (type: string, fn: (event: unknown) => void) => { (on[type] ??= []).push(fn); };
    const document = { visibilityState: "visible", addEventListener };
    Object.assign(globalThis, {
        localStorage: { getItem: (key: string) => data[key] ?? null, setItem: (key: string, value: string) => { data[key] = value; } },
        window: { addEventListener }, document,
    });
    const app = await import(`../../lib/last-stop.ts?boot=${++boots}`) as Module;
    app.startLastStop();
    const fire = (type: string) => on[type]?.forEach(fn => fn({ target: { innerText: "祕密內容", value: "祕密內容" } }));
    const show = (state: "visible" | "hidden") => { document.visibilityState = state; fire("visibilitychange"); };
    return { ...app, fire, show };
}

test("畫面開著就斷掉：重開看得到停在哪、前面幾步", async () => {
    const data = {};
    const first = await boot(data);
    first.noteApp("桌面"); first.noteApp("日曆"); first.fire("click"); first.noteStep("換到後面的月份");
    const [line] = (await boot(data)).crashLines();
    assert.equal(line.where, "日曆・換到後面的月份");
    assert.equal(line.before, "開場・打開 → 桌面・打開 → 日曆・打開 → 日曆・點了一下");
});

test("切到背景、重新整理、關掉都不算當掉；切回來再斷掉才算", async () => {
    for (const leave of ["pagehide", "hidden"]) {
        const data = {}, app = await boot(data);
        app.noteApp("日曆");
        if (leave === "hidden") app.show("hidden"); else app.fire("pagehide");
        assert.equal((await boot(data)).loadCrashNotes().length, 0, leave);
    }
    const data = {}, app = await boot(data);
    app.show("hidden"); app.show("visible");
    assert.equal((await boot(data)).loadCrashNotes().length, 1);
});

test("不記按鈕的字和輸入的內容；最多留八步、五次；紀錄壞掉也照常開", async () => {
    const data: Record<string, string> = {};
    for (let i = 0; i < 7; i++) {
        const app = await boot(data);
        for (let n = 0; n < 12; n++) { app.noteApp(`App${n}`); app.fire("click"); app.fire("input"); }
    }
    const notes = (await boot(data)).loadCrashNotes();
    assert.deepEqual([notes.length, Math.max(...notes.map(note => note.steps.length))], [5, 8]);
    assert.doesNotMatch(JSON.stringify(data), /祕密/);
    for (const key of Object.keys(data)) data[key] = "{壞掉";
    assert.deepEqual((await boot(data)).crashLines(), []);
});
