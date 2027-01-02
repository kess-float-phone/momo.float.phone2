// 常駐認知、側寫、核心提煉：格式錯、沒根據、意思相反的不蓋掉原本的；寫到一半被改過的不存
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { MANUAL_ITEM_MAX_CHARS, loadCognitionState, loadProfile, mergeCognitionBlock, rewriteCognition, saveCognitionBlock, saveProfile } from "../../lib/memory-cognition";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { previousCoreText } from "../../lib/core-memory-versions";
import { deleteMemoryEntry, loadMemoryEntriesByType, saveMemoryEntry } from "../../lib/memory-storage";
import { withMemoryDate } from "../../lib/memory-date-edit";
import { mount, tick } from "./helpers/mini-mount";
import * as types from "../../lib/memory-types";

const rewrite = async (id: string, output: unknown, memories = "- 我在陽台澆花", name = "阿澈") => { setModel(() => JSON.stringify(output)); return rewriteCognition(id, name, memories); };
const texts = async (id: string, block: "promises" | "relationship" | "user_likes" | "user_now" | "impression") => (await loadCognitionState(id))[block].map(item => item.text);


test("格式錯的不當成清空；明確給空陣列才清", async () => {
    const { id } = newChar();
    await saveCognitionBlock(id, "relationship", [{ text: "一起登山" }, { text: "一起看展" }]);
    for (const bad of [[{}], [""], [null], [{ note: "看不懂" }]]) {
        await rewrite(id, { relationship: bad });
        assert.deepEqual(await texts(id, "relationship"), ["一起登山", "一起看展"], JSON.stringify(bad));
    }
    // 只壞一條：讀得出來的照用，原本的都留
    await rewrite(id, { relationship: [{ text: "一起種薄荷", from: ["N1"] }, {}] }, "- 她說週末來一起種薄荷");
    assert.deepEqual(await texts(id, "relationship"), ["一起種薄荷", "一起登山", "一起看展"]);
    await rewrite(id, { relationship: [] });
    assert.deepEqual(await texts(id, "relationship"), []);
});



test("側寫：沒給的欄照原本的，明確留空才清；清掉的一個字不會寫回來", async () => {
    const { id } = newChar();
    await saveProfile(id, { habits: "走樓梯", values: "重視誠實" });
    await rewrite(id, { promises: [], profile: { habits: "走樓梯", values: {} } });
    assert.equal((await loadProfile(id)).profile.values, "重視誠實");
    await rewrite(id, { promises: [], profile: { habits: "走樓梯", values: "" } });
    assert.equal((await loadProfile(id)).profile.values, undefined);
    await saveProfile(id, { values: "愛" }); await saveProfile(id, {}, { by: "values" }); await saveProfile(id, { values: "愛" });
    assert.equal((await loadProfile(id)).profile.values, undefined);
    await saveProfile(id, { values: "愛護動物" });
    assert.equal((await loadProfile(id)).profile.values, "愛護動物");
});

test("自己寫的 200 字整份存；整理寫的和以前存的 120 字照舊", async () => {
    const { id } = newChar(), long = "文".repeat(MANUAL_ITEM_MAX_CHARS);
    await saveCognitionBlock(id, "user_now", [{ text: long, manual: true }, { text: "字".repeat(150) }, { text: "舊".repeat(120), manual: true }]);
    assert.deepEqual((await loadCognitionState(id)).user_now.map(item => item.text.length), [200, 120, 120]);
});

test("名字裡有特殊符號，提示詞照原名", async () => {
    const { id } = newChar();
    await rewrite(id, { user_now: [] }, "- 我在澆花", "花$&草");
    assert.ok(calls[0].includes("花$&草") && !calls[0].includes("{{char}}"));
});

