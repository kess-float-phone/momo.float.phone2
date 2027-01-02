// 設定存檔：兩頁各改各的、舊的只搬到一半、檔案匯入，都不能弄丟原本存著的東西
import "./helpers/env";
import test from "node:test";
import * as chatApis from "../../lib/chat-api-configs";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as store from "../../lib/settings-storage";
import * as built from "../../lib/builtin-preset";
import * as presetNow from "../../lib/preset-current";
import * as tags from "../../lib/content-tag-utils";
import * as params from "../../lib/generation-parameters";
import * as profiles from "../../lib/custom-app-tag-profiles";
import * as entry from "../../lib/preset-entry-import";
import * as assembler from "../../lib/llm-prompt-assembler";
import * as drafts from "../../lib/settings-drafts";
import * as think from "../../lib/thinking-level";
import * as plain from "../../lib/plain-error";
import * as reason from "../../lib/provider-error-text";
import * as clip from "../../lib/clip-text";
import * as apiHelpers from "../../lib/api-helpers";
import { BACKUP_EXCLUDED_KV_KEYS } from "../../lib/data-management/modules";

// ── 預設、世界書、正則的庫 ──
const LS = { presets: "ai_phone_presets_v1", worldBooks: "ai_phone_worldbooks_v1", regexes: "ai_phone_regexes_v1" };
const MIGRATED = "ai_phone_settings_idb_migrated_v1";
function shelf() {
    const ls = new Map<string, string>();
    const rows: Record<string, Map<string, any>> = { presets: new Map(), worldBooks: new Map(), regexes: new Map() };
    const state = { fail: "" };
    const table = (name: string) => ({
        toArray: async () => structuredClone([...rows[name].values()]),
        bulkPut: async (items: any[]) => { if (state.fail === name) throw new Error("quota"); for (const item of items) rows[name].set(item.id, structuredClone(item)); },
        bulkDelete: async (ids: string[]) => { for (const id of ids) rows[name].delete(id); },
    });
    class FakeDexie { version() { return { stores: () => Object.assign(this, { presets: table("presets"), worldBooks: table("worldBooks"), regexes: table("regexes") }) }; } }
    class Writes {
        constructor(_: unknown, private table: any) {}
        putMany(items: any[]) { return this.table.bulkPut(items); }
        async change(items: any[], removed: string[]) { await this.table.bulkPut(items); await this.table.bulkDelete(removed); }
    }
    const localStorage = { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) };
    const page = () => mountFile("lib/settings-db.ts", "hydrateSettingsDb", { dexie: { default: FakeDexie }, "./durable-table": { DurableTable: Writes, readWithReopen: (_: unknown, run: () => unknown) => run() } }, { window: { localStorage }, console: { log() {}, warn() {}, error() {} } }).out;
    const ids = (name: string) => [...rows[name].keys()].sort();
    return { ls, rows, state, page, ids };
}
const settle = () => new Promise<void>(done => setTimeout(done, 5));

test("舊資料只搬到一半：下次打開接著搬，三種都在", async () => {
    const s = shelf();
    for (const [name, key] of Object.entries(LS)) s.ls.set(key, JSON.stringify([{ id: name }]));
    s.state.fail = "worldBooks";
    const first = s.page(); await first.hydrateSettingsDb();
    assert.equal(first.readWorldBooksCache().length, 1);
    s.state.fail = "";
    const second = s.page(); await second.hydrateSettingsDb();
    assert.deepEqual([second.readPresetsCache(), second.readWorldBooksCache(), second.readRegexesCache()].map(list => list.length), [1, 1, 1]);
    assert.deepEqual([s.ids("presets"), s.ids("worldBooks"), s.ids("regexes")], [["presets"], ["worldBooks"], ["regexes"]]);
});

test("舊世界書讀不懂：原文留著，其他兩種照常搬", async () => {
    const s = shelf();
    s.ls.set(LS.worldBooks, "{壞掉"); s.ls.set(LS.presets, JSON.stringify([{ id: "甲" }]));
    const page = s.page(); await page.hydrateSettingsDb();
    assert.equal(s.ls.get(LS.worldBooks), "{壞掉");
    assert.deepEqual(s.ids("presets"), ["甲"]);
});

