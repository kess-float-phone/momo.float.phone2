// 現實橋畫面：存檔前擋下空指令、重名、超量；晚回來的結果不顯示在別的項目上（不開瀏覽器，畫面檔真的跑）
import test from "node:test";
import assert from "node:assert/strict";
import * as storage from "../../lib/reality-bridge/storage";
import * as email from "../../lib/shortcut-email";
import * as text from "../../lib/reality-bridge/text";
import { mountFile } from "./helpers/mount-file";

const tick = () => new Promise(resolve => setImmediate(resolve));
const stamp = "2026-01-01T00:00:00.000Z";
const rule = (i: number, more: Record<string, unknown> = {}) => ({ id: "r" + i, name: "規則" + i, matchType: "t", enabled: true, actions: {}, process: { mode: "raw" }, createdAt: stamp, ...more });
const item = (i: number) => ({ id: "d" + i, key: "data" + i, name: "資料" + i, description: "測試", createdAt: stamp });
const action = (i: number, more: Record<string, unknown> = {}) => ({ id: "s" + i, name: "捷徑" + i, shortcutName: "捷徑" + i, description: "測試", parameterSchema: "{}", deliveryMode: "push", resultMode: "none", expiresInSeconds: 120, enabled: true, createdAt: stamp, ...more });

type Seed = { rules?: any[]; items?: any[]; actions?: any[]; screen?: any; poll?: () => Promise<number>; commands?: () => Promise<any[]>; send?: () => Promise<any>; read?: () => Promise<any>; fetch?: () => Promise<any> };

function open(seed: Seed = {}) {
    const db = { rules: seed.rules ?? [], items: seed.items ?? [], actions: seed.actions ?? [], emailReady: true, notes: [] as string[] };
    const ui = mountFile("components/reality-bridge-app.tsx", "RealityBridgeApp", {
        "@/lib/reality-bridge/storage": {
            ...storage,
            bridgeConnection: () => ({ config: { url: "https://example.invalid", key: "test-only" }, ready: true }),
            loadBridgeSettings: () => ({ enabled: true, pollSeconds: 20, broadcastToApps: true }),
            loadBridgeRules: () => db.rules, saveBridgeRules: (v: any[]) => { db.rules = v; },
            loadBridgeDataItems: () => db.items, saveBridgeDataItems: (v: any[]) => { db.items = v; },
            loadBridgeShortcutActions: () => db.actions, saveBridgeShortcutActions: (v: any[]) => { db.actions = v; },
            loadBridgeFeed: () => [], getBridgeRuleLastRunAt: () => 0,
            loadScreenChatSettings: () => seed.screen ?? { enabled: false, characterId: "" }, saveScreenChatSettings: () => {},
            saveShortcutEmailReady: (v: boolean) => { db.emailReady = v; },
            readBridgeStateSnapshot: seed.read ?? (async () => null),
        },
        "@/lib/shortcut-email": email,
        "@/lib/reality-bridge/text": text,
        "@/lib/character-storage": { loadCharacters: () => [{ id: "a", name: "甲" }, { id: "b", name: "乙" }] },
        "@/lib/character-view": { orderCharacters: (v: unknown) => v },
        "@/lib/recent-character": { pickDefaultCharacterId: () => "a" },
        "@/lib/cloud-backup/config": { CLOUD_BACKUP_BUCKET: "test", normalizeBackupUrl: (v: string) => v },
        "@/lib/push-client": { isShellEnvironment: () => true },
        "@/lib/personal-push-cloud": { isPersonalPushCloudActive: () => true, isPersonalScreenChatCloudReady: () => true, personalPushFetch: async () => ({ ok: false }) },
        "@/components/reality-bridge-scheduler": { pollRealityBridgeNow: seed.poll ?? (async () => 0), REALITY_BRIDGE_FEED_UPDATED_EVENT: "changed" },
        "@/lib/shortcut-command-client": { loadRecentShortcutCommands: seed.commands ?? (async () => []), createShortcutCommand: seed.send ?? (async () => ({ delivered: true, line: "personal" })) },
    }, {
        window: Object.assign(new EventTarget(), { setTimeout, setInterval: () => 0, clearInterval: () => {}, location: { origin: "https://example.invalid" } }),
        fetch: seed.fetch ?? (async () => ({ ok: false, json: async () => ({}) })),
    });
    const draw = () => ui.render({ onClose() {}, onNotice: (t: string) => db.notes.push(t) });
    const textOf = (v: any): string => Array.isArray(v) ? v.map(textOf).join("") : v && typeof v === "object" ? textOf(v.props?.children) : typeof v === "string" || typeof v === "number" ? String(v) : "";
    const find = (match: (n: any) => boolean, what: string) => { const n = draw().find(match); assert.ok(n, "找不到 " + what); return n; };
    const press = (n: any) => { n.props.onClick({ stopPropagation() {} }); draw(); };
    return {
        db, draw,
        screenText: () => textOf(draw()[0]),
        label: (k: string) => press(find(n => n.props["aria-label"] === k, k)),
        tap: (k: string) => press(find(n => !!n.props.onClick && textOf(n.props.children) === k, k)),
        card: (k: string) => press(find(n => /^rb-rcard/.test(n.props.className ?? "") && textOf(n.props.children).includes(k), k)),
        step: (n: number) => press(find(x => String(x.props["aria-label"] ?? "").startsWith(`第${n}步`), "步驟" + n)),
        fill: (match: (n: any) => boolean, value: string) => { find(match, "輸入框").props.onChange({ target: { value } }); draw(); },
        leave: () => press(find(n => n.props.className === "rb-modal-mask", "遮罩")),
        note: () => db.notes.at(-1),
    };
}
const nameInput = (n: any) => n.type === "input" && n.props.maxLength === 20;
const signalInput = (n: any) => n.type === "input" && n.props.maxLength === 60;

