// 設定首頁、拖動排序、懸浮球、主動功能、字數、用量、API 測試：顯示的跟實際一致，晚到的結果不蓋現在的
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import * as chatApis from "../../lib/chat-api-configs";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { localFn } from "./helpers/local-fn";
import { setClock } from "./helpers/clock";
import * as plan from "../../lib/all-days";
import * as auto from "../../lib/auto-api";
import * as view from "../../lib/character-view";
import * as length from "../../lib/length-limits";
import * as tasks from "../../lib/custom-app-host-api";
import * as thinking from "../../lib/thinking-level";
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as plain from "../../lib/plain-error";
import * as reason from "../../lib/provider-error-text";
import * as clip from "../../lib/clip-text";
import * as apiHelpers from "../../lib/api-helpers";
import { kvGet, kvSet } from "../../lib/kv-db";

type Node = { type: unknown; props: Record<string, any> };
const later = () => { let done!: (value?: any) => void; const promise = new Promise<any>(resolve => { done = resolve; }); return { promise, done }; };
const settle = () => new Promise<void>(done => setImmediate(done));
const text = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" || typeof kid === "number" ? String(kid) : kid?.props ? text(kid) : "").join("");
const typed = (value: string) => ({ target: { value } });

test("雲端備份「幾天前」照日曆算；時間在之後的寫日期", () => {
    const read = (now: Date, at: Date | null) => {
        class Clock extends Date { constructor(...args: any[]) { super(...(args.length ? args : [now.getTime()]) as [number]); } static now() { return now.getTime(); } }
        return localFn("components/phone-settings-app.tsx", "readSettingsStatus", { Date: Clock, loadBindingConfig: () => ({ globalDefaults: {} }), loadCloudBackupState: () => ({ lastCreatedAt: at?.toISOString() }) })().cloud;
    };
    assert.equal(read(new Date(2024, 2, 1, 0, 0), new Date(2024, 1, 29, 23, 59)), "1 天前備份"); assert.equal(read(new Date(2027, 0, 1), new Date(2026, 11, 30, 23, 59)), "2 天前備份");
    assert.equal(read(new Date(2026, 0, 2, 23), new Date(2026, 0, 2, 1)), "今天備份過"); assert.equal(read(new Date(2026, 0, 1), new Date(2026, 0, 10)), "2026/1/10 備份"); assert.equal(read(new Date(), null), undefined);
});