test("早就搬完、後來刪掉的：不會因為舊的那份還在就跑回來", async () => {
    const s = shelf();
    s.ls.set(MIGRATED, "1"); s.ls.set(LS.presets, JSON.stringify([{ id: "刪過的" }])); s.rows.presets.set("留著的", { id: "留著的" });
    const page = s.page(); await page.hydrateSettingsDb();
    assert.deepEqual(s.ids("presets"), ["留著的"]);
});

test("還沒讀好就先加一本，讀好後再存：兩邊的書都在", async () => {
    const s = shelf(); s.ls.set(MIGRATED, "1"); s.rows.worldBooks.set("原有", { id: "原有" });
    const page = s.page();
    page.writeWorldBooksCache([{ id: "先加" }]);
    await page.hydrateSettingsDb();
    page.writeWorldBooksCache([...page.readWorldBooksCache(), { id: "再加" }]); await settle();
    assert.deepEqual(s.ids("worldBooks"), ["再加", "先加", "原有"].sort());
});

test("兩頁各加一份：先存的還在；另一頁刪掉的不會被寫回來", async () => {
    const s = shelf(); s.ls.set(MIGRATED, "1");
    for (const name of ["presets", "worldBooks", "regexes"]) s.rows[name].set("原有", { id: "原有" });
    const a = s.page(), b = s.page(); await a.hydrateSettingsDb(); await b.hydrateSettingsDb();
    a.writePresetsCache([...a.readPresetsCache(), { id: "甲" }]); await settle();
    b.writePresetsCache([...b.readPresetsCache(), { id: "乙" }]); await settle();
    assert.deepEqual(s.ids("presets"), ["乙", "原有", "甲"].sort());
    a.writeRegexesCache([]); await settle();
    b.writeRegexesCache([...b.readRegexesCache(), { id: "新" }]); await settle();
    assert.deepEqual(s.ids("regexes"), ["新"]);
});

test("平常：改一份、刪一份，存的就是畫面上的", async () => {
    const s = shelf(); s.ls.set(MIGRATED, "1"); s.rows.presets.set("甲", { id: "甲", name: "舊" }); s.rows.presets.set("乙", { id: "乙" });
    const page = s.page(); await page.hydrateSettingsDb();
    await page.writePresetsCacheAsync([{ id: "甲", name: "新" }]);
    assert.deepEqual([...s.rows.presets.values()], [{ id: "甲", name: "新" }]);
});

// ── API 清單 ──
const API_KEY = "ai_phone_api_configs_v1", UNREADABLE = "ai_phone_api_configs_unreadable_v1";
const api = (over: Record<string, unknown> = {}) => ({ id: "甲", name: "甲", provider: "OpenAI", apiKey: "fixture-value", defaultModel: "m", ...over }) as any;

test("API 清單壞一筆：好的照樣能用，存之前先把原文另外留著，而且不進備份", () => {
    const raw = JSON.stringify([api(), { name: "沒編號", apiKey: "other-value" }]);
    kvSet(API_KEY, raw);
    assert.deepEqual(store.loadApiConfigs().map(item => item.id), ["甲"]);
    assert.equal(kvGet(API_KEY), raw, "只是讀，不改");
    store.saveApiConfigs([api({ name: "改名" })]);
    assert.equal(kvGet(UNREADABLE), raw);
    assert.ok(BACKUP_EXCLUDED_KV_KEYS.includes(UNREADABLE));
    kvSet(UNREADABLE, ""); store.saveApiConfigs([api()]);
    assert.equal(kvGet(UNREADABLE), "", "讀得懂的時候不另外留");
});