const core = async (id: string) => previousCoreText(await loadMemoryEntriesByType(id, "core"));
test("提煉時改了上一版核心、改了日期、刪了核心：這次寫的不存；沒動就照常存", async () => {
    const run = async (during: (id: string) => Promise<unknown>) => {
        const { id } = newChar();
        await put(id, `mem_core_${id}`, "舊核心", { type: "core", metadata: { coreVersion: 1 } });
        await put(id, id, "紀念日", { createdAt: "2024-02-28T10:00:00Z" });
        setModel(async prompt => { if (kind(prompt) !== "core") return '{"promises":[]}'; await during(id); return "新寫的"; });
        const result = await runCoreMemoryPipeline(id, "阿澈");
        return [result.success, await core(id), calls.length] as const;
    };
    const entry = async (id: string, type: "core" | "long_term") => (await loadMemoryEntriesByType(id, type))[0];
    assert.deepEqual(await run(async id => { const old = await entry(id, "core"); await saveMemoryEntry({ ...old, content: "自己改的" }); }), [false, "自己改的", 1]);
    assert.deepEqual(await run(async id => saveMemoryEntry(withMemoryDate(await entry(id, "long_term"), "2024-02-29", "Asia/Taipei", new Date().toISOString()))), [false, "舊核心", 1]);
    assert.deepEqual(await run(id => deleteMemoryEntry(`mem_core_${id}`)), [false, "", 1]);
    // 背景只補了標籤：不算改過
    assert.deepEqual(await run(async id => saveMemoryEntry({ ...await entry(id, "long_term"), tags: ["紀念"] })), [true, "新寫的", 2]);
});

function panel(over: Record<string, unknown> = {}) {
    const notices: string[] = [], state = () => Object.fromEntries(types.COGNITION_BLOCKS.map(block => [block.id, []]));
    const draw = mount("components/memory/memory-cognition-panel.tsx", "MemoryCognitionPanel", { "@/lib/memory-types": types, "@/lib/memory-cognition": { MANUAL_ITEM_MAX_CHARS, PROFILE_FIELDS: [], loadCognitionState: async () => state(), saveCognitionBlock: async () => { }, ...over } });
    const show = (characterId = "a") => draw({ characterId, onNotice: (text: string) => notices.push(text) });
    const editor = (characterId = "a") => show(characterId).find(node => node.props.onDraft)?.props;
    const write = async (text: string) => { show(); await tick(); show().find(node => node.props["aria-label"] === "新增使用者近況")!.props.onClick(); editor()!.onDraft(text); };
    return { show, editor, write, notices };
}
test("常駐認知頁：讀不到可以再試、存失敗草稿還在、存好才收起、換角色不帶過去", async () => {
    let broken = true;
    const flaky = panel({ loadCognitionState: async () => { if (broken) throw new Error("讀不到"); return Object.fromEntries(types.COGNITION_BLOCKS.map(block => [block.id, []])); } });
    flaky.show(); await tick();
    const retry = flaky.show().find(node => node.props.children === "再試一次")!;
    broken = false; retry.props.onClick(); flaky.show(); await tick();
    assert.ok(flaky.show().some(node => node.props["aria-label"] === "新增使用者近況"));

    const failing = panel({ saveCognitionBlock: async () => { throw new Error("滿了"); } });
    await failing.write("甲的近況"); await failing.editor()!.onSubmit();
    assert.equal(failing.editor()?.draft, "甲的近況"); assert.equal(failing.notices.length, 1);

    const saved: unknown[][] = [];
    const fine = panel({ saveCognitionBlock: async (...args: unknown[]) => { saved.push(args); } });
    await fine.write("甲的近況"); await fine.editor()!.onSubmit();
    assert.equal(fine.editor(), undefined); assert.equal(saved.length, 1);
    await fine.write("還沒存的"); fine.show("b"); await tick();
    assert.equal(fine.editor("b"), undefined); assert.equal(saved.length, 1);
});
test("常駐認知頁：選字按的 Enter 不送出，平常的 Enter 照送", () => {
    let sent = 0;
    const source = mount("components/memory/memory-cognition-panel.tsx", "TextEditor", {})({ draft: "字", onSubmit: () => { sent += 1; } }).find(node => node.type === "input")!;
    source.props.onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } }); assert.equal(sent, 0);
    source.props.onKeyDown({ key: "Enter", nativeEvent: { isComposing: false } }); assert.equal(sent, 1);
});