function drag(move: number) {
    const window = new EventTarget(), body = { style: { touchAction: "auto", overflow: "auto" } }, document = Object.assign(new EventTarget(), { body, documentElement: { hasAttribute: () => true } }), changed: number[][] = [];
    const page = mountFile("lib/use-touch-sort.ts", "useTouchSort", {}, { window, document, navigator: {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
    const sort = page.out.useTouchSort((...move: number[]) => changed.push(move), 0); // 只跑一次，不重畫
    const box = { style: {} as any, scrollTop: 0 }; sort.containerRef.current = { children: [0, 1, 2].map(i => ({ style: {}, getBoundingClientRect: () => ({ top: 50 * i, height: 50 }) })), closest: () => box };
    const at = (row: number) => ({ touches: [{ clientX: 0, clientY: row * 50 + 20 }] });
    sort.onTouchStart(0, at(0)); sort.onTouchMove(at(move));
    return { sort, at, changed, body };
}

test("拖動排序：剛好拖一列就換；第一指還在拖時第二指不另外開始", () => {
    const one = drag(1); one.sort.onTouchEnd(); assert.deepEqual(one.changed, [[0, 1]]);
    const two = drag(2.1); two.sort.onTouchStart(2, two.at(2)); two.sort.onTouchEnd(); assert.deepEqual(two.changed, [[0, 2]]); assert.equal(two.body.style.touchAction, "auto");
});

test("懸浮球換圖：讀圖時改的透明度留著，移除或再選一張後舊的不套上去", async () => {
    let style: any = { image: null, opacity: "high" }; const reads: ReturnType<typeof later>[] = [];
    const page = mountFile("components/settings/float-ball-appearance.tsx", "FloatBallAppearance", { "@/lib/float-ball-style": { DEFAULT_FLOAT_BALL_STYLE: style, FLOAT_BALL_OPACITY_LABELS: {}, FLOAT_BALL_STYLE_UPDATED_EVENT: "x", loadFloatBallStyle: () => style, saveFloatBallStyle: (next: any) => { style = next; }, cropImageToBallDataUrl: () => { const read = later(); reads.push(read); return read.promise; } } }, { window: new EventTarget() });
    const draw = (): Node[] => page.render({ onNotice() {} }); draw();
    const input = () => draw().find(node => node.props.type === "file")!.props, pick = () => input().onChange({ target: { files: [{}], value: "" } });
    const first = pick(); style = { ...style, opacity: "low" }; reads[0].done("新圖"); await first; await settle(); assert.deepEqual([style.image, style.opacity], ["新圖", "low"]);
    pick(); pick(); reads[2].done("後選"); await settle(); reads[1].done("先選"); await settle(); assert.equal(style.image, "後選");
    pick(); draw().find(node => node.type === "button" && text(node).includes("移除"))!.props.onClick(); reads[3].done("又回來"); await settle(); assert.equal(style.image, null);
});

test("主動功能：取消的工作不算在內；還沒做的照算", () => {
    newChar(); const count = () => auto.listAutoApiFeatures().find(feature => feature.id === "apps")!.status, before = count();
    const task = tasks.scheduleCustomAppTask({ id: "qa" } as any, { id: "later", delayMs: 120_000, action: { type: "noop" } } as any); assert.notEqual(count(), before);
    tasks.cancelCustomAppTask("qa", task.id); assert.equal(count(), before);
});

function autoPage(feature: any, props: Record<string, unknown> = {}) {
    const page = mountFile("components/settings/auto-api-page.tsx", "AutoApiPage", { "@/lib/auto-api": { ...auto, listAutoApiFeatures: () => [feature], isAutoApiPaused: () => false, loadAutoMemory: () => ({ on: false }) }, "@/lib/character-view": view, "@/lib/all-days": plan, "@/lib/auto-api-pause": { autoApiCloudPending: () => false } });
    const draw = (): Node[] => page.render(props); draw().find(node => node.props.className === "auto-api-open")!.props.onClick();
    return { draw, all: () => draw().find(node => String(node.props.label ?? "").startsWith("全部角色"))!.props, ask: () => draw().find(node => node.props.confirmLabel)?.props };
}

test("全部角色的開關：寫出會改到誰；打開只動關著的，開著的人天數不變", () => {
    const people = (values: number[]) => values.map((value, i) => ({ id: String(i), name: `角色${i}`, value })), set: any[] = [], setPerson = (...args: any[]) => { set.push(args); };
    const letter = autoPage({ id: "letter", group: "reach", name: "主動寫信", people: people([0, 0, 20]), setPerson, days: { max: 60, preset: 7, keep: (id: string) => id === "1" ? 20 : 7 } });
    letter.all().onChange(true); assert.match(letter.ask()!.message, /會打開 2 位：角色0、角色1。天數照各自原本的/); letter.ask()!.onConfirm(); assert.deepEqual(set, [["0", 7], ["1", 20]]);
    set.length = 0; const invite = autoPage({ id: "invite", group: "reach", name: "主動約你", people: people([0, 0, 0, 5, 6, 7, 8]), days: { max: 60, preset: 5 }, setPerson });
    invite.all().onChange(true); assert.match(invite.ask()!.message, /會打開 3 位：角色0、角色1、角色2。打開後至少隔 5 天/); invite.ask()!.onConfirm(); assert.deepEqual(set, [["0", 5], ["1", 5], ["2", 5]]);
    const off = autoPage({ id: "invite", group: "reach", name: "主動約你", people: people([5, 5, 6]), days: { max: 60, preset: 5 }, setPerson }); off.all().onChange(false); assert.match(off.ask()!.message, /會關掉 3 位：.*天數不會留著，再打開會從至少隔 5 天開始/);
    assert.ok(!JSON.stringify(off.draw()).includes("另外設定"), "每一位都單獨改過也不會只標幾位");
});

test("缺設定：自己傳語音關著的也寫「還沒設語音」；主動打電話只寫開著的", () => {
    const people = [1, 0, 0].map((value, i) => ({ id: String(i), name: `角色${i}`, value })), of = (id: string) => id !== "0";
    const opened: string[] = [];
    const rows = (always?: boolean) => autoPage({ id: "voice", group: "reach", name: "自己傳語音", people, lacks: { text: "還沒設語音", action: "去設定", of, always } }, { onOpenVoice: () => opened.push("voice") }).draw().filter(node => node.props.toggleLabel && node.props.desc);
    const inside = (tree: any): any[] => Array.isArray(tree) ? tree.flatMap(inside) : tree && typeof tree === "object" ? [tree, ...inside(tree.props.children)] : [tree];
    const lacking = rows(true);
    assert.deepEqual([lacking.length, rows().length], [2, 0]);
    for (const row of lacking) {
        const parts = inside(row.props.desc), action = parts.find(part => part?.type === "button")!;
        assert.ok(parts.includes("還沒設語音"), "缺語音的文案");
        assert.equal(action.props.children, "去設定"); assert.equal(action.props.className, "error-settings-link", "字連結，不是大按鈕");
        action.props.onClick();
    }
    assert.deepEqual(opened, ["voice", "voice"]);
});

test("主動功能：便籤牆定時、照片生圖、現實橋都列得到，改的是原本的設定", async () => {
    const [wall, settings, bridge] = await Promise.all([import("../../lib/notewall-local"), import("../../lib/settings-storage"), import("../../lib/reality-bridge/storage")]), row = (id: string) => auto.listAutoApiFeatures().find(feature => feature.id === id)!;
    assert.deepEqual([row("wall").on, row("photo").on, row("bridge").on], [wall.loadNoteWallTimerSettings().enabled, settings.loadImageGenerationSettings().enabled, false]);
    row("wall").toggle!(true); row("wall").number!.set(90); assert.deepEqual([wall.loadNoteWallTimerSettings().enabled, wall.loadNoteWallTimerSettings().intervalMinutes, row("wall").on], [true, 90, true]);
    row("photo").toggle!(true); assert.equal(settings.loadImageGenerationSettings().enabled, true); row("photo").toggle!(false); assert.equal(settings.loadImageGenerationSettings().enabled, false);
    assert.equal(row("photo").ignoresPause, true); row("wall").toggle!(false);
    assert.deepEqual([bridge.usesModel({ actions: { chat: { characterId: "a", requestReply: true } } } as any), bridge.usesModel({ actions: {} } as any)], [true, false]);
});

test("專注、背單字時說話：沒設過是開；關掉或全部暫停用內建句，不打 API", async () => {
    const { id } = newChar(), [focus, vocab, pause] = await Promise.all([import("../../lib/focus"), import("../../lib/vocab"), import("../../lib/auto-api-pause")]), row = () => auto.listAutoApiFeatures().find(feature => feature.id === "company")!;
    setModel(() => "好"); const used = async () => { calls.length = 0; const s = focus.startFocusSession(id, 25); await focus.fireFocusMoment(s.id, "start"); assert.ok(focus.loadFocusSession()!.lines.start); assert.ok(await focus.sayFocusEnd(s)); assert.ok(await vocab.sayVocabCheer(id, 3, 1)); return calls.length; };
    assert.equal(row().on, true); assert.equal(await used(), 3);
    row().toggle!(false); assert.equal(row().on, false); assert.equal(await used(), 0); row().toggle!(true);
    pause.setAutoApiPaused(true); assert.equal(await used(), 0); pause.setAutoApiPaused(false); assert.equal(await used(), 3);
});

function allDays(props: any) {
    const page = mountFile("components/settings/all-days.tsx", "AllDays", { "@/lib/all-days": plan }), calls: any[] = [];
    const draw = (): Node[] => page.render({ name: "自動發朋友圈", limit: 70, onApply: (...args: any[]) => { calls.push(args); }, ...props }), fields = () => draw().filter(node => node.props.unit === "天" && node.props.onCommit).map(node => node.props);
    const button = (label: string) => draw().find(node => node.props.className?.includes?.("all-days-btn") && [node.props.children].flat().includes(label))?.props;
    return { fields, button, calls, now: () => draw().find(node => node.props.className === "all-days-now")!.props.children, ask: () => draw().find(node => node.props.confirmLabel)?.props };
}

test("全部角色的天數：平常只有一句話，按了才有格子；按套用才問、才改，跟大多數人不一樣的留著", () => {
    const people = [["夏", 2, 7], ["蔣", 7, 30], ["張", 7, 30], ["程", 7, 30], ["周", 14, 30]].map(([id, min, max]) => ({ id: String(id), name: String(id), days: { min: Number(min), max: Number(max) } })), common = { min: 7, max: 30 };
    const page = allDays({ people, common }); assert.equal(page.now(), "大多數人是 7～30 天"); assert.equal(page.fields().length, 0); assert.equal(page.button("套用"), undefined);
    page.button("一次改全部")!.onClick(); page.fields()[0].onCommit(3); assert.equal(page.ask(), undefined, "只改一格不會問"); page.fields()[1].onCommit(9); assert.equal(page.ask(), undefined); assert.deepEqual(page.calls, []);
    page.button("套用")!.onClick(); assert.match(page.ask()!.title, /3～9 天/); assert.match(page.ask()!.message, /會改到 3 位：蔣、張、程。跟大多數人不一樣的會留著，2 位：夏、周。/);
    page.ask()!.onCancel(); assert.deepEqual([page.calls, page.fields().map(field => field.value)], [[], [3, 9]], "取消後她填的數字還在");
    page.button("套用")!.onClick(); page.ask()!.onConfirm(); assert.deepEqual(page.calls, [[["蔣", "張", "程"], { min: 3, max: 9 }]]); assert.equal(page.fields().length, 0, "套用完收起來");
    page.button("一次改全部")!.onClick(); page.fields()[0].onCommit(9); page.button("套用")!.onClick(); page.ask()!.extraAction.onClick(); assert.equal((page.calls as any[])[1][0].length, 5);
    page.button("一次改全部")!.onClick(); page.fields()[0].onCommit(40); assert.equal(page.button("套用")!.disabled, true, "最少比最多大"); page.button("取消")!.onClick(); assert.equal(page.fields().length, 0);
    const differ = allDays({ people: [people[0], people[1], people[4]], common }); assert.equal(differ.now(), "每個人不一樣"); differ.button("一次改全部")!.onClick(); differ.fields()[0].onCommit(1); differ.button("套用")!.onClick(); assert.match(differ.ask()!.message, /會改到 3 位/); assert.equal(differ.ask()!.extraAction, undefined);
    const one = allDays({ single: true, people: people.slice(1, 4), common: { min: 7, max: 7 } }); one.button("一次改全部")!.onClick(); assert.equal(one.fields().length, 1);
});

test("全部角色的開關：每一位都開才亮；只開幾位時不亮，按下去是全部打開，開著的天數照原本的", () => {
    const people = (values: number[]) => values.map((value, i) => ({ id: String(i), name: `角色${i}`, value })), page = (values: number[], over = {}) => autoPage({ id: "random", group: "reach", name: "隨機找你", people: people(values), ...over });
    assert.deepEqual([[1, 1, 1], [1, 0, 1], [0, 0, 0]].map(values => page(values).all().checked), [true, false, false]);
    const some = page([1, 0, 1]); some.all().onChange(true); assert.match(some.ask()!.title, /打開/); assert.match(some.ask()!.message, /會打開 1 位/);
    const days = page([9, 0, 9], { days: { max: 60, preset: 5 } }); days.all().onChange(true); assert.match(days.ask()!.title, /打開/); assert.match(days.ask()!.message, /會打開 1 位/);
    const every = page([1, 1]); every.all().onChange(false); assert.match(every.ask()!.title, /關掉/);
});

test("字數：兩邊各改一欄都留著；最高比最低小會說照哪個", () => {
    const open = () => { const page = mountFile("components/settings/length-settings.tsx", "LengthSettings", { "@/lib/length-limits": length }); return () => page.render() as Node[]; };
    length.saveLengthLimit("offline", {} as any); const a = open(), b = open(), fields = (draw: () => Node[]) => draw().filter(node => node.props.optional); const first = fields(a), second = fields(b);
    first[0].props.onCommit(750); second[1].props.onCommit(1200); assert.deepEqual(length.loadLengthLimits().offline, { minChars: 750, maxChars: 1200 });
    assert.equal(open()().some(node => node.props.role === "alert"), false); length.saveLengthLimit("diary", { minChars: 950, maxChars: 500 }); assert.ok(open()().some(node => node.props.role === "alert" && text(node).includes("950")));
});

function usage() { return mountFile("lib/usage-log.ts", "pushUsageLog", { "./kv-db": { kvGet, kvSet, kvRemove: (key: string) => kvSet(key, ""), registerKvMigration() {} } }, { window: new EventTarget() }).out as any; }

test("用量紀錄：別頁清空後再記不會把舊的帶回來；清空連拆分一起；壞的一筆不弄壞整頁；只有合計也看得到", () => {
    kvSet("float_usage_log_v1", ""); const a = usage(), b = usage(); a.pushUsageLog({ t: 1, l: 1, r: "ok" }); b.getUsageLog(); a.clearUsageLog(); b.pushUsageLog({ t: 2, l: 2, r: "ok" }); assert.deepEqual(usage().getUsageLog().map((item: any) => item.t), [2]);
    a.savePromptSplit({ t: 1, c: "周遠", history: 1, worldBook: 1, memory: 1, persona: 1, other: 1 }); assert.ok(a.loadPromptSplit()); a.clearUsageLog(); assert.equal(a.loadPromptSplit(), null);
    kvSet("float_usage_log_v1", JSON.stringify([null, { t: 3, l: 1, r: "ok", a: 120 }])); const log = usage(); const page = mountFile("components/settings/usage-log-panel.tsx", "UsageLogPanel", { "@/lib/usage-log": log, "@/lib/chat-storage": { loadChatAppSettings: () => ({}) } }, { window: new EventTarget() });
    page.render(); assert.ok((page.render() as Node[]).some(node => text(node).includes("共 120")));
});

test("用量：隔了十分鐘，不拿過期那次的模型名稱", () => {
    const log = usage(); setClock(Date.parse("2026-01-01T00:00:00Z")); log.noteResponseMeta("s", { model: "舊的", usage: { total: 10 } }, true); setClock(Date.parse("2026-01-01T00:05:00Z")); log.noteResponseMeta("s", { usage: { total: 5 } }, true); assert.equal(log.takeResponseMeta("s").model, "舊的");
    log.noteResponseMeta("s", { model: "舊的", usage: { total: 10 } }, true); setClock(Date.parse("2026-01-01T00:15:05Z")); log.noteResponseMeta("s", { usage: { total: 5 } }); assert.equal(log.takeResponseMeta("s").model, undefined);
});

test("官方網址留空或自己填一樣，送出去的參數相同；別家網址不受影響", () => {
    const config = { id: "a", provider: "OpenAI", apiKey: "x", thinkingLevel: "high", defaultModel: "gpt-5" } as any, body = () => ({ temperature: 0.4, max_tokens: 1200 }), kind = "openai-compatible" as any;
    const blank = thinking.withThinkingLevel(body(), kind, config); assert.deepEqual(thinking.withThinkingLevel(body(), kind, { ...config, baseUrl: "https://api.openai.com/v1" }), blank); assert.deepEqual(thinking.withThinkingLevel(body(), kind, { ...config, baseUrl: "https://api.openai.com/" }), blank);
    assert.notDeepEqual(thinking.withThinkingLevel(body(), kind, { ...config, baseUrl: "https://relay.invalid/v1" }), blank);
});

function apiPage(over: { reply?: Promise<any>; list?: Promise<any> }) {
    store.saveApiConfigs([{ id: "甲", name: "甲", provider: "OpenAI", apiKey: "fixture-value", defaultModel: "m", baseUrl: "https://a.invalid/v1" } as any]);
    const page = mountFile("components/settings/api-settings.tsx", "ApiSettings", { "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction() {} } } }, "@/lib/chat-api-configs": chatApis, "@/lib/settings-storage": store, "@/lib/settings-drafts": drafts, "@/lib/settings-delete-notice": { describeDeleteImpact: () => "" }, "@/lib/api-helpers": { ...apiHelpers, simpleLLMCall: () => over.reply ?? Promise.resolve({ content: "好" }) }, "@/lib/thinking-level": thinking, "@/lib/plain-error": plain, "@/lib/provider-error-text": reason, "@/lib/clip-text": clip, "@/lib/memory-embedding": { isEmbeddingModelName: () => false } }, { localStorage: { getItem: () => null, setItem() {} }, fetch: async () => ({ ok: true, json: () => over.list ?? Promise.resolve({ data: [] }) }) });
    const draw = (): Node[] => page.render(); draw(); draw(); const by = (label: string) => draw().find(node => node.props["aria-label"] === label)!.props; by("編輯 甲").onClick(); draw();
    return { draw, by, change: (from: string, to: string) => { draw().find(node => node.props.value === from && node.props.onChange && node.type !== "select")!.props.onChange(typed(to)); draw(); }, press: (label: string) => draw().find(node => node.type === "button" && text(node).includes(label))!.props.onClick(), all: () => draw().map(text).join("\n") };
}

test("測試連線：等的時候換了模型，舊的成功不掛在新的上面；預覽不切半個表情；沒改的照常顯示，金鑰不出現", async () => {
    const slow = later(), moved = apiPage({ reply: slow.promise }), wait = moved.press("測試連線"); moved.change("m", "m2"); slow.done({ content: "舊模型的回覆" }); await wait; assert.doesNotMatch(moved.all(), /舊模型的回覆/);
    const usual = apiPage({ reply: Promise.resolve({ content: `${"字".repeat(79)}🌙尾巴` }) }); await usual.press("測試連線"); assert.match(usual.all(), /字{20}/); assert.doesNotMatch(usual.all(), /[\ud800-\udbff](?![\udc00-\udfff])/); assert.doesNotMatch(usual.all(), /fixture-value/);
    usual.change("m", "m2"); usual.by("取消").onClick(); usual.draw(); usual.by("編輯 甲").onClick(); assert.doesNotMatch(usual.all(), /字{20}/);
});

test("API：模型清單夾了空的一列照樣能選；很舊、沒有模型那一格的設定按儲存不出錯；測試用的模型名稱跟存的一樣", async () => {
    const page = apiPage({ list: Promise.resolve({ data: [{ id: "m" }, null, {}] }) }); await page.press("抓取模型"); assert.match(page.all(), /拿到 1 個模型/);
    store.saveApiConfigs([{ id: "舊", name: "舊", provider: "OpenAI", apiKey: "fixture" } as any]); assert.equal(store.loadApiConfigs()[0].defaultModel, "");
    const asked: string[] = [], run = localFn("components/settings/api-settings.tsx", "testConnection", { missingFieldMessage: () => null, setIsTesting() {}, setTestResult() {}, stillSame: () => true, isEmbeddingModelName: () => false, clipText: (t: string) => t, simpleLLMCall: async (config: any) => { asked.push(config.defaultModel); return { content: "好" }; } });
    await run({ id: "甲", defaultModel: "  m2  " }); assert.deepEqual(asked, ["m2"]);
});