function apiPage(over: Record<string, unknown> = {}, globals: Record<string, unknown> = {}) {
    store.saveApiConfigs([api()]);
    const kids = (node: any) => [node.props.children].flat(9);
    const page = mountFile("components/settings/api-settings.tsx", "ApiSettings", {
        "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction() {} } } }, "@/lib/chat-api-configs": chatApis, "@/lib/settings-storage": store, "@/lib/settings-drafts": drafts,
        "@/lib/settings-delete-notice": { describeDeleteImpact: () => "" }, "@/lib/api-helpers": { ...apiHelpers, simpleLLMCall: async () => ({ content: "好" }) }, "@/lib/thinking-level": think,
        "@/lib/plain-error": plain, "@/lib/provider-error-text": reason, "@/lib/clip-text": clip, "@/lib/memory-embedding": { isEmbeddingModelName: () => false }, ...over,
    }, { localStorage: { getItem: () => null, setItem() {} }, ...globals });
    const draw = () => page.render();
    const text = () => draw().flatMap(node => kids(node)).filter(kid => typeof kid === "string").join("\n");
    const press = (label: string) => draw().find(node => (node.type === "button") && (node.props["aria-label"] === label || kids(node).includes(label)))!.props.onClick();
    const change = (value: string, next: string) => draw().find(node => node.props.value === value && node.props.onChange && node.type !== "select")!.props.onChange({ target: { value: next } });
    draw();
    return { draw, text, press, change };
}

test("API 編輯到一半、這組在別處刪掉：先說一聲，再按一次才存回去", () => {
    const page = apiPage();
    const open = page.draw().find(node => String(node.props["aria-label"] ?? "").includes("編輯"));
    assert.ok(open, "找得到編輯");
    open!.props.onClick();
    page.change("m", "m2");
    store.saveApiConfigs([]);
    page.press("儲存");
    assert.equal(store.loadApiConfigs().length, 0);
    assert.match(page.text(), /已經在別的地方刪掉了/);
    page.press("儲存");
    assert.equal(store.loadApiConfigs()[0].defaultModel, "m2");
});

test("平常改 API：按一次就存，不跳提示", () => {
    const page = apiPage();
    page.draw().find(node => String(node.props["aria-label"] ?? "").includes("編輯"))!.props.onClick();
    page.change("m", " m2 ");
    page.press("儲存");
    assert.equal(store.loadApiConfigs()[0].defaultModel, "m2");
    assert.doesNotMatch(page.text(), /已經在別的地方刪掉了/);
});

// ── 預設頁 ──
const line = (identifier: string, content = identifier, over: Record<string, unknown> = {}) => ({ identifier, content, name: identifier, injection_depth: 0, role: "system", enabled: true, ...over });
const parse = (obj: unknown) => store.parsePresetFromJson(JSON.stringify(obj))!;
function presetPage(obj: Record<string, unknown> = { prompts: [line("一", "手寫內容"), line("二")] }) {
    let list: any[] = [parse({ ...obj, name: "測試" })], back: any;
    const window = Object.assign(new EventTarget(), { setTimeout() {} }), readers: any[] = [], files: any[] = [];
    class FileReader { onload?: (e: unknown) => void; onerror?: (e: unknown) => void; readAsText() { readers.push(this); } }
    const page = mountFile("components/settings/preset-manager.tsx", "PresetManager", {
        "@/lib/settings-storage": { ...store, loadPresets: () => list, savePresets: (next: any[]) => { list = next; } },
        "@/lib/preset-current": presetNow, "@/lib/builtin-preset": built, "@/lib/content-tag-utils": tags, "@/lib/generation-parameters": params, "@/lib/custom-app-tag-profiles": profiles,
        "@/lib/custom-app-storage": { loadInstalledCustomApps: () => [] }, "@/lib/use-touch-sort": { useTouchSort: () => ({ containerRef: { current: null } }) },
        "../phone-settings-app": { SettingsContext: { val: { setOverrideBack: (fn: any) => { back = fn?.(); }, setSubpageTitle() {}, setSubpageRightAction() {} } } },
        "@/components/ui/swipe-actions": { useSwipeActions: () => ({ consumeClickSuppression: () => false, close() {} }) },
        "@/lib/download-utils": { downloadFile: async (blob: Blob) => { files.push(JSON.parse(await blob.text())); } },
    }, { window, FileReader });
    const draw = () => page.render();
    const click = (label: string) => draw().find(node => node.type === "button" && [node.props.children].flat().some((kid: any) => kid?.trim?.() === label || kid?.props?.children === label))!.props.onClick();
    const pickFile = (index = 1) => draw().filter(node => node.props.type === "file")[index].props.onChange({ target: { files: [{ name: "t.json" }] } });
    draw(); draw().find(node => node.props["aria-label"] === "編輯 測試")!.props.onClick(); draw();
    return {
        draw, click, files, readers, pickFile, back: () => back(), now: () => list[0], list: () => list,
        error: () => draw().find(node => node.props.title === "匯入失敗")?.props.message as string | undefined,
        replace() { draw().find(node => node.props.actions)!.props.actions.props.children[1].props.onClick(); pickFile(); },
        append() { click("新增條目"); click("從 JSON 檔案匯入"); pickFile(); },
        done: (value: unknown, index = 0) => readers[index].onload({ target: { result: JSON.stringify(value) } }),
        elsewhere(next: any[]) { list = next; window.dispatchEvent(new Event("settings-presets-updated")); },
        fill: (field: string, value: string) => { window.dispatchEvent(new CustomEvent("mascot-fill-field", { detail: { field, value } })); draw(); },
        rename: (value: string) => draw().find(node => node.props.placeholder === "預設名稱…")!.props.onChange({ target: { value } }),
    };
}