test("RB01/02/83/84 加工方式選了卻空著：下一步和儲存都擋下，稿留著", () => {
    for (const [mode, message] of [["AI 先處理", "請先填寫要 AI 怎麼處理"], ["套個句式", "請先填寫句式"]]) {
        const app = open({ rules: [rule(0)] });
        app.card("規則0"); app.step(4); app.tap(mode);
        app.label("下一步");
        assert.equal(app.note(), message);
        app.step(6); app.label("儲存聯動");
        assert.equal(app.note(), message);
        assert.equal(app.db.rules[0].process.mode, "raw");
        assert.match(app.screenText(), /編輯聯動/);
    }
});

test("RB55/81/82 資料項不能跟快捷動作或「檢視全部手機資料」同名", () => {
    for (const taken of ["捷徑0", "檢視全部手機資料"]) {
        const app = open({ items: [item(0)], actions: [action(0)] });
        app.tap("主動查詢"); app.card("資料0"); app.step(2); app.fill(nameInput, taken); app.step(4); app.label("儲存資料項");
        assert.equal(app.note(), "名稱與現實橋已有動作重複");
        assert.equal(app.db.items[0].name, "資料0");
    }
});

test("RB67～70 滿了就擋下新增，舊的一筆不少；編輯舊的照樣能存", () => {
    const app = open({ rules: Array.from({ length: 100 }, (_, i) => rule(i)), items: Array.from({ length: 30 }, (_, i) => item(i)) });
    app.label("新建聯動"); app.step(1); app.label("下一步"); app.label("下一步"); app.fill(signalInput, "新訊號");
    app.label("下一步"); app.label("下一步"); app.label("下一步"); app.label("儲存聯動");
    assert.match(app.note()!, /聯動最多 100 條/);
    assert.equal(app.db.rules.length, 100);
    assert.match(app.screenText(), /新建聯動/);
    app.leave(); app.tap("不存，離開");
    app.card("規則99"); app.step(6); app.label("儲存聯動");
    assert.equal(app.note(), "聯動已儲存");
    app.tap("主動查詢"); app.label("新建資料項"); app.label("下一步");
    app.fill(nameInput, "今天"); app.fill(n => n.type === "input" && n.props.maxLength === 40, "today");
    app.label("下一步"); app.label("下一步"); app.label("儲存資料項");
    assert.match(app.note()!, /資料項最多 30 個/);
    assert.equal(app.db.items.length, 30);
});

test("RB77/78 只改參數說明：整數、上限、可不填、其他欄位都留著", () => {
    const schema = { type: "object", additionalProperties: false, properties: { minutes: { type: "integer", maximum: 10 } } };
    const app = open({ actions: [action(0, { parameterSchema: JSON.stringify(schema) })] });
    app.tap("快捷動作"); app.card("捷徑0"); app.step(4);
    app.fill(n => n.props.className === "rb-param-desc", "分鐘");
    app.fill(n => n.props.className === "rb-param-key", "mins");
    app.step(6); app.label("儲存快捷動作");
    assert.deepEqual(JSON.parse(app.db.actions[0].parameterSchema), { ...schema, properties: { mins: { type: "integer", maximum: 10, description: "分鐘" } } });
});

test("RB85/86 兩個參數同名：擋下，不覆蓋原本的定義", () => {
    const before = JSON.stringify({ type: "object", properties: { minutes: { type: "integer" } } });
    const app = open({ actions: [action(0, { parameterSchema: before })] });
    app.tap("快捷動作"); app.card("捷徑0"); app.step(4); app.tap("＋ 新增參數");
    const keys = app.draw().filter(n => n.props.className === "rb-param-key");
    keys[1].props.onChange({ target: { value: "minutes" } }); app.draw();
    app.step(6); app.label("儲存快捷動作");
    assert.match(app.note()!, /參數名重複/);
    assert.equal(app.db.actions[0].parameterSchema, before);
});

