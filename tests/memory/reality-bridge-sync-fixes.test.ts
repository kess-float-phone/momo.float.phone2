// 現實橋：雲端同步與捷徑命令。同步器整支轉出來跑，雲端用替身，名字與網址都是假的。
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as kv from "../../lib/kv-db";
import * as store from "../../lib/reality-bridge/storage";
import * as settings from "../../lib/settings-storage";
import * as chars from "../../lib/character-storage";
import * as chat from "../../lib/chat-storage";
import * as shared from "../../lib/push-bridge-shared";
import * as engine from "../../lib/chat-engine";
import * as adapter from "../../lib/llm-provider-adapter";
import * as email from "../../lib/shortcut-email";
import { setupStoryMeet, CHAR } from "./helpers/story-meet-setup";
import "./helpers/fake-idb";

function unit(path: string, imports: Record<string, unknown>, extra = "", globals: Record<string, unknown> = {}) {
    const js = ts.transpileModule(`${readFileSync(path, "utf8")}\n${extra}`, { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const out: any = {};
    Function("exports", "require", ...Object.keys(globals), js)(out, (id: string) => imports[id] ?? {}, ...Object.values(globals));
    return out;
}

let sends: any[] = [];
let on = true, screen = false, subscribed = true, savedOverride: number | null = null;
const HASH = "push_bridge_sync_hash_v1";
const offline = unit("lib/offline-shortcut-capability.ts", {
    "./internal-capability-storage": { getInternalCapability: () => ({ enabled: true, mode: "auto" }) },
    "./reality-bridge/storage": store,
    "./cloud-deploy-status": { getWeixinCloudDeployedAt: () => 0 },
    "./personal-push-cloud": { isPersonalPushCloudActive: () => true },
});
const load = () => unit("lib/push-bridge-sync.ts", {
    "./chat-engine": engine, "./llm-provider-adapter": adapter, "./settings-storage": settings,
    "./character-storage": chars, "./kv-db": kv, "./chat-storage": chat, "./push-bridge-shared": shared,
    "./offline-shortcut-capability": offline,
    "./push-client": { hasAccountPushSubscription: async () => subscribed },
    "./personal-push-cloud": {
        isPersonalPushCloudActive: () => true, isPersonalScreenChatCloudReady: () => true,
        personalPushFetch: async (_: string, init: any) => {
            const body = JSON.parse(init.body);
            sends.push(body);
            return Response.json({ ok: true, saved: savedOverride ?? body.snapshots.length });
        },
    },
    "./self-hosting": { isSelfHostedModeEnabled: () => false },
    "./reality-bridge/storage": {
        ...store,
        bridgeConnection: () => ({ ready: true, config: { url: "https://example.invalid", key: "synthetic" } }),
        loadBridgeSettings: () => ({ enabled: on }),
        loadScreenChatSettings: () => ({ enabled: screen, characterId: CHAR }),
    },
}, "export { runSync }");

const rule = (extra: any = {}) => ({ id: "r1", name: "記錄", enabled: true, matchType: "消費", process: { mode: "raw" }, actions: { memory: { type: "core", characterId: CHAR } }, ...extra });
const aiRule = (extra: any = {}) => rule({ process: { mode: "ai", prompt: "只留金額" }, ...extra });

test.before(async () => {
    await settings.ensureSettingsStorageHydrated().catch(() => {});
    await setupStoryMeet([]);
    globalThis.fetch = async () => Response.json({ ok: true });
    kv.kvSet("bridge_daily_cap_lifted_v1", "done");
});
test.beforeEach(() => {
    sends = []; on = true; screen = false; subscribed = true; savedOverride = null;
    kv.kvRemove(HASH);
    store.saveBridgeShortcutActions([]);
    store.saveBridgeRules([rule()]);
});

test("從沒掛過東西、全部關著：一次請求都不送", async () => {
    on = false;
    await load().runSync();
    assert.equal(sends.length, 0);
});

test("關掉接收後清一次，之後不重送；重開 App 也一樣", async () => {
    const first = load();
    await first.runSync();
    on = false;
    await first.runSync();
    await first.runSync();
    await load().runSync();
    assert.equal(sends.length, 2);
    assert.deepEqual(sends[1].rules, []);
});

test("沒訂閱推送時刪掉最後一條，也送得出清除，而且只送一次", async () => {
    const sync = load();
    store.saveBridgeRules([aiRule()]);
    await sync.runSync();
    subscribed = false;
    store.saveBridgeRules([]);
    await sync.runSync();
    await sync.runSync();
    assert.equal(sends.length, 2);
    assert.ok(sends[1].deleteRuleIds.includes("r1"));
});

test("舊版只記了指紋：關掉時照樣清一次", async () => {
    kv.kvSet(HASH, "p:old:hash");
    on = false;
    const sync = load();
    await sync.runSync();
    await sync.runSync();
    assert.equal(sends.length, 1);
});

test("只設加工、沒勾回話：不掛快照，App 關著時雲端不會多呼叫模型", async () => {
    store.saveBridgeRules([aiRule()]);
    await load().runSync();
    assert.equal(sends[0].rules.length, 1);
    assert.equal(sends[0].snapshots.length, 0);
});

test("記成TA自己的話：雲端不回話，加工照舊", async () => {
    store.saveBridgeRules([aiRule({ actions: { chat: { characterId: CHAR, role: "user", historyRole: "assistant", requestReply: true } } })]);
    await load().runSync();
    assert.equal(sends[0].rules[0].chat.requestReply, false);
    assert.ok(sends[0].snapshots[0].payload.processRequest);
    assert.equal(sends[0].snapshots[0].payload.replyRequest, undefined);
});

test("雲端一直存不進：重試三次就停", async () => {
    const sync = load();
    store.saveBridgeRules([aiRule({ actions: { chat: { characterId: CHAR, role: "user", requestReply: true } } })]);
    savedOverride = 0;
    for (let i = 0; i < 6; i += 1) await sync.runSync();
    assert.equal(sends.length, 3);
});

function client(reply: () => Response | Promise<Response>, personal = false) {
    let time = Date.parse("2026-01-01T00:00:00Z");
    class Clock extends Date { static now() { return time; } }
    return unit("lib/shortcut-command-client.ts", {
        "./bg-timer": { bgDelay: async (ms: number) => { time += ms; } },
        "./personal-push-cloud": { isPersonalPushCloudActive: () => personal, personalPushFetch: async () => reply() },
    }, "", { Date: Clock, fetch: async () => reply() });
}

test("截止時間讀不懂：連續失敗幾次就停；等過頭算超時", async () => {
    let hits = 0;
    const result = await client(() => { hits += 1; return new Response("", { status: 503 }); }).waitForShortcutCommand("c", "bad");
    assert.equal(hits, 5);
    assert.equal(result.status, "expired");
    const late = await client(() => Response.json({ command: { id: "c", status: "claimed" } })).waitForShortcutCommand("c", "2026-01-01T00:00:10Z");
    assert.equal(late.status, "expired");
    assert.equal(late.id, "c");
});

test("一邊讀得到就照列，兩邊都讀不到才報錯", async () => {
    await assert.rejects(client(() => { throw new Error("offline"); }, true).loadRecentShortcutCommands(), /讀取捷徑記錄失敗/);
    let n = 0;
    const list = await client(() => { if (++n === 1) throw new Error("offline"); return Response.json({ commands: [] }); }, true).loadRecentShortcutCommands();
    assert.deepEqual(list, []);
});

test("必填參數超過八個也全列；選填照舊只列到第八個", () => {
    const names = Array.from({ length: 10 }, (_, i) => `field${i}`);
    store.saveBridgeShortcutActions([{ id: "a", name: "行程", shortcutName: "行程", enabled: true, deliveryMode: "push", resultMode: "none", description: "", expiresInSeconds: 120, createdAt: "2026-01-01T00:00:00Z",
        parameterSchema: JSON.stringify({ type: "object", properties: Object.fromEntries(names.map(x => [x, { type: "string" }])), required: ["field9"] }) }]);
    const messages: any[] = [];
    offline.maybeAppendShortcutCapability(messages, { continuationAvailable: true });
    assert.match(messages[0].content, /field7、field9（必填）/);
    assert.doesNotMatch(messages[0].content, /field8/);
});

test("太長的信箱擋下，不剪短", () => {
    const address = `${"a".repeat(250)}@example.test`;
    assert.equal(email.normalizeShortcutEmailAddress(address), address);
    assert.equal(email.isValidShortcutEmailAddress(address), false);
    assert.equal(email.isValidShortcutEmailAddress("someone@example.test"), true);
});