test("條目改名途中剛好跟系統條目同名：寫好的正文還在；沒寫正文的照樣換成那一條", () => {
    const type = (page: ReturnType<typeof presetPage>, value: string) => page.draw().find(node => node.props.placeholder?.startsWith("提示詞名稱"))!.props.onChange({ target: { value } });
    const open = (page: ReturnType<typeof presetPage>) => page.draw().find(node => node.props.className === "flex justify-between items-start gap-2 cursor-pointer")!.props.onClick();
    const written = presetPage(); open(written);
    type(written, "日程"); type(written, "日程規則");
    assert.equal(written.now().prompts[0].content, "手寫內容");
    const empty = presetPage({ prompts: [line("一", "")] }); open(empty); type(empty, "日程");
    assert.equal(empty.now().prompts[0].identifier, "calendarSchedule");
});

test("條目內文顯示成送出時的寫法：只換顯示；沒改就離開不存；改了只存那一條；刪掉的不會自己長回來；匯出照存著的", async () => {
    const old = "回答長度控制在 60-160 箇中文字；如果問題很尖銳，可以短一點，但必須有細節。", now = built.createBuiltinPreset().prompts.find(p => p.identifier === "interview_character_answer")!.content;
    const stored = now.replace("60-160 個中文字", "60-160 箇中文字"), other = "- 只輸出上述塊格式內容。"; assert.ok(stored.includes(old));
    const start = () => { const page = presetPage({ prompts: [line("interview_character_answer", stored), line("checkphone_chat", other)] }); page.draw().find(node => node.props.className === "flex justify-between items-start gap-2 cursor-pointer")!.props.onClick(); return page; };
    const box = (page: ReturnType<typeof presetPage>) => page.draw().find(node => node.type === "textarea" && node.props.placeholder === "在此輸入提示詞內容…")!.props;
    const wide = (page: ReturnType<typeof presetPage>) => page.draw().find(node => node.props.onClose && node.props.placeholder === "在此輸入提示詞內容…");
    const page = start(), before = page.now();
    assert.equal(box(page).value, now); assert.equal(page.now(), before, "打開看不存");
    box(page).onChange({ target: { value: now } }); assert.equal(page.now(), before, "沒改就不算改");
    page.draw().find(node => node.props.className?.includes?.("absolute top-2 right-2"))!.props.onClick();
    assert.equal(wide(page)!.props.value, now); wide(page)!.props.onChange(now); wide(page)!.props.onClose(); assert.equal(page.now(), before, "放大頁按勾、沒改也不存");
    page.click("多選"); page.click("全選可見"); await page.click("匯出"); assert.deepEqual(page.files[0].map((item: any) => item.content), [stored, other], "匯出跟以前一樣是存著的");
    const edited = start(), short = now.replace("；如果問題很尖銳，可以短一點，但必須有細節", "");
    box(edited).onChange({ target: { value: short } }); assert.equal(box(edited).value, short);
    assert.deepEqual(edited.now().prompts.map((item: any) => item.content), [short, other], "只存那一條");
    box(edited).onChange({ target: { value: stored } }); assert.equal(box(edited).value, stored, "打字途中照她打的顯示");
});