test("RB71/72 螢幕速聊改了沒存：點旁邊先問；沒改就直接關", () => {
    const app = open({ screen: { enabled: true, characterId: "a" } });
    app.tap("螢幕速聊"); app.card("螢幕速聊"); app.leave();
    assert.doesNotMatch(app.screenText(), /設定螢幕速聊/);
    app.card("螢幕速聊"); app.step(2); app.fill(n => n.type === "select", "b"); app.leave();
    assert.match(app.screenText(), /還沒存，要離開嗎/);
    assert.match(app.screenText(), /設定螢幕速聊/);
});

test("RB73/74 上一個資料項晚回來的快照，不顯示在這一個", async () => {
    let release!: (v: unknown) => void;
    const app = open({ items: [item(0), item(1)], read: () => new Promise(resolve => { release = resolve; }) });
    app.tap("主動查詢"); app.card("資料0"); app.step(4); app.tap("已上傳過資料？讀取看看");
    app.leave(); app.card("資料1"); app.step(4);
    release({ text: "第一個的內容" }); await tick();
    assert.doesNotMatch(app.screenText(), /第一個的內容/);
    assert.match(app.screenText(), /已上傳過資料？讀取看看/);
});

test("RB75/76 上一個動作晚回來的「已傳送」，不顯示在這一個", async () => {
    let release!: (v: unknown) => void;
    const app = open({ actions: [action(0), action(1)], send: () => new Promise(resolve => { release = resolve; }) });
    app.tap("快捷動作"); app.card("捷徑0"); app.step(6); app.tap("傳送測試通知");
    await tick();
    app.leave(); app.card("捷徑1"); app.step(6);
    release({ delivered: true, line: "personal" }); await tick();
    assert.doesNotMatch(app.screenText(), /已傳送/);
    assert.match(app.screenText(), /傳送測試通知/);
});

test("RB79/80 解綁郵箱後，離線可用的快取跟著清掉", async () => {
    const app = open({ actions: [action(0, { deliveryMode: "email" })], fetch: async () => ({ ok: true, json: async () => ({ ok: true, providerConfigured: true, recipient: "a@example.invalid", verified: true }) }) });
    app.tap("快捷動作"); app.card("捷徑0"); app.step(3); await tick();
    app.tap("解綁郵箱"); await tick();
    assert.equal(app.db.emailReady, false);
});

test("RB65/66/92 最近捷徑按重新整理會重讀；讀不到不說成沒有記錄", async () => {
    let reads = 0, polls = 0;
    const app = open({ poll: async () => { polls++; return 0; }, commands: async () => { if (++reads > 1) throw new Error("讀取捷徑記錄失敗。"); return []; } });
    app.label("接收歷史"); app.tap("最近捷徑"); await tick();
    app.label("重新整理"); await tick();
    assert.equal(reads, 2); assert.equal(polls, 0);
    assert.match(app.screenText(), /讀不到呼叫記錄/);
    assert.doesNotMatch(app.screenText(), /還沒有呼叫記錄/);
});

test("RB63 重新整理失敗要說失敗，不說沒有新訊息；英文原因換成中文", async () => {
    const app = open({ poll: async () => { throw new TypeError("Failed to fetch"); } });
    app.label("接收歷史"); app.label("重新整理"); await tick();
    assert.equal(app.note(), "同步失敗：請檢查網路後再試一次");
});

test("RB87/88 改訊號：自動名稱跟著改；自己取的名稱不動", () => {
    const app = open({ rules: [rule(0, { name: "當收到「t」" }), rule(1)] });
    app.card("當收到「t」"); app.step(3); app.fill(signalInput, "新訊號"); app.step(6); app.label("儲存聯動");
    assert.equal(app.db.rules[0].name, "當收到「新訊號」");
    app.card("規則1"); app.step(3); app.fill(signalInput, "另一個"); app.step(6); app.label("儲存聯動");
    assert.equal(app.db.rules[1].name, "規則1");
});

test("第 31 個快捷動作：擋下，不說已加入", () => {
    const app = open({ actions: Array.from({ length: 30 }, (_, i) => action(i)) });
    app.tap("快捷動作"); app.label("新建快捷動作");
    for (const n of app.draw().filter(n => n.type === "input" || n.type === "textarea")) if (n.props.value === "") { n.props.onChange({ target: { value: "新的" } }); app.draw(); }
    for (let i = 0; i < 6; i++) {
        const next = app.draw().find(n => n.props["aria-label"] === "下一步");
        if (!next) break;
        next.props.onClick(); 
        for (const n of app.draw().filter(n => n.type === "input" || n.type === "textarea")) if (n.props.value === "") { n.props.onChange({ target: { value: "新的" } }); app.draw(); }
    }
    app.label("儲存快捷動作");
    assert.match(app.note()!, /快捷動作最多 30 個/);
    assert.equal(app.db.actions.length, 30);
});