test("替換條目：整份預設、好幾條、讀不出來都不動原本那條，並說原因", () => {
    for (const [file, hint] of [[{ name: "整份", prompts: [line("甲"), line("乙")] }, /整份預設/], [[line("甲"), line("乙")], /替換只能用一條/]] as const) {
        const page = presetPage(); page.replace(); page.done(file);
        assert.equal(page.now().prompts[0].content, "手寫內容");
        assert.match(page.error() ?? "", hint);
    }
    const page = presetPage(); page.replace(); page.readers[0].onerror?.({});
    assert.ok(page.error());
    const usual = presetPage(); usual.replace(); usual.done(line("甲", "新的"));
    assert.equal(usual.now().prompts[0].content, "新的");
    assert.equal(usual.error(), undefined);
});

test("匯入條目的檔案還沒讀完：這時改的名字留著；預設已刪就不會重新長出來", () => {
    const renamed = presetPage(); renamed.append(); renamed.rename("新名稱"); renamed.done(line("新"));
    assert.equal(renamed.now().name, "新名稱"); assert.equal(renamed.now().prompts.length, 3);
    const gone = presetPage(); gone.append(); gone.elsewhere([]); gone.draw(); gone.done(line("新"));
    assert.equal(gone.list().length, 0); assert.ok(gone.error());
});

test("多選匯出：照畫面的順序和開關", async () => {
    const page = presetPage({ prompts: [line("一"), line("二")], prompt_order: [{ identifier: "二" }, { identifier: "一", enabled: false }] });
    page.click("多選"); page.click("全選可見"); await page.click("匯出");
    assert.deepEqual(page.files[0].map((item: any) => [item.identifier, item.enabled]), [["二", true], ["一", false]]);
});

test("匯入預設：同名沒編號的兩條都在；順序沒寫開關時照條目自己的", () => {
    const twins = parse({ prompts: [{ name: "相同", content: "前" }, { name: "相同", content: "後" }] });
    assert.equal(new Set(twins.prompts.map(item => item.identifier)).size, 2);
    assert.deepEqual(twins.prompt_order!.map(order => twins.prompts.find(item => item.identifier === order.identifier)!.content), ["前", "後"]);
    const off = parse({ prompts: [line("一", "一", { enabled: false }), line("二")], prompt_order: [{ identifier: "一" }, { identifier: "二" }] });
    assert.deepEqual(off.prompt_order!.map(order => order.enabled), [false, true]);
});

test("小助手只改字：系統標記留在原本那條；還沒有標記的照樣補第一條", () => {
    const fill = (page: ReturnType<typeof presetPage>) => page.fill("prompt_1_content", "新文");
    const marked = presetPage({ prompts: [line("一"), line("二", "二", { system_prompt: true })] }); fill(marked);
    assert.deepEqual(marked.now().prompts.map((item: any) => [item.content, Boolean(item.system_prompt)]), [["一", false], ["新文", true]]);
    const none = presetPage(); fill(none); assert.deepEqual(none.now().prompts.map((item: any) => Boolean(item.system_prompt)), [true, false]);
});

test("按 App 篩選：同一個自訂 App 的第二種主標籤也篩得到，別的 App 不會混進來", () => {
    const groups = profiles.buildCustomAppTagGroups([{ id: "a", name: "甲", manifest: { primaryTags: ["red", "blue"] } }, { id: "b", name: "乙", manifest: { primaryTags: ["green"] } }] as any);
    const match = (tag: string) => localFn("components/settings/preset-manager.tsx", "matchesSelectedAppTags", { getPromptTags: tags.getPromptTags, findTagGroupForTags: profiles.findTagGroupForTags, CONTENT_SCOPE_TAG_GROUPS: [] })({ ...line("一"), tags: [tag] }, new Set([groups[0].tags[0]]), groups);
    assert.deepEqual([match("red"), match("blue"), match("green")], [true, true, false]);
});

test("插入單條：順序裡有重複的編號也只插一條；整份預設不當成一條", () => {
    const base = parse({ prompts: [line("一")], prompt_order: [{ identifier: "一" }, { identifier: "一" }] });
    assert.equal(entry.insertPromptAfter(base, "一", line("二") as any).prompts.length, 2);
    assert.equal(entry.parseSinglePromptEntry(JSON.stringify([{ name: "整份", prompts: [line("一")] }])).ok, false);
    assert.equal(entry.parseSinglePromptEntry(JSON.stringify(line("一"))).ok, true);
});

// ── 正則頁 ──
const rule = (over: Record<string, unknown> = {}) => ({ id: "r", scriptName: "原本", findRegex: "薄荷", replaceString: "紅茶", trimStrings: [], placement: [2], disabled: false, markdownOnly: false, promptOnly: false, runOnEdit: true, substituteRegex: 0, ...over }) as any;
const group = (rules: any[], id = "甲") => ({ id, name: id, rules, createdAt: 1, updatedAt: 1 }) as any;
function regexPage(rules = [rule()]) {
    let list: any[] = [group(rules), group([rule()], "乙")];
    const window = Object.assign(new EventTarget(), { setTimeout() {} }), readers: any[] = [];
    class FileReader { onload?: (e: unknown) => void; onerror?: (e: unknown) => void; readAsText() { readers.push(this); } }
    const page = mountFile("components/settings/regex-manager.tsx", "RegexManager", {
        "@/lib/settings-storage": { ...store, loadRegexes: () => list, saveRegexes: (next: any[]) => { list = next; window.dispatchEvent(new Event("settings-regexes-updated")); } },
        "@/lib/llm-prompt-assembler": assembler, "@/lib/content-tag-utils": tags, "@/lib/custom-app-tag-profiles": profiles, "@/lib/custom-app-storage": { loadInstalledCustomApps: () => [] },
        "../phone-settings-app": { SettingsContext: { val: { setOverrideBack() {}, setSubpageTitle() {}, setSubpageRightAction() {} } } },
        "@/components/ui/swipe-actions": { useSwipeActions: () => ({ consumeClickSuppression: () => false, close() {} }) },
    }, { window, FileReader });
    const draw = () => page.render();
    draw(); draw().find(node => node.props["aria-label"] === "編輯 甲")!.props.onClick(); draw();
    return {
        draw, readers, list: () => list, elsewhere(next: any[]) { list = next; window.dispatchEvent(new Event("settings-regexes-updated")); },
        action: (index: number) => [draw().find(node => node.props.actions)!.props.actions.props.children].flat().filter(Boolean)[index].props.onClick({ stopPropagation() {} }),
        confirm: () => draw().find(node => node.props.confirmLabel === "確認刪除")!.props.onConfirm(),
    };
}

test("刪規則：同編號的兩條只刪一條；確認前那組在別處刪了，不會刪到別組的", () => {
    const twins = store.parseRegexFromJson(JSON.stringify({ rules: [rule(), rule({ scriptName: "保留" })] }))!.rules;
    const page = regexPage(twins); page.action(3); page.confirm();
    assert.deepEqual(page.list()[0].rules.map((item: any) => item.scriptName), ["保留"]);
    const moved = regexPage(); moved.action(3); moved.elsewhere(moved.list().slice(1)); moved.confirm();
    assert.equal(moved.list()[0].rules.length, 1);
    const usual = regexPage(); usual.action(3); usual.confirm();
    assert.deepEqual(usual.list().map((item: any) => item.rules.length), [0, 1]);
});
